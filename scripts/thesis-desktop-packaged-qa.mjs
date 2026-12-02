import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import accountFixture from '../tests/fixtures/desktop-account.cjs';

const executablePath=process.argv[2];
assert.ok(executablePath,'Pass the path to the packaged executable');
const account=await accountFixture.startTestAccount();
const dir=await mkdtemp(path.join(os.tmpdir(),'yanji-packaged-thesis-agent-'));
const marker='paper-read-'+randomUUID();
const documentPath=path.join(dir,'research-notes.txt');
await writeFile(documentPath,marker,'utf8');
const requests=[],errors=[];
const provider=http.createServer(async(req,res)=>{
  try {
    assert.equal(req.url,'/v1/chat/completions');
    let json='';for await(const chunk of req)json+=chunk;
    const body=JSON.parse(json);
    const names=body.tools.map(tool=>tool.function.name).sort();
    assert.deepEqual(names,['list_files','propose_replace','propose_write','read_file','search_files']);
    const receipt=body.messages.findLast(m=>m.role==='tool');
    requests.push(receipt?'receipt':'request');
    if(receipt)assert.equal(JSON.parse(receipt.content).text,marker);
    const message=receipt?{role:'assistant',content:'已读取本机实验记录，内容为 '+marker}
      :{role:'assistant',content:null,tool_calls:[{id:'actual-file-read',type:'function',function:{name:'read_file',arguments:JSON.stringify({path:documentPath})}}]};
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{finish_reason:receipt?'stop':'tool_calls',message}]}));
  } catch(error) {errors.push(error.message);res.writeHead(500);res.end();}
});
await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
const baseUrl='http://127.0.0.1:'+provider.address().port+'/v1';
const env={...process.env,YANJI_LOCAL_ACCOUNT_URL:account.url};
delete env.ELECTRON_RUN_AS_NODE;
let app,page;
try {
  app=await _electron.launch({executablePath,args:['--user-data-dir='+path.join(dir,'profile')],env,timeout:60000});
  page=await app.firstWindow();page.setDefaultTimeout(30000);
  await page.locator('dialog.welcome-intro .welcome-intro-skip').click();
  const login=page.locator('[data-team-form="login"]');
  await login.locator('[name=username]').fill(account.username);
  await login.locator('[name=password]').fill(account.password);
  await login.locator('[type=submit]').click();
  await page.locator('#main').waitFor();
  const id=await page.evaluate(async baseUrl=>{
    const {createThesis,thesisHeading,thesisParagraph}=await import('/thesis-document.js');
    const {openThesisStore}=await import('/thesis-store.js');
    const {initTeam}=await import('/team-client.js');
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'native-qa',name:'本机验收',model:'native-qa',baseUrl},'fixture-key');
    const paper=createThesis({title:'本机代理验收',student:'合成账号',researchScope:'off'});
    const section={id:'intro',title:'绪论',role:'introduction',level:1,numbered:true};
    paper.stage='generated';paper.outline=[section];paper.drafted=[section.id];
    paper.doc={type:'doc',content:[thesisHeading(section),thesisParagraph('临时验收正文。','intro-paragraph')]};
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0);
    return paper.id;
  },baseUrl);
  await page.evaluate(id=>location.hash='writing/thesis/'+id+'/dialogue',id);
  const shield=page.locator('.thesis-workbench [data-desktop-access]').first();
  await shield.click();
  await page.waitForFunction(async()=>Boolean((await window.yanjiDesktop.getAccessMode()).fullComputerAccess));
  const prompt=page.getByRole('textbox',{name:'论文协作消息'});
  await prompt.fill('请读取本机文档 '+documentPath+' 的正文。');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await page.locator('.thesis-message:not(.is-user) .thesis-message-text').filter({hasText:marker}).waitFor({timeout:60000});
  assert.deepEqual(errors,[]);assert.deepEqual(requests,['request','receipt']);
  console.log('PASS packaged thesis dialogue used a real scoped Harness read_file call. The local model received the exact file-only marker and the visible reply contained it.');
} catch(error) {
  console.error('Fixture model observations:',requests,errors);
  if(page)console.error('UI status:',(await page.locator('body').innerText().catch(()=>'' )).slice(-1400));
  throw error;
} finally {
  try {await app?.close();} finally {
    provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));await account.close();
    await rm(dir,{force:true,recursive:true,maxRetries:5,retryDelay:150});
  }
}
