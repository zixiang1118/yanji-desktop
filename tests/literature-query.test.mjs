import assert from 'node:assert/strict';
import { resolveLiteratureQuery } from '../public/literature-query.js';
const model={baseUrl:'https://example.invalid/v1',model:'synthetic'};
let calls=0,request;
const translate=async options=>{calls++;request=options;return '{"query":"lithium battery life prediction"}'};
assert.equal(await resolveLiteratureQuery('请在外部检索一篇关于 Transformer 的论文',{translate}), 'Transformer');
assert.equal(calls,0);
assert.equal(await resolveLiteratureQuery('在外部找一篇关于锂电池寿命预测的论文',{model,apiKey:'synthetic-test-key',translate}), 'lithium battery life prediction');
assert.equal(calls,1);assert.equal(request.messages.length,2);assert.equal(request.messages[1].content,'在外部找一篇关于锂电池寿命预测的论文');
assert.equal(request.maxOutputTokens,1024);assert.equal(request.thinking,undefined);
assert.ok(!JSON.stringify(request.messages).includes('synthetic-test-key'));
await assert.rejects(resolveLiteratureQuery('查找锂电池寿命预测论文'),/英文主题词/);
await assert.rejects(resolveLiteratureQuery('查找锂电池寿命预测论文',{model,apiKey:'synthetic-test-key',translate:async()=>'{"query":"https://example.invalid/private"}'}),/未能确定/);
await assert.rejects(resolveLiteratureQuery('查找锂电池寿命预测论文',{model,apiKey:'synthetic-test-key',translate:async()=>'<script>not json</script>'}),/未能确定/);
await assert.rejects(resolveLiteratureQuery('查找锂电池寿命预测论文',{model,apiKey:'synthetic-test-key',translate:async()=>{throw new DOMException('cancelled','AbortError')}}),{name:'AbortError'});
let privateRequest;
assert.equal(await resolveLiteratureQuery('查找锂电池寿命预测论文，邮箱 research@example.com，api_key: sk-proj-synthetic-secret',{model,apiKey:'synthetic-test-key',translate:async options=>{privateRequest=options;return JSON.stringify({query:'lithium battery sk-proj-synthetic-secret research@example.com'})}}), 'lithium battery');
assert.ok(!JSON.stringify(privateRequest.messages).includes('research@example.com'));
assert.ok(!JSON.stringify(privateRequest.messages).includes('sk-proj-synthetic-secret'));
assert.ok(privateRequest.messages[1].content.includes('锂电池寿命预测'));
assert.equal(privateRequest.apiKey,'synthetic-test-key'); // Credential is only the model client's transport parameter.
await assert.rejects(resolveLiteratureQuery('查找锂电池寿命预测论文',{model,apiKey:'synthetic-test-key',translate:async()=>JSON.stringify({query:'sk-proj-synthetic-secret research@example.com'})}),/未能确定/);
assert.equal(await resolveLiteratureQuery('检索 "Attention Is All You Need"，邮箱 research@example.com',{translate:async()=>{throw Error('English title should not call model')}}),'"Attention Is All You Need"');
const memoryRequest = '请查找并整理与“智能体长期记忆（Agent Long-Term Memory）”方向相关的论文，输出一份便于筛选阅读的文献清单。重点覆盖智能体长期记忆的机制与实现，包括但不限于记忆的存储与组织、检索与更新、遗忘与压缩、跨会话/跨任务记忆、经验复用、个性化记忆、记忆与规划/决策结合、评测基准与方法；与智能体长期记忆无直接关系的一般上下文窗口或 RAG 内容请谨慎纳入，并说明其关联。每条文献请给出题名、作者、年份、发表 venue/来源、链接（如有），并用 2–4 句概括其研究问题、核心方法、与长期记忆的关系、主要结论或局限。请按主题分组，并标注代表性/高相关论文及阅读优先级。若时间范围、论文数量、是否包含预印本等条件未指定，请在结果开头说明筛选口径；无法确认的信息标注“待核实”，不要编造文献。';
const noPlanning = async () => { throw Error('Explicit subject/title should not need a model Key'); };
assert.equal(await resolveLiteratureQuery(memoryRequest, { translate: noPlanning }), 'Agent Long-Term Memory');
assert.equal(await resolveLiteratureQuery('查找“因果推断（Causal Inference）”的文献，排除 RAG，给出 venue、作者与链接。', { translate: noPlanning }), 'Causal Inference');
assert.equal(await resolveLiteratureQuery('查找 "A Study of Authors and Years"，给出 venue。', { translate: noPlanning }), '"A Study of Authors and Years"');
assert.equal(await resolveLiteratureQuery('group theory', { translate: noPlanning }), 'group theory');
assert.equal(await resolveLiteratureQuery('venue recommendation', { translate: noPlanning }), 'venue recommendation');
for (const question of [
  '查找智能体长期记忆 Agent Long-Term Memory 的论文，与长期记忆无直接关系的 RAG 请谨慎纳入，给出 venue 和链接。',
  'Find papers on agent memory, excluding "RAG"; provide authors, year and venue.',
  '查找“检索”与“存储”的关系；' + '研究需覆盖长期记忆的不同实现与评价方法。'.repeat(16) + '用 English 汇总。',
  '比较 "episodic memory" 和 "semantic memory" 的文献，给出 venue。',
]) {
  let planned;
  assert.equal(await resolveLiteratureQuery(question, { model, apiKey: 'synthetic-test-key', translate: async options => { planned = options; return '{"query":"agent long term memory"}'; } }), 'agent long term memory');
  assert.equal(planned.messages[1].content, question);
  assert.match(planned.messages[0].content, /区分研究主题、排除范围和输出要求/);
}
console.log('PASS query planning: direct English, isolated translation, missing key, malformed response and cancellation.');
