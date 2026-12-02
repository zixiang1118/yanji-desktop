'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const {hasAllToolGrants}=require('./access.cjs');
const {computerTools,generalTools,capabilities,thesisWordReplace,thesisDownload}=require('./tool-catalog.cjs');
const {WorkspaceArtifacts,stamp}=require('./workspace-artifacts.cjs');
const {researchScriptEngine}=require('./research-scripts.cjs');
const labels={command:'本机命令',browser:'专用浏览器',desktop:'Windows 软件'};
const digest=text=>createHash('sha256').update(text).digest('hex');
const fields=new Map([...computerTools,...generalTools,thesisWordReplace].map(([name,,schema])=>[name,schema]));

function requestedUrls(text){
  const urls=new Set(['https://www.bing.com/search']);
  for(const raw of text.match(/(?:https?:\/\/|www\.)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::\d+)?(?:[/?#][^\s<>"'）】。，、；]*)?|\b(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?=\/|\s|$|[，。：])/g)||[]){
    try{urls.add(new URL(/^https?:/i.test(raw)?raw:'https://'+raw).href);}catch{}
  }
  return [...urls];
}
function detailFor(name,args){
  if(name==='command_run')return args.command||[args.task,args.path].filter(Boolean).join(' ');
  if(name==='browser_open'){try{const url=new URL(args.url);return url.origin+url.pathname;}catch{return '访问网页';}}
  return [args.appId,args.windowId,args.elementId,args.id,args.path].filter(Boolean).join(' · ');
}
class ComputerControl{
  constructor(host,{setEmergencyStop}){
    this.host=host;
    this.outputs=new WorkspaceArtifacts(host.dir,host.protectedPaths);
    this.setEmergencyStop=setEmergencyStop;
    this.running=new Set();
    this.desktopOwner=null;
  }
  base(turn){return this.host.getWorkspace({projectId:turn.projectId},turn.account).root || os.homedir();}
  async begin(turn,userIntent){
    const text=typeof userIntent==='string'?userIntent.slice(0,24000):'';
    turn.startUrls=requestedUrls(text);
    turn.trustedScripts={};
    turn.watched=new Map();
    const permissions=this.host.access.state(turn.account).capabilities;
    if(!permissions.command||hasAllToolGrants(permissions))return;
    const root=this.base(turn);
    // Only scripts explicitly named in the user's request and already on disk
    // at turn start qualify. Script changes invalidate this exact fingerprint.
    for(const name of new Set((text.match(/(?:[\w\u3400-\u9fff-]+[\\/])*[\w\u3400-\u9fff.-]+\.(?:py|r)\b/gi)||[]).slice(0,12))){
      try{
        const file=await this.outputs.target(root,name);
        const stat=await fs.lstat(file);
        if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>1024*1024)continue;
        turn.trustedScripts[file]=digest(await fs.readFile(file));
      }catch{/* Missing or ambiguous scripts follow the normal approval path. */}
    }
  }
  engage(turn){
    if(this.running.has(turn))return;
    if(!this.running.size)this.setEmergencyStop?.(true);
    this.running.add(turn);
  }
  async perform(turn,{name,args,callId}){
    const researchBrowser=turn.thesisScope==='browser';
    const experiment=turn.thesisScope==='experiment';
    const host=this.host, capability=capabilities[name],schema=researchBrowser && name==='browser_download' ? thesisDownload[2] : fields.get(name);
    if(!schema||!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!Object.hasOwn(schema,k)))throw Error('未声明的电脑工具或参数。');
    for(const [key,p] of Object.entries(schema)){
      if((p.required||args[key]!==undefined)&&typeof args[key]!==p.type)throw Error('工具参数类型无效：'+key);
    }
    const {capabilities:state,fullComputerAccess}=host.access.state(turn.account);
    if(capability==='computer' && fullComputerAccess!==true)throw Error('此操作需要通过对话框盾牌开启整台电脑的完全访问。');
    const signal=turn.abort.signal,root=this.base(turn);
    const approve=(kind,description,detail)=>host.approve(turn,kind,{description,detail,model:turn.modelName},callId);
    this.engage(turn);
    if(capability!=='command' && capability!=='computer' && !researchBrowser && !state[capability] && name!=='browser_handoff'){
      await approve(capability,'允许本次'+labels[capability]+'操作？',name+'  '+detailFor(name,args));
    }
    host.assertTurn(turn);
    if((name==='desktop_screenshot'||name==='computer_screen')&&!turn.supportsVision)throw Error('当前模型未开启视觉输入。可读取窗口控件，或切换支持视觉的模型。');
    const {outputPaths,...inputs}=args;
    const watch=experiment?new Map():(turn.watched ||= new Map());
    const paths=outputPaths?.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)||[];
    if(paths.length>12)throw Error('每次最多核验 12 个输出文件。');
    if(name==='desktop_open_file'&&inputs.path){
      // If the opened document is in this project, keep its baseline through Save.
      try{ const file=await this.outputs.target(root,inputs.path,fullComputerAccess);if(!watch.has(file))watch.set(file,await stamp(file)); }catch{}
    }
    if((name==='desktop_word_insert_picture' || name==='desktop_word_replace_text') && inputs.documentPath){
      try{const file=await this.outputs.target(root,inputs.documentPath,fullComputerAccess);if(!watch.has(file))watch.set(file,await stamp(file));}catch{}
    }
    const baseline=await this.outputs.watch(root,paths,!experiment&&fullComputerAccess);
    if(!experiment)for(const [file,before] of baseline)if(!watch.has(file))watch.set(file,before);
    if(watch.size>48)throw Error('本轮跟踪的输出文件过多。');
    let result;
    try{
      host.assertTurn(turn);
      if(capability==='command'){
        if(!turn.command){
          const {createCommandTools}=require('./command-tools.cjs');
          turn.command=createCommandTools({baseDir:root,protectedPaths:host.protectedPaths,trustedScripts:turn.trustedScripts||{},trustDir:path.join(host.dir,'script-trust',digest(turn.projectId))});
        }
        result=await turn.command.run(name,inputs,{signal,granted:state.command,fullAccess:hasAllToolGrants(state),fullComputerAccess,projectScoped:experiment,
          onOutput:({stream,text})=>{if(!signal.aborted)host.event(turn,{type:'tool-output',callId,name,stream,text:String(text).slice(-10000)});},
          confirmCommand:async preview=>{
            await host.approve(turn,'command',{...preview,description:'运行这条本机命令？',model:turn.modelName},callId);
            return true;
          }});
      }else if(capability==='browser'){
        if(!this.browser){
          const {createBrowserTools}=require('./browser-tools.cjs');
          this.browser=createBrowserTools({stateDir:path.join(host.dir,'browser-profiles')});
        }
        result=await this.browser.execute({account:researchBrowser?'thesis-public:'+turn.account:turn.account,researchBrowser,sessionId:turn.sessionId,signal,startUrls:turn.startUrls,
          conversationId:turn.conversationId?digest(JSON.stringify([turn.projectId,turn.conversationId])):undefined,
          requestHandoff:async({url})=>{await approve('handoff','请在专用浏览器中手动操作，完成后继续。',url);return true;},
          saveDownload:async({path:requested,suggestedName,bytes})=>{
            if(researchBrowser){
              const {saveThesisDownload}=require('./thesis-tools.cjs');
              const downloads=require('electron').app.getPath('downloads');
              const destination=await saveThesisDownload(this.outputs,downloads,turn,suggestedName,bytes);
              const artifact=await this.outputs.record(turn.account,turn.projectId,destination.root,destination.file,null,'download');
              this.publish(turn,callId,name,artifact);
              return {path:destination.file,saved:true};
            }
            const target=requested||suggestedName;
            const advertised=path.extname(suggestedName||'').toLowerCase(), chosen=path.extname(target||'').toLowerCase();
            const equivalent=extension=>({'.jpeg':'.jpg','.markdown':'.md'}[extension]||extension);
            if(advertised&&chosen&&equivalent(advertised)!==equivalent(chosen))throw Error('目标文件的扩展名与下载资料不匹配。');
            if(!state.files)await approve('browser','将下载文件保存到本机？',path.resolve(root,target));
            host.assertTurn(turn);
            const file=await this.outputs.download(root,target,Buffer.from(bytes),signal,fullComputerAccess);
            const artifact=await this.outputs.record(turn.account,turn.projectId,root,file,null,'download',fullComputerAccess);
            this.publish(turn,callId,name,artifact);
            return {path:file,saved:true};
          }},name,inputs);
      }else{
        if(this.desktopOwner&&this.desktopOwner!==turn)throw Error('另一个对话正在操作 Windows 软件。');
        this.desktopOwner=turn;
        if(name==='computer_open'){
          if(!inputs.path.trim()||inputs.path.includes('\0'))throw Error('请提供程序、文件或文件夹路径。');
          const file=path.resolve(root,inputs.path);
          await fs.stat(file);
          host.assertTurn(turn);
          const error=await host.systemShell.openPath(file);
          if(error)throw Error('Windows 无法打开指定路径。'+error);
          result={opened:true,path:file};
        }else{
          if(!turn.windows){
            const {createWindowsTools}=require('./windows-tools.cjs');
            turn.windows=createWindowsTools({ownerPid:process.pid,baseDir:root,protectedPaths:host.protectedPaths});
          }
          result=await turn.windows.run(name,inputs,{signal,fullAccess:!turn.thesisScope && fullComputerAccess===true});
        }
        if(result?.image){
          const {image,...observation}=result;
          if(turn.supportsVision&&image.mimeType==='image/png'&&typeof image.data==='string'&&image.data.length<8*1024*1024){
            turn.observation={mimeType:image.mimeType,data:image.data};
            result={...observation,screenshot:'截图将随下次模型请求发送。'};
          }else throw Error('截图过大或当前模型无法接收。');
        }
      }
    }finally{
      for(const [file,before] of watch){
        try{
          const artifact=await this.outputs.record(turn.account,turn.projectId,root,file,before,undefined,fullComputerAccess);
          if(artifact){
            watch.set(file,await stamp(file));
            this.publish(turn,callId,name,artifact);
          }
        }catch{/* Another program may keep a file locked until its next Save. */}
      }
    }
    host.assertTurn(turn);
    if(experiment){
      const artifacts=[];
      for(const [file,before] of result.exitCode===0?baseline:[]){
        try{
          host.assertTurn(turn);
          const artifact=await this.outputs.record(turn.account,turn.projectId,root,file,before,undefined,false,{experiment:true,executedScript:result.executedScript});
          if(artifact){artifacts.push(artifact);this.publish(turn,callId,name,artifact);}
        }catch{/* Ignore unavailable or unstable outputs. */}
      }
      host.assertTurn(turn);
      const command=[researchScriptEngine(inputs.path),inputs.path].join(' ');
      (turn.experimentRuns ||= []).push({id:randomUUID(),command,cwd:result.cwd,exitCode:result.exitCode,artifacts});
      return {...result,artifacts:artifacts.map(({name,path,format,hash})=>({name,path,format,hash}))};
    }
    return result;
  }
  publish(turn,callId,name,artifact){
    if(!artifact)return;
    const value={...artifact,openAction:this.host.artifactAction(artifact.path)};
    this.host.event(turn,{type:'file-applied',id:value.id,callId,name,path:value.path,artifact:value});
  }
  release(turn){
    this.browser?.endTurn(turn.sessionId);
    if(this.desktopOwner===turn)this.desktopOwner=null;
    turn.observation=null;
    for(const tool of [turn.command,turn.windows])if(tool)Promise.resolve(tool.dispose()).catch(()=>{});
    if(this.running.delete(turn)&&!this.running.size)this.setEmergencyStop?.(false);
  }
  stop(){
    for(const turn of this.running)this.host.cancelTurn(turn);
  }
  close(account){
    if(!this.browser)return;
    if(account){Promise.all([this.browser.closeAccount(account),this.browser.closeAccount('thesis-public:'+account)]).catch(()=>{});return;}
    const browser=this.browser;this.browser=null;
    Promise.resolve(browser.close()).catch(()=>{});
  }
}
module.exports={ComputerControl,requestedUrls};
