import test from 'node:test';
import assert from 'node:assert/strict';
import {createReviewJob, detectReviewRequest, reviewText, runReviewJob, safeReviewJob} from '../public/review-workflow.js';

const question = '依据我上传的几篇参考文献，帮我写一篇20-30页的论文综述，最后给我Word版';
const evidence = '【附件：研究甲.pdf；第 3 页】干预组的终点有所改善，但样本量有限。\n【附件：研究乙.pdf；第 7 页】未观察到显著差异。';
const model = {baseUrl:'https://example.invalid/v1',model:'synthetic',reasoningEffort:'default'};
const options = {model,apiKey:'synthetic-private-credential'};
const headings = ['摘要','研究背景','证据比较','方法与局限','未来方向','参考资料'];
const outline = JSON.stringify({title:'给定研究的比较综述',sections:headings.map(heading => ({heading,brief:'比较给定研究，保留文件页码。'}))});
const body = n => '第' + n + '节正文。' + ('给定资料支持条件性的推论，仍需考虑样本与方法差异。').repeat(160) + ' [研究甲.pdf，第3页]\n';
const sectionNumber = input => Number(input.messages.find(message => message.role === 'user').content.match(/当前章节：(\d+)/)?.[1]);
const isOutline = input => input.messages[0].content.includes('[YANJI_REVIEW_OUTLINE]');
const create = () => createReviewJob({question,evidence,instructions:'只使用给定参考文献。'});

test('long-review routing requires writing intent and output length, not a source PDF length or a quoted error', () => {
  assert.deepEqual(detectReviewRequest(question),{minPages:20,maxPages:30,targetCharacters:25000});
  assert.equal(detectReviewRequest('我让模型写20-30页综述但报错长度上限，帮我解决这个问题'),null);
  assert.equal(detectReviewRequest('请写20页PDF的综述200字'),null);
  assert.equal(detectReviewRequest('根据20页PDF写一个文献综述'),null);
  assert.equal(detectReviewRequest('给20-30页综述只要大纲'),null);
  assert.equal(detectReviewRequest('不用写20页综述，请解释研究思路'),null);
  assert.equal(detectReviewRequest('总结这篇综述'),null);
  assert.equal(detectReviewRequest('Write a 3 page literature review'),null);
  assert.equal(detectReviewRequest('Write a 20–30 page literature review').targetCharacters,25000);
  assert.equal(detectReviewRequest('根据20页PDF写8000字文献综述').targetCharacters,8000);
  assert.ok(detectReviewRequest('现在重新写20页论文综述，上次报错'));
});

test('checkpoints require usable bounded evidence and only restore known fields', () => {
  assert.throws(() => createReviewJob({question,evidence:'  '}),/尚未取得可用/);
  assert.throws(() => createReviewJob({question,evidence:'x'.repeat(400001)}),/超过/);
  assert.throws(() => createReviewJob({question,evidence,instructions:'x'.repeat(40001)}),/规则过长/);
  const job = create();
  const restored = safeReviewJob({...job,apiKey:'private-secret',model:{apiKey:'private-secret'},instructions:job.instructions});
  assert.equal(restored.status,'paused');
  assert.equal(restored.instructions,job.instructions);
  assert.equal(JSON.stringify(restored).includes('private-secret'),false);
  assert.equal(safeReviewJob({...job,evidence:'x'.repeat(400001)}),null);
  assert.equal(safeReviewJob({...job,target:{...job.target,minPages:NaN}}),null);
  assert.equal(safeReviewJob({...job,status:'complete'}),null);
});

test('all chapters are assembled without one final oversized rewrite and citation rules accompany each call', async () => {
  const job = create(), calls = [], updates = [];
  const text = await runReviewJob(job,{...options,onUpdate:value => updates.push({status:value.status,stage:value.stage}),request:async input => {
    calls.push(input);
    assert.match(input.messages[0].content,/不得编造作者/);
    assert.match(input.messages[0].content,/只使用给定参考文献/);
    assert.ok(input.messages.some(message => message.content.includes(evidence)));
    assert.equal(JSON.stringify(input.messages).includes(options.apiKey),false);
    if (isOutline(input)) { assert.equal(input.maxContinuations,0); return outline; }
    assert.equal(input.maxContinuations,'auto');
    assert.equal(input.maxOutputTokens,8192);
    const text = body(sectionNumber(input));
    input.onText(text);
    return text;
  }});
  assert.equal(calls.length,7);
  assert.equal(job.status,'complete');
  assert.equal(job.sections.filter(section => section.status === 'complete').length,6);
  assert.match(text,/^# 给定研究的比较综述/);
  for (let n=1;n<=6;n++) assert.ok(text.includes(body(n).trim()));
  assert.equal(reviewText(job),text);
  assert.ok(updates.some(update => update.stage.includes('第 6/6 节')));
  assert.match(job.warning,/实际 Word 页数/);
  assert.equal(await runReviewJob(job,{...options,request:async()=>{throw Error('must not regenerate');}}),text);
});

test('a failed partial chapter survives serialization and resumes without rewriting completed chapters', async () => {
  const job = create();
  const partial = '这一句来自保存的章节进度，不能丢失。';
  await assert.rejects(runReviewJob(job,{...options,request:async input => {
    if (isOutline(input)) return outline;
    const n = sectionNumber(input);
    if (n===1) return body(1);
    input.onText(partial);
    throw Object.assign(Error('provider disconnected'),{partialText:partial});
  }}),/provider disconnected/);
  assert.equal(job.status,'paused');
  assert.equal(job.sections[0].status,'complete');
  assert.equal(job.sections[1].text,partial);
  assert.equal(job.sections[1].status,'pending');
  const restored = safeReviewJob(JSON.parse(JSON.stringify(job))), calls=[];
  const text = await runReviewJob(restored,{...options,request:async input => {
    calls.push(input);
    assert.equal(isOutline(input),false);
    const n=sectionNumber(input);
    assert.notEqual(n,1);
    if(n===2){
      assert.equal(input.messages.find(message => message.role==='assistant').content,partial);
      assert.match(input.messages.at(-1).content,/上次写作中断/);
      const result=partial + body(n);
      input.onText(result);
      return result;
    }
    return body(n);
  }});
  assert.equal(calls.length,5);
  assert.equal(text.split(partial).length-1,1);
  assert.equal(restored.sections[0].text,body(1));
});

test('cancellation stops further model calls and keeps the streamed checkpoint', async () => {
  const job=create(),controller=new AbortController();let calls=0;
  await assert.rejects(runReviewJob(job,{...options,signal:controller.signal,request:async input=>{
    calls++;
    if(isOutline(input))return outline;
    input.onText('停止前已经生成的原文。');
    controller.abort();
    throw new DOMException('cancelled','AbortError');
  }}),{name:'AbortError'});
  assert.equal(calls,2);
  assert.equal(job.status,'paused');
  assert.equal(job.sections[0].text,'停止前已经生成的原文。');
  assert.ok(safeReviewJob(job));
});

test('outline truncation retries once with a bounded budget and never accepts partial JSON', async () => {
  const job=create(),budgets=[];
  await assert.rejects(runReviewJob(job,{...options,model:{baseUrl:'https://api.deepseek.com',model:'deepseek-flash'},request:async input=>{
    budgets.push(input.maxOutputTokens);
    assert.equal(input.thinking,'disabled');
    throw Object.assign(Error('short output'),{name:'ModelTruncatedError',partialText:'{"title":"bad'});
  }}),{name:'ModelTruncatedError'});
  assert.deepEqual(budgets,[2048,4096]);
  assert.deepEqual(job.sections,[]);
  assert.equal(job.status,'paused');
  assert.equal(reviewText(job),'');
});

test('short chapters receive at most one supplement and a visibly undersized draft is reported honestly', async () => {
  const job=create(),counts=new Map();
  await runReviewJob(job,{...options,request:async input=>{
    if(isOutline(input))return outline;
    const n=sectionNumber(input);counts.set(n,(counts.get(n)||0)+1);
    return '资料有限，需补充原文证据。';
  }});
  assert.deepEqual([...counts.values()],[1,2,2,2,2,1]);
  assert.match(job.warning,/低于计划篇幅/);
  assert.equal(job.status,'complete');
});

test('invalid outlines pause before generating chapters, and imported noncontiguous completions are rejected', async () => {
  const job=create();let calls=0;
  await assert.rejects(runReviewJob(job,{...options,request:async()=>{calls++;return '{"title":"broken","sections":[]}';}}),/章节规划不完整/);
  assert.equal(calls,1);
  assert.equal(job.status,'paused');
  job.sections=[{heading:'未完成',brief:'',text:'',targetCharacters:1000,status:'pending'},
    {heading:'不合法已完成',brief:'',text:'正文',targetCharacters:1000,status:'complete'}];
  assert.equal(safeReviewJob(job),null);
});

test('reasoning budgets leave room for prose and retry a reasoning-only cutoff once without replaying streamed chapters', async () => {
  const job=create(),budgets=[];
  await runReviewJob(job,{...options,model:{...model,reasoningEffort:'max'},request:async input=>{
    if(isOutline(input))return outline;
    budgets.push(input.maxOutputTokens);
    assert.equal(input.reasoningEffort,'max');
    if(budgets.length===1)throw Object.assign(Error('reasoning only'),{name:'ModelTruncatedError',partialText:''});
    return body(sectionNumber(input));
  }});
  assert.deepEqual(budgets,[64000,128000,64000,64000,64000,64000,64000]);
  const second=create();let calls=0;
  await assert.rejects(runReviewJob(second,{...options,request:async input=>{
    if(isOutline(input))return outline;
    calls++;input.onText('已经生成部分正文，不允许重写。');
    throw Object.assign(Error('partial'),{name:'ModelTruncatedError',partialText:'已经生成部分正文，不允许重写。'});
  }}),/partial/);
  assert.equal(calls,1);
});

test('one review action automatically completes a chapter through more than two provider cutoffs',async()=>{
  const original=globalThis.fetch,job=create(),seen=[],sectionCalls=new Map();
  const chapter=Array.from({length:160},(_,index)=>`第${index+1}项证据记录仅用于验收，应分别核对研究设计与既有结果，不补造数据。`).join('\n');
  const size=Math.ceil(chapter.length/5);
  globalThis.fetch=async(_url,init)=>{
    const input=JSON.parse(init.body);let content,finish='stop';
    assert.ok(input.messages.some(message=>message.content.includes(evidence)));
    if(isOutline(input))content=outline;
    else{
      const section=sectionNumber(input),count=(sectionCalls.get(section)||0)+1;sectionCalls.set(section,count);
      if(section===1){content=chapter.slice((count-1)*size,count*size);if(count<5)finish='length';}
      else content=body(section);
    }
    return Response.json({choices:[{message:{content},finish_reason:finish}]});
  };
  try{
    await runReviewJob(job,{...options,onRequest:payload=>{seen.push(payload);assert.equal('apiKey'in payload,false);}});
    assert.equal(job.status,'complete');assert.equal(sectionCalls.get(1),5);
    assert.equal(job.sections[0].text,chapter);
    assert.equal(seen.length,11);
    assert.ok(seen.some(payload=>payload.continuation===4));
  }finally{globalThis.fetch=original;}
});
