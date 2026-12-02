import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {retryAfterSeconds} from './literature-lease-wait.mjs';
import { literatureLimits } from '../public/literature-limits.js';

export const PROVIDERS = { arxiv: 'arXiv', pubmed: 'PubMed', crossref: 'Crossref' };
export const MAX_BYTES = 2 * 1024 * 1024;
const CROSSREF_PAPER_TYPES = new Set(['journal-article', 'proceedings-article', 'posted-content']);
export const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
export const abortError = () => Object.assign(new Error('检索已取消。'), { name: 'AbortError' });
export class ProviderError extends Error {
  constructor(message, status = 502, retryAfter) { super(message); this.status = status; this.retryAfter = retryAfter; }
}
export function clean(value, max = 6000) {
  if (typeof value !== 'string') return '';
  return value.replace(/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});/gi, entity => {
    const basic = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
    if (basic[entity]) return basic[entity];
    if (!entity.startsWith('&#')) return entity;
    const number = entity[2].toLowerCase() === 'x' ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10);
    return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : '';
  }).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
export function doiValue(value) {
  if (typeof value !== 'string') return null;
  const doi = value.trim().replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  return doi.length <= 250 && /^10\.\d{4,9}\/[^\s<>"\\]+$/i.test(doi) ? doi : null;
}
export const doiUrl = doi => 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
export function pmidValue(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim().replace(/^pmid:\s*/i, '').replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//i, '').replace(/\/$/, '');
  return /^[1-9]\d{0,9}$/.test(id) ? id : null;
}
export function delay(milliseconds, signal) {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, milliseconds);
    function done() { signal?.removeEventListener('abort', cancel); resolve(); }
    function cancel() { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(abortError()); }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
export async function readText(body, limit, signal) {
  if (!body) return '';
  const reader = body.getReader(), decoder = new TextDecoder();
  let count = 0, text = '';
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      if (signal?.aborted) throw abortError();
      const chunk = await reader.read();
      if (signal?.aborted) throw abortError();
      if (chunk.done) break;
      count += chunk.value.byteLength;
      if (count > limit) { await reader.cancel(); throw new ProviderError('数据库返回的数据过大，请缩小检索范围。'); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally { signal?.removeEventListener('abort', cancel); reader.releaseLock(); }
}

// Fixed upstream hosts only. Redirects are rejected, including on Workers.
async function fetchText(url, context, accept, allowMissing = false) {
  if (!['https://eutils.ncbi.nlm.nih.gov', 'https://api.crossref.org'].includes(url.origin)) throw new ProviderError('数据库地址无效。');
  // Workers' host fetch rejects an arbitrary object as its receiver.
  const fetchImpl = context.fetchImpl;
  let result = await fetchImpl(url.href, { method: 'GET', redirect: 'manual', headers: { Accept: accept, 'User-Agent': 'YanjiResearch/1.0' }, signal: context.signal });
  // NCBI may rate-limit a shared egress address even when our own requests
  // are spaced. Retry once only after a short Retry-After, under the lease.
  const retrySeconds=retryAfterSeconds(result.headers.get('retry-after'));
  if (url.origin==='https://eutils.ncbi.nlm.nih.gov' && result.status===429 && retrySeconds<=5) {
    await result.body?.cancel();
    await context.sleep(Math.max(400,retrySeconds*1000), context.signal);
    result=await fetchImpl(url.href, { method:'GET',redirect:'manual',headers:{Accept:accept,'User-Agent':'YanjiResearch/1.0'},signal:context.signal });
  }
  if (!result.ok) {
    await result.body?.cancel();
    if (allowMissing && result.status === 404) return null;
    if (result.status === 429) throw new ProviderError('数据库请求较多，请稍后再试。', 429, retryAfterSeconds(result.headers.get('retry-after')));
    throw new ProviderError('暂时无法访问数据库，请稍后重试。');
  }
  if (Number(result.headers.get('content-length')) > MAX_BYTES) { await result.body?.cancel(); throw new ProviderError('数据库返回的数据过大，请缩小检索范围。'); }
  return readText(result.body, MAX_BYTES, context.signal);
}
function parseJson(text) {
  try { return JSON.parse(text); } catch { throw new ProviderError('数据库返回的数据格式不正确，请稍后重试。'); }
}

// Metadata is untrusted data. No DTD or external entity is fetched or expanded.
// PubMed's standard *external-only* declaration is removed before parsing;
// internal subsets, ENTITY declarations and any other DTD are rejected.
export function parsePubmedXml(xml, expectedIds, limit = literatureLimits().perProvider) {
  if (/<!\s*ENTITY\b/i.test(xml)) throw new ProviderError('PubMed 返回了不安全的数据。');
  const declarations = xml.match(/<!\s*DOCTYPE[\s\S]*?>/gi) || [];
  for (const declaration of declarations) {
    if (!/^<!DOCTYPE\s+PubmedArticleSet\s+PUBLIC\s+"-\/\/NLM\/\/DTD PubMedArticle[^"\[\]]*"\s+"https:\/\/dtd\.nlm\.nih\.gov\/ncbi\/pubmed\/out\/pubmed_\d+\.dtd"\s*>$/i.test(declaration)) throw new ProviderError('PubMed 返回了不安全的数据。');
    xml = xml.replace(declaration, '');
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) || XMLValidator.validate(xml) !== true) throw new ProviderError('PubMed 返回了无法读取的数据。');
  let parsed;
  try { parsed = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, processEntities: false, trimValues: false }).parse(xml); } catch { throw new ProviderError('PubMed 返回了无法读取的数据。'); }
  const children = (nodes, tag) => array(nodes).filter(node => Object.hasOwn(node, tag));
  const child = (nodes, tag) => children(nodes, tag)[0]?.[tag] || [];
  const text = nodes => array(nodes).map(node => typeof node === 'string' ? node : Object.entries(node).filter(([key]) => key !== ':@').map(([key, value]) => key === '#text' ? String(value) : text(value)).join('')).join('');
  const value = (nodes, tag, max) => clean(text(child(nodes, tag)), max);
  const roots = children(parsed, 'PubmedArticleSet');
  if (roots.length !== 1) throw new ProviderError('PubMed 返回的数据格式不完整。');
  const entries = children(roots[0].PubmedArticleSet, 'PubmedArticle'), records = [], seen = new Set();
  if (children(roots[0].PubmedArticleSet, 'ERROR').length) throw new ProviderError('PubMed 未能完成检索。');
  for (const entry of entries) {
    const citation = child(entry.PubmedArticle, 'MedlineCitation'), article = child(citation, 'Article');
    const id = value(citation, 'PMID', 20), title = value(article, 'ArticleTitle', 600);
    if (!pmidValue(id) || !title || seen.has(id) || (expectedIds && !expectedIds.has(id))) continue;
    const authorNodes = children(child(article, 'AuthorList'), 'Author');
    const authors = authorNodes.map(author => value(author.Author, 'CollectiveName', 180) || clean([value(author.Author, 'ForeName', 100) || value(author.Author, 'Initials', 100), value(author.Author, 'LastName', 100)].filter(Boolean).join(' '), 180)).filter(Boolean);
    const abstract = children(child(article, 'Abstract'), 'AbstractText').map(node => {
      const label = clean(node[':@']?.['@_Label'], 100), body = clean(text(node.AbstractText), 6001);
      return body ? (label ? label + ': ' : '') + body : '';
    }).filter(Boolean).join('\n');
    const journal = child(article, 'Journal'), pubDate = child(child(journal, 'JournalIssue'), 'PubDate');
    const yearText = value(pubDate, 'Year', 4) || /\b(?:18|19|20|21)\d{2}\b/.exec(value(pubDate, 'MedlineDate', 100))?.[0];
    const year = /^\d{4}$/.test(yearText || '') ? Number(yearText) : null;
    const monthText = value(pubDate, 'Month', 20), dayText = value(pubDate, 'Day', 2);
    const month = /^\d{1,2}$/.test(monthText) ? Number(monthText) : ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].findIndex(name => name.toLowerCase() === monthText.slice(0, 3).toLowerCase()) + 1;
    const published = fullDate(year, month, /^\d{1,2}$/.test(dayText) ? Number(dayText) : null);
    const record = { provider: 'PubMed', id, pmid: id, title, authors: authors.slice(0, 150), year, published, updated: null, abstract: abstract.slice(0, 6000), url: 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/', pdfUrl: '', categories: [] };
    const ids = children(child(child(entry.PubmedArticle, 'PubmedData'), 'ArticleIdList'), 'ArticleId');
    const doi = ids.filter(node => node[':@']?.['@_IdType'] === 'doi').map(node => doiValue(clean(text(node.ArticleId), 250))).find(Boolean);
    if (doi) record.doi = doi;
    const pmcid = ids.filter(node => node[':@']?.['@_IdType'] === 'pmc').map(node => clean(text(node.ArticleId), 30)).find(value => /^PMC[1-9]\d{0,9}$/i.test(value));
    if (pmcid) record.pmcid = pmcid.toUpperCase();
    const journalRef = value(journal, 'Title', 1000); if (journalRef) record.journalRef = journalRef;
    const journalAbbreviation = value(journal, 'ISOAbbreviation', 300); if (journalAbbreviation) record.journalAbbreviation = journalAbbreviation;
    if (authors.length > 150) record.authorsTruncated = true;
    if (abstract.length > 6000) record.abstractTruncated = true;
    records.push(record); seen.add(id); if (records.length === limit) break;
  }
  if (!records.length && (entries.length || expectedIds?.size)) throw new ProviderError('PubMed 返回的论文记录不完整。');
  return records;
}
function fullDate(year, month, day) {
  if (!year || !month || !day || month > 12 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().replace('.000Z', 'Z') : null;
}
export function compilePubmedQuery(query) {
  const pmid = pmidValue(query); if (pmid) return { pmid };
  const tagged = /^\s*(?:"([^"]+)"|([^"\s]+?))\s*\[(?:doi|aid|article identifier)\]\s*$/i.exec(query);
  const doi = doiValue(tagged ? tagged[1] || tagged[2] : query);
  if (doi) return { term: '"' + doi + '"[AID]' };
  const exact = /^["“]([^"“”]+)["”]$/.exec(query);
  // The simple compiler cannot faithfully interpret PubMed field tags,
  // grouping, OR or NOT. Reject instead of treating those operators as
  // ordinary words and silently changing the requested search semantics.
  if (!exact && (/["“”\[\]()]/.test(query) || /\b(?:OR|NOT)\b/i.test(query)))
    throw new ProviderError('PubMed 暂不支持 OR、NOT、括号或字段标签检索式；请输入简短主题，或用双引号搜索完整标题。',400);
  const words = (exact ? exact[1] : query).match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) || [];
  if (!words.length || words.length > 32) throw new ProviderError('请输入简短的主题、标题、PMID 或 DOI。', 400);
  const terms=exact?words:words.filter(word=>!/^AND$/i.test(word));
  if (!terms.length) throw new ProviderError('请输入简短的主题、标题、PMID 或 DOI。',400);
  return { term: exact ? '"' + terms.join(' ') + '"[Title]' : [...new Set(terms)].map(word => '"' + word + '"[All Fields]').join(' AND ') };
}
function relaxedPubmedQuery(query) {
  // Do not silently weaken identifiers, quoted titles, or Boolean expressions.
  if (pmidValue(query) || doiValue(query) || /["“”\[\]()]|\b(?:AND|OR|NOT)\b/i.test(query)) return null;
  const words=query.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g) || [];
  if (/[^\x00-\x7f]/.test(query) || words.length<3 || words.length>8) return null;
  const remaining=words.slice(0,-1);
  if (remaining.filter(word=>word.length>=3).length<2) return null;
  return remaining.join(' ');
}
export async function searchPubmed(query, context) {
  const limit = literatureLimits(context.scope).perProvider;
  const journalSearch = context.scope === 'journal';
  const compiled = journalSearch ? { term: '"' + query + '"[Journal] AND "pubmed pmc"[sb]' } : compilePubmedQuery(query);
  let ids;
  if (compiled.pmid) ids = [compiled.pmid];
  else {
    const search = async term => {
      const url = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi');
      Object.entries({ db: 'pubmed', term, retmode: 'json', retmax: String(limit), sort: 'relevance', tool: 'YanjiResearch' }).forEach(([key, value]) => url.searchParams.set(key, value));
      const result = parseJson(await fetchText(url, context, 'application/json'))?.esearchresult;
      if (!result || !/^\d+$/.test(String(result.count ?? '')) || !Array.isArray(result.idlist) || result.ERROR) throw new ProviderError('PubMed 未能完整处理检索，请调整关键词后重试。');
      const found=[...new Set(result.idlist.filter(id => typeof id === 'string' && pmidValue(id) === id))].slice(0, limit);
      if (!found.length && Number(result.count)>0) throw new ProviderError('PubMed 返回的编号不完整。');
      return found;
    };
    ids=await search(compiled.term);
    if (!ids.length && !journalSearch) {
      const relaxed=relaxedPubmedQuery(query);
      if (!relaxed) return [];
      await context.sleep(context.pubmedStepMs, context.signal);
      ids=await search(compilePubmedQuery(relaxed).term);
      context.onQueryRelaxed?.(relaxed);
      if (!ids.length) return [];
    }
    if (!ids.length) return [];
    await context.sleep(context.pubmedStepMs, context.signal);
  }
  const url = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi');
  Object.entries({ db: 'pubmed', id: ids.join(','), retmode: 'xml', tool: 'YanjiResearch' }).forEach(([key, value]) => url.searchParams.set(key, value));
  const xml = await fetchText(url, context, 'application/xml');
  // A nonexistent exact PMID is a valid empty EFetch set.
  const records = parsePubmedXml(xml, compiled.pmid ? undefined : new Set(ids), limit);
  if (records.some(record => !ids.includes(record.id))) throw new ProviderError('PubMed 返回的论文编号与请求不一致。');
  return records;
}
function stripMarkup(value, max) { return clean(typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ') : '', max); }
export function parseCrossrefWork(work) {
  if (!work || typeof work !== 'object') return null;
  const doi = doiValue(work.DOI), title = stripMarkup(array(work.title)[0], 600);
  if (!doi || !title) return null;
  const authors = array(work.author).map(author => clean(author?.name || [author?.given, author?.family].filter(value => typeof value === 'string').join(' '), 180)).filter(Boolean);
  // Deposited/indexed timestamps describe metadata updates, not publication.
  const parts = [work.published, work['published-print'], work['published-online'], work.issued].map(value => value?.['date-parts']?.[0]).find(value => Array.isArray(value) && Number.isInteger(value[0]) && value[0] >= 1000 && value[0] <= 3000);
  const abstract = stripMarkup(work.abstract, 6001);
  const record = { provider: 'Crossref', id: doi, doi, title, authors: authors.slice(0, 150), year: parts?.[0] ?? null, published: parts ? fullDate(parts[0], parts[1], parts[2]) : null, updated: null, abstract: abstract.slice(0, 6000), url: doiUrl(doi), pdfUrl: '', categories: [] };
  const type = clean(work.type, 80); if (type) record.type = type;
  const journal = stripMarkup(array(work['container-title'])[0], 1000); if (journal) record.journalRef = journal;
  for (const [key, value] of Object.entries({ volume: work.volume, issue: work.issue, pages: work.page || work['article-number'], publisher: work.publisher })) {
    const field = clean(value, 220);
    if (field) record[key] = field;
  }
  if (authors.length > 150) record.authorsTruncated = true;
  if (abstract.length > 6000) record.abstractTruncated = true;
  return record;
}
export async function searchCrossref(query, context) {
  const limit = literatureLimits(context.scope).perProvider;
  const exactDoi = doiValue(query), url = new URL('https://api.crossref.org/works' + (exactDoi ? '/' + encodeURIComponent(exactDoi) : ''));
  // Crossref also indexes books, chapters, datasets and peer-review reports.
  // Keyword searches select actual article/preprint types from 15 candidates;
  // an explicit DOI may identify any work type and is never filtered here.
  if (!exactDoi) {
    url.searchParams.set('query.bibliographic', query.replace(/^["“]|["”]$/g, ''));
    url.searchParams.set('rows', '15');
    // Crossref treats repeated values of one filter as OR, in one request.
    url.searchParams.set('filter', [...CROSSREF_PAPER_TYPES].map(type => 'type:' + type).join(','));
  }
  const text = await fetchText(url, context, 'application/json', !!exactDoi);
  if (text === null) return [];
  const data = parseJson(text);
  if (data?.status !== 'ok' || !data.message || (exactDoi ? data['message-type'] !== 'work' : !Array.isArray(data.message.items))) throw new ProviderError('Crossref 返回的数据格式不完整。');
  const items = exactDoi ? [data.message] : data.message.items.slice(0, 15).filter(work => CROSSREF_PAPER_TYPES.has(work?.type));
  const records = [], seen = new Set();
  for (const work of items) {
    const record = parseCrossrefWork(work), key = record?.doi.toLowerCase();
    if (!record || seen.has(key) || (exactDoi && key !== exactDoi.toLowerCase())) continue;
    records.push(record); seen.add(key);
    if (records.length === limit) break;
  }
  if (!records.length && items.length) throw new ProviderError('Crossref 返回的论文记录不完整。');
  return records;
}
