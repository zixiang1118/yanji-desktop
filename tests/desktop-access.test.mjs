import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import access from '../desktop/access.cjs';
const require=createRequire(import.meta.url);
const {DesktopHost}=require('../desktop/host.cjs');

async function fixture(t) {
  const dir=await mkdtemp(path.join(os.tmpdir(),'yanji-mode-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const events=[];
  const store=new access.DesktopAccess(dir,(account,mode)=>events.push([account,mode]));
  await store.init();
  return {dir,store,events};
}
const yes=async()=>true;

test('完全访问只需确认一次，按账号记住，关闭后重启恢复逐次确认',async t=>{
  const {dir,store,events}=await fixture(t);
  assert.equal(store.mode('A'),'ask');
  let prompts=0;
  const allow=async()=>{prompts++;return true;};
  await Promise.all([store.select('A','full',allow,yes),store.select('A','full',allow,yes)]);
  assert.equal(prompts,1);
  const enabled={files:true,command:true,browser:true,desktop:true};
  assert.deepEqual(store.state('A').capabilities,enabled);
  assert.equal(store.state('A').fullComputerAccess,true);
  assert.equal(store.mode('B'),'ask');
  assert.deepEqual(events,[['A','full']]);
  const reload=new access.DesktopAccess(dir,()=>{});
  await reload.init();
  assert.equal(reload.mode('A'),'full');
  assert.deepEqual(reload.state('A').capabilities,enabled);
  assert.equal(reload.state('A').fullComputerAccess,true);
  await reload.select('A','full',assert.fail,yes);
  await reload.select('A','ask',assert.fail,yes);
  await store.init();
  assert.equal(store.mode('A'),'ask');
});

test('取消确认、切回逐次或登出后返回的旧确认都不能开启权限',async t=>{
  const {store}=await fixture(t);
  assert.deepEqual(await store.select('A','full',async()=>false,yes),{mode:'ask'});
  assert.deepEqual(await store.select('A','full',yes,async()=>false),{mode:'ask'});
  for(const invalidate of [()=>store.select('A','ask',assert.fail,yes),()=>store.invalidateDialogs()]){
    const pending=Promise.withResolvers();
    const mode=store.select('A','full',()=>pending.promise,yes);
    await Promise.resolve();
    await invalidate();
    pending.resolve(true);
    assert.deepEqual(await mode,{mode:'ask'});
  }
  await assert.rejects(store.select('A','invalid',assert.fail,yes));
});

test('损坏的设置文件默认逐次确认',async t=>{
  const {store,dir}=await fixture(t);
  await writeFile(path.join(dir,'computer-access.json'),'{');
  await store.init();
  assert.equal(store.mode('A'),'ask');
});

test('一键切换会补齐旧授权并阻止待确认的请求恢复已关闭权限',async t=>{
  const {store}=await fixture(t);
  const enabled={files:true,command:true,browser:true,desktop:true};
  const disabled={files:false,command:false,browser:false,desktop:false};
  await store.select('A','full',yes,yes,{...disabled,files:true});
  const pending=Promise.withResolvers();
  const legacy=store.select('A','full',()=>pending.promise,yes,enabled);
  await Promise.resolve();
  assert.deepEqual(store.toggle('A'),{mode:'full',capabilities:enabled,fullComputerAccess:true});
  assert.deepEqual(store.toggle('A'),{mode:'ask',capabilities:disabled,fullComputerAccess:false});
  pending.resolve(true);
  assert.deepEqual(await legacy,{mode:'ask',capabilities:disabled,fullComputerAccess:false});
});

test('旧版四项权限保留原授权，整机访问在用户开启后按账号持久化',async t=>{
  const {store,dir}=await fixture(t);
  const caps={files:true,command:true,browser:true,desktop:true};
  await writeFile(path.join(dir,'computer-access.json'),JSON.stringify({version:2,accounts:[['A',caps],['B',caps]]}));
  await store.init();
  assert.deepEqual(store.state('A'),{mode:'full',capabilities:caps,fullComputerAccess:false});
  await store.select('A','full',()=>false,yes);
  assert.equal(store.state('A').fullComputerAccess,false);
  await store.select('A','full',assert.fail,yes,caps);
  assert.equal(store.toggle('A').fullComputerAccess,true);
  await store.init();
  assert.equal(store.state('A').fullComputerAccess,true);
  assert.equal(store.state('B').fullComputerAccess,false);
});

test('切回逐次确认时，进行中的读取结果不会发给模型，准备中的写入不会落盘',async t=>{
  const {dir}=await fixture(t);
  const host=new DesktopHost({stateDir:dir,window:()=>null});
  await host.init();
  for(const name of ['read_file','propose_write']) {
    host.access.toggle('A');
    const entered=Promise.withResolvers(), finished=Promise.withResolvers();
    const end=Promise.withResolvers();
    end.promise.catch(()=>{});
    const turn={sessionId:'one',account:'A',mode:'full',projectId:'A:project',abort:new AbortController(),end};
    host.active.set(turn.sessionId,turn);
    let applied=false,discarded=false;
    const perform=()=>{entered.resolve();return finished.promise;};
    host.service=async()=>({read:perform,prepare:perform,apply(){applied=true;},discard(){discarded=true;}});
    const operation=host.tool(turn,{name,args:{path:'合成.md',content:'合成'}});
    await entered.promise;
    host.access.toggle('A');
    finished.resolve({text:'合成样本',id:'synthetic'});
    await assert.rejects(operation,/取消/);
    assert.equal(applied,false);
    assert.equal(discarded,name==='propose_write');
    host.active.clear();
  }
});
