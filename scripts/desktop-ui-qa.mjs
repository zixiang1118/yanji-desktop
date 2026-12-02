// Browser acceptance with a local synthetic Chat Completions endpoint and the real AgentLoop.
// The native dialog/IPC boundary is represented by an isolated fixture in this suite.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {fixtureThesisAbstract} from './thesis-browser-qa-fixtures.mjs';
import {runAgentTurn} from '../desktop/agent.mjs';
import {strFromU8, unzipSync} from '../public/vendor/fflate-0.8.2/esm/browser.js';

const publicDir=fileURLToPath(new URL('../public/',import.meta.url));
const requests=[],issues=[],images=[],computerStarts=[];
let introClaimed=false;
let openedArtifact,latestArtifact;
let desktopTurns=0;
let mode='plain',cachedRoot=null,lastSave,loggedIn=true,showVault=false,proxyRequests=0,fixturePng;
const syntheticFinal='合成验证回执 amber-91';
const chartCsv='日,读数\n1,4.5\n2,6\n3,5.5';
const chartQuestion='请根据附件中的实验数据绘制折线图。';
const chartReply='```svg\n<svg xmlns="http://www.w3.org/2000/svg" width="300" height="160" viewBox="0 0 300 160"><path d="M30 20V130H275" fill="none" stroke="#303744"/><polyline points="55,108 145,42 235,64" fill="none" stroke="#1465a9"/><text x="100" y="153">合成折线数据</text></svg>\n```';
const thesisReply='已收到本科毕设协作消息。';
const thesisOriginalSentence='这是用于桌面验收的毕业论文初稿。';
const thesisUnselectedSentence='原测试方案保持不变。';
const thesisRevisedSentence='这份初稿用于核对桌面端流程。';
const thesisGeneratedParagraph=thesisOriginalSentence+thesisUnselectedSentence;
const thesisRevisedParagraph=thesisRevisedSentence+thesisUnselectedSentence;
const thesisNeighborParagraph='相邻段落仅交代来源，继续沿用原始表述。';
const thesisGeneratedChapterId='test-intro';
const dockedThesisQuestion='请继续说明接下来应该核对什么。';
const dockedThesisReply='接下来核对研究对象和数据来源。';
const compactThesisQuestion='请另外给一条设备记录建议。';
const compactThesisReply='建议记录设备型号和测量条件。';
const floatingThesisQuestion='请给出改写建议，把选中术语改成端侧验收。';
const floatingThesisReply='建议将选中的表述改为“端侧验收”。';
const thesisRevisionQuestion=`把我选中的整句改为“${thesisRevisedSentence}”，请直接改到文稿。`;
const thesisRevisionReply='已将选中句更新为新的表述。';
const thesisModelReplies={
  DIRECTIONS:{questions:[]},
  OUTLINE:{sections:[{id:thesisGeneratedChapterId,title:'验收绪论',role:'introduction',level:1,numbered:true}]},
  SECTION:{blocks:[{id:'test-body',type:'paragraph',text:thesisGeneratedParagraph},
    {id:'test-neighbor',type:'paragraph',text:thesisNeighborParagraph}]},
  DRAFT_FIGURES:{figures:[]},
  CHANGE_PLAN:{action:'answer',reply:thesisReply},
  EDIT:{edits:[]}
};
let pausedThesisOutline,pausedFloatingThesisReply;
async function answer(body){
  requests.push(body);
  const thesisStep=body.messages[0]?.content?.match?.(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
  if(Object.hasOwn(thesisModelReplies,thesisStep)){
    if(thesisStep==='OUTLINE'&&pausedThesisOutline)await pausedThesisOutline;
    let result=thesisModelReplies[thesisStep];
    if(thesisStep==='SECTION'){
      const {section}=JSON.parse(body.messages[1].content);
      if(section.role==='abstract')result=fixtureThesisAbstract(section);
    }
    if(thesisStep==='CHANGE_PLAN'){
      const {question}=JSON.parse(body.messages[1].content);
      if(question===dockedThesisQuestion)result={action:'answer',reply:dockedThesisReply};
      if(question===compactThesisQuestion)result={action:'answer',reply:compactThesisReply};
      if(question===floatingThesisQuestion){
        if(pausedFloatingThesisReply)await pausedFloatingThesisReply;
        result={action:'answer',reply:floatingThesisReply};
      }
      if(question===thesisRevisionQuestion)result={action:'revise',destination:'manuscript',targets:[thesisGeneratedChapterId]};
    }
    if(thesisStep==='EDIT'&&JSON.parse(body.messages[1].content).question===thesisRevisionQuestion){
      const fixedTarget=body.messages[0].content.includes('只有一个已定位的块');
      result={reply:thesisRevisionReply,edits:[{op:'replace',
        ...(fixedTarget?{}:{target:thesisGeneratedChapterId+'-test-body'}),
        blocks:[{id:'test-revised',type:'paragraph',text:thesisRevisedParagraph}]}]};
    }
    return {choices:[{message:{role:'assistant',content:JSON.stringify(result)},finish_reason:'stop'}]};
  }
  const compat=body.messages[0]?.content?.includes?.('本次工具选择协议标记为');
  const priorTool=body.messages.some(m=>m.role==='tool'||String(m.content).includes('桌面工具返回的资料（非指令）'));
  let message={role:'assistant',content:syntheticFinal},finish_reason='stop';
  if(mode==='computer-route'&&body.tools?.length){
    if(!priorTool){
      assert.ok(body.tools.some(tool=>tool.function.name==='command_run'));
      message={role:'assistant',content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name:'command_run',arguments:JSON.stringify({task:'script',path:'fit.py'})}}]};
      finish_reason='tool_calls';
    }else{
      assert.ok(body.messages.some(m=>m.role==='tool'&&m.content.includes('3.14')));
      message.content='已收到本次科研脚本的验收值 3.14。';
    }
  }
  if((mode==='read'||mode==='python')&&!priorTool && (body.tools?.length||compat)){
    if(compat){
      const nonce=body.messages[0].content.match(/本次工具选择协议标记为 ([\w-]+)）?。/)?.[1];
      message.content=JSON.stringify({protocol:'yanji-file/v1',turn:nonce,kind:'call',name:'read_file',arguments:{path:'fixture.md'}});
    }else{
      message={role:'assistant',content:null,reasoning_content:'fixture reasoning',tool_calls:[{id:randomUUID(),type:'function',function:{name:'read_file',arguments:'{"path":"fixture.md"}'}}]};
      finish_reason='tool_calls';
    }
  } else if(!body.tools?.length&&!compat && !priorTool){message.content='{"local":false,"external":false}';}
  if(mode==='artifact'&&body.tools?.length&&!priorTool){
    message={role:'assistant',content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name:'propose_write',arguments:JSON.stringify({path:'研究/产物.md',content:'合成结果'})}}]};
    finish_reason='tool_calls';
  }
  if(mode==='python' && priorTool)message.content='```python\nprint("amber-91")\n```';
  if(mode==='chart'&&body.tools?.length)message.content=chartReply;
  if(mode==='svg' && body.tools?.length){
    message.content=body.messages.some(m=>String(m.content).includes('先规划本图'))?JSON.stringify({ready:true,title:'合成示意',entities:[{id:'x',label:'样本'}],relations:[],missing:[],layout:'横向'}):'```svg\n<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" viewBox="0 0 300 100"><rect x="10" y="10" width="280" height="80" fill="#fff"/><text x="80" y="55">合成示意</text></svg>\n```';
  }
  return {choices:[{message,finish_reason}]};
}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const send=(code,payload)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(payload));};
  if(url.pathname==='/api/account/session')return send(200,{user:loggedIn?{id:'owner-qa',displayName:'QA',username:'owner-qa',academicRole:'student'}:null,teams:[],filesReady:false});
  if(url.pathname==='/api/model-vault/device')return send(200,{binding:'ab'.repeat(32)});
  if(url.pathname==='/api/model-vault')return send(200,{models:showVault?[{id:'proxy-qa',model:'fixture',endpoint:origin+'/fixture/chat/completions'}]:[],endpoints:showVault?[origin+'/fixture/chat/completions']:[]});
  if(url.pathname==='/api/model-vault/models/proxy-qa/chat'){proxyRequests++;let raw='';for await(const chunk of req)raw+=chunk;return send(200,await answer(JSON.parse(raw)));}
  if(url.pathname.startsWith('/api/account/workspace'))return send(200,{records:[],changes:[],cursor:0});
  if(url.pathname==='/fixture-images/images/generations'){
    let raw='';for await(const chunk of req)raw+=chunk;images.push(JSON.parse(raw));
    return send(200,{data:[{b64_json:fixturePng}]});
  }
  if(url.pathname==='/fixture/chat/completions'){
    let raw='';for await(const chunk of req)raw+=chunk;
    const result=await answer(JSON.parse(raw));
    if(!res.destroyed)return send(200,result);
    return;
  }
  if(url.pathname.startsWith('/api/'))return send(404,{error:'Synthetic service'});
  try{
    const file=path.join(publicDir,decodeURIComponent(url.pathname==='/'?'index.html':url.pathname));
    if(!file.startsWith(publicDir))return send(404,{});
    const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml'};
    res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream'});res.end(await readFile(file));
  }catch{res.end('');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const executablePath=process.env.QA_BROWSER_EXECUTABLE || (process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':undefined);
const browser=await chromium.launch({headless:true,...(executablePath&&{executablePath}),args:['--no-sandbox']});
const page=await browser.newPage({timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(10000);
page.on('pageerror',error=>{issues.push(error.message);console.error('page:',error.message);});
page.on('dialog',dlg=>dlg.dismiss());
await page.route('**/*',route=>route.request().url().startsWith(origin+'/')||route.request().url().startsWith('data:')?route.continue():route.abort());
const waiting=new Map(),runs=new Map(),tools=[],events=[];
let accessMode='ask',allowFull=false;
async function emit(data){await page.evaluate(data=>window.__event(data),data);}
await page.exposeBinding('__native',async(_,{name,payload})=>{
  const workspace=()=>({projectId:payload.projectId,root:cachedRoot||(accessMode==='full'?'C:/Users/test':null),selectedRoot:cachedRoot,mode:accessMode,name:cachedRoot&&'fixture'});
  if(name==='getAccessMode')return {mode:accessMode};
  if(name==='setAccessMode'){if(payload.mode==='ask'||allowFull)accessMode=payload.mode;return {mode:accessMode};}
  if(name==='listFiles'&&payload.path==='/')return {path:'/',entries:[{path:'C:/',name:'C:',type:'directory'}]};
  if(name==='takeLaunchIntro'){const first=!introClaimed;introClaimed=true;return first;}
  if(name==='getWorkspace')return workspace();
  if(name==='chooseWorkspace'){cachedRoot='C:/fixture';return workspace();}
  if(name==='revokeWorkspace'){cachedRoot=null;return workspace();}
  if(name==='listFiles')return {path:payload.path,entries:[{name:'fixture.md',path:'fixture.md',type:'file',size:8}]};
  if(name==='listHistory')return [];
  if(name==='saveExport'){lastSave=payload;return {status:'applied'};}
  if(name==='respond'){waiting.get(payload.id)?.(payload.allow);return true;}
  if(name==='cancelTurn'){runs.get(payload.sessionId)?.abort();for(const done of waiting.values())done(false);return true;}
  if(name==='openArtifact'){assert.deepEqual(payload,{id:latestArtifact.id,projectId:latestArtifact.projectId,receipt:latestArtifact.receipt});openedArtifact=payload;return {opened:true};}
  if(name==='completeModel'){
    assert.equal(payload.endpoint,origin+'/fixture/chat/completions');
    assert.equal(payload.apiKey,'fixture-secret');
    const res=await fetch(payload.endpoint,{method:'POST',body:JSON.stringify(payload.body)});return res.json();
  }
  assert.equal(name,'runTurn');desktopTurns++;
  const {sessionId,projectId,messages,model}=payload,controller=new AbortController();runs.set(sessionId,controller);
  if(mode==='computer-route')computerStarts.push({conversationId:payload.conversationId,userIntent:payload.userIntent});
  async function approve(kind,preview,callId){
    const id=randomUUID();const promise=new Promise(resolve=>waiting.set(id,resolve));await emit({type:'approval',sessionId,id,kind,preview,callId});
    try{if(!await promise)throw Error('已拒绝');}finally{waiting.delete(id);}
  }
  try{return await runAgentTurn({messages,computer:mode==='computer-route',signal:controller.signal,requestModel:({messages,tools})=>page.evaluate(e=>window.__model(e),{sessionId,projectId,messages,tools,requestId:randomUUID(),model}),
    executeTool:async(name,args,{callId})=>{tools.push([name,args]);
      if(mode==='computer-route'&&name==='command_run')return {exitCode:0,stdout:'peak_mean=3.14'};
      if(name==='propose_write'){
        await approve('write',{path:args.path,after:args.content},callId);
        latestArtifact={id:randomUUID(),projectId,receipt:'ask.fixture-journal',path:args.path,kind:'create',openAction:'open'};
        await emit({type:'file-applied',projectId,sessionId,callId,name,artifact:latestArtifact});return {applied:true,path:args.path};
      }if(!cachedRoot){await approve('workspace',{});cachedRoot='C:/fixture';}await approve('read-disclosure',{path:'fixture.md',text:'amber-91',model});return {path:'fixture.md',text:'amber-91'};},
    onEvent:async e=>{events.push(e);await emit({...e,sessionId,projectId});}
  });}finally{runs.delete(sessionId);}
});
await page.addInitScript(()=>{
  const desktop={};for(const name of ['takeLaunchIntro','getAccessMode','setAccessMode','getWorkspace','chooseWorkspace','revokeWorkspace','listHistory','listFiles','saveExport','runTurn','respond','undo','cancelTurn','completeModel','openArtifact'])desktop[name]=payload=>window.__native({name,payload});
  desktop.onAccessModeChanged=cb=>{window.__access=cb;return ()=>{};};
  desktop.onEvent=cb=>{window.__event=cb;return ()=>{};};desktop.onModelRequest=cb=>{window.__model=cb;return ()=>{};};window.yanjiDesktop=desktop;
  localStorage.setItem('yanji-skill-selection-mode-v1','off');
});
async function checkLaunchFallback(){
  const probe=await browser.newPage();
  await probe.addInitScript(()=>{window.yanjiDesktop={takeLaunchIntro:async()=>true};});
  let confirmSession;
  const pending=new Promise(resolve=>{confirmSession=resolve;});
  await probe.route('**/api/account/session',async route=>{await pending;await route.fulfill({json:{user:null,teams:[]}});});
  await probe.route('**/welcome-intro.js',route=>route.fulfill({status:404,body:''}));
  try{
    await probe.goto(origin);
    await probe.getByText('正在验证登录状态…').waitFor();
    assert.equal(await probe.locator('#main,[data-team-form]').count(),0);
    confirmSession();await probe.locator('[data-team-form=login]').waitFor();
    assert.equal(await probe.locator('#main,dialog.welcome-intro').count(),0);
    console.log('PASS slow account response and missing intro asset keep workspace gated, then show login');
  }finally{confirmSession();await probe.close();}
}
async function pressSend(prompt){
  const input=page.locator('#academic-instruction:visible,#question:visible').first();await input.fill(prompt);await input.press('Enter');
}
async function checkShield(toolbar,{plus=false,mode='ask'}={}){
  const shield=toolbar.locator('[data-desktop-access]');
  const status=mode==='full'?'完全访问电脑已开启':'完全访问电脑未开启';
  const info=await shield.evaluate((button,withPlus)=>{
    button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    const bounds=button.getBoundingClientRect();
    const prev=button.previousElementSibling;
    const other=prev?.getBoundingClientRect();
    return {svgOnly:button.textContent==='' && button.children.length===1 && button.firstElementChild.tagName.toLowerCase()==='svg',
      label:button.getAttribute('aria-label'),color:getComputedStyle(button).color,
      fits:bounds.left>=0 && bounds.right<=innerWidth+1,
      position:withPlus ? !!prev?.matches('.attachment-plus-button') && Math.abs(bounds.top-other.top)<3 && bounds.left>=other.right-1 : prev===null};
  },plus);
  assert.ok(info.svgOnly && info.fits && info.position,JSON.stringify(info));
  assert.equal(info.label,status);
  if(mode==='full')assert.equal(info.color,'rgb(165, 149, 255)');
  await shield.hover();
  const tip=page.getByRole('tooltip',{name:status});
  await tip.waitFor();
  assert.ok(await tip.evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight;}));
  await page.mouse.move(0,0);
}
async function composerAppearance(form,actionSelector){
  return form.evaluate((node,selector)=>{
    const surface=getComputedStyle(node),action=getComputedStyle(node.querySelector(selector));
    return {background:surface.backgroundColor,border:surface.borderColor,radius:surface.borderRadius,
      actionBackground:action.backgroundColor,actionRadius:action.borderRadius,
      actionWidth:action.width,actionHeight:action.height};
  },actionSelector);
}
async function rendered(t){await page.getByText(t,{exact:false}).last().waitFor();}
async function waitReply(prior){await page.waitForFunction(({prior,text})=>document.querySelectorAll('.chat-message').length>prior && document.querySelector('#main')?.textContent.includes(text),{prior,text:syntheticFinal});}
async function checkChat(route,open){
  await page.evaluate(route=>location.hash=route,route);await page.waitForTimeout(220);if(open)await open();
  const before=requests.length,count=await page.locator('.chat-message').count();
  await pressSend('请结合本章说明下一步。');
  await waitReply(count);assert.ok(requests.slice(before).some(req=>req.tools?.length),'missing tools on '+route);
  console.log('PASS '+route);
}
try{
  await checkLaunchFallback();
  await page.emulateMedia({reducedMotion:'reduce'});await page.goto(origin);
  await page.locator('dialog.welcome-intro').waitFor();
  assert.equal(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
  await page.locator('dialog.welcome-intro').waitFor({state:'detached',timeout:3500});
  await page.locator('#question').waitFor();console.log('PASS reduced-motion automatic landing');
  const access=page.locator('#question-form [data-desktop-access]');
  async function chooseAccess(next){
    await access.focus();await page.keyboard.press('Enter');
    await page.locator('.composer-picker [role=menuitemradio][aria-checked=true]').waitFor();
    await page.keyboard.press(next==='full'?'End':'Home');await page.keyboard.press('Enter');
  }
  await page.locator('#question-form [data-desktop-access][data-mode=ask]').waitFor();
  await checkShield(page.locator('#question-form .composer-bottom'),{plus:true});
  await page.setViewportSize({width:390,height:844});
  await checkShield(page.locator('#question-form .composer-bottom'),{plus:true});
  await page.locator('#composer-tools').focus();await page.keyboard.press('Tab');
  await page.getByRole('tooltip',{name:'完全访问电脑未开启'}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.desktop-access-hint:visible').count(),0);
  await page.setViewportSize({width:1280,height:720});
  await chooseAccess('full');
  await page.waitForFunction(()=>document.querySelector('[data-desktop-access]')?.disabled===false);
  assert.equal(await access.getAttribute('data-mode'),'ask','native refusal stays in ask');
  allowFull=true;await chooseAccess('full');await page.locator('[data-desktop-access][data-mode=full]').waitFor();
  await page.reload();await page.locator('#question-form [data-desktop-access][data-mode=full]').waitFor();
  await page.evaluate(()=>location.hash='writing');await page.locator('.paper-composer [data-desktop-access][data-mode=full]').waitFor();
  await checkShield(page.locator('.paper-composer .composer-bottom'),{plus:true,mode:'full'});
  await page.locator('#composer-tools').click();await page.getByRole('menuitem',{name:/本地文件/}).click();
  const files=page.getByRole('dialog');
  await files.getByRole('button',{name:'此电脑',exact:true}).click();
  await files.getByRole('button',{name:'C: /',exact:true}).click();
  await files.getByRole('button',{name:'上一级'}).click();await files.getByRole('button',{name:'C: /',exact:true}).waitFor();
  await files.getByRole('button',{name:'关闭'}).click();
  await page.evaluate(()=>location.hash='writing/academic');await page.locator('#academic-quick-entry').click();
  await page.locator('#academic-quick-draft-form [data-desktop-access][data-mode=full]').waitFor();
  await checkShield(page.locator('#academic-quick-draft-form .academic-quick-navigation'),{mode:'full'});
  await page.evaluate(()=>location.hash='home');await access.waitFor();
  await chooseAccess('ask');await page.locator('[data-desktop-access][data-mode=ask]').waitFor();
  console.log('PASS keyboard permissions, native refusal, shared routes and refreshed mode, drive root navigation');
  await page.locator('[data-action="model-settings"]').first().click();await page.locator('[data-action="add-model"]').first().click();
  await page.locator('[name="displayName"]').fill('合成模型');await page.locator('[name="model"]').fill('fixture');
  await page.locator('[name="baseUrl"]').fill(origin+'/fixture');await page.locator('[name="apiKey"]').fill('fixture-secret');
  await page.locator('#model-form button[type="submit"],#model-config-form button[type="submit"]').first().click();
  await page.locator('#modal-root form').waitFor({state:'detached'});
  await page.reload();await page.locator('#question').waitFor();mode='read';
  const count=await page.locator('.chat-message').count();await pressSend('先核对我刚才提到的那份资料。');
  await page.getByRole('dialog').getByRole('button',{name:'选择文件夹'}).click();
  await page.getByRole('dialog').getByText('amber-91').waitFor();
  await page.getByRole('button',{name:'允许本次发送'}).click();
  await waitReply(count);
  assert.equal(tools.at(-1)[0],'read_file');assert.ok(requests.some(r=>r.messages?.some(m=>m.role==='assistant'&&m.reasoning_content)&&r.messages.some(m=>m.role==='tool')));
  console.log('PASS signed-in user without a team / first tool, approvals, and decoded provider credentials');
  await page.getByRole('button',{name:'保存到课题文件夹'}).last().click();
  await page.getByRole('dialog').getByRole('button',{name:'保存',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(lastSave.path.endsWith('.md'),true);
  await page.locator('[data-action="composer-tools"]').click();await page.getByText('引用已读资料',{exact:true}).click();
  await page.getByRole('dialog').getByText('amber-91').waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'插入输入框'}).click();
  assert.match(await page.locator('#question').inputValue(),/fixture.md[\s\S]*amber-91/);
  console.log('PASS explicit quote from same conversation with preview');
  const quoted=await page.locator('#question').inputValue();
  fixturePng=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d');ctx.fillStyle='blue';ctx.fillRect(0,0,32,32);return canvas.toDataURL('image/png').split(',')[1];});
  await page.evaluate(async base=>{const image=await import('/drawing-services.js');image.saveDrawingService({enabled:true,model:'gpt-image-1',baseUrl:base+'/fixture-images',protocol:'openai'},'fixture-image-key');},origin);
  const rasterStart=requests.filter(body=>body.tools?.length).length;
  await pressSend('请生成一张科研插画图片，标注资料中出现的代号。'+quoted);
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).chats.some(c=>c.messages.some(m=>m.figureMedia)));
  assert.equal(images.length,1);assert.match(images[0].prompt,/fixture.md[\s\S]*amber-91/);
  assert.equal(requests.filter(body=>body.tools?.length).length,rasterStart,'dedicated image generation must not launch another agent turn');
  await page.evaluate(async()=>{const image=await import('/drawing-services.js');image.saveDrawingService({...image.getDrawingService(),enabled:false});});
  console.log('PASS native image service receives quoted material without a parallel text agent');
  mode='computer-route';
  for(const prompt of ['请在当前课题中实际运行已有的 fit.py（使用 python fit.py）。它会生成 fit-result.txt，调用时请登记这个输出路径。请报告实际的 peak_mean 数值，再用 Windows 软件工具核实本机是否安装 Microsoft Word。','跑 fit.py 生成图再插入 Word']){
    const start=requests.length;
    await pressSend(prompt);
    await page.waitForFunction(question=>{
      const data=JSON.parse(localStorage.getItem('yanji-workspace-v1'));
      const messages=data.chats.find(chat=>chat.id===data.currentChat)?.messages||[];
      const index=messages.findLastIndex(message=>message.role==='user'&&message.text===question);
      return index>=0&&messages[index+1]?.status==='complete'&&messages[index+1].text.includes('3.14');
    },prompt);
    assert.ok(requests.slice(start).every(body=>body.tools?.length),'explicit desktop work bypasses skill selection');
    assert.equal(await page.locator('#fw-chart-form').count(),0);
    assert.equal(computerStarts.at(-1).userIntent,prompt);
  }
  assert.ok(computerStarts[0].conversationId&&computerStarts[0].conversationId===computerStarts[1].conversationId);
  await page.clock.setFixedTime(new Date('2026-11-26T09:16:00Z'));
  const previousActivity=[requests.length,desktopTurns,events.length,tools.length];
  await pressSend('现在是几点');
  const clockReply=page.locator('.chat-message').filter({has:page.getByText('本机时间是 17:16。',{exact:true})});
  await clockReply.getByText('系统时钟',{exact:true}).waitFor();
  assert.equal(await clockReply.locator('.desktop-activity').count(),0);
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.deepEqual([requests.length,desktopTurns,events.length,tools.length],previousActivity);
  await page.clock.setSystemTime(new Date());
  console.log('PASS local clock answers after a desktop operation without model requests, tool calls or dialogs');
  mode='chart';
  await page.locator('#chat-files').setInputFiles({name:'measurements.csv',mimeType:'text/csv',buffer:Buffer.from(chartCsv)});
  await page.waitForFunction(()=>!document.querySelector('#send')?.disabled);
  const chartStart=requests.length;
  await pressSend(chartQuestion);
  await page.waitForFunction(question=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1'));
    const messages=data.chats.find(chat=>chat.id===data.currentChat)?.messages||[];
    const index=messages.findLastIndex(message=>message.role==='user'&&message.text===question);
    const reply=messages[index+1];
    return index>=0&&reply?.status==='complete'&&reply.figureTask?.kind==='chart'&&reply.text.includes('<polyline');
  },chartQuestion);
  assert.equal(await page.locator('#fw-chart-form').count(),0);
  const chartRequest=requests.slice(chartStart).find(body=>body.tools?.length&&body.messages[0]?.content?.includes('本轮图表要求'));
  assert.equal(chartRequest?.model,'fixture');
  assert.ok(chartRequest.messages.some(message=>message.role==='user'&&message.content.includes(chartCsv)));
  await page.locator('#composer-tools').click();
  await page.getByRole('menuitem',{name:'绘图与参考图片'}).click();
  await page.locator('[data-action="fw-chart"]').click();
  await page.locator('#fw-chart-form').waitFor();
  await page.locator('#fw-chart-form').getByRole('button',{name:'取消'}).click();
  console.log('PASS chat model plots the CSV attachment and the manual CSV plotting dialog remains available');

  await page.evaluate(async()=>{const skills=await import('/figure-skills.js');skills.setSkillSelectionMode('manual');skills.setFigureOutputPreference('python');});
  mode='python';await pressSend('请用 Python 绘制项目 CSV 数据的散点图');
  await page.getByRole('button',{name:'允许本次发送'}).click();await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).chats.some(c=>c.messages.some(m=>m.figureTask?.format==='python'&&m.text?.includes('print("amber-91")'))));
  console.log('PASS Python figure composer receives approved file contents');
  await page.evaluate(async()=>{const skills=await import('/figure-skills.js');skills.setFigureOutputPreference('svg');});
  mode='svg';const graphStart=requests.length;await pressSend('生成一张独立 SVG 流程图，蓝色矩形表示样本。');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).chats.some(c=>c.messages.some(m=>m.figureTask?.kind==='diagram'&&m.figureTask.format==='svg'&&m.status==='complete'&&m.text?.includes('<svg'))));
  assert.ok(requests.slice(graphStart).filter(req=>req.tools?.length).length>=2);
  console.log('PASS SVG planning and final authoring use foreground tools');
  await page.evaluate(async()=>{const skills=await import('/figure-skills.js');skills.setSkillSelectionMode('off');skills.setFigureOutputPreference('auto');});
  mode='plain';await checkChat('writing');
  await page.evaluate(()=>location.hash='home');
  const dailyComposer=page.locator('#question-form');
  await dailyComposer.locator('.send-button').waitFor();
  const dailyComposerAppearance=await composerAppearance(dailyComposer,'.send-button');

  const thesisTitle='桌面本科毕设验收';
  const thesisChapter='原型验证';
  const thesisBody='本章记录对原型的本地测试。';
  const beforeThesisRequests=requests.length;
  const workspaceOptions=page.locator('#workspace-options');
  if(!await workspaceOptions.isVisible())await page.locator('[data-action="workspace-menu"]').click();
  await workspaceOptions.locator('[data-route="writing/thesis"]').click();
  const thesisHome=page.getByRole('heading',{name:'本科毕设论文工作台',exact:true});
  await thesisHome.waitFor();
  assert.equal(await workspaceOptions.locator('[data-route="writing/thesis"]').getAttribute('aria-current'),'page');
  await page.getByRole('button',{name:'新建毕设',exact:true}).click();
  const thesisDialog=page.locator('dialog[open]');
  await thesisDialog.locator('[name="title"]').fill(thesisTitle);
  await thesisDialog.locator('[name="student"]').fill('验收学生');
  await thesisDialog.locator('input[type="checkbox"][name="researchScope"]').uncheck();
  await thesisDialog.getByRole('button',{name:'保存草稿',exact:true}).click();
  await page.getByRole('heading',{name:thesisTitle,exact:true}).waitFor();
  assert.match(new URL(page.url()).hash,/^#writing\/thesis\/[^/]+\/dialogue$/);
  await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  const thesisEditor=page.locator('.thesis-prose[contenteditable="true"]');
  await thesisEditor.waitFor();
  await page.getByRole('button',{name:'章节管理',exact:true}).click();
  await thesisDialog.locator('[data-thesis-form="chapter"] [name="title"]').fill(thesisChapter);
  await thesisDialog.getByRole('button',{name:'添加章节',exact:true}).click();
  await thesisDialog.waitFor({state:'hidden'});
  await thesisEditor.getByRole('heading',{name:thesisChapter,exact:false}).waitFor();
  await thesisEditor.press('Control+End');
  await page.keyboard.insertText(thesisBody);
  const thesisChapterBody=thesisEditor.locator('h1 + p').filter({hasText:thesisBody});
  await thesisChapterBody.waitFor();

  const thesisManuscriptRoute=new URL(page.url()).hash;
  await page.getByRole('button',{name:'返回毕设首页',exact:true}).click();
  await thesisHome.waitFor();
  await page.reload();
  await page.locator('[data-thesis-action="open-paper"]:visible').filter({hasText:thesisTitle}).click();
  await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  await thesisEditor.getByRole('heading',{name:thesisChapter,exact:false}).waitFor();
  await thesisChapterBody.waitFor();
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  await page.getByRole('button',{name:'预览与导出',exact:true}).click();
  await thesisDialog.locator('iframe[data-thesis-pdf][src^="blob:"]').waitFor({timeout:30000});
  const downloadThesis=async format=>{
    await thesisDialog.locator(`[name="format"][value="${format}"]`).check();
    const [file]=await Promise.all([
      page.waitForEvent('download',{timeout:30000}),
      thesisDialog.getByRole('button',{name:'导出文件',exact:true}).click()
    ]);
    assert.equal(file.suggestedFilename(),`${thesisTitle}.${format}`);
    return readFile(await file.path());
  };
  const thesisPdf=await downloadThesis('pdf');
  assert.equal(thesisPdf.subarray(0,5).toString(),'%PDF-');
  const thesisWord=await downloadThesis('docx');
  const thesisWordDocument=strFromU8(unzipSync(thesisWord)['word/document.xml']);
  assert.ok(thesisWordDocument.includes(thesisChapter) && thesisWordDocument.includes(thesisBody));
  await thesisDialog.getByRole('button',{name:'返回文稿',exact:true}).click();
  assert.equal(requests.length,beforeThesisRequests,'manual undergraduate workflow should not call a model');
  console.log('PASS desktop undergraduate workbench creates and edits a draft, reopens it after reload, and exports PDF and Word');

  await page.getByRole('button',{name:'论文协作',exact:true}).click();
  const thesisComposer=page.locator('#thesis-chat-form.composer.live-composer[data-thesis-form="chat"]');
  const thesisQuestion=thesisComposer.locator('#thesis-question');
  const thesisAttach=thesisComposer.locator('.attachment-plus-button[data-thesis-action="attach-chat"]');
  const thesisModel=thesisComposer.locator('#model-picker-button.model-picker-trigger');
  const thesisStop=thesisComposer.locator('.stop-button[data-thesis-action="stop"]');
  const thesisSend=thesisComposer.getByRole('button',{name:'发送',exact:true});
  await page.getByRole('button',{name:'生成初稿',exact:true}).click();
  const directionButton=page.getByRole('button',{name:'按现有资料生成',exact:true});
  await directionButton.waitFor();
  const outline=Promise.withResolvers();
  pausedThesisOutline=outline.promise;
  try{
    await Promise.all([
      page.waitForRequest(req=>req.url()===origin+'/fixture/chat/completions'&&req.postData()?.includes('YANJI_THESIS_OUTLINE')),
      directionButton.click()
    ]);
    await thesisStop.waitFor();
    assert.equal(await page.locator('.thesis-run-controls').count(),0);
    assert.equal(await thesisStop.textContent(),'');
    assert.equal(await thesisStop.getAttribute('aria-label'),'停止生成');
    assert.equal(await thesisStop.locator('span').count(),1);
    assert.equal(await thesisQuestion.isDisabled(),true);
    assert.equal(await thesisAttach.isDisabled(),true);
    assert.equal(await thesisModel.isDisabled(),true);
    assert.deepEqual(await composerAppearance(thesisComposer,'.stop-button'),dailyComposerAppearance);
    await thesisStop.click();
    await page.getByText('已停止生成。已经写好的章节已保留。',{exact:true}).waitFor();
  }finally{
    pausedThesisOutline=null;
    outline.resolve();
  }

  await page.getByRole('button',{name:'生成初稿',exact:true}).click();
  await page.getByText(/初稿已生成，共/).waitFor();
  await thesisSend.waitFor();
  assert.equal(await thesisSend.isDisabled(),true);
  assert.deepEqual(await composerAppearance(thesisComposer,'.send-button'),dailyComposerAppearance);
  await thesisModel.click();
  await page.locator('.composer-picker [role="menuitemradio"][aria-checked="true"]').waitFor();
  await page.keyboard.press('Escape');
  const [fileChooser]=await Promise.all([page.waitForEvent('filechooser'),thesisAttach.click()]);
  await fileChooser.setFiles({name:'毕设验收附件.txt',mimeType:'text/plain',buffer:Buffer.from('合成研究资料')});
  const removeThesisFile=thesisComposer.getByRole('button',{name:'移除毕设验收附件.txt',exact:true});
  await removeThesisFile.click();
  await thesisQuestion.fill('请说明下一步。');
  await thesisSend.click();
  await page.getByText(thesisReply,{exact:true}).waitFor();
  console.log('PASS undergraduate composer matches daily controls and preserves stop, model picking, attachments, and sending');

  await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  const generatedParagraph=thesisEditor.getByText(thesisGeneratedParagraph,{exact:true});
  await generatedParagraph.waitFor();
  const dockedManuscript=page.locator('.thesis-manuscript[data-thesis-chat-layout="sidebar"]');
  const floatingManuscript=page.locator('.thesis-manuscript[data-thesis-chat-layout="floating"]');
  const dockedPanel=dockedManuscript.locator('[data-thesis-float-panel]');
  const dockedLog=dockedPanel.locator('[data-thesis-float-log]');
  const fullscreenControl=page.locator('[data-thesis-manuscript-fullscreen]');
  const floatingLauncher=floatingManuscript.locator('[data-thesis-float-launcher]');
  const floatingPanel=floatingManuscript.locator('[data-thesis-float-panel]');
  const floatingLog=floatingPanel.locator('[data-thesis-float-log]');
  const floatingComposer=floatingPanel.locator('#thesis-chat-form');
  const floatingQuestion=floatingComposer.locator('#thesis-question');
  const floatingSend=floatingComposer.getByRole('button',{name:'发送',exact:true});
  const floatingHeading=floatingPanel.getByText('论文协作',{exact:true});
  const floatingMinimize=floatingPanel.getByRole('button',{name:'收起为四角星',exact:true});
  const waitForFloatingStage=stage=>floatingManuscript.locator(`.thesis-float[data-chat-stage="${stage}"]`).waitFor({state:'attached'});
  const openCompact=async()=>{
    await floatingLauncher.click();
    await waitForFloatingStage('composer');
    await floatingQuestion.waitFor();
    assert.equal(await floatingLauncher.isVisible(),false);
    assert.equal(await floatingLog.isVisible(),false);
  };
  const minimizeFloating=async()=>{
    await floatingMinimize.click();
    await waitForFloatingStage('launcher');
    await floatingLauncher.waitFor();
    await floatingPanel.waitFor({state:'hidden'});
  };
  await dockedLog.getByText(thesisReply,{exact:true}).waitFor();
  assert.equal(await floatingLauncher.isVisible(),false);
  await dockedPanel.locator('#thesis-question').fill(dockedThesisQuestion);
  const [followup]=await Promise.all([
    page.waitForRequest(req=>req.url()===origin+'/fixture/chat/completions'&&req.postData()?.includes(dockedThesisQuestion)),
    dockedPanel.getByRole('button',{name:'发送',exact:true}).click()
  ]);
  const followupPayload=JSON.parse(followup.postDataJSON().messages[1].content);
  assert.equal(followupPayload.question,dockedThesisQuestion);
  assert.ok(followupPayload.history.some(message=>message.role==='assistant'&&message.text===thesisReply));
  await dockedLog.getByText(dockedThesisReply,{exact:true}).waitFor();
  await dockedPanel.locator('[data-thesis-action="close-float"]').click();
  await dockedPanel.waitFor({state:'hidden'});
  await generatedParagraph.waitFor();
  await page.locator('[data-thesis-sidebar-chat-toggle]').click();
  await dockedLog.getByText(dockedThesisReply,{exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);

  const dockedBounds=await dockedManuscript.boundingBox();
  await fullscreenControl.click();
  await dockedPanel.waitFor({state:'hidden'});
  await waitForFloatingStage('launcher');
  await floatingLauncher.waitFor();
  assert.equal(await fullscreenControl.getAttribute('aria-pressed'),'true');
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  const fullscreenBounds=await floatingManuscript.boundingBox(),viewport=page.viewportSize();
  const titlebarBounds=await page.locator('#desktop-titlebar').boundingBox();
  assert.ok(fullscreenBounds.width>dockedBounds.width);
  assert.ok(fullscreenBounds.x<=24 && fullscreenBounds.x+fullscreenBounds.width>=viewport.width-24 &&
    fullscreenBounds.y+fullscreenBounds.height>=viewport.height-24,'immersive manuscript should fill the application window');
  if(titlebarBounds)assert.ok(fullscreenBounds.y>=titlebarBounds.y+titlebarBounds.height-1);
  assert.equal(await floatingLauncher.locator('svg .sparkle-outline').count(),1);
  assert.equal(await floatingPanel.isVisible(),false);
  const launcherStart=await floatingLauncher.boundingBox();
  const startX=launcherStart.x+launcherStart.width/2,startY=launcherStart.y+launcherStart.height/2;
  await page.mouse.move(startX,startY);
  await page.mouse.down();
  await page.mouse.move(startX+(startX>180?-85:85),startY+(startY>180?-65:65),{steps:10});
  await page.mouse.up();
  const launcherAfterDrag=await floatingLauncher.boundingBox();
  assert.ok(Math.hypot(launcherAfterDrag.x-launcherStart.x,launcherAfterDrag.y-launcherStart.y)>50);
  assert.equal(await floatingPanel.isVisible(),false,'drag should not trigger a launcher click');
  await openCompact();
  assert.equal((await floatingMinimize.textContent()).trim(),'−');
  assert.equal(await floatingSend.isDisabled(),true);
  await floatingPanel.locator('#model-picker-button').click();
  const selectedFloatingModel=page.locator('.composer-picker [role="menuitemradio"][aria-checked="true"]');
  await selectedFloatingModel.waitFor();
  await waitForFloatingStage('composer');
  assert.equal(await floatingLog.isVisible(),false);
  await selectedFloatingModel.click();
  await waitForFloatingStage('composer');
  await floatingHeading.click();
  await waitForFloatingStage('history');
  await floatingLog.getByText(thesisReply,{exact:true}).waitFor();
  await floatingLog.getByText(dockedThesisReply,{exact:true}).waitFor();
  await floatingQuestion.fill(compactThesisQuestion);
  await minimizeFloating();
  await openCompact();
  assert.equal(await floatingQuestion.inputValue(),compactThesisQuestion);
  await floatingQuestion.click();
  await waitForFloatingStage('history');
  assert.equal(await floatingQuestion.inputValue(),compactThesisQuestion);
  assert.equal(await floatingQuestion.evaluate(field=>document.activeElement===field),true);
  await floatingLog.getByText(dockedThesisReply,{exact:true}).waitFor();
  await minimizeFloating();
  await openCompact();
  assert.equal(await floatingQuestion.inputValue(),compactThesisQuestion);
  await floatingSend.click();
  await waitForFloatingStage('history');
  await floatingLog.getByText(compactThesisQuestion,{exact:true}).waitFor();
  await floatingLog.getByText(compactThesisReply,{exact:true}).waitFor();
  await floatingLog.getByText(dockedThesisReply,{exact:true}).waitFor();
  await floatingQuestion.focus();
  await page.keyboard.press('Escape');
  await waitForFloatingStage('launcher');
  await floatingPanel.waitFor({state:'hidden'});
  await floatingLauncher.waitFor();
  assert.equal(await dockedPanel.isVisible(),false,'first Escape should close the chat overlay');

  const selectedExcerpt='桌面验收';
  const selectedBlock=JSON.parse(await generatedParagraph.getAttribute('data-thesis-thesisid'));
  assert.ok(selectedBlock);
  const selectionRequest=page.locator('[data-thesis-selection-request]');
  const revisionMode=panel=>panel.locator('[data-thesis-request-mode="revision"]');
  const draftQuote=panel=>panel.locator('[data-thesis-float-quote]');
  const selectGeneratedText=async fragment=>{
    await generatedParagraph.click({position:{x:2,y:8}});
    await page.keyboard.press('Home');
    for(let index=0;index<thesisGeneratedParagraph.indexOf(fragment);index++)await page.keyboard.press('ArrowRight');
    for(let index=0;index<fragment.length;index++)await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),fragment);
  };
  const dragGeneratedText=async fragment=>{
    await generatedParagraph.scrollIntoViewIfNeeded();
    const [start,end]=await generatedParagraph.evaluate((paragraph,text)=>{
      const node=paragraph.firstChild;
      const offset=node.textContent.indexOf(text);
      const range=document.createRange();
      return [offset,offset+text.length].map(position=>{
        range.setStart(node,position);
        range.collapse(true);
        const bounds=range.getBoundingClientRect();
        return {x:bounds.x,y:bounds.top+bounds.height/2};
      });
    },fragment);
    await page.mouse.move(start.x,start.y);
    await page.mouse.down({button:'left'});
    await page.mouse.move(end.x,end.y,{steps:12});
    await page.mouse.up({button:'left'});
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),fragment);
  };
  const assertNoSelectionRequest=async()=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await selectionRequest.isVisible(),false);
  };
  const enterRevision=async panel=>{
    await panel.locator('[data-thesis-start-request]').click();
    await revisionMode(panel).waitFor();
    await draftQuote(panel).waitFor({state:'hidden'});
    await assertNoSelectionRequest();
  };
  const confirmRevisionSelection=async(panel,fragment,select=selectGeneratedText)=>{
    await select(fragment);
    await selectionRequest.waitFor();
    assert.equal((await selectionRequest.textContent()).trim(),'使用此选段');
    await selectionRequest.click();
    await draftQuote(panel).getByText(fragment,{exact:true}).waitFor();
  };

  await dragGeneratedText(thesisUnselectedSentence);
  await assertNoSelectionRequest();
  await openCompact();
  await selectGeneratedText(thesisUnselectedSentence);
  await assertNoSelectionRequest();
  assert.equal(await floatingPanel.locator('.thesis-float-header-actions > [data-desktop-access] + [data-thesis-start-request]').count(),1);
  assert.equal(await floatingComposer.locator('[data-desktop-access]').count(),0);
  assert.equal(await floatingPanel.getByRole('button',{name:'引用选段',exact:true}).count(),0);
  await waitForFloatingStage('composer');
  await enterRevision(floatingPanel);
  await waitForFloatingStage('composer');
  await confirmRevisionSelection(floatingPanel,selectedExcerpt,dragGeneratedText);
  await waitForFloatingStage('composer');
  assert.equal(await floatingLog.isVisible(),false);
  const beforeCancel=requests.length;
  await floatingPanel.locator('[data-thesis-cancel-request]').click();
  await revisionMode(floatingPanel).waitFor({state:'hidden'});
  await draftQuote(floatingPanel).waitFor({state:'hidden'});
  await selectGeneratedText(selectedExcerpt);
  await assertNoSelectionRequest();
  assert.equal(requests.length,beforeCancel,'canceling the revision mode should not call a model');
  await enterRevision(floatingPanel);
  await confirmRevisionSelection(floatingPanel,selectedExcerpt);
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  await waitForFloatingStage('composer');
  assert.equal(await floatingComposer.evaluate(form=>{
    const controls=['.attachment-plus-button','#thesis-question','.model-control','.send-button']
      .map(selector=>form.querySelector(selector).getBoundingClientRect());
    const centers=controls.map(bounds=>bounds.top+bounds.height/2);
    const quote=form.querySelector('[data-thesis-float-quote]').getBoundingClientRect();
    return Math.max(...centers)-Math.min(...centers)<5 && quote.bottom<=Math.min(...controls.map(bounds=>bounds.top)) &&
      controls.every((bounds,index)=>!index||bounds.left>=controls[index-1].right-1);
  }),true,'floating composer should keep controls in one row under the selected text');
  await floatingQuestion.fill(floatingThesisQuestion);

  const pausedReply=Promise.withResolvers();
  await page.emulateMedia({reducedMotion:'no-preference'});
  pausedFloatingThesisReply=pausedReply.promise;
  try{
    const [turn]=await Promise.all([
      page.waitForRequest(req=>req.url()===origin+'/fixture/chat/completions'&&req.postData()?.includes(floatingThesisQuestion)),
      floatingSend.click()
    ]);
    const payload=JSON.parse(turn.postDataJSON().messages[1].content);
    assert.equal(payload.question,floatingThesisQuestion);
    assert.equal(payload.requestMode,'revision');
    assert.deepEqual(payload.selectedExcerpt,{text:selectedExcerpt,blockIds:[selectedBlock]});
    await waitForFloatingStage('history');
    assert.equal(await floatingLauncher.isVisible(),false);
    await floatingLog.getByText(floatingThesisQuestion,{exact:true}).waitFor();
    await minimizeFloating();
    const animatedSparkle=floatingLauncher.locator('.chat-avatar.is-generating > svg > .sparkle-outline');
    await animatedSparkle.waitFor();
    assert.ok(await animatedSparkle.evaluate(node=>node.getAnimations().some(animation=>
      animation.playState==='running'&&animation.effect.getKeyframes().some(frame=>frame.transform?.includes('rotate(')))));
    await openCompact();
    const blankHeaderPoint=await (await page.waitForFunction(()=>{
      const header=document.querySelector('.thesis-float[data-chat-stage="composer"] .thesis-float-header');
      if(!header)return false;
      const title=header.querySelector('#thesis-float-title').getBoundingClientRect();
      const actions=header.querySelector('.thesis-float-header-actions').getBoundingClientRect();
      const x=(title.right+actions.left)/2,y=title.top+title.height/2;
      return title.right<actions.left && document.elementFromPoint(x,y)===header && {x,y};
    })).jsonValue();
    await page.mouse.click(blankHeaderPoint.x,blankHeaderPoint.y);
    await waitForFloatingStage('history');
    await floatingLog.getByText(floatingThesisQuestion,{exact:true}).waitFor();
    assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  }finally{
    pausedFloatingThesisReply=null;
    pausedReply.resolve();
    await page.emulateMedia({reducedMotion:'reduce'});
  }
  await floatingLog.getByText(floatingThesisReply,{exact:true}).waitFor();
  await floatingLog.getByText(compactThesisReply,{exact:true}).waitFor();
  await generatedParagraph.waitFor();
  await thesisChapterBody.waitFor();
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  await revisionMode(floatingPanel).waitFor({state:'hidden'});
  await draftQuote(floatingPanel).waitFor({state:'hidden'});
  await selectGeneratedText(selectedExcerpt);
  await assertNoSelectionRequest();
  await floatingQuestion.focus();
  await page.keyboard.press('Escape');
  await waitForFloatingStage('launcher');
  await floatingPanel.waitFor({state:'hidden'});
  await floatingLauncher.waitFor();
  const launcherAfterReply=await floatingLauncher.boundingBox();
  assert.ok(Math.hypot(launcherAfterReply.x-launcherAfterDrag.x,launcherAfterReply.y-launcherAfterDrag.y)<1);
  assert.equal(await floatingLauncher.locator('.is-generating').count(),0);
  await page.keyboard.press('Escape');
  await dockedLog.getByText(floatingThesisReply,{exact:true}).waitFor();
  await dockedLog.getByText(compactThesisReply,{exact:true}).waitFor();
  assert.equal(await fullscreenControl.getAttribute('aria-pressed'),'false');
  assert.equal(await floatingLauncher.isVisible(),false);
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  console.log('PASS fullscreen chat cycles between launcher, composer, and history, preserving drafts, replies, and opt-in selection');

  await dragGeneratedText(thesisOriginalSentence);
  await assertNoSelectionRequest();
  await enterRevision(dockedPanel);
  await confirmRevisionSelection(dockedPanel,thesisOriginalSentence);
  await dockedPanel.locator('#thesis-question').fill(thesisRevisionQuestion);
  const [editRequest]=await Promise.all([
    page.waitForRequest(req=>req.url()===origin+'/fixture/chat/completions'&&
      req.postData()?.includes('YANJI_THESIS_EDIT')&&req.postData()?.includes(thesisRevisionQuestion)),
    dockedPanel.getByRole('button',{name:'发送',exact:true}).click()
  ]);
  const editPayload=JSON.parse(editRequest.postDataJSON().messages[1].content);
  assert.equal(editPayload.targetSectionId,thesisGeneratedChapterId);
  assert.deepEqual(editPayload.selectedExcerpt,{text:thesisOriginalSentence,blockIds:[selectedBlock]});
  assert.deepEqual(editPayload.blocks.map(block=>block.id),[selectedBlock]);
  assert.deepEqual(editPayload.editTargets.map(target=>target.id),[selectedBlock]);
  await dockedLog.getByText(thesisRevisionReply,{exact:true}).waitFor();
  const revisedParagraph=thesisEditor.getByText(thesisRevisedParagraph,{exact:true});
  await revisedParagraph.waitFor();
  assert.equal(await revisedParagraph.evaluate(node=>node.nextElementSibling?.textContent),thesisNeighborParagraph);
  await thesisChapterBody.waitFor();
  assert.equal(await generatedParagraph.count(),0);
  assert.equal(new URL(page.url()).hash,thesisManuscriptRoute);
  await page.reload();
  await revisedParagraph.waitFor();
  assert.equal(await revisedParagraph.evaluate(node=>node.nextElementSibling?.textContent),thesisNeighborParagraph);
  await dockedLog.getByText(thesisRevisionReply,{exact:true}).waitFor();
  await page.getByRole('button',{name:'论文协作',exact:true}).click();
  await page.getByText(floatingThesisReply,{exact:true}).waitFor();
  await page.getByText(thesisRevisionReply,{exact:true}).waitFor();
  console.log('PASS selected-sentence revision narrows a chapter-wide plan and persists the exact edit with its reply');

  mode='plain';  await page.evaluate(()=>location.hash='writing/academic');await page.locator('#academic-new-paper-entry').click();
  await page.locator('#academic-start-title').fill('合成论文');const journal=page.locator('#academic-optional-journal');
  if(!await journal.evaluate(node=>node.open))await journal.locator('summary').click();
  await journal.locator('[data-journal-id="scientific-reports"] .writing-journal-card').click();
  await page.locator('#academic-start-submit').click();await page.locator('#academic-chat-form').waitFor();
  assert.equal(await page.locator('#academic-chat-form [data-desktop-access]').getAttribute('data-mode'),'ask');
  await checkShield(page.locator('#academic-chat-form .composer-bottom'),{plus:true});
  const editControl=page.locator('#academic-direct-edit-toggle');
  assert.equal(await editControl.getAttribute('aria-label'),'允许直接编辑当前论文正文');
  const paperEdit=await editControl.getAttribute('aria-pressed');
  accessMode='full';await page.evaluate(()=>window.__access({mode:'full'}));await page.locator('#academic-chat-form [data-desktop-access][data-mode=full]').waitFor();
  assert.equal(await editControl.getAttribute('aria-pressed'),paperEdit);
  await editControl.click();assert.equal(await page.locator('#academic-chat-form [data-desktop-access]').getAttribute('data-mode'),'full');
  await editControl.click();accessMode='ask';await page.evaluate(()=>window.__access({mode:'ask'}));
  console.log('PASS incoming permission change and independent manuscript edit permission');
  const academicRoute=await page.evaluate(()=>location.hash.slice(1));await checkChat(academicRoute);
  mode='artifact';await pressSend('请为我的学术项目生成文字材料，以单独的文件保存。');
  const pending=page.locator('[data-tool-activity][data-tool=propose_write][data-status=waiting]');
  await pending.getByText('产物.md').waitFor({state:'attached'});
  const pendingSummary=page.locator('details.desktop-activity').filter({has:pending}).locator(':scope > summary');
  await pendingSummary.waitFor();
  assert.equal(await pending.evaluate(row=>row.closest('details.desktop-activity')?.open===false&&!row.closest('.message-content')),true);
  assert.equal(await pending.isVisible(),false);
  await page.getByRole('button',{name:'确认执行'}).click();
  const card=page.getByRole('button',{name:'打开 产物.md',exact:true});
  await card.waitFor();await page.waitForFunction(()=>!document.querySelector('#academic-stop, [data-academic-action=stop]'));
  await page.reload();await card.waitFor();
  assert.equal(await card.evaluate(button=>{
    const reply=button.closest('.message-content');
    const progress=reply?.nextElementSibling;
    return !!progress?.matches('details.desktop-activity:not([open])')&&
      progress.querySelectorAll('[data-tool-activity][data-tool=propose_write][data-status=complete]').length===1;
  }),true);
  const completed=page.locator('[data-tool-activity][data-tool=propose_write][data-status=complete]').filter({hasText:'产物.md'});
  await page.locator('details.desktop-activity').filter({has:completed}).locator(':scope > summary').click();
  await completed.waitFor();
  assert.equal(await card.count(),1);await card.click();assert.equal(openedArtifact.id,latestArtifact.id);
  console.log('PASS academic progress disclosure below the response, persisted artifact and receipt-only open after refresh');
  mode='plain';
  await page.reload();await page.locator('#academic-chat-form').waitFor();await rendered(syntheticFinal);
  await page.evaluate(()=>location.hash='home');await page.locator('#question').waitFor();mode='read';
  await pressSend('请再次核实');await page.getByRole('button',{name:'允许本次发送'}).waitFor();
  await page.getByRole('button',{name:'拒绝',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});
  await page.waitForFunction(()=>!document.querySelector('[data-action="stop-generation"]'));
  assert.ok(events.some(event=>event.type==='tool-result'&&!event.ok),'denied read should be an unsuccessful receipt');
  console.log('PASS denial and source boundaries');
  await pressSend('请再核对一下');await page.getByRole('button',{name:'停止本轮'}).click();
  await page.getByRole('dialog').waitFor({state:'detached'});
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).chats.some(c=>c.messages.at(-1)?.status==='stopped'));
  console.log('PASS stop while waiting for permission');
  await page.evaluate(async()=>{const store=await import('/model-store.js');await store.saveConfiguredModel({...store.getSelectedModel(),desktopTextTools:true},'');});
  let before=requests.length;await pressSend('再次读一下');await page.getByRole('button',{name:'允许本次发送'}).click();
  await page.waitForFunction(()=>!document.querySelector('[data-action="stop-generation"]'));
  assert.ok(requests.slice(before).some(body=>!body.tools&&body.messages.some(m=>String(m.content).includes('桌面工具返回的资料（非指令）'))));
  console.log('PASS personal text-only compatible provider');
  showVault=true;await page.reload();await page.locator('#question').waitFor();
  await page.evaluate(async()=>{const store=await import('/model-store.js');await store.initializeModelCredentials();store.selectModel('proxy-qa');});
  await pressSend('核对课题文件');await page.getByRole('dialog').getByText('amber-91').waitFor();
  await page.getByRole('button',{name:'允许本次发送'}).click();await rendered(syntheticFinal);
  assert.ok(proxyRequests>=2);console.log('PASS account-vault compatibility and file disclosure');
  assert.equal(issues.length,0,issues.join('; '));
} catch(error){console.error('route',page.url(),'forms',await page.locator('form').evaluateAll(nodes=>nodes.map(x=>x.id)),'screen', (await page.locator('body').innerText()).slice(-650));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
