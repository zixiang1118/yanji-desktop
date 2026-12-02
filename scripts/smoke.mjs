import assert from 'node:assert/strict';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:8787').origin;
async function request(path, options) {
  return fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...options });
}

const home = await request('/');
assert.equal(home.status, 200, 'Home must open without a sign-in redirect');
assert.match(home.headers.get('content-type') || '', /text\/html/);
assert.match(await home.text(), /研迹/);

const app = await request('/app.js');
assert.equal(app.status, 200);
assert.match(app.headers.get('content-type') || '', /javascript/);
assert.match(await app.text(), /model-form/);

const wasm = await request('/vendor/transformers-3.8.1/ort-wasm-simd-threaded.jsep.wasm', { method: 'HEAD' });
assert.equal(wasm.status, 200);
assert.match(wasm.headers.get('content-type') || '', /application\/wasm/);

const health = await request('/api/health');
assert.equal(health.status, 200, 'D1 binding and migration must be ready');
assert.equal((await health.json()).literatureDatabase, 'ready');

const method = await request('/api/literature/search');
assert.equal(method.status, 405);
assert.equal(method.headers.get('allow'), 'POST');

const invalid = await request('/api/literature/search', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify({ query: '' }),
});
assert.equal(invalid.status, 400);

const crossOrigin = await request('/api/literature/search', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' },
  body: JSON.stringify({ query: 'transformer', providers: ['crossref'] }),
});
assert.equal(crossOrigin.status, 403);

const missing = await request('/api/not-found');
assert.equal(missing.status, 404);
assert.match(missing.headers.get('content-type') || '', /application\/json/);
console.log('PASS 独立站入口、JS/WASM、D1、API 路由与跨域限制；未调用模型或外部文献接口。');
