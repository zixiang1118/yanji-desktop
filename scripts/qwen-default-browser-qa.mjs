import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createBailianImageHandler} from '../server/bailian-images.mjs';

const origin=process.argv[2]||'http://127.0.0.1:8787';
const output=process.argv[3]||'../../outputs/figure-default-browser-qa';
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
const calls=[],chatCalls=[],taskReads=[],errors=[],unexpected=[];
const chatModel='fixture-chat';
const lineQuestion='帮我画折线图：第 1 天 4.5，第 2 天 6，第 3 天 5.5。';
const actualDataQuestion='请用实测数据画一张折线图。';
const requestData='请提供日期与对应数值，可以直接把表格贴在这里。';
const pastedRows='1,4.5\n2,6\n3,5.5';
const chartSvg='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><path d="M45 20V160H285" fill="none" stroke="#344054"/><polyline points="75,115 165,45 255,70" fill="none" stroke="#2563eb" stroke-width="3"/><text x="75" y="184">第 1 天</text><text x="165" y="184">第 2 天</text><text x="255" y="184">第 3 天</text></svg>';
const illustrationSvg='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect x="40" y="30" width="240" height="140" rx="16" fill="#edf7f2"/><circle cx="112" cy="95" r="28" fill="#007f73"/><text x="155" y="102" fill="#132c2b">样本</text></svg>';
const fencedSvg=svg=>'```svg\n'+svg+'\n```';
const asset='https://dashscope-result-sz.oss-cn-shenzhen.aliyuncs.com/fixture.png?Signature=mock';
let fixture,fail=false;
const relay=createBailianImageHandler({fetchImpl:async(url,options)=>{
  if(url===asset){assert.equal(options.headers.Authorization,undefined);return new Response(fixture,{headers:{'Content-Type':'image/png'}});}
  assert.equal(options.headers.Authorization,'Bearer synthetic-qwen-default-key');
  if(url.endsWith('/models'))return Response.json({data:[{id:'qwen-image-3.0-pro'}]});
  if(url.includes('/api/v1/tasks/')){
    const id=new URL(url).pathname.split('/').at(-1);
    assert.ok(calls.some(call=>call.id===id));taskReads.push(id);
    return Response.json({output:{task_id:id,task_status:'SUCCEEDED',choices:[{message:{content:[{image:asset}]}}]}});
  }
  const id='qa-image-task-'+(calls.length+1);
  const body=await new Response(options.body).json();
  calls.push({id,url,body});
  return Response.json(fail?{code:'InvalidApiKey',message:'Invalid API key'}:{output:{task_id:id,task_status:'PENDING'}},{status:fail?401:200});
}});
page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{localStorage.setItem('yanji-knowledge-scope','off');});
await page.route('**/api/account/session',route=>route.fulfill({json:{user:null,teams:[]}}));
await page.route('**/*.aliyuncs.com/**',async route=>{unexpected.push('direct Alibaba');await route.abort();});
await page.route('https://chat-qa.invalid/v1/chat/completions',async route=>{
  const request=route.request(),headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, content-type'};
  if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return;}
  const body=request.postDataJSON();chatCalls.push(body);
  assert.equal(body.model,chatModel);
  assert.equal((await request.allHeaders()).authorization,'Bearer synthetic-chat-key');
  const system=String(body.messages[0]?.content),lastUser=String(body.messages.findLast(message=>message.role==='user')?.content);
  let content;
  if(system.includes('skillIds'))content='{"skillIds":[]}';
  else if(lastUser.includes('先规划本图'))content='{"ready":true,"title":"样本","entities":[],"relations":[],"missing":[],"layout":"横向"}';
  else if(lastUser.includes(actualDataQuestion))content=requestData;
  else content=fencedSvg(lastUser.includes(lineQuestion)||lastUser.includes(pastedRows)?chartSvg:illustrationSvg);
  await route.fulfill({headers,json:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}});
});
await page.route('**/api/images/qwen**',async route=>{
  const r=route.request();const response=await relay(new Request(r.url(),{method:r.method(),headers:await r.allHeaders(),body:r.postData()}));
  await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
});
const submit=async text=>{await page.locator('#question').fill(text);await page.locator('#question').press('Enter');};
const waitImages=async n=>{await page.waitForFunction(n=>document.querySelectorAll('[data-action="fw-download-media"]').length===n,n);};
const openService=async()=>{await page.locator('#composer-tools').click();await page.locator('[data-picker-value="fw-menu"]').click();await page.locator('[data-action="fw-service"]').click();};
const dismissAuth=async()=>{await page.locator('.team-auth-branded [data-action="close-modal"]').click();};
async function assertChatFigure(question,svg,kind){
  const start=chatCalls.length,imageStart=calls.length;
  await submit(question);
  await page.waitForFunction(({svg,kind})=>{
    const workspace=JSON.parse(localStorage.getItem('yanji-workspace-v1'));
    const message=workspace.chats.find(chat=>chat.id===workspace.currentChat)?.messages.at(-1);
    return message?.status==='complete'&&message.text.includes(svg)&&(!kind||message.figureTask?.kind===kind);
  },{svg,kind});
  const output=page.locator('.chat-message .figure-output img').last();
  await output.waitFor();
  await output.evaluate(img=>img.decode());
  assert.match(await page.locator('.reply-model').last().innerText(),/浏览器测试对话模型/);
  assert.equal(await page.locator('#fw-service-form, #fw-chart-form').count(),0);
  assert.equal(calls.length,imageStart);
  const finalCall=chatCalls.slice(start).at(-1);
  assert.equal(finalCall?.model,chatModel);
  return finalCall;
}
try {
  await page.goto(origin);await page.locator('#question').waitFor();await dismissAuth();
  await page.evaluate(async model=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'qa-chat',name:'浏览器测试对话模型',model,baseUrl:'https://chat-qa.invalid/v1'},'synthetic-chat-key');
  },chatModel);
  fixture=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=96;const x=c.getContext('2d');x.fillStyle='#e8eef7';x.fillRect(0,0,128,96);x.fillStyle='#365c9a';x.fillRect(20,20,88,56);return c.toDataURL('image/png').split(',')[1];}),'base64');
  const question='绘制科研流程图：输入样本 → 预处理 → 特征提取 → 结果分析。';
  await assertChatFigure('帮我生成一张科研图片，画一份样本的插图。',illustrationSvg);
  const chartCall=await assertChatFigure(lineQuestion,chartSvg,'chart');
  assert.ok(chartCall.messages.some(message=>message.role==='user'&&String(message.content).includes(lineQuestion)));
  assert.match(chartCall.messages[0].content,/本轮图表要求/);
  await page.screenshot({path:output+'/conversation-figures.png'});
  await page.locator('[data-action="new-chat"]').first().click();
  await submit(actualDataQuestion);
  await page.waitForFunction(text=>{
    const workspace=JSON.parse(localStorage.getItem('yanji-workspace-v1'));
    const message=workspace.chats.find(chat=>chat.id===workspace.currentChat)?.messages.at(-1);
    return message?.status==='complete'&&message.text===text&&message.figureTask?.kind==='chart'&&message.figureTask.needsInput;
  },requestData);
  assert.equal(await page.locator('#fw-chart-form').count(),0);
  assert.equal(await page.locator('.figure-output').count(),0);
  const pastedCall=await assertChatFigure(pastedRows,chartSvg,'chart');
  assert.match(pastedCall.messages[0].content,/本轮图表要求/);
  const requests=pastedCall.messages.filter(message=>message.role==='user').map(message=>String(message.content));
  assert.ok(requests.some(text=>text.includes(actualDataQuestion)));
  assert.match(requests.at(-1),/^1,4\.5\n2,6\n3,5\.5/);

  await openService();
  assert.equal(await page.locator('[name="enabled"]').isChecked(),false);
  await page.locator('[data-action="fw-qwen-preset"]').click();
  await page.locator('[name="enabled"]').check();
  assert.equal(await page.locator('[name="model"]').inputValue(),'qwen-image-3.0-pro');
  assert.equal(calls.length,0);
  await page.getByRole('button',{name:'保存配置',exact:true}).click();
  await assertChatFigure('请画一张样本插图，突出样本主体。',illustrationSvg);
  await openService();
  assert.equal(await page.locator('[name="enabled"]').isChecked(),true);
  await page.locator('[name="apiKey"]').fill('synthetic-qwen-default-key');
  await page.locator('[data-action="fw-check-bailian"]').click();
  await page.locator('#fw-connection-status').filter({hasText:'Key 验证通过'}).waitFor();
  assert.equal(calls.length,0);
  await page.getByRole('button',{name:'保存配置',exact:true}).click();
  await page.evaluate(async()=>{(await import('/figure-workbench.js')).workbench.setBrief({required:'输入样本、预处理、特征提取、结果分析',preserve:'保留模块名称和箭头方向',style:'白底蓝灰配色',language:'zh',ratio:'landscape'});});
  await submit(question);await waitImages(1);
  assert.equal(calls.length,1);assert.equal(calls[0].body.model,'qwen-image-3.0-pro');
  assert.match(calls[0].url,/\/image-generation\/generation$/);
  assert.equal(calls[0].body.parameters.size,'2560*1440');
  const prompt=calls[0].body.input.messages[0].content.find(p=>p.text).text;
  for(const expected of [question,'输入样本、预处理、特征提取、结果分析','保留模块名称和箭头方向','白底蓝灰配色'])assert.ok(prompt.includes(expected),expected);
  assert.match(await page.locator('.reply-model').last().innerText(),/图片模型 · qwen-image-3\.0-pro/);
  const originalId=await page.locator('[data-action="fw-download-media"]').last().getAttribute('data-id');
  await page.reload();await page.locator('#question').waitFor();await dismissAuth();
  await page.locator('[data-action="fw-revise"]').last().click();
  await page.locator('[name="instruction"]').fill('把这张图的输入模块改成绿色，保留标签及箭头方向。');
  await page.getByRole('button',{name:'带入对话修改',exact:true}).click();
  await page.locator('#question').press('Enter');await waitImages(2);
  assert.equal(calls.length,2);
  const edited=calls[1].body.input.messages[0].content;
  assert.match(edited[0].image,/^data:image\/png;base64,/);
  assert.match(edited.find(p=>p.text).text,/附图1是待修改原图/);
  assert.match(await page.locator('.reply-model').last().innerText(),/图片模型 · qwen-image-3\.0-pro/);
  await page.locator('#fw-reference-files').setInputFiles({name:'research-reference.png',mimeType:'image/png',buffer:fixture});
  await page.locator('[data-reference-index="0"]').waitFor();
  await page.locator('[data-reference-index="0"]').selectOption('content');
  await submit('生成科研架构图：参考图作为内容依据，展示输入、处理、输出三个模块。');await waitImages(3);
  assert.equal(calls.length,3);
  assert.match(calls[2].body.input.messages[0].content[0].image,/^data:image\/png;base64,/);
  assert.match(calls[2].body.input.messages[0].content.find(p=>p.text).text,/内容依据/);
  await page.waitForFunction(()=>[...document.querySelectorAll('.figure-raster img')].every(img=>img.complete&&img.naturalWidth>0));
  await page.screenshot({path:output+'/generated-flow.png'});
  fail=true;await submit('绘制科研机制图：输入经过处理得到输出。');
  await page.locator('.chat-error').filter({hasText:'已连接百炼'}).waitFor();
  assert.equal(calls.length,4);assert.match(await page.locator('.reply-model').last().innerText(),/qwen-image-3\.0-pro/);
  assert.deepEqual(taskReads,calls.slice(0,3).map(call=>call.id));
  const details=await page.evaluate(async id=>{const m=await import('/drawing-services.js');return {exists:!!(await m.getFigureMedia(id))?.blob,backup:JSON.stringify(await m.exportFigureMedia([id])),local:JSON.stringify(localStorage)};},originalId);
  assert.equal(details.exists,true);
  assert.equal(details.backup.includes('synthetic-qwen-default-key'),false);
  assert.equal(details.local.includes('synthetic-qwen-default-key'),false);
  await page.setViewportSize({width:390,height:844});
  await openService();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:output+'/mobile-settings.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  const report={passed:true,origin,checks:['default image and line chart render SVG through the selected conversation model','inline chart values reach the model','request missing measurements in chat and draw from pasted rows on the next turn','no settings or CSV popup','enabled image service without a session key falls back to the conversation model','explicit Qwen setup and connection check','brief requirements in image prompt','image revision with original pixels','content reference pixels','no retry on provider error','session-only key and local originals','mobile layout'],realProvider:false,billableImageGenerated:false};
  await fs.writeFile(output+(origin.startsWith('http:')?'/local-browser-qa.json':'/production-browser-qa.json'),JSON.stringify(report,null,2));
  console.log('Default conversation figure and optional Qwen browser QA passed (mocked providers).');
} catch(error) {
  console.log('QA diagnostics:',await page.locator('#main').innerText(), 'chat requests:',chatCalls.length,'image requests:',calls.length,'page errors:',errors);
  throw error;
} finally {await browser.close();}
