import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { CELL_LINES, searchCellLines } from '../public/cell-lines.js';

test('cell catalogue resolves names and ATCC IDs without confusing a derivative for its parent', () => {
  const ids = query => searchCellLines(query).map(record => record.id);
  assert.deepEqual(ids('我想培养 ＨｅＬａ 细胞'), ['CCL-2']);
  assert.deepEqual(ids('HEK–293 的培养条件是什么？'), ['CRL-1573']);
  assert.deepEqual(ids('如何培养CHO-K1'), ['CCL-61']);
  assert.deepEqual(ids('请问 HeLa 细胞的培养条件、传代步骤和正常形态图片有哪些？'), ['CCL-2']);
  assert.deepEqual(ids('ATCC：ＣＲＬ－１６５８'), ['CRL-1658']);
  assert.deepEqual(ids('海拉'), ['CCL-2']);
  assert.deepEqual(ids('MCF-7'), ['HTB-22']);
  assert.deepEqual(ids('K562'), ['CCL-243']);
  for (const query of ['293T', 'HeLa S3', 'CRL-1573.3', 'CHO-K1/SF', 'CCL-61.4', 'MCF10A']) assert.deepEqual(ids(query), []);
  assert.equal(new Set(ids('')).size, CELL_LINES.length);
});

test('every culture is paired with its own ATCC record, procedure, attributed photo and local image asset', async () => {
  const files = new Set();
  for (const cell of CELL_LINES) {
    assert.equal(cell.sourceUrl, 'https://www.atcc.org/products/' + cell.id.toLowerCase());
    assert.match(cell.verifiedOn, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(cell.passageSteps.length >= 3);
    assert.ok(cell.splitRatio && cell.renewal && cell.medium && cell.supplement);
    assert.ok(cell.image.credit && cell.image.caption && cell.image.license);
    assert.match(cell.image.sourceUrl, /^https:/);
    assert.match(cell.image.licenseUrl, /^https:/);
    assert.match(cell.image.src, /^\.\/cell-images\/[a-z\d-]+\.jpg$/);
    assert.ok(!files.has(cell.image.src));
    files.add(cell.image.src);
    const file = await readFile(new URL('../public/' + cell.image.src.slice(2), import.meta.url));
    assert.deepEqual([...file.subarray(0, 3)], [255, 216, 255]);
  }
});
