import test from 'node:test';
import assert from 'node:assert/strict';
import { createMultiLiteratureSearchHandler, mergeLiteratureRecords } from '../server/multi-literature-search.mjs';
import { searchLiterature } from '../public/literature-search.js';
import { compilePubmedQuery, parsePubmedXml, parseCrossrefWork, doiValue } from '../server/literature-providers.mjs';

// Small contract fixtures use observed provider field layouts; XML body text
// is synthetic so tests remain deterministic and never query external APIs.
const DTD = '<!DOCTYPE PubmedArticleSet PUBLIC "-//NLM//DTD PubMedArticle, 1st January 2026//EN" "https://dtd.nlm.nih.gov/ncbi/pubmed/out/pubmed_260101.dtd">';
const PUBMED = `<?xml version="1.0"?>${DTD}<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">26017442</PMID><Article><ArticleTitle>Deep <i>learning</i> methods</ArticleTitle><Abstract><AbstractText Label="METHODS">First <b>method</b> tested.</AbstractText><AbstractText>Second paragraph.</AbstractText></Abstract><AuthorList><Author><LastName>LeCun</LastName><ForeName>Yann</ForeName></Author><Author><CollectiveName>Example Study Group</CollectiveName></Author></AuthorList><Journal><Title>Nature</Title><JournalIssue><PubDate><Year>2015</Year><Month>May</Month><Day>28</Day></PubDate></JournalIssue></Journal></Article></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="doi">10.1038/nature14539</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>`;
const WORK = { DOI: '10.1038/NATURE14539', type: 'journal-article', title: ['Deep learning'], author: [{ given: 'Yann', family: 'LeCun' }], published: { 'date-parts': [[2015, 5, 28]] }, 'container-title': ['Nature'], URL: 'https://untrusted.invalid/spoofed' };
const CROSSREF = JSON.stringify({ status: 'ok', 'message-type': 'work-list', message: { 'total-results': 2, items: [WORK, { DOI: '10.1145/3448250', type: 'journal-article', title: ['Deep learning for AI'], published: { 'date-parts': [[2021]] }, abstract: '<jats:p>Example <jats:italic>abstract</jats:italic>.</jats:p>' }] } });
const ARXIV = '<feed><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/1706.03762v7</id><title>Attention Is All You Need</title><published>2017-06-12T17:57:34Z</published><summary>Example abstract.</summary><author><name>Ashish Vaswani</name></author></entry></feed>';
const EMPTY_ARXIV = '<feed><totalResults>0</totalResults></feed>';
const endpoint = 'https://yanji.example/api/literature/search';
const headers = { 'content-type': 'application/json', origin: 'https://yanji.example' };
const request = (body = { query: 'deep learning' }, overrides = {}) => new Request(endpoint, { method: 'POST', headers, body: JSON.stringify(body), ...overrides });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { resolve, promise }; };
const dataResponse = text => new Response(text, { headers: { 'content-type': 'application/xml' } });
function fixtureFetch(url) {
  const target = new URL(url);
  if (target.hostname === 'export.arxiv.org') return dataResponse(ARXIV);
  if (target.pathname.endsWith('esearch.fcgi')) return dataResponse(JSON.stringify({ esearchresult: { count: '1', idlist: ['26017442'] } }));
  if (target.pathname.endsWith('efetch.fcgi')) return dataResponse(PUBMED);
  if (target.pathname === '/works') return dataResponse(CROSSREF);
  return dataResponse(JSON.stringify({ status: 'ok', 'message-type': 'work', message: WORK }));
}
const handler = options => createMultiLiteratureSearchHandler({ fetchImpl: async url => fixtureFetch(url), intervals: { arxiv: 0, pubmed: 0, crossref: 0 }, pubmedStepMs: 0, upstreamTimeoutMs: 200, requestWaitMs: 1000, ...options });

test('thesis retrieval moves a wider pool through providers, merge and client after a normal search', async () => {
  const calls = [];
  const pubmed = PUBMED.match(/<PubmedArticle>[\s\S]+?<\/PubmedArticle>/)[0];
  const call = handler({ fetchImpl:async raw => {
    const url = new URL(raw);
    calls.push(url);
    if (url.hostname === 'export.arxiv.org') {
      const count = Number(url.searchParams.get('max_results'));
      const entries = Array.from({ length:count },(_,index) =>
        '<entry><id>https://arxiv.org/abs/2401.' + String(index + 1).padStart(5,'0') + 'v1</id><title>Learning paper ' + index + '</title><published>2024-01-15T00:00:00Z</published></entry>');
      return dataResponse('<feed><totalResults>15</totalResults>' + entries.join('') + '</feed>');
    }
    if (url.pathname.endsWith('esearch.fcgi')) {
      const idlist = Array.from({ length:Number(url.searchParams.get('retmax')) },(_,index) => String(26017442 + index));
      return Response.json({ esearchresult:{ count:'15', idlist } });
    }
    if (url.pathname.endsWith('efetch.fcgi')) {
      const articles = url.searchParams.get('id').split(',').map(id =>
        pubmed.replace('26017442',id).replace('10.1038/nature14539','10.1038/sample-' + id));
      return dataResponse('<PubmedArticleSet>' + articles.join('') + '</PubmedArticleSet>');
    }
    const items = Array.from({ length:Number(url.searchParams.get('rows')) },(_,index) =>
      ({ ...WORK, DOI:'10.1038/crossref-sample-' + index, volume:'12', issue:'4', page:'34–40', publisher:'Example Press' }));
    return Response.json({ status:'ok', 'message-type':'work-list', message:{ items } });
  } });
  const fetchImpl = (path,init) => call(new Request(new URL(path,endpoint),init));
  const ordinary = await searchLiterature('deep learning',{ fetchImpl });
  assert.equal(ordinary.records.length,5);
  assert.deepEqual(ordinary.sources.map(source=>source.count),[5,5,5]);
  const expanded = await searchLiterature('deep learning',{ scope:'thesis', fetchImpl });
  assert.equal(expanded.records.length,30);
  assert.deepEqual(expanded.sources.map(source=>source.count),[15,15,15]);
  const crossref = expanded.records.find(record=>record.provider==='Crossref');
  assert.deepEqual([crossref.volume,crossref.issue,crossref.pages,crossref.publisher],['12','4','34–40','Example Press']);
  assert.deepEqual(calls.filter(url=>url.hostname === 'export.arxiv.org').map(url=>url.searchParams.get('max_results')),['5','15']);
  assert.deepEqual(calls.filter(url=>url.pathname.endsWith('esearch.fcgi')).map(url=>url.searchParams.get('retmax')),['5','15']);
  assert.equal((await call(request({ query:'deep learning', scope:'thesis', limit:31 }))).status,400);
});

test('host fetch receives no provider-context receiver, as required by Workers', async () => {
  const call = handler({ fetchImpl: async function (url) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return fixtureFetch(url);
  } });
  for (const [provider, query] of [['crossref', '10.1038/nature14539'], ['pubmed', 'PMID:26017442']]) {
    const response = await call(request({ query, providers: [provider] }));
    assert.equal(response.status, 200, provider + ' must call the runtime fetch function correctly');
    const result = await response.json();
    assert.equal(result.status, 'success');
    assert.equal(result.records.length, 1);
  }
});

test('all sources run under separate leases; PubMed steps wait; DOI dedup preserves references and round-robin order', async () => {
  const acquired = [], released = [], starts = [];
  const call = handler({ pubmedStepMs: 30, acquireLease: async id => { acquired.push(id); return async () => { released.push(id); }; }, fetchImpl: async (url, init) => { assert.equal(init.redirect, 'manual'); starts.push([url, Date.now()]); return fixtureFetch(url); } });
  const response = await call(request({ query: 'deep learning', limit: 3 })), result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.status, 'success'); assert.equal(result.provider, '多数据库');
  assert.deepEqual(new Set(acquired), new Set(['arxiv', 'pubmed', 'crossref'])); assert.deepEqual(new Set(released), new Set(acquired));
  assert.deepEqual(result.records.map(record => record.provider), ['arXiv', 'PubMed', 'Crossref']);
  assert.equal(result.records[1].sourceRefs.length, 2); assert.deepEqual(result.records[1].sourceRefs.map(ref => ref.provider), ['PubMed', 'Crossref']);
  assert.deepEqual(result.sources.map(source => source.count), [1, 1, 2]);
  assert.ok(result.sources.every(source => source.status === 'success' && Number.isFinite(Date.parse(source.searchedAt))));
  const start = starts.find(([url]) => url.includes('esearch.fcgi'))[1], fetch = starts.find(([url]) => url.includes('efetch.fcgi'))[1];
  assert.ok(fetch - start >= 25); assert.equal(response.headers.get('access-control-allow-origin'), null); assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('PubMed mixed XML fields and official external DTD are parsed without fabricated dates or links', () => {
  const record = parsePubmedXml(PUBMED)[0];
  assert.equal(record.id, '26017442'); assert.equal(record.pmid, '26017442'); assert.equal(record.provider, 'PubMed');
  assert.equal(record.title, 'Deep learning methods'); assert.equal(record.abstract, 'METHODS: First method tested.\nSecond paragraph.');
  assert.deepEqual(record.authors, ['Yann LeCun', 'Example Study Group']); assert.equal(record.url, 'https://pubmed.ncbi.nlm.nih.gov/26017442/');
  assert.equal(record.published, '2015-05-28T00:00:00Z'); assert.equal(record.doi, '10.1038/nature14539');
  const partial = parsePubmedXml(PUBMED.replace('<Month>May</Month><Day>28</Day>', ''))[0];
  assert.equal(partial.year, 2015); assert.equal(partial.published, null);
  for (const xml of [PUBMED.replace(DTD, '<!DOCTYPE PubmedArticleSet [<!ENTITY x SYSTEM "https://evil.invalid">]>'), PUBMED.replace('https://dtd.nlm.nih.gov/', 'https://evil.invalid/'), PUBMED.replace(DTD, '<!DOCTYPE PubmedArticleSet [ ]>'), '<html>bad response</html>']) assert.throws(() => parsePubmedXml(xml));
});

test('Crossref uses authoritative DOI, publication date and optional abstract, never source URLs or metadata update year', () => {
  const record = parseCrossrefWork(WORK); assert.equal(record.abstract, ''); assert.equal(record.url, 'https://doi.org/10.1038/NATURE14539');
  assert.equal(record.year, 2015); assert.equal(record.published, '2015-05-28T00:00:00Z'); assert.deepEqual(record.authors, ['Yann LeCun']);
  const missing = parseCrossrefWork({ ...WORK, published: undefined, deposited: { 'date-parts': [[2026]] }, abstract: '<jats:p>One &amp; two.</jats:p>' });
  assert.equal(missing.year, null); assert.equal(missing.published, null); assert.equal(missing.abstract, 'One & two.');
  assert.equal(parseCrossrefWork({ ...WORK, DOI: 'https://evil.invalid/paper' }), null);
  assert.equal(doiValue('10.1000/test\nheader'), null);
});

test('query compilers support precise PMID, DOI and literal titles; user query operators are not executed', async () => {
  assert.deepEqual(compilePubmedQuery('PMID:26017442'), { pmid: '26017442' });
  assert.equal(compilePubmedQuery('"Deep learning"').term, '"Deep learning"[Title]');
  assert.equal(compilePubmedQuery('10.1038/nature14539').term, '"10.1038/nature14539"[AID]');
  assert.equal(compilePubmedQuery('10.1136/bmj.n71[doi]').term, '"10.1136/bmj.n71"[AID]');
  assert.equal(compilePubmedQuery('"10.1136/bmj.n71" [AID]').term, '"10.1136/bmj.n71"[AID]');
  assert.throws(()=>compilePubmedQuery('learning OR cancer[Title]'),/暂不支持/);
  assert.equal(compilePubmedQuery('learning AND cancer').term,'"learning"[All Fields] AND "cancer"[All Fields]');
  const urls = [];
  const call = handler({ fetchImpl: async url => { urls.push(new URL(url)); return fixtureFetch(url); } });
  const pub = await call(request({ query: 'PMID:26017442', providers: ['pubmed'] })); assert.equal(pub.status, 200);
  assert.equal(urls.length, 1); assert.ok(urls[0].pathname.endsWith('efetch.fcgi')); assert.equal(urls[0].searchParams.get('id'), '26017442');
  const cross = await call(request({ query: 'https://doi.org/10.1038/nature14539', providers: ['crossref'] })); assert.equal(cross.status, 200);
  assert.equal(urls[1].origin, 'https://api.crossref.org'); assert.equal(decodeURIComponent(urls[1].pathname), '/works/10.1038/nature14539');
  const wrongPmid = handler({ fetchImpl: async () => dataResponse(PUBMED) });
  assert.equal((await wrongPmid(request({ query: 'PMID:12345678', providers: ['pubmed'] }))).status, 502);
});

test('input validation rejects invalid providers, bounds, methods, cross-origin and oversized requests before fetch', async () => {
  let calls = 0; const call = handler({ fetchImpl: async () => { calls++; return fixtureFetch('https://api.crossref.org/works'); } });
  for (const [req, status] of [
    [request({ query: 'test', providers: [] }), 400], [request({ query: 'test', providers: ['pubmed', 'pubmed'] }), 400],
    [request({ query: 'test', providers: ['constructor'] }), 400], [request({ query: 'test', providers: 'all' }), 400],
    [request({ query: 'test', providers: ['https://evil.invalid'] }), 400], [request({ query: 'test', limit: 6 }), 400],
    [request({ query: 'x'.repeat(241) }), 400], [request({ query: '   ' }), 400], [request({ query: '!!!' }), 400],
    [request({}, { body: 'x'.repeat(4097) }), 400], [request({}, { body: '{bad' }), 400],
    [request({}, { headers: { ...headers, origin: 'https://evil.invalid' } }), 403],
    [request({}, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } }), 403],
    [new Request(endpoint), 405], [request({}, { headers: { 'content-type': 'text/plain' } }), 415]
  ]) { const response = await call(req); assert.equal(response.status, status); const result = await response.json(); assert.deepEqual(result.records, []); assert.deepEqual(result.sources, []); }
  assert.equal(calls, 0);
});

test('partial failures preserve successful evidence; empty with a failure is never all-source no-results', async () => {
  const call = handler({ fetchImpl: async url => url.includes('api.crossref.org') ? new Response('busy', { status: 429, headers: { 'retry-after': '7' } }) : fixtureFetch(url) });
  const result = await (await call(request())).json(); assert.equal(result.status, 'success'); assert.equal(result.partial, true); assert.equal(result.sources[2].status, 'error'); assert.equal(result.sources[2].retryAfter, 7);
  const mixed = handler({ fetchImpl: async url => url.includes('export.arxiv.org') ? dataResponse(EMPTY_ARXIV) : new Response('bad', { status: 503 }) });
  const response = await mixed(request({ query: 'x', providers: ['arxiv', 'crossref'] })), none = await response.json();
  assert.equal(response.status, 502); assert.equal(none.status, 'error'); assert.equal(none.partial, true); assert.deepEqual(none.records, []);
});

test('all normal empty sources produce no-results, exact DOI 404 is empty, malformed JSON/XML is an error', async () => {
  const call = handler({ fetchImpl: async url => url.includes('export.arxiv.org') ? dataResponse(EMPTY_ARXIV) : url.includes('esearch') ? dataResponse('{"esearchresult":{"count":"0","idlist":[],"errorlist":{"phrasesnotfound":["none"]}}}') : dataResponse('{"status":"ok","message":{"items":[]}}') });
  assert.equal((await (await call(request())).json()).status, 'no-results');
  const missing = handler({ fetchImpl: async () => new Response('missing', { status: 404 }) });
  assert.equal((await (await missing(request({ query: '10.1234/missing', providers: ['crossref'] }))).json()).status, 'no-results');
  for (const provider of ['crossref', 'pubmed']) { const bad = handler({ fetchImpl: async () => dataResponse('<bad>') }); assert.equal((await bad(request({ query: 'x', providers: [provider] }))).status, 502); }
});

test('new providers reject redirects, oversized bodies and upstream throttling without leaking headers', async () => {
  for (const provider of ['pubmed', 'crossref']) {
    for (const status of [301, 302, 303, 307, 308]) {
      let calls = 0; const call = handler({ fetchImpl: async (_, init) => { calls++; assert.equal(init.redirect, 'manual'); return new Response('redirect', { status, headers: { location: 'https://evil.invalid' } }); } });
      const response = await call(request({ query: 'x', providers: [provider] })); assert.equal(calls, 1); assert.equal(response.status, 502); assert.deepEqual((await response.json()).records, []); assert.equal(response.headers.get('location'), null);
    }
    const large = handler({ fetchImpl: async () => new Response('x'.repeat(2 * 1024 * 1024 + 1)) });
    assert.equal((await large(request({ query: 'x', providers: [provider] }))).status, 502);
    const busy = handler({ fetchImpl: async () => new Response('secret details', { status: 429, headers: { 'retry-after': '8' } }) });
    const response = await busy(request({ query: 'x', providers: [provider] })); assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '8'); assert.ok(!(await response.text()).includes('secret'));
  }
});

test('duplicate subscribers share retrieval, cached source timestamps are retained and total limit is per caller', async () => {
  const gate = deferred(); let calls = 0, clock = Date.now();
  const call = handler({ now: () => clock, cacheTtlMs: 100, fetchImpl: async url => { calls++; await gate.promise; return fixtureFetch(url); } });
  const first = call(request({ query: 'x', limit: 1, providers: ['crossref'] })), second = call(request({ query: 'x', limit: 2, providers: ['crossref'] }));
  await sleep(10); assert.equal(calls, 1); gate.resolve();
  const a = await (await first).json(), b = await (await second).json(); assert.equal(a.records.length, 1); assert.equal(b.records.length, 2); assert.equal(a.sources[0].searchedAt, b.sources[0].searchedAt);
  clock += 50; const cached = await (await call(request({ query: 'x', providers: ['crossref'] }))).json(); assert.equal(cached.sources[0].cached, true); assert.equal(cached.sources[0].searchedAt, a.sources[0].searchedAt); assert.equal(calls, 1);
  clock += 101; await call(request({ query: 'x', providers: ['crossref'] })); assert.equal(calls, 2);
});

test('provider timeout and cancellation abort active fetch and release lease while surviving subscribers continue', async () => {
  let released = 0, aborted = false;
  const call = handler({ upstreamTimeoutMs: 20, acquireLease: async () => async () => { released++; }, fetchImpl: async (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('Aborted', 'AbortError')); }, { once: true })) });
  const response = await call(request({ query: 'x', providers: ['pubmed'] })); assert.equal(response.status, 504); assert.ok(aborted); assert.equal(released, 1);
  const gate = deferred(), started = deferred(), controller = new AbortController();
  const shared = handler({ fetchImpl: async (url, init) => { started.resolve(init.signal); await gate.promise; return fixtureFetch(url); } });
  const first = shared(request({ query: 'x', providers: ['crossref'] }, { signal: controller.signal })), second = shared(request({ query: 'x', providers: ['crossref'] }));
  const signal = await started.promise;
  controller.abort(); assert.equal((await first).status, 499); assert.equal(signal.aborted, false); gate.resolve(); assert.equal((await second).status, 200);
  const all = new AbortController(); aborted = false;
  const pending = call(request({ query: 'second', providers: ['pubmed'] }, { signal: all.signal })); await sleep(5); all.abort(); assert.equal((await pending).status, 499); await sleep(5); assert.ok(aborted); assert.equal(released, 2);
});

test('lease errors prevent upstream calls; local per-source queue bounds overload and serializes requests', async () => {
  let calls = 0;
  const locked = handler({ acquireLease: async () => { throw Object.assign(Error('secret database detail'), { status: 429, retryAfter: 3 }); }, fetchImpl: async url => { calls++; return fixtureFetch(url); } });
  const response = await locked(request({ query: 'x', providers: ['crossref'] })); assert.equal(response.status, 429); assert.equal(calls, 0); assert.equal((await response.json()).sources[0].searchedAt, null);
  const gate = deferred(), starts = []; let active = 0, maximum = 0;
  const bounded = handler({ maxPending: 1, fetchImpl: async url => { await gate.promise; return fixtureFetch(url); } });
  const first = bounded(request({ query: 'first', providers: ['crossref'] })); await sleep(5); assert.equal((await bounded(request({ query: 'second', providers: ['crossref'] }))).status, 429); gate.resolve(); await first;
  const serial = handler({ intervals: { crossref: 30 }, fetchImpl: async url => { starts.push(Date.now()); maximum = Math.max(maximum, ++active); await sleep(5); active--; return fixtureFetch(url); } });
  await Promise.all(['a', 'b'].map(query => serial(request({ query, providers: ['crossref'] })))); assert.equal(maximum, 1); assert.ok(starts[1] - starts[0] >= 30);
});

test('DOI-only dedup never merges similar titles or unrelated preprint IDs', () => {
  const records = mergeLiteratureRecords([{ provider: 'arXiv', records: [{ id: '1706.03762v7', title: 'Same title', url: 'https://arxiv.org/abs/1706.03762v7' }] }, { provider: 'Crossref', records: [{ id: '10.1234/a', doi: '10.1234/a', title: 'Same title', url: 'https://doi.org/10.1234/a' }] }]);
  assert.equal(records.length, 2); assert.equal(records[0].sourceRefs.length, 1);
});

test('Crossref keyword search scans fifteen candidates and keeps only article, conference and preprint types', async () => {
  const otherTypes = ['book', 'book-chapter', 'dataset', 'peer-review', 'report'];
  const allowedTypes = ['journal-article', 'proceedings-article', 'posted-content'];
  const items = [...otherTypes, ...allowedTypes, 'journal-article', 'journal-article', 'journal-article'].map((type, index) => ({ ...WORK, DOI: '10.1234/example-' + index, type }));
  const call = handler({ fetchImpl: async url => {
    const target = new URL(url);
    assert.equal(target.searchParams.get('rows'), '15');
    assert.equal(target.searchParams.get('filter'), 'type:journal-article,type:proceedings-article,type:posted-content');
    return dataResponse(JSON.stringify({ status: 'ok', 'message-type': 'work-list', message: { items } }));
  } });
  const response = await call(request({ query: 'learning', providers: ['crossref'], limit: 5 })), result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.records.length, 5);
  assert.deepEqual(result.records.slice(0, 3).map(record => record.type), allowedTypes);
  assert.equal(result.records[0].doi, '10.1234/example-5'); assert.ok(result.records.every(record => allowedTypes.includes(record.type)));
  const filtered = handler({ fetchImpl: async () => dataResponse(JSON.stringify({ status: 'ok', 'message-type': 'work-list', message: { items: items.slice(0, 5) } })) });
  const empty = await filtered(request({ query: 'learning', providers: ['crossref'] })); assert.equal(empty.status, 200); assert.equal((await empty.json()).status, 'no-results');
});

test('explicit Crossref DOI retains non-article metadata and the authentic work type', async () => {
  const call = handler({ fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.has('filter'), false);
    return dataResponse(JSON.stringify({ status: 'ok', 'message-type': 'work', message: { ...WORK, type: 'book-chapter' } }));
  } });
  const response = await call(request({ query: '10.1038/nature14539', providers: ['crossref'] })), result = await response.json();
  assert.equal(response.status, 200); assert.equal(result.status, 'success'); assert.equal(result.records[0].type, 'book-chapter');
  assert.equal(Object.hasOwn(parseCrossrefWork({ ...WORK, type: undefined }), 'type'), false);
});
