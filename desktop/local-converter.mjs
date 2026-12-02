import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2'),
  'local-converter','desktop_server.py');
const missing = '本机未找到转换器 Python 环境。请安装转换依赖，或设置 YANJI_CONVERTER_PYTHON。';

async function fixedWindowsRoots() {
  if(process.platform!=='win32')return [];
  const ps=path.join(process.env.SystemRoot || 'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  try {
    const {stdout}=await promisify(execFile)(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',
      '[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq [IO.DriveType]::Fixed } | ForEach-Object { $_.Name }'],
      {windowsHide:true,timeout:5000,maxBuffer:2048});
    return stdout.split(/\r?\n/).map(s=>s.trim()).filter(s=>/^[a-z]:\\$/i.test(s));
  } catch {return [];}
}

export async function findConverterPython({python,resourcesPath,locations=[here,process.execPath],fixedRoots=fixedWindowsRoots}={}) {
  const configured = python || process.env.YANJI_CONVERTER_PYTHON;
  if (configured) {
    if (!path.isAbsolute(configured) || !existsSync(configured)) throw Error(missing);
    return {file:configured,args:[]};
  }
  if(resourcesPath){
    const bundled=path.join(resourcesPath,'converter-runtime',process.platform==='win32'?'python.exe':'bin/python');
    if(existsSync(bundled))return {file:bundled,args:[]};
  }
  function fromProject(project){
    const folder=path.join(project,'tools','yanji-document-converter');
    const executable=path.join(folder,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
    if(['service.py','worker.py','.venv/pyvenv.cfg'].every(item=>existsSync(path.join(folder,item))) && existsSync(executable)) return executable;
  }
  // Recognize the existing Yanji development layout even if the desktop staging
  // folder is several levels below the original project. Do not run a project script.
  const seen = new Set();
  for (const start of locations) {
    for (let p=path.resolve(start); !seen.has(p); p=path.dirname(p)) {
      seen.add(p);
      const parents=path.basename(p)==='科研agent' ? [p] : p===path.dirname(p) ? [path.join(p,'科研agent')] : [];
      for (const root of parents) {
        const file=fromProject(root);if(file)return {file,args:[]};
      }
      if (p===path.dirname(p)) break;
    }
  }
  // A per-user installation on C: can reuse the existing converter on another
  // fixed volume. Probe this single product path per volume, never recurse.
  for(const drive of await fixedRoots()){
    const file=fromProject(path.join(drive,'科研agent'));if(file)return {file,args:[]};
  }
  const launcher = process.platform==='win32' && path.join(process.env.SystemRoot || 'C:/Windows','py.exe');
  if (launcher && existsSync(launcher)) return {file:launcher,args:['-3']};
  throw Error(missing);
}

const exitPromise = child => new Promise(resolve => {
  if (child.exitCode!==null || child.signalCode!==null) resolve();
  else { child.once('exit',resolve);child.once('error',resolve); }
});
function deadline(ms) {
  let timer;
  return {promise:new Promise(resolve=>{timer=setTimeout(resolve,ms);timer.unref();}),clear:()=>clearTimeout(timer)};
}

export function createLocalConverter({python,resourcesPath=process.resourcesPath,fetchImpl=globalThis.fetch}={}) {
  let active, starting, stopped=false;
  async function stopChild(child) {
    if (!child?.pid || child.exitCode!==null || child.signalCode!==null) return;
    const ended=exitPromise(child), timeout=deadline(8000);
    child.stdin.end();
    try { await Promise.race([ended,timeout.promise]); } finally { timeout.clear(); }
    if (child.exitCode===null && child.signalCode===null) {
      // A Windows venv executable may itself supervise the base interpreter.
      // Only use its exact owned PID tree if pipe-based shutdown did not finish.
      if(process.platform==='win32'){
        const tool=path.join(process.env.SystemRoot || 'C:/Windows','System32','taskkill.exe');
        await new Promise(resolve=>execFile(tool,['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000},resolve));
      }
      if(child.exitCode===null && child.signalCode===null)child.kill();
      await ended;
    }
  }
  async function launch() {
    if (stopped) throw Error('桌面转换器已关闭。');
    const cmd=await findConverterPython({python,resourcesPath}), token=randomBytes(32).toString('hex');
    if(stopped)throw Error('桌面转换器已关闭。');
    const child=spawn(cmd.file,[...cmd.args,'-I','-u','-B',script],{
      shell:false, windowsHide:true, cwd:path.dirname(script), stdio:['pipe','pipe','ignore'],
      env:Object.fromEntries(['SystemRoot','SYSTEMROOT','WINDIR','PATH','Path','COMSPEC','TMP','TEMP','LOCALAPPDATA',
        'APPDATA','USERPROFILE','PROGRAMFILES','PROGRAMFILES(X86)','SYSTEMDRIVE'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),
    });
    active=child;
    child.stdin.on('error',()=>{});
    const lines=createInterface({input:child.stdout});
    let timer;
    try {
      const hello=await new Promise((resolve,reject)=>{
        timer=setTimeout(()=>reject(Error('本机文档转换器启动超时。')),15000);
        lines.once('line',line=>{
          try {
            if (line.length>512) throw Error();
            const value=JSON.parse(line);
            if (value.protocol!==1 || !Number.isInteger(value.port) || value.port<1 || value.port>65535) throw Error();
            resolve(value);
          } catch { reject(Error('转换器初始化应答无效。')); }
        });
        child.once('error',()=>reject(Error(missing)));
        child.once('exit',()=>reject(Error('本机转换器未能启动，请检查所选 Python 运行环境。')));
        child.stdin.write(JSON.stringify({token})+'\n');
      });
      const base='http://127.0.0.1:'+hello.port;
      const headers={'X-Yanji-Desktop-Session':token};
      const probe=await fetchImpl(base+'/desktop-health',{headers,redirect:'error',signal:AbortSignal.timeout(3000)});
      const caps=probe.ok && await probe.json();
      if (!caps || caps.protocol!==1 || typeof caps.officeLayout!=='boolean' || typeof caps.conversion!=='boolean') throw Error('未通过本机转换器握手。');
      if(stopped)throw Error('桌面转换器已关闭。');
      return {child,base,headers,caps:{officeLayout:caps.officeLayout,conversion:caps.conversion}};
    } catch(error) { await stopChild(child); throw error; }
    finally {clearTimeout(timer);lines.close();}
  }
  function connection() {
    if (stopped) return Promise.reject(Error('桌面转换器已关闭。'));
    if (!starting) {
      const attempt=launch();
      starting=attempt;
      const clear=()=>{if(starting===attempt){starting=undefined;active=undefined;}};
      attempt.then(({child})=>{if(child.exitCode!==null || child.signalCode!==null)clear();else child.once('exit',clear);},clear);
    }
    return starting;
  }
  return {
    async capabilities() {
      try { return (await connection()).caps; }
      catch(e) { return {officeLayout:false,conversion:false,message:e.message}; }
    },
    async fetch(url,options={}) {
      const input=new URL(url);
      if (input.origin !== 'http://127.0.0.1:8795' || !['/health','/v1/convert','/v1/office-layout'].includes(input.pathname)) {
        throw Error('未知本机转换接口。');
      }
      const server=await connection();
      const headers=new Headers(options.headers);
      headers.set('X-Yanji-Desktop-Session',server.headers['X-Yanji-Desktop-Session']);
      return fetchImpl(server.base+input.pathname+input.search,{...options,headers,redirect:'error',credentials:'omit'});
    },
    async close() { stopped=true; await stopChild(active); },
  };
}
