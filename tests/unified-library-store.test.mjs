import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';

// Use a real IndexedDB implementation rather than a mock of the store API.
// npm install --no-save fake-indexeddb, or set FAKE_INDEXEDDB_MODULE to its ESM entry.
const { IDBFactory } = await import(process.env.FAKE_INDEXEDDB_MODULE
  ? pathToFileURL(process.env.FAKE_INDEXEDDB_MODULE).href : 'fake-indexeddb');
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;
let instance = 0;
async function freshStore() {
  globalThis.indexedDB = new IDBFactory();
  return import(`../public/knowledge-local-store.js?test=${++instance}`);
}
function wait(request) {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
async function seedV1(original) {
  const request = indexedDB.open('yanji-knowledge-v1', 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('bases', { keyPath: 'id' });
    const docs = db.createObjectStore('documents', { keyPath: 'id' });
    docs.createIndex('baseId', 'baseId'); docs.createIndex('content', ['baseId', 'hash'], { unique: true });
  };
  const db = await wait(request), tx = db.transaction(['bases', 'documents'], 'readwrite');
  tx.objectStore('bases').add({ id: 'old-base', name: '已有课题资料', description: '', created: '2026-01-01T00:00:00.000Z' });
  tx.objectStore('documents').add({ id: 'source-kept', baseId: 'old-base', name: 'paper.pdf', type: 'pdf', size: original.size,
    text: '[第 1 页]\nquantum testing original source', pages: 1, warnings: [], characters: 42, chunkCount: 1,
    created: '2026-01-02T00:00:00.000Z', hash: 'old-content-hash', doi: '10.1234/retained', originalFile: original });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
  db.close();
}

test('v1 original, citation ID, notes and project associations survive repeatable migration', async () => {
  const api = await freshStore(), original = new Blob(['original-pdf-bytes'], { type: 'application/pdf' });
  await seedV1(original);
  const papers = [
    { id: 'paper-1', title: 'A research title', author: 'Alice', year: '2025', doi: '10.1234/retained', filename: 'paper.pdf', project: 'p1', status: '阅读中', notes: 'old note', created: '2026-02-01' },
    { id: 'paper-2', title: 'A research title', author: 'Bob', project: 'p2', notes: 'separate citation with the same title', created: '2026-02-02' },
    { id: 'paper-deleted', title: 'Deleted', deleted: true },
  ];
  const before = structuredClone(papers), result = await api.migrateLegacyPapers(papers);
  assert.equal(result.merged, 1); assert.equal(result.migrated, 1);
  assert.equal(result.mapping['paper-1'], 'source-kept');
  assert.notEqual(result.mapping['paper-2'], 'source-kept');
  assert.deepEqual(papers, before, 'migration leaves the legacy backup untouched');
  const doc = await api.getKnowledgeDocument('source-kept');
  assert.equal(await doc.originalFile.text(), await original.text());
  assert.equal(doc.text, '[第 1 页]\nquantum testing original source');
  assert.equal(doc.title, 'A research title'); assert.equal(doc.status, '阅读中');
  assert.deepEqual(doc.projectIds, ['p1']); assert.deepEqual(doc.legacyPaperIds, ['paper-1']);
  await api.updateKnowledgeDocument('source-kept', { title: 'Edited title', notes: 'edited note', projectIds: ['p1', 'p3'] });
  const again = await api.migrateLegacyPapers(papers);
  assert.equal(again.skipped, 2); assert.equal(again.migrated, 0);
  assert.equal((await api.getKnowledgeDocument('source-kept')).notes, 'edited note');
  assert.equal((await api.listKnowledgeDocuments()).length, 2);
  assert.equal((await api.searchKnowledge('quantum', ['old-base']))[0].documentId, 'source-kept');
});

test('conflicting notes are preserved; unique DOI matches; ambiguous filenames stay separate', async () => {
  const api = await freshStore();
  const a = await api.createKnowledgeBase({ name: 'A' }), b = await api.createKnowledgeBase({ name: 'B' });
  const firstFile = new Blob(['first']), otherFile = new Blob(['second']);
  const one = await api.addKnowledgeDocument(a.id, { name: 'same.pdf', text: 'first source', type: 'pdf', size: firstFile.size }, firstFile);
  await api.addKnowledgeDocument(b.id, { name: 'same.pdf', text: 'second source', type: 'pdf', size: otherFile.size }, otherFile);
  await api.updateKnowledgeDocument(one.id, { doi: '10.1234/example', notes: 'current note', projectIds: ['current-project'] });
  const result = await api.migrateLegacyPapers([
    { id: 'doi-paper', title: 'Title differs', doi: 'https://doi.org/10.1234/EXAMPLE', notes: 'legacy note', project: 'legacy-project' },
    { id: 'ambiguous-paper', title: 'Same name', filename: 'same.pdf' },
  ]);
  assert.equal(result.mapping['doi-paper'], one.id);
  assert.notEqual(result.mapping['ambiguous-paper'], one.id);
  const merged = await api.getKnowledgeDocument(one.id);
  assert.match(merged.notes, /current note/); assert.match(merged.notes, /legacy note/);
  assert.deepEqual(merged.projectIds, ['current-project', 'legacy-project']);
  assert.equal((await api.listKnowledgeDocuments()).length, 3);
});

test('metadata-only notes are excluded from source retrieval; attach keeps identity and metadata', async () => {
  const api = await freshStore(), base = await api.createKnowledgeBase({ name: 'Library' });
  const record = await api.createKnowledgeRecord(base.id, { title: 'Unattached paper', notes: 'quantum speculation only', author: 'Alice', projectIds: ['p1', 'p2'], status: '已读', demo: true });
  await api.createKnowledgeRecord(base.id, { title: 'Another citation' });
  assert.deepEqual(await api.searchKnowledge('quantum', [base.id]), []);
  assert.equal(record.type, 'record'); assert.equal(record.characters, 0);
  const file = new Blob(['actual bytes']);
  const attached = await api.attachKnowledgeOriginal(record.id, { name: 'actual.txt', type: 'txt', text: 'quantum actual source', size: file.size }, file);
  assert.equal(attached.id, record.id); assert.equal(attached.title, 'Unattached paper');
  assert.equal(attached.notes, 'quantum speculation only'); assert.deepEqual(attached.projectIds, ['p1', 'p2']);
  assert.equal(attached.status, '已读'); assert.equal(attached.type, 'txt');
  assert.equal(attached.demo, false, 'attaching an original makes an example a user-edited record');
  const hits = await api.searchKnowledge('quantum', [base.id]);
  assert.equal(hits[0].documentId, record.id); assert.equal(hits[0].text, 'quantum actual source');
  await assert.rejects(api.attachKnowledgeOriginal(record.id, { name: 'other.txt', text: 'other text', size: file.size }, file), /已有全文/);
  assert.equal((await api.getKnowledgeDocument(record.id)).text, 'quantum actual source');
});

test('backup v2 round-trip preserves bibliographic metadata, notes, lineage, multiple projects and text', async () => {
  const api = await freshStore(), base = await api.createKnowledgeBase({ name: 'Library' });
  const file = new Blob(['source bytes']);
  const source = await api.addKnowledgeDocument(base.id, { name: 'paper.md', type: 'md', size: file.size, text: '# Original\nsource content' }, file);
  await api.updateKnowledgeDocument(source.id, { title: 'Published paper', author: 'A; B', year: '2026', doi: '10.1/test', url: 'https://example.org/paper', status: '阅读中', notes: 'Reading note', projectIds: ['p1', 'p2'] });
  const migration = await api.migrateLegacyPapers([{ id: 'legacy-entry', title: 'Citation only', filename: 'missing-original.pdf', notes: 'manual notes', project: 'p3', demo: true }]);
  const backup = JSON.parse(JSON.stringify(await api.exportKnowledgeBackup()));
  assert.equal(backup.version, 2);
  const target = await freshStore(), result = await target.importKnowledgeBackup(backup);
  assert.equal(result.documents, 2);
  const restored = await target.getKnowledgeDocument(source.id);
  for (const key of ['title', 'author', 'year', 'doi', 'url', 'status', 'notes', 'projectIds']) assert.deepEqual(restored[key], backup.documents.find(doc => doc.id === source.id)[key]);
  assert.equal(restored.text, '# Original\nsource content');
  assert.equal(restored.originalFile, null, 'text backups still explicitly omit original files');
  const citation = await target.getKnowledgeDocument(migration.mapping['legacy-entry']);
  assert.deepEqual(citation.legacyPaperIds, ['legacy-entry']); assert.equal(citation.demo, true);
  assert.equal(citation.legacyFilename, 'missing-original.pdf');
  assert.equal(citation.type, 'record'); assert.equal(citation.text, '');
  const second = await target.importKnowledgeBackup(backup);
  assert.equal(second.documents, 0); assert.equal((await target.listKnowledgeDocuments()).length, 2);
  await target.updateKnowledgeDocument(citation.id, { notes: 'Edited example' });
  assert.equal((await target.getKnowledgeDocument(citation.id)).demo, false);
});

test('v1 backups load with metadata defaults and validation failures do not partially migrate', async () => {
  const api = await freshStore();
  const oldBackup = { version: 1, bases: [{ id: 'b', name: 'Old', created: '2026-01-01' }], documents: [
    { id: 'd', baseId: 'b', name: 'old.txt', type: 'txt', size: 0, text: 'original text', created: '2026-01-01' },
  ] };
  await api.importKnowledgeBackup(oldBackup);
  const old = await api.getKnowledgeDocument('d');
  assert.equal(old.title, 'old.txt'); assert.equal(old.status, '待读'); assert.deepEqual(old.projectIds, []);
  await api.updateKnowledgeDocument('d', { doi: '10.1234/rollback', notes: 'x'.repeat(499999) });
  await assert.rejects(api.migrateLegacyPapers([
    { id: 'would-be-added', title: 'New citation' },
    { id: 'too-long-after-merge', title: 'Old citation', doi: '10.1234/rollback', notes: 'append would overflow' },
  ]));
  assert.equal((await api.listKnowledgeDocuments()).length, 1);
  assert.equal((await api.listKnowledgeBases()).length, 1);
  assert.deepEqual((await api.getKnowledgeDocument('d')).legacyPaperIds, []);
});

test('a removed migrated record is not resurrected when its legacy entry has a migration marker', async () => {
  const api = await freshStore(), paper = { id: 'old', title: 'Removed citation' };
  const result = await api.migrateLegacyPapers([paper]);
  await api.deleteKnowledgeDocument(result.mapping.old);
  const repeat = await api.migrateLegacyPapers([{ ...paper, unifiedDocumentId: result.mapping.old }]);
  assert.equal(repeat.migrated, 0); assert.equal((await api.listKnowledgeDocuments()).length, 0);
});

test('two legacy citations sharing a filename cannot silently collapse into one source', async () => {
  const api = await freshStore(), base = await api.createKnowledgeBase({ name: 'Library' }), file = new Blob(['original']);
  const source = await api.addKnowledgeDocument(base.id, { name: 'download.pdf', type: 'pdf', text: 'source text', size: file.size }, file);
  const result = await api.migrateLegacyPapers([
    { id: 'legacy-a', title: 'First paper', filename: 'download.pdf' },
    { id: 'legacy-b', title: 'Second paper', filename: 'download.pdf' },
  ]);
  assert.equal(result.merged, 0); assert.equal(result.migrated, 2);
  assert.notEqual(result.mapping['legacy-a'], result.mapping['legacy-b']);
  assert.notEqual(result.mapping['legacy-a'], source.id);
});

test('even a unique filename requires explicit merge; manual merge retains original and all associations', async () => {
  const api = await freshStore(), base = await api.createKnowledgeBase({ name: 'Library' }), file = new Blob(['original bytes']);
  const source = await api.addKnowledgeDocument(base.id, { name: 'paper.pdf', type: 'pdf', text: 'existing source text', size: file.size }, file);
  await api.updateKnowledgeDocument(source.id, { notes: 'existing note', projectIds: ['target-project'] });
  const migration = await api.migrateLegacyPapers([{ id: 'legacy-1', title: 'Long paper title', filename: 'paper.pdf', author: 'Alice', year: '2025', notes: 'old reading notes', project: 'old-project', url: 'https://example.org/paper' }]);
  assert.equal(migration.merged, 0); assert.equal(migration.migrated, 1);
  const recordId = migration.mapping['legacy-1'];
  const merged = await api.mergeKnowledgeRecord(recordId, source.id);
  assert.equal(merged.id, source.id); assert.equal(merged.title, 'Long paper title'); assert.equal(merged.author, 'Alice');
  assert.equal(merged.year, '2025'); assert.equal(merged.url, 'https://example.org/paper');
  assert.match(merged.notes, /existing note/); assert.match(merged.notes, /old reading notes/);
  assert.deepEqual(merged.projectIds, ['target-project', 'old-project']); assert.deepEqual(merged.legacyPaperIds, ['legacy-1']);
  const retained = await api.getKnowledgeDocument(source.id);
  assert.equal(retained.text, 'existing source text'); assert.equal(await retained.originalFile.text(), 'original bytes');
  assert.equal(await api.getKnowledgeDocument(recordId), null);
  const rerun = await api.migrateLegacyPapers([{ id: 'legacy-1', title: 'Old title', unifiedDocumentId: recordId }]);
  assert.equal(rerun.mapping['legacy-1'], source.id);
  const another = await api.createKnowledgeRecord(base.id, { title: 'Other citation' });
  await assert.rejects(api.mergeKnowledgeRecord(source.id, another.id), /无全文题录/);
  await assert.rejects(api.mergeKnowledgeRecord(another.id, another.id), /另一份/);
  assert.equal((await api.listKnowledgeDocuments()).length, 2);
});

test('300-character legacy titles migrate and text backups retain them', async () => {
  const api = await freshStore(), title = '文'.repeat(300);
  const migrated = await api.migrateLegacyPapers([{ id: 'long-title', title }]);
  assert.equal((await api.getKnowledgeDocument(migrated.mapping['long-title'])).title, title);
  const backup = await api.exportKnowledgeBackup(), target = await freshStore();
  await target.importKnowledgeBackup(backup);
  assert.equal((await target.getKnowledgeDocument(migrated.mapping['long-title'])).title, title);
});

test('document scope filters before ranking and a validated group move retains the source ID', async () => {
  const api = await freshStore(), a = await api.createKnowledgeBase({ name: 'A' }), b = await api.createKnowledgeBase({ name: 'B' });
  const file = new Blob(['source']);
  const first = await api.addKnowledgeDocument(a.id, { name: 'first.txt', type: 'txt', text: 'quantum quantum quantum', size: file.size }, file);
  const second = await api.addKnowledgeDocument(a.id, { name: 'second.txt', type: 'txt', text: 'quantum slower source', size: file.size }, file);
  const hits = await api.searchKnowledge('quantum', [a.id], { limit: 1, documentIds: [second.id] });
  assert.equal(hits.length, 1); assert.equal(hits[0].documentId, second.id);
  assert.deepEqual(await api.searchKnowledge('quantum', [a.id], { documentIds: [] }), []);
  await assert.rejects(api.updateKnowledgeDocument(first.id, { baseId: 'missing' }), /分组不存在/);
  assert.equal((await api.getKnowledgeDocument(first.id)).baseId, a.id);
  const moved = await api.updateKnowledgeDocument(first.id, { baseId: b.id });
  assert.equal(moved.id, first.id); assert.equal(moved.baseId, b.id);
  assert.equal((await api.searchKnowledge('quantum', [b.id]))[0].documentId, first.id);
});
