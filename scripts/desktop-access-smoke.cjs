// Exercise the production renderer, account handler, Electron host and official
// Harness process. OS dialogs, shell.openPath, account transport and model replies use fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { startTestAccount } = require('../tests/fixtures/desktop-account.cjs');

const project = path.resolve(__dirname, '..');
const markers = { first: '文件权限验收甲', second: '文件权限验收乙', ask: '文件权限验收丙' };
const compoundCommand = "$value = 6 * 7; [Console]::Write('scope-' + $value)";

async function modelFixture(folder) {
  const absolute = name => path.join(folder, name).replaceAll('\\', '/');
  const notepad = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'notepad.exe');
  const notepadInstalled = await fs.access(notepad).then(()=>true,()=>false);
  const scripts = {
    [markers.first]: [
      ['command_run', {task:'date'}, '"exitCode":0'],
      ['command_run', {command:compoundCommand}, '"stdout":"scope-42"'],
      ['read_file', {path:absolute('样本甲.txt')}, '待复核甲-147'],
      ['propose_write', {path:absolute('初稿甲.md'), content:'第一轮记录 A'}, '"applied":true'],
      ['read_file', {path:absolute('样本乙.txt')}, '待复核乙-253'],
      ['propose_replace', {path:absolute('初稿甲.md'), oldText:'记录 A', newText:'已复核'}, '"applied":true'],
    ],
    [markers.second]: [
      ['browser_tabs', {}, '"tabs":[]'],
      ['desktop_list_apps', {}, notepadInstalled ? '"appId":"notepad"' : '"apps":['],
      ['desktop_list_windows', {title:path.basename(path.dirname(folder))}, '"windows":[]'],
      ['computer_screen', {}, '视觉'],
      ['computer_input', {action:'invalid-fixture-action'}, '未知的桌面输入操作'],
      ['computer_open', {path:absolute('样本乙.txt')}, '"opened":true'],
      ['read_file', {path:absolute('初稿甲.md')}, '第一轮已复核'],
      ['propose_write', {path:absolute('归档乙.md'), content:'另一个对话已核实'}, '"applied":true'],
    ],
    [markers.ask]: [
      ['read_file', {path:'样本乙.txt'}, '待复核乙-253'],
      ['propose_write', {path:'逐次确认.md',content:'已单独批准'}, '"applied":true'],
      ['command_run', {command:compoundCommand}, '"stdout":"scope-42"'],
    ],
  };
  const observed = [];
  const failures = [];
  const server = http.createServer(async (req, res) => {
    try {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') {res.writeHead(204); res.end(); return;}
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      assert.ok(!body.messages?.some(item=>Array.isArray(item.content) && item.content.some(part=>part.type==='image_url')),
        'The non-visual test model must receive no screenshot');
      let message = {role:'assistant',content:'{"skillIds":[]}'};
      if (body.tools?.length) {
        const i = body.messages.findLastIndex(item => item.role === 'user' &&
          Object.keys(scripts).some(k => typeof item.content === 'string' && item.content.includes(k)));
        assert(i >= 0, 'The foreground conversation must reach the model');
        const marker = Object.keys(scripts).find(k=>body.messages[i].content.includes(k));
        const systemMessages = body.messages.filter(item=>item.role === 'system').map(item=>item.content).join('\n');
        const fullAccess = marker !== markers.ask;
        assert.equal(systemMessages.includes('全局免确认'), fullAccess,
          'The model must receive the permission mode selected in the conversation toolbar');
        const toolNames = new Set(body.tools.map(tool=>tool.function.name));
        for(const name of ['computer_screen','computer_input','computer_open']){
          assert.equal(toolNames.has(name),fullAccess,'Unexpected availability of '+name+' in this permission mode');
        }
        const steps = scripts[marker];
        const results = body.messages.slice(i+1).filter(m=>m.role === 'tool');
        // Verify the model actually received the bytes/commit receipts, so UI text
        // or a success event alone cannot make the acceptance test pass.
        results.forEach((result,index) => assert.ok(result.content.includes(steps[index][2]),
          marker+' received unexpected result for '+steps[index][0]+': '+result.content.slice(0,200)));
        const step = steps[results.length];
        if (step) {
          const [name,args] = step;
          assert(body.tools.some(t=>t.function.name === name));
          observed.push([marker,name]);
          message = {role:'assistant',content:null,tool_calls:[{id:'qa-'+observed.length,
            type:'function',function:{name,arguments:JSON.stringify(args)}}]};
        } else message = {role:'assistant',content:marker+'已完成。'};
      }
      if (body.stream) {
        res.setHeader('Content-Type','text/event-stream');
        res.end('data: '+JSON.stringify({choices:[{delta:{content:message.content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
      } else {
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({choices:[{message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));
      }
    } catch (error) {
      failures.push(error.message);
      res.writeHead(422); res.end(error.message);
    }
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  return {observed,failures,url:'http://127.0.0.1:'+server.address().port+'/v1',
    close:async()=>{server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));}};
}

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'yanji-access-'));
  const folder = path.join(temp,'验收资料');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder,'样本甲.txt'),'待复核甲-147');
  await fs.writeFile(path.join(folder,'样本乙.txt'),'待复核乙-253');
  const model = await modelFixture(folder);
  const account = await startTestAccount();
  const env = {...process.env,YANJI_LOCAL_ACCOUNT_URL:account.url};
  delete env.ELECTRON_RUN_AS_NODE;
  const packaged = process.argv[2] && path.resolve(process.argv[2]);
  const profile = path.join(temp,'profile');
  const pageErrors = [];
  let app, page;

  async function launch() {
    app = await _electron.launch({executablePath:packaged || require('electron'),cwd:project,env,
      args:[...(packaged?[]:[project]),'--user-data-dir='+profile],timeout:60000});
    assert.equal(path.resolve(await app.evaluate(({app})=>app.getPath('userData'))),path.resolve(profile));
    await app.evaluate(({dialog,shell},dir)=>{
      globalThis.__accessDialogStats={messages:[],folders:0,openedPaths:[]};
      shell.openPath=async target=>{
        globalThis.__accessDialogStats.openedPaths.push(target);
        return '';
      };
      dialog.showMessageBox=async (...args)=>{
        const options=args.at(-1);
        globalThis.__accessDialogStats.messages.push({title:options.title,message:options.message,detail:options.detail,buttons:options.buttons});
        return {response:1};
      };
      dialog.showOpenDialog=async()=>{
        globalThis.__accessDialogStats.folders++;
        return {canceled:false,filePaths:[dir]};
      };
    },folder);
    page=await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on('pageerror',e=>pageErrors.push(e.message));
    const intro=page.locator('dialog.welcome-intro[open]');
    await intro.locator('canvas.welcome-intro-lettering').waitFor();
    await intro.getByRole('button',{name:'跳过'}).click();
  }
  const nativeStats = () => app.evaluate(()=>globalThis.__accessDialogStats);
  async function login(username=account.username) {
    const form=page.locator('form[data-team-form="login"]');
    await form.locator('[name=username]').fill(username);
    await form.locator('[name=password]').fill(account.password);
    await form.locator('[type=submit]').click();
    await page.locator('#question').waitFor();
  }
  async function logout() {
    await page.locator('[data-profile-trigger]').click();
    await page.locator('[data-team-action=logout]').first().click();
    await page.locator('form[data-team-form="login"]').waitFor();
  }
  async function configureModel() {
    await page.evaluate(async url=>{
      const store=await import('./model-store.js');
      await store.initializeModelCredentials();
      store.saveModel({id:'test-access',name:'临时权限验收模型',model:'synthetic',baseUrl:url,supportsVision:false},'test-only');
      store.selectModel('test-access');
    },model.url);
  }
  async function watchApprovals() {
    await page.evaluate(()=>{
      window.__qaApprovals=[];
      window.yanjiDesktop.onEvent(e=>{if(e.type==='approval')window.__qaApprovals.push(e.kind);});
    });
  }
  async function expectMode(mode) {
    await page.locator('#question-form [data-desktop-access][data-mode="'+mode+'"][aria-busy="false"]').waitFor();
    const state=await page.evaluate(()=>window.yanjiDesktop.getAccessMode());
    assert.equal(state.mode,mode);
    assert.equal(state.fullComputerAccess,mode==='full');
    assert.deepEqual(state.capabilities,Object.fromEntries(['files','command','browser','desktop'].map(key=>[key,mode==='full'])));
  }
  const permissionButton = () => page.locator('#question-form [data-desktop-access]');
  async function toggleTo(mode) {
    await permissionButton().click();
    await expectMode(mode);
    assert.equal(await page.getByRole('dialog',{name:'电脑操作权限'}).count(),0);
    assert.equal((await nativeStats()).messages.length,0);
  }
  async function send(marker) {
    const tasks = ['请依次核实临时研究文件并保存结果。'];
    if(marker === markers.first) tasks.push('读取当前的系统时间。');
    if(marker === markers.second) tasks.push('列出浏览器标签页和可用的 Windows 软件，查找临时验收窗口，核对截图和输入支持，并打开样本乙。');
    if(marker !== markers.second) tasks.push('运行本机命令计算 6 乘 7。');
    await page.locator('#question').fill(marker+'，'+tasks.join(''));
    await page.locator('#question-form').evaluate(form=>form.requestSubmit());
  }
  async function finalReply(marker) {
    await page.getByText(marker+'已完成。',{exact:true}).last().waitFor({timeout:45000});
    assert.deepEqual(model.failures,[]);
  }
  const approvals = () => page.evaluate(()=>window.__qaApprovals);
  const approve = label => page.getByRole('dialog').getByRole('button',{name:label,exact:true}).click();
  try {
    await launch(); await login(); await watchApprovals();
    await expectMode('ask');
    await permissionButton().evaluate(button=>button.click());
    await expectMode('ask');
    await toggleTo('full');
    await permissionButton().press('Space');
    await expectMode('ask');
    await permissionButton().press('Enter');
    await expectMode('full');
    await page.locator('#question').fill('现在是几点');
    await page.locator('#question-form').evaluate(form=>form.requestSubmit());
    await page.getByText(/^本机时间是 \d{2}:\d{2}。$/).waitFor();
    assert.equal(await page.locator('[data-tool-activity]').count(),0);
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.deepEqual(await approvals(),[]);
    await configureModel();
    await send(markers.first); await finalReply(markers.first);
    assert.equal(await fs.readFile(path.join(folder,'初稿甲.md'),'utf8'),'第一轮已复核');
    await page.locator('[data-action="new-chat"]').first().click();
    await expectMode('full');
    await send(markers.second); await finalReply(markers.second);
    assert.equal(await fs.readFile(path.join(folder,'归档乙.md'),'utf8'),'另一个对话已核实');
    assert.deepEqual(await approvals(),[]);
    assert.equal((await nativeStats()).messages.length,0);
    assert.equal((await nativeStats()).folders,0);
    assert.deepEqual((await nativeStats()).openedPaths.map(item=>path.resolve(item)),[path.join(folder,'样本乙.txt')]);

    await page.evaluate(()=>location.hash='writing');
    await page.waitForFunction(()=>location.hash==='#writing');
    await expectMode('full');
    await app.close(); app=null;
    await launch();
    await page.locator('#question').waitFor();
    await expectMode('full');
    assert.equal((await nativeStats()).messages.length,0);
    await logout();
    await page.locator('[data-team-action=register]').click();
    const reg=page.locator('form[data-team-form="register"]');
    await reg.locator('[name=username]').fill('access-isolated-user');
    await reg.locator('[name=displayName]').fill('第二账号');
    await reg.locator('[name=password]').fill(account.password);
    await reg.locator('[name=academicRole][value=student]').check();
    await reg.locator('[type=submit]').click();
    await page.locator('#question').waitFor();
    await expectMode('ask');
    await logout(); await login();
    await expectMode('full');
    await toggleTo('ask');
    await page.evaluate(()=>location.hash='home');
    await expectMode('ask');
    await configureModel(); await watchApprovals();
    await send(markers.ask);
    await approve('选择文件夹');
    await approve('允许本次发送');
    await page.getByRole('dialog').getByRole('button',{name:'确认执行',exact:true}).waitFor();
    await assert.rejects(fs.stat(path.join(folder,'逐次确认.md')),{code:'ENOENT'});
    await approve('确认执行');
    const commandSheet = page.getByRole('dialog',{name:'确认运行研究命令'});
    await commandSheet.waitFor();
    assert.ok((await commandSheet.innerText()).includes(compoundCommand));
    await commandSheet.getByRole('button',{name:'确认执行',exact:true}).click();
    await finalReply(markers.ask);
    assert.equal(await fs.readFile(path.join(folder,'逐次确认.md'),'utf8'),'已单独批准');
    assert.deepEqual(await approvals(),['workspace','read-disclosure','write','command']);
    assert.equal((await nativeStats()).folders,1);
    assert.equal((await nativeStats()).messages.length,0);
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(model.observed.map(([,tool])=>tool),[
      'command_run','command_run','read_file','propose_write','read_file','propose_replace',
      'browser_tabs','desktop_list_apps','desktop_list_windows','computer_screen','computer_input','computer_open','read_file','propose_write',
      'read_file','propose_write','command_run',
    ]);
    console.log(JSON.stringify({passed:true,packaged:!!packaged,fullTools:14,askTools:3,nativeFullConfirmations:0,
      coldStarts:2,verified:['local-clock','typed-clock-command','compound-command-in-both-modes','browser-tabs','windows-app-inventory','window-title-filter','full-desktop-tool-availability','screen-requires-vision','invalid-input-action','open-fixture-file','one-click-toggle','keyboard-toggle','synthetic-click-ignored','chat-switch','writing-route','restart','account-isolation','restored-approvals']}));
  } catch(error) {
    console.error('Fixture model failures:',model.failures,'Tool sequence:',model.observed,'Page errors:',pageErrors);
    if(page && !page.isClosed()) console.error('Visible QA workspace:',(await page.locator('body').innerText().catch(()=>'' )).slice(-1000));
    throw error;
  } finally {
    if(app)await app.close().catch(()=>{});
    await model.close(); await account.close();
    // The profile and all files live inside this invocation's uniquely created directory.
    await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
