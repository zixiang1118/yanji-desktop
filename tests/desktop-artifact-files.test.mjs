import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,rm,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import desktop from '../desktop/host.cjs';

test('fully authorized experiments select a durable per-paper folder while manual selection and existing roots keep their behavior',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'yanji-thesis-project-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const documentsDir=path.join(dir,'documents'),manual=path.join(dir,'manual'),stateDir=path.join(dir,'state');
  await Promise.all([mkdir(documentsDir),mkdir(manual)]);
  let picks=0;
  const create=async()=>{
    const host=new desktop.DesktopHost({window:()=>null,stateDir,documentsDir,selectFolder:async()=>{picks++;return manual;}});
    await host.init();return host;
  };
  const host=await create(),account='student';
  const choose=(h,id)=>h.chooseWorkspace({projectId:account+':'+id,thesisExperiment:true},account);
  assert.equal((await choose(host,'first')).selectedRoot,manual);
  host.access.toggle(account);
  assert.equal((await choose(host,'first')).selectedRoot,manual);
  const [one,two]=await Promise.all([choose(host,'second'),choose(host,'second')]);
  assert.equal(picks,1);assert.equal(one.selectedRoot,two.selectedRoot);
  assert.equal(path.dirname(one.selectedRoot),path.join(documentsDir,'研迹论文实验'));
  assert.notEqual(one.selectedRoot,(await choose(host,'third')).selectedRoot);
  assert.equal((await choose(await create(),'second')).selectedRoot,one.selectedRoot);
});

async function fixture(t) {
  const temp=await mkdtemp(path.join(os.tmpdir(),'yanji-artifact-test-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const root=path.join(temp,'课题'),stateDir=path.join(temp,'private');
  await mkdir(root);
  const opened=[];
  const systemShell={
    openPath:async file=>{opened.push({action:'open',file});return '';},
    showItemInFolder:file=>{opened.push({action:'reveal',file});}
  };
  const newHost=async()=>{
    const host=new desktop.DesktopHost({window:()=>null,stateDir,systemShell});
    await host.init();
    return host;
  };
  const host=await newHost(),account='researcher',projectId=account+':paper';
  host.roots.set(projectId,root);
  const turn={account,projectId,sessionId:'test-turn',mode:'ask',modelName:'合成模型',abort:new AbortController()};
  host.active.set(turn.sessionId,turn);
  const events=[];
  host.notify=(_channel,event)=>{
    events.push(event);
    if(event.type==='approval')host.respond({id:event.id,allow:true},account);
  };
  const tool=async(name,args,callId='call-1')=>{
    await host.tool(turn,{name,args,callId});
    return events.filter(event=>event.type==='file-applied').at(-1)?.artifact;
  };
  return {root,host,newHost,account,projectId,opened,events,tool};
}

test('写入回执与具体调用匹配；重启后打开最新正文，复制或移动使用目标文件',async t=>{
  const {root,newHost,account,opened,events,tool}=await fixture(t);
  const created=await tool('propose_write',{path:'初稿.md',content:'合成初稿'});
  assert.equal(created.kind,'create');
  assert.equal(events.at(-1).callId,'call-1');
  assert.equal(events.find(e=>e.type==='approval').callId,'call-1');
  assert.equal(opened.length,0);
  const updated=await tool('propose_replace',{path:'初稿.md',oldText:'初稿',newText:'结果'},'call-2');
  const restarted=await newHost();
  assert.deepEqual(await restarted.openArtifact(created,account),{action:'open'});
  assert.deepEqual(opened[0],{action:'open',file:path.join(root,'初稿.md')});
  assert.equal(updated.kind,'replace');
  const copy=await tool('propose_copy',{path:'初稿.md',to:'备份.txt'},'call-3');
  assert.equal(copy.path,'备份.txt');
  const moved=await tool('propose_move',{path:'备份.txt',to:'定稿.txt'},'call-4');
  await restarted.openArtifact({...moved,path:'伪造的目标.cmd',openAction:'reveal'},account);
  assert.deepEqual(opened[1],{action:'open',file:path.join(root,'定稿.txt')});
  await assert.rejects(restarted.openArtifact(copy,account),/移动|删除/);
});

test('拒绝伪造、跨账号和跨课题回执；撤销或文件缺失时不调用打开器',async t=>{
  const {root,host,newHost,account,projectId,opened,tool}=await fixture(t);
  const card=await tool('propose_write',{path:'结果.md',content:'合成'});
  const restart=await newHost();
  for(const wrong of [{...card,receipt:'ask.../bad'},{...card,id:'../other'},{...card,projectId:account+':other'}]){
    await assert.rejects(restart.openArtifact(wrong,account));
  }
  await assert.rejects(restart.openArtifact({...card,projectId:'other:paper'},'other'));
  const service=await host.service(projectId,account);
  await service.undo({id:card.id});
  await assert.rejects(restart.openArtifact(card,account),/撤销/);
  const other=await tool('propose_write',{path:'不在了.txt',content:'test'});
  await rename(path.join(root,'不在了.txt'),path.join(root,'新位置.txt'));
  await assert.rejects(restart.openArtifact(other,account),/移动|删除/);
  assert.equal(opened.length,0);
});

test('非文档文件仅在资源管理器中定位，按钮传入的打开方式不能覆盖文件类型',async t=>{
  const {root,host,account,opened,tool}=await fixture(t);
  await writeFile(path.join(root,'资料.bin'),'synthetic');
  const card=await tool('propose_copy',{path:'资料.bin',to:'副本.bin'});
  assert.equal(card.openAction,'reveal');
  await host.openArtifact({...card,openAction:'open'},account);
  assert.deepEqual(opened,[{action:'reveal',file:path.join(root,'副本.bin')}]);
});
