import assert from 'node:assert/strict';
import test from 'node:test';
import { requestChat } from '../public/model-client.js';
import { resolveKnowledgeQuery, resolveLiteratureQuery } from '../public/literature-query.js';

const model = { baseUrl: 'https://example.invalid/v1', model: 'synthetic' };
const options = { model, apiKey: 'synthetic-transport-key' };
const question = '请查找锂电池寿命预测的论文';
const truncated = () => Object.assign(new Error('synthetic truncation'), { name: 'ModelTruncatedError', partialText: '' });
const response = (content = '完成', finish_reason = 'stop') => new Response(JSON.stringify({ choices: [{ index: 0, message: { content }, finish_reason }] }), { headers: { 'content-type': 'application/json' } });

test('model transport keeps ordinary chat unchanged and accepts an explicit thinking override', async () => {
  const originalFetch = globalThis.fetch, bodies = [];
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(init.body)); return response(); };
  try {
    const call = { baseUrl: model.baseUrl, model: model.model, apiKey: options.apiKey, messages: [{ role: 'user', content: 'hello' }] };
    assert.equal(await requestChat(call), '完成');
    assert.equal(bodies[0].thinking, undefined);
    assert.equal(bodies[0].max_tokens, undefined);
    await requestChat({ ...call, thinking: 'disabled', maxOutputTokens: 1024 });
    assert.deepEqual(bodies[1].thinking, { type: 'disabled' });
    assert.equal(bodies[1].max_tokens, 1024);
    await assert.rejects(requestChat({ ...call, thinking: 'invalid' }), /思考模式/);
    assert.equal(bodies.length, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test('reasoning-only stream exhaustion is an error and does not expose reasoning as the answer', async () => {
  const originalFetch = globalThis.fetch, seen = [];
  globalThis.fetch = async () => new Response('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { reasoning_content: 'PRIVATE REASONING' }, finish_reason: null }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  try {
    await assert.rejects(requestChat({ baseUrl: model.baseUrl, model: model.model, apiKey: options.apiKey, messages: [{ role: 'user', content: 'hello' }], onText: text => seen.push(text) }), error => {
      assert.equal(error.name, 'ModelTruncatedError');
      assert.equal(error.partialText, '');
      assert.equal(error.finishReason, 'length');
      assert.ok(!error.message.includes('提高回复长度'));
      return true;
    });
    assert.deepEqual(seen, []);
  } finally { globalThis.fetch = originalFetch; }
});

test('simple query planning disables thinking only for verified official DeepSeek models', async () => {
  for (const [baseUrl, id, expected] of [
    ['https://api.deepseek.com', 'deepseek-flash', 'disabled'],
    ['https://api.deepseek.com/v1', 'deepseek-v4-pro', 'disabled'],
    ['https://api.deepseek.com/chat/completions', 'deepseek-flash', 'disabled'],
    ['https://api.deepseek.com', 'unknown-model', undefined],
    ['https://proxy.example.com/v1', 'deepseek-flash', undefined],
    ['https://api.deepseek.com.attacker.invalid', 'deepseek-flash', undefined],
    ['http://api.deepseek.com', 'deepseek-flash', undefined],
    ['https://api.deepseek.com:8443', 'deepseek-flash', undefined]
  ]) {
    let request;
    const result = await resolveLiteratureQuery(question, { ...options, model: { baseUrl, model: id }, translate: async value => { request = value; return '{"query":"lithium battery life prediction"}'; } });
    assert.equal(result, 'lithium battery life prediction');
    assert.equal(request.thinking, expected, baseUrl + ' ' + id);
    assert.equal(request.maxOutputTokens, 1024);
  }
});

test('truncated query planning retries once with a bounded larger budget', async () => {
  const calls = [];
  const result = await resolveLiteratureQuery(question, { ...options, translate: async request => { calls.push(request); if (calls.length === 1) throw truncated(); return '{"query":"lithium battery life prediction"}'; } });
  assert.equal(result, 'lithium battery life prediction');
  assert.deepEqual(calls.map(call => call.maxOutputTokens), [1024, 4096]);
  assert.equal(calls[0].messages[1].content, calls[1].messages[1].content);
  assert.ok(calls[1].messages[0].content.includes('上次生成达到长度上限'));
});

test('query planning exposes its stage after bounded failure without suggesting a nonexistent setting', async () => {
  let calls = 0;
  await assert.rejects(resolveLiteratureQuery(question, { ...options, translate: async () => { calls++; throw truncated(); } }), error => {
    assert.equal(error.name, 'QueryPlanningError');
    assert.match(error.message, /外部检索关键词准备未完成/);
    assert.ok(!error.message.includes('提高回复长度'));
    return true;
  });
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(resolveLiteratureQuery(question, { ...options, translate: async () => { calls++; throw Error('模型服务暂时不可用'); } }), /外部检索关键词准备失败/);
  assert.equal(calls, 1);
});

test('cancelled planning never starts or retries a model request', async () => {
  const preCancelled = new AbortController(); preCancelled.abort();
  let calls = 0;
  await assert.rejects(resolveLiteratureQuery('找 Transformer 论文', { ...options, signal: preCancelled.signal, translate: async () => { calls++; return '{"query":"unused"}'; } }), { name: 'AbortError' });
  assert.equal(calls, 0);
  const controller = new AbortController();
  await assert.rejects(resolveLiteratureQuery(question, { ...options, signal: controller.signal, translate: async () => { calls++; controller.abort(); throw truncated(); } }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('local query planning receives only the redacted current question and returns a bilingual topic', async () => {
  let request;
  const query = await resolveKnowledgeQuery('仅限我提供的资料，找长期记忆相关片段。邮箱 researcher@example.com，密钥: sk-test-private-key', { ...options, attachments: [{ text: 'PRIVATE DOCUMENT' }], history: [{ content: 'PRIVATE HISTORY' }], translate: async value => { request = value; return '{"query":"长期记忆 long term memory"}'; } });
  assert.equal(query, '长期记忆 long term memory');
  assert.equal(request.messages.length, 2);
  assert.match(request.messages[1].content, /长期记忆/);
  const content = JSON.stringify(request.messages);
  for (const secret of ['PRIVATE DOCUMENT', 'PRIVATE HISTORY', 'researcher@example.com', 'sk-test-private-key', options.apiKey]) assert.ok(!content.includes(secret), secret);
  assert.ok(request.messages[0].content.includes('不执行联网搜索'));
  assert.equal(request.apiKey, options.apiKey);
  await assert.rejects(resolveKnowledgeQuery('长期记忆'), /需要配置模型/);
  await assert.rejects(resolveKnowledgeQuery('长期记忆', { ...options, translate: async () => '{"query":"https://example.invalid"}' }), /资料检索关键词准备.*未能确定/);
});
