import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

// Isolated localhost only: both the classifier and chat endpoint are mocked.
const origin=new URL(process.argv[2]||'http://127.0.0.1:8808').origin;
assert.ok(['localhost','127.0.0.1'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext();
await context.addInitScript(()=>{try{localStorage.setItem('yanji-knowledge-scope','combined');}catch{}});
const errors=[],modelCalls=[],searchCalls=[];let mode='none',releaseRouter,routerSeen;
context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
await context.route('**/*',async route=>{
 const req=route.request(),url=new URL(req.url());
 if(url.origin==='https://mock-model.invalid') {
  const data=req.postDataJSON(),router=data.messages[0].content.includes('判断回答本轮问题是否需要实际检索资料');
  modelCalls.push({router,mode});
  if(router){routerSeen?.();await new Promise(resolve=>{releaseRouter=resolve;});}
  const content=router?JSON.stringify({source:mode,query:mode==='external'?'long term memory':'',localQuery:''}):'这是一条模拟回答。';
  return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{content}}]}});
 }
 if(url.origin===origin&&url.pathname==='/api/literature/search'){
  searchCalls.push(req.postDataJSON());
  const searchedAt=new Date().toISOString();
  return route.fulfill({json:{status:'success',provider:'arXiv',query:'long term memory',searchedAt,records:[{provider:'arXiv',id:'1706.03762',title:'Simulated research paper',authors:['QA'],year:2017,abstract:'A synthetic research record.'}],sources:[{provider:'arXiv',status:'success',query:'long term memory',count:1,searchedAt}]}});
 }
 if(url.origin===origin||!['http:','https:'].includes(url.protocol))return route.continue();
 return route.abort();
});
try{
 const page=await context.newPage();await page.goto(origin);
 await page.evaluate(async()=>{const s=await import('/model-store.js');await s.initializeModelCredentials();s.saveModel({id:'qa',name:'模拟模型',model:'mock',baseUrl:'https://mock-model.invalid/v1'},'fake-qa-key');});
 async function ask(question,selected){
  mode=selected;let found;const reached=new Promise(resolve=>{found=resolve;});routerSeen=found;
  const answers=page.getByText('这是一条模拟回答。',{exact:false}),prior=await answers.count();
  await page.locator('#question').fill(question);await page.locator('#question-form').evaluate(form=>form.requestSubmit());
  await Promise.race([reached,new Promise((_,reject)=>setTimeout(()=>reject(Error('classifier did not start')),10000))]);
  assert.equal(await page.locator('#question').inputValue(),'');
  assert.equal(await page.locator('.chat-message.user').last().innerText(),question);
  assert.equal(await page.locator('#preparing-progress').innerText(),'正在准备回复…');
  const progress=page.locator('#retrieval-progress');
  const text=await progress.textContent();
  assert.equal(text,'正在准备回复…');assert.ok(!text.includes('判断'));
  assert.equal(await progress.getAttribute('role'),'status');
  const geometry=await progress.evaluate(el=>{const rect=el.getBoundingClientRect(),style=getComputedStyle(el);return {width:rect.width,height:rect.height,position:style.position,overflow:style.overflow};});
  assert.deepEqual(geometry,{width:1,height:1,position:'absolute',overflow:'hidden'});
  assert.equal(await page.locator('[data-action="stop-generation"]').count(),1);
  releaseRouter();await answers.nth(prior).waitFor();
 }
 await ask('这些现象之间有什么联系？','none');
 assert.equal(searchCalls.length,0);assert.equal(modelCalls.filter(call=>!call.router).length,1);
 await ask('这个结论对其他研究意味着什么？','external');
 assert.equal(searchCalls.length,1);assert.equal(modelCalls.filter(call=>!call.router).length,2);
 const body=await page.locator('body').textContent();
 assert.ok(body.includes('Simulated research paper'),body);
 mode='none';let reachedStop;const stopStarted=new Promise(resolve=>{reachedStop=resolve;});routerSeen=reachedStop;
 const stoppedQuestion='测试停止时保留问题';
 await page.locator('#question').fill(stoppedQuestion);await page.locator('#question-form').evaluate(form=>form.requestSubmit());
 await Promise.race([stopStarted,new Promise((_,reject)=>setTimeout(()=>reject(Error('classifier did not start')),10000))]);
 assert.equal(await page.locator('#question').inputValue(),'');
 const releaseStoppedRouter=releaseRouter;
 await page.locator('[data-action="stop-generation"]').click();
 await page.locator('#send').waitFor();assert.equal(await page.locator('#question').inputValue(),stoppedQuestion);
 assert.equal(await page.locator('#preparing-progress').count(),0);
 let reachedNext;const nextStarted=new Promise(resolve=>{reachedNext=resolve;});routerSeen=reachedNext;
 const priorAnswers=await page.getByText('这是一条模拟回答。',{exact:false}).count();
 await page.locator('#question').fill('停止后立即发送新问题');await page.locator('#question-form').evaluate(form=>form.requestSubmit());
 await Promise.race([nextStarted,new Promise((_,reject)=>setTimeout(()=>reject(Error('next classifier did not start')),10000))]);
 const releaseNextRouter=releaseRouter;releaseStoppedRouter();releaseNextRouter();
 await page.getByText('这是一条模拟回答。',{exact:false}).nth(priorAnswers).waitFor();
 let reachedNavigation;const navigationStarted=new Promise(resolve=>{reachedNavigation=resolve;});routerSeen=reachedNavigation;
 const navigationQuestion='切换新对话时保留这条问题';
 await page.locator('#question').fill(navigationQuestion);await page.locator('#question-form').evaluate(form=>form.requestSubmit());
 await Promise.race([navigationStarted,new Promise((_,reject)=>setTimeout(()=>reject(Error('navigation classifier did not start')),10000))]);
 const releaseNavigationRouter=releaseRouter;await page.locator('[data-action="new-chat"]').first().click();
 assert.equal(await page.locator('#question').inputValue(),navigationQuestion);
 assert.equal(await page.locator('#preparing-progress').count(),0);releaseNavigationRouter();
 assert.deepEqual(errors,[]);
 console.log('PASS routing stays private while direct answers and actual external search retain their behavior');
} finally {await browser.close();}
