import test from 'node:test';
import assert from 'node:assert/strict';
import { createSemanticClient, SEMANTIC_MODEL_KEY } from '../public/semantic-client.js';
import { tokenWindows, normalizedWeightedMean, embedWithRuntime } from '../public/semantic-worker.js';

const unit = () => [1, ...new Array(383).fill(0)];
function setup(options = {}) {
  const workers = [];
  class Worker {
    constructor(url, options) { this.url = url; this.options = options; this.sent = []; this.terminated = false; workers.push(this); }
    postMessage(data) { this.sent.push(data); }
    terminate() { this.terminated = true; }
    reply(data) { this.onmessage?.({ data: { id: this.sent.at(-1).id, ...data } }); }
  }
  return { workers, client: createSemanticClient({ WorkerClass: Worker, timeoutMs: 1000, maxDurationMs: 2000, ...options }) };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('import and empty inputs do not create or download a worker', async () => {
  const { client, workers } = setup();
  assert.deepEqual(await client.embedTexts([]), []); assert.equal(workers.length, 0);
  assert.match(SEMANTIC_MODEL_KEY, /2c4055b12046f11709e9df2c122e59ffbdc2f900.*q8.*token-window-128-v1/);
});

test('requests run in order and reuse the loaded worker', async () => {
  const { client, workers } = setup();
  const first = client.embedTexts(['first']), second = client.embedTexts(['second']);
  assert.equal(workers.length, 1); assert.deepEqual(workers[0].sent[0].texts, ['first']);
  workers[0].reply({ type: 'result', vectors: [unit()] }); await first; await tick();
  assert.equal(workers[0].sent.length, 2); assert.deepEqual(workers[0].sent[1].texts, ['second']);
  workers[0].reply({ type: 'result', vectors: [unit()] }); assert.deepEqual(await second, [unit()]); client.dispose();
});

test('cancelling a queued request does not terminate someone else’s inference', async () => {
  const { client, workers } = setup(); const controller = new AbortController();
  const first = client.embedTexts(['first']); const queued = client.embedTexts(['queued'], { signal: controller.signal });
  controller.abort(); await assert.rejects(queued, { name: 'AbortError' });
  assert.equal(workers[0].terminated, false); workers[0].reply({ type: 'result', vectors: [unit()] }); await first;
  await tick(); assert.equal(workers[0].sent.length, 1); client.dispose();
});

test('active cancellation terminates the actual worker and restarts queued work safely', async () => {
  const { client, workers } = setup(); const controller = new AbortController();
  const active = client.embedTexts(['cancel'], { signal: controller.signal }); const queued = client.embedTexts(['keep']);
  controller.abort(); await assert.rejects(active, { name: 'AbortError' }); await tick();
  assert.equal(workers[0].terminated, true); assert.equal(workers.length, 2);
  workers[0].reply({ type: 'error', message: 'stale failure' });
  workers[1].reply({ type: 'result', vectors: [unit()] }); await queued; client.dispose();
});

test('timeouts terminate downloads and a later request can retry', async () => {
  const { client, workers } = setup({ timeoutMs: 15 });
  await assert.rejects(client.embedTexts(['timeout']), /超时/); assert.equal(workers[0].terminated, true);
  const retry = client.embedTexts(['retry']); workers[1].reply({ type: 'result', vectors: [unit()] }); await retry; client.dispose();
});

test('progress keeps the request alive, callback exceptions do not break it, and errors are sanitized', async () => {
  const { client, workers } = setup();
  const request = client.embedTexts(['secret full text'], { onProgress: () => { throw new Error('UI failure'); } });
  workers[0].reply({ type: 'progress', progress: { phase: 'download' } });
  workers[0].reply({ type: 'error', message: 'secret full text /private/path' });
  await assert.rejects(request, error => error.name === 'SemanticModelError' && !/secret|private/.test(error.message));
  assert.equal(workers[0].terminated, true); client.dispose();
});

test('dispose rejects active and queued requests instead of leaving promises hanging', async () => {
  const { client, workers } = setup(); const first = client.embedTexts(['one']), second = client.embedTexts(['two']);
  client.dispose(); await assert.rejects(first, { name: 'AbortError' }); await assert.rejects(second, { name: 'AbortError' });
  assert.equal(workers[0].terminated, true);
});

test('invalid model vectors cannot enter the persistent cache', async () => {
  for (const invalid of [[[NaN]], [[1, 0]], [new Array(384).fill(0)]]) {
    const { client, workers } = setup(); const request = client.embedTexts(['text']);
    workers[0].reply({ type: 'result', vectors: invalid }); await assert.rejects(request, /无效向量/); client.dispose();
  }
});

test('long-token windows cover every token exactly once and stay within model limits', () => {
  const ids = Array.from({ length: 1001 }, (_, index) => index + 10);
  const windows = tokenWindows(ids, [0, 2]);
  assert.equal(windows.length, 8); assert.ok(windows.every(window => window.ids.length <= 128));
  assert.deepEqual(windows.flatMap(window => window.ids.slice(1, -1)), ids);
  assert.equal(windows.reduce((sum, window) => sum + window.weight, 0), 1001);
  assert.deepEqual(tokenWindows([], [0, 2]), [{ ids: [0, 2], weight: 1 }]);
});

test('weighted window aggregation includes the final tail and yields normalized vectors', () => {
  const vector = normalizedWeightedMean([[1, 0], [0, 1]], [126, 63]);
  assert.ok(Math.abs(vector[1] / vector[0] - 0.5) < 1e-8); assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-8);
});

test('inference feeds the long document tail to the model, never only the prefix', async () => {
  const observed = [];
  class Tensor { constructor(type, data, dims) { this.data = data; this.dims = dims; } dispose() {} }
  const runtime = {
    Tensor,
    tokenizer: { encode: (text, options) => options.add_special_tokens ? [0, 2] : Array.from({ length: 300 }, (_, i) => i + 10) },
    model: async inputs => { observed.push(Array.from(inputs.input_ids.data, Number)); return { last_hidden_state: { data: unit() } }; },
    mean_pooling: value => value,
  };
  assert.deepEqual(await embedWithRuntime(['long document'], runtime), [unit()]);
  assert.equal(observed.length, 3); assert.ok(observed.at(-1).includes(309));
  assert.equal(observed.flatMap(window => window.slice(1, -1)).length, 300);
});
