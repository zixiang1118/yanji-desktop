import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiteratureSearchHandler, compileArxivQuery, parseArxivFeed } from '../server/literature-search.mjs';

// Metadata fixture transcribed from the real arXiv API response observed
// 2026-10-21. Tests deliberately do not call external services.
const FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom">
<opensearch:totalResults>36</opensearch:totalResults>
<entry><id>http://arxiv.org/abs/1706.03762v7</id><title>Attention Is All You Need</title>
<published>2017-06-12T17:57:34Z</published><updated>2023-08-02T00:41:18Z</updated>
<summary>The dominant sequence transduction models are based on complex recurrent or convolutional neural networks in an encoder-decoder configuration.</summary>
<author><name>Ashish Vaswani</name></author><author><name>Noam Shazeer</name></author><author><name>Niki Parmar</name></author><author><name>Jakob Uszkoreit</name></author><author><name>Llion Jones</name></author><author><name>Aidan N. Gomez</name></author><author><name>Lukasz Kaiser</name></author><author><name>Illia Polosukhin</name></author>
<category term="cs.CL"/><category term="cs.LG"/>
<link rel="alternate" href="https://attacker.invalid/injected"/>
</entry>
<entry><id>http://arxiv.org/abs/2104.04692v3</id><title>Not All Attention Is All You Need</title><published>2021-04-10T06:24:52Z</published><updated>2021-06-01T03:09:39Z</updated><summary>Beyond the success story of pre-trained language models.</summary><author><name>Hongqiu Wu</name></author><category term="cs.CL"/></entry>
</feed>`;
const EMPTY = '<feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>0</opensearch:totalResults></feed>';
const endpoint = 'https://yanji.example/api/literature/search';
const headers = { 'content-type': 'application/json', origin: 'https://yanji.example' };
const request = (body = { query: 'Attention Is All You Need' }, options = {}) => new Request(endpoint, { method: 'POST', headers, body: JSON.stringify(body), ...options });
const upstream = text => new Response(text, { headers: { 'content-type': 'application/atom+xml' } });
const handler = options => createLiteratureSearchHandler({ intervalMs: 0, upstreamTimeoutMs: 120, requestWaitMs: 800, fetchImpl: async () => upstream(FIXTURE), ...options });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('real metadata fixture retains authoritative ID, ordered authors, dates and safe links', async () => {
  let url, init;
  const call = handler({ fetchImpl: async (value, options) => { url = new URL(value); init = options; return upstream(FIXTURE); } });
  const response = await call(request({ query: 'Attention Is All You Need', limit: 1 })), result = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.equal(result.status, 'success'); assert.equal(result.provider, 'arXiv'); assert.ok(Number.isFinite(Date.parse(result.searchedAt)));
  assert.equal(result.records.length, 1);
  const paper = result.records[0];
  assert.equal(paper.id, '1706.03762v7'); assert.equal(paper.title, 'Attention Is All You Need'); assert.equal(paper.year, 2017);
  assert.equal(paper.authors.length, 8); assert.equal(paper.authors[0], 'Ashish Vaswani'); assert.equal(paper.authors[7], 'Illia Polosukhin');
  assert.equal(paper.url, 'https://arxiv.org/abs/1706.03762v7'); assert.equal(paper.pdfUrl, 'https://arxiv.org/pdf/1706.03762v7');
  assert.deepEqual(paper.categories, ['cs.CL', 'cs.LG']); assert.equal('doi' in paper, false);
  assert.equal(url.origin, 'https://export.arxiv.org'); assert.equal(url.pathname, '/api/query');
  assert.equal(url.searchParams.get('sortBy'), 'relevance'); assert.equal(url.searchParams.get('max_results'), '5');
  assert.equal(init.redirect, 'manual'); assert.ok(init.signal instanceof AbortSignal);
});

test('request validation rejects cross-origin, methods, content types, invalid JSON, overlong input and counts', async () => {
  let calls = 0; const call = handler({ fetchImpl: async () => { calls++; return upstream(FIXTURE); } });
  for (const [req, expected] of [
    [request({}, { headers: { ...headers, origin: 'https://evil.invalid' } }), 403],
    [request({}, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } }), 403],
    [new Request(endpoint, { method: 'GET' }), 405],
    [request({}, { headers: { ...headers, 'content-type': 'text/plain' } }), 415],
    [request({}, { body: '{' }), 400],
    [request({ query: '' }), 400], [request({ query: 'x'.repeat(241) }), 400],
    [request({ query: 'transformer', limit: 0 }), 400], [request({ query: 'transformer', limit: 6 }), 400],
    [request({ query: 'transformer', limit: 1.5 }), 400], [request({ query: ['transformer'] }), 400],
    [request({}, { body: 'x'.repeat(5000) }), 400],
  ]) {
    const response = await call(req), result = await response.json();
    assert.equal(response.status, expected); assert.equal(result.status, 'error'); assert.deepEqual(result.records, []); assert.equal(result.searchedAt, null);
  }
  assert.equal(calls, 0);
});

test('query compiler treats operators as literal words and supports precise IDs without arbitrary URLs', () => {
  const injected = compileArxivQuery('transformer OR cat:physics ANDNOT au:Vaswani');
  assert.ok(injected.search.includes('all:"OR"')); assert.ok(injected.search.includes('all:"cat"'));
  assert.ok(!injected.search.includes('cat:physics')); assert.ok(!injected.search.includes('au:Vaswani'));
  assert.deepEqual(compileArxivQuery('1706.03762v7'), { id: '1706.03762v7' });
  assert.deepEqual(compileArxivQuery('arXiv:hep-th/9901001'), { id: 'hep-th/9901001' });
  assert.deepEqual(compileArxivQuery('https://arxiv.org/abs/1706.03762'), { id: '1706.03762' });
  assert.ok(!compileArxivQuery('https://evil.invalid/abs/1706.03762').id);
  assert.equal(compileArxivQuery('"Attention Is All You Need"').search, 'ti:"Attention Is All You Need"');
});

test('empty results and malformed upstream data are distinct; DTDs/entities and unsafe IDs are rejected', async () => {
  const empty = await handler({ fetchImpl: async () => upstream(EMPTY) })(request());
  assert.equal((await empty.json()).status, 'no-results'); assert.equal(empty.status, 200);
  for (const xml of [
    '<!DOCTYPE feed [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + FIXTURE,
    '<!DOCTYPE feed [<!ENTITY x "abc"><!ENTITY y "&x;&x;">]>' + FIXTURE,
    '<feed><entry></feed>', '<html>Not an Atom response</html>',
    FIXTURE.replaceAll('http://arxiv.org/abs/', 'https://evil.invalid/abs/'),
    '<feed><totalResults>1</totalResults><entry><id>http://arxiv.org/api/errors</id></entry></feed>',
  ]) {
    const response = await handler({ fetchImpl: async () => upstream(xml) })(request());
    assert.equal(response.status, 502); const result = await response.json(); assert.equal(result.status, 'error'); assert.deepEqual(result.records, []);
  }
  const escaped = parseArxivFeed(FIXTURE.replace('Attention Is All You Need', '&lt;script&gt; &amp; &#945;'));
  assert.equal(escaped[0].title, '<script> & α'); // Data remains data; UI must escape it.
});

test('manual redirects reject all redirect responses without following Location or returning records', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    const call = handler({ fetchImpl: async (url, init) => {
      calls++;
      assert.equal(new URL(url).origin, 'https://export.arxiv.org');
      assert.equal(init.redirect, 'manual');
      return new Response(FIXTURE, { status, headers: { location: 'https://untrusted.invalid/redirect' } });
    } });
    const response = await call(request()), result = await response.json();
    assert.equal(calls, 1); assert.equal(response.status, 502);
    assert.equal(result.status, 'error'); assert.deepEqual(result.records, []);
    assert.equal(response.headers.get('location'), null);
  }
});

test('provider errors, response bounds and upstream timeout never become successful records', async () => {
  const rate = await handler({ fetchImpl: async () => new Response('busy', { status: 429, headers: { 'retry-after': '9' } }) })(request());
  assert.equal(rate.status, 429); assert.equal(rate.headers.get('retry-after'), '9'); assert.equal((await rate.json()).status, 'error');
  for (const mock of [
    async () => new Response('error', { status: 503 }),
    async () => { throw Error('secret technical detail'); },
    async () => new Response('x', { headers: { 'content-length': String(2 * 1024 * 1024 + 1) } }),
    async () => new Response('x'.repeat(2 * 1024 * 1024 + 1)),
  ]) {
    const response = await handler({ fetchImpl: mock })(request()); const result = await response.json();
    assert.equal(response.status, 502); assert.deepEqual(result.records, []); assert.ok(!result.error.includes('secret'));
  }
  let aborted = false;
  const timeout = await handler({ upstreamTimeoutMs: 15, fetchImpl: async (_, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => { aborted = true; reject(new DOMException('Aborted', 'AbortError')); }, { once: true }); }) })(request());
  assert.equal(timeout.status, 504); assert.ok(aborted); assert.equal((await timeout.json()).status, 'error');
});

test('duplicate requests share one upstream request; cached responses preserve original retrieval time and slice count', async () => {
  let calls = 0, clock = Date.now(); const gate = deferred();
  const call = handler({ now: () => clock, cacheTtlMs: 100, fetchImpl: async () => { calls++; await gate.promise; return upstream(FIXTURE); } });
  const a = call(request({ query: 'transformer', limit: 1 })), b = call(request({ query: 'transformer', limit: 2 }));
  await sleep(10); assert.equal(calls, 1); gate.resolve();
  const [one, two] = await Promise.all([a.then(r => r.json()), b.then(r => r.json())]);
  assert.equal(one.records.length, 1); assert.equal(two.records.length, 2); assert.equal(one.searchedAt, two.searchedAt);
  clock += 50; const cached = await (await call(request({ query: 'transformer' }))).json();
  assert.ok(cached.cached); assert.equal(cached.searchedAt, one.searchedAt); assert.equal(calls, 1);
  clock += 101; await call(request({ query: 'transformer' })); assert.equal(calls, 2);
});

test('cancelling one subscriber keeps shared retrieval alive; cancelling all subscribers aborts upstream and releases lease', async () => {
  const gate = deferred(), first = new AbortController(); let releases = 0, upstreamSignal;
  const call = handler({ acquireLease: async () => async () => { releases++; }, fetchImpl: async (_, { signal }) => { upstreamSignal = signal; await gate.promise; return upstream(FIXTURE); } });
  const a = call(request({ query: 'transformer' }, { signal: first.signal })), b = call(request({ query: 'transformer' }));
  await sleep(10); first.abort(); assert.equal((await a).status, 499); assert.equal(upstreamSignal.aborted, false);
  gate.resolve(); assert.equal((await b).status, 200); assert.equal(releases, 1);
  const all = new AbortController(); let released = false, cancelled = false;
  const cancelCall = handler({ acquireLease: async () => async () => { released = true; }, fetchImpl: async (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => { cancelled = true; reject(new DOMException('Aborted', 'AbortError')); }, { once: true })) });
  const pending = cancelCall(request({ query: 'transformer' }, { signal: all.signal }));
  await sleep(10); all.abort(); assert.equal((await pending).status, 499); await sleep(10); assert.ok(cancelled); assert.ok(released);
});

test('local queue serializes distinct queries with start spacing and bounds overload', async () => {
  const starts = []; let active = 0, highest = 0;
  const call = handler({ intervalMs: 35, fetchImpl: async () => { starts.push(Date.now()); highest = Math.max(highest, ++active); await sleep(8); active--; return upstream(FIXTURE); } });
  await Promise.all([call(request({ query: 'one' })), call(request({ query: 'two' })), call(request({ query: 'three' }))]);
  assert.equal(highest, 1); assert.equal(starts.length, 3); assert.ok(starts[1] - starts[0] >= 32); assert.ok(starts[2] - starts[1] >= 32);
  const gate = deferred(); const busy = handler({ maxPending: 1, fetchImpl: async () => { await gate.promise; return upstream(FIXTURE); } });
  const activeRequest = busy(request({ query: 'first' })); await sleep(8);
  const rejected = await busy(request({ query: 'second' })); assert.equal(rejected.status, 429); assert.equal((await rejected.json()).searchedAt, null);
  gate.resolve(); await activeRequest;
});

test('shared lease rejection prevents upstream access and preserves safe status/retry-after', async () => {
  for (const status of [429, 503]) {
    let calls = 0;
    const call = handler({ acquireLease: async () => { throw Object.assign(Error('database-specific detail'), { status, retryAfter: 4 }); }, fetchImpl: async () => { calls++; return upstream(FIXTURE); } });
    const response = await call(request()), result = await response.json();
    assert.equal(response.status, status); assert.equal(calls, 0); assert.equal(result.searchedAt, null); assert.deepEqual(result.records, []);
    assert.ok(!result.error.includes('database')); if (status === 429) assert.equal(response.headers.get('retry-after'), '4');
  }
});
