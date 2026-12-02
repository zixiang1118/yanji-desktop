import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateTextTokens,estimateMessagesTokens,resolveModelContextWindow,buildContextUsage,contextMeterMarkup} from '../public/context-meter.js';

test('mixed text estimates are bounded approximations rather than raw character counts',()=>{
  assert.equal(estimateTextTokens(''),0);
  assert.equal(estimateTextTokens(null),0);
  assert.ok(estimateTextTokens('中'.repeat(100))>estimateTextTokens('a'.repeat(100)));
  assert.ok(estimateTextTokens('English prose, code = 123; 中文和 αβ🙂')>0);
  const long='段落中的研究方法和证据。'.repeat(200);
  assert.equal(estimateTextTokens(long),estimateTextTokens(long));
  assert.ok(estimateMessagesTokens([{role:'user',content:'hello'}])>estimateTextTokens('hello'));
});

test('official context limits require an exact reviewed endpoint and model, never a proxy or an output cap',()=>{
  for(const model of ['deepseek-flash','deepseek-v4-pro','deepseek-v4-flash']){
    const limit=resolveModelContextWindow({model,baseUrl:'https://api.deepseek.com/v1'});
    assert.equal(limit.contextTokens,1048576);
    assert.equal(limit.source,'official');
    assert.match(limit.sourceUrl,/api-docs\.deepseek\.com/);
    assert.equal(limit.reviewedAt,'2026-11-15');
  }
  for(const model of [
    {model:'deepseek-flash',baseUrl:'https://proxy.example/v1'},
    {model:'deepseek-flash',baseUrl:'https://api.deepseek.com.evil.example/v1'},
    {model:'deepseek-flash',baseUrl:'https://api.deepseek.com/custom/v1'},
    {model:'deepseek-flash',baseUrl:'https://api.deepseek.com/v1?key=hidden'},
    {model:'devin/swe-2-flash',baseUrl:'http://127.0.0.1:8790/v1',maxOutputTokens:128000},
    {model:'other',baseUrl:'https://api.deepseek.com'},
  ]){
    const limit=resolveModelContextWindow(model);
    assert.equal(limit.contextTokens,null);
    assert.equal(limit.source,'unknown');
  }
});

test('a validated custom context window overrides official metadata without accepting string or fractional limits',()=>{
  assert.deepEqual(resolveModelContextWindow({model:'deepseek-flash',baseUrl:'https://api.deepseek.com',contextWindow:4096}),
    {contextTokens:4096,source:'custom',label:'模型设置中的自定义上限'});
  for(const contextWindow of ['4096',1023,2048.5,NaN,Infinity,-1]){
    assert.equal(resolveModelContextWindow({contextWindow}).contextTokens,null);
  }
});

test('draft previews include available attachment text while explaining that preparation changes the request',()=>{
  const common={model:{contextWindow:8192},messages:[{role:'user',text:'已有问题'}],draft:'新问题',maxOutputTokens:512};
  const plain=buildContextUsage(common);
  const attached=buildContextUsage({...common,attachments:[{text:'附件正文'.repeat(200)}]});
  assert.equal(attached.source,'draft');assert.equal(attached.estimated,true);
  assert.ok(attached.inputTokens>plain.inputTokens);
  assert.equal(attached.attachmentCount,1);
  assert.ok(attached.notes.some(note=>note.includes('分段或摘要')));
  assert.equal(attached.totalTokens,attached.inputTokens+512);
});

test('actual request snapshots do not double count a draft or full original attachments',()=>{
  const messages=[{role:'system',content:'系统规则'},{role:'user',content:'已准备的附件摘要和本轮问题'}];
  const usage=buildContextUsage({model:{contextWindow:8192},source:'request',messages,draft:'不可重复计入'.repeat(300),
    attachments:[{text:'不可重复计入的原件'.repeat(2000)}],maxOutputTokens:1024,omittedMessages:6,attachmentSummary:true});
  assert.equal(usage.inputTokens,estimateMessagesTokens(messages));
  assert.equal(usage.source,'request');assert.equal(usage.outputReserve,1024);
  assert.ok(usage.notes.some(note=>note.includes('准备提交')));
  assert.ok(usage.notes.some(note=>note.includes('省略 6 条')));
  assert.ok(usage.notes.some(note=>note.includes('摘要或分段')));
});

test('output reserve changes warning and exceeded states but an absent output budget stays explicitly unknown',()=>{
  const messages=[{role:'user',content:'短问题'}],model={contextWindow:1024};
  const safe=buildContextUsage({model,messages,maxOutputTokens:128});
  const warning=buildContextUsage({model,messages,maxOutputTokens:850});
  const exceeded=buildContextUsage({model,messages,maxOutputTokens:1024});
  assert.equal(safe.status,'safe');assert.equal(warning.status,'warning');assert.equal(exceeded.status,'exceeded');
  assert.ok(exceeded.ratio>1);assert.ok(exceeded.remainingTokens<0);
  assert.match(contextMeterMarkup(exceeded),/未计入已使用/);
  const unspecified=buildContextUsage({model,messages});
  assert.equal(unspecified.outputReserveKnown,false);assert.equal(unspecified.outputReserve,0);
  assert.match(contextMeterMarkup(unspecified),/输出预留由服务端决定/);
});

test('multimodal image data is never counted as a million characters of prompt text',()=>{
  const text={type:'text',text:'请看这张图'},image={type:'image_url',image_url:{url:'data:image/png;base64,'+'A'.repeat(1_000_000)}};
  const messages=[{role:'user',content:[text,image]}];
  assert.equal(estimateMessagesTokens(messages),estimateMessagesTokens([{role:'user',content:[text]}]));
  const usage=buildContextUsage({model:{contextWindow:4096},messages,source:'request',maxOutputTokens:128});
  assert.equal(usage.imageCount,1);assert.equal(usage.status,'warning');
  assert.ok(usage.notes.some(note=>note.includes('未计图像')));
  assert.doesNotMatch(contextMeterMarkup(usage),/base64|AAAA/);
});

test('unknown proxy limits have no fabricated percentage and tooltip text remains safe and accessible',()=>{
  const usage=buildContextUsage({model:{model:'devin/swe-2-flash',baseUrl:'http://127.0.0.1:8790/v1'},messages:[{role:'user',content:'private text'}]});
  assert.equal(usage.status,'unknown');assert.equal(usage.ratio,null);assert.equal(usage.contextTokens,null);
  usage.notes.push('<script>alert("x")</script>');
  const markup=contextMeterMarkup(usage,{id:'chat-context-meter'});
  assert.match(markup,/data-context-status="unknown"/);
  assert.match(markup,/data-context-source="draft"/);
  assert.match(markup,/aria-expanded="false"/);assert.match(markup,/role="tooltip"/);assert.match(markup,/popover="manual" hidden/);
  assert.match(markup,/上限未知/);
  assert.doesNotMatch(markup,/<script>|private text|约 \d+%/);
});

test('compact usage matches the reference and does not count reserved output as used input',()=>{
  const usage={...buildContextUsage({model:{contextWindow:262144}}),inputTokens:112400,outputReserve:65536,outputReserveKnown:true};
  const markup=contextMeterMarkup(usage);
  assert.match(markup,/42\.9% · 112\.4K \/ 262\.1K 上下文已使用/);
  assert.match(markup,/stroke-dasharray:42\.88 100/);
  assert.doesNotMatch(markup,/<text\b|<dl\b|context-meter-heading/);
  assert.match(markup,/估算/);
  const over=contextMeterMarkup({...usage,inputTokens:300000});
  assert.match(over,/114\.4%/);assert.match(over,/data-context-status="exceeded"/);
  assert.match(over,/stroke-dasharray:100\.00 100/);
});
