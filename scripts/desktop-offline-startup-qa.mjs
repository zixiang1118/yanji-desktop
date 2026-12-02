import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {_electron} from 'playwright-core';

const require = createRequire(import.meta.url);
const project = fileURLToPath(new URL('..', import.meta.url));
const packaged = process.argv[2] && path.resolve(process.argv[2]);
const profile = await mkdtemp(path.join(os.tmpdir(), 'yanji-offline-'));
const env = {...process.env};
delete env.ELECTRON_RUN_AS_NODE;
delete env.YANJI_LOCAL_ACCOUNT_URL;

const issues = [];
const connections = [];
// The packaged page uses a local protocol handler. Any real HTTPS connection
// must go through this disposable proxy and fails before it can leave the PC.
const proxy = createServer((_request, response) => response.writeHead(502).end());
proxy.on('connect', (request, socket) => {
  connections.push(request.url);
  socket.on('error', () => {});
  socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
});

const model = {id:'offline-qa', name:'本机模型验收', model:'synthetic', baseUrl:'http://127.0.0.1:12345/v1'};
const syntheticKey = 'offline-qa-synthetic-key';
const cloudUser = {id:'offline-qa-cloud', username:'offline-qa', displayName:'云端账号验收', academicRole:'student'};
const cloudPassword = 'offline-qa-password';
let desktop;

async function launch() {
  desktop = await _electron.launch({
    executablePath: packaged || require('electron'),
    cwd: project,
    args: [
      ...(packaged ? [] : ['.']),
      '--user-data-dir='+profile,
      '--proxy-server=http://127.0.0.1:'+proxy.address().port,
    ],
    env,
    timeout: 60_000,
  });
  const page = await desktop.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => issues.push(error.message));
  await page.waitForFunction(() => document.querySelector('dialog.welcome-intro[open], #main'));
  await page.evaluate(() => document.querySelector('dialog.welcome-intro[open] .welcome-intro-skip')?.click());
  return page;
}

async function assertLocalWorkspace(page) {
  await page.locator('#main').waitFor();
  assert.equal(await page.locator('[data-team-form="login"]').count(), 0);
  const state = await page.evaluate(async () => {
    const response = await fetch('/api/account/session', {cache:'no-store'});
    return {status:response.status, session:await response.json(), access:await window.yanjiDesktop.getAccessMode()};
  });
  assert.equal(state.status, 200);
  assert.equal(state.session.localWorkspace, true);
  assert.equal(state.session.user.id, 'desktop-local');
  assert.equal(state.session.user.displayName, '本机工作台');
  assert.deepEqual(state.session.teams, []);
  assert.equal(state.access.mode, 'ask');
  assert.equal(state.access.fullComputerAccess, false);
  assert.deepEqual(state.access.capabilities, {files:false, command:false, browser:false, desktop:false});
}

async function checkCredential(page) {
  const credential = await page.evaluate(async id => {
    const store = await import('./model-store.js');
    const {endpointFor} = await import('./model-client.js');
    const {requestDesktopCredential} = await import('./model-credentials.js');
    await store.initializeModelCredentials();
    const selected = store.getSelectedModel();
    if (selected?.id !== id) throw Error('本机模型设置未恢复。');
    const handle = store.getModelKey(id);
    return {
      kind:store.getModelKeyState(id),
      handle,
      value:await requestDesktopCredential(handle, endpointFor(selected.baseUrl), selected.model, value => value),
    };
  }, model.id);
  assert.equal(credential.kind, 'device');
  assert.match(credential.handle, /^yanji-credential:desktop-local:/);
  assert.equal(credential.value, syntheticKey);
}

async function installCloudFixture(origin) {
  await desktop.evaluate(({session}, {origin, cloudUser, cloudPassword}) => {
    const ses = session.fromPartition('persist:yanji-desktop');
    const fetch = ses.fetch.bind(ses);
    const token = 'b'.repeat(64);
    ses.fetch = async (request, options) => {
      const url = new URL(request.url || request);
      if (url.origin !== origin || !url.pathname.startsWith('/api/')) return fetch(request, options);
      if (url.pathname === '/api/account/login' && request.method === 'POST') {
        const {username, password} = await request.json();
        if (username !== cloudUser.username || password !== cloudPassword || request.headers.get('origin') !== origin) {
          return Response.json({error:'测试账号凭据无效。'}, {status:401});
        }
        return Response.json({user:cloudUser}, {headers:{'Set-Cookie':`yanji_session=${token}; Max-Age=3600; Path=/; Secure; HttpOnly`}});
      }
      const verified = (await ses.cookies.get({url:origin, name:'yanji_session'}))[0]?.value === token;
      if (!verified) return Response.json({error:'测试会话无效。'}, {status:401});
      if (url.pathname === '/api/account/session') return Response.json({user:cloudUser, teams:[], filesReady:false});
      if (url.pathname === '/api/model-vault') return Response.json({models:[], endpoints:[]});
      return Response.json({error:'测试接口未实现。'}, {status:404});
    };
  }, {origin, cloudUser, cloudPassword});
}

try {
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  let page = await launch();
  await assertLocalWorkspace(page);
  const origin = new URL(page.url()).origin;
  const accountHost = new URL(origin).host+':443';
  assert.equal(connections.filter(target => target === accountHost).length, 0,
    'opening a fresh profile must not contact the cloud account service');
  await page.evaluate(async ({model,syntheticKey}) => {
    const {saveConfiguredModel} = await import('./model-store.js');
    await saveConfiguredModel(model, syntheticKey);
  }, {model,syntheticKey});
  await checkCredential(page);

  // A cookie alone must never give access to a previous cloud identity.
  await desktop.evaluate(async ({session}, origin) => {
    const cookies = session.fromPartition('persist:yanji-desktop').cookies;
    await cookies.set({url:origin, name:'yanji_session', value:'a'.repeat(64), path:'/',
      secure:true, httpOnly:true, sameSite:'strict', expirationDate:Date.now()/1000+3600});
    await cookies.flushStore();
  }, origin);
  await page.reload();
  await assertLocalWorkspace(page);
  await checkCredential(page);
  await desktop.close();
  desktop = undefined;

  page = await launch();
  await assertLocalWorkspace(page);
  await checkCredential(page);

  await page.locator('.profile-account').click();
  await page.locator('#profile-menu').getByRole('button', {name:'登录 / 注册云端账号', exact:true}).click();
  const login = page.locator('form[data-team-form="login"]');
  await login.waitFor();
  await login.locator('[name="username"]').fill(cloudUser.username);
  await login.locator('[name="password"]').fill(cloudPassword);
  const loginResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/account/login');
  await login.locator('[type="submit"]').click();
  assert.equal((await loginResponse).status(), 503);
  assert.ok(connections.includes(accountHost), 'cloud sign-in must attempt the blocked network route');
  await login.waitFor();
  const sessionAfterFailure = await page.evaluate(async () => {
    const state = await (await fetch('/api/account/session', {cache:'no-store'})).json();
    return {localWorkspace:state.localWorkspace, id:state.user?.id, appPresent:!document.getElementById('app').hidden};
  });
  assert.deepEqual(sessionAfterFailure, {localWorkspace:true, id:'desktop-local', appPresent:true});
  await checkCredential(page);

  await installCloudFixture(origin);
  await login.locator('[type="submit"]').click();
  await page.locator('.profile-account .profile-name').getByText(cloudUser.displayName, {exact:true}).waitFor();
  const cloudState = await page.evaluate(async id => {
    const {initTeam} = await import('./team-client.js');
    const store = await import('./model-store.js');
    const session = await initTeam();
    await store.initializeModelCredentials();
    return {id:session.user.id, localWorkspace:session.localWorkspace, deviceKey:store.getModelKey(id)};
  }, model.id);
  assert.deepEqual(cloudState, {id:cloudUser.id, localWorkspace:false, deviceKey:''});
  await page.locator('.profile-account').click();
  await page.locator('#profile-menu').getByRole('button', {name:'使用本机工作台', exact:true}).click();
  await page.locator('.profile-account .profile-name').getByText('本机工作台', {exact:true}).waitFor();
  await assertLocalWorkspace(page);
  await checkCredential(page);

  assert.deepEqual(issues, []);
  console.log(JSON.stringify({pass:true, packaged:!!packaged, localWorkspace:true, credentialReload:true,
    coldRestart:true, syntheticCookie:true, blockedCloudLogin:true, cloudSwitch:true}));
} finally {
  if (desktop) await desktop.close();
  if (proxy.listening) {
    proxy.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
  }
  assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
  await rm(profile, {recursive:true, force:true, maxRetries:4, retryDelay:150});
}
