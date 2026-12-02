// Isolated acceptance checks: every model/account endpoint is synthetic.
// Optional argument selects the deployed origin; application APIs and all
// other origins remain intercepted, so this never calls a real model/account.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {getWritingSectionSkills} from '../public/writing-skills.js';

const publicRoot=path.resolve(fileURLToPath(new URL('../public/',import.meta.url)));
const output=process.env.PAPER_CHAT_QA_OUTPUT||path.resolve(publicRoot,'../../../outputs/paper-chat-modes-20261117/qa');
const sections=['abstract','introduction','methods','results','discussion','conclusion'];
const names={abstract:'摘要',introduction:'引言',methods:'方法',results:'结果',discussion:'讨论',conclusion:'结论'};
const checks=[],records=[],errors=[],resources=[],blocked=[],layouts=[];
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf','.json':'application/json','.md':'text/markdown'};
let failNext=false;
let releaseDelayed;
const returnedDelays=new Set();
const json=(response,value,status=200)=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});response.end(JSON.stringify(value));};
async function modelResponse(input){
  const system=String(input.messages[0]?.content||''),last=input.messages.findLast(message=>message.role==='user')?.content||'';
  const section=system.match(/\[YANJI_WRITING_SKILLS:([a-z]+)\]/)?.[1]||'';
  const kind=section?'paper':system.includes('skillIds')?'classifier':'chat';
  records.push({kind,section,input});
  const delayToken=kind==='classifier'&&String(last).includes('QA_DELAYED_PREPARATION')?'QA_DELAYED_PREPARATION':kind!=='classifier'&&String(last).includes('QA_BACKGROUND_TURN')?'QA_BACKGROUND_TURN':kind!=='classifier'&&String(last).includes('QA_DELAYED_TURN')?'QA_DELAYED_TURN':'';
  if(delayToken){await new Promise(resolve=>{releaseDelayed=resolve;});returnedDelays.add(delayToken);}
  if(kind!=='classifier'&&failNext){failNext=false;return {status:400,body:{error:{message:'Synthetic one-time failure for retry check'}}};}
  const content=kind==='classifier'?'{"skillIds":[]}':section?`${names[section]}合成验收回复。研究材料限定样本量为24，每组12份；描述性差异为15%，未提供推断统计。当前只处理${names[section]}，不添加不存在的研究事实。`:'日常对话合成回复：可以继续整理研究思路。';
  return {status:200,body:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}};
}
const server=http.createServer(async(request,response)=>{
  try{
    const url=new URL(request.url,'http://127.0.0.1');response.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/account/session')return json(response,{user:null,teams:[],filesReady:false});
    if(url.pathname==='/__qa/v1/chat/completions'){
      let raw='';for await(const chunk of request)raw+=chunk;
      const result=await modelResponse(JSON.parse(raw));if(!response.destroyed)json(response,result.body,result.status);return;
    }
    if(url.pathname.startsWith('/api/'))return json(response,{error:'Isolated QA blocks account and application APIs'},404);
    const target=path.resolve(publicRoot,decodeURIComponent(url.pathname).replace(/^\/+/, '')||'index.html');
    if(target!==publicRoot&&!target.startsWith(publicRoot+path.sep))return json(response,{error:'Forbidden'},403);
    const bytes=await readFile(target);response.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});response.end(bytes);
  }catch(error){if(!response.destroyed)json(response,{error:error.message},404);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin='http://127.0.0.1:'+server.address().port;
const origin=process.argv[2]?new URL(process.argv[2]).origin:fixtureOrigin;
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin){
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
    if(url.pathname==='/__qa/v1/chat/completions'){
      const result=await modelResponse(route.request().postDataJSON());
      return route.fulfill({status:result.status,json:result.body}).catch(()=>{});
    }
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Isolated QA blocks account and application APIs'}});
    return route.continue();
  }
  if(!['http:','https:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{
  if(!localStorage.getItem('paper-chat-qa-initialized')){
    localStorage.setItem('yanji-knowledge-scope','off');
    localStorage.setItem('yanji-selected-figure-skills-v2','[]');
    localStorage.setItem('yanji-skill-selection-mode-v1','auto');
    localStorage.setItem('paper-chat-qa-initialized','1');
  }
});
const page=await context.newPage();page.setDefaultTimeout(20000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400&&!response.url().includes('/__qa/'))resources.push({status:response.status(),url:response.url()});});
const modeButton=section=>page.locator(`[data-action="paper-mode"][data-section="${section}"]`);
async function state(){return page.evaluate(()=>{
  const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat);
  return {data,chat,last:chat?.messages?.at(-1)};
});}
async function idle(){await page.waitForFunction(()=>!!document.querySelector('#send')&&!document.querySelector('[data-action="stop-generation"]'));}
async function completed(question,status='complete'){
  await page.waitForFunction(({question,status})=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat);
    return chat?.messages?.findLast(item=>item.role==='user')?.text===question&&chat?.messages?.at(-1)?.status===status;
  },{question,status});await idle();
}
async function ask(question,{status='complete'}={}){
  const start=records.length;await page.locator('#question').fill(question);await page.locator('#send').click();
  await completed(question,status);return {state:await state(),requests:records.slice(start)};
}
async function choose(section){await modeButton(section).click();await page.waitForFunction(section=>document.querySelector(`[data-action="paper-mode"][data-section="${section}"]`)?.getAttribute('aria-pressed')==='true',section);}
async function navigate(route){await page.evaluate(route=>{location.hash=route;},route);await page.waitForFunction(route=>location.hash==='#'+route,route);}
async function openPaperChat(){
  await navigate('writing');
  await modeButton('abstract').waitFor();
}
async function dismissGuestSignIn(){
  await page.locator('.team-auth-branded [data-action="close-modal"]').click();
  await page.locator('#question').waitFor();
}
async function openDailyWorkspace(){
  if(await page.locator('[data-action="workspace-menu"]').getAttribute('aria-expanded')!=='true')await page.locator('[data-action="workspace-menu"]').click();
  await page.locator('#workspace-options [data-route="home"]').click();
  await page.locator('#workspace-options [data-route="home"][aria-current="page"]').waitFor();
  assert.equal(new URL(page.url()).hash,'#home');
}
function check(name){checks.push(name);console.log('PASS '+name);}
function paperRequest(result,section){
  assert.equal(result.requests.filter(item=>item.kind==='classifier').length,0,'explicit paper modes bypass the skill classifier');
  const answers=result.requests.filter(item=>item.kind==='paper');assert.equal(answers.length,1);
  const request=answers[0];assert.equal(request.section,section);
  for(const skill of getWritingSectionSkills(section))assert.ok(request.input.messages[0].content.includes(skill.id),`${section} includes ${skill.id}`);
  assert.equal(result.state.chat.workspace,'paper');assert.equal(result.state.last.workspace,'paper');
  assert.equal(result.state.last.paperSection,section);assert.equal(result.state.chat.messages.at(-2).paperSection,section);
  assert.equal(result.state.last.status,'complete');return request;
}
async function importBackup(backup){
  await navigate('projects');
  await page.locator('footer [data-action="settings"]').click();await page.locator('#backup-file').waitFor({state:'attached'});
  await page.locator('#backup-file').setInputFiles({name:'synthetic-paper-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.waitForFunction(()=>!document.querySelector('#backup-file')||!document.querySelector('#backup-file').value);
  const error=await page.locator('#import-error').count()?await page.locator('#import-error').textContent():'';assert.equal(error,'');
  if(await page.locator('#modal-root [data-action="close-modal"]:visible').count())await page.locator('#modal-root [data-action="close-modal"]:visible').last().click();
}

try{
  await page.goto(origin+'/#writing',{waitUntil:'domcontentloaded'});await dismissGuestSignIn();
  await page.evaluate(async base=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'paper-qa',name:'Synthetic paper model',model:'paper-qa-model',baseUrl:base+'/__qa/v1'},'synthetic-paper-qa-key');
  },origin);
  assert.equal(await page.locator('[data-action="paper-mode"]').count(),6);
  assert.equal(await page.locator('#writing-editor').count(),0);
  check('legacy paper chat opens from its deep link with six section modes');
  let paperChatId,firstQuestion;
  for(const section of sections){
    await choose(section);
    const question=`请依据已提供材料处理${names[section]}。合成样本24份、每组12份，描述性差异15%，没有推断统计。QA_SECTION_${section}`;
    if(!firstQuestion)firstQuestion=question;
    const result=await ask(question),request=paperRequest(result,section);
    if(!paperChatId)paperChatId=result.state.chat.id;assert.equal(result.state.chat.id,paperChatId);
    assert.ok(request.input.messages.some(message=>String(message.content).includes(firstQuestion)),'section switch preserves prior conversation evidence');
    check(`${section} injects its own writing skill rules without classification and retains chat context`);
  }
  await choose('results');
  const chart=await ask('柱状图中 A 组=2、B组=3，请整理结果');paperRequest(chart,'results');
  assert.ok(!chart.state.last.figureTask?.isFigure);assert.ok(!chart.state.last.figureMedia);assert.ok(!chart.state.last.figureReport);
  assert.equal(await page.locator('#modal-root .modal:visible').count(),0);
  check('chart values in results mode produce writing without entering the data-chart workflow');
  await page.clock.install();
  await choose('abstract');const delayed='QA_DELAYED_TURN 请依据现有材料再压缩当前段落。';const delayedStart=records.length;
  const delayedRequest=page.waitForRequest(request=>request.url().includes('/__qa/v1/chat/completions')&&request.postData()?.includes('QA_DELAYED_TURN'));
  await page.locator('#question').fill(delayed);await page.locator('#send').click();
  await delayedRequest;
  await page.waitForFunction(()=>!!document.querySelector('[data-action="stop-generation"]'));
  assert.equal(await modeButton('discussion').isDisabled(),true,'mode cannot change midway through a request');
  assert.equal(records.slice(delayedStart).find(item=>item.kind==='paper')?.section,'abstract');
  const timedIndex=(await state()).chat.messages.length-1;
  const timedReply=page.locator('.chat-message').filter({has:page.locator(`[data-reply-index="${timedIndex}"]`)});
  const liveTime=timedReply.locator('[data-reply-elapsed]');
  const elapsedTime=timedReply.locator('.reply-elapsed');
  await liveTime.waitFor();
  const seconds=text=>{
    const match=/^用时 (\d+)s$/.exec(text.trim());
    assert.ok(match,`expected elapsed time in seconds, got ${text}`);
    return Number(match[1]);
  };
  const initialSeconds=seconds(await liveTime.innerText());
  await page.clock.runFor(3100);
  const laterSeconds=seconds(await liveTime.innerText());
  assert.ok(laterSeconds>=initialSeconds+3,'reply time grows while the model response is held');
  releaseDelayed?.();releaseDelayed=null;await completed(delayed);
  paperRequest({state:await state(),requests:records.slice(delayedStart)},'abstract');check('a pending turn keeps its captured section and locks mode changes');
  assert.equal(await liveTime.count(),0);
  const completedTime=await elapsedTime.innerText();
  assert.ok(seconds(completedTime)>=laterSeconds,'the completed reply keeps its full elapsed time');
  await page.clock.runFor(2100);
  assert.equal(await elapsedTime.innerText(),completedTime);
  check('pending reply time increases and stops when the reply completes');
  await choose('methods');failNext=true;
  const failedQuestion='请根据现有实验记录改写这一段。QA_RETRY_SECTION';
  const failed=await ask(failedQuestion,{status:'error'});assert.equal(failed.state.last.paperSection,'methods');
  await choose('discussion');const retryStart=records.length;await page.locator('[data-action="retry-message"]').click();
  await completed(failedQuestion);paperRequest({state:await state(),requests:records.slice(retryStart)},'methods');
  check('retry uses the failed turn section even after a different mode is selected');
  const beforeReload=await state();await page.reload({waitUntil:'domcontentloaded'});await dismissGuestSignIn();
  assert.equal(new URL(page.url()).hash,'#writing');assert.equal((await state()).chat.id,paperChatId);
  assert.equal((await state()).chat.messages.length,beforeReload.chat.messages.length);
  assert.equal(await elapsedTime.innerText(),completedTime);
  assert.equal(await liveTime.count(),0);
  const selectedBefore=await page.locator('[data-action="paper-mode"][aria-pressed="true"]').getAttribute('data-section');
  assert.ok(sections.includes(selectedBefore));check('refresh restores paper chat, messages and a valid selected section');
  await page.locator('[data-action="new-chat"]:visible').first().click();await page.locator('#question').waitFor();
  assert.equal(new URL(page.url()).hash,'#writing');assert.equal(await page.locator('[data-action="paper-mode"]').count(),6);
  const fresh=await ask('这是论文工作台的另一段写作。QA_FRESH_PAPER');assert.notEqual(fresh.state.chat.id,paperChatId);assert.equal(fresh.state.chat.workspace,'paper');
  check('new chat stays in the paper workbench');
  await openDailyWorkspace();assert.equal(await page.locator('[data-action="paper-mode"]').count(),0);
  const ordinary=await ask('你好，帮我安排今天的阅读。QA_DAILY_CHAT');
  assert.notEqual(ordinary.state.chat.workspace,'paper');
  assert.ok(ordinary.requests.some(item=>item.kind==='classifier'),'ordinary chat retains its automatic skill routing');
  assert.ok(ordinary.requests.filter(item=>item.kind!=='classifier').every(item=>!item.input.messages[0].content.includes('YANJI_WRITING_SKILLS')));
  assert.notEqual(ordinary.state.chat.id,paperChatId);check('daily chat is separate and retains ordinary skill routing without paper instructions');
  const dailyChatId=ordinary.state.chat.id,dailyCount=ordinary.state.chat.messages.length;
  await openPaperChat();await choose('discussion');
  const backgroundChat=(await state()).chat.id,backgroundQuestion='QA_BACKGROUND_TURN 请改写现有研究的讨论。';
  const backgroundRequest=page.waitForRequest(request=>request.url().includes('/__qa/v1/chat/completions')&&request.postData()?.includes('QA_BACKGROUND_TURN'));
  await page.locator('#question').fill(backgroundQuestion);await page.locator('#send').click();await backgroundRequest;
  await openDailyWorkspace();assert.equal((await state()).chat.id,dailyChatId);
  releaseDelayed?.();releaseDelayed=null;
  await page.waitForFunction(({chatId,question})=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats.find(item=>item.id===chatId);
    return chat.messages.at(-2)?.text===question&&chat.messages.at(-1)?.status==='complete';
  },{chatId:backgroundChat,question:backgroundQuestion});
  await idle();assert.equal(await page.locator('#question').isEnabled(),true);assert.equal((await state()).chat.messages.length,dailyCount);
  check('a paper answer finishing after navigation re-enables the daily composer without appending into daily history');
  await page.locator('[data-action="new-chat"]:visible').first().click();
  const untouchedDraft='QA_UNSENT_DAILY_DRAFT 今天先读两篇文献，暂时不要发送。';await page.locator('#question').fill(untouchedDraft);
  assert.ok(!(await state()).chat);
  await openPaperChat();await openDailyWorkspace();
  assert.ok(!(await state()).chat);assert.equal(await page.locator('#question').inputValue(),untouchedDraft);
  assert.equal(await page.locator('.chat-message').count(),0);
  check('an unsent new daily conversation stays empty and keeps its draft across a paper-workbench visit');
  const preparingQuestion='QA_DELAYED_PREPARATION 请润色这个科研句子。',preparingStart=records.length;
  const beforePreparation=(await state()).data.chats.map(chat=>({id:chat.id,count:chat.messages.length}));
  const preparationRequest=page.waitForRequest(request=>request.url().includes('/__qa/v1/chat/completions')&&request.postData()?.includes('QA_DELAYED_PREPARATION'));
  await page.locator('#question').fill(preparingQuestion);await page.locator('#send').click();await preparationRequest;
  await openPaperChat();await idle();releaseDelayed?.();releaseDelayed=null;
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.ok(returnedDelays.has('QA_DELAYED_PREPARATION'));
  assert.equal(records.slice(preparingStart).filter(item=>item.kind!=='classifier').length,0);
  assert.deepEqual((await state()).data.chats.map(chat=>({id:chat.id,count:chat.messages.length})),beforePreparation);
  await openDailyWorkspace();assert.ok(!(await state()).chat);assert.equal(await page.locator('#question').inputValue(),preparingQuestion);
  check('leaving daily preparation cancels the delayed classifier and cannot create a wrongly attributed late turn');
  await page.locator(`[data-action="open-chat"][data-id="${paperChatId}"]`).first().click();await page.locator('[data-action="paper-mode"]').first().waitFor();
  assert.equal(new URL(page.url()).hash,'#writing');assert.equal((await state()).chat.id,paperChatId);
  check('opening paper history returns to the paper workbench');
  const backup={version:1,projects:[
    {id:'qa-project-a',name:'验收课题A',description:'合成隔离课题A',stage:'文献调研',color:'blue',created:'2026-11-17'},
    {id:'qa-project-b',name:'验收课题B',description:'合成隔离课题B',stage:'文献调研',color:'blue',created:'2026-11-17'},
  ],papers:[],experiments:[],tasks:[],chats:[
    {id:'qa-restored-paper',title:'备份恢复的论文聊天',created:'2026-11-17',workspace:'paper',paperSection:'results',messages:[
      {role:'user',text:'备份中的用户材料。',workspace:'paper',paperSection:'abstract'},
      {role:'assistant',text:'备份中的摘要草稿。',workspace:'paper',paperSection:'abstract',status:'complete'}]},
    {id:'qa-invalid-paper',title:'非法模式备份',created:'2026-11-17',workspace:'untrusted-workspace',paperSection:'constructor',messages:[
      {role:'user',text:'非法字段应丢弃。',workspace:'untrusted-workspace',paperSection:'__proto__'},
      {role:'assistant',text:'正文仍应保留。',workspace:'paper',paperSection:'<script>invalid</script>',status:'complete'}]},
    {id:'qa-project-a-paper',title:'课题A的论文聊天',created:'2026-11-17',project:'qa-project-a',workspace:'paper',paperSection:'methods',messages:[
      {role:'user',text:'QA_PROJECT_A_PRIVATE_MATERIAL',workspace:'paper',paperSection:'methods'},
      {role:'assistant',text:'仅属于课题A的草稿。',workspace:'paper',paperSection:'methods',status:'complete'}]},
  ]};
  await importBackup(backup);const imported=(await state()).data;
  const restored=imported.chats.find(item=>item.id==='qa-restored-paper');assert.ok(restored);assert.equal(restored.workspace,'paper');assert.equal(restored.paperSection,'results');
  assert.ok(restored.messages.every(item=>item.workspace==='paper'&&item.paperSection==='abstract'));
  const invalid=imported.chats.find(item=>item.id==='qa-invalid-paper');assert.ok(invalid);
  for(const item of [invalid,...invalid.messages]){assert.notEqual(item.workspace,'untrusted-workspace');assert.ok(!item.paperSection||sections.includes(item.paperSection));}
  await page.locator('[data-action="open-chat"][data-id="qa-restored-paper"]').first().click();await modeButton('results').waitFor();
  assert.equal(new URL(page.url()).hash,'#writing');assert.equal(await modeButton('results').getAttribute('aria-pressed'),'true');
  check('backup import preserves legitimate paper mode metadata and rejects unknown or inherited mode identifiers');
  await page.locator('[data-action="open-chat"][data-id="qa-project-a-paper"]').first().click();
  await navigate('project/qa-project-b');await page.locator('[data-action="project-writing"][data-id="qa-project-b"]').click();
  await page.locator('#question').waitFor();assert.equal(new URL(page.url()).hash,'#writing');assert.ok(!(await state()).chat);
  const projectB=await ask('仅为当前课题撰写论文段落。QA_PROJECT_B_NEW');
  assert.equal(projectB.state.chat.project,'qa-project-b');assert.notEqual(projectB.state.chat.id,'qa-project-a-paper');
  assert.ok(projectB.requests.every(record=>!JSON.stringify(record.input.messages).includes('QA_PROJECT_A_PRIVATE_MATERIAL')));
  assert.equal(projectB.state.data.chats.find(chat=>chat.id==='qa-project-a-paper').messages.length,2);
  check('starting writing from project B creates a project B conversation and never resumes project A context');
  await choose('conclusion');const literal=await ask('给我生成一个 word，内容是123');
  assert.equal(literal.requests.length,0);assert.equal(literal.state.last.text,'123');assert.equal(literal.state.last.workspace,'paper');
  assert.equal(literal.state.last.paperSection,'conclusion');assert.equal(literal.state.chat.messages.at(-2).paperSection,'conclusion');
  assert.equal(literal.state.last.documentExport.plain,true);
  check('literal Word content is generated locally and preserves the selected paper mode metadata');
  await choose('results');
  const attachmentNames=['qa-delayed-paper-a.txt','qa-delayed-paper-b.txt'];
  await page.evaluate(names=>{
    const descriptor=Object.getOwnPropertyDescriptor(File.prototype,'arrayBuffer'),read=File.prototype.arrayBuffer;
    const gate=new Promise(resolve=>{window.__paperQaReleaseFiles=resolve;});window.__paperQaFileReadNames=[];
    File.prototype.arrayBuffer=async function(){if(names.includes(this.name)){window.__paperQaFileReadNames.push(this.name);await gate;}return read.call(this);};
    window.__paperQaRestoreFiles=()=>{if(descriptor)Object.defineProperty(File.prototype,'arrayBuffer',descriptor);else delete File.prototype.arrayBuffer;};
  },attachmentNames);
  await page.locator('#chat-files').setInputFiles([
    {name:attachmentNames[0],mimeType:'text/plain',buffer:Buffer.from('仅用于软件验收的材料A。第一组12份样本。QA_FILE_A_TAIL_184')},
    {name:attachmentNames[1],mimeType:'text/plain',buffer:Buffer.from('仅用于软件验收的材料B。第二组12份样本。QA_FILE_B_TAIL_259')},
  ]);
  await page.waitForFunction(()=>window.__paperQaFileReadNames?.includes('qa-delayed-paper-a.txt'));
  assert.equal(await page.locator('#attachment-tray .attachment-parsing').count(),1);
  await openDailyWorkspace();assert.equal(await page.locator('#attachment-tray .attachment-card').count(),0);
  await page.locator('[data-action="new-chat"]:visible').first().click();
  assert.equal(await page.locator('#attachment-tray .attachment-card').count(),0);
  await openPaperChat();assert.equal(await page.locator('#attachment-tray .attachment-parsing').count(),1);
  await page.evaluate(()=>window.__paperQaReleaseFiles());
  await page.waitForFunction(()=>document.querySelectorAll('#attachment-tray .attachment-ready').length===2&&!document.querySelector('#attachment-tray .attachment-parsing'));
  assert.deepEqual(await page.locator('#attachment-tray .attachment-name').allTextContents(),attachmentNames);
  await page.evaluate(()=>{window.__paperQaRestoreFiles();delete window.__paperQaRestoreFiles;delete window.__paperQaReleaseFiles;});
  const attached=await ask('请只依据两份附件整理当前结果段落，保留各组样本信息。QA_TWO_ATTACHMENTS');
  const attachmentRequest=paperRequest(attached,'results');
  const sentMaterial=JSON.stringify(attachmentRequest.input.messages);assert.ok(sentMaterial.includes('QA_FILE_A_TAIL_184'));assert.ok(sentMaterial.includes('QA_FILE_B_TAIL_259'));
  assert.deepEqual(attached.state.chat.messages.at(-2).attachments.map(item=>item.name),attachmentNames);
  await openDailyWorkspace();assert.equal(await page.locator('#attachment-tray .attachment-card').count(),0);assert.ok(!(await state()).chat);
  check('two delayed paper attachments survive a daily new chat, remain isolated and both reach the model in full');
  await page.locator('[data-action="open-chat"][data-id="qa-restored-paper"]').first().click();
  const legacy=page.locator('[data-route="writing/documents"]:visible');assert.ok(await legacy.count(),'legacy manuscript entry is available from paper chat');
  await legacy.first().click();await page.locator('.writing-workbench').waitFor();assert.equal(new URL(page.url()).hash,'#writing/documents');
  assert.equal(await page.locator('#question').count(),0);check('existing manuscript editor remains reachable from paper chat');
  await openPaperChat();
  for(const [width,height,label] of [[1440,1000,'desktop'],[390,844,'mobile']]){
    await page.setViewportSize({width,height});
    if(label==='mobile')await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().right<=1);
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1);
    for(const section of sections){
      await modeButton(section).scrollIntoViewIfNeeded();
      assert.ok(await modeButton(section).evaluate(node=>{const box=node.getBoundingClientRect(),hit=document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2);return !!hit&&(node===hit||node.contains(hit));}),`${label} ${section} reachable`);
      await choose(section);
    }
    await choose('abstract');await page.locator('#question').scrollIntoViewIfNeeded();
    await page.locator('#toast.visible').waitFor({state:'hidden',timeout:5000});
    layouts.push(await page.evaluate(label=>({label,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,composerWidth:document.querySelector('#question-form').getBoundingClientRect().width,modes:[...document.querySelectorAll('[data-action="paper-mode"]')].map(node=>({section:node.dataset.section,width:node.getBoundingClientRect().width}))}),label));
    await page.screenshot({path:path.join(output,'paper-chat-'+label+'.png'),fullPage:true,animations:'disabled'});
  }
  check('all six modes and composer remain reachable without page overflow at 1440 and 390 pixels');
  assert.deepEqual(errors,[]);assert.deepEqual(resources,[]);assert.deepEqual(blocked,[]);check('no browser errors, missing resources or unexpected external requests');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,layouts,errors,resources,blockedExternalRequests:blocked,modelCalls:records.map(({kind,section,input})=>({kind,section,model:input.model,skillMarker:input.messages[0]?.content.match(/\[YANJI_WRITING_SKILLS:[a-z]+\]/)?.[0]||''}))},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
}catch(error){
  releaseDelayed?.();await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',checks,errors,resources,blocked,error:error.stack,records},null,2));throw error;
}finally{releaseDelayed?.();await browser.close();await new Promise(resolve=>server.close(resolve));}
