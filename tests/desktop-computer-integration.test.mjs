import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import permissions from '../desktop/access.cjs';
import artifacts from '../desktop/workspace-artifacts.cjs';
import control from '../desktop/computer-control.cjs';
import thesis from '../desktop/thesis-tools.cjs';
import files from '../desktop/files.cjs';
import {runAgentTurn} from '../desktop/agent.mjs';

async function dirs(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-computer-v5-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
  const state=path.join(dir,'settings'),root=path.join(dir,'project');
  await Promise.all([fs.mkdir(state),fs.mkdir(root)]);
  return {root,state};
}
test('v0.4 的账号上线后仅迁移原来的文件权限，新增能力一次确认且支持分别撤销',async t=>{
  const {state}=await dirs(t);
  await fs.writeFile(path.join(state,'computer-access.json'),'["A"]');
  const store=new permissions.DesktopAccess(state);await store.init();
  assert.deepEqual(store.state('A').capabilities,{files:true,browser:false,command:false,desktop:false});
  const next={files:true,browser:true,command:true,desktop:false};
  let prompts=0;
  const allow=()=>{prompts++;return true;};
  await Promise.all([1,2].map(()=>store.select('A','full',allow,()=>true,next)));
  assert.equal(prompts,1);
  const reloaded=new permissions.DesktopAccess(state);await reloaded.init();
  assert.deepEqual(reloaded.state('A').capabilities,next);
  assert.equal(reloaded.state('B').capabilities.browser,false);
  await reloaded.select('A','ask',assert.fail,assert.fail,{...next,files:false,browser:false});
  assert.equal(reloaded.state('A').mode,'ask');assert.equal(reloaded.state('A').capabilities.command,true);
});
test('外部产物有实际新建或修改才生成回执，按账号课题核验且拒绝替换和路径穿越',async t=>{
  const {state,root}=await dirs(t), outputs=new artifacts.WorkspaceArtifacts(state,[state]);
  const file=await outputs.target(root,'result.txt'),project='a:study';
  const before=await outputs.watch(root,['result.txt']);
  assert.equal(await outputs.record('a',project,root,file,before.get(file)),null);
  await fs.writeFile(file,'generated');
  const rec=await outputs.record('a',project,root,file,before.get(file));
  assert.equal(rec.kind,'create');
  assert.equal(await outputs.resolve(rec,'a'),file);
  await assert.rejects(outputs.resolve(rec,'b'));await assert.rejects(outputs.resolve({...rec,projectId:'a:other'},'a'));
  const now=await artifacts.stamp(file);
  assert.equal(await outputs.record('a',project,root,file,now),null);
  await fs.rename(file,file+'.old');await fs.writeFile(file,'different');
  await assert.rejects(outputs.resolve(rec,'a'),/替换/);
  await assert.rejects(outputs.target(root,'../secret.txt'));await assert.rejects(outputs.target(state,'secret.txt'));
  const signal=new AbortController().signal;
  const saved=await outputs.download(root,'data.csv',Buffer.from('col\n3'),signal);
  assert.equal(await fs.readFile(saved,'utf8'),'col\n3');
  await assert.rejects(outputs.download(root,'data.csv',Buffer.from('new'),signal));
  await assert.rejects(outputs.download(root,'r.cmd',Buffer.from('bad'),signal));
});
test('论文实验以原始字节复制上传表格，且只在其实验工具中写入研究脚本',async t=>{
  const {state,root}=await dirs(t), outputs=new artifacts.WorkspaceArtifacts(state,[state]);
  const original=Buffer.from([0xef,0xbb,0xbf,...Buffer.from('组,分数\r\nA,12\r\n')]);
  const input=thesis.validateThesisExperimentInputs([{name:'原表.csv',bytes:original}]);
  const staged=await thesis.stageThesisExperimentInputs(outputs,root,input,new AbortController().signal,[state]);
  assert.equal(staged[0].name,'原表.csv');
  assert.deepEqual(await fs.readFile(path.join(root,staged[0].path)),original);
  assert.match(staged[0].hash,/^[a-f0-9]{64}$/);
  assert.throws(()=>thesis.validateThesisExperimentInputs([{name:'../表.csv',bytes:original}]));
  const service=await files.createFileService({root,stateDir:state});
  t.after(()=>service.revoke());
  const script={path:'实验.py',kind:'put',content:'print("experiment")\n'};
  await assert.rejects(service.prepare(script),/只能直接编辑/);
  const preview=await service.prepare(script,true);
  await service.apply({id:preview.id,artifactProject:'a:study'});
  assert.equal((await service.read({path:script.path},true)).text,script.content);
  await assert.rejects(service.read({path:script.path}),/支持读取/);
});
test('论文实验仅以已成功命令的新输出签发可读取回执',async t=>{
  const {state,root}=await dirs(t),published=[];
  const machine=new control.ComputerControl({
    dir:state,protectedPaths:[state],access:{state:()=>({capabilities:{},fullComputerAccess:false})},
    getWorkspace:()=>({root}),assertTurn:turn=>turn.abort.signal.throwIfAborted(),approve:assert.fail,
    artifactAction:()=> 'open',event:(_turn,event)=>published.push(event)
  },{});
  const contents=Buffer.from('x,y\n1,3\n');
  let exitCode=15;
  const turn={sessionId:'experiment',account:'a',projectId:'a:study',thesisScope:'experiment',abort:new AbortController(),command:{
    async run(_name,_args,ctx){
      assert.equal(ctx.projectScoped,true);
      const running=exitCode===0?contents:Buffer.from('partial');
      await fs.writeFile(path.join(root,'result.csv'),running);
      return {exitCode,cwd:root};
    },dispose(){}
  }};
  t.after(()=>machine.release(turn));
  const run=()=>machine.perform(turn,{name:'command_run',args:{task:'script',path:'run.py',outputPaths:'result.csv'},callId:'experiment-fixture'});
  await run();
  assert.equal(turn.experimentRuns[0].exitCode,15);
  assert.deepEqual(turn.experimentRuns[0].artifacts,[]);
  assert.equal(published.length,0);
  exitCode=0;
  await run();
  const [receipt]=turn.experimentRuns[1].artifacts;
  assert.equal(receipt.format,'csv');
  assert.deepEqual(published[0].artifact,{...receipt,openAction:'open'});
  assert.deepEqual(await machine.outputs.readExperiment(receipt,'a',root),{name:'result.csv',bytes:new Uint8Array(contents)});
  await assert.rejects(machine.outputs.readExperiment(receipt,'a',state),/当前授权目录/);
  const ordinary=await machine.outputs.record('a','a:study',root,path.join(root,'result.csv'));
  await assert.rejects(machine.outputs.readExperiment(ordinary,'a',root),/论文实验/);
  await fs.writeFile(path.join(root,'result.csv'),'x,y\n1,9\n');
  await assert.rejects(machine.outputs.readExperiment(receipt,'a',root),/修改|变化/);
});
test('桌面工具表真正进原 Harness 循环，只有宿主数据能决定退出状态',async()=>{
  let steps=0;
  const seen=[];
  const result=await runAgentTurn({messages:[{role:'user',content:'运行课题脚本'}],computer:true,
    async requestModel({tools,messages}){
      const names=new Set(tools.map(t=>t.function.name));
      for(const name of ['command_run','browser_read','desktop_type','desktop_word_insert_picture','desktop_save'])assert(names.has(name));
      if(steps++) {assert.match(messages.at(-1).content,/"exitCode":19/);return {role:'assistant',content:'脚本失败'};}
      return {role:'assistant',content:null,tool_calls:[{type:'function',id:'cmd1',function:{name:'command_run',arguments:JSON.stringify({task:'versions'})}}]};
    },executeTool:async()=>({exitCode:19,stderr:'test error'}),onEvent:e=>seen.push(e)});
  assert.equal(result.text,'脚本失败');assert.equal(seen.at(-1).ok,false);assert.equal(seen.at(-1).exitCode,19);
});
test('从用户输入保留网页起点，不将工具的输出用作起始网址',()=>{
  assert.deepEqual(control.requestedUrls('请访问 https://example.com/report.pdf，读一下。'),['https://www.bing.com/search','https://example.com/report.pdf']);
});

test('整机权限由宿主按当前账号核验，截图只通过本轮的视觉通道传递',async t=>{
  const {state,root}=await dirs(t);
  const access=new permissions.DesktopAccess(state);
  await access.init();
  const machine=new control.ComputerControl({
    dir:state,protectedPaths:[state],access,getWorkspace:()=>({root}),assertTurn:turn=>turn.abort.signal.throwIfAborted(),approve:assert.fail
  },{});
  const captured=[];
  const turn={sessionId:'turn1',account:'A',projectId:'A:study',supportsVision:true,abort:new AbortController(),windows:{
    async run(name,args,ctx){
      assert.equal(ctx.fullAccess,true);
      captured.push(name);
      return {width:3,height:2,image:{mimeType:'image/png',data:'dGVzdA=='}};
    },dispose(){}
  }};
  t.after(()=>machine.release(turn));
  const screen=()=>machine.perform(turn,{name:'computer_screen',args:{},callId:'observe'});
  const caps={files:true,command:true,browser:true,desktop:true};
  await access.select('A','full',()=>true,()=>true,caps);
  await assert.rejects(screen(),/整台电脑/);
  access.toggle('A');
  const receipt=await screen();
  assert.equal(receipt.width,3);
  assert.ok(!('image' in receipt));
  assert.equal(turn.observation.data,'dGVzdA==');
  access.toggle('A');
  await assert.rejects(screen(),/整台电脑/);
  assert.deepEqual(captured,['computer_screen']);
});

test('整机访问可登记课题外的本机成果，并按原课题的回执重新打开',async t=>{
  const {state,root}=await dirs(t);
  const outputs=new artifacts.WorkspaceArtifacts(state,[state]);
  const file=path.join(path.dirname(root),'outside.txt');
  await assert.rejects(outputs.watch(root,[file]));
  const before=await outputs.watch(root,[file],true);
  await fs.writeFile(file,'fixture');
  const record=await outputs.record('A','A:study',root,file,before.get(file),undefined,true);
  assert.equal(await outputs.resolve(record,'A'),file);
  await assert.rejects(outputs.resolve(record,'B'));
});
