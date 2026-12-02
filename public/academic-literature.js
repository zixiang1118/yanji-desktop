import {parseAttachment} from './document-attachments.js';
import {resolveLiteratureQuery} from './literature-query.js';
import {cleanLiteratureQuery, hasLocalOnlyScope, redactLiteratureSensitiveText, searchLiterature, selectLiteratureProviders, suggestLiteratureQuery} from './literature-search.js';
import {sourcePdfMapping} from './writing-citations.js';

const MAX_SOURCES = 5;
const MAX_DOWNLOADS = 2;
const EXCERPT_CHARS = 12_000;
const PDF_BYTES = 10 * 1024 * 1024;
const XML_RESULT_BYTES = 3 * 1024 * 1024;
const PDF_PAGE = /^\[第 ([1-9]\d*) 页\][ \t]*\r?$/gm;
const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v[1-9]\d{0,3})?$/i;
const PMC_ID = /^PMC[1-9]\d{0,9}$/i;
const genericTerms = new Set('about and approach based by case cognitively comparison designing design empirical evaluation for from inspired investigation is its method methods model models new novel of on paper pilot research review robust study survey system systems the theoretical through to towards using with analysis'.split(' '));
const genericChinese = new Set('一种 个 基于 根据 有关 关于 针对 的 与 和 中 研究 方法 模型 系统 文章 论文 综述 结果 分析 实验 比较 视角 探索 应用'.split(' '));
const normalized = text => String(text || '').normalize('NFKC').toLowerCase();
const compact = text => String(text || '').replace(/\s+/g,' ').trim();
const taskSignal = (signal,ms) => signal ? AbortSignal.any([signal,AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

function scientificTerms(value) {
  const words = compact(value).match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) || [];
  const selected = words.filter(word => /\p{L}/u.test(word) && word.length >= 2 && word.length <= 45 && !genericTerms.has(word.toLowerCase()));
  return [...new Set(selected.map(word => word.toLowerCase()))].slice(0,6);
}

function topicOnly(paper) {
  // Use only the public-facing subject and discard manuscript subtitles, URLs,
  // local filenames and explicit study identifiers before deriving keywords.
  const subject = redactLiteratureSensitiveText(paper?.topic || paper?.title || '')
    .replace(/https?:\/\/\S+|(?:[a-z]:[\\/]|[\\/]{2})\S+/giu,' ')
    .split(/[:：\r\n。；]|\s[–—-]\s/)[0];
  return compact(subject.replace(/\([^)]*\)|（[^）]*）|\b(?:internal|confidential|draft)[-_ ]?[a-z0-9]*\b|\b[\w-]+\.(?:json|csv|docx?|pdf|txt)\b/gi,' ')).slice(0,140).trim();
}

async function paperQuery(paper, {model,apiKey,signal,prepareQuery}) {
  const subject = topicOnly(paper);
  if (!subject || /^(?:未命名论文|untitled(?: paper)?)$/i.test(subject)) return '';
  const suggested = suggestLiteratureQuery(subject);
  let terms = scientificTerms(suggested || (!/\p{Script=Han}/u.test(subject) && subject));
  if (terms.length) return terms.join(' ');
  if (model && apiKey && /\p{Script=Han}/u.test(subject)) {
    try {
      const translated = await prepareQuery(subject,{model,apiKey,signal:taskSignal(signal,4_000)});
      terms = scientificTerms(translated);
      if (terms.length && !terms.some(term => /\p{Script=Han}/u.test(term))) return terms.join(' ');
    } catch { signal?.throwIfAborted(); }
  }
  const topic = Array.from(new Intl.Segmenter('zh',{granularity:'word'}).segment(subject), ({segment,isWordLike}) => isWordLike ? segment : '')
    .filter(word => word.length > 1 && /\p{L}/u.test(word) && !genericChinese.has(word)).slice(0,6).join(' ');
  return cleanLiteratureQuery(topic).slice(0,120).trim();
}

export function literatureDownload(record) {
  const arxiv = record.provider === 'arXiv' ? record.id : record.sourceRefs?.find(ref => ref.provider === 'arXiv')?.id ||
    /^10\.48550\/arxiv\.(.+)$/i.exec(record.doi || '')?.[1];
  if (ARXIV_ID.test(arxiv || '')) return {provider:'arxiv',id:arxiv};
  if (PMC_ID.test(record.pmcid || '')) return {provider:'pmc',id:record.pmcid};
  return null;
}

async function literatureId(record) {
  const key = record.doi ? 'doi:' + normalized(record.doi) : `${record.provider}:${normalized(record.id).replace(/v\d+$/,'')}`;
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  return 'LIT-' + Array.from(new Uint8Array(bytes).slice(0,12),byte => byte.toString(16).padStart(2,'0')).join('');
}

function relevance(record, query) {
  const haystack = normalized(`${record.title}\n${record.abstract || ''}`).replace(/[‐‑–—]/g,'-');
  const terms = scientificTerms(query);
  const words = new Set(haystack.match(/[a-z]+/g));
  const matches = terms.filter(term => /^[a-z]{1,3}$/.test(term) ? words.has(term) :
    haystack.includes(term) || haystack.includes(term.replaceAll('-',' ')) ||
    (term.length >= 5 && /s$/.test(term) && haystack.includes(term.slice(0,-1))));
  return matches.length >= Math.min(terms.length,Math.max(2,Math.ceil(terms.length * 0.55)));
}

export async function readBoundedBytes(response, limit, signal) {
  if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); return null; }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  const abort = () => reader.cancel().catch(() => {});
  signal.addEventListener('abort',abort,{once:true});
  try {
    while (true) {
      signal.throwIfAborted();
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    signal.throwIfAborted();
    return new Blob(chunks);
  } finally {
    signal.removeEventListener('abort',abort);
    reader.releaseLock();
  }
}

function originalExcerpt(value) {
  const text = String(value || '').trim();
  if (text.length <= EXCERPT_CHARS) return text;
  const end = text.lastIndexOf('\n\n',EXCERPT_CHARS);
  return text.slice(0,end >= EXCERPT_CHARS * 0.8 ? end : EXCERPT_CHARS).trimEnd();
}

function excerptPdf(parsed) {
  let text = originalExcerpt(parsed.text);
  const {pdfMapping} = sourcePdfMapping(parsed);
  if (!pdfMapping) return {text};
  const pages = [...text.matchAll(PDF_PAGE)];
  const tail = pages.at(-1);
  if (tail && tail.index + tail[0].length === text.length) {
    text = text.slice(0,tail.index).trimEnd();
    pages.pop();
  }
  return {text,...(pages.length && {pdfMapping:{...pdfMapping,textPages:pages.length}})};
}

export async function downloadEvidence(document, {signal,fetchImpl = globalThis.fetch,parse = parseAttachment,retainFile = false,retainBody = false,originalFile}) {
  if (document?.provider === 'arxiv' ? !ARXIV_ID.test(document.id) : document?.provider !== 'pmc' || !PMC_ID.test(document.id)) return null;
  const pdf = document.provider === 'arxiv';
  if (pdf && originalFile instanceof Blob) return readPdf(originalFile);
  const boundedSignal = taskSignal(signal,45_000);
  const params = new URLSearchParams({provider:document.provider, id:document.id});
  let response;
  try {
    response = await fetchImpl('/api/literature/fulltext?' + params,{credentials:'same-origin',redirect:'error',
      signal:pdf ? taskSignal(boundedSignal,25_000) : boundedSignal});
  } catch { boundedSignal.throwIfAborted(); }
  if (!response?.ok) {
    await response?.body?.cancel();
    if (!pdf || ![undefined,404,502,503,504].includes(response?.status)) return null;
    // arXiv exposes CORS on canonical public PDFs. The fallback uses only the
    // validated identifier, sends no credentials, and refuses redirects.
    response = await fetchImpl(`https://arxiv.org/pdf/${document.id}`,{mode:'cors',credentials:'omit',redirect:'error',
      referrerPolicy:'no-referrer',signal:boundedSignal});
  }
  if (!response.ok) { await response.body?.cancel(); return null; }
  const type = response.headers.get('content-type') || '';
  if (pdf ? !/^application\/pdf\b/i.test(type) : !/^application\/json\b/i.test(type)) { await response.body?.cancel(); return null; }
  const blob = await readBoundedBytes(response,pdf ? PDF_BYTES : XML_RESULT_BYTES,boundedSignal);
  if (!blob) return null;
  if (!pdf) {
    const payload = JSON.parse(await blob.text());
    if (typeof payload.text !== 'string' || !payload.text.trim()) return null;
    const text = retainBody ? payload.text : originalExcerpt(payload.text);
    return {text,url:`https://pmc.ncbi.nlm.nih.gov/articles/${document.id}/`,
      ...(retainBody ? {coverage:{truncated:payload.truncated === true, extractedCharacters:text.length},
        ...(Array.isArray(payload.referenceFigures) && {referenceFigures:payload.referenceFigures})} : {})};
  }
  return readPdf(blob);

  async function readPdf(bytes) {
    const header = await bytes.slice(0,5).text();
    if (header !== '%PDF-') return null;
    const file = new File([bytes],`arxiv-${document.id.replace('/','-')}.pdf`,{type:'application/pdf'});
    const url = `https://arxiv.org/abs/${document.id}`;
    try {
      const parsed = await parse(file,{profile:'knowledge',signal:taskSignal(signal,90_000)});
      const body = retainBody ? {text:parsed.text,coverage:{...parsed.coverage,extractedCharacters:parsed.text.length},
        ...sourcePdfMapping(parsed)} : excerptPdf(parsed);
      return {...body,url,...(retainFile ? {file} : {})};
    } catch (error) {
      if (!retainFile || signal?.aborted) throw error;
      return {text:'',url,file};
    }
  }
}

/** Read-only collection for editor and quick drafts. Public endpoints receive only a focused topic or provider identifier. */
export async function collectAcademicLiterature(paper, {signal,model,apiKey,instruction = '',onProgress,
  search = searchLiterature,fetchImpl = globalThis.fetch,parse = parseAttachment,prepareQuery = resolveLiteratureQuery} = {}) {
  signal?.throwIfAborted();
  let query = '';
  const result = (status,sources = [],providers = [],fullTextCount = 0) => ({status,query,sources,providers,fullTextCount});
  const rules = [paper?.academic?.quickDraft?.input?.text,instruction].filter(Boolean).join('\n');
  const existing = Array.isArray(paper?.sources) ? paper.sources : [];
  const capacity = Math.max(0,Math.min(MAX_SOURCES,100 - existing.length));
  let availableText = 800_000 - existing.reduce((sum,source) => sum + (source.text?.length || 0),0);
  if (!capacity || availableText < 80 || hasLocalOnlyScope(rules)) return result('skipped');
  const scoped = taskSignal(signal,30_000);
  onProgress?.('searching');
  try {
    query = await paperQuery(paper,{model,apiKey,signal:scoped,prepareQuery});
    if (!query) return result('skipped');
    const providers = selectLiteratureProviders(rules || query);
    if (!providers.length) return result('skipped');
    const found = await search(query,{signal:scoped,providers,limit:MAX_SOURCES,fetchImpl,timeoutMs:19_000});
    if (found.status === 'error') return result('unavailable',[],found.sources || []);
    const priorIds = new Set(existing.map(source => source.id));
    const priorUrls = new Set(existing.map(source => source.url).filter(Boolean));
    const sameTitle = normalized(paper?.title);
    const candidates = [];
    for (const record of found.records || []) {
      scoped.throwIfAborted();
      if (candidates.length >= capacity) break;
      if (sameTitle === normalized(record.title) || priorUrls.has(record.url) || !relevance(record,query)) continue;
      const id = await literatureId(record);
      if (priorIds.has(id)) continue;
      priorIds.add(id);
      candidates.push({record,id,download:literatureDownload(record)});
    }
    const downloadable = candidates.filter(item => item.download).slice(0,MAX_DOWNLOADS);
    if (downloadable.length) onProgress?.('downloading');
    await Promise.all(downloadable.map(async item => {
      try {
        const full = await downloadEvidence(item.download,{signal:scoped,fetchImpl,parse});
        if (full && full.text.replace(/\s/g,'').length >= 80) item.full = full;
      } catch { signal?.throwIfAborted(); }
    }));
    signal?.throwIfAborted();
    let fullTextCount = 0;
    const sources = candidates.flatMap(({record,id,full,download}) => {
      const excerpt = full?.text?.length <= availableText ? full : null;
      const text = excerpt?.text || String(record.abstract || '').trim();
      if (!text || text.length > availableText) return [];
      availableText -= text.length;
      if (excerpt) fullTextCount++;
      const bibliographic = [record.authors?.slice(0,3).join('、'),record.year,record.doi && `DOI ${record.doi}`].filter(Boolean).join(' · ');
      const access = excerpt ? `${download.provider === 'arxiv' ? 'arXiv PDF' : 'Europe PMC'} · 开放全文摘录` : `${record.provider} · 数据库摘要`;
      return [{id,kind:'literature',title:record.title,text,url:excerpt?.url || record.url,
        locator:[access,bibliographic].filter(Boolean).join(' · '),...(excerpt?.pdfMapping && {pdfMapping:excerpt.pdfMapping})}];
    });
    return result(sources.length ? 'success' : 'empty',sources,found.sources || [],fullTextCount);
  } catch {
    signal?.throwIfAborted();
    return result('unavailable');
  }
}
