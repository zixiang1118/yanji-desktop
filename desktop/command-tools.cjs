'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {StringDecoder} = require('node:string_decoder');
const {inside,allowed} = require('./native/local-path.cjs');
const {researchScriptEngine}=require('./research-scripts.cjs');

const MAX_OUTPUT = 65536;
const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const native = name => path.join(__dirname.replace(/app\.asar(?=[\\/]|$)/i,'app.asar.unpacked'),'native',name);
const failure = text => Object.assign(Error(text),{code:'DENIED'});
const key = p => path.normalize(p).toLowerCase();
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const argPattern = String.raw`(?:"([^"\x00-\x1f]+)"|'([^'\x00-\x1f]+)'|([^\s"'` + '`' + String.raw`$;&|<>]+))`;
// A full match is converted into a typed operation. The source string never
// reaches a PowerShell parser for these commands.
const simple = new RegExp('^(Get-Content|Get-ChildItem|python(?:\\.exe)?|Rscript(?:\\.exe)?)\\s+'+
  '(?:(?:-LiteralPath)\\s+)?'+argPattern+'$','i');
const dateCommand=/^Get-Date(?:[ \t]+-Format[ \t]+(?:"([\w :/.+\-]{1,80})"|'([\w :/.+\-]{1,80})'|([\w:/.+\-]{1,80})))?$/i;
function localAbsolute(value, base) {
  if(typeof value!=='string'||!value.trim()||value.length>1024||/[\x00-\x1f]/.test(value)||
    /^[\\/]{2}|^[A-Za-z]:(?![\\/])|^[\\/](?![\\/])/.test(value))throw Error('请使用本机磁盘路径。');
  const p=path.resolve(base,value);
  if(!/^[A-Za-z]:[\\/]/.test(p)||p.slice(2).includes(':'))throw Error('仅支持本机普通磁盘路径。');
  return p;
}
function normalize(command, task, fullComputerAccess) {
  if(task && !['list','read','location','csv_summary','versions','date','script'].includes(task))throw Error('未知的本机任务。');
  if(task){
    if(command)throw Error('任务和命令应分别提交。');
    return {task};
  }
  if(typeof command!=='string'||!command.trim()||command.length>16384||command.includes('\0')) throw Error('请提供有效的 PowerShell 命令。');
  // Whole-computer users can submit PowerShell source with its own quoting,
  // variables and wildcards, or opt into a typed task such as script.
  if(fullComputerAccess)return {task:'exact',command};
  const line=command.trim();
  if(/^(?:pwd|Get-Location)$/i.test(line))return {task:'location'};
  if(/^(?:ls|dir|Get-ChildItem)$/i.test(line))return {task:'list'};
  const date=dateCommand.exec(line);
  if(date)return {task:'date',format:date[1]||date[2]||date[3]};
  const match=simple.exec(line);
  if(!match)return {task:'exact',command};
  const name=match[1].toLowerCase(), file=match[2]||match[3]||match[4];
  if(name==='get-childitem')return {task:'list',file};
  if(name==='get-content')return {task:'read',file};
  return {task:'script',file,engine:name.startsWith('python')?'python':'Rscript'};
}

function createCommandTools({baseDir,onOutput,confirmCommand,trustedScripts={},trustDir,protectedPaths=[]}={}) {
  const active=new Set(), trusted=new Map();
  for(const [file,digest] of Object.entries(trustedScripts))if(path.isAbsolute(file)&&/^[a-f0-9]{64}$/i.test(digest))trusted.set(key(file),digest.toLowerCase());
  let disposed=false;
  const trustFile = file => path.join(trustDir,hash(Buffer.from(key(file)))+'.json');
  async function approvedScript(file,digest) {
    if(trusted.get(key(file))===digest)return true;
    if(!trustDir)return false;
    try{return JSON.parse(await fs.readFile(trustFile(file),'utf8')).sha256===digest;}
    catch(error){if(error.code==='ENOENT'||error instanceof SyntaxError)return false;throw error;}
  }
  async function remember(file,digest) {
    if(trustDir) {
      await fs.mkdir(trustDir,{recursive:true});
      const record=trustFile(file),temp=record+'.'+crypto.randomUUID()+'.tmp';
      try {await fs.writeFile(temp,JSON.stringify({sha256:digest}),{flag:'wx'});await fs.rename(temp,record);}
      finally {await fs.rm(temp,{force:true});}
    }
    trusted.set(key(file),digest);
  }
  async function run(name,args={},ctx={}) {
    if(name!=='command_run')throw Error('未知的命令工具。');
    if(process.platform!=='win32'||disposed)throw Error('Windows 命令会话已关闭或不可用。');
    const signal=ctx.signal;
    signal?.throwIfAborted();
    const cwd=await fs.realpath(localAbsolute(args.cwd||'.',baseDir||process.cwd()));
    localAbsolute(cwd,cwd);
    const scope=await fs.realpath(baseDir||process.cwd());
    await allowed(cwd,protectedPaths);
    if(!(await fs.stat(cwd)).isDirectory())throw Error('命令工作目录不存在。');
    const task=normalize(args.command,args.task,ctx.fullComputerAccess===true), approve=ctx.confirmCommand||confirmCommand;
    const plan={...task,cwd};
    if(['list','read','csv_summary','script'].includes(task.task)){
      const p=task.file||args.path||(task.task==='list'?'.':'');
      if(!p)throw Error('请提供任务使用的文件。');
      plan.file=await fs.realpath(localAbsolute(p,cwd));
      localAbsolute(plan.file,cwd);
      await allowed(plan.file,protectedPaths);
      if(task.task==='read'&&!/\.(?:txt|md|markdown|csv|tsv|json|yaml|yml|log)$/i.test(plan.file))throw Error('此任务仅支持本地文本资料。');
      if(task.task==='csv_summary'&&!/\.csv$/i.test(plan.file))throw Error('请选择 CSV 文件。');
    }
    if(task.task==='script'){
      plan.engine=researchScriptEngine(plan.file);
      if(!plan.engine || task.engine && plan.engine!==task.engine)throw Error('请选择匹配的 Python、R 或 JavaScript 脚本。');
      const info=await fs.stat(plan.file);
      if(!info.isFile()||info.size>2*1024*1024)throw Error('研究脚本应为 2 MiB 以内的普通文件。');
      plan.digest=hash(await fs.readFile(plan.file));
    }
    const requestedTimeout=Number(args.timeoutMs??60000);
    if(!Number.isSafeInteger(requestedTimeout)||requestedTimeout<100||requestedTimeout>600000)throw Error('命令超时应在 100 毫秒至 10 分钟内。');
    const granted=ctx.granted===true;
    const fullAccess=granted && ctx.fullAccess===true;
    const outside=!inside(scope,cwd)||(plan.file&&!inside(scope,plan.file));
    if(ctx.projectScoped && (task.task!=='script' || outside))throw Error('论文实验的脚本和工作目录必须位于授权的课题文件夹内。');
    const needsApproval=!fullAccess && (!granted || outside || task.task==='exact' ||
      (task.task==='script' && !await approvedScript(plan.file,plan.digest)));
    if(needsApproval){
      const preview={kind:'command',command:args.command||[task.task,plan.file].filter(Boolean).join(' '),cwd,
        ...(plan.file&&{path:plan.file}),...(outside&&{outsideWorkspace:true,workspace:scope}),
        ...(plan.digest&&{script:plan.file,sha256:plan.digest}),timeoutMs:requestedTimeout};
      if(!approve||!(await approve(preview)))throw failure('用户未批准此本机命令。');
      if(granted && plan.digest)await remember(plan.file,plan.digest);
    }
    signal?.throwIfAborted();
    if(disposed)throw Error('命令会话已关闭。');
    if(active.size>=3)throw Error('本会话正在运行的命令过多。');
    return new Promise((resolve,reject)=>{
      const child=spawn(powershell(),['-NoLogo','-NoProfile','-NonInteractive','-File',native('command-runner.ps1')],
        {cwd,windowsHide:true,stdio:['pipe','pipe','pipe']});
      let stopReason,finished=false;
      function stop(error){if(!stopReason)stopReason=error;child.kill();}
      const abort=()=>stop(signal.reason||Error('命令已停止。'));
      const timer=setTimeout(()=>stop(Error('命令运行超时，已停止进程树。')),requestedTimeout);
      const state={stop,done:null};
      let complete;
      state.done=new Promise(r=>{complete=r;});
      active.add(state);
      signal?.addEventListener('abort',abort,{once:true});
      const streams={stdout:'',stderr:''}, chunks={stdout:'',stderr:''},truncated={stdout:false,stderr:false};
      const sink=ctx.onOutput||onOutput;
      const flush=()=>{for(const stream of ['stdout','stderr']){
        const text=chunks[stream];chunks[stream]='';
        if(text&&sink)try{sink({stream,text});}catch{/* The output window may already have closed. */}
      }};
      const tick=setInterval(flush,100);
      function append(stream,text){
        const room=Math.max(0,MAX_OUTPUT-streams[stream].length),part=text.slice(0,room);
        streams[stream]+=part;chunks[stream]+=part;
        if(text.length>room)truncated[stream]=true;
      }
      for(const stream of ['stdout','stderr']){
        const decoder=new StringDecoder('utf8');
        child[stream].on('data',buf=>append(stream,decoder.write(buf)));
        child[stream].on('end',()=>append(stream,decoder.end()));
      }
      function finish(error,code){
        if(finished)return;finished=true;
        clearInterval(tick);clearTimeout(timer);signal?.removeEventListener('abort',abort);
        flush();active.delete(state);complete();
        if(error||stopReason)reject(stopReason||error);
        else resolve({exitCode:code,cwd,...streams,truncated,
          ...(ctx.projectScoped && plan.digest && {executedScript:{path:plan.file,sha256:plan.digest}})});
      }
      child.once('error',e=>finish(e));
      child.once('close',code=>finish(null,code));
      child.stdin.on('error',()=>{});
      child.stdin.end(JSON.stringify(plan));
      if(signal?.aborted)abort();
    });
  }
  return {run,async dispose(){disposed=true;const jobs=[...active];for(const j of jobs)j.stop(Error('命令会话已关闭。'));await Promise.all(jobs.map(j=>j.done));}};
}
module.exports={createCommandTools};
