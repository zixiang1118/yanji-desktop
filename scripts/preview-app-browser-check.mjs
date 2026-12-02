import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

// Run against a local instance; the model endpoint is entirely simulated.
const origin = new URL(process.argv[2] || 'http://127.0.0.1:8787').origin;
const browser = await chromium.launch({channel:'msedge', headless:true});
const context = await browser.newContext();
const requests = [];
let slowSession = false, delayedSessions = 0, resumeSession;
const animation = '<!doctype html><html><head><meta charset="utf-8"><style>@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}#wheel{animation:spin 1s linear infinite;transform-origin:center}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="240" height="160" viewBox="0 0 240 160"><rect id="wheel" x="40" y="40" width="50" height="50" fill="blue"/><circle id="runner" cx="30" cy="115" r="8"><animate attributeName="cx" from="30" to="120" dur="1s" repeatCount="indefinite"/></circle></svg></body></html>';
const reply = '```html\n' + animation + '\n```';
await context.addInitScript(() => { try { localStorage.setItem('yanji-knowledge-scope','off'); } catch {} });
await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin === origin && url.pathname === '/api/account/session') {
    if (slowSession) {
      delayedSessions++;
      await new Promise(resolve => { resumeSession = resolve; });
    }
    return route.fulfill({json:{user:null,teams:[]}});
  }
  if (url.origin === 'https://api.deepseek.com') {
    const body = route.request().postDataJSON(); requests.push(body);
    const classifier = String(body.messages[0]?.content).includes('skillIds');
    const planning = JSON.stringify(body.messages).includes('先规划本图');
    const content = classifier ? '{"skillIds":[]}' : planning ? '{"ready":true,"title":"测试图","entities":[],"relations":[],"missing":[],"layout":"simple"}' : reply;
    return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}});
  }
  if (url.origin === origin || !['http:','https:'].includes(url.protocol)) return route.continue();
  return route.abort();
});
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
async function dismissAuth() {
  await page.locator('.team-auth-branded').waitFor();
  await page.locator('.team-auth-branded [data-action="close-modal"]').click();
}
const latestPreview = () => page.locator('.chat-code-preview[data-preview-language="html"]').last();
async function checkPreview(waitForRerender = false) {
  const card = latestPreview();
  await card.waitFor();
  const iframe = card.locator('iframe');
  const frame = card.frameLocator('iframe');
  const read = () => frame.locator('#wheel').evaluate(wheel => ({
    transform:getComputedStyle(wheel).transform,
    position:wheel.ownerDocument.getElementById('runner').cx.animVal.value
  }));
  const assertMotion = async () => {
    await frame.locator('#wheel').waitFor();
    const before = await read();
    for (let attempt = 0; attempt < 30; attempt++) {
      await page.waitForTimeout(70);
      const after = await read();
      if (before.transform !== after.transform && before.position !== after.position) return;
    }
    assert.fail('CSS and SVG SMIL animation should advance automatically');
  };
  await assertMotion();
  assert.equal(await iframe.getAttribute('sandbox'), '');
  if (waitForRerender) {
    await card.evaluate(node => { window.__qaPreviewCard = node; });
    assert.ok(delayedSessions > 0, 'account session request was delayed');
    resumeSession();
    await page.waitForFunction(() => !window.__qaPreviewCard.isConnected, null, {timeout:10000});
    await dismissAuth();
    await assertMotion();
  }
  assert.equal(await page.locator('.figure-output').count(),0);
  await card.getByRole('button',{name:'暂停预览'}).click();
  await iframe.waitFor({state:'detached'});
  await card.getByRole('button',{name:'播放预览'}).click();
  await assertMotion();
}
try {
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#question').waitFor();
  await dismissAuth();
  await page.evaluate(async()=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'preview-qa',name:'测试模型',model:'deepseek-flash',baseUrl:'https://api.deepseek.com'},'synthetic-qa-key');
  });
  await page.locator('#question').fill('请给我一个可运行的网页代码例子。');
  await page.locator('#send').click();
  await checkPreview();
  assert.ok(requests.length > 0);
  slowSession = true;
  await page.reload({waitUntil:'domcontentloaded'});
  await checkPreview(true);
  slowSession = false;
  await page.locator('[data-action="new-chat"]').first().click();
  const requestStart = requests.length;
  await page.locator('#question').fill('绘制一个鹈鹕骑自行车的动画。');
  await page.locator('#send').click();
  await checkPreview();
  const figure = await page.evaluate(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).chats.find(c=>c.id===JSON.parse(localStorage.getItem('yanji-workspace-v1')).currentChat).messages.findLast(m=>m.role==='assistant'));
  assert.equal(figure.figureTask?.format,'html');
  assert.equal(figure.text, reply);
  assert.ok(requests.slice(requestStart).some(request=>request.messages[0].content.includes('CSS @keyframes 或 SVG SMIL')));
  assert.ok(requests.slice(requestStart).every(request=>!JSON.stringify(request.messages).includes('先规划本图')));
  await page.reload({waitUntil:'domcontentloaded'});
  await dismissAuth();
  await checkPreview();
  assert.deepEqual(errors,[]);
  console.log('PASS: full app routes animations to HTML, plays CSS and SVG SMIL inline, and restores the preview after rerender or reload');
} catch (error) {
  console.log('QA diagnostics:', await page.locator('#main').innerText(), 'model requests:', requests.length, 'page errors:', JSON.stringify(errors));
  throw error;
} finally {
  await browser.close();
}
