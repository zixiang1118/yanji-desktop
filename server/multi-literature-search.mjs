import { createLiteratureSearchHandler } from './literature-search.mjs';
import { waitForLiteratureLease } from './literature-lease-wait.mjs';
import { literatureLimits } from '../public/literature-limits.js';
import { PROVIDERS, ProviderError, abortError, delay, readText, doiValue, searchPubmed, searchCrossref } from './literature-providers.mjs';

function json(payload, status = 200, retryAfter) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (retryAfter) headers['Retry-After'] = String(Math.min(120, Math.max(1, Math.ceil(retryAfter))));
  if (status === 405) headers.Allow = 'POST';
  return new Response(JSON.stringify(payload), { status, headers });
}
function failure(provider, query, error, httpStatus = 502, searchedAt = null, retryAfter) {
  return { provider, query, status: 'error', searchedAt, records: [], error, httpStatus, ...(retryAfter ? { retryAfter } : {}) };
}
function createProviderRunner(id, options) {
  const name = PROVIDERS[id], search = id === 'pubmed' ? searchPubmed : searchCrossref;
  const pending = new Map(), cache = new Map(), queue = [];
  let running = false, lastFinished = -Infinity;
  async function retrieve(task) {
    const signal = task.controller.signal, upstream = new AbortController();
    let searchedAt = null, timer, release, timedOut = false, relaxedQuery = '';
    const cancel = () => upstream.abort();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (signal.aborted) throw abortError();
      await options.sleep(Math.max(0, lastFinished + options.intervals[id] - options.now()), signal);
      if (options.acquireLease) release = await waitForLiteratureLease(args => options.acquireLease(id, args), {signal, sleep:options.sleep, now:options.now});
      if (signal.aborted) throw abortError();
      searchedAt = new Date(options.now()).toISOString();
      timer = setTimeout(() => { timedOut = true; upstream.abort(); }, options.upstreamTimeoutMs);
      const records = await search(task.query, { fetchImpl: options.fetchImpl, signal: upstream.signal, scope: task.scope, sleep: options.sleep, pubmedStepMs: options.pubmedStepMs, onQueryRelaxed:value=>{relaxedQuery=value;} });
      if (signal.aborted) throw abortError();
      if (timedOut) throw new ProviderError('数据库响应超时，请稍后重试。', 504);
      return { status: records.length ? 'success' : 'no-results', provider: name, query: task.query, searchedAt, records, cached: false, httpStatus: 200, ...(relaxedQuery?{relaxedQuery}:{}) };
    } catch (error) {
      if (signal.aborted) return failure(name, task.query, '检索已取消。', 499, searchedAt);
      if (timedOut) return failure(name, task.query, name + ' 响应超时，请稍后重试。', 504, searchedAt);
      if (error instanceof ProviderError) return failure(name, task.query, error.message, error.status, searchedAt, error.retryAfter);
      if (error?.status === 429) return failure(name, task.query, name + ' 检索正在处理中，请稍后再试。', 429, searchedAt, error.retryAfter || 4);
      if (error?.status === 503) return failure(name, task.query, name + ' 检索服务暂时不可用，请稍后重试。', 503, searchedAt);
      return failure(name, task.query, '暂时无法访问 ' + name + '，请稍后重试。', 502, searchedAt);
    } finally {
      clearTimeout(timer); signal.removeEventListener('abort', cancel);
      if (searchedAt) lastFinished = options.now();
      if (release) { try { await release(); } catch { /* D1 lease expires safely. */ } }
    }
  }
  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const task = queue.shift(), result = await retrieve(task);
        if (result.httpStatus === 200 && !task.controller.signal.aborted) {
          cache.delete(task.key); cache.set(task.key, { result, expires: options.now() + options.cacheTtlMs });
          while (cache.size > 64) cache.delete(cache.keys().next().value);
        }
        task.done = true; pending.delete(task.key); task.resolve(result);
      }
    } finally { running = false; }
  }
  function subscribe(task, signal) {
    task.subscribers++;
    return new Promise(resolve => {
      let settled = false;
      const timer = setTimeout(() => finish(failure(name, task.query, '检索较忙，请稍后重试。', 429, null, 4)), options.requestWaitMs);
      const cancel = () => finish(failure(name, task.query, '检索已取消。', 499));
      function finish(value) {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        task.subscribers--; if (!task.done && !task.subscribers) task.controller.abort();
        resolve(value);
      }
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      task.promise.then(finish);
    });
  }
  return async (query, signal, scope) => {
    if (signal?.aborted) return failure(name, query, '检索已取消。', 499);
    const key = JSON.stringify([scope, query]);
    const remembered = cache.get(key);
    if (remembered && remembered.expires > options.now()) return { ...remembered.result, cached: true };
    cache.delete(key);
    let task = pending.get(key);
    if (task?.controller.signal.aborted) return failure(name, query, '上次检索正在结束，请稍后重试。', 429, null, 1);
    if (!task) {
      if (pending.size >= options.maxPending) return failure(name, query, '检索较忙，请稍后重试。', 429, null, 4);
      task = { key, query, scope, controller: new AbortController(), done: false, subscribers: 0 };
      task.promise = new Promise(resolve => { task.resolve = resolve; });
      pending.set(key, task); queue.push(task);
    }
    const waiting = subscribe(task, signal); void pump(); return waiting;
  };
}

// Round-robin keeps each selected source visible. Only a matching DOI (case
// insensitive) merges records; title similarity never merges preprint versions.
export function mergeLiteratureRecords(results, limit = literatureLimits().total) {
  const records = [], byDoi = new Map(), byId = new Map();
  const rows = Math.max(0, ...results.map(result => result.records.length));
  for (let row = 0; row < rows; row++) {
    for (const result of results) {
      const record = result.records[row]; if (!record) continue;
      const provider = result.provider, sourceRef = { provider, id: record.id, url: record.url };
      const doi = doiValue(record.doi), doiKey = doi?.toLowerCase(), idKey = provider + ':' + record.id;
      const existing = (doiKey && byDoi.get(doiKey)) || byId.get(idKey);
      if (existing) {
        if (!existing.sourceRefs.some(ref => ref.provider === provider && ref.id === record.id) && existing.sourceRefs.length < 3) existing.sourceRefs.push(sourceRef);
        for (const key of ['pmcid', 'volume', 'issue', 'pages', 'publisher']) {
          if (!existing[key] && record[key]) existing[key] = record[key];
        }
        continue;
      }
      const merged = { ...record, provider, sourceRefs: [sourceRef] };
      records.push(merged); byId.set(idKey, merged); if (doiKey) byDoi.set(doiKey, merged);
    }
  }
  return records.slice(0, limit);
}

/**
 * @typedef {Object} MultiLiteratureOptions
 * @property {typeof fetch} [fetchImpl]
 * @property {(providerId: 'arxiv'|'pubmed'|'crossref', options: {signal: AbortSignal}) => Promise<() => Promise<void>>} [acquireLease]
 * @property {() => number} [now]
 * @property {(milliseconds: number, signal?: AbortSignal) => Promise<void>} [sleep]
 * @property {number} [upstreamTimeoutMs]
 * @property {number} [requestWaitMs]
 * @property {number} [cacheTtlMs]
 * @property {number} [maxPending]
 * @property {number} [pubmedStepMs]
 * @property {{arxiv?: number, pubmed?: number, crossref?: number}} [intervals]
 */
/**
 * Production must inject provider-scoped shared D1 leases. Per-isolate queues
 * and caches reduce duplicates but cannot enforce limits across instances.
 * PubMed holds its lease for both requests and waits 400 ms between them.
 * @param {MultiLiteratureOptions} [configuration]
 * @returns {(request: Request) => Promise<Response>}
 */
export function createMultiLiteratureSearchHandler(configuration = {}) {
  const options = { fetchImpl: globalThis.fetch, now: Date.now, sleep: delay, upstreamTimeoutMs: 18000, requestWaitMs: 24000, cacheTtlMs: 300000, maxPending: 6, pubmedStepMs: 400, ...configuration, intervals: { arxiv: 3100, pubmed: 400, crossref: 1100, ...configuration.intervals } };
  const arxiv = createLiteratureSearchHandler({ ...options, intervalMs: options.intervals.arxiv, upstreamTimeoutMs: Math.min(options.upstreamTimeoutMs, 14000), acquireLease: options.acquireLease ? args => options.acquireLease('arxiv', args) : undefined });
  const runners = { pubmed: createProviderRunner('pubmed', options), crossref: createProviderRunner('crossref', options) };
  return async request => {
    let query = '', selected = ['arxiv', 'pubmed', 'crossref'];
    const invalid = (message, status) => json({ status: 'error', provider: '多数据库', query, searchedAt: null, records: [], sources: [], error: message }, status);
    try {
      const origin = request.headers.get('origin');
      if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') return invalid('请从研迹页面发起检索。', 403);
      if (request.method !== 'POST') return invalid('此接口仅接受 POST 请求。', 405);
      if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') || '')) return invalid('请发送 JSON 格式的检索请求。', 415);
      if (Number(request.headers.get('content-length')) > 4096) return invalid('检索内容过长，请缩短后重试。', 413);
      let input;
      try { input = JSON.parse(await readText(request.body, 4096, request.signal)); } catch {
        return invalid(request.signal.aborted ? '检索已取消。' : '检索请求格式不正确或内容过长。', request.signal.aborted ? 499 : 400);
      }
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.query !== 'string') return invalid('请输入论文主题、英文标题或论文编号。', 400);
      query = input.query.trim().replace(/\s+/g, ' ');
      if (!query || query.length > 240 || /[\u0000-\u001f\u007f]/.test(query) || !/[\p{L}\p{N}]/u.test(query)) return invalid('检索词需为 1 至 240 个字符。', 400);
      const { scope } = input;
      const { perProvider, total } = literatureLimits(scope);
      const limit = input.limit === undefined ? 3 : input.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > total) return invalid('论文数量需为 1 至 ' + total + '。', 400);
      if (input.providers !== undefined) {
        if (!Array.isArray(input.providers) || !input.providers.length || input.providers.length > 3 || input.providers.some(id => typeof id !== 'string' || !Object.hasOwn(PROVIDERS, id)) || new Set(input.providers).size !== input.providers.length) return invalid('请选择 arXiv、PubMed 或 Crossref。', 400);
        selected = input.providers;
      }
      if (scope !== undefined && scope !== 'thesis' && (scope !== 'journal' || selected.length !== 1 || selected[0] !== 'pubmed' || /["“”\[\]<>\\]/u.test(query.normalize('NFKC')))) {
        return invalid('请输入完整期刊名称，并选择 PubMed。', 400);
      }
      if (request.signal.aborted) return invalid('检索已取消。', 499);
      const results = await Promise.all(selected.map(async id => {
        if (id !== 'arxiv') return runners[id](query, request.signal, scope);
        const response = await arxiv(new Request(request.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, limit: perProvider, scope }), signal: request.signal }));
        const data = await response.json();
        return { ...data, httpStatus: response.status, retryAfter: Number(response.headers.get('retry-after')) || undefined };
      }));
      if (request.signal.aborted) return invalid('检索已取消。', 499);
      const records = mergeLiteratureRecords(results, limit), failed = results.filter(result => result.status === 'error');
      const status = records.length ? 'success' : failed.length ? 'error' : 'no-results';
      const sources = results.map(result => ({ provider: result.provider, status: result.status, query, searchedAt: result.searchedAt, count: result.records.length, ...(result.relaxedQuery?{relaxedQuery:result.relaxedQuery}:{}), ...(result.error ? { error: result.error } : {}), ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}), ...(result.cached !== undefined ? { cached: result.cached } : {}) }));
      const times = sources.map(source => source.searchedAt).filter(Boolean).sort();
      const provider = selected.length === 1 ? PROVIDERS[selected[0]] : '多数据库';
      const payload = { status, provider, query, searchedAt: times[0] || null, records, sources, ...(failed.length && failed.length < results.length ? { partial: true } : {}), ...(status === 'error' ? { error: failed.length === 1 ? failed[0].error : '所选数据库未能完成检索，请稍后重试。' } : {}) };
      const httpStatus = status !== 'error' ? 200 : failed.some(source => source.httpStatus === 429) ? 429 : failed.some(source => source.httpStatus === 504) ? 504 : failed.every(source => source.httpStatus === 503) ? 503 : 502;
      return json(payload, httpStatus, status === 'error' ? Math.max(0, ...failed.map(source => Number(source.retryAfter) || 0)) : undefined);
    } catch { return invalid('文献检索服务暂时不可用，请稍后重试。', 503); }
  };
}
