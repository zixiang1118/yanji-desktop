import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { openThesisStore } from '../public/thesis-store.js';

const paper = (id, ...attachments) => ({ id, materials:attachments.map(id => ({ id })) });
const upload = (id, contents = id) => ({ id, blob:new Blob([contents]) });

test('deleting a thesis clears its uploaded files and preserves shared files and other owners', async t => {
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = new IDBFactory();
  t.after(() => { globalThis.indexedDB = previous; });
  const store = await openThesisStore('first-owner');
  const otherOwner = await openThesisStore('second-owner');

  await store.save(paper('remove-me', 'shared', 'removed-from-form'), 0, [
    upload('shared'), upload('removed-from-form')
  ]);
  const version = await store.save(paper('remove-me', 'shared'), 1);
  await store.save(paper('keep-me', 'shared'), 0);
  await otherOwner.save(paper('remove-me', 'removed-from-form'), 0, [upload('removed-from-form', 'other owner')]);

  await assert.rejects(store.remove('remove-me', version - 1), /另一个标签页/);
  assert.equal((await store.list()).length, 2);
  assert.ok(await store.file('removed-from-form'));

  await store.remove('remove-me', version);
  assert.deepEqual((await store.list()).map(record => record.paper.id), ['keep-me']);
  assert.equal(await store.file('removed-from-form'), null);
  assert.equal(await (await store.file('shared')).text(), 'shared');
  assert.equal(await (await otherOwner.file('removed-from-form')).text(), 'other owner');
  await assert.rejects(store.save(paper('remove-me'), version), /另一个标签页/);
});
