import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createBailianImageHandler} from '../server/bailian-images.mjs';
const origin=process.argv[2]||'http://127.0.0.1:8792',output='../../outputs/qwen-proxy-20261101';
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});
const calls=[],downloads=[],direct=[],errors=[];let fixture,fail=false;
const asset='https://dashscope-result-sz.oss-cn-shenzhen.aliyuncs.com/fixture.png?Signature=mock';
const relay=createBailianImageHandler({fetchImpl:async(url,options)=>{
  if(url===asset){downloads.push(options.headers);return new Response(fixture,{headers:{'Content-Type':'image/png'}});}
  if(url.endsWith('/models'))return Response.json({data:[{id:'qwen-image-3.0-pro'}]});
  calls.push({url,body:await new Response(options.body).json(),authorization:options.headers.Authorization});
  return Response.json(fail?{error:{code:'InvalidApiKey',message:'private upstream fixture'}}:{output:{choices:[{message:{content:[{image:asset}]}}]}},{status:fail?401:200});
}});
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*.aliyuncs.com/**',async route=>{direct.push(route.request().url());await route.abort();});
await page.route('**/api/images/qwen**',async route=>{
  const r=route.request(),request=new Request(r.url(),{method:r.method(),headers:await r.allHeaders(),body:r.postData()});
  const response=await relay(request);await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
});
const openService=async()=>{await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-service"]').click();};
try{
  await page.goto(origin);await page.locator('#question').waitFor();await openService();
  await page.locator('[data-action="fw-qwen-preset"]').click();await page.locator('[name="apiKey"]').fill('qwen-synthetic-session-key');
  await page.locator('[data-action="fw-check-bailian"]').click();await page.locator('#fw-connection-status').filter({hasText:'Key 验证通过'}).waitFor();
  assert.equal(calls.length,0);await page.screenshot({path:output+'/connection-check.png'});
  await page.getByRole('button',{name:'保存配置',exact:true}).click();
  await page.evaluate(async()=>{(await import('/model-store.js')).saveModel({id:'synthetic-chat-model',name:'DeepSeek',model:'deepseek-flash',baseUrl:'https://chat-qa.invalid/v1'},'chat-synthetic-key');});
  await page.reload();await page.locator('#question').waitFor();
  fixture=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=96;const x=c.getContext('2d');x.fillStyle='#f8faff';x.fillRect(0,0,128,96);x.fillStyle='#365c9a';x.fillRect(20,20,88,56);return c.toDataURL('image/png').split(',')[1];}),'base64');
  await page.locator('#question').fill('生成一张科研插画：输入样本经过处理得到表征。');await page.locator('#question').press('Enter');
  const download=page.locator('[data-action="fw-download-media"]').last();await download.waitFor();
  assert.match(await page.locator('.reply-model').last().innerText(),/图片模型 · qwen-image-3\.0-pro/);
  assert.equal(calls.length,1);assert.equal(calls[0].body.parameters.size,'2560*1440');assert.equal(calls[0].authorization,'Bearer qwen-synthetic-session-key');
  assert.equal(downloads[0].Authorization,undefined);
  const id=await download.getAttribute('data-id');
  const details=await page.evaluate(async id=>{
    const m=await import('/drawing-services.js'),saved=await m.getFigureMedia(id);
    await m.generateDrawingImage({prompt:'只修改颜色',referenceBlobs:[saved.blob],ratio:'square'});
    return {local:JSON.stringify(localStorage),backup:JSON.stringify(await m.exportFigureMedia([id])),key:sessionStorage.getItem('yanji-drawing-key-session-v1')};
  },id);
  assert.match(calls[1].body.input.messages[0].content[0].image,/^data:image\/png;base64,/);assert.match(calls[1].url,/\/multimodal-generation\/generation$/);
  assert.equal(details.key,'qwen-synthetic-session-key');assert.equal(details.local.includes(details.key),false);assert.equal(details.backup.includes(details.key),false);
  fail=true;const before=calls.length;
  await page.locator('#question').fill('生成一张科研插画：用蓝色表示输入模块。');await page.locator('#question').press('Enter');
  await page.locator('.chat-error').filter({hasText:'已连接百炼'}).waitFor();
  assert.match(await page.locator('.reply-model').last().innerText(),/图片模型 · qwen-image-3\.0-pro/);assert.equal(calls.length,before+1);
  await page.screenshot({path:output+'/error-with-correct-model.png'});
  await page.reload();await page.locator('#question').waitFor();
  assert.equal(await page.evaluate(async id=>!!(await (await import('/drawing-services.js')).getFigureMedia(id))?.blob,id),true);
  await page.setViewportSize({width:390,height:844});await openService();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:output+'/proxy-settings-mobile.png'});
  await page.locator('[data-action="fw-clear-service-key"]').click();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('yanji-drawing-key-session-v1')),null);
  assert.deepEqual(direct,[]);assert.deepEqual(errors,[]);
  await fs.writeFile(output+'/browser-qa.json',JSON.stringify({passed:true,origin,checks:['actual relay handler with mocked provider','connection check without generation','DeepSeek configured, image success and failure show Qwen','no browser connection to Alibaba','per-user session key','reference image via relay','download without key','local persistence','no retry on 401','mobile settings'],realProvider:false},null,2));
  console.log('Qwen proxy browser QA passed, using real relay handler and mock upstream.');
}finally{await browser.close();}
