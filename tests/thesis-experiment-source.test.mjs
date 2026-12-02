import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ComputerControl } from '../desktop/computer-control.cjs';
import { createFileService } from '../desktop/files.cjs';
import { checkThesisTool } from '../desktop/thesis-tools.cjs';
import { auditThesisExperiment } from '../public/thesis-experiment-audit.js';
import { prepareThesisExperimentArtifacts, readStoredThesisExperiment, thesisExperimentFallbackArtifacts } from '../public/thesis-experiments.js';

const source = "import {writeFileSync} from 'node:fs';\nwriteFileSync('interaction.log', '点击查看 | 显示来源\\n关闭窗口 | 已退出');";
const digest = value => createHash('sha256').update(value).digest('hex');

test('the scoped read_file accepts validation_summary.json and logs without granting general access or direct edits', async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'thesis-json-'));
  t.after(() => rm(directory,{recursive:true,force:true,maxRetries:3}));
  const root = path.join(directory,'project'), state = path.join(directory,'state');
  await mkdir(root);
  const service = await createFileService({root,stateDir:state});
  t.after(() => service.revoke());
  const experiment = {thesisScope:'experiment',thesisIntent:'核验原始运行记录'};
  for (const [name,source] of [['validation_summary.json','{"passed":true}'],['interaction.log','show => visible'],['behavior_log.jsonl','{"op":"show"}\n']]) {
    await writeFile(path.join(root,name),source);
    assert.doesNotThrow(() => checkThesisTool(experiment,'read_file',{path:name},{selectedRoot:root}));
    assert.equal((await service.read({path:name},true)).text,source);
    assert.throws(() => checkThesisTool({...experiment,thesisScope:'files'},'read_file',{path:name},{selectedRoot:root}));
    await assert.rejects(service.read({path:name}));
    assert.throws(() => checkThesisTool(experiment,'propose_write',{path:name},{selectedRoot:root}));
    assert.throws(() => checkThesisTool(experiment,'read_file',{path:'../'+name},{selectedRoot:root}));
  }
});

test('a successful real project run signs its original analysis script only when requested', {skip:process.platform !== 'win32'}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'thesis-source-'));
  t.after(() => rm(directory,{recursive:true,force:true,maxRetries:3}));
  const root = path.join(directory,'project'), state = path.join(directory,'state');
  await mkdir(root);
  await writeFile(path.join(root,'run.mjs'),source);
  await writeFile(path.join(root,'unrelated.mjs'),'// Other source in the same project');
  const control = new ComputerControl({
    dir:state, protectedPaths:[state], getWorkspace:() => ({root}),
    access:{state:() => ({capabilities:{files:true,command:true,browser:true,desktop:true},fullComputerAccess:true})},
    assertTurn:turn => turn.abort.signal.throwIfAborted(), approve:assert.fail, event() {}, artifactAction:() => 'reveal'
  },{});
  const turn = {sessionId:'test-source',account:'user',projectId:'user:project',thesisScope:'experiment',abort:new AbortController()};
  t.after(() => control.release(turn));
  const run = outputPaths => control.perform(turn,{name:'command_run',args:{task:'script',path:'run.mjs',outputPaths},callId:'source-test'});
  await run('interaction.log');
  assert.deepEqual(turn.experimentRuns[0].artifacts.map(item => item.name),['interaction.log']);
  await run('run.mjs\nunrelated.mjs\ninteraction.log');
  const receipts = turn.experimentRuns[1].artifacts;
  assert.deepEqual(receipts.map(item => item.name),['run.mjs','interaction.log']);
  assert.equal(receipts[0].kind,'source');
  assert.equal(receipts[0].hash,digest(source));
  const read = await control.outputs.readExperiment(receipts[0],'user',root);
  assert.equal(new TextDecoder().decode(read.bytes),source);
  await assert.rejects(run('../outside.mjs'));
  await writeFile(path.join(root,'run.mjs'),source+'\n// changed');
  await assert.rejects(control.outputs.readExperiment(receipts[0],'user',root));
});

test('verified source and behavior logs persist independently of numerical tables', async () => {
  const contents = new Map([['分析.mjs',source],['交互.log','点击查看 | 显示来源\n关闭窗口 | 已退出'],['分析.mjs.txt',source]]);
  const artifacts = Array.from(contents,([name,value]) => ({id:name,name,hash:digest(value)}));
  const run = {id:'run-1',exitCode:0,artifacts};
  const prepared = await prepareThesisExperimentArtifacts([run],{
    readArtifact:async ({name}) => ({name,bytes:new TextEncoder().encode(contents.get(name))})
  });
  assert.deepEqual(prepared.failures,[]);
  assert.equal(prepared.sources.length,2);
  assert.equal(prepared.logs.length,1);
  assert.equal(prepared.data.length,0);
  const paper = {info:{title:'可复用的分析与交互核验'},materials:prepared.attachments.map(item => item.material)};
  const blobs = new Map(prepared.attachments.map(item => [item.material.id,item.upload.blob]));
  const readFile = async id => blobs.get(id);
  const restored = await readStoredThesisExperiment(paper,{materialIds:[...blobs.keys()]},{readFile});
  assert.deepEqual(restored.artifacts,prepared.artifacts);
  assert.deepEqual(await thesisExperimentFallbackArtifacts(restored),{tables:[],charts:[],images:[],failures:[]});
  const [code,log] = paper.materials.map(item => item.id);
  const result = await auditThesisExperiment(paper,async (_prompt,data) => {
    assert.equal(data.materials.find(item => item.id === code).artifactKind,'source');
    assert.equal(data.materials.find(item => item.id === log).recordKind,'log');
    const metrics = [
      {claimType:'artifact',artifactFormat:'source',materialIds:[code]},
      {claimType:'measurement',materialIds:[code]},
      {claimType:'measurement',materialIds:[log]},
      {claimType:'behavior',materialIds:[log],observation:{materialId:log,operation:'点击查看',outcome:'显示来源'}},
      {claimType:'behavior',materialIds:[log],observation:{materialId:log,operation:'点击查看',outcome:'已退出'}}
    ].map((item,index) => ({...item,name:'核验 '+index,status:'supported',detail:'引用独立附件'}));
    return {metrics,action:'none'};
  },{readFile});
  assert.deepEqual(result.metrics.map(item => item.status),['supported','missing','missing','supported','missing']);
});

test('only valid UTF-8 JSON objects or arrays with explicit output paths become verified structured logs', async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'thesis-json-receipt-'));
  t.after(() => rm(directory,{recursive:true,force:true,maxRetries:3}));
  const project = path.join(directory,'project');
  await mkdir(project);
  const {WorkspaceArtifacts} = await import('../desktop/workspace-artifacts.cjs');
  const outputs = new WorkspaceArtifacts(path.join(directory,'state'),[]);
  const contents = JSON.stringify({checks:[
    {operation:'点击查询',expected:'零错误',observed:'列表已显示'},
    {operation:'提交表单',observed:'返回错误'}
  ]},null,2);
  const valid = 'validation_summary.json';
  const signed = [];
  for (const [name,value] of [[valid,contents],['invalid.json','{oops}'],['scalar.json','123'],['binary.json',Buffer.from([123,34,255,34,58,49,125])]]) {
    const file = path.join(project,name);
    await writeFile(file,value);
    const receipt = outputs.record('user','user:project',project,file,null,undefined,false,{experiment:true});
    if (name===valid) signed.push(await receipt);
    else await assert.rejects(receipt);
  }
  const prepared = await prepareThesisExperimentArtifacts([{id:'run',exitCode:0,artifacts:signed}],{
    readArtifact:item => outputs.readExperiment(item,'user',project)
  });
  assert.equal(prepared.logs.length,1);
  assert.equal(prepared.data.length,0);
  assert.equal(prepared.sources.length,0);
  const [{material,upload}] = prepared.attachments;
  const readFile = async () => upload.blob;
  assert.equal(await upload.blob.text(),contents);
  const paper = {materials:[material]};
  const reopened = await readStoredThesisExperiment(paper,{materialIds:[material.id]},{readFile});
  assert.deepEqual(reopened.logs,prepared.logs);
  assert.deepEqual(await thesisExperimentFallbackArtifacts(reopened),{tables:[],charts:[],images:[],failures:[]});
  const audited = await auditThesisExperiment(paper,async (_prompt,data) => {
    assert.deepEqual(data.materials[0].logRecords,JSON.parse(contents).checks);
    const metrics = ['列表已显示','零错误','返回错误'].map(outcome => ({
      name:outcome,claimType:'behavior',status:'supported',materialIds:[material.id],detail:'定位操作与实际结果',
      observation:{materialId:material.id,operation:'点击查询',outcome}
    }));
    metrics.push({name:'统计值',claimType:'measurement',status:'supported',materialIds:[material.id],detail:'数字核验'});
    return {metrics,action:'none'};
  },{readFile});
  assert.deepEqual(audited.metrics.map(item => item.status),['supported','missing','missing','missing']);
});

test('JSONL verifies all lines and binds nested observations to their own recorded operation', async t => {
  const directory=await mkdtemp(path.join(tmpdir(),'thesis-jsonl-'));
  t.after(()=>rm(directory,{recursive:true,force:true,maxRetries:3}));
  const root=path.join(directory,'project');
  await mkdir(root);
  const {WorkspaceArtifacts}=await import('../desktop/workspace-artifacts.cjs');
  const outputs=new WorkspaceArtifacts(path.join(directory,'state'),[]);
  const file=path.join(root,'behavior_log.jsonl');
  const first=JSON.stringify({operation:'click_arm_full',expected:'成功',observed:{clicked:'full',visibleRows:1}});
  const second=JSON.stringify({operation:'reset_filter',observed:{clicked:'all',visibleRows:3}});
  const contents=first+'\r\n\r\n'+second+'\n';
  const issue=()=>outputs.record('user','user:project',root,file,null,undefined,false,{experiment:true});
  for(const invalid of [contents+'[]',contents+'22',contents+'null',first.repeat(2),'\n\t\n', (first+'\n').repeat(18)+'{broken}']){
    await writeFile(file,invalid);
    await assert.rejects(issue());
  }
  await writeFile(file,contents);
  const receipt=await issue();
  const imported=await prepareThesisExperimentArtifacts([{id:'run',exitCode:0,artifacts:[receipt]}],{
    readArtifact:item=>outputs.readExperiment(item,'user',root)
  });
  const [{material,upload}]=imported.attachments;
  assert.equal(material.type,'log');
  assert.equal(material.experiment.sha256,digest(contents));
  assert.equal(await upload.blob.text(),contents);
  const audited=await auditThesisExperiment({materials:[material]},async (_prompt,data)=>{
    assert.equal(data.materials[0].logRecords[0].observed,JSON.stringify({clicked:'full',visibleRows:1}));
    const metrics=['"visibleRows":1','"visibleRows":3','成功'].map(outcome=>({
      name:outcome,claimType:'behavior',materialIds:[material.id],status:'supported',detail:'查询本行实际观察',
      observation:{materialId:material.id,operation:'click_arm_full',outcome}
    }));
    return {metrics,action:'none'};
  },{readFile:async()=>upload.blob});
  assert.deepEqual(audited.metrics.map(item=>item.status),['supported','missing','missing']);
});
