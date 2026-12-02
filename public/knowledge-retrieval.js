import { searchKnowledge, readKnowledgeTextDocuments } from './knowledge-store.js';
import { fuseKnowledgeHits } from './knowledge-hybrid.js';
import { isKnowledgeOverviewQuery, buildKnowledgeOverview } from './knowledge-overview.js';

const SEARCH_OPTIONS = Object.freeze({ limit: 6, maxChars: 10000 });
const EXPANSION_FAILED = '跨语言检索未完成；已按原问题检索，尚不能排除其他语言中的相关资料。';
const EXPANSION_EMPTY = '未能生成有效的跨语言检索词；已按原问题检索，尚不能排除其他语言中的相关资料。';

function abortReason(signal) {
  return signal?.reason ?? new DOMException('检索已取消。', 'AbortError');
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}

// A local IndexedDB request may not accept a signal. Stop waiting immediately
// when cancelled, and never start the following model/search step afterward.
function abortable(action, signal) {
  throwIfAborted(signal);
  if (!signal) return Promise.resolve().then(action);
  return new Promise((resolve, reject) => {
    const onAbort = () => { cleanup(); reject(abortReason(signal)); };
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve().then(() => {
      throwIfAborted(signal);
      return action();
    }).then(value => {
      cleanup();
      if (signal.aborted) reject(abortReason(signal));
      else resolve(value);
    }, error => { cleanup(); reject(error); });
  });
}

function needsLanguageExpansion(query) {
  // Typographic quotes and punctuation in an English question do not justify
  // another model call. Non-ASCII letters (including Han) do.
  return (query.match(/[^\x00-\x7f]/gu) || []).some(character => /\p{L}/u.test(character));
}

function comparable(query) {
  return query.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function asksAboutMultipleDocuments(query) {
  // Do not spend a model call for a targeted single-paper question merely
  // because unrelated documents also exist in the library.
  if (/比较|对比|分别|各自|每(?:一)?篇|(?<!第)(?:两|三|四|五|六|七|八|九|十|\d+)篇/u.test(query)) return true;
  if (/(?:这|该|那|此)(?:一)?篇|第(?:一|二|三|四|五|六|七|八|九|十|\d+)篇/u.test(query)) return false;
  return /所有|全部/u.test(query);
}

/** Retrieve actual local evidence; translated keywords are never evidence. */
export async function retrieveLocalEvidence({ query, baseIds, search = searchKnowledge, expandQuery, semanticSearch, signal, onProgress, documentIds, expectedDocumentCount, overview = false, readDocuments = readKnowledgeTextDocuments } = {}) {
  throwIfAborted(signal);
  if (!Array.isArray(baseIds) || (!baseIds.length && !overview)) return { hits: [], status: 'off' };
  const originalQuery = typeof query === 'string' ? query.trim() : '';
  if (!originalQuery) return { hits: [], status: 'no-match' };

  const scopeOptions = documentIds === undefined ? {} : { documentIds };
  if (overview && isKnowledgeOverviewQuery(originalQuery)) {
    onProgress?.({phase:'overview',message:'正在读取知识库目录与原文摘录…'});
    const documents = await abortable(() => readDocuments(baseIds, {...scopeOptions,signal,includeMetadataOnly:true}), signal);
    return buildKnowledgeOverview(documents);
  }
  if (typeof semanticSearch === 'function') {
    const keywordFallback = async error => {
      throwIfAborted(signal);
      if (error?.name === 'AbortError') throw error;
      const fallback = await retrieveLocalEvidence({ query: originalQuery, baseIds, search, expandQuery, signal, documentIds, expectedDocumentCount });
      return { ...fallback, retrievalMode: 'keyword', retrievalWarning: error?.name === 'SemanticStorageError'
        ? '本地语义索引无法读取或保存，请检查浏览器存储权限和剩余空间；本轮已回退关键词检索。'
        : error?.name === 'SemanticModelError'
          ? '本地语义模型暂时不可用，已回退关键词检索。首次使用需联网下载模型，请检查网络和浏览器可用内存，使用新版 Chrome 或 Edge 后重试。'
          : '本地语义检索暂时不可用，已回退关键词检索。可稍后重新提问或搜索，系统会自动更新索引。' };
    };
    let semantic;
    try {
      semantic = await abortable(() => semanticSearch(originalQuery, baseIds, { signal, onProgress, ...scopeOptions }), signal);
      if (!semantic || !Array.isArray(semantic.hits) || semantic.coverageComplete === false) throw new Error('Incomplete semantic retrieval');
    } catch (error) {
      return keywordFallback(error);
    }
    // Read lexical evidence after potentially lengthy model setup/indexing so
    // a document removed while the model loads cannot survive in this lane.
    const lexical = await abortable(() => search(originalQuery, baseIds, { limit: 20, maxChars: 20000, ...scopeOptions, signal }), signal);
    let hits = fuseKnowledgeHits(lexical, semantic.hits, { ...SEARCH_OPTIONS, baseIds, documentIds });
    if (typeof semantic.validateHits === 'function') {
      try { hits = await abortable(() => semantic.validateHits(hits), signal); }
      catch (error) { return keywordFallback(error); }
    }
    return { hits, status: hits.length ? 'matched' : 'no-match', retrievalMode: semantic.semanticExecuted === false ? 'keyword' : 'hybrid',
      ...(semantic.retrievalWarning ? { retrievalWarning: semantic.retrievalWarning } : {}),
      ...(Number.isInteger(semantic.indexedDocuments) ? { indexedDocuments: semantic.indexedDocuments, indexedChunks: semantic.indexedChunks } : {}) };
  }

  const hits = await abortable(() => search(originalQuery, baseIds, { ...SEARCH_OPTIONS, ...scopeOptions }), signal);
  // A partial Chinese hit can hide relevant English papers. Only attempt one
  // extra query when multiple documents exist and the initial results do not
  // cover them all. The document count is a trigger, not a completeness claim.
  const coveredDocuments = new Set(hits.map(hit => hit.documentId).filter(Boolean)).size;
  const partial = hits.length > 0 && /\p{Script=Han}/u.test(originalQuery) && asksAboutMultipleDocuments(originalQuery) && Number.isInteger(expectedDocumentCount) && expectedDocumentCount > 1 && coveredDocuments < expectedDocumentCount;
  if (hits.length && (!partial || typeof expandQuery !== 'function' || !needsLanguageExpansion(originalQuery))) return { hits, status: 'matched' };
  if (typeof expandQuery !== 'function' || !needsLanguageExpansion(originalQuery)) {
    return { hits: [], status: 'no-match' };
  }

  let expanded;
  try {
    // Only the current question is shared with the query planner. It receives
    // no attachments, document excerpts, library identifiers or chat history.
    expanded = await abortable(() => expandQuery(originalQuery), signal);
  } catch (error) {
    throwIfAborted(signal);
    if (error?.name === 'AbortError') throw error;
    return { hits, status: hits.length ? 'matched' : 'no-match', queryWarning: EXPANSION_FAILED };
  }

  if (expanded === null) return hits.length ? { hits, status: 'matched' } : { hits: [], status: 'no-topic' };
  const keywords = typeof expanded === 'string'
    ? expanded.trim().replace(/\s+/gu, ' ').slice(0, 500).replace(/[\ud800-\udbff]$/u, '') : '';
  if (!keywords || comparable(keywords) === comparable(originalQuery)) {
    return { hits, status: hits.length ? 'matched' : 'no-match', queryWarning: EXPANSION_EMPTY };
  }

  // Keep the identical user-selected scope and propagate storage errors. A
  // failed read is different from successfully finding no relevant excerpts.
  let expandedHits;
  try { expandedHits = await abortable(() => search(keywords, baseIds, { ...SEARCH_OPTIONS, ...scopeOptions }), signal); }
  catch(error) {
    throwIfAborted(signal);
    if(error?.name==='AbortError' || !hits.length)throw error;
    return {hits,status:'matched',queryWarning:EXPANSION_FAILED};
  }
  if (!hits.length) return { hits: expandedHits, status: expandedHits.length ? 'matched' : 'no-match' };
  // Interleave both evidence lanes so an initially matching paper does not
  // crowd out a second paper; every item still comes from a real search hit.
  const merged=[],seen=new Set(),counts=new Map();let characters=0;
  for(let i=0;i<Math.max(hits.length,expandedHits.length);i++) for(const hit of [hits[i],expandedHits[i]]) {
    if(!hit?.text || merged.length>=SEARCH_OPTIONS.limit || characters>=SEARCH_OPTIONS.maxChars)continue;
    const key=JSON.stringify([hit.documentId,hit.chunkIndex??null,hit.page??null,hit.text]);
    if(seen.has(key)||(counts.get(hit.documentId)||0)>=2)continue;
    const text=hit.text.slice(0,SEARCH_OPTIONS.maxChars-characters).replace(/[\ud800-\udbff]$/u,'');
    if(!text)continue;
    seen.add(key);counts.set(hit.documentId,(counts.get(hit.documentId)||0)+1);characters+=text.length;
    merged.push({...hit,text,label:'知识库'+(merged.length+1)});
  }
  return { hits: merged, status: merged.length ? 'matched' : 'no-match' };
}
