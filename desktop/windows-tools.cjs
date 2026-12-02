'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {allowed}=require('./native/local-path.cjs');

const nativeDir=path.join(__dirname.replace(/app\.asar(?=[\\/]|$)/i,'app.asar.unpacked'),'native');
const bridge=path.join(nativeDir,'windows-uia.ps1');
const inputBridge=path.join(nativeDir,'desktop-input.ps1');
const powershell=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const extensions={word:['.docx'],excel:['.xlsx','.csv','.tsv'],powerpoint:['.pptx'],notepad:['.txt','.md','.markdown','.csv','.tsv','.log']};
const invalid=text=>Object.assign(Error(text),{code:'WINDOW_TARGET'});
const isStartApp=id=>typeof id==='string' && /^start:[^\x00-\x1f]{1,1024}$/.test(id);
function createWindowsTools({ownerPid=process.pid,protectedPaths=[]}={}) {
  const windows=new Map(),workers=new Set(), opened=new Map();
  let closed=false,selected=null,operation=false;
  async function call(action,data,ctx,script=bridge) {
    ctx.signal?.throwIfAborted();
    if(closed||process.platform!=='win32')throw Error('Windows 桌面会话不可用。');
    return new Promise((resolve,reject)=>{
      const child=spawn(powershell(),['-NoLogo','-NoProfile','-NonInteractive','-Sta','-File',script],
        {windowsHide:true,stdio:['pipe','pipe','pipe']});
      let output=[],error='',size=0,reason;
      const stop=err=>{reason=err;child.kill();};
      const abort=()=>stop(ctx.signal.reason||Error('桌面操作已停止。'));
      const timer=setTimeout(()=>stop(Error('等待 Windows 应用响应超时。')),20000);
      const worker={stop,done:null};
      let complete;
      worker.done=new Promise(r=>{complete=r;});
      workers.add(worker);
      ctx.signal?.addEventListener('abort',abort,{once:true});
      child.stdout.on('data',bytes=>{
        size+=bytes.length;
        if(size>5*1024*1024){stop(Error('窗口结果过大。'));return;}
        output.push(bytes);
      });
      child.stderr.on('data',bytes=>{if(error.length<3000)error+=bytes.toString('utf8');});
      child.once('error',e=>{reason=e;});
      child.once('close',code=>{
        clearTimeout(timer);ctx.signal?.removeEventListener('abort',abort);workers.delete(worker);complete();
        if(reason)return reject(reason);
        try {
          const result=JSON.parse(Buffer.concat(output).toString('utf8').trim());
          if(code!==0||result.error)throw Error(result.error||error||'Windows 操作失败。');
          resolve(result);
        } catch(e){reject(e instanceof SyntaxError?Error('Windows 桌面服务未返回结果。'+error.slice(0,300)):e);}
      });
      child.stdin.on('error',()=>{});
      const request={...data,action};
      if(script===bridge){request.ownerPid=ownerPid;request.fullAccess=ctx.fullAccess===true;}
      child.stdin.end(JSON.stringify(request));
      if(ctx.signal?.aborted)abort();
    });
  }
  function remember(item) {
    const description={appId:item.appId,title:item.title,...(item.appName&&{appName:item.appName})};
    for(const [id,win] of windows)if(win.handle===item.handle&&win.pid===item.pid&&win.started===item.started)
      return {windowId:id,...description};
    const id=randomUUID();windows.set(id,item);
    if(windows.size>256)for(const key of windows.keys()){if(key!==selected?.id){windows.delete(key);break;}}
    return {windowId:id,...description};
  }
  async function localFile(value,exts) {
    if(typeof value!=='string'||!/^[A-Za-z]:[\\/]/.test(value)||value.slice(2).includes(':')||/[\x00-\x1f]/.test(value))
      throw invalid('请选择本机磁盘上的完整文件路径。');
    const file=await fs.realpath(value);
    await allowed(file,protectedPaths);
    if(!/^[A-Za-z]:[\\/]/.test(file)||!exts.includes(path.extname(file).toLowerCase())||!(await fs.stat(file)).isFile())
      throw invalid('此操作不支持该类型的本机文件。');
    return file;
  }
  async function run(name,args={},ctx={}) {
    if(operation)throw Error('该桌面会话正在操作另一个窗口。');
    operation=true;
    try {
      if(name==='computer_screen'||name==='computer_input'){
        if(ctx.fullAccess!==true)throw invalid('此操作需要开启完全访问电脑。');
        if(name==='computer_screen')return await call('screen',{},ctx,inputBridge);
        const {action,...data}=args;
        if(!['move','click','drag','scroll','text','shortcut'].includes(action))throw invalid('未知的桌面输入操作。');
        return await call(action,data,ctx,inputBridge);
      }
      if(name==='desktop_list_apps'){
        if(args.query!==undefined && (typeof args.query!=='string'||args.query.length>200))throw invalid('应用搜索词过长或无效。');
        return await call('apps',{query:args.query},ctx);
      }
      if(name==='desktop_list_windows'){
        if(args.appId!==undefined && (typeof args.appId!=='string' || !(Object.hasOwn(extensions,args.appId)
          || ctx.fullAccess===true && (/^process:\d+$/.test(args.appId)||isStartApp(args.appId)))))throw invalid('请选择已列出的应用或窗口。');
        if(args.title!==undefined&&(typeof args.title!=='string'||args.title.length>200))throw invalid('窗口标题过长或无效。');
        const out=await call('windows',{appId:args.appId,title:args.title},ctx);
        return {windows:out.windows.map(remember)};
      }
      if(name==='desktop_launch_app'){
        if(!Object.hasOwn(extensions,args.appId) && !(ctx.fullAccess===true && isStartApp(args.appId)))throw invalid('请选择已列出的应用。');
        return await call('launch',{appId:args.appId},ctx);
      }
      const id=args.windowId, win=windows.get(id);
      if(!win)throw invalid('请重新列出并选择 Windows 窗口。');
      if(name==='desktop_attach_window') {
        const out=await call('attach',{target:win},ctx);
        selected={id,controls:new Map(),view:null,pictures:[]};
        return {windowId:id,appId:win.appId,title:out.title,attached:true};
      }
      if(selected?.id!==id)throw invalid('当前会话尚未附着到这个窗口。');
      if(name==='desktop_read_window'){
        const out=await call('read',{target:win},ctx);
        selected.controls.clear();
        const elements=out.elements.map(({runtime,...rest})=>{
          const elementId=randomUUID();selected.controls.set(elementId,runtime);
          return {elementId,...rest};
        });
        selected.view={width:out.width,height:out.height};
        return {windowId:id,title:out.title,elements,truncated:out.truncated,...selected.view};
      }
      if(name==='desktop_screenshot'){
        const out=await call('screenshot',{target:win},ctx);
        selected.view={width:out.width,height:out.height};
        return {windowId:id,...selected.view,image:{mimeType:'image/png',data:out.data}};
      }
      if(name==='desktop_open_file'){
        const file=await localFile(args.path,extensions[win.appId]||[]);
        const out=await call('open',{target:win,file},ctx);
        opened.set(win.appId,file);selected.pictures=[];
        selected.controls.clear();selected.view=null;
        return {opened:true,appId:win.appId,path:file,...out};
      }
      if(name==='desktop_word_insert_picture') {
        if(win.appId!=='word')throw invalid('请附着要编辑的 Word 文档窗口。');
        if(typeof args.heading!=='string'||!args.heading.trim()||args.heading.length>300||/[\r\n\x00]/.test(args.heading))throw invalid('需要一条可唯一定位的章节标题。');
        const document=await localFile(args.documentPath,['.docx']),file=await localFile(args.imagePath,['.png']);
        const marker='Yanji picture '+randomUUID();
        const out=await call('picture',{target:win,document,file,heading:args.heading.trim(),marker},ctx);
        selected.pictures.push({marker,document});selected.controls.clear();selected.view=null;
        return out;
      }
      if(name==='desktop_word_replace_text') {
        if(win.appId!=='word')throw invalid('请先绑定 Word 文稿窗口。');
        const document=await localFile(args.documentPath,['.docx']);
        const {oldText,newText}=args;
        if(typeof oldText!=='string'||!oldText.trim()||typeof newText!=='string'||oldText.length>12000||newText.length>12000||
          /[\x00-\x1f]/.test(oldText+newText))throw invalid('请提供同一段内的原文和替换文本。');
        selected.controls.clear();selected.view=null;
        return call('replaceText',{target:win,document,oldText,newText},ctx);
      }
      if(name==='desktop_save'){
        if(!['notepad','word','excel','powerpoint'].includes(win.appId))throw invalid('此窗口不支持文档保存。');
        const pending=selected.pictures;
        const candidate=args.path||pending.at(-1)?.document||(win.appId==='notepad'?opened.get('notepad'):null);
        const file=candidate ? await localFile(candidate,extensions[win.appId]) : null;
        if(win.appId==='notepad'&&!file)throw invalid('请先通过此会话打开文本文件，或提供其完整保存路径。');
        const out=await call('save',{target:win,file,markers:pending.map(p=>p.marker)},ctx);
        selected.pictures=[];return out;
      }
      if(!['desktop_click','desktop_type'].includes(name))throw Error('未知的 Windows 桌面工具。');
      const runtime=selected.controls.get(args.elementId);
      let point;
      if(!runtime){
        if(name!=='desktop_click'||args.elementId!==undefined||!selected.view||
          !Number.isInteger(args.x)||!Number.isInteger(args.y)||args.x<0||args.y<0||
          args.x>=selected.view.width||args.y>=selected.view.height)throw invalid('请重新读取控件，或使用最近窗口截图上的有效坐标。');
        point={x:args.x,y:args.y,...selected.view};
      }
      if(name==='desktop_type'&&(typeof args.text!=='string'||args.text.length>10000||args.text.includes('\0')))throw invalid('输入需为 10000 字以内的普通文本。');
      const out=await call(name==='desktop_click'?'click':'type',{target:win,runtime,point,text:args.text},ctx);
      selected.controls.clear();selected.view=null;
      return out;
    } finally {operation=false;}
  }
  return {run,async dispose(){closed=true;selected=null;windows.clear();const calls=[...workers];
    for(const w of calls)w.stop(Error('桌面会话已断开。'));await Promise.all(calls.map(w=>w.done));}};
}
module.exports={createWindowsTools};
