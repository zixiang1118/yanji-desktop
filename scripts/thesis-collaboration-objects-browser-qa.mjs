import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, _electron } from 'playwright-core';
import accountFixture from '../tests/fixtures/desktop-account.cjs';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const source = '请求由接入层接收，经业务层审批后写入存储层。';
const shared = '两个阶段都需要单独登记。';
const rows = [['模块','职责'],['接入层','接收请求'],['业务层','审批'],['存储层','写入']];
const caption = '请求处理架构';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120"><rect width="360" height="120" fill="white"/><path d="M60 60H300" stroke="black"/><g font-size="16"><text x="20" y="45">接入层</text><text x="145" y="45">业务层</text><text x="260" y="45">存储层</text></g></svg>';
const passive = '你建议这段配什么架构图？只在对话中说明。';
const unclear = '请在“' + shared + '”之后插入一个架构图。';
const stages = [], issues = [];
let pending = false;
let drawGate;
async function respond({model,messages}) {
  const stage = messages[0].content.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
  const input = JSON.parse(messages[1].content);
  stages.push(stage);
  if (stage === 'CHANGE_PLAN') {
    if (input.question === passive) return {action:'answer',destination:'reply',reply:'可以按接入、业务、存储三层展开。'};
    return {action:'insertVisual',destination:'manuscript',kind:input.question?.includes('表格') ? 'table' : 'figure',blockIds:['design-p']};
  }
  if (stage === 'DRAW_SVG') {
    assert.equal(model,'fixture-drawing');
    assert.match(JSON.stringify(input),/接入层/);
    if (drawGate) { drawGate.started.resolve(); await drawGate.release.promise; }
    return {caption,svg};
  }
  if (stage === 'BIND_CHART') {
    const source=input.sources.find(item=>item.id==='timing');
    assert.deepEqual(source.columns,['轮次','耗时']);
    return {sourceId:source.id,x:'轮次',y:'耗时',chartType:'bar'};
  }
  assert.equal(stage,'GENERATE_TABLE');
  assert.equal(model,'fixture-writer');
  assert.match(JSON.stringify(input),/业务层/);
  return {caption:pending ? '已有表题' : '模块职责',rows};
}

const provider = createServer(async (req,res) => {
  const cors = {'Access-Control-Allow-Origin':req.headers.origin || '*','Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':req.headers['access-control-request-headers'] || 'Content-Type, Authorization'};
  if (req.method === 'OPTIONS') { res.writeHead(204,cors); res.end(); return; }
  try {
    assert.equal(req.url,'/v1/chat/completions');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const value = await respond(JSON.parse(Buffer.concat(chunks)));
    res.writeHead(200,{...cors,'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}));
  } catch (error) {
    issues.push(error.message);
    res.writeHead(422,{...cors,'Content-Type':'application/json'});
    res.end(JSON.stringify({error:{message:'Fixture error'}}));
  }
});
await new Promise(resolve => provider.listen(0,'127.0.0.1',resolve));
const modelUrl = 'http://127.0.0.1:' + provider.address().port + '/v1';
const arg = process.argv[2] || 'http://127.0.0.1:8794';
let browser, app, account, profile, page;
try {
  if (/\.exe$/i.test(arg)) {
    account = await accountFixture.startTestAccount();
    profile = await mkdtemp(path.join(tmpdir(),'yanji-visual-collaboration-'));
    const env = {...process.env,YANJI_LOCAL_ACCOUNT_URL:account.url};
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({executablePath:path.resolve(arg),args:['--user-data-dir='+profile],env,timeout:60000});
    assert.equal(path.resolve(await app.evaluate(({app}) => app.getPath('userData'))),path.resolve(profile));
    page = await app.firstWindow();
    await app.evaluate(({BrowserWindow}) => {
      const win=BrowserWindow.getAllWindows()[0];
      win.webContents.setBackgroundThrottling(false);
      win.hide();
    });
    await page.locator('dialog.welcome-intro .welcome-intro-skip').click();
    const login = page.locator('[data-team-form="login"]');
    await login.locator('[name=username]').fill(account.username);
    await login.locator('[name=password]').fill(account.password);
    await login.locator('[type=submit]').click();
    await page.locator('#main').waitFor();
  } else {
    browser = await chromium.launch({channel:'msedge',headless:true});
    const context = await browser.newContext({viewport:{width:1440,height:920}});
    await installThesisTestAccount(context);
    page = await context.newPage();
    await page.goto(arg+'/#writing/thesis',{waitUntil:'domcontentloaded'});
  }
  page.setDefaultTimeout(15000);
  page.on('pageerror',error => issues.push(error.message));
  const id = await page.evaluate(async ({source,shared,modelUrl}) => {
    const {createThesis,thesisHeading,thesisParagraph,thesisModelBlocks} = await import('/thesis-document.js');
    const {openThesisStore} = await import('/thesis-store.js');
    const {initTeam} = await import('/team-client.js');
    const {saveConfiguredModel} = await import('/model-store.js');
    const {setThesisRoleModelSelection} = await import('/thesis-model-roles.js');
    const owner = (await initTeam()).user.id;
    for (const role of ['writer','drawing']) {
      const id = 'fixture-' + role;
      await saveConfiguredModel({id,name:id,model:id,baseUrl:modelUrl},'fixture-key');
      setThesisRoleModelSelection(role,id);
    }
    const s = {id:'design',title:'系统设计',role:'design',level:1,numbered:true};
    const t = createThesis({title:'请求处理系统验证',researchScope:'off'});
    t.stage='generated'; t.outline=[s]; t.drafted=[s.id];
    t.doc.content=[thesisHeading(s),thesisParagraph(source,'design-p'),thesisParagraph(shared,'first-p'),
      thesisParagraph('业务层负责审批。','table-p'),thesisParagraph(shared,'last-p'),
      ...thesisModelBlocks([{id:'pending-table',type:'table',taskKey:'workflow',caption:'已有表题',rows:[['模块','职责'],['接入层','']],missing:'根据本节的模块说明填写职责。'},
        {id:'other-table',type:'table',taskKey:'workflow',caption:'其他待补表',rows:[['模块','职责'],['','']],missing:'核对第二种方案。'},
        {id:'timing',type:'table',caption:'耗时记录',rows:[['轮次','耗时'],['一','8'],['二','13']]},
        {id:'unrelated',type:'pending',label:'测试记录',text:'作者还需提交测试记录。',category:'material'}],[])];
    await (await openThesisStore(owner)).save(t,0);
    return t.id;
  },{source,shared,modelUrl});
  await page.evaluate(id => {location.hash='writing/thesis/'+id+'/manuscript';},id);
  await page.reload({waitUntil:'domcontentloaded'});
  const editor=page.locator('.thesis-prose[contenteditable=true]');
  const field=page.getByRole('textbox',{name:'论文协作消息'});
  const replies=page.locator('.thesis-message:not(.is-user) .thesis-message-text');
  await editor.waitFor();
  const read = () => page.evaluate(async id => {
    const {openThesisStore} = await import('/thesis-store.js');
    const {initTeam} = await import('/team-client.js');
    const {thesisNodeText,thesisObjectMissing} = await import('/thesis-document.js');
    const rec=(await (await openThesisStore((await initTeam()).user.id)).list()).find(r=>r.paper.id===id).paper;
    return rec.doc.content.map(node=>({id:node.attrs.thesisId,type:node.type,caption:node.attrs.caption,
      words:thesisNodeText(node),svg:node.attrs.svg,tableId:node.attrs.tableId,missing:thesisObjectMissing(node),
      ...(node.type==='thesisTable'?{rows:node.content[0].content.map(row=>row.content.map(cell=>thesisNodeText(cell)))}:{})}));
  },id);
  async function select(blockId, phrase) {
    await page.locator('[data-thesis-start-request]').click();
    const paragraph=editor.locator('[data-thesis-anchor="'+blockId+'"]');
    await paragraph.scrollIntoViewIfNeeded();
    const [start,end]=await paragraph.evaluate((node,phrase)=>{
      const text=node.firstChild, offset=text.textContent.indexOf(phrase), range=document.createRange();
      if(offset===-1) throw Error('选段超出测试段落');
      return [offset,offset+phrase.length].map(i=>{
        range.setStart(text,i); range.collapse(true);
        const rect=range.getBoundingClientRect();
        return {x:rect.x,y:rect.top+rect.height/2};
      });
    },phrase);
    await page.mouse.move(start.x,start.y);
    await page.mouse.down();
    await page.mouse.move(end.x,end.y,{steps:12});
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>getSelection().toString()),phrase);
    await page.locator('[data-thesis-selection-request]').click();
    await page.locator('[data-thesis-float-quote]').getByText(phrase,{exact:true}).waitFor();
  }
  async function submit(question) {
    const before=await replies.count();
    await field.fill(question);
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await replies.nth(before).waitFor();
    await page.getByRole('button',{name:'停止生成',exact:true}).waitFor({state:'detached'});
    return replies.nth(before).innerText();
  }
  await select('design-p','接入层接收，经业务层审批后写入存储层');
  await submit('基于这个插入一个架构图');
  const figureDoc=await read(), figure=figureDoc[figureDoc.findIndex(n=>n.id==='design-p')+1];
  assert.equal(figure.type,'thesisFigure');
  assert.equal(figureDoc.find(n=>n.id==='design-p').words,source);
  assert.match(figure.svg,/接入层/);
  await editor.locator('.thesis-widget-figure img').waitFor();
  await select('table-p','业务层');
  await submit('请在选段后插入一个表格，列出模块与职责：接入层接收请求，业务层审批，存储层写入。');
  const tableDoc=await read(),table=tableDoc[tableDoc.findIndex(n=>n.id==='table-p')+1];
  assert.equal(table.type,'thesisTable');
  assert.deepEqual(table.rows,rows);
  await editor.getByText('模块职责',{exact:false}).first().waitFor();
  console.log('PASS 使用选段生成可显示的架构图和可编辑表格并保存到相应段后');

  await select('design-p','接入层接收');
  const beforePassive = stages.length;
  const answer=await submit(passive);
  assert.match(answer,/接入、业务、存储/);
  assert.ok(!stages.slice(beforePassive).some(stage=>['DRAW_SVG','GENERATE_TABLE'].includes(stage)));
  assert.deepEqual(await read(),tableDoc);
  const beforeAmbiguous=stages.length;
  assert.match(await submit(unclear),/选|位置|定位|匹配|多处/);
  assert.ok(!stages.slice(beforeAmbiguous).includes('DRAW_SVG'));
  assert.deepEqual(await read(),tableDoc);
  await select('design-p','接入层接收');
  const body=editor.locator('[data-thesis-anchor="design-p"]');
  await body.click(); await page.keyboard.press('Home'); await page.keyboard.insertText('更新。');
  await field.fill('基于这个插入一个架构图');
  const beforeStale=stages.length;
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await page.getByText(/原文已变动|重新选|重新引用/).last().waitFor();
  assert.equal(stages.length,beforeStale);
  assert.equal(await editor.locator('.thesis-widget-figure').count(),1);
  await page.locator('[data-thesis-cancel-request]').click();
  await select('design-p','接入层接收');
  drawGate={started:Promise.withResolvers(),release:Promise.withResolvers()};
  const concurrent=submit('基于这个插入一个架构图');
  try {
    await Promise.race([drawGate.started.promise,concurrent.then(()=>{throw Error('未进入绘图步骤')})]);
    await body.click(); await page.keyboard.press('Home'); await page.keyboard.insertText('复核。');
  } finally { drawGate.release.resolve(); }
  assert.match(await concurrent,/变|重新选|重新引用/);
  drawGate=null;
  assert.equal(await editor.locator('.thesis-widget-figure').count(),1);
  console.log('PASS 普通建议只回复，重复引文和过期选段保持原有图表');

  await page.locator('[data-thesis-action="objects"]').click();
  const modal=page.locator('dialog[open]');
  await modal.locator('[data-thesis-action="generate-at-pending"][data-group][data-id="pending-table"]').click();
  const form=modal.locator('[data-thesis-form="generate-at-pending"]');
  assert.equal(await form.locator('[name="target"]').inputValue(),'');
  assert.ok(await form.locator('[type="submit"]').isDisabled());
  await form.locator('[name="target"]').selectOption('pending-table');
  await form.locator('[name="question"]').fill('接入层接收请求，业务层审批，存储层写入，请据此填写模块与职责。');
  pending=true;
  await form.getByRole('button',{name:'生成并填入此处'}).click();
  await page.waitForFunction(()=>location.hash.endsWith('/dialogue'));
  await page.getByRole('button',{name:'停止生成',exact:true}).waitFor({state:'detached'});
  await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  await editor.locator('[data-thesis-anchor="pending-table"]').getByText('存储层',{exact:true}).waitFor();
  const finalDoc=await read(),filled=finalDoc.find(n=>n.id==='pending-table');
  assert.equal(filled.caption,'已有表题');
  assert.deepEqual(filled.rows,rows);
  assert.ok(!filled.missing);
  assert.deepEqual(finalDoc.map(n=>n.id),tableDoc.map(n=>n.id));
  assert.deepEqual(finalDoc.find(n=>n.id==='other-table'),tableDoc.find(n=>n.id==='other-table'));
  assert.equal(finalDoc.find(n=>n.id==='unrelated').type,'thesisPending');
  await page.reload({waitUntil:'domcontentloaded'}); await editor.waitFor();
  assert.deepEqual(await read(),finalDoc);
  await select('table-p','业务层');
  await submit('请在这里插入柱状图，使用耗时记录的实测数据。');
  const withChart=await read(),chart=withChart[withChart.findIndex(n=>n.id==='table-p')+1];
  assert.equal(chart.tableId,'timing');
  const image=editor.locator('[data-thesis-anchor="'+chart.id+'"] img');
  await image.waitFor();
  assert.match(await image.evaluate(async node=>(await fetch(node.src)).text()),/耗时/);
  assert.deepEqual(issues,[]);
  console.log('PASS 在待补原位填表并保留其他对象，重开后仍在；实测柱状图绑定原表并正常显示');
} catch (error) {
  console.error('Model stages',stages,'fixture errors',issues);
  if(page) console.error((await page.locator('body').innerText().catch(()=>'')).slice(-1600));
  throw error;
} finally {
  drawGate?.release.resolve();
  await app?.close();
  await browser?.close();
  await account?.close();
  provider.closeAllConnections();
  await new Promise(resolve=>provider.close(resolve));
  if(profile) {
    assert.equal(path.dirname(path.resolve(profile)),path.resolve(tmpdir()));
    assert.ok(path.basename(profile).startsWith('yanji-visual-collaboration-'));
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  }
}
