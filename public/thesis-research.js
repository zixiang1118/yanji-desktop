import { cleanLiteratureQuery, hasLocalOnlyScope, searchLiterature, selectLiteratureProviders } from './literature-search.js';
import { thesisId } from './thesis-document.js';
import { parseChartCsv } from './data-charts.js';
import { literatureLimits } from './literature-limits.js';
import { downloadEvidence, literatureDownload } from './academic-literature.js';

const oneLine = (value, limit) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, limit) : '';

export function thesisResearchEnabled(paper, request = '') {
  return paper.info?.researchScope !== 'off' && !hasLocalOnlyScope(paper.info?.requirements) && !hasLocalOnlyScope(request);
}

export function thesisSourceUrl(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.href.length <= 1200) return url.href;
  } catch { /* A local upload does not need a web URL. */ }
  return '';
}

export async function readThesisDatasetTable(source, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (source.searchKind !== 'dataset' || !source.bibliography?.doi) return null;
  const response = await fetchImpl('/api/thesis/dataset-file', {
    method:'POST', headers:{ 'Content-Type':'application/json' },
    body:JSON.stringify({ doi:source.bibliography.doi }), signal
  });
  if (!response.ok) return null;
  const readHeader = name => decodeURIComponent(response.headers.get('X-Yanji-Dataset-' + name) || '');
  const name = readHeader('Filename'), url = thesisSourceUrl(readHeader('URL'));
  if (!url || !/^[^/\\\u0000-\u001f]{1,174}\.(?:csv|tsv)$/iu.test(name)) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  signal?.throwIfAborted();
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) return null;
  const table = parseChartCsv(new TextDecoder('utf-8',{ fatal:true }).decode(bytes));
  if (table.columns.length < 2 || !table.rows.some(row => Object.values(row).some(value => String(value).trim()))) return null;
  return { source, name, url, license:readHeader('License').slice(0,300), bytes, columns:table.columns.slice(0,24), rowCount:table.rows.length };
}

function searchTerms(value, info, plannedOnly) {
  const fallback = cleanLiteratureQuery(info.title).slice(0, 150);
  const clean = keyword => {
    let query = cleanLiteratureQuery(keyword);
    for (const personal of [info.student, info.studentNo, info.advisor, info.team]) {
      if (personal?.trim().length > 1) query = query.split(personal.trim()).join(' ');
    }
    return query.replace(/\s+/g, ' ').trim().slice(0, 150);
  };
  const defaultQuery = !plannedOnly && value === undefined ? clean(fallback) : '';
  const dataset = clean(value?.dataset);
  return { academic:clean(value?.academic) || defaultQuery, web:clean(value?.web), ...(dataset ? {dataset} : {}) };
}

function academicMaterial(record, searchedAt) {
  const link = thesisSourceUrl(record.url);
  const openDocument = literatureDownload(record);
  return {
    id: thesisId(), kind: 'reference', type: 'external', searchKind: 'academic', searchProvider: record.provider,
    sourceKey: record.doi ? `doi:${record.doi.toLowerCase()}` : `${record.provider}:${record.id.replace(/v\d+$/, '').toLowerCase()}`,
    name: record.title, url: link, text: record.abstract || '', evidence: record.abstract ? '摘要' : '题录', searchedAt,
    ...(openDocument ? {openDocument} : {}),
    bibliography: { title: record.title, authors: record.authors, venue: record.journalRef || (record.provider === 'arXiv' ? 'arXiv' : ''), year: record.year,
      published: record.published, doi: record.doi, type: record.provider === 'arXiv' || record.type === 'posted-content' ? 'preprint' : record.type || (record.provider === 'PubMed' ? 'journal-article' : ''),
      volume: record.volume, issue: record.issue, pages: record.pages, publisher: record.publisher }
  };
}

export async function readThesisOpenDocuments(candidates, {signal,readFile,saveFile,download = downloadEvidence,onProgress} = {}) {
  let next = 0, read = 0, filesOnly = 0, finished = 0;
  const readNext = async () => {
    while (next < candidates.length) {
      signal?.throwIfAborted();
      const record = candidates[next++];
      let full;
      try {
        const originalFile = record.originalFilename && await readFile?.(record.id);
        full = await download(record.openDocument,{signal, retainFile:true, retainBody:true, originalFile});
      } catch { signal?.throwIfAborted(); }
      signal?.throwIfAborted();
      if (full?.file) {
        record.originalFilename = full.file.name;
        saveFile?.(record.id,full.file);
        if (!full.text?.trim()) filesOnly++;
      }
      if (full?.text?.trim()) {
        if (record.evidence === '摘要') record.abstract = record.text;
        record.text = full.text;
        record.fullTextCoverage = full.coverage || {extractedCharacters:full.text.length};
        if (full.pdfMapping) record.pages = full.pdfMapping.pages;
        if (full.referenceFigures?.length) record.referenceFigures = full.referenceFigures;
        record.evidence = full.coverage?.truncated ? '开放全文正文（已截断）' : '开放全文正文';
        read++;
      }
      if (full?.text || full?.file) record.fullTextUrl = full.url;
      onProgress?.(++finished,candidates.length);
    }
  };
  await Promise.all(Array.from({length:Math.min(candidates.length,3)},readNext));
  return {read,filesOnly,unread:candidates.length - read};
}

async function searchWeb(query, signal, fetchImpl, kind = 'web') {
  const timeout = AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(20000)]);
  const response = await fetchImpl('/api/thesis/web-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, limit:3, ...(kind === 'dataset' ? {kind} : {}) }), signal: timeout });
  if (!response.ok) throw Error('网页检索未能完成。');
  const value = await response.json();
  const providers = kind === 'dataset' ? ['DataCite'] : ['网页聚合检索','Bing','维基百科'];
  const sources = Array.isArray(value?.sources) ? value.sources.filter(item => providers.includes(item?.provider) && ['success', 'no-results', 'error'].includes(item.status)).slice(0, 2) : [];
  const records = Array.isArray(value?.records) ? value.records.slice(0, 4).flatMap(record => {
    const url = thesisSourceUrl(record?.url), title = oneLine(record?.title, 260), text = oneLine(record?.excerpt,16000);
    if (!url || !title || !text && kind !== 'dataset' || !sources.some(source => source.provider === record.provider && source.status === 'success')) return [];
    const site = oneLine(record.site, 100), searchedAt = oneLine(record.searchedAt, 30);
    const authors = Array.isArray(record.authors) ? record.authors.map(name => oneLine(name,180)).filter(Boolean).slice(0,24) : [];
    const published = oneLine(record.published,30), modified = oneLine(record.modified,30);
    const evidence = ['网页导言','网页正文摘录','数据集题录','数据文件摘录'].includes(record.evidence) ? record.evidence : '网页摘要';
    return [{ id:thesisId(), kind:'reference', type:'external', searchKind:kind, searchProvider:record.provider, sourceKey:`url:${url}`,
      name:title, url, text, evidence, searchedAt, ...(record.dataUrl && kind === 'dataset' ? {dataUrl:thesisSourceUrl(record.dataUrl)} : {}), bibliography:{title, authors, published, year:published.slice(0,4), ...(modified ? {modified} : {}),
        venue:site, type:kind === 'dataset' ? 'dataset' : 'web', ...(kind === 'dataset' ? {doi:oneLine(record.doi,250)} : {})} }];
  }) : [];
  return { sources, records };
}

export function mergeThesisResearchMaterials(paper, candidates) {
  const keys = item => [item.sourceKey, item.bibliography?.doi ? `doi:${String(item.bibliography.doi).toLowerCase()}` : ''].filter(Boolean);
  const byKey = new Map(paper.materials.flatMap(item => keys(item).map(key => [key,item])));
  const added = [];
  for (const record of candidates) {
    const existing = keys(record).map(key => byKey.get(key)).find(Boolean);
    if (existing) {
      if (!existing.openDocument && record.openDocument) existing.openDocument = record.openDocument;
      if (existing.searchKind === 'academic' && existing.evidence === '题录' && record.evidence === '摘要' && record.text) {
        Object.assign(existing, { text:record.text, evidence:record.evidence, searchProvider:record.searchProvider,
          url:record.url || existing.url, searchedAt:record.searchedAt });
      }
      if (['web','dataset'].includes(existing.searchKind) && record.text && (!existing.text || ['网页正文摘录','数据文件摘录'].includes(record.evidence))) {
        Object.assign(existing, { text:record.text, evidence:record.evidence, searchedAt:record.searchedAt });
        if (record.dataUrl) existing.dataUrl = record.dataUrl;
        for (const [key,value] of Object.entries(record.bibliography || {})) {
          if (!existing.bibliography?.[key]?.length && value?.length) (existing.bibliography ||= {})[key] = value;
        }
      }
      continue;
    }
    for (const key of keys(record)) byKey.set(key,record);
    paper.materials.push(record);
    added.push(record);
  }
  return added;
}

const queryKey = (kind, query, providers = []) => JSON.stringify([kind, query.normalize('NFKC').toLowerCase(), providers]);

function knownSearches(paper) {
  const latest = paper.research?.latest;
  const history = paper.research?.history || [];
  if (!latest?.queries || !latest.sources?.length || history.length) return history;
  const academicNames = new Set(['arXiv', 'PubMed', 'Crossref']);
  const materials = paper.materials.filter(item => latest.ids?.includes(item.id));
  return ['academic','web','dataset'].flatMap(kind => {
    const query = latest.queries[kind];
    const sources = latest.sources.filter(source => kind === 'academic' ? academicNames.has(source.provider)
      : kind === 'dataset' ? source.provider === 'DataCite' : ['网页聚合检索','Bing','维基百科'].includes(source.provider));
    const ids = materials.filter(item => item.searchKind === kind).map(item => item.id);
    if (!query || !sources.some(source => source.status !== 'error') || !ids.length && sources.some(source => source.status === 'success')) return [];
    const providers = kind === 'academic' ? sources.map(source => source.provider.toLowerCase()).sort() : [];
    return [{ key:queryKey(kind, query, providers), ids, sources }];
  });
}

export async function retrieveThesisResearch(paper, planned, { signal, request = '', plannedOnly = false, fetchImpl = globalThis.fetch, literature = searchLiterature } = {}) {
  if (!thesisResearchEnabled(paper, request)) return { queries:{}, records:[], sources:[], searches:[] };
  const queries = searchTerms(planned, paper.info, plannedOnly);
  const available = selectLiteratureProviders(request || paper.info.requirements || '');
  const providers = Array.isArray(planned?.providers) ? available.filter(provider => planned.providers.includes(provider)) : available;
  const history = knownSearches(paper);
  const materials = new Map(paper.materials.map(item => [item.id,item]));
  const collect = async (kind, query, providerIds, fallback, fetchResults) => {
    const key = queryKey(kind, query, [...providerIds].sort());
    const cached = planned?.refresh !== true && history.find(search => search.key === key && search.ids.every(id => materials.has(id)));
    if (cached) return { key, sources:cached.sources, records:cached.ids.map(id => materials.get(id)), reused:true };
    try {
      const result = await fetchResults();
      if (result?.sources?.length) return { key, ...result };
    } catch {
      signal?.throwIfAborted();
    }
    return { key, sources:[{ provider:fallback, status:'error', count:0 }], records:[] };
  };
  const searches = (await Promise.all([
    queries.academic && providers.length ? collect('academic',queries.academic,providers,'论文库检索',async () => {
      const papers = await literature(queries.academic, { signal, providers, scope:'thesis', limit:literatureLimits('thesis').total, timeoutMs:22000, fetchImpl });
      return { sources:papers?.sources, records:papers?.status === 'success' ? papers.records.map(record => academicMaterial(record,papers.searchedAt)) : [] };
    }) : null,
    queries.web ? collect('web',queries.web,[],'网页检索',() => searchWeb(queries.web,signal,fetchImpl)) : null,
    queries.dataset ? collect('dataset',queries.dataset,[],'DataCite',() => searchWeb(queries.dataset,signal,fetchImpl,'dataset')) : null
  ])).filter(Boolean);
  signal?.throwIfAborted();
  return { queries, searches, sources:searches.flatMap(search => search.sources), records:searches.flatMap(search => search.records) };
}

export function storeThesisResearch(paper, evidence, { initial = false, time } = {}) {
  const history = new Map(knownSearches(paper).map(search => [search.key,search]));
  const keys = item => [item.id, item.sourceKey, item.bibliography?.doi?.toLowerCase()].filter(Boolean);
  mergeThesisResearchMaterials(paper, evidence.records);
  const byKey = new Map(paper.materials.flatMap(item => keys(item).map(key => [key,item])));
  const found = new Map();
  for (const search of evidence.searches) {
    const ids = [...new Set(search.records.flatMap(record => {
      const match = keys(record).map(key => byKey.get(key)).find(Boolean);
      if (!match) return [];
      found.set(match.id,match);
      return [match.id];
    }))];
    if (search.sources.some(source => source.status === 'success' || source.status === 'no-results')) {
      history.delete(search.key);
      history.set(search.key, { key:search.key, ids, sources:search.sources });
    }
  }
  paper.research = {
    ...paper.research,
    ...(initial ? { initial:true } : {}),
    history:[...history.values()].slice(-12),
    latest:{ queries:evidence.queries, sources:evidence.sources, ids:[...found.keys()], time }
  };
  return [...found.values()];
}
