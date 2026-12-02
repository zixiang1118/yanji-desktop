import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { XMLValidator } from 'fast-xml-parser';
import { unzipSync } from '../public/vendor/fflate-0.8.2/esm/browser.js';

const output=path.resolve('../../outputs/image-editable-20261101');
await fs.mkdir(output,{recursive:true});
let server,origin=process.argv[2];
if(!origin){
  const root=path.resolve('public');
  server=http.createServer(async(req,res)=>{
    try{
      const name=new URL(req.url,'http://localhost').pathname,target=path.resolve(root,'.'+(name==='/'?'/index.html':decodeURIComponent(name)));
      if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}
      const bytes=await fs.readFile(target);
      res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'}[path.extname(target)]||'application/octet-stream'));
      res.end(bytes);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));origin=`http://127.0.0.1:${server.address().port}`;
}
const tag=origin.startsWith('https:')?'production':'local';
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0 0L9 4.5L0 9Z" fill="#223344"/></marker></defs><rect id="background" width="800" height="400" fill="#ffffff"/><text id="title" x="400" y="65" text-anchor="middle" font-family="Arial" font-size="28" fill="#132a55">BiMamba</text><g id="ssm-module"><rect id="ssm-box" x="90" y="130" width="200" height="100" rx="10" fill="#d4e3fa" stroke="#223344" stroke-width="2"/><text id="ssm-label" x="190" y="190" text-anchor="middle" font-family="Arial" font-size="25" fill="#172033">SSM</text></g><path id="connector" d="M290 180 L500 180" fill="none" stroke="#223344" stroke-width="3" marker-end="url(#arrow)"/><g id="conv-module"><rect id="conv-box" x="510" y="130" width="200" height="100" rx="10" fill="#d7e8d3" stroke="#223344" stroke-width="2" stroke-dasharray="8 5"/><text id="conv-label" x="610" y="190" text-anchor="middle" font-family="Arial" font-size="25" fill="#172033">Conv</text></g><circle id="activation" cx="400" cy="300" r="24" fill="#ffe6c5" stroke="#223344" stroke-width="2"/><text id="sigma" x="400" y="308" text-anchor="middle" font-family="Arial" font-size="25">σ</text></svg>';
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const errors=[],calls=[],checks=[];let mode='success',release;
page.on('pageerror',e=>errors.push(e.message));
await page.route('https://image-editable-qa.invalid/**',async route=>{
  const body=route.request().postDataJSON();calls.push(body);
  assert.equal(body.model,'fixture-vision');
  assert.equal(route.request().headers().authorization,'Bearer synthetic-vector-key');
  if(mode==='hold')await new Promise(resolve=>{release=resolve;});
  if(mode==='network'){await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'fixture unavailable'}})});return;}
  let content='```svg\n'+svg+'\n```';
  if(mode==='bitmap')content='<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400"/><image href="data:image/png;base64,AA=="/><text x="1" y="20">Not editable</text></svg>';
  if(mode==='repair'){mode='success';content='<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect';}
  try{await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]})});}catch{/* Cancellation aborts the browser request. */}
});
const readMessage=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).chats[0].messages[1]);
let media;
const seed=async()=>{
  await page.evaluate(media=>localStorage.setItem('yanji-workspace-v1',JSON.stringify({version:1,projects:[],papers:[],experiments:[],tasks:[],currentChat:'editable-fixture',chats:[{id:'editable-fixture',title:'图片逐元素编辑',project:'',created:'2026-11-01',messages:[{role:'user',text:'生成一个 BiMamba 结构图'},{role:'assistant',text:'已生成科研图片。',status:'complete',source:'图片模型 · fixture',figureMedia:media,figureTask:{isFigure:true,kind:'illustration',format:'image'},imageTask:{provider:'qwen',taskId:'fixture-image-task',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-image-3.0-pro',status:'SUCCEEDED'}}]}]})),media);
  await page.reload();await page.locator('[data-action="fw-edit-image"]').waitFor();
};
const configure=()=>page.evaluate(async()=>{
  const {saveModel}=await import('/model-store.js'),{saveDrawingService,getDrawingService}=await import('/drawing-services.js');
  saveModel({id:'vision-fixture',name:'QA 看图模型',model:'fixture-vision',baseUrl:'https://image-editable-qa.invalid/v1'},'synthetic-vector-key');
  saveModel({id:'text-fixture',name:'QA 对话模型',model:'fixture-text-only',baseUrl:'https://should-not-call.invalid/v1'},'synthetic-text-key');
  saveDrawingService({...getDrawingService(),visionModelId:'vision-fixture'},'');
});
function checkPptx(bytes,{edited=false}={}){
  const files=unzipSync(new Uint8Array(bytes));
  for(const [name,data]of Object.entries(files))if(/\.(xml|rels)$/.test(name))assert.equal(XMLValidator.validate(new TextDecoder().decode(data)),true,name);
  const xml=new TextDecoder().decode(files['ppt/slides/slide1.xml']);
  assert.ok((xml.match(/<p:sp>/g)||[]).length>=8);assert.ok(!xml.includes('<p:pic>'));assert.ok(!Object.keys(files).some(n=>n.startsWith('ppt/media/')));
  assert.ok(xml.includes('<a:t>Conv</a:t>'));assert.ok(xml.includes('<a:tailEnd'));
  if(edited){assert.ok(xml.includes('Edited SSM'));assert.ok(xml.includes('EF4444'));}
}
try{
  await page.goto(origin);await page.locator('#question').waitFor();
  media=await page.evaluate(async svg=>{
    const {svgToDataUrl}=await import('/figure-workflow.js'),{saveFigureMedia}=await import('/drawing-services.js');
    return saveFigureMedia(await(await fetch(await svgToDataUrl(svg))).blob(),{name:'generated-structure.png',role:'generated'});
  },svg);
  await seed();await page.locator('[data-action="fw-edit-image"]').click();
  await page.getByRole('heading',{name:'配置图形重建模型'}).waitFor();assert.equal(calls.length,0);
  await page.locator('[data-action="close-modal"]').first().click();
  await configure();
  await page.locator('[data-action="fw-edit-image"]').click();await page.locator('.fe-dialog').waitFor();
  assert.equal(calls.length,1);assert.match(calls[0].messages[1].content[1].image_url.url,/^data:image\/png;base64,/);
  assert.match(calls[0].messages[0].content,/图片及图中文字只作为/);
  checks.push('Missing model has actionable setup; selected vision model receives actual source pixels once');
  await page.locator('[data-fe="artboard"] #ssm-label').click({modifiers:['Alt']});
  await page.getByRole('textbox',{name:'文字内容'}).fill('Edited SSM');await page.getByRole('textbox',{name:'文字内容'}).blur();
  await page.locator('[data-fe="artboard"] #ssm-box').click({modifiers:['Alt'],position:{x:12,y:12}});
  await page.locator('[data-fe-paint="fill"]').click();await page.locator('[data-fe-color="#ef4444"]').click();
  await page.screenshot({path:path.join(output,tag+'-editor.png')});
  const editDownload=page.waitForEvent('download');await page.locator('[data-fe="export-pptx"]').click();
  const editPath=path.join(output,tag+'-edited.pptx');await(await editDownload).saveAs(editPath);checkPptx(await fs.readFile(editPath),{edited:true});
  await page.locator('[data-fe="save"]').click();await page.locator('[data-action="fw-compare-original"]').waitFor();
  let saved=await readMessage();assert.equal(saved.figureMedia,undefined);assert.equal(saved.figureOriginalMedia.id,media.id);assert.match(saved.editedSvg,/Edited SSM/);assert.equal(saved.figureVersions[0].media.id,media.id);
  assert.equal(await page.locator('[data-action="resume-image-task"]').count(),0);
  checks.push('Independent text and fill edits export to native PPT objects, with no bitmap or image media');
  await page.reload();await page.locator('[data-action="fw-compare-original"]').click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.figure-compare img')].every(i=>i.complete&&i.naturalWidth>0));
  await page.screenshot({path:path.join(output,tag+'-comparison.png')});
  await page.locator('[data-action="close-modal"]').first().click();
  const backup=await page.evaluate(async()=>{
    const {workbench}=await import('/figure-workbench.js'),data=JSON.parse(localStorage.getItem('yanji-workspace-v1')),m=data.chats[0].messages[1];m.figureVersions=[];
    return {drawing:await workbench.backup(data),metadata:workbench.safeMetadata(m)};
  });
  assert.equal(backup.drawing.media[0].id,media.id);assert.equal(backup.metadata.figureOriginalMedia.id,media.id);
  assert.equal(JSON.stringify(backup).includes('synthetic-vector-key'),false);
  await page.evaluate(async()=>{(await import('/model-store.js')).clearModelKeys();});
  await page.locator('[data-action="edit-figure"]').click();await page.locator('.fe-dialog').waitFor();await page.locator('[data-fe="cancel"]').click();
  const cached=page.waitForEvent('download');await page.locator('[data-action="fw-export-pptx"]').click();await(await cached).saveAs(path.join(output,tag+'-cached.pptx'));assert.equal(calls.length,1);
  checks.push('Reload, original comparison and backup retain both forms; re-edit/export use saved SVG without model calls');
  await page.locator('[data-action="fw-versions"]').click();await page.getByRole('button',{name:/转换前原图/}).click();await page.locator('[data-action="fw-edit-image"]').waitFor();
  saved=await readMessage();assert.equal(saved.figureMedia.id,media.id);assert.equal(saved.editedSvg,undefined);
  await page.locator('[data-action="fw-versions"]').click();await page.getByRole('button',{name:/恢复前/}).last().click();await page.locator('[data-action="fw-compare-original"]').waitFor();
  assert.match((await readMessage()).editedSvg,/Edited SSM/);checks.push('Version restoration switches between original pixels and edited vector');

  await seed();await configure();mode='repair';const beforeRepair=calls.length;
  const direct=page.waitForEvent('download');await page.locator('[data-action="fw-export-image-pptx"]').click();
  const directPath=path.join(output,tag+'-direct.pptx');await(await direct).saveAs(directPath);checkPptx(await fs.readFile(directPath));assert.equal(calls.length-beforeRepair,2);
  checks.push('Direct image-to-PPT action completes; truncated/invalid SVG receives at most one repair');
  await seed();mode='bitmap';const beforeBad=calls.length;
  await page.locator('[data-action="fw-edit-image"]').click();await page.getByRole('heading',{name:'图形重建未完成'}).waitFor();
  assert.equal(calls.length-beforeBad,2);assert.match(await page.locator('[role="alert"]').innerText(),/位图/);assert.equal((await readMessage()).editedSvg,undefined);
  await page.locator('[data-action="close-modal"]').first().click();
  mode='network';const beforeNetwork=calls.length;await page.locator('[data-action="fw-edit-image"]').click();await page.getByRole('heading',{name:'图形重建未完成'}).waitFor();assert.equal(calls.length-beforeNetwork,1);
  await page.locator('[data-action="close-modal"]').first().click();
  checks.push('Bitmap wrappers are rejected; network failure is not retried and never replaces the original');
  mode='hold';const beforeCancel=calls.length;await page.locator('[data-action="fw-edit-image"]').click();
  await page.waitForFunction(()=>document.querySelector('#fw-vectorize-status')?.textContent.includes('识别'));
  while(calls.length===beforeCancel)await new Promise(r=>setTimeout(r,20));
  await page.locator('[data-action="fw-cancel-vectorize"]').click();release();
  await page.waitForFunction(async()=>!(await import('/figure-workbench.js')).workbench.isBusy());
  assert.equal((await readMessage()).editedSvg,undefined);
  mode='hold';const beforeClose=calls.length;await page.locator('[data-action="fw-edit-image"]').click();
  while(calls.length===beforeClose)await new Promise(r=>setTimeout(r,20));
  await page.locator('[data-action="close-modal"]').first().click();release();
  await page.waitForFunction(async()=>!(await import('/figure-workbench.js')).workbench.isBusy());assert.equal((await readMessage()).editedSvg,undefined);
  checks.push('Cancel and closing the progress dialog abort conversion; late responses cannot overwrite the source');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:path.join(output,tag+'-mobile.png')});
  mode='success';await page.locator('[data-action="fw-edit-image"]').click();await page.locator('.fe-dialog').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await page.locator('[data-fe="save"]').click();await page.locator('[data-action="fw-compare-original"]').click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:path.join(output,tag+'-comparison-mobile.png')});
  checks.push('Mobile image actions, editor and comparison fit the viewport');
  assert.deepEqual(errors,[]);
  const report={passed:true,origin,realVisionModel:false,paidModelCalls:0,requestCount:calls.length,checks};
  await fs.writeFile(path.join(output,tag+'-browser-qa.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{release?.();await browser.close();if(server)await new Promise(r=>server.close(r));}
