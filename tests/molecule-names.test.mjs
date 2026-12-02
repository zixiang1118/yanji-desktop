import test from 'node:test';
import assert from 'node:assert/strict';
import { hasChineseName, resolveChineseMolecule } from '../public/molecule-names.js';

const response = value => new Response(typeof value === 'string' ? value : JSON.stringify(value));
const claim = (value, rank = 'normal') => ({ rank, mainsnak: { snaktype: 'value', datavalue: { value } } });
const entity = (id, name, cid, extra = {}) => ({ id, labels: { zh: { value: name }, en: { value: 'English name' } }, claims: { P662: [claim(String(cid))] }, ...extra });
function server(hits, entities) {
  const calls = [];
  return { calls, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    const params = new URL(url).searchParams;
    if (params.get('action') === 'wbsearchentities') return response({ search: hits });
    if (params.get('action') === 'wbgetclaims') { const value = entities[params.get('entity')]?.claims?.[params.get('property')]; return response({ claims: value ? { [params.get('property')]: value } : {} }); }
    return response({ entities: Object.fromEntries(Object.entries(entities).map(([id, item]) => [id, { ...item, claims: undefined }])) });
  } };
}

test('common simplified/traditional aliases and fullwidth forms resolve locally without guessing prefixes', async () => {
  let calls = 0;
  const options = { fetchImpl: async () => { calls++; return response({ search: [] }); } };
  for (const [name, cid, title] of [['咖啡因', 2519, '咖啡因'], ['咖啡鹼', 2519, '咖啡因'], ['乙醯水楊酸', 2244, '阿司匹林'], ['酒精', 702, '乙醇'], ['醋酸', 176, '乙酸'], ['Ｄ－葡萄糖', 5793, 'D-葡萄糖'], ['Ｌ－葡萄糖', 2724488, 'L-葡萄糖']]) {
    assert.deepEqual(await resolveChineseMolecule(name, options), { cid, title });
  }
  assert.equal(calls, 0);
  for (const name of ['75%酒精', '医用酒精', '阿司匹林钠']) await assert.rejects(resolveChineseMolecule(name, options), { code: 'NOT_FOUND' });
  assert.equal(calls, 3);
  assert.equal(hasChineseName('caffeine'), false);
  assert.equal(hasChineseName('D-葡萄糖'), true);
});

test('generic glucose requires an explicit stereoisomer choice without downloading a guessed CID', async () => {
  let calls = 0;
  await assert.rejects(resolveChineseMolecule('葡萄糖', { fetchImpl: async () => { calls++; } }), error => {
    assert.equal(error.code, 'AMBIGUOUS_NAME');
    assert.deepEqual(error.candidates.map(({ cid, title }) => ({ cid, title })), [{ cid: 5793, title: 'D-葡萄糖' }, { cid: 2724488, title: 'L-葡萄糖' }]);
    return true;
  });
  assert.equal(calls, 0);
});

test('a unique exact Wikidata label resolves only through the fixed APIs and valid non-deprecated P662', async () => {
  const compound = entity('Q123', '槲皮素', 5280343);
  compound.claims.P662.push(claim('999', 'deprecated'), { mainsnak: { snaktype: 'novalue' } });
  const api = server([{ id: 'Q123', label: '槲皮素', match: { text: '槲皮素' }, url: 'https://evil.invalid' }], { Q123: compound });
  assert.deepEqual(await resolveChineseMolecule('槲皮素', api), { cid: 5280343, title: '槲皮素' });
  assert.equal(api.calls.length, 3);
  for (const { url, options } of api.calls) {
    assert.equal(new URL(url).origin, 'https://www.wikidata.org');
    assert.equal(new URL(url).pathname, '/w/api.php');
    assert.equal(new URL(url).searchParams.get('origin'), '*');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
  }
  assert.equal(new URL(api.calls[1].url).searchParams.get('ids'), 'Q123');
  assert.equal(new URL(api.calls[1].url).searchParams.get('props'), 'labels|aliases|descriptions');
  assert.equal(new URL(api.calls[2].url).searchParams.get('entity'), 'Q123');
  assert.equal(new URL(api.calls[2].url).searchParams.get('property'), 'P662');
});

test('exact aliases are accepted but partial prefixes never become an automatic identification', async () => {
  const compound = entity('Q100', '目标全名', 42, { aliases: { zh: [{ value: '目标别名' }] }, labels: { zh: { value: '目标全名' } }, claims: { P662: [claim('42')], P274: [claim('C₂H₆O')] } });
  assert.deepEqual(await resolveChineseMolecule('目标别名', server([{ id: 'Q100', label: '目标全名' }], { Q100: compound })), { cid: 42, title: '目标全名' });
  await assert.rejects(resolveChineseMolecule('目标', server([{ id: 'Q100', label: '目标全名' }], { Q100: compound })), error => error.code === 'AMBIGUOUS_NAME' && error.candidates[0].title === '目标全名');
});

test('exact matches from different compounds produce bounded explicit candidates, deduplicated by CID', async () => {
  const hits = [], entities = {};
  for (let i = 1; i <= 8; i++) {
    hits.push({ id: `Q${i}`, label: '同名物质' });
    entities[`Q${i}`] = entity(`Q${i}`, '同名物质', i < 3 ? 10 : i + 10, { descriptions: { zh: { value: '<img onerror=x>' } }, labels: { zh: { value: '同名物质' }, en: { value: 'name ' + i } }, claims: { P662: [claim(String(i < 3 ? 10 : i + 10))] } });
  }
  await assert.rejects(resolveChineseMolecule('同名物质', server(hits, entities)), error => {
    assert.equal(error.code, 'AMBIGUOUS_NAME'); assert.equal(error.candidates.length, 6);
    assert.equal(new Set(error.candidates.map(item => item.cid)).size, 6);
    assert.equal(error.candidates[0].description, '<img onerror=x>', 'UI must insert this text safely');
    assert.equal(error.candidates[0].entityId, 'Q1'); return true;
  });
});

test('an ambiguous entity with several live CIDs demands a full chemical identity instead of identical choices', async () => {
  const compound = entity('Q161249', '乳酸', 612);
  compound.claims.P662.push(claim('19789253'));
  await assert.rejects(resolveChineseMolecule('乳酸', server([{ id: 'Q161249', label: '乳酸' }], { Q161249: compound })), error => error.code === 'AMBIGUOUS_NAME' && error.candidates === undefined);
});

test('invalid entity IDs, wrong returned identity, bad CIDs and absent P662 cannot choose a molecule', async () => {
  let calls = 0;
  await assert.rejects(resolveChineseMolecule('未知物质', { fetchImpl: async () => { calls++; return response({ search: [{ id: 'Q1|Q2' }, { id: 'https://evil.invalid' }] }); } }), { code: 'NOT_FOUND' });
  assert.equal(calls, 1);
  for (const compound of [entity('Q2', '未知物质', 42), entity('Q1', '未知物质', '42/evil'), { id: 'Q1', labels: { zh: { value: '未知物质' } }, claims: {} }]) {
    await assert.rejects(resolveChineseMolecule('未知物质', server([{ id: 'Q1', label: '未知物质' }], { Q1: compound })), { code: 'NOT_FOUND' });
  }
});

test('continued search results cannot silently assert uniqueness from a truncated page', async () => {
  const api = server([{ id: 'Q1', label: '目标名称' }], { Q1: entity('Q1', '目标名称', 42) });
  await assert.rejects(resolveChineseMolecule('目标名称', { fetchImpl: async (url, options) => new URL(url).searchParams.get('action') === 'wbsearchentities'
    ? response({ search: [{ id: 'Q1', label: '目标名称' }], 'search-continue': 8 })
    : api.fetchImpl(url, options) }), error => error.code === 'AMBIGUOUS_NAME' && error.candidates.length === 1);
});

test('large unrelated claims are never requested; exact entities are prioritized and CID concurrency stays bounded', async () => {
  const hits = [{ id: 'Q1', label: '目标分子' }, ...Array.from({ length: 7 }, (_, i) => ({ id: `Q${i + 2}`, label: '近似分子' + i }))];
  const entities = Object.fromEntries(hits.map(hit => [hit.id, entity(hit.id, hit.label, 42)]));
  entities.Q1.claims.P999 = [{ large: 'x'.repeat(700 * 1024) }];
  const api = server(hits, entities);
  assert.deepEqual(await resolveChineseMolecule('目标分子', api), { cid: 42, title: '目标分子' });
  assert.equal(api.calls.length, 3);
  assert.equal(new URL(api.calls.at(-1).url).searchParams.get('entity'), 'Q1');

  let active = 0, maximum = 0;
  const all = server(hits, Object.fromEntries(hits.map((hit, i) => [hit.id, entity(hit.id, hit.label, 40 + i)])));
  await assert.rejects(resolveChineseMolecule('分子近似查询', { fetchImpl: async (url, options) => {
    if (new URL(url).searchParams.get('action') !== 'wbgetclaims') return all.fetchImpl(url, options);
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    return all.fetchImpl(url, options);
  } }), { code: 'AMBIGUOUS_NAME' });
  assert.equal(maximum, 2);
  assert.equal(all.calls.filter(call => new URL(call.url).searchParams.get('action') === 'wbgetclaims').length, 8);
});

test('exact non-molecule entries without P662 do not suppress selectable approximate compound results', async () => {
  const hits = [{ id: 'Q1', label: '相近名字' }, { id: 'Q2', label: '相近名字化合物' }];
  const entities = { Q1: { id: 'Q1', labels: { zh: { value: '相近名字' } }, claims: {} }, Q2: entity('Q2', '相近名字化合物', 42) };
  await assert.rejects(resolveChineseMolecule('相近名字', server(hits, entities)), error => error.code === 'AMBIGUOUS_NAME' && error.candidates[0].cid === 42 && error.candidates[0].title === '相近名字化合物');
});

test('network failures, bad JSON, service errors and oversized bodies remain explicit', async () => {
  await assert.rejects(resolveChineseMolecule('测试分子', { fetchImpl: async () => { throw Error('network'); } }), { code: 'NAME_LOOKUP_UNAVAILABLE' });
  await assert.rejects(resolveChineseMolecule('测试分子', { fetchImpl: async () => new Response('busy', { status: 429 }) }), { code: 'NAME_LOOKUP_UNAVAILABLE' });
  await assert.rejects(resolveChineseMolecule('测试分子', { fetchImpl: async () => response({ error: { code: 'busy' } }) }), { code: 'NAME_LOOKUP_UNAVAILABLE' });
  for (const value of ['invalid json', '{}', 'x'.repeat(512 * 1024 + 1)]) await assert.rejects(resolveChineseMolecule('测试分子', { fetchImpl: async () => response(value) }), { code: 'INVALID_NAME_RESPONSE' });
  await assert.rejects(resolveChineseMolecule('测试分子', { fetchImpl: async () => new Response('x', { headers: { 'content-length': String(512 * 1024 + 1) } }) }), { code: 'INVALID_NAME_RESPONSE' });
});

test('abort and timeout interrupt both pending fetches and stalled response bodies', async () => {
  const controller = new AbortController(); let fetchSignal;
  const pending = resolveChineseMolecule('测试分子', { signal: controller.signal, fetchImpl: async (_, { signal }) => { fetchSignal = signal; return new Promise(() => {}); } });
  controller.abort(); await assert.rejects(pending, { name: 'AbortError' }); assert.equal(fetchSignal.aborted, true);
  await assert.rejects(resolveChineseMolecule('测试分子', { timeoutMs: 5, fetchImpl: async () => new Promise(() => {}) }), { code: 'NAME_LOOKUP_UNAVAILABLE' });
  await assert.rejects(resolveChineseMolecule('测试分子', { timeoutMs: 5, fetchImpl: async () => new Response(new ReadableStream({ start() {} })) }), { code: 'NAME_LOOKUP_UNAVAILABLE' });
  await assert.rejects(resolveChineseMolecule('咖啡因', { signal: controller.signal }), { name: 'AbortError' });
});

test('malformed or credential-like inputs never leave the browser', async () => {
  let calls = 0;
  for (const query of ['', 'caffeine', '测试\n分子', '中文 https://bad.invalid', '中文 user@example.com', '中文 Bearer secret', '中文 sk-abcdefghijklmnop', '字'.repeat(201)]) {
    await assert.rejects(resolveChineseMolecule(query, { fetchImpl: async () => { calls++; } }), { code: 'INVALID_QUERY' });
  }
  assert.equal(calls, 0);
});
