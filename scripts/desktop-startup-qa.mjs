// Runs the real Electron window and local account handler using a disposable profile.
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {_electron} from 'playwright-core';
const require=createRequire(import.meta.url);
const {startTestAccount}=require('../tests/fixtures/desktop-account.cjs');
const account=await startTestAccount();
const profile=await mkdtemp(path.join(os.tmpdir(),'yanji-startup-'));
const packaged=process.argv[2],env={...process.env,YANJI_LOCAL_ACCOUNT_URL:account.url};
delete env.ELECTRON_RUN_AS_NODE;
const issues=[];
const thesisTitle='桌面毕设导入验收';
const thesisBody='这段正文用于验证桌面端导入、显示和重新打开。文献作者为 Şahin。';
let app,page,closedAccount=false;
let thesisRoute;
const responses=[],captured=new Set();
async function launch(){
  app=await _electron.launch({executablePath:packaged||require('electron'),
    args:[...(packaged?[]:['.']),'--user-data-dir='+profile],env,timeout:60000});
  page=await app.firstWindow();page.setDefaultTimeout(15000);
  page.on('pageerror',err=>issues.push(err.message));
  page.on('response',r=>{const p=new URL(r.url()).pathname;if(p.startsWith('/api/account'))responses.push([p,r.status()]);});
}
async function screenshot(name){
  if(!process.env.YANJI_QA_SCREENSHOTS||captured.has(name))return;
  captured.add(name);
  await mkdir(process.env.YANJI_QA_SCREENSHOTS,{recursive:true});
  await page.screenshot({path:path.join(process.env.YANJI_QA_SCREENSHOTS,name+'.png')});
}
async function assertDarkManuscript(){
  const colors=await page.locator('.thesis-paper').evaluate(paper=>{
    const rgb=value=>value.match(/[\d.]+/g).map(Number);
    return {
      background:rgb(getComputedStyle(paper.querySelector('.thesis-page-sheet') || paper).backgroundColor),
      text:rgb(getComputedStyle(paper.querySelector('.tiptap p')).color)
    };
  });
  assert.ok(colors.background.slice(0,3).every(channel=>channel<=40) && (colors.background[3]??1)===1,
    'manuscript must use an opaque black paper');
  assert.ok(colors.text.slice(0,3).every(channel=>channel>=180),'default manuscript text must be light');
}
async function assertCold(automatic=false){
  const intro=page.locator('dialog.welcome-intro');
  await intro.waitFor();assert.equal(await page.locator('#main,[data-team-form]').count(),0);
  assert.equal(await page.locator('.welcome-intro-lettering').count(),1);
  await screenshot('desktop-original-intro');
  if(automatic){
    await intro.waitFor({state:'detached',timeout:7500});
  }else await page.evaluate(()=>document.querySelector('dialog.welcome-intro[open] .welcome-intro-skip')?.click());
}
async function noIntroOnNavigation(task){
  const hits=[];
  const marker=req=>{if(new URL(req.url()).pathname.endsWith('/welcome-intro.js'))hits.push(req.url());};
  page.on('request',marker);
  try{await task();assert.equal(hits.length,0,'unexpected new welcome animation on hot navigation');}
  finally{page.off('request',marker);}
}
async function login(){
  const form=page.locator('[data-team-form="login"]');await form.waitFor();
  await form.locator('[name=username]').fill(account.username);await form.locator('[name=password]').fill(account.password);
  await noIntroOnNavigation(async()=>{await form.locator('[type=submit]').click();await page.locator('#main').waitFor();});
  assert.equal(await page.locator('[data-team-form],dialog.welcome-intro').count(),0);
}
try{
  await launch();await assertCold();
  const form=page.locator('[data-team-form="login"]');await form.waitFor();
  assert.equal(await page.locator('#main').count(),0);await page.keyboard.press('Escape');await form.waitFor();
  await form.locator('[data-team-action=register]').click();
  await page.locator('[data-team-form=register] [name=academicRole]').first().waitFor({state:'attached'});
  await page.locator('[data-team-action=login]').click();
  await screenshot('desktop-original-sign-in');
  await login();
  await noIntroOnNavigation(async()=>{await page.reload();await page.locator('#main').waitFor();});
  await noIntroOnNavigation(async()=>{
    await page.evaluate(()=>location.hash='graduation');
    await page.getByRole('heading',{name:'本科毕设论文工作台',exact:true}).waitFor();
    await page.getByRole('button',{name:'从已有稿开始',exact:true}).click();
    const form=page.locator('.thesis-import-form');
    await form.getByText('粘贴正文',{exact:true}).click();
    await form.locator('[name=title]').fill(thesisTitle);
    await form.locator('[name=manuscript]').fill('# 绪论\n'+thesisBody);
    await form.getByRole('button',{name:'预览章节'}).click();
    await form.getByRole('button',{name:'导入并打开'}).click();
    await page.locator('.tiptap').getByText(thesisBody,{exact:true}).waitFor();
    await assertDarkManuscript();
    thesisRoute=new URL(page.url()).hash;
    assert.match(thesisRoute,/^#writing\/thesis\/[^/]+\/manuscript$/);
    const docked=page.locator('.thesis-manuscript[data-thesis-chat-layout="sidebar"] [data-thesis-float-panel]');
    const dockedQuestion=docked.getByRole('textbox',{name:'论文协作消息'});
    const fullscreenControl=page.locator('[data-thesis-manuscript-fullscreen]');
    const immersive=page.locator('.thesis-manuscript[data-thesis-chat-layout="floating"]');
    const launcher=immersive.locator('[data-thesis-float-launcher]');
    const floating=immersive.locator('[data-thesis-float-panel]');
    const floatingLog=floating.locator('[data-thesis-float-log]');
    const floatingQuestion=floating.getByRole('textbox',{name:'论文协作消息'});
    const floatingMinimize=floating.getByRole('button',{name:'收起为四角星',exact:true});
    const waitForFloatingStage=stage=>immersive.locator(`.thesis-float[data-chat-stage="${stage}"]`).waitFor({state:'attached'});
    await dockedQuestion.fill('桌面侧栏输入验收');
    assert.equal(await dockedQuestion.inputValue(),'桌面侧栏输入验收');
    await screenshot('desktop-thesis-docked-chat');
    await dockedQuestion.clear();
    const paragraph=page.locator('.tiptap').getByText(thesisBody,{exact:true});
    const useSelection=page.locator('[data-thesis-selection-request]');
    async function selectExcerpt(excerpt) {
      await paragraph.scrollIntoViewIfNeeded();
      const [start,end]=await paragraph.evaluate((node,text)=>{
        const range=document.createRange();
        const offset=node.firstChild.textContent.indexOf(text);
        return [offset,offset+text.length].map(offset=>{
          range.setStart(node.firstChild,offset);
          range.collapse(true);
          const box=range.getBoundingClientRect();
          return { x:box.x,y:box.y+box.height/2 };
        });
      },excerpt);
      await page.mouse.move(start.x,start.y);
      await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:8});
      await page.mouse.up();
      assert.equal(await page.evaluate(()=>getSelection().toString()),excerpt);
    }
    await selectExcerpt('这段正文');
    assert.equal(await useSelection.isVisible(),false);
    await docked.locator('[data-thesis-start-request]').click();
    await selectExcerpt('验证桌面端');
    await useSelection.click();
    await docked.locator('[data-thesis-float-quote]').getByText('验证桌面端',{exact:true}).waitFor();
    await docked.locator('[data-thesis-cancel-request]').click();
    await selectExcerpt('重新打开');
    assert.equal(await useSelection.isVisible(),false);
    console.log('PASS packaged manuscript selection activates by explicit request and resets on cancel');
    await fullscreenControl.click();
    await docked.waitFor({state:'hidden'});
    await waitForFloatingStage('launcher');
    await launcher.waitFor();
    await immersive.locator('.thesis-page-sheet').first().waitFor();
    await assertDarkManuscript();
    assert.equal(await floating.isVisible(),false);
    const bounds=await immersive.boundingBox();
    const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
    assert.ok(bounds.x<=24 && bounds.x+bounds.width>=viewport.width-24 && bounds.y+bounds.height>=viewport.height-24);
    const desktopTitlebar=await page.locator('#desktop-titlebar').boundingBox();
    if(desktopTitlebar)assert.ok(bounds.y>=desktopTitlebar.y+desktopTitlebar.height-1);
    await screenshot('desktop-thesis-immersive');
    await app.evaluate(({ BrowserWindow }) => {
      // Check the Electron command without reading or changing the user's clipboard.
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const paste = contents.paste;
      contents.thesisPasteForQA = new Promise(resolve => {
        contents.paste = () => { contents.paste = paste; resolve(true); };
      });
    });
    await selectExcerpt('这段正文');
    await page.keyboard.press('Shift+F10');
    await page.getByRole('dialog', { name:'文字编辑菜单' }).getByRole('button', { name:'粘贴', exact:true }).click();
    const nativePaste = await app.evaluate(({ BrowserWindow }) => Promise.race([
      BrowserWindow.getAllWindows()[0].webContents.thesisPasteForQA,
      new Promise(resolve => setTimeout(() => resolve(false), 5000))
    ]));
    assert.ok(nativePaste, 'the fullscreen menu must request native paste');
    console.log('PASS fullscreen manuscript menu requests native Electron paste');
    await launcher.click();
    await waitForFloatingStage('composer');
    await floatingQuestion.waitFor();
    assert.equal(await launcher.isVisible(),false);
    assert.equal(await floatingLog.isVisible(),false);
    assert.equal((await floatingMinimize.textContent()).trim(),'−');
    await screenshot('desktop-thesis-floating-composer');
    await floatingQuestion.click();
    await waitForFloatingStage('history');
    await floatingLog.waitFor();
    assert.equal(await floatingQuestion.evaluate(field=>document.activeElement===field),true);
    await floatingQuestion.fill('全屏协作草稿验收');
    await floatingMinimize.click();
    await waitForFloatingStage('launcher');
    await launcher.click();
    await waitForFloatingStage('composer');
    assert.equal(await floatingLog.isVisible(),false);
    assert.equal(await floatingQuestion.inputValue(),'全屏协作草稿验收');
    await floatingQuestion.click();
    await waitForFloatingStage('history');
    assert.equal(await floatingQuestion.inputValue(),'全屏协作草稿验收');
    await floatingQuestion.clear();
    assert.equal(new URL(page.url()).hash,thesisRoute);
    await screenshot('desktop-thesis-floating-chat');
    await page.keyboard.press('Escape');
    await waitForFloatingStage('launcher');
    await floating.waitFor({state:'hidden'});
    await launcher.waitFor();
    await fullscreenControl.click();
    await dockedQuestion.waitFor();
    assert.equal(await launcher.isVisible(),false);
    assert.equal(new URL(page.url()).hash,thesisRoute);
    await page.getByRole('button',{name:'预览与导出',exact:true}).click();
    const preview=page.locator('[data-thesis-pdf]');
    await preview.waitFor({timeout:45000});
    assert.equal(await preview.evaluate(async frame=>(await (await fetch(frame.src)).text()).slice(0,5)), '%PDF-');
    // Blob creation precedes Chromium's native PDF paint. Wait for paper in the dark viewer.
    const viewerBounds=await preview.boundingBox();
    const viewerRect=Object.fromEntries(Object.entries(viewerBounds).map(([key,value])=>[key,Math.round(value)]));
    const deadline=Date.now()+20000;
    let paperVisible=false;
    while (!paperVisible && Date.now()<deadline) {
      paperVisible=await app.evaluate(async ({BrowserWindow},rect)=>{
        const image=await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect);
        const pixels=image.resize({width:64,height:64}).toBitmap();
        let paper=0;
        for(let index=0;index<pixels.length;index+=4){
          if(Math.min(pixels[index],pixels[index+1],pixels[index+2])>240)paper++;
        }
        return paper>pixels.length/4*0.2;
      },viewerRect);
      if(!paperVisible)await new Promise(resolve=>setTimeout(resolve,200));
    }
    assert.ok(paperVisible,'native PDF viewer must paint the manuscript');
    await screenshot('desktop-thesis-pdf-preview');
  });
  console.log('PASS cold logged-out original intro, login and registration forms, login, refresh and hot navigation');
  await app.close();app=null;
  await launch();await assertCold(true);await page.locator('#main').waitFor();
  assert.equal(await page.locator('[data-team-form]').count(),0);
  await screenshot('desktop-local-workspace');
  await page.evaluate(value=>location.hash=value,thesisRoute);
  await page.locator('.tiptap').getByText(thesisBody,{exact:true}).waitFor();
  await assertDarkManuscript();
  await screenshot('desktop-thesis-manuscript');
  await page.getByRole('button',{name:'我的毕设',exact:true}).click();
  const thesisDrawer=page.locator('.thesis-dialog.is-drawer[open]');
  await thesisDrawer.getByText(thesisTitle,{exact:true}).waitFor();
  if(await page.locator('#desktop-titlebar').isVisible()){
    const titlebar=await page.locator('#desktop-titlebar').boundingBox();
    assert.ok((await thesisDrawer.boundingBox()).y>=titlebar.y+titlebar.height);
  }
  await thesisDrawer.getByRole('button',{name:'关闭',exact:true}).click();
  console.log('PASS reopened authenticated process replays original intro to completion and restores workspace');
  await noIntroOnNavigation(async()=>{
    await page.locator('[data-profile-trigger]').click();await page.locator('[data-team-action=logout]').first().click();
    await page.locator('[data-team-form=login]').waitFor();
  });
  assert.equal(await page.locator('#main').count(),0);
  await noIntroOnNavigation(async()=>{
    await page.locator('[data-team-action=register]').click();
    const reg=page.locator('[data-team-form=register]');
    await reg.locator('[name=username]').fill('qa-new-user');
    await reg.locator('[name=displayName]').fill('桌面注册验证');
    await reg.locator('[name=password]').fill(account.password);
    await reg.locator('[name=academicRole][value=student]').check();
    await reg.locator('[type=submit]').click();await page.locator('#main').waitFor();
    await page.evaluate(()=>location.hash='writing/thesis');
    await page.getByText('新建或导入的论文会显示在这里。',{exact:true}).waitFor();
    assert.equal(await page.getByText(thesisTitle,{exact:true}).count(),0);
  });
  account.expire();
  await noIntroOnNavigation(async()=>{await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.locator('[data-team-form=login]').waitFor();});
  assert.equal(await page.locator('#main').count(),0);
  console.log('PASS voluntary logout and expired session lock workspace without replay');
  await login();await app.close();app=null;
  await account.close();closedAccount=true;
  await launch();await assertCold();
  await page.getByRole('button',{name:'重新验证'}).waitFor();
  assert.equal(await page.locator('#main,[data-team-form]').count(),0);
  console.log('PASS unverifiable session stays locked and offers retry');
  assert.deepEqual(issues,[]);
} catch(error) {
  console.error('Account responses',responses,'issues',issues,'view',await page?.locator('body').innerText().catch(()=>''));
  throw error;
} finally {
  if(app)await app.close().catch(()=>{});
  if(!closedAccount)await account.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
