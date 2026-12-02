// Run against the developer app (no argument) or a packaged Windows executable.
// A disposable account and loopback model drive the real renderer, broker and disk.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { startTestAccount } = require('../tests/fixtures/desktop-account.cjs');

const project = path.resolve(__dirname, '..');
const scenarios = {
  success: '核对这批光谱样本',
  failure: '尝试替换一段缺失原文',
  denied: '写一份临时归纳',
  cancel: '创建下一轮实验的草稿',
  revision: '修订并归档实验备忘',
};
const names = {source:'光谱样本.txt', created:'光谱复核记录.md', edited:'采集日志.md', denied:'临时归纳.md', canceled:'下一轮采集草稿.md'};
const successReply = '已核对 S-116 的测量结果，主峰位于 573 nm。复核记录已保存，采集日志也已更新。';

async function startModel(folder) {
  const absolute = name => path.join(folder, name).replaceAll('\\', '/');
  const plan = {
    [scenarios.success]: [
      ['read_file', {path:absolute(names.source)}],
      ['propose_write', {path:absolute(names.created), content:'复核结果：S-116 主峰 573 nm。'}],
      ['propose_replace', {path:absolute(names.edited), oldText:'等待记录', newText:'S-116 已复核，主峰 573 nm。'}],
    ],
    [scenarios.failure]: [
      ['propose_replace', {path:absolute(names.edited), oldText:'不存在的原文', newText:'操作失败时不得写入'}],
    ],
    [scenarios.cancel]: [
      ['propose_write', {path:names.canceled, content:'不应落盘'}],
    ],
    [scenarios.denied]: [
      ['propose_write', {path:names.denied, content:'尚未授权'}],
    ],
    [scenarios.revision]: [
      ['propose_write', {path:absolute('实验备忘草稿.md'), content:'复核待签'}],
      ['propose_replace', {path:absolute('实验备忘草稿.md'), oldText:'复核待签', newText:'复核已签'}],
      ['propose_move', {path:absolute('实验备忘草稿.md'), to:absolute('实验备忘归档.md')}],
    ],
  };
  const requests = [], errors = [];
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    try {
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      let message = {role:'assistant', content:'{"skillIds":[]}'};
      if (body.tools?.length) {
        const last = body.messages.findLastIndex(m => m.role === 'user' &&
          typeof m.content === 'string' && Object.keys(plan).some(k => m.content.includes(k)));
        assert(last >= 0, 'The model should receive the test conversation');
        const key = Object.keys(plan).find(k => body.messages[last].content.includes(k));
        const results = body.messages.slice(last+1).filter(m => m.role === 'tool');
        const step = plan[key][results.length];
        if (step) {
          const [name, args] = step;
          assert(body.tools.some(tool => tool.function.name === name));
          requests.push([key, name]);
          message = {role:'assistant', content:null, tool_calls:[{id:'activity-'+requests.length, type:'function',
            function:{name, arguments:JSON.stringify(args)}}]};
        } else {
          if (key === scenarios.success) {
            assert(results[0].content.includes('样本-116'));
            assert(results.slice(1).every(r => r.content.includes('"applied":true')));
          }
          if (key === scenarios.failure || key === scenarios.denied) assert(!results[0].content.includes('"applied":true'));
          if (key === scenarios.revision) assert(results.every(r => r.content.includes('"applied":true')));
          message = {role:'assistant', content:key===scenarios.success ? successReply : key+'已结束。'};
        }
      }
      if (body.stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.end('data: '+JSON.stringify({choices:[{delta:{content:message.content}, finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
      } else {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({choices:[{message, finish_reason:message.tool_calls?'tool_calls':'stop'}]}));
      }
    } catch (error) { errors.push(error.message); res.writeHead(422); res.end(error.message); }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {url:'http://127.0.0.1:'+server.address().port+'/v1', requests, errors, close:async() => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }};
}

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'yanji-tool-activity-'));
  const folder = path.join(temp, '光谱实验'), profile = path.join(temp, 'profile');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, names.source), '样本-116（S-116）主峰波长 573 nm');
  await fs.writeFile(path.join(folder, names.edited), '等待记录');
  const model = await startModel(folder);
  const account = await startTestAccount();
  const env = {...process.env, YANJI_LOCAL_ACCOUNT_URL:account.url};
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.argv[2] && path.resolve(process.argv[2]);
  let app, page;
  const issues = [];

  async function send(text) {
    const message=text===scenarios.success ? text+'，将主峰位置写入一份复核记录，并更新采集日志。' : text+'。';
    await page.locator('#question').fill(message);
    await page.locator('#question-form').evaluate(form => form.requestSubmit());
  }
  async function configureModel() {
    await page.evaluate(async url => {
      const store = await import('./model-store.js');
      await store.initializeModelCredentials();
      store.saveModel({id:'test-tool-activity', name:'本地研究助手', model:'示例模型', baseUrl:url}, 'test-only');
      store.selectModel('test-tool-activity');
    }, model.url);
  }
  const row = (tool, status) => page.locator('[data-tool-activity][data-tool="'+tool+'"][data-status="'+status+'"]');
  const cards = () => page.locator('button[data-open-artifact]');
  async function expectProgressBelowReply(progress, {expanded=false, liveFilename}={}) {
    await progress.waitFor({state:'attached'});
    assert.equal(await progress.count(), 1, 'Each operation should render one progress row');
    const layout = await progress.evaluate(element => {
      const timeline = element.closest('[data-desktop-reply-tools]');
      const reply = timeline?.previousElementSibling;
      return {
        below: !!timeline?.closest('.chat-message') && !!reply?.matches('.message-content.api-content') &&
          reply.getBoundingClientRect().bottom <= timeline.getBoundingClientRect().top,
        insideReply: !!element.closest('.message-content'),
        stage: reply?.querySelector('[data-model-stage]')?.textContent || '',
      };
    });
    assert(layout.below && !layout.insideReply, 'Operation progress should sit immediately below the response bubble');
    if (liveFilename) assert(!layout.stage.includes(liveFilename), 'The running operation should not be repeated in the response bubble');
    const disclosure = page.locator('details.desktop-activity').filter({has:progress});
    const summary = disclosure.locator(':scope > summary');
    await summary.waitFor();
    assert.equal(await disclosure.evaluate(element => element.open), expanded);
    assert.equal(await progress.isVisible(), expanded);
    return summary;
  }
  async function toggleTo(mode) {
    await page.locator('#question-form [data-desktop-access]').click();
    await page.locator('#question-form [data-desktop-access][data-mode="'+mode+'"]').waitFor();
  }
  async function iconState() {
    return page.locator('#question-form [data-desktop-access]').evaluate(async button => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      await Promise.allSettled(button.getAnimations().map(animation => animation.finished));
      const plus = document.querySelector('#composer-tools');
      const bounds = button.getBoundingClientRect(), adjacent = plus.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {afterPlus:plus.nextElementSibling === button, visibleText:button.innerText.trim(),
        svg:button.querySelectorAll('svg').length, label:button.ariaLabel, pressed:button.ariaPressed, distance:bounds.left-adjacent.right,
        centerOffset:Math.abs(bounds.top+bounds.height/2-adjacent.top-adjacent.height/2),
        checkVisible:getComputedStyle(button.querySelector('.desktop-access-check')).display !== 'none',
        color:style.color, background:style.backgroundColor};
    });
  }
  async function openCard(name, content) {
    const button = cards().filter({hasText:name});
    assert.equal(await button.count(), 1);
    const calls = await app.evaluate(() => globalThis.__activityTest.opened.length);
    await button.click();
    const expected = path.resolve(folder, name);
    const limit = Date.now()+12000;
    let opened;
    while (Date.now() < limit) {
      opened = await app.evaluate(() => globalThis.__activityTest.opened);
      if (opened.length > calls) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.deepEqual(opened.slice(calls), [{file:expected, content}]);
  }

  try {
    const username = 'spectrum-lab';
    const registered = await fetch(account.url+'/api/account/register',{method:'POST',
      headers:{Origin:account.url,'Content-Type':'application/json'},
      body:JSON.stringify({username,password:account.password,displayName:'材料实验室',academicRole:'student'})});
    assert(registered.ok, 'Could not register the temporary laboratory');
    app = await _electron.launch({executablePath:packaged || require('electron'), cwd:project, env,
      args:[...(packaged ? [] : [project]), '--user-data-dir='+profile], timeout:60000});
    assert.equal(path.resolve(await app.evaluate(({app}) => app.getPath('userData'))), path.resolve(profile));
    await app.evaluate(({shell, dialog}, {folder, source}) => {
      const fsp = process.getBuiltinModule('node:fs/promises');
      const paths = process.getBuiltinModule('node:path');
      const state = globalThis.__activityTest = {opened:[], release:null, attempted:false};
      // Pause only the selected synthetic file's first open. Releasing the gate
      // resumes its real filesystem operation, keeping the running-state test deterministic.
      const original = fsp.open;
      fsp.open = async function(file, ...args) {
        if (!state.attempted && typeof file === 'string' && paths.resolve(file) === paths.resolve(folder, source)) {
          state.attempted = true;
          await new Promise(resolve => { state.release = resolve; });
        }
        return original.call(this, file, ...args);
      };
      shell.openPath = async file => {
        const canonical = paths.resolve(file);
        if (!paths.isAbsolute(file) || paths.dirname(canonical) !== paths.resolve(folder)) throw Error('Unexpected OS-open path');
        state.opened.push({file:canonical, content:await fsp.readFile(canonical, 'utf8')});
        return '';
      };
      dialog.showMessageBox = async () => ({response:1});
      dialog.showOpenDialog = async () => ({canceled:false, filePaths:[folder]});
    }, {folder, source:names.source});
    page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => issues.push(error.message));
    const intro = page.locator('dialog.welcome-intro[open]');
    await intro.locator('canvas').waitFor();
    await intro.getByRole('button', {name:'跳过'}).click();
    const login = page.locator('[data-team-form=login]');
    await login.locator('[name=username]').fill(username);
    await login.locator('[name=password]').fill(account.password);
    await login.locator('[type=submit]').click();
    await page.locator('#question-form [data-desktop-access][data-mode=ask]').waitFor();
    await configureModel();
    const off = await iconState();
    assert(off.afterPlus && !off.visibleText && off.svg === 1 && off.label === '电脑操作权限' && off.pressed === 'false' && !off.checkVisible);
    assert(off.distance >= -1 && off.distance <= 14 && off.centerOffset < 5, 'Permission icon should sit beside +');
    await toggleTo('full');
    await page.mouse.move(0, 0);
    const on = await iconState();
    assert(on.afterPlus && !on.visibleText && on.svg === 1 && on.label === off.label && on.pressed === 'true' && on.checkVisible);
    assert(on.color !== off.color || on.background !== off.background, 'Full access should have a visible active colour');

    await send(scenarios.success);
    const running = row('read_file', 'running').filter({hasText:names.source});
    const runningSummary = await expectProgressBelowReply(running, {liveFilename:names.source});
    assert.match(await runningSummary.innerText(), /1\s*项/);
    assert.match(await runningSummary.innerText(), /进行中/);
    await runningSummary.click();
    await running.waitFor();
    assert.match(await running.innerText(), /读/);
    assert.equal(await cards().count(), 0);
    // The visible row can arrive before fs.open, so wait for the actual read gate.
    const until = Date.now()+10000;
    while (!await app.evaluate(() => !!globalThis.__activityTest.release)) {
      if (Date.now() > until) throw Error('The real read did not reach the test gate');
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    await app.evaluate(() => globalThis.__activityTest.release());
    await page.getByText(successReply, {exact:true}).last().waitFor();
    const completedRead = row('read_file', 'complete').filter({hasText:names.source});
    const completedSummary = await expectProgressBelowReply(completedRead, {expanded:true});
    assert.match(await completedSummary.innerText(), /3\s*项/);
    assert.match(await completedSummary.innerText(), /已完成/);
    await completedSummary.click();
    await completedRead.waitFor({state:'hidden'});
    assert.equal(await cards().count(), 2);
    assert(await cards().evaluateAll(nodes => nodes.every(node => node.closest('.message-content [data-desktop-reply-artifacts]'))),
      'File cards should remain in the response bubble');
    if (process.env.YANJI_ACTIVITY_SCREENSHOT) {
      await page.locator('#question:enabled').waitFor();
      const permission = page.locator('#question-form [data-desktop-access]');
      const tip = page.getByRole('tooltip').filter({hasText:'完全访问电脑已开启'}).filter({hasText:'查看整个屏幕'}).filter({hasText:'点击关闭完全访问'});
      const bounds = await cards().first().boundingBox(), viewport = await page.evaluate(() => window.innerHeight);
      assert(bounds && bounds.y >= 0 && bounds.y+bounds.height <= viewport, 'File cards should be in the screenshot');
      // The final response can trigger a last toolbar render. Keep the capture
      // only when the native page's hover hint survives the screenshot.
      for (let attempt=0; attempt<3; attempt++) {
        await page.mouse.move(0,0);
        await permission.hover();
        await tip.waitFor();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.screenshot({path:process.env.YANJI_ACTIVITY_SCREENSHOT, scale:'css'});
        if (await tip.isVisible()) break;
        assert(attempt<2, 'Active permission tooltip should be visible in the screenshot');
      }
    }
    await openCard(names.created, '复核结果：S-116 主峰 573 nm。');
    await openCard(names.edited, 'S-116 已复核，主峰 573 nm。');

    await send(scenarios.failure);
    await page.getByText(scenarios.failure+'已结束。', {exact:true}).last().waitFor();
    const failedEdit = row('propose_replace', 'error').filter({hasText:names.edited});
    await expectProgressBelowReply(failedEdit);
    assert.equal(await cards().count(), 2, 'Failed edit must not emit a file card');
    assert.equal(await fs.readFile(path.join(folder, names.edited), 'utf8'), 'S-116 已复核，主峰 573 nm。');

    await toggleTo('ask');
    await send(scenarios.denied);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', {name:'选择文件夹', exact:true}).click();
    await dialog.getByRole('button', {name:'拒绝', exact:true}).click();
    await page.getByText(scenarios.denied+'已结束。', {exact:true}).last().waitFor();
    const denied = row('propose_write', 'error').filter({hasText:names.denied});
    await (await expectProgressBelowReply(denied)).click();
    await denied.waitFor();
    assert.match(await denied.innerText(), /已拒绝/);
    await assert.rejects(fs.stat(path.join(folder, names.denied)), {code:'ENOENT'});
    assert.equal(await cards().count(), 2);

    await send(scenarios.cancel);
    await dialog.getByRole('button', {name:'确认执行', exact:true}).waitFor();
    const waiting = row('propose_write', 'waiting').filter({hasText:names.canceled});
    await expectProgressBelowReply(waiting, {liveFilename:names.canceled});
    await dialog.getByRole('button', {name:'停止本轮', exact:true}).click();
    const stopped = row('propose_write', 'stopped').filter({hasText:names.canceled});
    await expectProgressBelowReply(stopped);
    await assert.rejects(fs.stat(path.join(folder, names.canceled)), {code:'ENOENT'});
    assert.equal(await cards().count(), 2, 'Stopped call must not emit a file card');

    await page.reload();
    await (await expectProgressBelowReply(completedRead)).click();
    await completedRead.waitFor();
    await expectProgressBelowReply(failedEdit);
    await expectProgressBelowReply(stopped);
    assert.equal(await cards().count(), 2);
    await openCard(names.created, '复核结果：S-116 主峰 573 nm。');
    await openCard(names.edited, 'S-116 已复核，主峰 573 nm。');
    await toggleTo('full');
    await configureModel();
    await send(scenarios.revision);
    await page.getByText(scenarios.revision+'已结束。', {exact:true}).last().waitFor();
    assert.equal(await cards().count(), 3, 'A new file, its revision and its rename should yield one final card');
    assert.equal(await cards().filter({hasText:'实验备忘草稿.md'}).count(), 0);
    await assert.rejects(fs.stat(path.join(folder, '实验备忘草稿.md')), {code:'ENOENT'});
    await openCard('实验备忘归档.md', '复核已签');
    assert.deepEqual(model.requests.map(([,name]) => name), ['read_file','propose_write','propose_replace','propose_replace',
      'propose_write','propose_write','propose_write','propose_replace','propose_move']);
    assert.deepEqual(model.errors, []);
    assert.deepEqual(issues, []);
    console.log(JSON.stringify({passed:true, packaged:!!packaged, liveRead:true, createAndEditCards:2, verifiedOsOpenCalls:5, renameDeduplicated:true,
      collapsedProgressBelowReply:true, failureNoCard:true, deniedNoFile:true, cancellationNoFile:true, refreshedHistory:true, iconByPlus:true, fullColour:on.color}));
  } catch (error) {
    console.error('Fixture model requests/errors:', model.requests, model.errors, 'Renderer issues:', issues);
    if (page && !page.isClosed()) console.error('Visible test workspace:', (await page.locator('body').innerText().catch(() => '')).slice(-1600));
    throw error;
  } finally {
    if (app) {
      await app.evaluate(() => globalThis.__activityTest?.release?.()).catch(() => {});
      await app.close().catch(() => {});
    }
    await model.close();
    await account.close();
    await fs.rm(temp, {recursive:true, force:true, maxRetries:5, retryDelay:200});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
