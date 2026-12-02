import {readBoundedBytes} from './academic-literature.js';
import {normalizeAcademicTemplateLayout} from './academic-template-layout.js';
import {parseAttachment} from './document-attachments.js';
import {cleanLiteratureQuery,searchLiterature} from './literature-search.js';

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 12_000;
const MAX_CACHED = 24;
const PMC_ID = /^PMC[1-9]\d{0,9}$/;
const PMID = /^[1-9]\d{0,9}$/;
const samples = new Map();

function venueKey(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFKC').toLowerCase()
    .replace(/[‘’]/g,"'").replace(/[‐‑–]/g,'-')
    .replace(/\./g,'').replace(/\s+/g,' ').trim();
}

function awaitOrCancel(task, signal) {
  if (!signal) return task;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const cancel = () => finish(null);
    const finish = value => {
      signal.removeEventListener('abort',cancel);
      resolve(value);
    };
    signal.addEventListener('abort',cancel,{once:true});
    task.then(finish,() => finish(null));
  });
}

async function samplePdf(record, {signal,fetchImpl,parse}) {
  const params = new URLSearchParams({provider:'pmc',format:'pdf',id:record.pmcid,pmid:record.id});
  const response = await fetchImpl('/api/literature/fulltext?' + params, {
    credentials:'same-origin', redirect:'error', headers:{Accept:'application/pdf'}, signal,
  });
  if (!response.ok || !/^application\/pdf\b/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    return null;
  }
  const blob = await readBoundedBytes(response,MAX_PDF_BYTES,signal);
  if (!blob || await blob.slice(0,5).text() !== '%PDF-') return null;
  signal.throwIfAborted();
  const file = new File([blob],record.pmcid + '.pdf',{type:'application/pdf'});
  const parsed = await parse(file,{profile:'chat',templateLayout:true,signal});
  const layout = normalizeAcademicTemplateLayout({...parsed?.templateLayout,headings:[]});
  if (!layout?.styles.body?.size || !layout.page.width || !layout.page.height) return null;
  return {layout,source:{title:record.title,url:`https://pmc.ncbi.nlm.nih.gov/articles/${record.pmcid}/`}};
}

async function findSample(journal, key, options) {
  const {signal,search,fetchImpl} = options;
  const result = await search(journal,{signal,fetchImpl,providers:['pubmed'],limit:5,scope:'journal'});
  signal.throwIfAborted();
  if (result?.status !== 'success') return null;
  const matching = result.records.filter(record => record.provider === 'PubMed' && record.title &&
    PMC_ID.test(record.pmcid) && PMID.test(record.id) &&
    [record.journalRef,record.journalAbbreviation].some(venue => venueKey(venue) === key));
  for (const record of matching.slice(0,3)) {
    signal.throwIfAborted();
    try {
      const match = await samplePdf(record,options);
      if (match) return match;
    } catch {
      signal.throwIfAborted();
    }
  }
  return null;
}

export async function findJournalSampleLayout(journalName, {
  signal, search = searchLiterature, fetchImpl = globalThis.fetch, parse = parseAttachment, timeoutMs = TIMEOUT_MS,
  cache = search === searchLiterature && fetchImpl === globalThis.fetch && parse === parseAttachment ? samples : new Map(),
} = {}) {
  if (signal?.aborted || typeof journalName !== 'string') return null;
  const normalized = journalName.normalize('NFKC');
  if (/["“”\[\]<>\\\x00-\x1f\x7f]/u.test(normalized)) return null;
  const journal = normalized.trim().replace(/\s+/g,' ');
  if (!journal || journal.length > 160 || cleanLiteratureQuery(journal) !== journal) return null;
  const key = venueKey(journal);
  let task = cache.get(key);
  if (!task) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(),Math.min(TIMEOUT_MS,Math.max(1,timeoutMs)));
    task = awaitOrCancel(findSample(journal,key,{signal:controller.signal,search,fetchImpl,parse}),controller.signal)
      .then(value => {
        clearTimeout(timer);
        if (!value && cache.get(key) === task) cache.delete(key);
        return value;
      });
    cache.set(key,task);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
  }
  const result = await awaitOrCancel(task,signal);
  return result ? structuredClone(result) : null;
}
