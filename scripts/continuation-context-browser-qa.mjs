// Isolated browser acceptance: synthetic models and anonymous account only.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root=fileURLToPath(new URL('../public/',import.meta.url));
const output=process.env.CONTINUATION_CONTEXT_QA_OUTPUT || path.resolve(root,'../../../outputs/continuous-context-20261115');
const checks=[],requests=[],errors=[],resources=[],blocked=[],layouts=[];
const counters=new Map();
const longQuestion='[QA_LONG] 请一次连续完成研究说明，依次保留七段编号，直到最后一段明确结束。';
const segments=Array.from({length:7},(_,index)=>`\n\nQA_SEGMENT_${index+1} 第${index+1}部分。这里是独立的合成测试正文，说明研究问题、已有证据与结论边界。此段只用于验证连续输出，不代表实验发现。${index===6?'\nQA_LONG_FINAL_7Q 全文结束。':''}`);
const repeatText='QA_REPEAT_SOURCE 这是一段用于验证重复续写保护的合成内容，模型不能持续复制同一正文来增加费用。';
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.json':'application/json','.wasm':'application/wasm'};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function originalQuestion(input){
  return [...input.messages].reverse().find(message=>message.role==='user'&&typeof message.content==='string'&&/\[QA_(?:LONG|CANCEL|REPEAT|ATTACHMENT)\]/.test(message.content))?.content || '';
}
function sse(content,finish){
  const split=Math.max(1,Math.floor(content.length/2));
  const frames=[{choices:[{index:0,delta:{content:content.slice(0,split)},finish_reason:null}]},{choices:[{index:0,delta:{content:content.slice(split)},finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:finish}]}];
  return frames.map(value=>'data: '+JSON.stringify(value)+'\n\n').join('')+'data: [DONE]\n\n';
}
async function modelResponse(input){
  const question=originalQuestion(input),system=String(input.messages[0]?.content||'');
  if(system.includes('skillIds'))return {type:'application/json',body:JSON.stringify({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'{"skillIds":[]}'}}]})};
  const marker=question.match(/\[QA_(LONG|CANCEL|REPEAT|ATTACHMENT)\]/)?.[1] || 'OTHER';
  const count=(counters.get(marker)||0)+1;counters.set(marker,count);
  const record={marker,count,model:input.model,messages:input.messages,maxOutputTokens:input.max_tokens};requests.push(record);
  let content='合成模型已完成回答。',finish='stop';
  if(marker==='LONG'){
    if(count>segments.length)throw Error('QA detected an extra model request after completion');
    await delay(230);content=segments[count-1];finish=count<segments.length?'length':'stop';
  }else if(marker==='CANCEL'){
    if(count>=3)await delay(1800);else await delay(180);
    content=`QA_CANCEL_${count} 已保留的合成正文片段，包含足够内容以验证真实的续写拼接和取消边界。`+(count>=3?' QA_CANCEL_LATE_3':'');finish='length';
  }else if(marker==='REPEAT'){
    await delay(160);content=repeatText;finish='length';
    if(count>3)throw Error('QA detected runaway repeated generation');
  }else if(marker==='ATTACHMENT'){
    await delay(150);content='QA_ATTACHMENT_COMPLETE 已收到附件中的合成证据，按实际传入正文回答。';
  }
  return {type:'text/event-stream; charset=utf-8',body:sse(content,finish)};
}
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/account/session')return json(res,{user:null,teams:[],filesReady:false});
    if(url.pathname==='/__qa/v1/chat/completions'){
      let body='';for await(const chunk of req)body+=chunk;
      const result=await modelResponse(JSON.parse(body));res.writeHead(200,{'Content-Type':result.type});res.end(result.body);return;
    }
    if(url.pathname.startsWith('/api/'))return json(res,{error:'Synthetic QA blocks real application writes'},404);
    const target=path.resolve(root,decodeURIComponent(url.pathname).replace(/^\/+/,'' )||'index.html');
    if(!target.startsWith(root))return json(res,{error:'Forbidden'},403);
    const bytes=await readFile(target);res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});res.end(bytes);
  }catch(error){if(!res.destroyed)json(res,{error:error.message},500);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin='http://127.0.0.1:'+server.address().port;
const origin=process.argv[2]?new URL(process.argv[2]).origin:fixtureOrigin;
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin){
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
    if(url.pathname==='/__qa/v1/chat/completions'){
      const result=await modelResponse(route.request().postDataJSON());
      try{return await route.fulfill({contentType:result.type,body:result.body});}
      catch(error){if(!/closed|cancel|abort|handled|intercept/i.test(error.message))throw error;return;}
    }
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Synthetic QA blocks account and application writes'}});
    return route.continue();
  }
  if(!['http:','https:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{
  if(!localStorage.getItem('continuation-context-qa-seeded')){
    localStorage.setItem('yanji-knowledge-scope','off');
    localStorage.setItem('yanji-selected-figure-skills-v2','[]');
    localStorage.setItem('yanji-skill-selection-mode-v1','off');
    localStorage.setItem('continuation-context-qa-seeded','1');
  }
});
const page=await context.newPage();page.setDefaultTimeout(25000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400)resources.push({status:response.status(),url:response.url()});});
const check=name=>{checks.push(name);console.log('PASS '+name);};
const state=()=>page.evaluate(()=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat);return {chat,last:chat?.messages?.at(-1)};});
async function waitTerminal(question,status){
  await page.waitForFunction(({question,status})=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat),last=chat?.messages?.at(-1);
    return chat?.messages?.at(-2)?.text===question&&last?.role==='assistant'&&last.status===status&&!document.querySelector('[data-action="stop-generation"]');
  },{question,status},{timeout:90000});return state();
}
async function send(question){await page.locator('#question').fill(question);await page.locator('#send').click();}
const trigger=()=>page.locator('.context-meter-trigger');
const panel=()=>page.locator('.context-meter-popover');
async function openMeter(method='hover'){
  if(method==='hover')await trigger().hover();
  else if(method==='focus'){await page.locator('#question').focus();await trigger().focus();}
  else await trigger().click();
  await panel().waitFor({state:'visible'});return panel().innerText();
}
async function closeMeter(){await page.keyboard.press('Escape');await page.mouse.move(4,4);await panel().waitFor({state:'hidden'});}
async function select(id){
  await page.locator('#model-picker-button').click();
  await page.locator('[data-picker-value="'+id+'"]').click();
  await trigger().waitFor();
}

try{
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});await page.locator('#question').waitFor();
  await page.evaluate(async base=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'qa-context-small',name:'Synthetic 4096 context',model:'qa-small-context',baseUrl:base+'/__qa/v1',contextWindow:4096},'synthetic-context-key',{activate:false});
    await saveConfiguredModel({id:'qa-context-unknown',name:'Synthetic proxy SWE',model:'devin/swe-2-flash',baseUrl:base+'/__qa/v1'},'synthetic-context-key');
  },origin);
  await page.reload({waitUntil:'domcontentloaded'});await trigger().waitFor();
  const unknown=await openMeter('hover');assert.match(unknown,/估|预估/);assert.match(unknown,/未知|未提供|未设置|未配置/);
  assert.equal(await page.locator('#chat-context-meter').getAttribute('data-context-status'),'unknown');
  await closeMeter();await openMeter('focus');await closeMeter();check('unknown proxy limits stay unknown and the ring works with hover and keyboard focus');

  await send(longQuestion);
  await page.waitForFunction(()=>[...document.querySelectorAll('.reply-text')].some(node=>node.textContent.includes('QA_SEGMENT_2')));
  const mid=await page.locator('.reply-text').last().innerText();assert.ok(mid.includes('QA_SEGMENT_1'));assert.ok(mid.includes('QA_SEGMENT_2'));
  assert.equal((await state()).last.status,'generating','the accumulated prose must be visible while later segments are still being generated');
  let result=await waitTerminal(longQuestion,'complete');
  assert.equal(result.last.text,segments.join(''));assert.equal(counters.get('LONG'),7);
  assert.equal(result.last.error,undefined);assert.doesNotMatch(result.last.text,/自动续写已达到次数上限/);
  for(const record of requests.filter(item=>item.marker==='LONG'))assert.ok(record.messages.some(message=>typeof message.content==='string'&&message.content.includes('[QA_LONG]')),'the original task survives every continuation');
  check('one user send automatically completes seven length-limited streamed segments with the exact final prose');
  assert.equal(result.last.contextUsage?.source,'request');assert.ok(result.last.contextUsage?.inputTokens>0);
  const actual=await openMeter('hover');assert.match(actual,/上下文已使用/);assert.equal(await trigger().getAttribute('data-context-source'),'request');assert.match(await trigger().getAttribute('aria-label'),/本轮|请求/);await closeMeter();check('the ring records request-based input usage during automatic continuation');

  await select('qa-context-small');
  await page.locator('#question').fill('上下文边界合成材料。'.repeat(1500));
  await page.waitForFunction(()=>document.querySelector('#chat-context-meter')?.dataset.contextStatus==='exceeded');
  const over=await openMeter('hover');assert.match(over,/%.*上下文已使用/);assert.match(await trigger().getAttribute('aria-label'),/4[,.， ]?096|4096/);
  await page.screenshot({path:path.join(output,'context-exceeded.png'),fullPage:true,animations:'disabled'});await closeMeter();
  await page.locator('#question').fill('');await select('qa-context-unknown');
  assert.equal(await page.locator('#chat-context-meter').getAttribute('data-context-status'),'unknown');
  check('custom model windows detect an excessive draft and switching back does not invent a proxy limit');

  const cancelQuestion='[QA_CANCEL] 请继续写长篇说明，用于验证在多次接续期间停止。';await send(cancelQuestion);
  await page.waitForFunction(()=>[...document.querySelectorAll('.reply-text')].some(node=>node.textContent.includes('QA_CANCEL_2')));
  await page.locator('[data-action="stop-generation"]').click();
  result=await waitTerminal(cancelQuestion,'stopped');assert.match(result.last.text,/QA_CANCEL_1/);assert.match(result.last.text,/QA_CANCEL_2/);assert.doesNotMatch(result.last.text,/QA_CANCEL_LATE_3/);
  const countAtStop=counters.get('CANCEL');await delay(2050);assert.equal(counters.get('CANCEL'),countAtStop);assert.equal((await state()).last.status,'stopped');
  check('stopping between streamed continuations retains progress and discards the delayed response without new requests');

  const repeatQuestion='[QA_REPEAT] 请完成研究说明，测试重复输出保护。';await send(repeatQuestion);result=await waitTerminal(repeatQuestion,'error');
  assert.equal(result.last.text,repeatText);assert.match(result.last.error,/重复|未增加|未新增/);assert.equal(counters.get('REPEAT'),2);
  check('a model repeating the same segment stops promptly and keeps the available text');

  const attachmentText='QA_ATTACHMENT_SOURCE_7Q\n'+'附件中的合成证据，必须被计入真正发送给模型的上下文。'.repeat(30);
  await page.locator('#chat-files').setInputFiles({name:'synthetic-evidence.txt',mimeType:'text/plain',buffer:Buffer.from(attachmentText)});
  await page.waitForFunction(()=>document.querySelector('#attachment-tray')?.textContent.includes('synthetic-evidence.txt')&&!document.querySelector('#attachment-tray')?.textContent.includes('正在解析'));
  const attachmentQuestion='[QA_ATTACHMENT] 请根据附件给出简短说明，不生成文件。';await send(attachmentQuestion);result=await waitTerminal(attachmentQuestion,'complete');
  const sent=requests.find(item=>item.marker==='ATTACHMENT');assert.ok(JSON.stringify(sent.messages).includes('QA_ATTACHMENT_SOURCE_7Q'));
  assert.equal(result.last.contextUsage?.source,'request');assert.ok(result.last.contextUsage.inputTokens>attachmentText.length/3);
  check('attachment evidence reaches the model and the stored meter snapshot uses the actual request');

  for(const [width,height,label]of [[1440,1000,'desktop'],[1096,703,'annotated'],[390,844,'mobile']]){
    await page.setViewportSize({width,height});await trigger().scrollIntoViewIfNeeded();
    const text=await openMeter(width<500?'click':'hover');assert.match(text,/上下文|输入/);
    const layout=await page.evaluate(label=>{
      const t=document.querySelector('.context-meter-trigger').getBoundingClientRect(),p=document.querySelector('.context-meter-popover').getBoundingClientRect();
      const target=document.elementFromPoint((t.left+t.right)/2,(t.top+t.bottom)/2);
      return {label,width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,trigger:{left:t.left,top:t.top,right:t.right,bottom:t.bottom},popover:{left:p.left,top:p.top,right:p.right,bottom:p.bottom},clickable:!!target?.closest('.context-meter-trigger')};
    },label);
    assert.ok(layout.scrollWidth<=width+1);assert.ok(layout.popover.left>=0&&layout.popover.right<=width+1);assert.ok(layout.popover.top>=0&&layout.popover.bottom<=height+1);assert.ok(layout.clickable);layouts.push(layout);
    await page.locator('#toast.visible').waitFor({state:'hidden',timeout:5000}).catch(()=>{});
    await page.screenshot({path:path.join(output,'context-'+label+'.png'),fullPage:true,animations:'disabled'});await closeMeter();
  }
  check('desktop hover and mobile tap keep the context popover visible, within the viewport and reachable');
  assert.deepEqual(errors,[]);assert.deepEqual(resources,[]);assert.deepEqual(blocked,[]);check('no runtime errors, missing assets, external providers or account writes');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,layouts,errors,resources,blockedExternalRequests:blocked,requestSummary:requests.map(({marker,count,model,messages,maxOutputTokens})=>({marker,count,model,maxOutputTokens,inputCharacters:JSON.stringify(messages).length})),finalUsage:result.last.contextUsage},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
}catch(error){
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',origin,checks,errors,resources,blockedExternalRequests:blocked,error:error.stack,requestSummary:requests.map(({marker,count,model,messages,maxOutputTokens})=>({marker,count,model,maxOutputTokens,inputCharacters:JSON.stringify(messages).length}))},null,2));throw error;
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
