import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeResearchSource, researchSourcePolicy, researchSourceInstruction, resolveResearchSourcePolicy} from '../public/research-sources.js';

const model = {baseUrl:'https://api.deepseek.com', model:'deepseek-flash'};
const apiKey = 'sk-fixture-private-key';
const combined = (local, external) => ({mode:'combined', local, external});
const unexpected = () => { throw new Error('Unexpected classifier request'); };

test('legacy library and disabled preferences remain strict source boundaries', async () => {
  for (const mode of [null, undefined, 'all', 'my-existing-category', 'invalid', 'local', 'off']) {
    const local = mode !== 'off';
    const expected = {mode:local ? 'local' : 'off', local, external:false};
    assert.equal(normalizeResearchSource(mode), expected.mode);
    assert.deepEqual(await resolveResearchSourcePolicy(mode, '联网搜索 Transformer 论文', {model,apiKey,classify:unexpected}), expected);
  }
});

test('explicit requests, tools, and common conversational turns skip the classifier', async () => {
  for (const [question, local, external, options] of [
    ['你是什么模型？',false,false], ['谢谢！',false,false], ['无需检索，解释免疫反应',false,false],
    ['只在我的资料里搜索长期记忆论文',true,false], ['课题组知识库有几篇文献？',true,false],
    ['Only use my uploaded documents to find memory papers',true,false],
    ['请只用这个附件解释这张图',false,false,{hasAttachments:true}],
    ['只看这个附件，麻烦你分析',false,false,{hasAttachments:true}],
    ['检索范围仅限我提供的资料，不要补充资料外内容。',true,false,{hasAttachments:true}],
    ['在 PubMed 找几篇 Transformer 论文',false,true],
    ['PMID:26017442',false,true], ['https://doi.org/10.1234/example',false,true],
    ['查询我们库里的论文',true,false], ['我的知识库里面都是有关什么论文的',true,false],
    ['在课题组知识库和外部文献中查找 Transformer 论文',true,true],
    ['先检索课题组知识库，再到 PubMed 查找最新论文，对比线粒体自噬的实验结论。',true,true],
    ['对照课题组知识库与 PubMed 的最新论文，比较结论',true,true],
    ['绘制科研示意图',false,false,{isFigure:true}],
  ]) {
    let calls=0;
    const result=await resolveResearchSourcePolicy('combined',question,{model,apiKey,...options,classify:async()=>{calls++;return '{"source":"none"}';}});
    assert.equal(calls,0,question);
    assert.deepEqual(result,combined(local,external),question);
  }
});

test('a brief analysis follow-up inherits only the previous local question, without external routing',async()=>{
  const previousLocalQuestion='我的知识库里面都是有关什么论文的';
  for(const mode of ['combined','local']){
    const policy=await resolveResearchSourcePolicy(mode,'详细分析一下',{model,apiKey,previousSource:'local',previousLocalQuestion,classify:unexpected});
    assert.deepEqual(policy,{mode,local:true,external:false,localQuery:previousLocalQuestion});
  }
  assert.deepEqual(await resolveResearchSourcePolicy('off','详细分析一下',{model,apiKey,previousSource:'local',previousLocalQuestion,classify:unexpected}),{mode:'off',local:false,external:false});
  const publicPolicy=await resolveResearchSourcePolicy('combined','在 PubMed 找几篇 Transformer 论文',{model,apiKey,previousSource:'local',previousLocalQuestion,classify:unexpected});
  assert.equal(publicPolicy.external,true);
  assert.deepEqual(await resolveResearchSourcePolicy('combined','不要检索，详细分析一下',{model,apiKey,previousSource:'local',previousLocalQuestion,classify:unexpected}),combined(false,false));
  let routed;
  await resolveResearchSourcePolicy('combined','该方向有哪些新证据？',{model,apiKey,previousSource:'local',previousLocalQuestion,classify:async request=>{routed=request.messages[1].content;return '{"source":"none"}';}});
  assert.ok(!routed.includes(previousLocalQuestion));
  const abort=new AbortController();abort.abort();
  await assert.rejects(resolveResearchSourcePolicy('combined','详细分析一下',{model,apiKey,previousSource:'local',previousLocalQuestion,signal:abort.signal,classify:unexpected}),{name:'AbortError'});
});

test('a simple no-key public lookup still uses the external service',async()=>{
  assert.deepEqual(await resolveResearchSourcePolicy('combined','查找 Transformer 论文'),combined(false,true));
});

test('contextual collection requests retain their full intent even if the classifier proposes selective keywords',async()=>{
  const policy=await resolveResearchSourcePolicy('combined','这两篇文献都有文献卡吗',{model,apiKey,previousSource:'local',classify:async()=>JSON.stringify({source:'local',localQuery:'ReAct'})});
  assert.equal(policy.local,true);assert.equal(policy.external,false);assert.equal(policy.localQuery,undefined);
});

test('ambiguous questions use the selected model to independently choose neither, either or both sources', async () => {
  for (const [question, source, local, external] of [
    ['知识库的原理是什么？','none',false,false],
    ['下面是一篇论文，请查找这段话的语法错误','none',false,false],
    ['如何在 PubMed 检索乳腺癌论文？','none',false,false],
    ['帮我查找这篇论文中的语法错误','none',false,false],
    ['你觉得这段代码能不能作为查找相似文献的方法？','none',false,false],
    ['How does photosynthesis work?','none',false,false],
    ['上次实验记录的控制组用的什么条件？','local',true,false],
    ['患者中有哪些新证据支持这个治疗？','external',false,true],
    ['这次实验结果与该领域近期证据相符吗？','both',true,true],
  ]) {
    let request;
    const result=await resolveResearchSourcePolicy('combined',question,{model,apiKey,classify:async options=>{
      request=options;
      return JSON.stringify({source,query:'mitophagy clinical trials',localQuery:'控制组 条件'});
    }});
    assert.equal(result.automatic,true,question);
    assert.equal(result.local,local);assert.equal(result.external,external);
    assert.equal(result.externalQuery,external?'mitophagy clinical trials':undefined);
    assert.equal(result.localQuery,local?'控制组 条件':undefined);
    assert.equal(request.model,model.model);assert.equal(request.thinking,'disabled');
    assert.equal(JSON.parse(request.messages[1].content).question,question);
  }
});

test('automatic source routing does not send DeepSeek-specific thinking parameters to other providers',async()=>{
  let request;
  await resolveResearchSourcePolicy('combined','这项技术可能有什么新进展？',{
    model:{baseUrl:'http://127.0.0.1:18423/v1',model:'devin/swe-2-flash',reasoningLevels:['medium','high','max']},apiKey,
    classify:async options=>{request=options;return '{"source":"none"}';}
  });
  assert.ok(request);
  assert.equal(request.thinking,undefined);
});

test('explicit prohibitions and unusable keywords override the routing model',async () => {
  for (const [question, options, expectedLocal, expectedExternal] of [
    ['不要联网，解释 Transformer',{},true,false],
    ['不要查课题组知识库，当前有哪些新进展？',{},false,true],
    ['不要使用 arXiv、PubMed、Crossref 检索论文',{},true,false],
    ['需要支持这个结论的证据吗？',{query:''},true,false],
    ['需要支持这个结论的证据吗？',{query:'research@example.com'},true,false],
    ['需要支持这个结论的证据吗？',{query:'https://private.invalid/report'},true,false],
  ]) {
    const result=await resolveResearchSourcePolicy('combined',question,{model,apiKey,classify:async()=>JSON.stringify({source:'both',query:'mitophagy',...options})});
    assert.equal(result.local,expectedLocal,question);assert.equal(result.external,expectedExternal,question);
  }
});

test('only bounded user-authored topic or previous public search terms can reach the classifier',async () => {
  const question='那之后的研究呢？';
  let input;
  const classify=async request=>{input=JSON.parse(request.messages[1].content);return '{"source":"external","query":"mitophagy"}';};
  await resolveResearchSourcePolicy('combined',question,{model,apiKey,classify,previousQuestion:'mitophagy: '+apiKey,previousLiteratureQuery:'mitophagy',previousSource:'external'});
  assert.equal(input.previousQuestion,'mitophagy:');assert.equal(input.previousLiteratureQuery,'mitophagy');
  await resolveResearchSourcePolicy('combined',question,{model,apiKey,classify,previousSource:'local',previousQuestion:'unpublished-results'});
  assert.equal(input.previousQuestion,undefined);assert.equal(input.previousSource,'local');
  await resolveResearchSourcePolicy('combined',question,{model,apiKey,classify,previousQuestion:'line one\nline two'});
  assert.equal(input.previousQuestion,undefined);
});

test('unavailable, malformed or timed-out optional classifier cannot block normal chat; caller abort propagates',async () => {
  const question='长期记忆是怎样形成的？';
  assert.deepEqual(researchSourcePolicy('combined',question),combined(false,false));
  for(const classify of [async()=>{throw Error('offline');},async()=>'{',async()=>'null',async()=>'{"source":"invalid"}',async()=>{throw new DOMException('Timeout','TimeoutError');}]) {
    assert.deepEqual(await resolveResearchSourcePolicy('combined',question,{model,apiKey,classify}),combined(false,false));
  }
  const controller=new AbortController();
  await assert.rejects(resolveResearchSourcePolicy('combined',question,{model,apiKey,signal:controller.signal,classify:async()=>{controller.abort();return '{"source":"none"}';}}),{name:'AbortError'});
  assert.match(researchSourceInstruction(combined(false,false)),/没有调用/);
  assert.match(researchSourceInstruction(combined(false,false)),/不得据历史助手的判断或本轮没有检索推断当前知识库/);
  assert.match(researchSourceInstruction(combined(false,true)),/未读取课题组知识库/);
});
