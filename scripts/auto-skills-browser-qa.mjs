// Isolated integration fixture: synthetic model, anonymous account, no provider traffic.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root=path.resolve(fileURLToPath(new URL('../public/',import.meta.url)));
const output=process.env.AUTO_SKILLS_QA_OUTPUT || path.resolve(root,'../../../outputs/auto-skills-20261115');
const records=[], discoveries=[], checks=[], errors=[], blocked=[], layouts=[], resources=[];
const discoveryUrl='https://skills.sh/fixture/research/latex-citations';
const modelAnswer='模拟模型已完成本轮回答。';
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://127.0.0.1');
    res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/account/session')return json(res,{user:null,teams:[],filesReady:false});
    if(url.pathname==='/__qa/v1/chat/completions'){
      let raw='';for await(const chunk of req)raw+=chunk;
      const input=JSON.parse(raw),system=input.messages[0]?.content||'',last=input.messages.at(-1)?.content||'';
      const planning=system.includes('skillIds');
      let question=last;
      if(planning){try{const data=JSON.parse(last);question=data.question||data.task?.question||last;}catch{}}
      const record={kind:planning?'router':'answer',question,input};records.push(record);
      if(planning && question.includes('取消迟到'))await new Promise(resolve=>setTimeout(resolve,1800));
      if(planning && question.includes('服务失败'))return json(res,{error:{message:'Synthetic classifier failure'}},503);
      const skillIds=question.includes('润色')?['nature-polishing']:question.includes('写作')?['nature-writing']:[];
      const wantsRecommendation=question.includes('推荐一个 LaTeX 文献引用技能');
      const discovery=wantsRecommendation||question.includes('LaTeX 文献引用工作流')
        ? {query:'latex citation',requested:wantsRecommendation} : undefined;
      const content=planning
        ? question.includes('坏JSON')?'{':JSON.stringify({skillIds,discovery})
        : wantsRecommendation&&system.includes(discoveryUrl)?`可参考 [LaTeX 文献引用](${discoveryUrl})。`:modelAnswer;
      if(!res.destroyed)return json(res,{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]});
      return;
    }
    if(url.pathname.startsWith('/api/'))return json(res,{error:'No account data in synthetic fixture'},404);
    const relative=decodeURIComponent(url.pathname).replace(/^\/+/,''),target=path.resolve(root,relative||'index.html');
    if(target!==root&&!target.startsWith(root+path.sep))return json(res,{error:'Forbidden'},403);
    const bytes=await readFile(target);res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});res.end(bytes);
  } catch(error){if(!res.destroyed)json(res,{error:error.message},500);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin='http://127.0.0.1:'+server.address().port;
const origin=process.argv[2]?new URL(process.argv[2]).origin:fixtureOrigin;
const browser=await chromium.launch({channel:'msedge',headless:true});
await mkdir(output,{recursive:true});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin&&url.pathname==='/api/skills/discover'){
    discoveries.push(url.searchParams.get('q'));
    return route.fulfill({json:{skills:[{id:'fixture/research/latex-citations',name:'latex-citations',
      source:'fixture/research',installs:1000,url:discoveryUrl}]}});
  }
  if(origin!==fixtureOrigin && url.origin===origin){
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
    if(url.pathname==='/__qa/v1/chat/completions'){
      const response=await fetch(fixtureOrigin+url.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:route.request().postData()});
      return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
    }
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Synthetic QA blocks account and application writes'}});
  }
  if(url.origin===origin || !['http:','https:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{
  if(!localStorage.getItem('auto-skills-qa-initialized')){
    localStorage.setItem('yanji-knowledge-scope','off');
    localStorage.setItem('yanji-selected-figure-skills-v2','[]');
    localStorage.setItem('auto-skills-qa-initialized','1');
  }
});
const page=await context.newPage();
page.on('pageerror',error=>errors.push(error.message));
page.on('console',message=>{if(message.type()==='error')console.log('Browser console: '+message.text()+' '+message.location().url);});
page.on('response',response=>{if(response.status()>=400){resources.push({status:response.status(),url:response.url()});console.log('Resource '+response.status()+' '+response.url());}});
page.setDefaultTimeout(15000);
async function state(){return page.evaluate(()=>{
  const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(chat=>chat.id===data.currentChat);
  return {data,chat,last:chat?.messages?.at(-1),mode:localStorage.getItem('yanji-skill-selection-mode-v1'),manual:JSON.parse(localStorage.getItem('yanji-selected-figure-skills-v2')||'[]')};
});}
async function idle(){await page.waitForFunction(()=>!!document.querySelector('#send')&&!document.querySelector('[data-action="stop-generation"]'));}
async function ask(question){
  const start=records.length;await page.locator('#question').fill(question);await page.locator('#send').click();
  await page.waitForFunction(q=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(chat=>chat.id===data.currentChat);return chat?.messages?.at(-2)?.text===q&&chat?.messages?.at(-1)?.status==='complete';},question);
  await idle();return {state:await state(),requests:records.slice(start)};
}
async function settings(mode){
  const direct=page.locator('[data-action="figure-skills"]:visible');
  if(await direct.count())await direct.first().click();
  else{await page.locator('#composer-tools').click();await page.locator('[data-picker-value="figure-skills"]').click();}
  await page.locator('#skill-selection-mode').selectOption(mode);
}
async function apply(){await page.locator('[data-action="apply-figure-skills"]').click();}
async function ready(){
  await page.locator('#question').waitFor();
  await page.locator('.team-auth-branded [data-action="close-modal"]').click();
}
function check(name){checks.push(name);console.log('PASS '+name);}

try {
  await page.goto(origin,{waitUntil:'domcontentloaded'});await ready();
  await page.evaluate(async base=>{const {saveConfiguredModel}=await import('/model-store.js');await saveConfiguredModel({id:'qa',name:'Synthetic model',model:'qa-model',baseUrl:base+'/__qa/v1'},'synthetic-qa-key');},origin);
  let result=await ask('请润色这段话：Our method improve accuracy.');
  assert.deepEqual(result.state.last.skillIds,['nature-polishing']);assert.equal(result.state.last.skillSelection,'automatic');
  assert.ok(result.requests.find(record=>record.kind==='answer').input.messages[0].content.includes('Nature 学术润色'));
  assert.equal(await page.locator('.reply-skill').count(),0);
  assert.deepEqual(result.state.manual,[]);check('default automatic polishing injects selected skill and keeps manual selection empty');
  result=await ask('请为论文写作一个摘要草稿，依据结论：方法能够降低计算成本。');
  assert.deepEqual(result.state.last.skillIds,['nature-writing']);check('each new turn chooses its current skill');
  result=await ask('你好');assert.deepEqual(result.state.last.skillIds,[]);check('social turn needs no skill');
  assert.deepEqual(discoveries,[]);
  result=await ask('请帮我完成 LaTeX 文献引用工作流，样例名称为内部项目甲。');
  assert.deepEqual(discoveries,['latex citation']);
  const implicitPrompt=result.requests.find(record=>record.kind==='answer').input.messages[0].content;
  assert.match(implicitPrompt,/latex-citations/);assert.ok(!implicitPrompt.includes(discoveryUrl));
  assert.equal(result.state.last.text,modelAnswer);
  assert.equal(await page.locator('.reply-skill').count(),0);
  check('the model can look up a skill without exposing routing in the reply or sending the original question');
  result=await ask('请推荐一个 LaTeX 文献引用技能。');
  assert.deepEqual(discoveries,['latex citation','latex citation']);
  assert.ok(result.requests.find(record=>record.kind==='answer').input.messages[0].content.includes(discoveryUrl));
  assert.equal(await page.locator('.reply-text a[href="'+discoveryUrl+'"]').count(),1);
  check('an explicit request for a skill returns a directory candidate');
  result=await ask('请不要联网，帮我解释 LaTeX 文献引用工作流。');
  assert.deepEqual(discoveries,['latex citation','latex citation']);
  assert.equal(result.state.last.text,modelAnswer);
  check('the model cannot send a skill search when the user requests offline work');
  await page.reload({waitUntil:'domcontentloaded'});await ready();
  result=await ask('请润色这段话：This result support the claim.');assert.deepEqual(result.state.last.skillIds,['nature-polishing']);
  const firstChat=result.state.chat.id;
  await page.locator('[data-action="new-chat"]:visible').first().click();
  await page.locator('[data-action="open-chat"][data-id="'+firstChat+'"]').first().click();
  result=await ask('请继续论文写作，生成讨论部分。');assert.deepEqual(result.state.last.skillIds,['nature-writing']);assert.deepEqual(result.state.manual,[]);
  check('reload and history keep automatic routing instead of pinning previous skills');
  await settings('manual');
  const card=page.locator('[data-action="toggle-figure-skill"][data-id="nature-polishing"]');
  if(await card.getAttribute('aria-pressed')!=='true')await card.click();
  await apply();result=await ask('请进行论文写作。');assert.deepEqual(result.state.last.skillIds,['nature-polishing']);assert.equal(result.state.last.skillSelection,'manual');assert.equal(result.requests.filter(record=>record.kind==='router').length,0);
  check('manual selection bypasses automatic classification');
  await settings('off');await apply();result=await ask('请润色这段话：The result are robust.');assert.deepEqual(result.state.last.skillIds,[]);assert.equal(result.requests.filter(record=>record.kind==='router').length,0);check('off mode has no skill and no classifier request');
  await settings('auto');await apply();
  for(const question of ['坏JSON，请润色这段话。','服务失败，请润色这段话。']){
    result=await ask(question);assert.deepEqual(result.state.last.skillIds,[]);assert.equal(result.state.last.skillSelection,'fallback');
    const answer=result.requests.find(record=>record.kind==='answer');
    assert.ok(answer);assert.equal(result.state.last.text,modelAnswer);
    assert.doesNotMatch(answer.input.messages[0].content,/自动选择未完成|自动选择超时/);
    assert.equal(await page.getByText(/Skill 自动选择(?:未完成|超时)/).count(),0);
  }
  check('malformed and failed classification both silently continue normal chat');
  await page.evaluate(()=>{
    const key='yanji-workspace-v1', data=JSON.parse(localStorage.getItem(key));
    data.chats.find(chat=>chat.id===data.currentChat).messages.at(-1).skillWarning='Skill 自动选择超时，本轮继续普通对话。';
    localStorage.setItem(key,JSON.stringify(data));
  });
  await page.reload({waitUntil:'domcontentloaded'});await ready();
  assert.equal(await page.getByText('Skill 自动选择超时，本轮继续普通对话。').count(),0);
  assert.ok(await page.locator('.reply-text').last().getByText(modelAnswer).isVisible());
  check('historical skill warnings stay hidden and preserve the original reply');
  const before=await state(),start=records.length;
  const lateRequest=page.waitForRequest(request=>request.url().endsWith('/__qa/v1/chat/completions')&&request.postData()?.includes('取消迟到'));
  await page.locator('#question').fill('取消迟到，请润色这段话。');await page.locator('#send').click();await lateRequest;
  await page.waitForFunction(()=>document.querySelector('#retrieval-progress')?.textContent==='正在准备回复…');
  await page.locator('[data-action="stop-generation"]').click();await idle();
  await new Promise(resolve=>setTimeout(resolve,2300));
  assert.equal((await state()).chat.messages.length,before.chat.messages.length);assert.equal(records.slice(start).some(record=>record.kind==='answer'),false);check('cancelled preparation cannot append a late response');
  await page.locator('#question').fill('');
  for(const [width,height,label] of [[1440,1000,'desktop'],[390,844,'mobile']]){
    await page.setViewportSize({width,height});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await settings('auto');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.locator('#toast.visible').waitFor({state:'hidden',timeout:5000});
    layouts.push(await page.evaluate(label=>{
      const modal=document.querySelector('#modal-root .modal'),footer=modal.querySelector('.skill-apply-footer');
      return {label,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,modalOpacity:getComputedStyle(modal).opacity,modalBackground:getComputedStyle(modal).backgroundColor,footerBackground:getComputedStyle(footer).backgroundColor};
    },label));
    await page.screenshot({path:path.join(output,'skills-'+label+'.png'),fullPage:true,animations:'disabled'});await apply();
  }
  check('desktop and mobile mode controls have no page overflow');
  await page.setViewportSize({width:1440,height:1000});
  result=await ask('调用 Nature 学术润色 skill 帮我修改这段话：This result are clear.');
  assert.deepEqual(result.state.last.skillIds,['nature-polishing']);assert.equal(result.state.last.skillSelection,'explicit');
  assert.equal(result.requests.filter(record=>record.kind==='router').length,0);check('a skill named directly in chat is applied without opening the picker');
  result=await ask('请继续论文写作，生成一段引言。');assert.deepEqual(result.state.last.skillIds,['nature-writing']);
  assert.ok(result.requests.some(record=>record.kind==='router'));assert.deepEqual(result.state.manual,['nature-polishing']);check('a skill named in chat applies only to its own turn');
  result=await ask('使用 nature-writing 和 nature-polishing 这两个 skill，起草并润色摘要。');
  assert.deepEqual(result.state.last.skillIds,['nature-writing','nature-polishing']);assert.equal(result.state.last.skillSelection,'explicit');
  assert.equal(result.requests.filter(record=>record.kind==='router').length,0);check('multiple skills can be named together in chat');
  await settings('manual');
  await page.locator('[data-action="toggle-figure-skill"][data-id="nature-polishing"]').click();
  await page.locator('[data-action="toggle-figure-skill"][data-id="nature-reviewer"]').click();await apply();
  result=await ask('调用 Nature 学术润色 skill 帮我修改这段话：We shows results.');
  assert.deepEqual(result.state.last.skillIds,['nature-polishing']);assert.deepEqual(result.state.chat.manualSkillIds,['nature-reviewer']);
  const manualChat=result.state.chat.id;
  await page.locator('[data-action="new-chat"]:visible').first().click();
  await page.locator('[data-action="open-chat"][data-id="'+manualChat+'"]').first().click();
  assert.deepEqual((await state()).manual,['nature-reviewer']);
  result=await ask('请审查这份稿件的主要问题。');assert.deepEqual(result.state.last.skillIds,['nature-reviewer']);
  assert.equal(result.state.last.skillSelection,'manual');assert.equal(result.requests.filter(record=>record.kind==='router').length,0);
  check('history restores the saved manual choice instead of a one-turn explicit override');
  result=await ask('不要用投稿预审 skill，解释这个概念。');
  assert.deepEqual(result.state.last.skillIds,[]);assert.deepEqual(result.state.manual,['nature-reviewer']);
  assert.equal(result.requests.filter(record=>record.kind==='router').length,0);
  check('a named skill can be excluded for one turn without changing saved manual choices');
  assert.deepEqual(errors,[]);check('no browser runtime errors');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,layouts,errors,resources,blockedExternalRequests:blocked,modelCalls:records.map(({kind,question,input})=>({kind,question,model:input.model,skillRules:kind==='answer'?input.messages[0].content.includes('科研 Skill'):undefined}))},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
} catch(error){
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',checks,errors,resources,error:error.stack,records},null,2));throw error;
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
