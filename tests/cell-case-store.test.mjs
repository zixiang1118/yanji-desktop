import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { listCellCases, restoreCellCases, saveCellCaseRecord, updateCellCaseNotes } from '../public/cell-case-store.js';

test('a copied ATCC record retains its sources when two tabs add personal observations', async t => {
  globalThis.indexedDB = new IDBFactory();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ user: null, teams: [] }));
  const source = {
    name: 'HEK293T', catalog: 'CRL-3216', sourceUrl: 'https://www.atcc.org/products/CRL-3216',
    referenceUrl: 'https://www.cellosaurus.org/CVCL_0063',
  };
  const copies = await Promise.all([saveCellCaseRecord(source), saveCellCaseRecord(source)]);
  assert.equal(copies.filter(copy => copy.created).length, 1);
  const original = copies[0].record;
  await updateCellCaseNotes(original, { ...original, notes: '观察记录 A' });
  await assert.rejects(updateCellCaseNotes(original, { ...original, notes: '观察记录 B' }), /另一个页面/);
  const merged = await updateCellCaseNotes(original, { ...original, medium: '实验室记录', name: '不改株名' });
  assert.deepEqual(merged, { ...original, medium: '实验室记录', notes: '观察记录 A' });
  assert.equal((await saveCellCaseRecord(source)).created, false);
  assert.equal(await restoreCellCases([original]), 0);
  assert.deepEqual(await listCellCases(), [merged]);
});

test('a malformed backup cannot partially import a cell or attach a different ATCC product', async t => {
  globalThis.indexedDB = new IDBFactory();
  t.mock.method(globalThis, 'fetch', async () => Response.json({ user: null, teams: [] }));
  const manual = { name: '本地株', origin: 'manual' };
  assert.throws(() => restoreCellCases([manual, {
    name: '错误来源', catalog: 'CRL-3216', sourceUrl: 'https://www.atcc.org/products/CCL-2',
  }]), /产品链接/);
  assert.deepEqual(await listCellCases(), []);
  assert.equal(await restoreCellCases([manual, manual]), 1);
  assert.equal(await restoreCellCases([manual]), 0);
});
