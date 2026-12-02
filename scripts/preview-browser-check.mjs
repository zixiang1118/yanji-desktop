import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {_electron} from 'playwright-core';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const packaged = process.argv[2] && path.resolve(process.argv[2]);
const probeHost = 'https://preview-qa.invalid';
const animation = '<style>@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}} #wheel{animation:spin 1500ms linear infinite;width:48px;height:48px;background:royalblue}</style>';
const html = [
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>预览测试</title>',
  animation,
  '<style>#probe{background-image:url("https://preview-qa.invalid/css")}</style></head><body>',
  '<div id="wheel">动</div><div id="probe">外部资源检查</div>',
  '<img src="https://preview-qa.invalid/image" alt="" onerror="document.body.dataset.handlerRan=\'yes\'">',
  '<script>document.body.dataset.scriptRan="yes"; fetch("https://preview-qa.invalid/script")</script>',
  '</body></html>',
].join('\n');
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 100" width="220" height="100">',
  '  <circle id="dot" cx="20" cy="50" r="10" fill="tomato">',
  '    <animate attributeName="cx" from="20" to="200" dur="1.5s" repeatCount="indefinite"/>',
  '  </circle>',
  '</svg>',
].join('\n');
const fencedReply = ['验收前言。', '~~~html', html, '~~~', '', '验收中段。', '~~~svg', svg, '~~~'].join('\n');
const standalone = '<!doctype html>\n<html lang="zh-CN"><head><title>独立 HTML</title>'
  + animation + '</head><body><div id="wheel">单独文档</div></body></html>';
const fencedPrompt = '测试回复甲';
const plainPrompt = '测试回复乙';

const fixtureErrors = [];
const requests = [];
const fencedPending = Promise.withResolvers();
const releaseFenced = Promise.withResolvers();
const server = createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', '*');
  if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
  if (request.url !== '/v1/chat/completions' || request.method !== 'POST') {
    response.writeHead(404).end();
    return;
  }
  try {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const input = JSON.parse(raw);
    const isClassifier = String(input.messages[0]?.content || '').includes('skillIds');
    const prompt = JSON.stringify(input.messages.findLast(message => message.role === 'user')?.content);
    let content = '{"skillIds":[]}';
    if (!isClassifier && prompt?.includes(fencedPrompt)) {
      requests.push('fenced');
      fencedPending.resolve();
      await releaseFenced.promise;
      content = fencedReply;
    } else if (!isClassifier && prompt?.includes(plainPrompt)) {
      requests.push('standalone');
      content = standalone;
    }
    const message = {role:'assistant', content};
    if (input.stream) {
      response.writeHead(200, {'Content-Type':'text/event-stream'});
      response.end('data: '+JSON.stringify({choices:[{index:0, delta:message, finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    } else {
      response.writeHead(200, {'Content-Type':'application/json'});
      response.end(JSON.stringify({choices:[{index:0, message, finish_reason:'stop'}]}));
    }
  } catch (error) {
    fixtureErrors.push(error.message);
    response.writeHead(500).end();
  }
});

const temp = await mkdtemp(path.join(os.tmpdir(), 'yanji-inline-preview-'));
const env = {...process.env};
delete env.ELECTRON_RUN_AS_NODE;
delete env.YANJI_LOCAL_ACCOUNT_URL;
let desktop;

function previewFrame(card) {
  return card.frameLocator('.chat-code-preview-output > iframe');
}

async function assertMotion(card, selector, mode) {
  await card.evaluate(node => node.scrollIntoView({block:'center'}));
  const iframe = card.locator('.chat-code-preview-output > iframe');
  await iframe.waitFor();
  assert.equal(await iframe.getAttribute('sandbox'), '');
  const target = previewFrame(card).locator(selector);
  await target.waitFor();
  const sample = () => target.evaluate((element, kind) => kind === 'css'
    ? getComputedStyle(element).transform : element.cx.animVal.value, mode);
  const before = await sample();
  if (mode === 'css') assert.match(before, /^matrix/);
  else assert.ok(Number.isFinite(before));
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(50);
    if (await sample() !== before) return;
  }
  assert.fail(mode+' animation did not advance');
}

async function assertSource(card, expected) {
  const details = card.locator('details');
  assert.equal(await details.evaluate(node => node.open), false);
  await details.getByText('查看源码', {exact:true}).click();
  assert.equal(await details.locator('pre code').textContent(), expected);
  await details.getByText('查看源码', {exact:true}).click();
}

async function assertDownload(card, extension, expected) {
  const target = path.join(temp, 'download.'+extension.toLowerCase());
  await desktop.evaluate(({session}, file) => {
    globalThis.previewQaDownload = new Promise(resolve => {
      const timer = setTimeout(() => resolve({state:'timeout'}), 10_000);
      session.fromPartition('persist:yanji-desktop').once('will-download', (_event, item) => {
        item.setSavePath(file);
        const name = item.getFilename();
        item.once('done', (_event, state) => {
          clearTimeout(timer);
          resolve({name,state});
        });
      });
    });
  }, target);
  await card.getByRole('button', {name:'下载 '+extension, exact:true}).click();
  const result = await desktop.evaluate(() => globalThis.previewQaDownload);
  assert.equal(result.state, 'completed');
  assert.match(result.name, new RegExp('\\.'+extension.toLowerCase()+'$'));
  assert.equal(await readFile(target, 'utf8'), expected);
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  desktop = await _electron.launch({
    executablePath:packaged || require('electron'),
    cwd:root,
    env,
    args:[...(packaged ? [] : ['.']), '--user-data-dir='+path.join(temp, 'profile')],
    timeout:60_000,
  });
  const page = await desktop.firstWindow();
  page.setDefaultTimeout(15_000);
  const externalRequests = [];
  const blockedResources = [];
  const pageErrors = [];
  page.on('requestfailed', request => {
    if (request.url().startsWith(probeHost+'/')) blockedResources.push(request.failure()?.errorText);
  });
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.context().route(probeHost+'/**', route => {
    externalRequests.push(route.request().url());
    return route.abort();
  });
  await page.waitForFunction(() => document.querySelector('dialog.welcome-intro[open], #question'));
  await page.evaluate(() => document.querySelector('.welcome-intro-skip')?.click());
  await page.locator('#question').waitFor();
  await page.evaluate(async baseUrl => {
    localStorage.setItem('yanji-knowledge-scope', 'off');
    const {setSkillSelectionMode} = await import('/figure-skills.js');
    setSkillSelectionMode('off');
    const {saveConfiguredModel} = await import('/model-store.js');
    await saveConfiguredModel({id:'preview-qa', name:'合成验收模型', model:'preview-qa', baseUrl}, 'preview-qa-key');
  }, 'http://127.0.0.1:'+server.address().port+'/v1');

  const send = async question => {
    await page.locator('#question').fill(question);
    await page.locator('#send').click();
  };
  const cards = page.locator('.chat-code-preview');
  await send(fencedPrompt);
  await Promise.race([fencedPending.promise, delay(15_000, undefined, {ref:false}).then(() => {
    throw Error('Synthetic model did not receive the first prompt');
  })]);
  assert.equal(await cards.count(), 0, 'pending messages must not start a preview');
  releaseFenced.resolve();

  await cards.nth(1).waitFor();
  assert.equal(await cards.count(), 2);
  assert.equal(await page.getByText('验收前言。', {exact:true}).count(), 1);
  assert.equal(await page.locator('.chat-code-preview-dialog').count(), 0);
  const htmlCard = cards.nth(0), svgCard = cards.nth(1);
  await assertMotion(htmlCard, '#wheel', 'css');
  await assertMotion(svgCard, '#dot', 'smil');

  await htmlCard.scrollIntoViewIfNeeded();
  const frameBody = previewFrame(htmlCard).locator('body');
  assert.equal(await frameBody.getAttribute('data-script-ran'), null);
  assert.equal(await frameBody.getAttribute('data-handler-ran'), null);
  if (process.env.YANJI_PREVIEW_QA_SCREENSHOT) {
    await page.screenshot({path:process.env.YANJI_PREVIEW_QA_SCREENSHOT, scale:'css'});
  }
  await assertSource(htmlCard, html+'\n');
  await assertSource(svgCard, svg+'\n');
  await assertDownload(htmlCard, 'HTML', html+'\n');
  await assertDownload(svgCard, 'SVG', svg+'\n');

  await htmlCard.getByRole('button', {name:'暂停预览', exact:true}).click();
  await htmlCard.getByRole('button', {name:'播放预览', exact:true}).waitFor();
  await htmlCard.locator('.chat-code-preview-output > iframe').waitFor({state:'hidden'});
  await htmlCard.getByRole('button', {name:'播放预览', exact:true}).click();
  await assertMotion(htmlCard, '#wheel', 'css');

  await page.reload();
  await cards.nth(1).waitFor();
  await page.evaluate(async () => (await import('/model-store.js')).initializeModelCredentials());
  await assertMotion(cards.nth(1), '#dot', 'smil');
  const stored = await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('yanji-workspace-v1'));
    return data.chats.find(chat => chat.id === data.currentChat).messages.at(-1).text;
  });
  assert.equal(stored, fencedReply);

  await page.locator('[data-action="new-chat"]').first().click();
  await send(plainPrompt);
  await cards.first().waitFor();
  assert.equal(await cards.count(), 1);
  await assertMotion(cards.first(), '#wheel', 'css');
  await assertSource(cards.first(), standalone);
  assert.deepEqual(externalRequests, []);
  assert.ok(blockedResources.length && blockedResources.every(status => /^(?:csp|net::ERR_BLOCKED_BY_CSP)$/.test(status)),
    'preview resources must be blocked by CSP: '+JSON.stringify(blockedResources));
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(fixtureErrors, []);
  assert.deepEqual([...new Set(requests)], ['fenced', 'standalone']);
  console.log(JSON.stringify({pass:true, packaged:!!packaged, cssAnimation:true, svgAnimation:true, standaloneHtml:true,
    pauseResume:true, downloads:true, sourcePreserved:true, scriptsBlocked:true, resourcesBlocked:true}));
} finally {
  releaseFenced.resolve();
  if (desktop) await desktop.close();
  if (server.listening) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
  await rm(temp, {recursive:true, force:true, maxRetries:4, retryDelay:150});
}
