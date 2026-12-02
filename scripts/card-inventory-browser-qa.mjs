import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

// Isolated local Worker and simulated model only; no production data or keys.
const origin=new URL(process.argv[2]||'http://127.0.0.1:8811').origin;
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext(),provider='https://inventory-model.invalid',key='test-'+randomUUID();
await context.addInitScript(()=>{try{localStorage.setItem('yanji-knowledge-scope','combined');}catch{}});
const requests=[],errors=[],externalSearches=[];
context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin===origin){if(url.pathname==='/api/literature/search')externalSearches.push(url.pathname);return route.continue();}
  if(!['http:','https:'].includes(url.protocol))return route.continue();
  if(url.origin!==provider)return route.abort();
  requests.push(request.postDataJSON());
  const messages=request.postDataJSON().messages;
  const content=messages[0].content.includes('判断回答本轮问题是否需要实际检索资料')?JSON.stringify({source:'local',localQuery:'Paper-A'}):JSON.stringify(messages).includes('<knowledge_card_inventory')?'已读取两篇资料。':'你好。第二篇只有题录，没读到内容。';
  return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{content}}]}});
});
const until=async(predicate,label)=>{const end=Date.now()+30000;while(Date.now()<end){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,200));}throw Error('Timed out: '+label);};
try {
  const headers={Origin:origin};
  const post=async(path,data)=>{const response=await context.request.post(origin+path,{headers,data});assert.ok(response.ok(),path+' '+response.status()+' '+await response.text());return response.json();};
  await post('/api/account/register',{username:'cardinventory_'+Date.now().toString(36),displayName:'测试',academicRole:'mentor',password:randomUUID()});
  const team=await post('/api/account/teams',{name:'隔离资料组'}),root='/api/teams/'+team.id;
  const base=await post(root+'/bases',{name:'研究资料'}),docs=[];
  for(const [name,text] of [['Paper-A.txt','Abstract\nReasoning and actions guide the model.'],['Paper-B.txt','Abstract\nA memory system improves long tasks.']]){
    docs.push(await post(root+'/documents',{name,type:'txt',text,size:Buffer.byteLength(text),baseId:base.id,importing:true}));
  }
  for(let i=0;i<docs.length;i++){
    const {job}=await post(root+'/reading-jobs/claim',{}),doc=docs.find(item=>item.id===job.documentId);
    const text=doc.name==='Paper-A.txt'?'Abstract\nReasoning and actions guide the model.':'Abstract\nA memory system improves long tasks.';
    const sourceId=doc.id+':s1',signature='fixture-'+i;
    const record={baseId:base.id,documentId:doc.id,documentHash:doc.hash,sourceSignature:signature,status:'complete',updatedAt:new Date().toISOString(),version:1,
      sourceCoverage:doc.coverage||{},coverage:{processedParts:1,totalParts:1,processedCharacters:text.length,totalCharacters:text.length,warnings:doc.warnings||[]},
      card:{summary:'已整理 '+doc.name,researchQuestion:'研究问题',methods:'研究方法',findings:'研究结果',limitations:'研究局限',keywords:['agents'],evidence:[{sourceId,quote:text}]},
      sources:[{documentId:doc.id,sourceId,name:doc.name,chunkIndex:0,text}],readingLease:job.lease};
    const save=await context.request.put(origin+root+'/artifacts/'+encodeURIComponent('card:'+doc.id),{headers,data:record});assert.ok(save.ok(),await save.text());
    await post(root+'/reading-jobs/finish',{documentId:doc.id,lease:job.lease,sourceSignature:signature});
  }
  const page=await context.newPage();await page.goto(origin);
  await page.evaluate(async({provider,key})=>{const model=await import('/model-store.js');await model.initializeModelCredentials();await model.saveConfiguredModel({name:'模拟模型',model:'qa-model',baseUrl:provider+'/v1'},key);},{provider,key});
  await page.locator('#question').fill('你好');
  await page.locator('#question-form').evaluate(form=>form.requestSubmit());
  await page.getByText('你好。第二篇只有题录，没读到内容。',{exact:false}).waitFor();
  assert.match(JSON.stringify(requests[0].messages),/不得据历史助手的判断或本轮没有检索推断当前知识库/);
  await page.locator('#question').fill('这两篇文献都有文献卡吗');
  await page.locator('#question-form').evaluate(form=>form.requestSubmit());
  await until(()=>requests.some(payload=>JSON.stringify(payload.messages).includes('<knowledge_card_inventory')),'verified card status in actual model request');
  const messages=requests.find(payload=>JSON.stringify(payload.messages).includes('<knowledge_card_inventory')).messages;
  const text=messages.map(item=>item.content).join('\n');
  const data=JSON.parse(text.match(/<knowledge_card_inventory format="json">\s*([\s\S]*?)\s*<\/knowledge_card_inventory>/)[1]);
  assert.equal(data.totalDocuments,2);assert.equal(data.checkedDocuments,2);assert.equal(data.verifiedAvailable,2);assert.equal(data.usedCards,2);assert.deepEqual(data.items.map(item=>item.status),['available','available']);
  assert.match(text,/Paper-A\.txt/);assert.match(text,/Paper-B\.txt/);assert.match(text,/<knowledge_cards/);
  assert.match(text,/第二篇只有题录/);assert.match(text,/历史助手对全文或文献卡是否存在的判断可能有误或已过期/);
  assert.equal((text.match(/"hasExtractedText":true/g)||[]).length>=2,true);
  await page.getByText('已读取两篇资料。',{exact:false}).waitFor();
  const visible=await page.locator('body').textContent();assert.match(visible,/本轮使用 2 张自动文献卡/);
  await page.getByText(/知识库概览/).click();assert.match(await page.locator('body').textContent(),/本轮检查 2 篇资料，其中 2 张自动文献卡可用/);
  const ask=async question=>{
    const before=requests.length;
    await page.locator('#question').fill(question);await page.locator('#question-form').evaluate(form=>form.requestSubmit());
    await until(()=>requests.slice(before).some(payload=>payload.messages.some(item=>item.role==='user'&&item.content.startsWith(question)&&item.content.includes('<knowledge_card_inventory'))),'local overview '+question);
    await until(async()=>await page.locator('[data-action="stop-generation"]').count()===0,'reply finished');
    return requests.slice(before).find(payload=>payload.messages.some(item=>item.role==='user'&&item.content.startsWith(question)&&item.content.includes('<knowledge_card_inventory')));
  };
  await ask('我的知识库里面都是有关什么论文的');
  const followup=await ask('详细分析一下');
  await ask('再详细分析一下');
  assert.equal(externalSearches.length,0);
  assert.ok(followup.messages.some(item=>item.content.includes('Paper-A.txt')&&item.content.includes('Paper-B.txt')));
  assert.deepEqual(errors,[]);
  console.log('PASS actual chat receives two individually verified cards and separate used-card counts');
} finally {await browser.close();}
