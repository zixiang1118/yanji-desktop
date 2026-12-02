import { chunkDocument, readKnowledgeTextDocuments } from './knowledge-store.js';
import { semanticVectorStore } from './knowledge-vector-store.js';
import { embedTexts, SEMANTIC_MODEL_KEY } from './semantic-client.js';

// Version changes invalidate only the rebuildable vector cache.
export const SEMANTIC_CHUNK_VERSION = 'page-aware-1000-overlap140-v1';
export const MIN_SEMANTIC_SIMILARITY = 0.38;
const CANDIDATE_LIMIT = 24;
const EMBEDDING_BATCH_SIZE = 8;

function check(signal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException('检索已取消。', 'AbortError');
}

function abortable(action, signal) {
  check(signal);
  if (!signal) return Promise.resolve().then(action);
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', aborted);
    const aborted = () => { cleanup(); reject(signal.reason ?? new DOMException('检索已取消。', 'AbortError')); };
    signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve().then(() => { check(signal); return action(); }).then(result => {
      cleanup(); if (signal.aborted) aborted(); else resolve(result);
    }, error => { cleanup(); reject(error); });
  });
}

async function textHash(text) {
  if (!globalThis.crypto?.subtle) throw new Error('当前浏览器无法建立安全的本地语义索引。');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}

function normalized(vector) {
  if ((!Array.isArray(vector) && !ArrayBuffer.isView(vector)) || !vector.length) throw new Error('本地嵌入模型返回了无效向量。');
  const values = Array.from(vector);
  if (values.some(value => !Number.isFinite(value))) throw new Error('本地嵌入模型返回了无效向量。');
  const norm = Math.hypot(...values);
  if (norm < 1e-12) throw new Error('本地嵌入模型返回了空向量。');
  return values.map(value => value / norm);
}

export function cosineSimilarity(left, right) {
  if (left.length !== right.length) throw new Error('本地语义索引维度不一致，请重建索引。');
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
}

function validRecord(record, hash, modelKey, chunks) {
  return record?.hash === hash && record.modelKey === modelKey && record.chunkVersion === SEMANTIC_CHUNK_VERSION &&
    Array.isArray(record.vectors) && record.vectors.length === chunks.length && record.vectors.length > 0 &&
    record.vectors.every(vector => Array.isArray(vector) && vector.length === record.dimensions && vector.every(Number.isFinite) && Math.abs(Math.hypot(...vector) - 1) < 0.01);
}

/** Dependencies are injectable so lifecycle, cancellation and ranking can be verified without model downloads. */
export function createSemanticKnowledge({ readDocuments = readKnowledgeTextDocuments, cache = semanticVectorStore,
  embed = embedTexts, modelKey = SEMANTIC_MODEL_KEY, hashText = textHash, minSimilarity = MIN_SEMANTIC_SIMILARITY } = {}) {
  // A background build and a question share an ordered queue: only one writes
  // vectors at a time, and a cancelled waiter is skipped before it does work.
  let queue = Promise.resolve();
  async function serial(action, signal) {
    const task = queue.then(() => { check(signal); return action(); });
    queue = task.catch(() => {});
    return abortable(() => task, signal);
  }
  const scoped = (baseIds, options) => abortable(() => readDocuments(baseIds, options), options.signal);
  async function build(baseIds, options) {
    const { signal, onProgress } = options;
    check(signal);
    const documents = await scoped(baseIds, options);
    const entries = [];
    let indexedChunks = 0, rebuiltDocuments = 0;
    for (const document of documents) {
      check(signal);
      const chunks = chunkDocument(document.text);
      if (!chunks.length) continue;
      const hash = await abortable(() => hashText(document.text), signal);
      let record = await abortable(() => cache.get(document.id, { signal }), signal);
      if (!validRecord(record, hash, modelKey, chunks)) {
        const vectors = [];
        for (let offset = 0; offset < chunks.length; offset += EMBEDDING_BATCH_SIZE) {
          check(signal);
          onProgress?.({ phase: 'indexing', documentName: document.name, completed: offset, total: chunks.length, indexedDocuments: entries.length,
            message: `正在建立索引：${document.name} · ${offset}/${chunks.length} 个片段（${entries.length + 1}/${documents.length} 篇）` });
          const batch = chunks.slice(offset, offset + EMBEDDING_BATCH_SIZE);
          // Raw, untruncated source text. The worker embeds every token window.
          const embedded = await abortable(() => embed(batch.map(chunk => chunk.text), { signal, onProgress }), signal);
          if (!Array.isArray(embedded) || embedded.length !== batch.length) throw new Error('本地嵌入模型未完成全部片段。');
          for (const vector of embedded) vectors.push(normalized(vector));
        }
        if (!vectors.every(vector => vector.length === vectors[0].length)) throw new Error('本地嵌入模型向量维度不一致。');
        record = { documentId: document.id, hash, modelKey, chunkVersion: SEMANTIC_CHUNK_VERSION, dimensions: vectors[0].length, vectors };
        // Never report a saved index when persistence failed.
        await abortable(() => cache.put(record, { signal }), signal);
        rebuiltDocuments++;
      }
      entries.push({ document, chunks, record }); indexedChunks += chunks.length;
    }
    check(signal);
    return { entries, indexedDocuments: entries.length, indexedChunks, rebuiltDocuments };
  }

  async function currentEntries(index, baseIds, options) {
    // Indexing can take time. Never return a deleted, moved or edited snapshot.
    const current = await scoped(baseIds, options);
    const byId = new Map(current.map(document => [document.id, document]));
    const entries = [];
    for (const entry of index.entries) {
      check(options.signal);
      const document = byId.get(entry.document.id);
      if (document && document.text === entry.document.text && document.baseId === entry.document.baseId) {
        entries.push({ ...entry, document });
      }
    }
    const covered = new Set(entries.map(entry => entry.document.id));
    const missing = current.filter(document => document.text?.trim() && !covered.has(document.id));
    return { entries, missing };
  }

  return {
    prepareSemanticIndex(baseIds, options = {}) {
      return serial(async () => {
        if (!Array.isArray(baseIds) || !baseIds.length) return { indexedDocuments: 0, indexedChunks: 0, rebuiltDocuments: 0 };
        const index = await build(baseIds, options);
        const current = await currentEntries(index, baseIds, options);
        if (current.missing.length) throw new Error('资料库在建立索引期间发生变化，请重新建立索引。');
        const result = { indexedDocuments: current.entries.length, indexedChunks: current.entries.reduce((sum, entry) => sum + entry.chunks.length, 0), rebuiltDocuments: index.rebuiltDocuments };
        options.onProgress?.({ phase: 'ready', ...result, message: `语义索引已就绪：${result.indexedDocuments} 篇文献，${result.indexedChunks} 个片段。` });
        return result;
      }, options.signal);
    },
    searchSemanticKnowledge(query, baseIds, options = {}) {
      return serial(async () => {
        check(options.signal);
        if (!Array.isArray(baseIds) || !baseIds.length || !String(query || '').trim()) return { hits: [], indexedDocuments: 0, indexedChunks: 0, semanticExecuted: false };
        const index = await build(baseIds, options);
        if (!index.entries.length) return { hits: [], indexedDocuments: 0, indexedChunks: 0, semanticExecuted: false };
        const vectors = await abortable(() => embed([String(query).trim()], options), options.signal);
        if (!Array.isArray(vectors) || vectors.length !== 1) throw new Error('本地嵌入模型未能处理当前问题。');
        const queryVector = normalized(vectors[0]);
        const current = await currentEntries(index, baseIds, options);
        if (current.missing.length) throw new Error('资料库在语义检索期间发生变化，本轮已回退关键词检索，请重新提问以更新索引。');
        const hits = [];
        for (const { document, chunks, record } of current.entries) {
          check(options.signal);
          for (let i = 0; i < chunks.length; i++) {
            const similarity = cosineSimilarity(queryVector, record.vectors[i]);
            if (similarity < minSimilarity) continue;
            const chunk = chunks[i];
            hits.push({ documentId: document.id, baseId: document.baseId, baseName: document.baseName || '', name: document.name,
              text: chunk.text, chunkIndex: chunk.index, ...(chunk.page ? { page: chunk.page } : {}), similarity });
          }
        }
        hits.sort((a, b) => b.similarity - a.similarity || a.documentId.localeCompare(b.documentId) || a.chunkIndex - b.chunkIndex);
        const counts = new Map();
        const diverse = hits.filter(hit => {
          const count = counts.get(hit.documentId) || 0;
          if (count >= 2) return false;
          counts.set(hit.documentId, count + 1); return true;
        });
        check(options.signal);
        return { hits: diverse.slice(0, CANDIDATE_LIMIT), semanticExecuted: true, indexedDocuments: current.entries.length,
          indexedChunks: current.entries.reduce((sum, entry) => sum + entry.chunks.length, 0),
          // The lexical lane reads after this function returns. Revalidate both
          // lanes at the last possible point before handing evidence to the UI.
          validateHits: async candidates => {
            const latest = await currentEntries(index, baseIds, options);
            if (latest.missing.length) throw new Error('资料库已变化，语义索引覆盖不完整。');
            const live = new Map(latest.entries.map(entry => [entry.document.id, entry]));
            return candidates.flatMap(hit => {
              const entry = live.get(hit.documentId), chunk = entry?.chunks[hit.chunkIndex];
              if (!entry || entry.document.baseId !== hit.baseId || !chunk || !chunk.text.includes(hit.text) || chunk.page !== hit.page) return [];
              return [{ ...hit, name: entry.document.name, baseName: entry.document.baseName || '' }];
            }).map((hit, index) => ({ ...hit, label: `知识库${index + 1}` }));
          } };
      }, options.signal);
    },
    clearSemanticIndex(options = {}) { return serial(() => cache.clear(options), options.signal); },
  };
}

const semanticKnowledge = createSemanticKnowledge();
export const prepareSemanticIndex = (...args) => semanticKnowledge.prepareSemanticIndex(...args);
export const searchSemanticKnowledge = (...args) => semanticKnowledge.searchSemanticKnowledge(...args);
export const clearSemanticIndex = (...args) => semanticKnowledge.clearSemanticIndex(...args);

/** Reciprocal rank fusion avoids pretending that BM25 and cosine scores share a scale. */
export function fuseKnowledgeHits(lexicalHits, semanticHits, { limit = 6, maxChars = 10000, baseIds, documentIds } = {}) {
  const scope = baseIds ? new Set(baseIds) : null, selected = documentIds ? new Set(documentIds) : null;
  const candidates = new Map();
  for (const [channel, hits] of [['keyword', lexicalHits], ['semantic', semanticHits]]) {
    const seen = new Set();
    for (let rank = 0; rank < (hits || []).length; rank++) {
      const hit = hits[rank];
      if (!hit || !hit.text || (scope && !scope.has(hit.baseId)) || (selected && !selected.has(hit.documentId))) continue;
      const key = `${hit.documentId}\u0000${hit.chunkIndex ?? 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const candidate = candidates.get(key) || { hit, score: 0, channels: [] };
      candidate.score += 1 / (60 + rank + 1); candidate.channels.push(channel);
      candidates.set(key, candidate);
    }
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || String(a.hit.documentId).localeCompare(String(b.hit.documentId)) || (a.hit.chunkIndex || 0) - (b.hit.chunkIndex || 0));
  const hits = [], perDocument = new Map(), seenTexts = new Set();
  let remaining = Math.max(0, Math.min(10000, maxChars));
  for (const candidate of ranked) {
    if (hits.length >= Math.min(6, limit) || !remaining) break;
    const hit = candidate.hit, count = perDocument.get(hit.documentId) || 0;
    const textKey = hit.text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
    if (count >= 2 || seenTexts.has(textKey)) continue;
    let text = hit.text.slice(0, remaining).replace(/[\ud800-\udbff]$/u, '');
    if (!text) continue;
    hits.push({ ...hit, text, label: `知识库${hits.length + 1}`, retrievalChannels: candidate.channels });
    seenTexts.add(textKey); perDocument.set(hit.documentId, count + 1); remaining -= text.length;
  }
  return hits;
}
