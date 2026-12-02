import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {runThesisDesktop,thesisDesktopIntent} from '../public/thesis-desktop.js';
import thesis from '../desktop/thesis-tools.cjs';
import browser from '../desktop/browser-tools.cjs';
import {runAgentTurn} from '../desktop/agent.mjs';
import artifacts from '../desktop/workspace-artifacts.cjs';

test('routes explicit computer tasks, keeping manuscript formatting, export and literature requests in the editor',()=>{
  for(const question of ['帮我把字体样式改成黑体','如何使用 Word 编辑','请生成 Word 文档','请检索文献并撰写摘要','帮我改成 Word 格式','打开网页并更新引言','打开 https://example.org/study 把数据写入论文']) assert.equal(thesisDesktopIntent(question),'',question);
  assert.equal(thesisDesktopIntent('请在 Word 里修改选段'),'office');
  assert.equal(thesisDesktopIntent('读取课题文件夹中的记录.md'),'files');
  assert.equal(thesisDesktopIntent('打开 https://example.org/paper 看看'),'browser');
  for (const question of [
    '请编写并实际运行 Python 脚本，再把结果写入论文第四章。',
    '请用这些数据做一个对比实验，把图表插入论文，不能编造数据。',
    '执行 D:/project/measure.py 并将结果插到实验结果一节。',
    '执行 D:/project/demo.mjs，并保存网页演示。',
    '请实际运行规定随机种子的仿真实验并标明模拟数据。',
    '请生成可交互的界面演示。',
    '自行找公开数据，完成可复现的计算实验并将结果写入初稿。'
  ]) assert.equal(thesisDesktopIntent(question),'experiment',question);
  for (const question of ['请给我实验设计。','告诉我怎么运行这个实验。','可不可以实际运行这个实验？','生成脚本，但先别运行实验。','已经完成计算实验，请根据附件写结果。','不要制作网页演示。']) {
    assert.equal(thesisDesktopIntent(question),'',question);
  }
});

test('the thesis Harness exposes only tools for the current task even with a full host grant',async()=>{
  for(const scope of ['files','office','browser']){
    await runAgentTurn({messages:[{role:'user',content:'测试'}],computer:true,fullComputerAccess:true,thesisScope:scope,
      requestModel:async({tools})=>{
        const names=tools.map(tool=>tool.function.name);
        assert.ok(names.includes({files:'read_file',office:'desktop_word_replace_text',browser:'browser_download'}[scope]));
        for(const unsafe of ['command_run','desktop_key','computer_input','computer_open','browser_fill','desktop_click'])assert.ok(!names.includes(unsafe));
        if(scope==='browser')assert.ok(!names.includes('read_file')&&!names.includes('propose_write'));
        return {role:'assistant',content:'结束'};
      },executeTool:assert.fail});
  }
});

test('thesis desktop requests pass scope-specific tool guidance and the selected SWE reasoning to native transport',async t=>{
  const oldWindow=globalThis.window,turns=[],outbound=[];
  const schedule=setTimeout;
  t.mock.method(globalThis,'setTimeout',(...args)=>schedule(...args).unref());
  t.after(()=>{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;});
  const names={files:'read_file',browser:'browser_read',office:'desktop_read_window'};
  let requestModel;
  globalThis.window={yanjiDesktop:{
    onEvent(){},onModelRequest(handler){requestModel=handler;},
    async runTurn(turn){
      turns.push(turn);
      const tools=[{type:'function',function:{name:names[turn.thesisScope],parameters:{type:'object'}}}];
      const result=await requestModel({...turn,requestId:'fixture',tools});
      return {text:result.content};
    },
    async completeModel(input){
      outbound.push(input);
      return {choices:[{message:{role:'assistant',content:'已完成操作。'}}]};
    }
  }};
  const paper={id:'fixture-paper',info:{}},model={id:'fixture-swe',name:'SWE-2.1',model:'devin/swe-2-1',baseUrl:'http://127.0.0.1:18423/v1',reasoningEffort:'max'};
  const cases=[
    ['读取课题文件夹中的记录.md','files',/路径明确时用 read_file/],
    ['打开 https://example.org/paper 看看','browser',/browser_open.*browser_read/],
    ['请在 Word 里修改选段','office',/desktop_list_windows.*desktop_read_window/],
  ];
  for(const [question] of cases){
    const result=await runThesisDesktop({paper,owner:'fixture-owner',question,model,apiKey:'yanji-local-no-key'});
    assert.equal(result,'本轮没有成功的电脑操作回执。');
  }
  assert.deepEqual(turns.map(turn=>turn.thesisScope),cases.map(([,scope])=>scope));
  assert.equal(outbound.length,cases.length);
  for(const [index,[question,scope,guidance]] of cases.entries()){
    const {endpoint,body}=outbound[index];
    assert.equal(endpoint,'http://127.0.0.1:18423/v1/chat/completions');
    assert.equal(body.reasoning_effort,'max');
    assert.equal(body.tool_choice,'auto');
    assert.deepEqual(body.tools.map(tool=>tool.function.name),[names[scope]]);
    assert.match(body.messages[0].content,guidance);
    assert.equal(body.messages[1].content,question);
  }
});

test('the experiment request carries authorized data and returns only native execution receipts as evidence',async t=>{
  const priorWindow = globalThis.window;
  const schedule = setTimeout;
  t.mock.method(globalThis,'setTimeout',(...args)=>schedule(...args).unref());
  t.after(()=>{ if (priorWindow === undefined) delete globalThis.window; else globalThis.window = priorWindow; });
  const selection = [], calls = [], original = [{ name:'input.csv', bytes:new Uint8Array([1,2]) }];
  const experimentRuns = [{ id:'run-1', exitCode:7, artifacts:[] }];
  globalThis.window = { yanjiDesktop:{
    onEvent(){}, onModelRequest(){}, readThesisExperimentArtifact(){},
    async getWorkspace(input) { selection.push(input); return { selectedRoot:null }; },
    async chooseWorkspace(input) { selection.push(input); return { selectedRoot:'D:/project' }; },
    async runTurn(turn) { calls.push(turn); return { text:'模型声称成功。', experimentRuns }; }
  }};
  const model = {id:'fixture', model:'fixture', baseUrl:'http://localhost/v1'};
  const result = await runThesisDesktop({ paper:{ id:'paper', info:{} }, owner:'owner',
    question:'交付课题需要的应用界面。', model, apiKey:'fixture', experimentInputs:original,experimentContext:{kind:'demo'} });
  assert.deepEqual(selection,[{projectId:'owner:thesis-paper'},{projectId:'owner:thesis-paper',thesisExperiment:true}]);
  assert.equal(calls[0].thesisScope,'experiment');
  assert.deepEqual(calls[0].experimentInputs,original);
  assert.deepEqual(result.experimentRuns,experimentRuns);
});

test('local thesis operations enforce document scope, real user target and file type in the host',()=>{
  const workspace={root:'D:/user',selectedRoot:null};
  const turn={thesisScope:'files',thesisIntent:'请修改 D:/data/thesis.txt 的正文'};
  const check=(name,filename)=>thesis.checkThesisTool(turn,name,{path:filename},workspace);
  check('propose_replace','D:/data/thesis.txt');
  assert.throws(()=>check('list_files','D:/data'));
  assert.throws(()=>check('read_file','C:/secret.txt'));
  assert.throws(()=>check('command_run','D:/data/thesis.txt'));
  assert.throws(()=>thesis.checkThesisTool({...turn,thesisIntent:'请修改 D:/data/script.ps1 的内容'},'propose_write',{path:'D:/data/script.ps1'},workspace));
  assert.throws(()=>thesis.checkThesisTool({...turn,thesisIntent:'请读取 D:/data/thesis.txt'},'propose_write',{path:'D:/data/thesis.txt'},workspace));
});

test('explicit public research download uses verified bytes, a paper-specific directory and distinct names',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-thesis-download-'));
  const server=http.createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'application/pdf'});res.end('%PDF-1.7\nfixture');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const tools=browser.createBrowserTools({stateDir:dir,testOrigin:origin});
  t.after(async()=>{await tools.close();server.closeAllConnections();await new Promise(done=>server.close(done));await fs.rm(dir,{recursive:true,force:true});});
  const url=origin+'/example.pdf';
  const turn={account:'reader',projectId:'reader:project',conversationId:'thesis-1',abort:new AbortController()};
  const outputs=new artifacts.WorkspaceArtifacts(dir,[]);
  const input={researchBrowser:true,account:turn.account,sessionId:'run',signal:turn.abort.signal,startUrls:[url],
    saveDownload:({suggestedName,bytes})=>thesis.saveThesisDownload(outputs,dir,turn,suggestedName,bytes)};
  const first=await tools.execute(input,'browser_download',{url});
  const second=await tools.execute(input,'browser_download',{url});
  assert.equal(first.root,second.root);
  assert.equal(first.url,url);
  assert.equal(first.title,'example.pdf');
  assert.notEqual(first.file,second.file);
  assert.equal(await fs.readFile(first.file,'utf8'),'%PDF-1.7\nfixture');
  assert.ok(path.relative(dir,first.root).startsWith('研迹论文资料'+path.sep));
  await assert.rejects(tools.execute(input,'browser_download',{url:origin+'/other.pdf'}),/本轮/);
});
