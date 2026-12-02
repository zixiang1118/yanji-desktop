// Run against the built Windows EXE. A real copy under the user's temporary C:
// directory exercises the same cross-volume discovery path as the default installation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {_electron as electron} from 'playwright-core';
import {docx} from './fixtures/desktop-documents.mjs';

const dev=process.argv[2]==='--dev',workspace=fileURLToPath(new URL('../',import.meta.url));
const source=dev?createRequire(import.meta.url)('electron'):path.resolve(process.argv[2] || 'release/win-unpacked/研迹.exe');
await fs.access(source);
const parent=await fs.realpath(os.tmpdir()),tmp=await fs.mkdtemp(path.join(parent,'yanji-local-packaged-'));
const install=path.join(tmp,'install'),profile=path.join(tmp,'profile');
const exe=dev?source:path.join(install,path.basename(source));
const procQuery=promisify(execFile);
const ps=path.join(process.env.SystemRoot || 'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
async function converterProcesses(){
  const script="Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:YANJI_QA_CONVERTER_SCRIPT) } | ForEach-Object { [string]$_.ProcessId + ',' + [string]$_.ParentProcessId }";
  const {stdout}=await procQuery(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{
    windowsHide:true,timeout:10000,env:{...process.env,YANJI_QA_CONVERTER_SCRIPT:path.join(dev?workspace:path.join(install,'resources','app.asar.unpacked'),'desktop','local-converter')+path.sep},
  });
  return stdout.trim().split(/\s+/).filter(Boolean).map(row=>row.split(',').map(Number));
}
let app;
try{
  if(!dev)await fs.cp(path.dirname(source),install,{recursive:true});
  await fs.mkdir(profile);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.YANJI_CONVERTER_PYTHON;
  app=await electron.launch({executablePath:exe,args:[...(dev?['.']:[]),'--user-data-dir='+profile,'--start-minimized','--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],env,cwd:workspace,timeout:60000});
  const mode=await app.evaluate(({app,BrowserWindow})=>{BrowserWindow.getAllWindows().forEach(w=>w.hide());return {packaged:app.isPackaged,path:app.getAppPath(),profile:app.getPath('userData')};});
  assert.equal(mode.packaged,!dev);assert.equal(path.resolve(mode.profile),path.resolve(profile));
  if(!dev)assert.equal(path.parse(mode.path).root.toUpperCase(),'C:\\');
  const page=await app.firstWindow();await page.waitForURL('**/index.html*',{timeout:45000});
  const bytes=docx().toString('base64');
  const result=await page.evaluate(async data=>{
    const capabilities=await (await fetch('/api/documents/capabilities')).json();
    const missing=await fetch('/api/literature/fulltext');
    const exportResponse=await fetch('/api/documents/office-layout?format=pdf',{method:'POST',headers:{'content-type':'application/octet-stream'},
      body:Uint8Array.from(atob(data),c=>c.charCodeAt(0))});
    const rendered=new Uint8Array(await exportResponse.arrayBuffer());
    return {capabilities,fulltextStatus:missing.status,exportStatus:exportResponse.status,pdfHeader:new TextDecoder().decode(rendered.slice(0,5)),
      error:exportResponse.ok?undefined:new TextDecoder().decode(rendered.slice(0,200))};
  },bytes);
  assert.deepEqual(result.capabilities,{officeLayout:true,conversion:true});
  assert.equal(result.fulltextStatus,400);assert.equal(result.exportStatus,200,JSON.stringify(result));assert.equal(result.pdfHeader,'%PDF-');
  const active=await converterProcesses(), owned=new Set([app.process().pid]);
  for(let n=0;n<active.length;n++)for(const [pid,parent] of active)if(owned.has(parent))owned.add(pid);
  assert.ok(owned.size>1,'this app session ran its private converter');
  await app.close();app=null;
  const live=async()=>(await converterProcesses()).filter(([pid])=>!dev || owned.has(pid));
  let remaining=await live();
  for(let n=0;n<5 && remaining.length;n++){await new Promise(r=>setTimeout(r,600));remaining=await live();}
  assert.deepEqual(remaining,[]);
  console.log(JSON.stringify({packaged:mode.packaged,drive:path.parse(mode.path).root,result,remainingConverterProcesses:remaining.length},null,2));
} finally {
  await app?.close();
  assert.equal(path.dirname(await fs.realpath(tmp)),parent);assert.ok(path.basename(tmp).startsWith('yanji-local-packaged-'));
  await fs.rm(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:300});
}
