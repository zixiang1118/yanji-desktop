import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

// Isolated browser, mocked model response: no real API call or user key.
const origin=new URL(process.argv[2]||'http://127.0.0.1:8799').origin;
assert.ok(['localhost','127.0.0.1'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1365,height:900}});
const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
let observed=[];
await page.route('**/api/models/zhipu/chat',async route=>{
  observed.push(route.request().postDataJSON());
  assert.equal(route.request().headers().authorization,'Bearer qa-zhipu-key');
  const content=JSON.stringify({summary:'研究结果摘要',researchQuestion:'研究问题',methods:'实验方法',findings:'实验发现',limitations:'研究局限',keywords:['研究'],evidence:[]});
  await route.fulfill({contentType:'application/json',body:JSON.stringify({choices:[{index:0,finish_reason:'stop',message:{content}}]})});
});
try {
  await page.goto(origin);await page.evaluate(async()=>{
    const store=await import('/model-store.js');await store.initializeModelCredentials();
    await store.saveConfiguredModel({id:'chat-qa',name:'现有对话',model:'chat-model',baseUrl:'https://example.invalid/v1'},'qa-chat-key');
  });
  await page.locator('[data-action=settings]').first().click();
  await page.locator('[data-action=add-zhipu-reader]').click();
  assert.equal(await page.locator('#field-model').inputValue(),'glm-4.7-flash');
  assert.equal(await page.locator('#field-baseUrl').inputValue(),'https://open.bigmodel.cn/api/paas/v4');
  assert.equal(await page.locator('[name=useForChat]').isChecked(),false);
  assert.match(await page.locator('#model-form').innerText(),/更改模型 ID 可能产生费用/);
  await page.locator('#field-apiKey').fill('qa-zhipu-key');
  await page.locator('#model-form [type=submit]').click();
  await page.locator('#settings-reading-model').waitFor();
  const result=await page.evaluate(async()=>{
    const store=await import('/model-store.js'),read=await import('/knowledge-reading-model.js');
    const model=read.getReadingModel(),artifacts=new Map(),doc={id:'doc',baseId:'base',name:'示例论文.txt',text:'该研究以可控实验观察材料性质，并报告研究结果。'};
    const service=(await import('/knowledge-analysis.js')).createKnowledgeAnalysisService({getDocument:async()=>doc,read:async key=>artifacts.get(key),write:async(key,value)=>artifacts.set(key,value),remove:async key=>artifacts.delete(key)});
    const card=await service.analyzeKnowledgeDocument({documentId:doc.id,base:{},model,apiKey:store.getModelKey(model.id)});
    return {chat:store.getSelectedModel().model,reading:model.model,selected:read.getReadingModelSelection(),card:card.model,status:card.status};
  });
  assert.deepEqual({chat:result.chat,reading:result.reading,card:result.card,status:result.status},{chat:'chat-model',reading:'glm-4.7-flash',card:'glm-4.7-flash',status:'complete'});
  assert.ok(observed.length);assert.ok(observed.every(body=>body.model==='glm-4.7-flash'));
  await page.reload();await page.locator('[data-action=settings]').first().click();
  await page.waitForFunction(()=>document.querySelector('#settings-reading-model')&&!document.querySelector('#settings-reading-model').disabled);
  assert.equal(await page.locator('#settings-reading-model').inputValue(),result.selected);
  assert.deepEqual(errors,[]);console.log('PASS: reader setup, chat isolation, persisted selection and mocked reading request');
  for(const scenario of ['closed-form','account-change']){
    const isolated=await browser.newContext(),p=await isolated.newPage();
    await p.goto(origin);await p.waitForFunction(()=>document.readyState==='complete');
    await p.locator('[data-action=settings]').first().click();await p.locator('[data-action=add-zhipu-reader]').click();
    await p.locator('#field-apiKey').fill('qa-race-key');
    await p.evaluate(()=>{const original=crypto.subtle.encrypt.bind(crypto.subtle);crypto.subtle.encrypt=async(...args)=>{await new Promise(resolve=>{window.releaseQaEncryption=resolve;});return original(...args);};});
    await p.locator('#model-form [type=submit]').click();await p.waitForFunction(()=>typeof window.releaseQaEncryption==='function');
    if(scenario==='closed-form')await p.locator('.modal [data-action=close-modal]').first().click();
    else await p.evaluate(async()=>{(await import('/team-client.js')).teamState.user={id:'other-account'};});
    await p.evaluate(()=>window.releaseQaEncryption());
    await p.getByText(scenario==='closed-form'?'模型已保存，请在设置中选择阅读模型':'账号已变化，请刷新后重新选择阅读模型').waitFor();
    const values=await p.evaluate(()=>({guest:localStorage.getItem('yanji-reading-model:anonymous'),other:localStorage.getItem('yanji-reading-model:other-account')}));
    assert.equal(values.guest,null);assert.equal(values.other,null);await isolated.close();
    console.log('PASS:',scenario,'does not change a reading selection');
  }
}finally{await browser.close();}
