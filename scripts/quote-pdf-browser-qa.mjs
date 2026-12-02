import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

// Public arXiv PDFs and a synthetic model. Only an isolated local Worker is allowed.
const origin=new URL(process.argv[2]||'http://127.0.0.1:8798').origin;
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const dir='D:/科研agent/outputs/quote-reading-qa';
const names=['2210.03629v3','2601.03543v1'];
const files=await Promise.all(names.map(async name=>({name:name+'.pdf',mimeType:'application/pdf',buffer:await fs.readFile(dir+'/'+name+'.pdf')})));
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
const key='synthetic-'+randomUUID(), provider='https://synthetic-model.invalid';
const changed=new Map(), anchored=new Map(), calls=new Map(), errors=[];
context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===origin || !['http:','https:'].includes(url.protocol))return route.continue();
  if(url.origin!==provider)return route.abort();
  assert.equal(req.headers().authorization,'Bearer '+key);
  const payload=req.postDataJSON(),prompt=payload.messages.at(-1).content;
  const data=JSON.parse(prompt.slice(prompt.indexOf('\n[')+1));
  let card;
  if(prompt.includes('只总结这些原文片段')){
    const source=data.find(s=>/[A-Za-z][^\n]{25,80}\n[A-Za-z][^\n]{20,80}/.test(s.text))||data[0];
    const match=source.text.match(/[A-Za-z][^\n]{25,80}\n[A-Za-z][^\n]{20,80}/);
    const original=match?match[0]:source.text.trim().slice(0,55);
    const quote=original.replace(/\s+/g,' ').trim();
    if(original!==quote)changed.set(source.name,(changed.get(source.name)||0)+1);
    calls.set(source.name,(calls.get(source.name)||0)+1);
    const anchors=JSON.parse(prompt.split('\n').find(line=>line.startsWith('原文候选：')).slice('原文候选：'.length));
    const evidence=source.name.startsWith('2210')?[{anchorId:anchors[0].anchorId}]:[{sourceId:source.sourceId,quote}];
    if(source.name.startsWith('2210'))anchored.set(source.name,(anchored.get(source.name)||0)+1);
    card={summary:'这是一条用于验证引文保存的合成摘要。',researchQuestion:'测试问题',methods:'测试方法',findings:'测试发现',limitations:'测试限制',keywords:['测试'],evidence};
  }else if(prompt.includes('合并这些来自同一篇文献')){
    card=data[0];
  }else throw Error('Unexpected synthetic model request');
  return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{content:JSON.stringify(card)}}]}});
});
async function until(check,label,timeout=180000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,300));}throw Error('Timed out: '+label);}
try{
  const headers={Origin:origin};
  async function post(path,data){const r=await context.request.post(origin+path,{headers,data});assert.ok(r.ok(),path+' '+r.status());return r.json();}
  await post('/api/account/register',{username:'quote_'+Date.now().toString(36),displayName:'引文测试',academicRole:'mentor',password:randomUUID()});
  await post('/api/account/teams',{name:'隔离引文测试'});
  const page=await context.newPage();await page.goto(origin);
  await page.evaluate(async({provider,key})=>{
    const model=await import('/model-store.js');await model.initializeModelCredentials();
    await model.saveConfiguredModel({name:'合成测试模型',model:'qa-model',baseUrl:provider+'/v1'},key);
    (await import('/knowledge-auto-reader.js')).autoReader.credentialsChanged();
  },{provider,key});
  await page.goto(origin+'/#knowledge');await page.locator('#kb-files').setInputFiles(files);
  await until(async()=>page.evaluate(async()=>{const {teamRequest}=await import('/team-client.js');const jobs=(await teamRequest('/reading-jobs')).jobs;return jobs.length===2&&jobs.every(j=>j.state==='complete');}),'both PDF cards complete');
  const docs=await page.evaluate(async()=>{
    const {listKnowledgeDocuments,getKnowledgeDocument}=await import('/knowledge-store.js');const {getDocumentCard}=await import('/knowledge-analysis-store.js');
    return Promise.all((await listKnowledgeDocuments()).map(async d=>({doc:await getKnowledgeDocument(d.id),card:await getDocumentCard(d.id)})));
  });
  assert.equal(docs.length,2);
  for(const {doc,card} of docs){
    assert.ok(doc.name.startsWith('2210')?anchored.get(doc.name)>0:changed.get(doc.name)>0,doc.name+' should exercise real PDF evidence handling');
    assert.ok(card.card.evidence.length>0);
    for(const ev of card.card.evidence){const source=card.sources.find(s=>s.sourceId===ev.sourceId);assert.ok(source?.text.includes(ev.quote),doc.name+' stored quote must be exact source text');assert.ok(doc.text.includes(ev.quote),doc.name+' quote must be in parsed document');}
    console.log('PASS',doc.name,'chars',doc.text.length,'pages',doc.coverage.pagesRead,'anchor selections',anchored.get(doc.name)||0,'whitespace-altered model quotes',doc.name.startsWith('2210')?0:changed.get(doc.name)||0,'calls',calls.get(doc.name),'saved exact evidence',card.card.evidence.length);
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
