import assert from 'node:assert/strict';
import test from 'node:test';
import { searchAtcc } from '../server/atcc-search.mjs';

const atcc = accession => ({ database:'ATCC', accession, url:'https://www.atcc.org/products/' + accession });
const line = (name, accession, refs) => ({
  'name-list':[{ type:'identifier', value:name }, { type:'synonym', value:name.toUpperCase() }],
  'accession-list':[{ type:'primary', value:accession }],
  'xref-list':refs
});
const hela = {
  ...line('HeLa', 'CVCL_0030', [
    atcc('CCL-2'), atcc('CRM-CCL-2'), atcc('CCL-2'),
    { ...atcc('CRL-7923'), discontinued:'true' },
    { ...atcc('CCL-3'), url:'https://www.atcc.org/products/CCL-2' },
    { ...atcc('CCL-4'), url:'https://example.org/products/CCL-4' },
    { database:'CLS', accession:'300194' }
  ]),
  'species-list':[{ label:'Homo sapiens (Human)' }],
  'derived-from-site-list':[{ site:{ value:'Uterus, cervix' } }]
};
const variant = line('HeLa 229', 'CVCL_1276', [atcc('CCL-2.1')]);
const req = q => new Request('https://example.org/api/cells/atcc/search?q=' + encodeURIComponent(q));
const cells = rows => Response.json({ Cellosaurus:{ 'cell-line-list':rows } });

test('exact name ranks first, with distinct current ATCC products and traceable identity', async () => {
  const response = await searchAtcc(req('HeLa'), async url => {
    assert.equal(url.origin, 'https://api.cellosaurus.org');
    return cells([variant, hela]);
  });
  const { results } = await response.json();
  assert.deepEqual(results.map(item => item.id), ['CCL-2', 'CRM-CCL-2', 'CCL-2.1']);
  assert.deepEqual(results[0], {
    id:'CCL-2', catalog:'CCL-2', name:'HeLa', aliases:['HELA'],
    species:'Homo sapiens (Human)', tissue:'Uterus, cervix',
    sourceUrl:'https://www.atcc.org/products/CCL-2', referenceUrl:'https://www.cellosaurus.org/CVCL_0030'
  });
  assert.equal(results[2].species, '');
});

test('catalog lookup matches the requested ATCC accession exactly, including case and unicode dashes', async () => {
  const response = await searchAtcc(req('ATCC ccl‑2'), async url => {
    assert.equal(url.searchParams.get('q'), 'dr:"ATCC;ccl-2"');
    return cells([variant, hela]);
  });
  assert.deepEqual((await response.json()).results.map(item => item.id), ['CCL-2']);
  const unknown = await searchAtcc(req('ATCC CCL-2000'), async () => cells([variant, hela]));
  assert.deepEqual((await unknown.json()).results, []);
});

test('description lookup can match tissue and category across fields', async () => {
  const searches = [];
  const result = await searchAtcc(req('breast cancer'), async url => {
    searches.push(url.searchParams.get('q'));
    return cells(searches.length === 1 ? [] : [line('MCF-7', 'CVCL_0031', [atcc('HTB-22')])]);
  });
  assert.match(searches[1], /derived-from-site:"breast"/);
  assert.match(searches[1], /ca:"cancer"/);
  assert.equal((await result.json()).results[0].name, 'MCF-7');
});

test('empty results differ from upstream and input errors', async () => {
  const empty = await searchAtcc(req('NoSuchCell'), async () => cells([]));
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { results:[] });
  for (const upstream of [new Response('busy', { status:429 }), Response.json({})]) {
    const response = await searchAtcc(req('HeLa'), async () => upstream);
    assert.equal(response.status, 502);
    assert.ok((await response.json()).error);
  }
  for (const query of ['', '*', 'x'.repeat(201)]) {
    assert.equal((await searchAtcc(req(query), assert.fail)).status, 400);
  }
  assert.equal((await searchAtcc(new Request(req('HeLa'), { method:'POST' }), assert.fail)).status, 405);
});
