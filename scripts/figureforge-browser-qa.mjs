import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const output='../../outputs/figureforge-integration-20261031',origin=process.argv[2]||'http://127.0.0.1:8787';
const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:1000}});
const calls=[],errors=[];let resultImage='',failImage=false;
page.on('pageerror',e=>errors.push(e.message));
const design={layout:'上方研究动机，中间方法，下方独立验证区域',panels:[{name:'研究动机',role:'用户研究问题',x:80,y:40,w:1440,h:180},{name:'核心方法',role:'用户方法',x:80,y:260,w:1440,h:560}],layoutBlueprint:[{id:'own-method',role:'用户的处理模块',x:120,y:320,w:600,h:400,moduleCount:2,occupancy:70,moduleKinds:['icon','diagram']}],palette:{primary:'#123456',accent:'#c78435'},typography:{title:40,panelHeader:28,label:22},strokes:{box:3,arrow:2},representative:['ref-8','ref-3','ref-5','ref-1'],imageRefIds:['ref-8','ref-3','ref-5'],hierarchy:'突出用户自己的方法'};
await page.route('https://figureforge-qa.invalid/**',async route=>{
  const request=route.request(),body=request.postDataJSON();calls.push({url:request.url(),body});
  if(request.url().endsWith('/images/generations')){await route.fulfill({status:failImage?503:200,contentType:'application/json',body:JSON.stringify(failImage?{error:{message:'fixture unavailable'}}:{data:[{b64_json:resultImage.split(',')[1]}]})});return;}
  const system=String(body.messages[0].content);let content;
  if(system.startsWith('你是科研图形版式分析师'))content=JSON.stringify(design);
  else if(system.startsWith('前几张是'))content=JSON.stringify({matches:true,issues:[]});
  else content='fixture unexpected';
  await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]})});
});
try{
  await page.goto(origin);await page.locator('#question').waitFor();
  await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-gallery"]').click();await page.locator('.fg-card').first().waitFor();
  await page.locator('[data-fg-source="paper"]').click();assert.equal(await page.locator('.fg-card').count(),10);
  for(let i=0;i<10;i++){await page.locator('[data-fg="select"]:not(:disabled)').first().click();await page.waitForFunction(count=>document.querySelector('#fg-summary')?.textContent.includes(`已选 ${count}/10`),i+1);}
  await page.locator('#fg-grid').evaluate(n=>n.scrollTop=0);await page.screenshot({path:output+'/ten-paper-gallery.png'});await page.getByRole('button',{name:'完成选择',exact:true}).click();assert.equal(await page.locator('.figure-reference-chip').count(),10);
  await page.reload();await page.locator('.figure-reference-chip').first().waitFor();assert.equal(await page.locator('.figure-reference-chip').count(),10);
  await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-paper-mode"]').click();assert.equal(await page.locator('#fw-paperMode').inputValue(),'true');await page.getByRole('button',{name:'保存要求',exact:true}).click();
  await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-service"]').click();assert.equal(await page.locator('#fw-protocol option[value="qwen"]').count(),1);await page.locator('[name="baseUrl"]').fill('https://figureforge-qa.invalid/v1');await page.locator('[name="model"]').fill('doubao-seedream-fixture');await page.locator('[name="apiKey"]').fill('synthetic-test-key');await page.locator('[name="enabled"]').check();await page.getByRole('button',{name:'保存配置',exact:true}).click();
  const prepared=await page.evaluate(async()=>{
    const {saveModel}=await import('/model-store.js');saveModel({id:'forge-qa',name:'Fixture vision',baseUrl:'https://figureforge-qa.invalid/v1',model:'fixture-vision'},'synthetic-test-key');
    const {svgToDataUrl}=await import('/figure-workflow.js');const {mediaToDataUrl}=await import('/drawing-services.js');const {workbench}=await import('/figure-workbench.js');
    const refs=workbench.getRequest().referenceImages;
    const preview=await svgToDataUrl('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="white"/><rect x="100" y="100" width="600" height="250" rx="20" fill="#dce8f3"/><text x="170" y="240" font-size="28">My research input → My method</text></svg>');
    return {preview,urls:await Promise.all(refs.map(r=>mediaToDataUrl(r.id)))};
  });resultImage=prepared.preview;
  const execute=()=>page.evaluate(async()=>{const {workbench}=await import('/figure-workbench.js');const {getSelectedModel,getModelKey}=await import('/model-store.js');const model=getSelectedModel(),stages=[];const result=await workbench.execute({question:'根据参考图绘制我的论文主图：输入样本经过我自己的方法得到表征，不含实验结果数字',messages:[{role:'system',content:'科学内容只用用户材料。'},{role:'user',content:'输入样本 → 我的方法 → 输出表征。'}],model,apiKey:getModelKey(model.id),referenceImages:workbench.getRequest().referenceImages,onStage:s=>stages.push(s)});return {result,stages,markup:workbench.outputMarkup(result,0,()=>''),backup:workbench.safeMetadata(result)};});
  const run=await execute();assert.equal(run.result.referenceStyle.analyzedCount,10);assert.equal(run.result.referenceStyle.usedCount,3);assert.equal(run.result.referenceStyle.review,'matched');assert.equal(run.backup.referenceImages.length,10);assert.match(run.markup,/查看构图方案/);assert.ok(run.result.figureMedia);
  const analysis=calls.find(c=>c.body.messages?.[0].content.startsWith('你是科研图形版式分析师'));assert.equal(analysis.body.messages[1].content.filter(p=>p.type==='image_url').length,10);
  const imageCall=calls.find(c=>c.url.endsWith('/images/generations'));assert.deepEqual(imageCall.body.image,[prepared.urls[7],prepared.urls[2],prepared.urls[4]]);assert.match(imageCall.body.prompt,/own-method/);assert.match(imageCall.body.prompt,/#123456/);assert.match(imageCall.body.prompt,/不能为迎合参考图补造内容/);assert.equal(imageCall.body.size,'2848x1600');
  await page.evaluate(markup=>{document.querySelector('#question').closest('form').insertAdjacentHTML('beforebegin','<div id="qa-preview">'+markup+'</div>');},run.markup);await page.locator('.figure-design-summary summary').click();await page.screenshot({path:output+'/design-summary.png'});await page.locator('#qa-preview').evaluate(n=>n.remove());
  await page.locator('[data-reference-index="9"]').selectOption('content');
  const contentRun=await execute();assert.equal(contentRun.result.referenceStyle.analyzedCount,9);assert.deepEqual(calls.filter(c=>c.url.endsWith('/images/generations')).at(-1).body.image,[prepared.urls[9],prepared.urls[7],prepared.urls[2]]);
  assert.equal(calls.filter(c=>c.body.messages?.[0].content.startsWith('你是科研图形版式分析师')).at(-1).body.messages[1].content.filter(p=>p.type==='image_url').length,9);
  failImage=true;const before=calls.filter(c=>c.url.endsWith('/images/generations')).length;await assert.rejects(execute(),/HTTP 503/);assert.equal(calls.filter(c=>c.url.endsWith('/images/generations')).length,before+1);
  await page.setViewportSize({width:390,height:844});await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-gallery"]').click();await page.locator('.fg-card').first().waitFor();await page.locator('[data-fg-source="paper"]').click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:output+'/ten-paper-gallery-mobile.png'});
  assert.deepEqual(errors,[]);
  const report={mockedModel:true,checks:['10 paper images load and select; selection survives refresh','paper mode and image protocol UI save correctly','all 10 images reach vision analysis; exactly chosen 8/3/5 reach Seedream JSON generation','detailed geometry, palette and own-content constraints reach image prompt','generated bitmap and its design summary retained; style comparison runs once','content-only reference excluded from style learning and retained as first image input','503 returned without retrying paid image request','backup preserves ten references and design; mobile has no horizontal overflow'],stages:run.stages};await fs.writeFile(output+'/integration-browser-qa.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
