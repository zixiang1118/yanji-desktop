import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { retryAfterSeconds, waitForLiteratureLease } from './literature-lease-wait.mjs';
import { literatureLimits } from '../public/literature-limits.js';

const PROVIDER = 'arXiv';
const API = 'https://export.arxiv.org/api/query';
const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_INPUT_BYTES = 4096;
const ID = /^(?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7})(?:v[1-9]\d*)?$/;
const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
const abortError = () => Object.assign(new Error('检索已取消。'), { name: 'AbortError' });

class SearchError extends Error {
  constructor(message, status = 502, retryAfter) {
    super(message); this.status = status; this.retryAfter = retryAfter;
  }
}

function response(payload, status = 200, retryAfter) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (retryAfter) headers['Retry-After'] = String(Math.min(120, Math.max(1, Math.ceil(retryAfter))));
  if (status === 405) headers.Allow = 'POST';
  return new Response(JSON.stringify(payload), { status, headers });
}

function fail(message, status, query = '', searchedAt = null, retryAfter) {
  return { payload: { status: 'error', provider: PROVIDER, query, searchedAt, records: [], error: message }, httpStatus: status, retryAfter };
}

async function limitedText(body, limit, signal) {
  if (!body) return '';
  const reader = body.getReader(), decoder = new TextDecoder();
  let bytes = 0, text = '';
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      if (signal?.aborted) throw abortError();
      const chunk = await reader.read();
      if (signal?.aborted) throw abortError();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) { await reader.cancel(); throw new SearchError('检索服务返回的数据过大，请缩小检索范围。'); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally { signal?.removeEventListener('abort', cancel); reader.releaseLock(); }
}

function delay(milliseconds, signal) {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, milliseconds);
    function done() { signal?.removeEventListener('abort', cancel); resolve(); }
    function cancel() { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(abortError()); }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

function plain(value, max = 6000) {
  if (typeof value !== 'string') return '';
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});/gi, entity => {
    const basic = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
    if (basic[entity]) return basic[entity];
    if (!entity.startsWith('&#')) return entity;
    const number = entity[2].toLowerCase() === 'x' ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10);
    return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : '';
  }).replace(/\s+/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return value;
}

// Ordinary text is compiled into literal phrase/word searches. User-supplied
// operators, field names, parentheses and URLs are never executed as queries.
// Quoted text is a title phrase. A bare arXiv ID (or its arxiv.org abs URL)
// uses id_list. Unquoted multiword text searches phrase OR conjunction.
export function compileArxivQuery(query) {
  let candidate = query.replace(/^arxiv:\s*/i, '');
  if (/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i.test(candidate)) {
    try { const url = new URL(candidate); candidate = url.pathname.replace(/^\/(?:abs|pdf)\//, '').replace(/\.pdf$/, ''); } catch { /* Remains a literal query. */ }
  }
  if (ID.test(candidate)) return { id: candidate };
  const exact = /^(["“])([\s\S]+)["”]$/.exec(query);
  const words = (exact ? exact[2] : query).match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) || [];
  if (!words.length || words.length > 32) throw new SearchError('请输入简短的论文主题、英文标题或 arXiv 编号。', 400);
  const phrase = words.join(' ');
  if (exact) return { search: 'ti:"' + phrase + '"' };
  const literal = 'all:"' + phrase + '"';
  const unique = [...new Set(words)];
  return { search: unique.length === 1 ? literal : '(' + literal + ' OR (' + unique.map(word => 'all:"' + word + '"').join(' AND ') + '))' };
}

export function parseArxivFeed(xml, limit = literatureLimits().perProvider) {
  if (/<\s*!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) throw new SearchError('arXiv 返回了无法读取的数据，请稍后重试。');
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, processEntities: false, trimValues: true });
  let feed;
  try { feed = parser.parse(xml)?.feed; } catch { throw new SearchError('arXiv 返回了无法读取的数据，请稍后重试。'); }
  if (!feed || typeof feed !== 'object' || !/^\d+$/.test(String(feed.totalResults ?? ''))) throw new SearchError('arXiv 返回的数据格式不完整，请稍后重试。');
  const entries = array(feed.entry), records = [], seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const rawId = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (/\/api\/errors(?:[/?#]|$)/.test(rawId)) throw new SearchError('arXiv 未能处理这次检索，请调整关键词后重试。');
    const match = /^https?:\/\/arxiv\.org\/abs\/([^?#]+)$/.exec(rawId);
    if (!match || !ID.test(match[1])) continue;
    const id = match[1], key = id.replace(/v\d+$/, '').toLowerCase(), title = plain(entry.title, 600);
    if (!title || seen.has(key)) continue;
    const authors = array(entry.author).map(author => plain(author?.name, 180)).filter(Boolean);
    const published = date(entry.published), updated = date(entry.updated);
    const abstract = plain(entry.summary, 6000);
    const record = { id, title, authors: authors.slice(0, 150), year: published ? Number(published.slice(0, 4)) : null, published, updated, abstract, url: 'https://arxiv.org/abs/' + id, pdfUrl: 'https://arxiv.org/pdf/' + id, categories: [...new Set(array(entry.category).map(category => plain(category?.['@_term'], 80)).filter(Boolean))].slice(0, 20) };
    const doi = plain(entry.doi, 250), journalRef = plain(entry.journal_ref, 1000);
    if (/^10\.\d{4,9}\/\S+$/i.test(doi)) record.doi = doi;
    if (journalRef) record.journalRef = journalRef;
    if (authors.length > 150) record.authorsTruncated = true;
    if (typeof entry.summary === 'string' && plain(entry.summary, 6001).length > 6000) record.abstractTruncated = true;
    records.push(record); seen.add(key);
    if (records.length === limit) break;
  }
  if (!records.length && (Number(feed.totalResults) > 0 || entries.length)) throw new SearchError('arXiv 返回的论文记录不完整，请稍后重试。');
  return records;
}

/**
 * @typedef {Object} LiteratureSearchOptions
 * @property {typeof fetch} [fetchImpl]
 * @property {(options: {signal: AbortSignal}) => Promise<() => Promise<void>>} [acquireLease]
 * @property {() => number} [now]
 * @property {(milliseconds: number, signal?: AbortSignal) => Promise<void>} [sleep]
 * @property {number} [intervalMs]
 * @property {number} [upstreamTimeoutMs]
 * @property {number} [requestWaitMs]
 * @property {number} [cacheTtlMs]
 * @property {number} [maxPending]
 */

/**
 * Local serialization/cache alone is per isolate. Production MUST inject the
 * shared D1 acquireLease({signal}) -> async release() adapter so all instances
 * respect arXiv's global 3-second/single-connection limit. Tests may inject fetch
 * and shorter intervals/timeouts; the route uses production defaults.
 * @param {LiteratureSearchOptions} [options]
 * @returns {(request: Request) => Promise<Response>}
 */
export function createLiteratureSearchHandler({ fetchImpl = globalThis.fetch, acquireLease, now = Date.now, sleep = delay, intervalMs = 3100, upstreamTimeoutMs = 14000, requestWaitMs = 24000, cacheTtlMs = 300000, maxPending = 6 } = {}) {
  const pending = new Map(), cache = new Map(), queue = [];
  let running = false, lastStarted = -Infinity;

  async function retrieve(task) {
    const signal = task.controller.signal;
    let release, timer, searchedAt = null, upstreamTimedOut = false;
    const upstream = new AbortController();
    const cancel = () => upstream.abort();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (signal.aborted) throw abortError();
      await sleep(Math.max(0, lastStarted + intervalMs - now()), signal);
      if (acquireLease) release = await waitForLiteratureLease(acquireLease, {signal, sleep, now});
      if (signal.aborted) throw abortError();
      lastStarted = now(); searchedAt = new Date(lastStarted).toISOString();
      timer = setTimeout(() => { upstreamTimedOut = true; upstream.abort(); }, upstreamTimeoutMs);
      const url = new URL(API);
      if (task.compiled.id) url.searchParams.set('id_list', task.compiled.id);
      else { url.searchParams.set('search_query', task.compiled.search); url.searchParams.set('sortBy', 'relevance'); url.searchParams.set('sortOrder', 'descending'); }
      url.searchParams.set('start', '0'); url.searchParams.set('max_results', String(task.candidateLimit));
      // Workers support manual redirects; the non-OK check rejects 3xx without following Location.
      let result = await fetchImpl(url.href, { method: 'GET', redirect: 'manual', headers: { Accept: 'application/atom+xml', 'User-Agent': 'YanjiResearch/1.0' }, signal: upstream.signal });
      // One short, bounded retry for a transient upstream 429. Keep the same
      // shared lease and respect arXiv's minimum three-second interval.
      const seconds = retryAfterSeconds(result.headers.get('retry-after'), now());
      if (result.status === 429 && seconds <= 5) {
        await result.body?.cancel();
        await sleep(Math.max(3100, seconds * 1000), upstream.signal);
        result = await fetchImpl(url.href, { method: 'GET', redirect: 'manual', headers: { Accept: 'application/atom+xml', 'User-Agent': 'YanjiResearch/1.0' }, signal: upstream.signal });
      }
      if (!result.ok) {
        await result.body?.cancel();
        if (result.status === 429) throw new SearchError('arXiv 请求较多，请稍后再试。', 429, retryAfterSeconds(result.headers.get('retry-after'), now()));
        throw new SearchError('暂时无法访问 arXiv，请稍后重试。', 502);
      }
      if (Number(result.headers.get('content-length')) > MAX_XML_BYTES) { await result.body?.cancel(); throw new SearchError('arXiv 返回的数据过大，请缩小检索范围。'); }
      const xml = await limitedText(result.body, MAX_XML_BYTES, upstream.signal);
      const records = parseArxivFeed(xml, task.candidateLimit);
      return { httpStatus: 200, payload: { status: records.length ? 'success' : 'no-results', provider: PROVIDER, query: task.query, searchedAt, records, cached: false } };
    } catch (error) {
      if (signal.aborted) return fail('检索已取消。', 499, task.query, searchedAt);
      if (upstreamTimedOut) return fail('arXiv 响应超时，请稍后重试。', 504, task.query, searchedAt);
      if (error instanceof SearchError) return fail(error.message, error.status, task.query, searchedAt, error.retryAfter);
      if (error?.status === 429) return fail('文献检索正在处理中，请稍后再试。', 429, task.query, searchedAt, error.retryAfter || 4);
      if (error?.status === 503) return fail('文献检索服务暂时不可用，请稍后重试。', 503, task.query, searchedAt);
      return fail('暂时无法访问 arXiv，请稍后重试。', 502, task.query, searchedAt);
    } finally {
      clearTimeout(timer); signal.removeEventListener('abort', cancel);
      if (release) { try { await release(); } catch { /* The shared lease expires safely; never invent an upstream error. */ } }
    }
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const task = queue.shift(), result = await retrieve(task);
        if (result.httpStatus === 200 && !task.controller.signal.aborted) {
          cache.delete(task.key); cache.set(task.key, { result, expires: now() + cacheTtlMs });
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
      const timer = setTimeout(() => finish(fail('文献检索较忙，请稍后再试。', 429, task.query, null, 4)), requestWaitMs);
      const cancel = () => finish(fail('检索已取消。', 499, task.query));
      function finish(value) {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        task.subscribers--;
        if (!task.done && task.subscribers === 0) task.controller.abort();
        resolve(value);
      }
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
      task.promise.then(finish);
    });
  }

  return async function handle(request) {
    let query = '';
    const errorResponse = result => response(result.payload, result.httpStatus, result.retryAfter);
    try {
      const origin = request.headers.get('origin');
      if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') return errorResponse(fail('请从研迹页面发起检索。', 403));
      if (request.method !== 'POST') return errorResponse(fail('此接口仅接受 POST 请求。', 405));
      if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') || '')) return errorResponse(fail('请发送 JSON 格式的检索请求。', 415));
      if (Number(request.headers.get('content-length')) > MAX_INPUT_BYTES) return errorResponse(fail('检索词过长，请缩短后重试。', 413));
      let input;
      try { input = JSON.parse(await limitedText(request.body, MAX_INPUT_BYTES, request.signal)); } catch (error) {
        if (request.signal.aborted) return errorResponse(fail('检索已取消。', 499));
        return errorResponse(fail('检索请求格式不正确或内容过长。', 400));
      }
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.query !== 'string') return errorResponse(fail('请输入论文主题、英文标题或 arXiv 编号。', 400));
      query = input.query.trim().replace(/\s+/g, ' ');
      if (!query || query.length > 240 || /[\u0000-\u001f\u007f]/.test(query)) return errorResponse(fail('检索词需为 1 至 240 个字符。', 400));
      const candidateLimit = literatureLimits(input.scope).perProvider;
      const limit = input.limit === undefined ? 3 : input.limit;
      if (!Number.isInteger(limit) || limit < 1 || limit > candidateLimit) return errorResponse(fail('论文数量需为 1 至 ' + candidateLimit + '。', 400, query));
      const compiled = compileArxivQuery(query), key = JSON.stringify([compiled,candidateLimit]);
      const remembered = cache.get(key);
      if (remembered && remembered.expires > now()) return response({ ...remembered.result.payload, query, records: remembered.result.payload.records.slice(0, limit), cached: true });
      cache.delete(key);
      let task = pending.get(key);
      if (task?.controller.signal.aborted) return errorResponse(fail('上次检索正在结束，请稍后重试。', 429, query, null, 1));
      if (!task) {
        if (pending.size >= maxPending) return errorResponse(fail('文献检索较忙，请稍后重试。', 429, query, null, 4));
        task = { key, query, compiled, candidateLimit, controller: new AbortController(), subscribers: 0, done: false };
        task.promise = new Promise(resolve => { task.resolve = resolve; });
        pending.set(key, task); queue.push(task);
      }
      const waiting = subscribe(task, request.signal);
      void pump();
      const result = await waiting;
      return response({ ...result.payload, query, records: result.payload.records.slice(0, limit) }, result.httpStatus, result.retryAfter);
    } catch (error) {
      return errorResponse(fail(error instanceof SearchError ? error.message : '文献检索服务暂时不可用，请稍后重试。', error instanceof SearchError ? error.status : 503, query));
    }
  };
}

// The production route creates its own instance with the D1 lease adapter.
// This export is useful for a local, single-process preview and direct tests.
export const handleLiteratureSearch = createLiteratureSearchHandler();
