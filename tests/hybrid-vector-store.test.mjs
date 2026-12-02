import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createSemanticKnowledge } from '../public/knowledge-hybrid.js';

let instance = 0;
async function fresh() {
  globalThis.indexedDB = new IDBFactory();
  const vectors = await import(`../public/knowledge-vector-store.js?isolated=${++instance}`);
  const documents = await import(`../public/knowledge-store.js?isolated=${instance}`);
  return { cache: vectors.semanticVectorStore, documents };
}
const vectorRecord = id => ({ documentId: id, hash: 'exact-content-hash', modelKey: 'pinned-model', chunkVersion: 'v1', dimensions: 2, vectors: [[1, 0]] });

test('vector records persist separately, are replaceable and clear without touching source documents', async () => {
  const { cache, documents } = await fresh();
  const base = await documents.createKnowledgeBase({ name: 'Library' });
  const file = new Blob(['original bytes']);
  const document = await documents.addKnowledgeDocument(base.id, { name: 'paper.txt', text: 'Original source memory.', size: file.size }, file);
  await cache.put(vectorRecord(document.id)); assert.deepEqual(await cache.get(document.id), vectorRecord(document.id));
  await cache.put({ ...vectorRecord(document.id), hash: 'changed' }); assert.equal((await cache.get(document.id)).hash, 'changed');
  const textDocs = await documents.readKnowledgeTextDocuments([base.id]);
  assert.equal(textDocs.length, 1); assert.equal(textDocs[0].text, 'Original source memory.');
  assert.equal('originalFile' in textDocs[0], false); assert.equal('notes' in textDocs[0], false);
  assert.deepEqual(await documents.readKnowledgeTextDocuments([base.id], { documentIds: [] }), []);
  const backup = await documents.exportKnowledgeBackup(); assert.equal(backup.documents.length, 1); assert.equal('vectors' in backup.documents[0], false);
  await cache.clear(); assert.equal(await cache.get(document.id), undefined);
  assert.equal((await documents.getKnowledgeDocument(document.id)).text, 'Original source memory.');
});

test('real IndexedDB lifecycle reuses embeddings and never returns cached deleted/moved sources', async () => {
  const { cache, documents } = await fresh();
  const one = await documents.createKnowledgeBase({ name: 'One' }), two = await documents.createKnowledgeBase({ name: 'Two' });
  const file = new Blob(['source bytes']);
  const document = await documents.addKnowledgeDocument(one.id, { name: 'paper.txt', text: '[第 2 页]\nLong-term memory.', size: file.size }, file);
  let embedded = 0;
  const api = createSemanticKnowledge({ cache, readDocuments: documents.readKnowledgeTextDocuments, modelKey: 'fixed', embed: async texts => { embedded += texts.length; return texts.map(() => [1, 0]); } });
  await api.prepareSemanticIndex([one.id]); await api.prepareSemanticIndex([one.id]); assert.equal(embedded, 1);
  assert.equal((await api.searchSemanticKnowledge('记忆', [one.id])).hits[0].page, 2);
  await documents.updateKnowledgeDocument(document.id, { baseId: two.id });
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', [one.id])).hits, []);
  assert.equal((await api.searchSemanticKnowledge('记忆', [two.id])).hits[0].baseId, two.id);
  await documents.deleteKnowledgeDocument(document.id);
  assert.deepEqual((await api.searchSemanticKnowledge('记忆', [two.id])).hits, []);
});

test('unavailable IndexedDB and cancelled requests report failure instead of saved-index success', async () => {
  globalThis.indexedDB = undefined;
  const { semanticVectorStore: unavailable } = await import(`../public/knowledge-vector-store.js?unavailable=${++instance}`);
  await assert.rejects(unavailable.put(vectorRecord('one')), error => error.name === 'SemanticStorageError' && /无法读取或保存/.test(error.message));
  const { cache } = await fresh(), controller = new AbortController(); controller.abort();
  await assert.rejects(cache.put(vectorRecord('one'), { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(await cache.get('one'), undefined);
});
