import { XMLParser } from 'fast-xml-parser';
import { array, clean, doiUrl, doiValue, readText } from './literature-providers.mjs';

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const plain = (value, length) => clean(typeof value === 'string' ? value.replace(/<\/?(?:br|p|div)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ') : '', length);

function pageUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 1200) return '';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host.includes('.') || url.port || /^(?:\d+\.){3}\d+$/.test(host) || host.includes(':') ||
        /\.(?:local|localhost|internal|home|lan|arpa)$/.test(host) ||
        [...url.searchParams.keys()].some(key => /^(?:token|api[_-]?key|password|secret|signature|x-amz-.+|access_token)$/i.test(key))) return '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}

async function getJson(fetchImpl, url, signal, headers = {}) {
  const response = await fetchImpl(url, {
    signal, redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'YanjiResearch/0.1 (https://yanji-research.yanji-research-20261025.workers.dev/)', ...headers }
  });
  if (!response.ok) throw Error('上游网页检索未能完成。');
  return JSON.parse(await readText(response.body, 384000, signal));
}

async function bingSearch(fetchImpl, query, limit, signal) {
  const url = new URL('https://www.bing.com/search');
  url.search = new URLSearchParams({format:'rss', q:query});
  const response = await fetchImpl(url, {signal, redirect:'error', headers:{ Accept:'application/rss+xml' }});
  if (!response.ok) throw Error('网页搜索暂时不可用。');
  const rss = await readText(response.body, 384000, signal);
  if (!/<rss\b/i.test(rss) || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(rss)) throw Error('搜索结果格式无效。');
  const channel = new XMLParser({processEntities:false, parseTagValue:false}).parse(rss)?.rss?.channel;
  return array(channel?.item).flatMap(item => {
    const link = pageUrl(clean(item?.link,1200)), title = plain(item?.title,260), excerpt = plain(item?.description,1600);
    return link && title && excerpt ? [{ url:link,title,excerpt,site:new URL(link).hostname,provider:'Bing' }] : [];
  }).slice(0,limit);
}

const dateFromMetadata = value => typeof value === 'string' && /^\d{4}(?:-\d{2}(?:-\d{2})?)?(?:T|\s|$)/.test(value)
  ? value.match(/^\d{4}(?:-\d{2}(?:-\d{2})?)?/)[0] : '';

async function readSearchHit(fetchImpl, record, signal) {
  // The reader receives only a public result URL. Its requests never inherit this app's cookies or headers.
  const payload = await getJson(fetchImpl, new URL('https://r.jina.ai/' + record.url), signal,
    {'X-With-Metadata':'true','X-Retain-Images':'none','X-Timeout':'8'});
  const page = payload?.data;
  const excerpt = clean(page?.content,16000);
  if (!excerpt || payload.code !== 200 || page.httpStatus !== 200 || pageUrl(page.url) !== record.url ||
      !pageUrl(page.finalUrl || page.url)) return record;
  const metadata = page.metadata || {};
  const authors = array(metadata.author || metadata.citation_author || metadata['dc.creator'])
    .map(name => plain(name,180)).filter(Boolean).slice(0,24);
  const published = dateFromMetadata(metadata['article:published_time'] || metadata.citation_publication_date || metadata.datePublished);
  return { ...record, title:plain(page.title,260) || record.title, excerpt, evidence:'网页正文摘录', authors, published };
}

async function datasetSearch(fetchImpl, query, limit, signal) {
  const url = new URL('https://api.datacite.org/dois');
  url.search = new URLSearchParams({query, 'resource-type-id':'dataset', 'page[size]':String(limit)});
  const payload = await getJson(fetchImpl,url,signal);
  if (!Array.isArray(payload?.data)) throw Error('数据集检索响应无效。');
  return payload.data.slice(0,limit).flatMap(record => {
    const meta = record?.attributes, doi = doiValue(meta?.doi);
    const title = plain(meta?.titles?.[0]?.title,260);
    if (!doi || !title || meta?.types?.resourceTypeGeneral !== 'Dataset') return [];
    const creators = array(meta.creators).map(creator => plain(creator?.name,180)).filter(Boolean).slice(0,24);
    const description = meta.descriptions?.find(item => item.descriptionType === 'Abstract') || meta.descriptions?.[0];
    const published = dateFromMetadata(meta.dates?.find(item => item.dateType === 'Issued')?.date) || dateFromMetadata(String(meta.publicationYear || ''));
    const dataUrl = array(meta.contentUrl).map(pageUrl).find(link => link && /\.(?:csv|tsv|json|txt)$/i.test(new URL(link).pathname));
    return [{ url:doiUrl(doi), doi,title,excerpt:plain(description?.description,12000), ...(dataUrl ? {dataUrl} : {}),
      site:plain(meta.publisher?.name || meta.publisher,160), provider:'DataCite', evidence:'数据集题录', authors:creators, published }];
  });
}

async function aggregateSearch(fetchImpl, endpoint, query, limit, signal) {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('聚合网页检索地址无效。');
  if (!url.pathname.endsWith('/search')) url.pathname = url.pathname.replace(/\/+$/, '') + '/search';
  url.searchParams.set('format', 'json');
  url.searchParams.set('q', query);
  const payload = await getJson(fetchImpl, url, signal);
  if (!Array.isArray(payload?.results)) throw Error('网页检索响应无效。');
  return payload.results.slice(0, 30).flatMap(hit => {
    const link = pageUrl(hit?.url), title = plain(hit?.title, 260), excerpt = plain(hit?.content, 1600);
    return link && title && excerpt ? [{ url: link, title, excerpt, site: new URL(link).hostname, provider: '网页聚合检索' }] : [];
  }).slice(0, limit);
}

async function wikiSearch(fetchImpl, query, limit, signal) {
  const host = /\p{Script=Han}/u.test(query) ? 'zh.wikipedia.org' : 'en.wikipedia.org';
  const url = new URL(`https://${host}/w/api.php`);
  for (const [key, value] of Object.entries({ action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrsearch: query, gsrnamespace: '0', gsrlimit: String(limit), prop: 'extracts', exlimit: String(limit), exintro: '1', explaintext: '1', exchars: '1200', maxlag: '5' })) url.searchParams.set(key, value);
  const payload = await getJson(fetchImpl, url, signal);
  if (payload?.error) throw Error('百科网页检索未能完成。');
  const pages = Array.isArray(payload?.query?.pages) ? payload.query.pages : [];
  const records = pages.sort((a, b) => (a.index || 0) - (b.index || 0)).flatMap(hit => {
    const title = plain(hit.title, 260), excerpt = clean(hit.extract, 1800);
    return Number.isSafeInteger(hit.pageid) && title && excerpt ? [{ url: `https://${host}/?curid=${hit.pageid}`, title, excerpt, site: '维基百科', provider: '维基百科', evidence: '网页导言' }] : [];
  }).slice(0, limit);
  return Promise.all(records.map(async record => {
    try {
      const article = new URL(`https://${host}/w/api.php`);
      article.search = new URLSearchParams({action:'query',format:'json',formatversion:'2',prop:'extracts|revisions',
        explaintext:'1',rvprop:'ids|timestamp',pageids:new URL(record.url).searchParams.get('curid')});
      const page = (await getJson(fetchImpl,article,signal))?.query?.pages?.[0];
      const revision = page?.revisions?.[0], text = clean(page?.extract,16000);
      if (String(page?.pageid) !== article.searchParams.get('pageids') || !text || !Number.isSafeInteger(revision?.revid)) return record;
      return {...record, excerpt:text, evidence:'网页正文摘录', authors:['维基百科编者'], modified:dateFromMetadata(revision.timestamp),
        url:`https://${host}/w/index.php?oldid=${revision.revid}`};
    } catch { return record; }
  }));
}

export function createThesisWebSearchHandler({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  return async (request, env = {}) => {
    const fail = (message, code) => json({ status: 'error', records: [], sources: [], error: message }, code);
    const origin = request.headers.get('origin');
    if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') return fail('请在研迹页面发起网页检索。', 403);
    if (request.method !== 'POST') return fail('网页检索使用 POST 请求。', 405);
    if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('content-type') || '')) return fail('网页检索需要 JSON。', 415);
    let input;
    try { input = JSON.parse(await readText(request.body, 4096, request.signal)); }
    catch { return fail('网页检索词格式不正确。', 400); }
    const query = typeof input?.query === 'string' ? input.query.trim().replace(/\s+/g, ' ') : '';
    if (!query || query.length > 150 || !/[\p{L}\p{N}]/u.test(query)) return fail('请输入有效的网页关键词。', 400);
    const limit = Math.min(4, Math.max(1, Number.isSafeInteger(input.limit) ? input.limit : 3));
    const sources = [];
    const run = async (provider, lookup) => {
      try {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(6500)]);
        const records = await lookup(signal);
        const searchedAt = new Date(now()).toISOString();
        sources.push({ provider, status: records.length ? 'success' : 'no-results', count: records.length, searchedAt });
        return records.map(record => ({ ...record, searchedAt }));
      } catch {
        sources.push({ provider, status: 'error', count: 0 });
        return [];
      }
    };
    const endpoint = typeof env.THESIS_SEARXNG_URL === 'string' ? env.THESIS_SEARXNG_URL.trim() : '';
    let records;
    if (input.kind === 'dataset') {
      records = await run('DataCite', signal => datasetSearch(fetchImpl,query,limit,signal));
      const signal = AbortSignal.any([request.signal,AbortSignal.timeout(9500)]);
      records = await Promise.all(records.map(async record => {
        if (!record.dataUrl) return record;
        const file = await readSearchHit(fetchImpl,{url:record.dataUrl},signal).catch(() => null);
        return file?.evidence === '网页正文摘录' ? { ...record,evidence:'数据文件摘录',
          excerpt:[record.excerpt.slice(0,1500),file.excerpt.slice(0,14000)].filter(Boolean).join('\n\n') } : record;
      }));
    } else {
      records = endpoint ? await run('网页聚合检索', signal => aggregateSearch(fetchImpl, endpoint, query, limit, signal)) :
        await run('Bing', signal => bingSearch(fetchImpl, query, limit, signal));
      if (records.length) {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(9500)]);
        records = await Promise.all(records.map(record => readSearchHit(fetchImpl,record,signal).catch(() => record)));
      } else if (!request.signal.aborted) records = await run('维基百科', signal => wikiSearch(fetchImpl, query, limit, signal));
    }
    if (request.signal.aborted) return fail('检索已取消。', 499);
    const status = records.length ? 'success' : sources.every(source => source.status === 'error') ? 'error' : 'no-results';
    return json({ status, records, sources, ...(status === 'error' ? { error: '网页检索来源暂时无法连接。' } : {}) });
  };
}
