import test from './fixtures/desktop-window-test.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createWindowsTools}=require('../desktop/windows-tools.cjs');
test('selected Notepad edits and saves a disposable text file on disk',{
  skip:process.platform!=='win32',timeout:65000,
},async t=>{
  const tool=createWindowsTools();
  if((await tool.run('desktop_list_windows',{appId:'notepad'})).windows.length){
    await tool.dispose();t.skip('A user Notepad window is open');return;
  }
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yanji-note-')),label='spectra-'+randomUUID().slice(0,10);
  const file=path.join(dir,label+'.txt'),text='S-116 光谱复核完成';
  await fs.writeFile(file,'');
  const system=process.env.SystemRoot,ps=path.join(system,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const starter=spawn(path.join(system,'System32','notepad.exe'),[file],{stdio:'ignore',windowsHide:false});
  starter.unref();
  t.after(async()=>{
    await tool.dispose();
    // Close only the window displaying the uniquely named, test-owned document.
    await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',
      `$w=@(Get-Process -Name Notepad -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowTitle -like '*${label}*'}); foreach($p in $w){[void]$p.CloseMainWindow()}`],{windowsHide:true}).catch(()=>{});
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5});
  });
  let target;const limit=Date.now()+20000;
  while(!target&&Date.now()<limit){
    [target]=(await tool.run('desktop_list_windows',{appId:'notepad',title:label})).windows;
    if(!target)await new Promise(resolve=>setTimeout(resolve,300));
  }
  assert(target,'Dedicated Notepad file did not open.');
  const {windowId}=target;
  await tool.run('desktop_attach_window',{windowId});
  const {elements}=await tool.run('desktop_read_window',{windowId});
  const edit=elements.find(e=>e.role==='Document')||elements.find(e=>e.role==='Edit');
  assert(edit,'Missing edit control in '+JSON.stringify(elements.map(e=>[e.name,e.role])));
  await tool.run('desktop_type',{windowId,elementId:edit.elementId,text});
  const saved=await tool.run('desktop_save',{windowId,path:file});
  assert.equal(saved.saved,true);
  assert.equal((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''),text);
});
