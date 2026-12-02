// Compact context tooltip acceptance. New context, synthetic metadata, no model calls.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root=fileURLToPath(new URL('../public/',import.meta.url));
const output=process.env.COMPACT_CONTEXT_QA_OUTPUT || path.resolve(root,'../../../outputs/compact-context-20261115');
const checks=[],errors=[],resources=[],blocked=[],layouts=[];
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.json':'application/json','.wasm':'application/wasm'};
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/api/account/session')return json(res,{user:null,teams:[],filesReady:false});
  if(url.pathname.startsWith('/api/'))return json(res,{error:'QA blocks account and model writes'},404);
  const target=path.resolve(root,decodeURIComponent(url.pathname).replace(/^\/+/,'' )||'index.html');
  if(target!==root&&!target.startsWith(root))return json(res,{error:'Forbidden'},403);
  res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});res.end(await readFile(target));
 }catch(error){if(!res.destroyed)json(res,{error:error.message},500);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin='http://127.0.0.1:'+server.address().port;
const origin=process.argv[2]?new URL(process.argv[2]).origin:fixtureOrigin;
await mkdir(output,{recursive:true});
const fixture=`<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><link rel="stylesheet" href="/context-meter.css"><style>html,body{margin:0;min-height:100vh;background:#171717;color:white;font-family:system-ui,sans-serif}#host{position:fixed;right:55px;bottom:35px}.fixture-label{position:fixed;left:25px;top:25px;font-size:14px;color:#aaa}</style></head><body><span class="fixture-label">上下文用量样式验收</span><div id="host"></div><script type="module">
import {buildContextUsage,contextMeterMarkup,installContextMeterInteractions} from '/context-meter.js';
installContextMeterInteractions(document);
window.setFixture=(kind='known')=>{
 const usage=buildContextUsage({model:{model:'synthetic',...(kind==='known'?{contextWindow:262144}:{})},source:'request'});
 Object.assign(usage,{inputTokens:kind==='known'?112400:3200,outputReserve:32768,outputReserveKnown:true,totalTokens:kind==='known'?145168:35968,ratio:kind==='known'?145168/262144:null,status:kind==='known'?'safe':'unknown'});
 document.querySelector('#host').innerHTML=contextMeterMarkup(usage);
};
window.setFixture('known');
</script></body></html>`;
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1096,height:703},hasTouch:true});
await context.route('**/*',async route=>{
 const url=new URL(route.request().url());
 if(url.origin===origin){
  if(url.pathname==='/__qa/compact-fixture')return route.fulfill({contentType:'text/html; charset=utf-8',body:fixture});
  if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
  if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/__qa/v1/'))return route.fulfill({status:404,json:{error:'QA blocks account and model writes'}});
  return route.continue();
 }
 if(!['http:','https:'].includes(url.protocol))return route.continue();
 blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{
 if(!localStorage.getItem('compact-context-qa-seeded')){
  localStorage.setItem('yanji-knowledge-scope','off');
  localStorage.setItem('yanji-selected-figure-skills-v2','[]');
  localStorage.setItem('yanji-skill-selection-mode-v1','off');
  localStorage.setItem('compact-context-qa-seeded','1');
 }
});
const page=await context.newPage();page.setDefaultTimeout(20000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400)resources.push({status:response.status(),url:response.url()});});
const trigger=()=>page.locator('.context-meter-trigger');
const panel=()=>page.locator('.context-meter-popover');
const check=name=>{checks.push(name);console.log('PASS '+name);};
async function close(){await page.keyboard.press('Escape');await page.mouse.move(3,3);await panel().waitFor({state:'hidden'});}
async function open(method='hover'){
 if(method==='focus'){await page.locator('body').click({position:{x:3,y:3}});await trigger().focus();}
 else if(method==='tap')await trigger().tap();
 else await trigger().hover();
 await panel().waitFor({state:'visible'});return (await panel().innerText()).trim();
}
async function metrics(label){
 const result=await page.evaluate(()=>{
  const meter=document.querySelector('.context-meter'),button=meter.querySelector('.context-meter-trigger'),popup=meter.querySelector('.context-meter-popover');
  const rect=element=>{const r=element.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
  const style=getComputedStyle(popup),pseudo=getComputedStyle(popup,'::after'),before=getComputedStyle(popup,'::before');
  const stroke=getComputedStyle(meter.querySelector('.context-meter-fill')).stroke;
  const b=button.getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
  return {width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,trigger:rect(button),popup:rect(popup),text:popup.innerText.trim(),whiteSpace:style.whiteSpace,overflow:popup.scrollWidth>popup.clientWidth,stroke,arrow:pseudo.content!=='none'||before.content!=='none'||!!popup.querySelector('.context-meter-arrow'),clickable:button===hit||button.contains(hit),svgText:meter.querySelectorAll('svg text').length};
 });
 assert.equal(result.svgText,0,'the small ring has no central percentage or question mark');
 assert.equal(result.overflow,false,'the compact tooltip cannot clip its one-line content');
 assert.ok(!result.text.includes('\n'),'the visible tooltip is a single line');
 assert.ok(result.popup.height<=70,'the tooltip must stay compact');
 assert.ok(result.popup.left>=8&&result.popup.right<=result.width-8,'tooltip stays within horizontal viewport');
 assert.ok(result.popup.top>=8&&result.popup.bottom<=result.height-8,'tooltip stays within vertical viewport');
 assert.equal(result.clickable,true);assert.ok(result.arrow,'reference tooltip includes a directional arrow');
 const rgb=result.stroke.match(/[\d.]+/g)?.slice(0,3).map(Number);
 assert.ok(rgb&&Math.max(...rgb)-Math.min(...rgb)<=35,'normal context ring uses neutral gray');
 layouts.push({label,...result});return result;
}
try{
 await page.goto(origin+'/__qa/compact-fixture',{waitUntil:'domcontentloaded',timeout:60000});await trigger().waitFor();
 const known=await open();assert.match(known,/^42\.9%\s*·\s*112\.4K\s*\/\s*262\.1K\s*上下文已使用/);
 assert.doesNotMatch(known,/55\.4%|145\.2K|输出预留|聊天上下文/,'reserved output must not be labelled already used');
 const knownLayout=await metrics('reference-known');
 await page.screenshot({path:path.join(output,'compact-reference.png'),clip:{x:Math.max(0,Math.floor(knownLayout.popup.left-20)),y:Math.max(0,Math.floor(knownLayout.popup.top-20)),width:Math.min(1096-Math.max(0,Math.floor(knownLayout.popup.left-20)),Math.ceil(knownLayout.popup.width+60)),height:Math.min(703-Math.max(0,Math.floor(knownLayout.popup.top-20)),Math.ceil(knownLayout.trigger.bottom-knownLayout.popup.top+40))},animations:'disabled'});
 check('reference fixture shows 42.9% and 112.4K / 262.1K using input only, despite an additional output reserve');
 await close();await open('focus');await close();check('keyboard focus and Escape continue to operate the compact tooltip');
 await page.evaluate(()=>window.setFixture('unknown'));
 const unknown=await open();assert.match(unknown,/3\.2K/);assert.match(unknown,/未知/);assert.doesNotMatch(unknown,/\d(?:\.\d)?%|32768|32\.8K/);
 assert.match(await trigger().getAttribute('aria-label'),/估|预估/,'estimated usage remains labelled for assistive technology');
 await close();check('unknown model limits stay explicitly unknown without a fabricated percentage');
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.setFixture('known'));
 await open('tap');await metrics('reference-mobile');await page.screenshot({path:path.join(output,'compact-reference-mobile.png'),fullPage:true,animations:'disabled'});await close();
 check('phone taps expose the one-line tooltip and arrow without overflow');

 await page.setViewportSize({width:1096,height:703});await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});await page.locator('#question').waitFor();
 await page.evaluate(async base=>{
  const {saveConfiguredModel}=await import('/model-store.js');
  await saveConfiguredModel({id:'qa-compact-known',name:'Synthetic context',model:'qa-compact',baseUrl:base+'/__qa/v1',contextWindow:262144},'synthetic-compact-key');
 },origin);
 await page.reload({waitUntil:'domcontentloaded'});await trigger().waitFor();
 const before=await open(),beforeAria=await trigger().getAttribute('aria-label');await close();
 await page.locator('#question').fill('合成上下文界面测试，用于验证草稿输入实时刷新。'.repeat(70));
 await page.waitForFunction(previous=>document.querySelector('.context-meter-trigger')?.getAttribute('aria-label')!==previous,beforeAria);
 const after=await open();assert.notEqual(after,before);assert.match(after,/上下文已使用/);assert.match(after,/262\.1K/);
 assert.equal(await page.locator('#chat-context-meter').getAttribute('data-context-source'),'draft');
 await metrics('app-desktop');await page.screenshot({path:path.join(output,'compact-app-desktop.png'),fullPage:true,animations:'disabled'});await close();
 check('real app drafts refresh the compact ring while retaining its retrieval-side position');
 await page.setViewportSize({width:390,height:844});await trigger().tap();await panel().waitFor({state:'visible'});await metrics('app-mobile');
 await page.screenshot({path:path.join(output,'compact-app-mobile.png'),fullPage:true,animations:'disabled'});await close();
 assert.deepEqual(errors,[]);assert.deepEqual(resources,[]);assert.deepEqual(blocked,[]);
 check('desktop and phone app layouts have no runtime errors, missing resources, external providers or account writes');
 await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,errors,resources,blockedExternalRequests:blocked,layouts},null,2));
 console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
}catch(error){
 await page.screenshot({path:path.join(output,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});
 await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',origin,checks,errors,resources,blockedExternalRequests:blocked,layouts,error:error.stack},null,2));throw error;
}finally{await context.close();await browser.close();await new Promise(resolve=>server.close(resolve));}
