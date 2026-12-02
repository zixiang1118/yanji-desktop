import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createBailianImageHandler} from '../server/bailian-images.mjs';

const origin=process.argv[2]||'http://127.0.0.1:8794',output='../../outputs/qwen-async-20261101';
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const submissions=[],polls=[],downloads=[],errors=[],unexpected=[],tasks=new Map();
const asset='https://dashscope-result-sz.oss-cn-shenzhen.aliyuncs.com/async.png?Signature=fixture';
let fixture,hold=false,transient=false,fail=false,downloadFailure=false;
const relay=createBailianImageHandler({fetchImpl:async(url,options)=>{
  if(url===asset){downloads.push(options.headers);if(downloadFailure)return new Response('down',{status:503});return new Response(fixture,{headers:{'Content-Type':'image/png'}});}
  assert.equal(options.headers.Authorization,'Bearer synthetic-async-key');
  if(url.endsWith('/models'))return Response.json({data:[{id:'qwen-image-3.0-pro'}]});
  if(url.includes('/api/v1/tasks/')){
    const id=url.split('/').at(-1),task=tasks.get(id);assert.ok(task);assert.equal(options.method,'GET');polls.push(id);
    if(transient){transient=false;return new Response('<html>timeout</html>',{status:524});}
    const status=hold?'RUNNING':fail?'FAILED':++task.polls>=2?'SUCCEEDED':'RUNNING';
    return Response.json({output:{task_id:id,task_status:status,...(status==='SUCCEEDED'?{choices:[{message:{content:[{image:asset}]}}]}:{})}});
  }
  assert.match(url,/\/aigc\/image-generation\/generation$/);assert.equal(options.headers['X-DashScope-Async'],'enable');
  const body=await new Response(options.body).json(),id='qa-task-'+(submissions.length+1);submissions.push(body);tasks.set(id,{polls:0});
  return Response.json({output:{task_id:id,task_status:'PENDING'}},{status:200});
}});
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*.aliyuncs.com/**',async route=>{unexpected.push(route.request().url());await route.abort();});
await page.route('**/api/images/qwen**',async route=>{
  const r=route.request(),response=await relay(new Request(r.url(),{method:r.method(),headers:await r.allHeaders(),body:r.postData()}));
  await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
});
const submit=async text=>{await page.locator('#question').fill(text);await page.locator('#question').press('Enter');};
const waitImages=async n=>page.waitForFunction(n=>document.querySelectorAll('[data-action="fw-download-media"]').length===n,n);
const waitTask=async id=>page.waitForFunction(id=>Object.values(localStorage).some(s=>s.includes('"imageTask"')&&s.includes(id)),id);
try{
  await page.goto(origin);await page.locator('#question').waitFor();
  await page.evaluate(async()=>{
    const m=await import('/drawing-services.js');m.saveDrawingService(m.getDrawingService(),'synthetic-async-key');
  });
  fixture=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=96;const x=c.getContext('2d');x.fillStyle='#e8eef7';x.fillRect(0,0,128,96);x.fillStyle='#365c9a';x.fillRect(20,20,88,56);return c.toDataURL('image/png').split(',')[1];}),'base64');
  transient=true;
  await submit('绘制科研流程图：输入、预处理、特征提取、结果分析。');await waitTask('qa-task-1');
  await page.screenshot({path:output+'/queued.png'});await waitImages(1);
  assert.equal(submissions.length,1);assert.equal(polls.filter(id=>id==='qa-task-1').length,3);
  assert.equal(submissions[0].parameters.size,'2560*1440');
  assert.equal(downloads[0].Authorization,undefined);assert.match(await page.locator('.reply-model').last().innerText(),/qwen-image-3.0-pro/);

  // Stop, reload, and resume an accepted task. The task must never be submitted twice.
  hold=true;await submit('生成科研机制图：输入经过处理后输出。');await waitTask('qa-task-2');
  await page.locator('[data-action="stop-generation"]').click();
  await page.locator('[data-action="resume-image-task"]').last().waitFor();
  assert.equal(await page.locator('[data-action="retry-message"]').count(),0);
  await page.reload();await page.locator('[data-action="resume-image-task"]').last().waitFor();
  assert.equal(submissions.length,2);await page.locator('[data-action="resume-image-task"]').last().scrollIntoViewIfNeeded();await page.screenshot({path:output+'/resume-after-refresh.png'});
  hold=false;await page.locator('[data-action="resume-image-task"]').last().click();await waitImages(2);
  assert.equal(submissions.length,2);

  // Edits still carry the original pixels; failed downloads recover through the same task.
  await page.locator('[data-action="fw-revise"]').last().click();
  await page.locator('[name="instruction"]').fill('把输入模块改成绿色，保留原图标签。');
  await page.getByRole('button',{name:'带入对话修改',exact:true}).click();
  downloadFailure=true;await page.locator('#question').press('Enter');
  await page.locator('.chat-error').filter({hasText:'下载失败'}).waitFor();
  assert.match(submissions[2].input.messages[0].content[0].image,/^data:image\/png;base64,/);
  assert.equal(submissions.length,3);downloadFailure=false;
  await page.locator('[data-action="resume-image-task"]').last().click();await waitImages(3);assert.equal(submissions.length,3);
  assert.ok(await page.locator('[data-action="fw-versions"]').count());

  fail=true;await submit('绘制科研架构图：样本、分析、结果。');
  await page.locator('.chat-error').filter({hasText:'任务失败'}).waitFor();
  assert.equal(submissions.length,4);assert.equal(await page.locator('[data-action="resume-image-task"]').count(),0);
  assert.equal(await page.locator('[data-action="retry-message"]').count(),1);
  const stored=await page.evaluate(()=>JSON.stringify(localStorage));assert.equal(stored.includes('synthetic-async-key'),false);
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.locator('.chat-error').last().scrollIntoViewIfNeeded();await page.screenshot({path:output+'/mobile.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  const report={passed:true,origin,submissions:submissions.length,polls:polls.length,realProvider:false,billableImageGenerated:false,checks:['async submit and status polling','524 polling recovery without resubmit','stop then reload then resume same task','reference image editing','download failure recovery without resubmit','revision history preserved','terminal failure stops polling','session-only key','mobile layout']};
  await fs.writeFile(output+(origin.startsWith('http:')?'/local-browser-qa.json':'/production-browser-qa.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}finally{await browser.close();}
