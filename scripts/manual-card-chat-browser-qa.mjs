import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

// Isolated local Worker only. The browser intercepts every external request.
const origin=new URL(process.argv[2]||'http://127.0.0.1:8803').origin;
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext(),provider='https://manual-card-model.invalid',key='test-'+randomUUID();
const requests=[],errors=[];
context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin===origin||!['http:','https:'].includes(url.protocol))return route.continue();
  if(url.origin!==provider)return route.abort();
  requests.push(request.postDataJSON());
  return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{content:'这是一条模拟回答。'}}]}});
});
const until=async(predicate,label)=>{const end=Date.now()+30000;while(Date.now()<end){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,200));}throw Error('Timed out: '+label);};
try {
  const headers={Origin:origin};
  const post=async(path,data)=>{const response=await context.request.post(origin+path,{headers,data});assert.ok(response.ok(),path+' '+response.status());return response.json();};
  await post('/api/account/register',{username:'cardchat_'+Date.now().toString(36),displayName:'测试',academicRole:'mentor',password:randomUUID()});
  const team=await post('/api/account/teams',{name:'隔离手工卡测试'}),root='/api/teams/'+team.id;
  const base=await post(root+'/bases',{name:'研究资料'});
  const doc=await post(root+'/documents',{type:'record',title:'手工题录',baseId:base.id});
  const updated=await context.request.patch(origin+root+'/documents/'+doc.id,{headers,data:{revision:doc.revision,manualCard:{summary:'碳材料循环寿命观察',researchQuestion:'循环稳定性',methods:'恒流循环',findings:'人工记录电池稳定',limitations:'未经原文核对',keywords:'电池 循环',sourceHash:doc.hash,updatedAt:new Date().toISOString()}}});
  assert.ok(updated.ok());
  const page=await context.newPage();await page.goto(origin);
  await page.evaluate(async({provider,key})=>{const model=await import('/model-store.js');await model.initializeModelCredentials();await model.saveConfiguredModel({name:'验收模型',model:'qa-model',baseUrl:provider+'/v1'},key);},{provider,key});
  await page.locator('#question').fill('请根据知识库说明碳材料循环寿命');
  await page.locator('#question-form').evaluate(form=>form.requestSubmit());
  await until(()=>requests.some(payload=>JSON.stringify(payload.messages).includes('<knowledge_manual_cards')),'manual card sent in chat');
  const sent=JSON.stringify(requests.find(payload=>JSON.stringify(payload.messages).includes('<knowledge_manual_cards')).messages);
  assert.match(sent,/碳材料循环寿命观察/);assert.match(sent,/用户手动整理/);
  assert.doesNotMatch(sent,/<knowledge_evidence/);assert.doesNotMatch(sent,/<knowledge_cards/);
  assert.ok(!sent.includes('[知识库1]')||sent.includes('不得为手工卡编造'));
  assert.deepEqual(errors,[]);
  console.log('PASS isolated chat receives hand-written record-only card as unverified user notes without invented source excerpts');
} finally {await browser.close();}
