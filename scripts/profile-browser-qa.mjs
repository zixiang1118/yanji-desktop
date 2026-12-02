import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';

const preview = new URL(process.argv[2] || 'http://127.0.0.1:8794');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(preview.hostname), 'Profile QA requires a local preview');
const origin = preview.origin;
const output = path.resolve(process.argv[3] || '../../outputs/profile-menu-20261124');
const mentor = {id:'profile-qa-mentor', username:'yanji_mentor_qa', displayName:'周研', academicRole:'mentor'};
const student = {id:'profile-qa-student', username:'yanji_student_qa', displayName:'韩知', academicRole:'student'};
const teams = [{id:'qa-materials', name:'先进材料研究组', role:'admin'}, {id:'qa-spectra', name:'光谱分析小组', role:'member'}];
const members = [{...mentor, role:'admin'}, {...student, role:'member'}];
const expires = Date.now() + 86400000;
const invitationCode = 'a'.repeat(64);
const checks = [], errors = [], requests = [], layouts = [];

await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const context = await browser.newContext({viewport:{width:1440,height:900}});
  let session = {user:mentor,teams,filesReady:true};
  await context.route('**/*',async route=>{
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin!==origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();

    const endpoint = url.pathname;
    const method = request.method();
    requests.push({method,endpoint});
    if (endpoint==='/api/account/session') return route.fulfill({json:session});
    if (endpoint==='/api/model-vault') return route.fulfill({json:{models:[],endpoints:[]}});
    if (endpoint==='/api/account/password' && method==='POST') {
      const {currentPassword,password}=request.postDataJSON();
      assert.equal(currentPassword,'synthetic-current-password');
      assert.equal(password,'synthetic-replacement-password');
      return route.fulfill({json:{ok:true}});
    }
    if (endpoint==='/api/account/logout' && method==='POST') {
      session={user:null,teams:[],filesReady:false};
      return route.fulfill({json:{ok:true}});
    }
    if (endpoint===`/api/teams/${teams[0].id}/members` && method==='GET') return route.fulfill({json:members});
    if (endpoint===`/api/teams/${teams[0].id}/invites`) {
      if (method==='POST') return route.fulfill({status:201,json:{id:'qa-generated',code:invitationCode,expires}});
      if (method==='GET') return route.fulfill({json:[{id:'qa-waiting',expires,usedBy:null,revoked:0}]});
    }
    if (endpoint.startsWith('/api/teams/') && method==='GET') return route.fulfill({json:[]});
    return route.fulfill({status:404,json:{error:'Synthetic profile QA endpoint unavailable'}});
  });

  const page = await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{
    if (response.status()>=400 && !new URL(response.url()).pathname.startsWith('/api/')) errors.push(`${response.status()} ${response.url()}`);
  });
  const profile = page.locator('.profile-account[data-session-status="ready"]');
  const mobileNav = page.locator('.mobile-nav-launch');
  const menu = page.locator('#profile-menu.profile-popover');
  const teamReads = () => requests.filter(({method,endpoint})=>method==='GET' && /\/(members|invites)$/.test(endpoint));
  const menuItem = text => menu.getByText(text,{exact:true});
  const dialog = name => page.getByRole('dialog',{name,exact:true});

  async function openProfile() {
    await profile.waitFor({state:'attached'});
    if (await mobileNav.isVisible() && await mobileNav.getAttribute('aria-expanded')!=='true') await mobileNav.click();
    await profile.click();
    await menu.waitFor();
    assert.equal(await profile.getAttribute('aria-expanded'),'true');
  }

  async function checkLayout(kind,element) {
    const box=await element.boundingBox();
    const viewport=page.viewportSize();
    assert.ok(box && box.x>=-1 && box.y>=-1 && box.x+box.width<=viewport.width+1 && box.y+box.height<=viewport.height+1,
      `${kind} should fit the viewport: ${JSON.stringify({box,viewport})}`);
    layouts.push({kind,box,viewport});
  }

  async function closeDialog(openDialog) {
    await page.keyboard.press('Escape');
    await openDialog.waitFor({state:'hidden'});
  }

  await page.goto(origin);
  await openProfile();
  assert.equal(await menu.evaluate(element=>element.parentElement===document.body),true);
  assert.match(await menu.innerText(),/周研[\s\S]*@yanji_mentor_qa/);
  assert.match(await menu.innerText(),/导师/);
  assert.match(await menu.innerText(),/先进材料研究组/);
  for (const label of ['个人资料','课题组管理','模型设置','数据与设置','关于研迹','邀请成员','退出登录']) await menuItem(label).waitFor();
  assert.deepEqual(teamReads(),[]);
  await checkLayout('desktop-profile-menu',menu);
  await page.screenshot({path:path.join(output,'desktop-profile-menu.png'),animations:'disabled'});
  checks.push('Desktop profile menu uses real account details and leaves group requests lazy');

  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  assert.equal(await profile.getAttribute('aria-expanded'),'false');
  await page.waitForFunction(()=>document.activeElement?.matches('.profile-account'));
  await openProfile();
  await page.mouse.click(1230,260);
  await menu.waitFor({state:'hidden'});
  checks.push('Escape restores profile focus and a click outside dismisses the menu');

  await openProfile();
  await menuItem('个人资料').click();
  const details=dialog('个人资料');
  await details.waitFor();
  await menu.waitFor({state:'hidden'});
  for (const text of [mentor.displayName,mentor.username,'导师',teams[0].name]) assert.ok((await details.innerText()).includes(text));
  assert.deepEqual(teamReads(),[]);
  await checkLayout('desktop-profile-details',details);
  await page.screenshot({path:path.join(output,'desktop-profile-details.png'),animations:'disabled'});
  await details.getByRole('button',{name:'修改密码',exact:true}).click();
  const password=dialog('修改密码');
  await password.waitFor();
  await password.getByLabel('原密码').fill('synthetic-current-password');
  await password.getByLabel('新密码').fill('synthetic-replacement-password');
  await password.getByRole('button',{name:'保存新密码'}).click();
  await password.waitFor({state:'hidden'});
  await profile.waitFor();
  assert.ok(requests.some(({method,endpoint})=>method==='POST' && endpoint==='/api/account/password'));
  assert.equal(await page.locator('.welcome-intro').isVisible(),false);
  checks.push('Profile details and password form use the existing account data and endpoint');

  for (const [entry,title] of [['模型设置','模型与 API Key'],['数据与设置','设置'],['关于研迹','欢迎来到研迹']]) {
    await openProfile();
    await menuItem(entry).click();
    const destination=dialog(title);
    await destination.waitFor();
    await closeDialog(destination);
  }
  assert.deepEqual(teamReads(),[]);
  checks.push('Model settings, data and settings, and About open their existing destinations');

  await openProfile();
  await menuItem('课题组管理').click();
  const group=dialog('账号与课题组');
  await group.waitFor();
  assert.match(await group.innerText(),/韩知/);
  assert.equal(await group.locator('#team-switch').inputValue(),teams[0].id);
  assert.deepEqual(teamReads().map(({endpoint})=>endpoint).sort(),[`/api/teams/${teams[0].id}/invites`,`/api/teams/${teams[0].id}/members`]);
  for (const label of ['创建课题组','使用邀请码加入','切换课题组','生成一次性邀请码','撤销','移除']) await group.getByRole('button',{name:label,exact:true}).waitFor();
  await closeDialog(group);
  await openProfile();
  await menuItem('邀请成员').click();
  const invite=dialog('邀请成员');
  await invite.waitFor();
  assert.equal(await invite.getByLabel('邀请码',{exact:true}).inputValue(),invitationCode);
  assert.ok(requests.some(({method,endpoint})=>method==='POST' && endpoint===`/api/teams/${teams[0].id}/invites`));
  await closeDialog(invite);
  checks.push('Group management and mentor-admin invitation reuse group permissions, controls and endpoints');

  await page.setViewportSize({width:390,height:844});
  await openProfile();
  await checkLayout('mobile-profile-menu',menu);
  await page.screenshot({path:path.join(output,'mobile-profile-menu.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  assert.equal(await mobileNav.getAttribute('aria-expanded'),'true');
  await page.waitForFunction(()=>document.activeElement?.matches('.profile-account'));
  await page.setViewportSize({width:390,height:520});
  await openProfile();
  await checkLayout('short-mobile-profile-menu',menu);
  await menuItem('退出登录').scrollIntoViewIfNeeded();
  assert.equal(await menuItem('退出登录').isVisible(),true);
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  checks.push('Mobile menu fits standard and short viewports, restores sidebar focus, and keeps the final row reachable');

  session={user:student,teams:[],filesReady:true};
  await page.setViewportSize({width:1440,height:900});
  await page.reload();
  const readsBeforeStudent=teamReads().length;
  await openProfile();
  assert.match(await menu.innerText(),/韩知[\s\S]*@yanji_student_qa/);
  assert.match(await menu.innerText(),/学生/);
  assert.equal(await menuItem('邀请成员').count(),0);
  await menuItem('课题组管理').click();
  await group.waitFor();
  await group.getByRole('button',{name:'创建课题组'}).waitFor();
  await group.getByRole('button',{name:'使用邀请码加入'}).waitFor();
  assert.equal(teamReads().length,readsBeforeStudent);
  await closeDialog(group);
  await openProfile();
  await menuItem('退出登录').click();
  await profile.filter({hasText:'登录 / 注册'}).waitFor();
  assert.ok(requests.some(({method,endpoint})=>method==='POST' && endpoint==='/api/account/logout'));
  const login=page.locator('[data-team-form="login"]');
  await login.waitFor();
  await page.keyboard.press('Escape');
  await login.waitFor({state:'hidden'});
  checks.push('Student without a group keeps create and join actions, has no invite shortcut, and automatically sees login after signing out');

  session={user:{...mentor,academicRole:null},teams,filesReady:true};
  await page.reload();
  await profile.waitFor();
  await profile.click();
  await page.locator('[data-team-form="identity"]').waitFor();
  assert.equal(await menu.isVisible(),false);
  checks.push('Legacy account keeps the one-time academic identity form');

  assert.deepEqual(errors,[]);
  const report={origin,checks,layouts,requests,errors};
  await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {
  await browser.close();
}
