import test from 'node:test';
import assert from 'node:assert/strict';
import { rankChunks } from '../public/knowledge-store.js';
import { retrieveLocalEvidence } from '../public/knowledge-retrieval.js';
import { createSemanticKnowledge, fuseKnowledgeHits, SEMANTIC_CHUNK_VERSION } from '../public/knowledge-hybrid.js';

function memoryCache() {
  const records = new Map();
  return { records, get: async id => records.get(id), put: async record => { records.set(record.documentId, structuredClone(record)); }, clear: async () => records.clear() };
}
function fixture(documents, overrides = {}) {
  const calls = [], cache = memoryCache();
  const readDocuments = async (bases, { documentIds } = {}) => documents.filter(document => bases.includes(document.baseId) && (!documentIds || documentIds.includes(document.id))).map(document => ({ ...document }));
  // Deterministic vectors isolate routing, cache and fusion from model quality.
  const embed = async texts => { calls.push([...texts]); return texts.map(text => /memory|记忆|retention/i.test(text) ? [1, 0, 0] : /photosynthesis|光合作用/i.test(text) ? [0, 1, 0] : [0, 0, 1]); };
  const api = createSemanticKnowledge({ readDocuments, cache, embed, modelKey: 'test-model@fixed', ...overrides });
  return { api, calls, cache, readDocuments, embed };
}
const doc = (id, text, baseId = 'a') => ({ id, baseId, baseName: 'Library', name: `${id}.pdf`, text });
const hit = (id, chunkIndex = 0, text = `Original ${id} ${chunkIndex}`) => ({ documentId: id, baseId: 'a', name: `${id}.pdf`, chunkIndex, text });

test('hybrid returns semantic-only cross-language evidence beside lexical evidence, with genuine pages', async () => {
  const documents = [doc('semantic', '[第 7 页]\nLong-term memory stores learned information.'), doc('keyword', '学习与记忆在睡眠中巩固。'), doc('unrelated', 'Photosynthesis uses sunlight.'), doc('outside', 'Long-term memory outside scope.', 'b')];
  const { api } = fixture(documents);
  assert.equal(rankChunks('长期记忆', documents.filter(d => d.baseId === 'a')).some(h => h.documentId === 'semantic'), false);
  const result = await retrieveLocalEvidence({ query: '长期记忆', baseIds: ['a'], search: async (query, bases, options) => rankChunks(query, documents.filter(d => bases.includes(d.baseId)), options), semanticSearch: api.searchSemanticKnowledge });
  assert.equal(result.retrievalMode, 'hybrid');
  assert.deepEqual(new Set(result.hits.map(h => h.documentId)), new Set(['semantic', 'keyword']));
  const semantic = result.hits.find(h => h.documentId === 'semantic');
  assert.equal(semantic.page, 7); assert.equal(semantic.text, 'Long-term memory stores learned information.');
  assert.deepEqual(semantic.retrievalChannels, ['semantic']);
});

test('RRF combines ranks, deduplicates chunks/text, bounds per-document and total context', () => {
  const lexical = [hit('lex'), hit('shared'), hit('repeated', 0), hit('repeated', 1), hit('repeated', 2), hit('dup', 0, 'Same source')];
  const semantic = [hit('sem'), hit('shared'), hit('dup2', 0, 'Same source'), hit('outside'), hit('extra')];
  semantic[3].baseId = 'excluded';
  const result = fuseKnowledgeHits(lexical, semantic, { baseIds: ['a'] });
  assert.equal(result[0].documentId, 'shared'); assert.equal(result.filter(h => h.documentId === 'shared').length, 1);
  assert.ok(result.length <= 6); assert.ok(result.filter(h => h.documentId === 'repeated').length <= 2);
  assert.ok(result.every(h => h.baseId === 'a')); assert.ok(result.filter(h => h.text === 'Same source').length <= 1);
  result.forEach((h, index) => assert.equal(h.label, `知识库${index + 1}`));
  const bounded = fuseKnowledgeHits([hit('a', 0, 'x'.repeat(9000)), hit('b', 0, 'y'.repeat(9000))], []);
  assert.equal(bounded.reduce((sum, h) => sum + h.text.length, 0), 10000);
});

test('low semantic similarity yields no unrelated source', async () => {
  const { api } = fixture([doc('unrelated', 'Photosynthesis uses sunlight.')]);
  const result = await api.searchSemanticKnowledge('长期记忆', ['a']);
  assert.deepEqual(result.hits, []); assert.equal(result.semanticExecuted, true);
});

test('warm cache skips document embedding; newly added or modified text is incremental', async () => {
  const documents = [doc('one', 'Long-term memory.')], { api, calls } = fixture(documents);
  const first = await api.prepareSemanticIndex(['a']); assert.equal(first.rebuiltDocuments, 1);
  const second = await api.prepareSemanticIndex(['a']); assert.equal(second.rebuiltDocuments, 0); assert.equal(calls.length, 1);
  documents.push(doc('two', 'Photosynthesis uses sunlight.'));
  const third = await api.prepareSemanticIndex(['a']); assert.equal(third.rebuiltDocuments, 1); assert.equal(calls.length, 2);
  documents[0].text = 'Long-term  memory.'; // exact whitespace affects chunk offsets, even if a canonical hash stays equal
  const fourth = await api.prepareSemanticIndex(['a']); assert.equal(fourth.rebuiltDocuments, 1); assert.equal(calls.length, 3);
  await api.searchSemanticKnowledge('记忆', ['a']); assert.equal(calls.length, 4, 'warm searches only embed the query');
});

test('model and chunk version changes invalidate rebuildable cache', async () => {
  const { api, cache, embed, readDocuments, calls } = fixture([doc('one', 'Long-term memory.')]);
  await api.prepareSemanticIndex(['a']);
  assert.equal(cache.records.get('one').chunkVersion, SEMANTIC_CHUNK_VERSION);
  cache.records.get('one').chunkVersion = 'obsolete';
  await api.prepareSemanticIndex(['a']); assert.equal(calls.length, 2);
  const newer = createSemanticKnowledge({ cache, embed, readDocuments, modelKey: 'test-model@new' });
  await newer.prepareSemanticIndex(['a']); assert.equal(calls.length, 3);
  assert.equal(cache.records.get('one').modelKey, 'test-model@new');
});

test('cached vectors cannot revive deleted sources, changed text, moved documents or filtered projects', async () => {
  const documents = [doc('one', 'Long-term memory.'), doc('two', 'Retention and memory.')], { api } = fixture(documents);
  await api.prepareSemanticIndex(['a']);
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', ['a'], { documentIds: ['two'] })).hits.map(h => h.documentId), ['two']);
  documents.splice(0, 1);
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', ['a'])).hits.map(h => h.documentId), ['two']);
  documents[0].text = 'Photosynthesis uses sunlight.';
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', ['a'])).hits, []);
  documents[0].baseId = 'b';
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', ['a'])).hits, []);
});

test('deletion during a slow embedding cannot return stale source text', async () => {
  const documents = [doc('one', 'Long-term memory.')];
  const { api } = fixture(documents, { embed: async texts => { documents.splice(0); return texts.map(() => [1, 0]); } });
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', ['a'])).hits, []);
});

test('changed or new evidence during indexing rejects incomplete semantic coverage', async () => {
  const documents = [doc('one', 'Long-term memory.')]; let first = true;
  const { api } = fixture(documents, { embed: async texts => { if (first) { first = false; documents.push(doc('new', 'New memory findings.')); } return texts.map(() => [1, 0]); } });
  await assert.rejects(api.searchSemanticKnowledge('记忆', ['a']), /发生变化/);
});

test('final validation removes semantic evidence deleted during the lexical lane', async () => {
  const documents = [doc('one', 'Long-term memory.')], { api } = fixture(documents);
  const result = await retrieveLocalEvidence({ query: '记忆', baseIds: ['a'], semanticSearch: api.searchSemanticKnowledge, search: async () => { documents.splice(0); return []; } });
  assert.equal(result.retrievalMode, 'hybrid'); assert.deepEqual(result.hits, []);
});

test('final validation falls back to fresh lexical evidence if content changes after semantic search', async () => {
  const documents = [doc('one', 'Long-term memory.')], { api } = fixture(documents); let calls = 0;
  const result = await retrieveLocalEvidence({ query: 'memory', baseIds: ['a'], semanticSearch: api.searchSemanticKnowledge, search: async (query, bases, options) => {
    if (++calls === 1) documents[0].text = 'memory updated source';
    return rankChunks(query, documents, options);
  } });
  assert.equal(result.retrievalMode, 'keyword'); assert.equal(result.hits[0].text, 'memory updated source');
  assert.match(result.retrievalWarning, /回退关键词/);
});

test('persistence failure is explicit keyword fallback; no fabricated ready or hybrid success', async () => {
  const documents = [doc('one', 'Long-term memory.')], { api } = fixture(documents, { cache: { get: async () => null, put: async () => { throw Error('secret storage detail'); } } });
  await assert.rejects(api.prepareSemanticIndex(['a']));
  const result = await retrieveLocalEvidence({ query: 'memory', baseIds: ['a'], semanticSearch: api.searchSemanticKnowledge, search: async () => [hit('one')] });
  assert.equal(result.retrievalMode, 'keyword'); assert.match(result.retrievalWarning, /回退关键词/); assert.ok(!result.retrievalWarning.includes('secret'));
  assert.equal(result.hits[0].documentId, 'one');
});

test('fallback honors document scope and retains optional cross-language expansion', async () => {
  const calls = [];
  const result = await retrieveLocalEvidence({ query: '记忆', baseIds: ['a'], documentIds: ['chosen'], semanticSearch: async () => { throw Error('offline'); }, expandQuery: async () => 'memory', search: async (query, bases, options) => { calls.push([query, options.documentIds]); return query === 'memory' ? [hit('chosen')] : []; } });
  assert.equal(result.retrievalMode, 'keyword'); assert.equal(result.status, 'matched');
  assert.deepEqual(calls, [['记忆', ['chosen']], ['memory', ['chosen']]]);
});

test('cancellation stops uncooperative model immediately, never saves vectors, and frees the queue', async () => {
  const controller = new AbortController(); let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const { api, cache } = fixture([doc('one', 'Long-term memory.')], { embed: async () => { entered(); return new Promise(() => {}); } });
  const pending = api.prepareSemanticIndex(['a'], { signal: controller.signal });
  await ready; controller.abort(); await assert.rejects(pending, { name: 'AbortError' }); assert.equal(cache.records.size, 0);
  await api.clearSemanticIndex();
});

test('concurrent build/search share completed cache, while cancelled queued jobs do no work', async () => {
  const documents = [doc('one', 'Long-term memory.')]; let release, entered;
  const ready = new Promise(resolve => { entered = resolve; }), held = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const { api } = fixture(documents, { embed: async texts => { if (++calls === 1) { entered(); await held; } return texts.map(() => [1, 0]); } });
  const build = api.prepareSemanticIndex(['a']); await ready;
  const controller = new AbortController(); const cancelled = api.prepareSemanticIndex(['a'], { signal: controller.signal }); controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  const search = api.searchSemanticKnowledge('记忆', ['a']); release();
  await build; assert.equal((await search).hits.length, 1); assert.equal(calls, 2, 'one source batch plus query; no repeated background embedding');
});

test('hybrid cancellation propagates instead of disguising it as keyword fallback', async () => {
  const controller = new AbortController(); let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const pending = retrieveLocalEvidence({ query: 'memory', baseIds: ['a'], signal: controller.signal, semanticSearch: () => { entered(); return new Promise(() => {}); }, search: () => assert.fail('Cancelled retrieval cannot search') });
  await ready; controller.abort(); await assert.rejects(pending, { name: 'AbortError' });
});

test('already cancelled semantic operations reject as promises without accessing any dependencies', async () => {
  const controller = new AbortController(); controller.abort();
  const api = createSemanticKnowledge({ readDocuments: () => assert.fail('Cancelled'), cache: { clear: () => assert.fail('Cancelled') } });
  await assert.rejects(api.prepareSemanticIndex(['a'], { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(api.searchSemanticKnowledge('query', ['a'], { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(api.clearSemanticIndex({ signal: controller.signal }), { name: 'AbortError' });
});
