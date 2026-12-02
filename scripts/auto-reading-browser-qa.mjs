import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

// Run against the local Worker with the migrations applied. The model endpoint
// is intercepted in the browser. No paper, key or request goes to a provider.
const origin=new URL(process.argv[2] || 'http://127.0.0.1:8797').origin;
assert.ok(['localhost','127.0.0.1'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext();
const key='qa-'+randomUUID(), provider='https://simulated-model.invalid';
const marker='复合材料在四十摄氏度下保持稳定。';
const indexTerm='等温耐久性';
const sourceText='[第 1 页]\n'+marker.repeat(150)+'\n[第 2 页]\n'+('长时观测结果与对照实验一致。'.repeat(580))+'\n[第 3 页]\n实验在受控条件下完成。';
const errors=[], parts=new Map(), messages=[];
let pausedPart, pausedRoute, interrupt=true;
const paused=new Promise(resolve=>{pausedPart=resolve;});
context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
await context.route('**/*',async route=>{
  const req=route.request(), url=new URL(req.url());
  if(url.origin===origin || !['http:','https:'].includes(url.protocol))return route.continue();
  if(url.origin!==provider)return route.abort();
  assert.equal(req.headers().authorization,'Bearer '+key);
  const payload=req.postDataJSON();
  const prompt=payload.messages.at(-1).content;
  let content;
  if(prompt.includes('只总结这些原文片段')) {
    const group=JSON.parse(prompt.slice(prompt.indexOf('\n[')+1));
    const id=group[0].sourceId;
    parts.set(id,(parts.get(id)||0)+1);
    if(interrupt && prompt.includes('长篇.txt') && !id.endsWith(':s1')) {
      pausedRoute=route;pausedPart();return;
    }
    const first=group[0];
    content=JSON.stringify({summary:indexTerm+'研究',researchQuestion:'材料是否稳定',methods:'控温实验',findings:'观察到稳定性',limitations:'仅在给定条件下',keywords:[indexTerm],evidence:[{sourceId:first.sourceId,quote:first.text.trim().slice(0,32)}]});
  } else if(prompt.includes('合并这些来自同一篇文献')) {
    content=JSON.stringify(JSON.parse(prompt.slice(prompt.indexOf('\n[')+1))[0]);
  } else {
    messages.push(payload.messages);
    content='论文记录了指定实验条件下的稳定性。[知识库1]';
  }
  return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{content}}]}});
});
async function jobs(page) {
  return page.evaluate(async()=>{const {teamRequest}=await import('/team-client.js');return (await teamRequest('/reading-jobs')).jobs;});
}
async function until(check,description,timeout=45_000) {
  const end=Date.now()+timeout;
  while(Date.now()<end) {if(await check())return;await new Promise(resolve=>setTimeout(resolve,350));}
  throw Error('Timed out: '+description);
}
try {
  const headers={Origin:origin};
  async function post(path, data) {
    const response=await context.request.post(origin+path,{headers,data});
    assert.ok(response.ok(),path+' '+response.status());return response.json();
  }
  await post('/api/account/register',{username:'reading_'+Date.now().toString(36),displayName:'验收',academicRole:'mentor',password:randomUUID()});
  const team=await post('/api/account/teams',{name:'自动阅读测试'});
  const path='/api/teams/'+team.id;
  const base=await post(path+'/bases',{name:'材料实验'});
  const old=await post(path+'/documents',{name:'旧论文.txt',type:'txt',text:'材料在恒温条件下测试，观察到稳定性能。',baseId:base.id,importing:true});
  let page=await context.newPage();
  await page.goto(origin);
  await page.locator('#model-picker-button').click();
  await page.getByText('模型与 API Key 设置',{exact:true}).click();
  await page.locator('[data-action=add-model]').click();
  await page.locator('#field-displayName').fill('验收模型');
  await page.locator('#field-model').fill('qa-model');
  await page.locator('#field-baseUrl').fill(provider+'/v1');
  await page.locator('#field-apiKey').fill(key);
  await page.locator('#model-form [type=submit]').click();
  await page.locator('#model-form').waitFor({state:'detached'});
  await until(async()=>(await jobs(page)).some(j=>j.documentId===old.id && j.state==='complete'),'existing document automatically read');
  console.log('PASS old paper generated a card after saving the model');
  await page.goto(origin+'/#knowledge');
  await page.locator('#kb-files').setInputFiles({name:'长篇.txt',mimeType:'text/plain',buffer:Buffer.from(sourceText)});
  let timeout;
  try {await Promise.race([paused,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Second reading group was never reached')),40_000);})]);} finally{clearTimeout(timeout);}
  const firstGroup=Array.from(parts.keys()).find(id=>!id.startsWith(old.id+':') && id.endsWith(':s1'));
  assert.ok(firstGroup);
  // A request reaching the provider does not mean its parallel peer has been
  // committed yet. Close only after observing the checkpoint on the server.
  await until(()=>page.evaluate(async oldId=>{
    const {teamRequest}=await import('/team-client.js');
    const job=(await teamRequest('/reading-jobs')).jobs.find(item=>item.documentId!==oldId);
    if(!job)return false;
    const checkpoint=await teamRequest('/artifacts/'+encodeURIComponent('checkpoint:'+job.documentId));
    return !!checkpoint?.parts?.[0];
  },old.id),'first section checkpoint saved');
  await page.close();
  interrupt=false;await pausedRoute.abort().catch(()=>{});
  page=await context.newPage();
  await page.goto(origin+'/#knowledge');
  await until(async()=>(await jobs(page)).filter(j=>j.state==='complete').length===2,'automatic resume on a fresh tab',140_000);
  assert.equal(parts.get(firstGroup),1);
  console.log('PASS new upload resumed on reopening without repeating its first group or re-entering the key');
  const observed=await page.evaluate(async()=>{
    const store=await import('/model-store.js');await store.initializeModelCredentials();
    const {knowledge}=await import('/knowledge-ui.js');
    const card=await import('/knowledge-analysis-store.js');
    const docs=await (await import('/knowledge-store.js')).listKnowledgeDocuments();
    const long=docs.find(d=>d.name==='长篇.txt');
    const valid=await card.getDocumentCard(long.id);
    return {state:store.getModelKeyState(store.getSelectedModel().id),settings:[JSON.stringify(localStorage),JSON.stringify(sessionStorage)],backup:JSON.stringify(await knowledge.backup()),sources:valid.sources.length};
  });
  assert.equal(observed.state,'device');assert.ok(observed.sources>0);
  assert.ok([...observed.settings,observed.backup].every(s=>!s.includes(key)));
  await page.locator('[data-action=kb-ask]').first().click();
  await page.locator('#question').fill('根据知识库，论文如何研究'+indexTerm+'？请引用原文。');
  await page.locator('#question-form').evaluate(form=>form.requestSubmit());
  await until(()=>messages.some(m=>JSON.stringify(m).includes('<knowledge_cards')),'cards included in actual chat request');
  const sent=JSON.stringify(messages.find(m=>JSON.stringify(m).includes('<knowledge_cards')));
  assert.ok(sent.includes(indexTerm) && sent.includes('knowledge_evidence'));
  const citation=page.locator('button.kb-inline-citation').filter({hasText:'[知识库1]'}).first();
  await citation.click();
  await page.getByText(/本次引用/).first().waitFor();
  assert.ok(await page.locator('.kb-detail-text mark').count()>0);
  console.log('PASS chat received card fields and original evidence; its citation opened the source document');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('button.kb-inline-citation').filter({hasText:'[知识库1]'}).first().click();
  await page.locator('.kb-detail-text mark').waitFor();
  console.log('PASS inline citation still opens highlighted text after restoring the conversation');
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
