import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createBailianImageHandler} from '../server/bailian-images.mjs';

const origin=process.argv[2]||'http://127.0.0.1:8796';
const output='../../outputs/reference-image-fix-20261101';
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const calls=[],polls=[],errors=[],unexpected=[];
const asset='https://dashscope-result-sz.oss-cn-shenzhen.aliyuncs.com/reference-qa.png';
let fixture,transient=true,failSubmit=false;
const relay=createBailianImageHandler({fetchImpl:async(url,options)=>{
  if(url===asset){assert.equal(options.headers.Authorization,undefined);return new Response(fixture,{headers:{'Content-Type':'image/png'}});}
  assert.equal(options.headers.Authorization,'Bearer synthetic-reference-key');
  if(url.includes('/api/v1/tasks/')){
    const id=url.split('/').at(-1);polls.push(id);
    if(transient){transient=false;return new Response('<html>timeout</html>',{status:524});}
    return Response.json({output:{task_id:id,task_status:'SUCCEEDED',choices:[{message:{content:[{image:asset}]}}]}});
  }
  assert.match(url,/\/aigc\/image-generation\/generation$/);
  assert.equal(options.headers['X-DashScope-Async'],'enable');
  const body=await new Response(options.body).json();calls.push(body);
  if(failSubmit)return new Response('<html>timeout</html>',{status:524});
  return Response.json({output:{task_id:'reference-task-'+calls.length,task_status:'PENDING'}});
}});
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*.aliyuncs.com/**',async route=>{unexpected.push(route.request().url());await route.abort();});
await page.route('**/api/images/qwen**',async route=>{
  const r=route.request(),response=await relay(new Request(r.url(),{method:r.method(),headers:await r.allHeaders(),body:r.postData()}));
  await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
});
const submit=async text=>{await page.locator('#question').fill(text);await page.locator('#question').press('Enter');};
const waitImages=async n=>page.waitForFunction(n=>document.querySelectorAll('[data-action="fw-download-media"]').length===n,n);
const content=i=>calls[i].input.messages[0].content;
const prompt=i=>content(i).find(p=>p.text).text;
try{
  await page.goto(origin);await page.locator('#question').waitFor();
  await page.evaluate(async()=>{
    const m=await import('/drawing-services.js');m.saveDrawingService(m.getDrawingService(),'synthetic-reference-key');
    (await import('/figure-workbench.js')).workbench.setBrief({required:'Encoder\nFusion\nDecoder',preserve:'箭头从左到右',style:'白底蓝灰',language:'en'});
  });
  const large=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=4096;c.height=2048;
    const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);
    for(let i=0;i<3;i++){x.fillStyle=['#dbeafe','#ccfbf1','#fef3c7'][i];x.fillRect(160+i*1300,400,1100,1100);x.fillStyle='#334155';x.font='80px sans-serif';x.fillText(['Encoder','Fusion','Decoder'][i],280+i*1300,950);}
    return c.toDataURL('image/png').split(',')[1];
  }),'base64');
  fixture=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=96;const x=c.getContext('2d');x.fillStyle='#e8eef7';x.fillRect(0,0,128,96);return c.toDataURL('image/png').split(',')[1];}),'base64');
  await page.locator('#fw-reference-files').setInputFiles({name:'research-layout.png',mimeType:'image/png',buffer:large});
  await page.locator('[data-reference-index="0"]').waitFor();
  const original=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('yanji-reference-draft-v1'))[0]);
  await submit('按照参考图生成科研架构图，包含 Encoder、Fusion、Decoder。');await waitImages(1);
  assert.equal(calls.length,1);assert.equal(polls.length,2);assert.equal(new Set(polls).size,1);
  assert.equal(calls[0].parameters.prompt_extend,false);assert.equal(calls[0].parameters.enable_thinking,false);
  for(const text of ['附图1（整体样式）','面板数量与比例','Encoder\nFusion\nDecoder','箭头从左到右','英文','白底蓝灰'])assert.ok(prompt(0).includes(text),text);
  assert.ok(!prompt(0).includes('你是一位面向研究生的科研助手'));
  const compressed=Buffer.from(content(0)[0].image.split(',')[1],'base64');
  assert.equal(compressed.readUInt32BE(16),2048);assert.equal(compressed.readUInt32BE(20),1024);
  assert.ok(compressed.length<large.length);
  const saved=await page.evaluate(async id=>{const m=await(await import('/drawing-services.js')).getFigureMedia(id);return {width:m.width,height:m.height,size:m.blob.size};},original.id);
  assert.equal(saved.width,4096);assert.equal(saved.height,2048);assert.equal(saved.size,large.length);

  // Editing with two references: original first, content second, palette third.
  await page.locator('[data-action="fw-revise"]').last().click();
  await page.locator('[name="instruction"]').fill('只将背景改为参考配色，保留原图标签与箭头。');
  await page.getByRole('button',{name:'带入对话修改',exact:true}).click();
  await page.locator('#fw-reference-files').setInputFiles([{name:'palette.png',mimeType:'image/png',buffer:fixture},{name:'facts.png',mimeType:'image/png',buffer:large}]);
  await page.locator('[data-reference-index="1"]').waitFor();
  await page.locator('[data-reference-index="0"]').selectOption('palette');
  await page.locator('[data-reference-index="1"]').selectOption('content');
  await page.locator('#question').press('Enter');await waitImages(2);
  assert.equal(calls.length,2);assert.equal(content(1).filter(p=>p.image).length,3);
  for(const text of ['附图1是待修改原图','附图2（科学内容）','附图3（配色风格）','只将背景改为参考配色'])assert.ok(prompt(1).includes(text),text);
  assert.equal(content(1)[0].image,'data:image/png;base64,'+fixture.toString('base64'));
  assert.equal(content(1)[2].image,'data:image/png;base64,'+fixture.toString('base64'));
  assert.ok(await page.locator('[data-action="fw-versions"]').count());

  // Text-only still uses prompt enhancement, and does not inherit stale references.
  await submit('生成一张科研机制图：样本经过检测后输出信号。');await waitImages(3);
  assert.equal(content(2).filter(p=>p.image).length,0);assert.equal(calls[2].parameters.prompt_extend,true);

  // Non-JSON 524 on submission is an explicit timeout, never a resubmission.
  failSubmit=true;await submit('绘制科研流程图：A到B。');
  await page.locator('.chat-error').filter({hasText:'百炼上游响应超时'}).waitFor();
  assert.equal(calls.length,4);assert.ok(!(await page.locator('.chat-error').last().innerText()).includes('有效的 JSON'));
  await page.screenshot({path:output+'/reference-flow.png'});

  const invalid=await page.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=1100;c.height=100;
    const b=await new Promise(r=>c.toBlob(r,'image/png'));
    try{await(await import('/drawing-services.js')).prepareQwenReference(b);return '';}catch(e){return e.message;}
  });assert.match(invalid,/10:1/);
  assert.equal((await page.evaluate(()=>JSON.stringify(localStorage))).includes('synthetic-reference-key'),false);
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:output+'/mobile.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  const report={passed:true,origin,realProvider:false,billableImageGenerated:false,submissions:calls.length,checks:['direct reference contract without vision model','large reference scaled proportionally with original retained','exact reference roles after reordering and edit-source offset','current brief and language preserved','reference rewriting disabled; text-only enhancement retained','524 status recovery without resubmission','524 submission has explicit timeout without duplicate task','revision history','invalid aspect ratio rejected','session-only keys','mobile layout']};
  await fs.writeFile(output+(origin.startsWith('http:')?'/local-browser-qa.json':'/production-browser-qa.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();}
