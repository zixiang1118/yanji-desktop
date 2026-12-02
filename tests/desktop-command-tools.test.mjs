import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createCommandTools}=require('../desktop/command-tools.cjs');
const {ComputerControl}=require('../desktop/computer-control.cjs');
const windows={skip:process.platform!=='win32',timeout:60000};
test('scope checks use resolved paths and protect private material even when command permissions are active',windows,async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-cmd-scope-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const base=path.join(tmp,'project'),privateDir=path.join(tmp,'host-private');
  await fs.mkdir(base);await fs.mkdir(privateDir);
  const outside=path.join(tmp,'outside.txt'),inside=path.join(privateDir,'settings.txt');
  await fs.writeFile(outside,'separate project');await fs.writeFile(inside,'private fixture');
  const tool=createCommandTools({baseDir:base,protectedPaths:[privateDir]});
  t.after(()=>tool.dispose());
  const checks=[];
  const ctx={granted:true,confirmCommand:async p=>{checks.push(p);return false;}};
  await assert.rejects(tool.run('command_run',{task:'read',path:outside},ctx),/批准/);
  assert.equal(checks[0].outsideWorkspace,true);assert.equal(checks[0].path,outside);
  await assert.rejects(tool.run('command_run',{task:'read',path:inside},ctx),/私有/);
  assert.equal(checks.length,1);
});

test('command-only access runs read-only clock tasks directly and still confirms compound commands',windows,async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-cmd-clock-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:5}));
  const tool=createCommandTools({baseDir:temp});
  t.after(()=>tool.dispose());
  const options={granted:true,confirmCommand:async()=>assert.fail('Read-only clock lookup should run directly')};
  const date=await tool.run('command_run',{task:'date'},options);
  assert.equal(date.exitCode,0);
  assert.match(date.stdout.trim(),/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2}$/);
  const time=await tool.run('command_run',{command:'Get-Date -Format "HH:mm"'},options);
  assert.equal(time.exitCode,0);
  assert.match(time.stdout.trim(),/^\d{2}:\d{2}$/);

  const compound='Get-Date; Write-Output "fixture"';
  const reviewed=[];
  await assert.rejects(tool.run('command_run',{command:compound},{granted:true,confirmCommand:async preview=>{
    reviewed.push(preview.command);
    return false;
  }}),/未批准/);
  assert.deepEqual(reviewed,[compound]);
});

test('the global grant covers compound commands, other directories and new or modified scripts until revoked',windows,async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-cmd-global-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true,maxRetries:5}));
  const root=path.join(tmp,'project');
  await fs.mkdir(root);
  await fs.writeFile(path.join(tmp,'outside.txt'),'another directory');
  const caps={files:true,command:true,browser:true,desktop:true};
  const approvals=[];
  const machine=new ComputerControl({
    dir:tmp,protectedPaths:[],
    access:{state:()=>({capabilities:caps})},getWorkspace:()=>({root}),
    assertTurn(turn){turn.abort.signal.throwIfAborted();},event(){},
    async approve(turn,kind){approvals.push(kind);throw Error('用户已拒绝');},
  },{});
  const turn={account:'fixture',projectId:'fixture:project',abort:new AbortController()};
  t.after(()=>machine.release(turn));
  await machine.begin(turn,'处理本机资料');
  const run=args=>machine.perform(turn,{name:'command_run',args,callId:'fixture'});
  const compound={command:'Write-Output "one"; Write-Output "two"'};
  assert.match((await run(compound)).stdout,/one\s+two/);
  assert.equal((await run({cwd:tmp,task:'read',path:'outside.txt'})).stdout,'another directory');
  const script=path.join(root,'changed.py');
  for(const output of [41,42]){
    await fs.writeFile(script,`print(${output})\n`);
    const result=await run({task:'script',path:script});
    if(result.exitCode===0)assert.equal(result.stdout.trim(),String(output));
    else assert.match(result.stderr,/No installed interpreter found|No suitable Python runtime found|No installed Pythons/i);
  }
  assert.deepEqual(approvals,[]);
  Object.assign(caps,{files:false,command:false,browser:false,desktop:false});
  await assert.rejects(run({...compound,fullAccess:true}),/未声明/);
  await assert.rejects(run(compound),/用户已拒绝/);
  await assert.rejects(run({task:'date'}),/用户已拒绝/);
  assert.deepEqual(approvals,['command','command']);
});

test('whole-computer PowerShell uses native expansion and file types',windows,async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-shell-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5}));
  const tool=createCommandTools({baseDir:root});t.after(()=>tool.dispose());
  await fs.writeFile(path.join(root,'settings.ini'),'fixture=42');
  const result=await tool.run('command_run',{command:'Get-Content "$(Get-Location)/settings.ini"'},{
    granted:true,fullAccess:true,fullComputerAccess:true,confirmCommand:assert.fail
  });
  assert.equal(result.exitCode,0);assert.equal(result.stdout.trim(),'fixture=42');
});

test('command runner streams real PowerShell stdout, stderr and exit, and remembers only unchanged approved scripts',windows,async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-cmd-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:5}));
  const info=path.join(temp,'资料.txt'),script=path.join(temp,'fit.py'),trustDir=path.join(temp,'trust');
  await fs.writeFile(info,'本机研究资料');
  const calls=[];
  const tool=createCommandTools({baseDir:temp,trustDir});
  t.after(()=>tool.dispose());
  const options={granted:true,onOutput:item=>calls.push(item)};
  const output=await tool.run('command_run',{command:'Get-Content "资料.txt"'},options);
  assert.equal(output.exitCode,0);
  assert.equal(output.stdout,'本机研究资料');
  assert.deepEqual(calls,[{stream:'stdout',text:'本机研究资料'}]);
  await assert.rejects(tool.run('command_run',{command:'Write-Output "precise"'},options),/未批准/);
  const cmd='[Console]::Out.WriteLine("fixture-out");[Console]::Error.WriteLine("fixture-err");exit 9';
  const checked=[];
  const exact=await tool.run('command_run',{command:cmd},{...options,confirmCommand:async preview=>{checked.push(preview);return true;}});
  assert.equal(checked[0].command,cmd);assert.equal(checked[0].cwd,temp);
  assert.match(exact.stdout,/fixture-out/);assert.match(exact.stderr,/fixture-err/);assert.equal(exact.exitCode,9);
  await fs.writeFile(script,'print(573)\n');
  const python=await tool.run('command_run',{command:'python fit.py'},{...options,confirmCommand:async preview=>{
    assert.equal(preview.sha256,crypto.createHash('sha256').update('print(573)\n').digest('hex'));return true;
  }});
  // Python is an optional dependency. The hash authorization exists regardless
  // of availability; with Python installed, verify an actual interpreter result.
  if(python.exitCode===0)assert.match(python.stdout,/573/);
  else assert.match(python.stderr,/No installed interpreter found|No suitable Python runtime found|No installed Pythons/i);
  const reopened=createCommandTools({baseDir:temp,trustDir});
  t.after(()=>reopened.dispose());
  assert.equal((await reopened.run('command_run',{command:'python fit.py'},options)).exitCode,python.exitCode);
  await fs.writeFile(script,'print(574)\n');
  await assert.rejects(reopened.run('command_run',{command:'python fit.py'},options),/未批准/);
});

test('aborting a running command kills its owned child process and stops subsequent output',windows,async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-cmd-tree-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:5}));
  const tool=createCommandTools({baseDir:temp});t.after(()=>tool.dispose());
  const controller=new AbortController();
  let childPid;
  const request=tool.run('command_run',{command:
    '$child=Start-Process -FilePath "$PSHOME/powershell.exe" -ArgumentList "-NoProfile","-NonInteractive","-Command","Start-Sleep 30" -WindowStyle Hidden -PassThru;[Console]::WriteLine($child.Id);Start-Sleep 30',
    timeoutMs:15000},{signal:controller.signal,confirmCommand:async()=>true,onOutput:({text})=>{
      const value=Number(text.trim());if(Number.isInteger(value)&&value>0){childPid=value;controller.abort();}
    }});
  await assert.rejects(request,/abort|停止/i);
  assert(childPid>0,'Did not observe test-owned child.');
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.throws(()=>process.kill(childPid,0),e=>e.code==='ESRCH');
});
