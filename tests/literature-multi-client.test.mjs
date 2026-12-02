import assert from 'node:assert/strict';
import { LITERATURE_PROVIDERS, selectLiteratureProviders, shouldSearchLiterature, suggestLiteratureQuery, cleanLiteratureQuery, safeLiteratureSearch, searchLiterature, literatureSourcesMarkup, literatureContext, formatLiteratureFallback } from '../public/literature-search.js';
import { resolveLiteratureQuery } from '../public/literature-query.js';
const checked = [];
async function check(name, fn) { await fn(); checked.push(name); console.log('PASS ' + name); }
const at = '2026-10-21T09:00:00.000Z';
const arxiv = { provider: 'arXiv', id: '1706.03762v7', title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017, abstract: 'Attention model.' };
const pubmed = { provider: 'PubMed', id: '12345678', pmid: '12345678', title: 'Clinical transformers', authors: ['A Researcher'], year: 2025, doi: '10.1234/test(2025)', abstract: 'Published biomedical abstract.' };
const crossref = { provider: 'Crossref', id: '10.1234/test(2025)', doi: '10.1234/test(2025)', title: 'Clinical transformers', authors: ['A Researcher'], year: 2025, abstract: '' };
const fixture = { status: 'success', provider: '多数据库', query: 'transformer', searchedAt: at, sources: [
  { provider: 'arXiv', status: 'success', query: 'transformer', searchedAt: at, count: 1 },
  { provider: 'PubMed', status: 'success', query: 'transformer', searchedAt: '2026-10-21T08:58:00Z', count: 1, cached: true },
  { provider: 'Crossref', status: 'success', query: 'transformer', searchedAt: at, count: 1 },
], records: [arxiv, pubmed, crossref] };
const response = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

await check('数据库选择：默认三库、显式范围、排除和标识符路由', () => {
  assert.deepEqual(LITERATURE_PROVIDERS, ['arxiv', 'pubmed', 'crossref']);
  assert.deepEqual(selectLiteratureProviders('联网检索 transformer 论文'), LITERATURE_PROVIDERS);
  assert.deepEqual(selectLiteratureProviders('请在 PubMed、Crossref 检索关于 transformer 的论文。'), ['pubmed', 'crossref']);
  assert.deepEqual(selectLiteratureProviders('只在 PubMed 找文章'), ['pubmed']);
  assert.deepEqual(selectLiteratureProviders('只在 Crossref 检索关于 PubMed 的研究论文'), ['crossref']);
  assert.deepEqual(selectLiteratureProviders('在 PubMed、Crossref 检索关于 arXiv 的论文'), ['pubmed', 'crossref']);
  assert.deepEqual(selectLiteratureProviders('Only search Crossref for papers about PubMed'), ['crossref']);
  assert.deepEqual(selectLiteratureProviders('文献仅检索 PubMed，解读论文中的 Crossref 示例。'), ['pubmed']);
  assert.deepEqual(selectLiteratureProviders('Search in PubMed for papers about Crossref'), ['pubmed']);
  assert.deepEqual(selectLiteratureProviders('不要 arXiv，查找 transformer 论文'), ['pubmed', 'crossref']);
  assert.deepEqual(selectLiteratureProviders('不要在 arXiv 和 Crossref 检索，只在 PubMed 找论文'), ['pubmed']);
  assert.deepEqual(selectLiteratureProviders("Don't use arxiv; find transformer papers in PubMed"), ['pubmed']);
  assert.deepEqual(selectLiteratureProviders('Exclude PubMed and Crossref; find transformer papers'), ['arxiv']);
  assert.deepEqual(selectLiteratureProviders('查询 PMID:12345678'), ['pubmed']);
  assert.deepEqual(selectLiteratureProviders('查找 DOI:10.1234/test'), ['crossref', 'pubmed']);
  assert.deepEqual(selectLiteratureProviders('仅在Crossref查询 PMID:12345678'), ['crossref']);
  assert.deepEqual(selectLiteratureProviders('不要arxiv，不要pubmed，不要crossref'), []);
});
await check('数据库和标识符查询触发，整体禁联网始终优先', () => {
  for (const query of ['在PubMed搜索transformer', 'Crossref find transformer articles', '查询 PMID:12345678', '检索 DOI:10.1234/test', '不要arxiv，只在PubMed检索论文']) assert.equal(shouldSearchLiterature(query), true, query);
  for (const query of ['不要联网，在PubMed查transformer', 'Only use my uploaded documents; PubMed search', 'Do not access the internet; Crossref find transformer', '不要arxiv，不要pubmed，不要crossref']) assert.equal(shouldSearchLiterature(query, ['nature-academic-search'], true), false, query);
});
await check('精准 PMID、DOI 与官方URL保留，库名不进入主题关键词', async () => {
  for (const [input, output] of [
    ['请在 PubMed、Crossref 检索关于 transformer 的论文。', 'transformer'],
    ['Search PubMed for transformer papers', 'transformer'],
    ['查询 PMID:12345678', 'PMID:12345678'],
    ['检索 https://pubmed.ncbi.nlm.nih.gov/12345678/', 'PMID:12345678'],
    ['查询 DOI:10.1234/test(2025)', '10.1234/test(2025)'],
    ['找 https://doi.org/10.1234/test%282025%29', '10.1234/test(2025)'],
    ['检索 https://arxiv.org/abs/1706.03762v7', '1706.03762v7'],
  ]) {
    assert.equal(suggestLiteratureQuery(input), output, input);
    assert.equal(await resolveLiteratureQuery(input, { translate: () => { throw Error('No model should be needed'); } }), output);
  }
  assert.equal(cleanLiteratureQuery('https://pubmed.ncbi.nlm.nih.gov/12345678/'), 'PMID:12345678');
  assert.equal(cleanLiteratureQuery('https://doi.org/10.1234/test%282025%29'), '10.1234/test(2025)');
  assert.equal(cleanLiteratureQuery('https://doi.org.evil.example/10.1234/test'), '');
  assert.equal(cleanLiteratureQuery('https://user:secret@doi.org/10.1234/test'), '');
  assert.equal(suggestLiteratureQuery('在PubMed找锂电池寿命预测论文'), '');
});
await check('同源请求只发送查询、条数和白名单数据库，非法范围不发送', async () => {
  let captured, calls = 0;
  const fetchImpl = async (_, options) => { calls++; captured = JSON.parse(options.body); return response(fixture); };
  await searchLiterature('transformer', { providers: ['pubmed', 'crossref', 'pubmed'], limit: 2, fetchImpl });
  assert.deepEqual(captured, { query: 'transformer', limit: 2, providers: ['pubmed', 'crossref'] });
  for (const providers of [[], ['evil'], ['arxiv', 'evil'], 'pubmed']) { const result = await searchLiterature('transformer', { providers, fetchImpl }); assert.equal(result.status, 'error'); }
  assert.equal(calls, 1);
});
await check('三库记录和来源有界，DOI合并保留安全引用与真实历史时间', () => {
  const input = structuredClone(fixture);
  input.records[1].url = 'javascript:alert(1)'; input.records[2].url = 'https://evil.example';
  input.records[1].sourceRefs = [{ provider: 'Crossref', id: crossref.id, url: 'https://evil.example' }, { provider: 'Unknown', id: 'steal' }];
  const result = safeLiteratureSearch(input);
  assert.equal(result.records.length, 2); assert.equal(result.sources.length, 3);
  const record = result.records[1];
  assert.equal(record.pmid, '12345678'); assert.equal(record.url, 'https://pubmed.ncbi.nlm.nih.gov/12345678/');
  assert.equal(record.sourceRefs.length, 2); assert.equal(record.sourceRefs[1].url, 'https://doi.org/10.1234/test%282025%29');
  assert.equal(record.pdfUrl, undefined); assert.equal(result.sources[1].searchedAt, '2026-10-21T08:58:00.000Z');
  assert.equal(result.sources[1].cached, true);
  assert.deepEqual(safeLiteratureSearch(result), result);
  const many = { ...fixture, records: Array.from({ length: 20 }, (_, index) => ({ ...pubmed, id: String(10000000 + index), doi: '' })), sources: [...fixture.sources, fixture.sources[0]] };
  assert.equal(safeLiteratureSearch(many).records.length, 5); assert.equal(safeLiteratureSearch(many).sources.length, 3);
  for (const record of [{ ...pubmed, id: '../bad' }, { ...crossref, id: 'javascript:alert(1)' }, { ...crossref, id: '10.1234/\ud800' }, { ...crossref, id: '10.1234/' + 'x'.repeat(400) }, { ...arxiv, provider: 'Unknown' }]) assert.equal(safeLiteratureSearch({ ...fixture, records: [record] }).status, 'error');
});
await check('部分失败保持成功结果，失败来源不变成已找到或未匹配', async () => {
  const mixed = { ...fixture, sources: [fixture.sources[0], { provider: 'PubMed', status: 'error', query: 'transformer', searchedAt: at, error: '限流', retryAfter: 10 }, { provider: 'Crossref', status: 'no-results', query: 'transformer', searchedAt: at, count: 0 }], records: [arxiv, pubmed] };
  const result = await searchLiterature('transformer', { fetchImpl: async () => response(mixed) });
  assert.equal(result.partial, true); assert.equal(result.status, 'success'); assert.equal(result.records.length, 1);
  const markup = literatureSourcesMarkup(result);
  assert.ok(markup.includes('部分来源未完成')); assert.ok(markup.includes('未完成：限流')); assert.ok(markup.includes('未找到匹配文献')); assert.ok(markup.includes('2026/10/21 17:00'));
  assert.ok(formatLiteratureFallback(result).includes('未完成的来源：PubMed'));
  assert.ok(literatureContext(result).includes('绝不能说失败来源已查到结果'));
  const allFailed = { status: 'error', provider: '多数据库', searchedAt: at, records: [], error: '数据库请求未完成', sources: mixed.sources.slice(1, 2) };
  const failed = await searchLiterature('transformer', { fetchImpl: async () => response(allFailed, 502) });
  assert.equal(failed.sources[0].error, '限流'); assert.equal(failed.sources[0].searchedAt, at); assert.equal(failed.records.length, 0);
  assert.equal(safeLiteratureSearch({ ...allFailed, status: 'no-results' }).status, 'error');
});
await check('Crossref无摘要按题录展示，注入文本转义，历史不冒充本轮', () => {
  const value = { ...fixture, records: [{ ...crossref, title: '<img src=x onerror=alert(1)>', sourceRefs: [{ provider: 'Crossref', id: crossref.id, url: 'javascript:alert(1)' }] }], sources: [fixture.sources[2]] };
  const markup = literatureSourcesMarkup(value);
  assert.ok(markup.includes('Crossref')); assert.ok(markup.includes('DOI:')); assert.ok(markup.includes('仅有题录')); assert.ok(markup.includes('&lt;img')); assert.ok(!markup.includes('<img'));
  assert.ok(!markup.includes('javascript:')); assert.ok(formatLiteratureFallback(value).includes('数据库未提供摘要，仅有题录'));
  const context = literatureContext(value, { historical: true });
  assert.ok(context.includes('不表示本轮重新查询')); assert.ok(context.includes(at)); assert.ok(context.includes('不能编造摘要')); assert.ok(context.includes('\\u003cimg'));
  const old = { status: 'success', query: 'attention', searchedAt: at, records: [{ ...arxiv, provider: undefined }] };
  assert.equal(safeLiteratureSearch(old).records[0].provider, 'arXiv'); assert.ok(literatureSourcesMarkup(old).includes('arXiv: 1706.03762v7'));
});
console.log(checked.length + ' multi-database client checks passed');
