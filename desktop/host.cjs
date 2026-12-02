const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const os = require('node:os');
const { utilityProcess, dialog, net, shell } = require('electron');
const { ORIGIN } = require('./site.cjs');
const { createFileService, readArtifactRecord } = require('./files.cjs');
const { createComputerFileService } = require('./computer-files.cjs');
const { DesktopAccess } = require('./access.cjs');
const { ComputerControl } = require('./computer-control.cjs');
const { capabilities, thesisTools } = require('./tool-catalog.cjs');
const { checkThesisTool, validateThesisExperimentInputs, stageThesisExperimentInputs,createThesisExperimentRoot } = require('./thesis-tools.cjs');

const LOCAL_MODEL_BRIDGE_ENDPOINT = 'http://127.0.0.1:18423/v1/chat/completions';
const LOCAL_SWE_MODELS = new Set(['devin/swe-2-1','devin/swe-2','devin/swe-2-flash']);
const LOCAL_SWE_STREAM_WAIT_MINUTES = 15;

const asKey = (value, fallback) => {
  const key = value ?? fallback;
  if (typeof key !== 'string' || !key.trim() || key.length > 512) throw Error('对话或课题标识无效。');
  return key;
};
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes,no) => {resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
const reasonText = error => String(error?.message || error).slice(0,1500);
const documentFormats=new Set(['.md','.markdown','.txt','.csv','.tsv','.pdf','.docx','.xlsx','.pptx',
  '.png','.jpg','.jpeg','.gif','.webp','.bmp','.tif','.tiff','.mp3','.wav','.mp4']);
function artifactAction(filename) { return documentFormats.has(path.extname(filename).toLowerCase()) ? 'open' : 'reveal'; }
function fileArtifact(record,service,mode,projectId) {
  const output=record.to || record.path;
  return {id:record.id,projectId,receipt:mode+'.'+service.journal,path:output,
    ...(record.to && {sourcePath:record.path}),kind:record.kind,openAction:artifactAction(output)};
}
function serviceURL(value) {
  const url = new URL(value);
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/chat/completions')) {
    throw Error('请选择使用 HTTPS 或本机地址的 Chat Completions 接口。');
  }
  return url.href;
}

class DesktopHost {
  constructor({window, stateDir, selectFolder, documentsDir, protectedPaths=[stateDir], systemShell=shell,setEmergencyStop}) {
    this.window=window;
    this.dir=stateDir;
    this.documentsDir=documentsDir;
    this.protectedPaths=protectedPaths;
    this.systemShell=systemShell;
    this.artifactAction=artifactAction;
    this.computer=new ComputerControl(this,{setEmergencyStop});
    this.generation=0;
    this.access=new DesktopAccess(stateDir,(account,mode)=>{
      for(const turn of this.active.values()) if(turn.account===account) this.cancelTurn(turn);
      for(const key of this.services.keys()) if(key.startsWith(account+':')) void this.releaseService(key);
      if(!this.access.state(account).capabilities.browser)this.computer.close(account);
      this.notify('yanji:access-mode',this.access.state(account));
    });
    this.selectFolder=selectFolder || (async () => {
      const {canceled,filePaths}=await dialog.showOpenDialog(this.window(),{
        title:'选择研迹可访问的课题文件夹',buttonLabel:'授权此文件夹',properties:['openDirectory']
      });
      return canceled ? null : filePaths[0];
    });
    this.roots=new Map();
    this.services=new Map();
    this.active=new Map();
    this.approvals=new Map();
    this.models=new Map();
    this.picks=new Map();
    this.saveQueue=Promise.resolve();
  }
  async init() {
    await fs.mkdir(this.dir,{recursive:true});
    await this.access.init();
    this.config=path.join(this.dir,'folders.json');
    try {
      const records=JSON.parse(await fs.readFile(this.config,'utf8'));
      for(const [id,root] of Object.entries(records)) if(typeof root==='string' && path.isAbsolute(root)) this.roots.set(id,root);
    } catch(error) { if(error.code!=='ENOENT') throw Error('课题文件夹授权记录无法读取，请检查 ' + this.config); }
  }
  getWorkspace({projectId},account) {
    const id=asKey(projectId,'default'),selectedRoot=this.roots.get(id)||null;
    const mode=this.access.mode(account);
    const root=selectedRoot || (mode==='full' ? os.homedir() : null);
    return {projectId:id,root,selectedRoot,mode,name:root?path.basename(root)||root:null};
  }
  async persist() {
    const contents=JSON.stringify(Object.fromEntries(this.roots),null,2);
    const save=this.saveQueue.catch(()=>{}).then(async()=>{
      const temp=this.config+'.'+randomUUID()+'.tmp';
      try { await fs.writeFile(temp,contents,{flag:'wx'}); await fs.rename(temp,this.config); }
      finally { await fs.rm(temp,{force:true}).catch(()=>{}); }
    });
    this.saveQueue=save;
    return save;
  }
  async chooseWorkspace({projectId,thesisExperiment=false},account) {
    const id=asKey(projectId,'default');
    const generation=this.generation;
    if(this.picks.has(id)) return this.picks.get(id);
    const operation=(async()=>{
      if(thesisExperiment===true&&this.roots.has(id))return this.getWorkspace({projectId:id},account);
      const auto=thesisExperiment===true&&this.documentsDir&&this.access.state(account).fullComputerAccess===true;
      const folder=auto?await createThesisExperimentRoot(this.documentsDir,account,id,this.protectedPaths):await this.selectFolder();
      if(folder){
        const root=await fs.realpath(folder);
        if(!(await fs.stat(root)).isDirectory()) throw Error('请选择文件夹。');
        if(generation!==this.generation) throw Error('登录状态或页面已变化，请重新选择文件夹。');
        if(auto&&!this.access.state(account).fullComputerAccess)throw Error('桌面授权已变化，请重新选择实验课题文件夹。');
        if(root!==this.roots.get(id)) {
          if(this.roots.has(id)||this.access.mode(account)==='full') this.stopProject(id);
          this.roots.set(id,root); await this.releaseService(id);
          await this.persist();
        }
      }
      return this.getWorkspace({projectId:id},account);
    })();
    this.picks.set(id,operation);
    try { return await operation; } finally { this.picks.delete(id); }
  }
  async revokeWorkspace({projectId},account) {
    const id=asKey(projectId,'default');
    if(this.picks.has(id)) throw Error('请先关闭当前文件夹选择窗口。');
    this.stopProject(id); this.roots.delete(id); await this.releaseService(id);
    await this.persist();
    return this.getWorkspace({projectId:id},account);
  }
  async service(projectId,account) {
    const {projectId:id,mode,root}=this.getWorkspace({projectId},account);
    if(!root) throw Error('请先选择并授权课题文件夹。');
    if(!this.services.has(id)){
      const instance=this.createService(root,mode,account);
      this.services.set(id,instance);
      instance.catch(()=>{if(this.services.get(id)===instance)this.services.delete(id);});
    }
    const instance=this.services.get(id),service=await instance;
    if(this.services.get(id)!==instance) throw Error('文件访问授权已变更。');
    return service;
  }
  journalDir(mode,account) {
    return mode==='full' ? path.join(this.dir,'computer-file-journal',createHash('sha256').update(account).digest('hex')) :
      path.join(this.dir,'file-journal');
  }
  createService(root,mode,account) {
    const options={stateDir:this.journalDir(mode,account),protectedPaths:this.protectedPaths};
    return mode==='full' ? createComputerFileService({...options,baseDir:root}) : createFileService({...options,root});
  }
  async openArtifact({id,receipt,projectId},account) {
    const generation=this.generation;
    if(typeof receipt==='string'&&receipt.startsWith('output.')&&account&&projectId?.startsWith(account+':')){
      const file=await this.computer.outputs.resolve({id,receipt,projectId},account);
      if(this.generation!==generation)throw Error('登录状态已变化。');
      const action=artifactAction(file);
      if(action==='open'){const error=await this.systemShell.openPath(file);if(error)throw Error('Windows 无法打开此文件。'+error);}
      else this.systemShell.showItemInFolder(file);
      return {action};
    }
    const match=typeof receipt==='string' && /^(ask|full)\.([0-9a-f]{64})$/.exec(receipt);
    if (!match || !account || !projectId?.startsWith(account+':')) throw Error('无效的文件结果。');
    const [,mode,journal]=match;
    // Resolve a committed output from the private journal, including after an
    // app restart. No path or file association comes from the renderer.
    const record=await readArtifactRecord(this.journalDir(mode,account),journal,id,projectId);
    let service;
    try {
      service=await this.createService(record.artifactRoot,mode,account);
      const file=await service.resolveArtifact({id,projectId,journal});
      if(generation!==this.generation) throw Error('登录状态或页面已变更，请重新打开文件。');
      const action=artifactAction(file);
      if(action==='open') {
        const error=await this.systemShell.openPath(file);
        if(error) throw Error('Windows 无法打开此文件。'+error);
      } else this.systemShell.showItemInFolder(file);
      return {action};
    } catch(error) {
      if (error?.code==='ENOENT') throw Error('文件已移动或删除，请检查原保存位置。');
      throw error;
    } finally {service?.revoke();}
  }
  async readThesisExperimentArtifact({id,receipt,projectId},account) {
    if(!account||!projectId?.startsWith(account+':'))throw Error('无效的实验结果。');
    const {selectedRoot}=this.getWorkspace({projectId},account),generation=this.generation;
    const result=await this.computer.outputs.readExperiment({id,projectId,receipt},account,selectedRoot);
    if(generation!==this.generation||selectedRoot!==this.getWorkspace({projectId},account).selectedRoot) {
      throw Error('课题文件夹授权已变更。');
    }
    return result;
  }
  async releaseService(id) {
    const previous=this.services.get(id);
    this.services.delete(id);
    if(previous) (await previous.catch(()=>null))?.revoke();
  }
  async listFiles({projectId,path:relative=''},account) { return (await this.service(projectId,account)).list({path:relative}); }
  async listHistory({projectId},account) { return this.getWorkspace({projectId},account).root ? (await this.service(projectId,account)).history() : []; }
  async undo({projectId,id},account) { return (await this.service(projectId,account)).undo({id}); }
  async saveExport({projectId,path:target,bytes},account) {
    const {root,mode}=this.getWorkspace({projectId},account);
    const service=await this.service(projectId,account);
    const preview=await service.prepareExport({path:target,bytes:Buffer.from(bytes)});
    try {
      if(mode==='ask') {
        const choice=await dialog.showMessageBox(this.window(),{type:'question',buttons:['取消','确认写入'],defaultId:0,cancelId:0,
          message:'将导出文件写入课题目录？',detail:path.join(root,target)});
        if(choice.response!==1) return {canceled:true};
      }
      if(await this.services.get(projectId)!==service) throw Error('文件访问授权已变更。');
      const record=await service.apply({id:preview.id,artifactProject:projectId});
      return {...record,artifact:fileArtifact(record,service,mode,projectId)};
    } finally {service.discard({id:preview.id});}
  }
  notify(channel,value) {
    const wc=this.window()?.webContents;
    if(wc && !wc.isDestroyed()) wc.send(channel,value);
  }
  event(turn,event) { this.notify('yanji:event',{...event,sessionId:turn.sessionId,projectId:turn.projectId}); }
  assertTurn(turn) {
    turn.abort.signal.throwIfAborted();
    if(this.active.get(turn.sessionId)!==turn) throw Error('该对话任务已结束。');
    if(turn.experimentStop)throw turn.experimentStop;
  }
  async approve(turn,kind,preview,callId) {
    this.assertTurn(turn);
    const id=randomUUID(),gate=deferred();
    this.approvals.set(id,{turn,gate});
    this.event(turn,{type:'approval',id,callId,kind,preview:{...preview,workspace:this.getWorkspace({projectId:turn.projectId},turn.account).name}});
    try {
      if(!(await gate.promise)) throw Object.assign(Error('用户已拒绝本次操作，请勿再次提出同一请求。'),{code:'USER_DENIED'});
      this.assertTurn(turn);
    } finally { this.approvals.delete(id); }
  }
  respond({id,allow},account) {
    const pending=this.approvals.get(id);
    if(!pending || pending.turn.account!==account) return {accepted:false};
    pending.gate.resolve(allow===true);
    this.approvals.delete(id);
    return {accepted:true};
  }
  async tool(turn,{name,args,callId}) {
    this.assertTurn(turn);
    if(turn.thesisScope) {
      if(!thesisTools[turn.thesisScope].includes(name)) throw Error('该操作超出了本轮论文任务范围。');
      if(Object.hasOwn(capabilities,name)){
        const workspace=this.getWorkspace({projectId:turn.projectId},turn.account);
        checkThesisTool(turn,name,args,workspace);
        if(turn.thesisScope==='experiment'&&name==='command_run')args={...args,path:path.resolve(workspace.selectedRoot,args.path)};
      }
    }
    if(Object.hasOwn(capabilities,name))return this.computer.perform(turn,{name,args,callId});
    const projectId=turn.projectId;
    if(!this.getWorkspace({projectId},turn.account).root) {
      await this.approve(turn,'workspace',{model:turn.modelName,description:'选择本次课题可访问的文件夹。'},callId);
      if(!(await this.chooseWorkspace({projectId},turn.account)).root) throw Object.assign(Error('已取消选择文件夹。'),{code:'USER_CANCELED'});
    }
    this.assertTurn(turn);
    if(turn.thesisScope) {
      const workspace=this.getWorkspace({projectId},turn.account);
      checkThesisTool(turn,name,args,workspace);
      if(workspace.mode==='ask' && typeof args.path==='string' && path.isAbsolute(args.path)) {
        args={...args,path:path.relative(workspace.root,args.path)||'.'};
      }
    }
    const service=await this.service(projectId,turn.account);
    const experiment=turn.thesisScope==='experiment';
    this.assertTurn(turn);
    if(['list_files','search_files','read_file'].includes(name)){
      const method={list_files:'list',search_files:'search',read_file:'read'}[name];
      const result=await service[method](args,experiment);
      if(turn.mode==='ask') {
        const text=typeof result.text==='string'?result.text:JSON.stringify(result,null,2);
        await this.approve(turn,'read-disclosure',{path:args.path||'.',name,model:turn.modelName,text},callId);
      }
      this.assertTurn(turn);
      return result;
    }
    let preview;
    if(name==='propose_write'){
      preview=await service.prepare({...args,kind:'put'},experiment);
    } else {
      const kind={propose_copy:'copy',propose_move:'move',propose_replace:'replace'}[name];
      if(!kind)throw Error('未注册的工具。');
      preview=await service.prepare({...args,kind},experiment);
    }
    let applied;
    try {
      if(turn.mode==='ask') await this.approve(turn,'write',{...preview,model:turn.modelName},callId);
      this.assertTurn(turn);
      applied=await service.apply({id:preview.id,artifactProject:projectId});
    } finally { service.discard({id:preview.id}); }
    this.event(turn,{type:'file-applied',id:preview.id,callId,name,path:preview.path,
      artifact:fileArtifact(applied,service,turn.mode,projectId)});
    // Do not disclose the original/proposed text merely because a write was approved.
    return {id:preview.id,path:preview.path,to:preview.to,applied:true};
  }
  async requestModel(turn,request) {
    this.assertTurn(turn);
    const observation=turn.observation;
    turn.observation=null;
    const experiment=turn.thesisScope==='experiment'&&request.tools?.length>0;
    let repair='';
    let transportRetried=false;
    for(;;){
      this.assertTurn(turn);
      if(experiment){
        if((turn.experimentModelRequests||0)>=24)throw Error('本轮实验已达到 24 次模型调用上限。');
        turn.experimentModelRequests=(turn.experimentModelRequests||0)+1;
      }
      const requestId=randomUUID(),gate=deferred();
      const pending={turn,gate,used:false};
      this.models.set(requestId,pending);
      const experimentState=experiment?{
        hasOutput:Boolean(turn.experimentRuns?.some(run=>run.exitCode===0&&run.artifacts?.length)),
        lastExitCode:turn.experimentRuns?.at(-1)?.exitCode,
        useTextTools:Boolean(turn.experimentProtocolRepairs),repair
      }:undefined;
      let reply;
      try{
        this.notify('yanji:model-request',{...request,sessionId:turn.sessionId,requestId,model:turn.model,...(observation&&{observation}),...(experiment&&{experimentState})});
        reply=await gate.promise;
        if(experiment&&!reply?.role&&typeof reply?.experimentTransportError==='string'){
          pending.transientTransport=true;
          throw Error(reply.experimentTransportError.slice(0,1000));
        }
      }catch(error){
        this.assertTurn(turn);
        if(!experiment||!pending.transientTransport||transportRetried||turn.experimentModelRequests>=24)throw error;
        // No assistant message has been delivered to the Harness, hence no tool could have run for this step.
        transportRetried=true;
        turn.experimentTransportRetries=(turn.experimentTransportRetries||0)+1;
        this.event(turn,{type:'experiment-model-retry',cause:'transport',requestNumber:turn.experimentModelRequests+1});
        continue;
      }finally{this.models.delete(requestId);}
      if(!experiment||reply?.role==='assistant'||typeof reply?.experimentStepRepair!=='string')return reply;
      if(turn.experimentProtocolRepairs)throw Error('实验步骤纠正后仍未收到可执行的工具请求。');
      if(turn.experimentModelRequests>=24)throw Error('本轮实验已达到 24 次模型调用上限。');
      turn.experimentProtocolRepairs=1;
      repair=reply.experimentStepRepair.slice(0,240);
      this.event(turn,{type:'experiment-model-retry',cause:'protocol',requestNumber:turn.experimentModelRequests+1});
    }
  }
  modelReply({requestId,message,error}) {
    const pending=this.models.get(requestId);
    if(!pending)return;
    if(error)pending.gate.reject(Error(String(error).slice(0,1000)));
    else pending.gate.resolve(message);
  }
  async completeModel({sessionId,requestId,endpoint,apiKey,body},account) {
    const pending=this.models.get(requestId);
    if(!pending || pending.used || pending.turn.sessionId!==sessionId || pending.turn.account!==account)throw Error('模型请求已过期。');
    this.assertTurn(pending.turn);
    if(!body || !Array.isArray(body.messages) || typeof body.model!=='string' || body.stream===true)throw Error('无效的模型请求。');
    const url=serviceURL(endpoint);
    const noLocalKey=apiKey==='yanji-local-no-key'&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname);
    const streamLocalReply=url===LOCAL_MODEL_BRIDGE_ENDPOINT &&
      LOCAL_SWE_MODELS.has(body.model) && ['xhigh','max'].includes(body.reasoning_effort);
    const payload=JSON.stringify(streamLocalReply?{...body,stream:true}:body);
    if(Buffer.byteLength(payload)>32*1024*1024)throw Error('模型上下文过大。');
    pending.used=true;
    const headers = {'Content-Type':'application/json'};
    if (url === LOCAL_MODEL_BRIDGE_ENDPOINT) headers.Origin = ORIGIN;
    if (apiKey && !noLocalKey) headers.Authorization = 'Bearer ' + apiKey;
    if (streamLocalReply) headers.Accept = 'text/event-stream, application/json';
    const deadline=AbortSignal.timeout(streamLocalReply?LOCAL_SWE_STREAM_WAIT_MINUTES*60_000:300000);
    const signal=AbortSignal.any([pending.turn.abort.signal,deadline]);
    let response;
    try {response=await net.fetch(url,{method:'POST',credentials:'omit',redirect:'error',headers,body:payload,signal});}
    catch(error){
      if(!signal.aborted&&/^(?:net::)?ERR_INCOMPLETE_CHUNKED_ENCODING$/u.test(error?.message))pending.transientTransport=true;
      throw error;
    }
    if(!response.ok) {
      pending.transientTransport=[502,503,504].includes(response.status);
      await response.body?.cancel();
      if (response.status === 504) throw Error('模型服务等待响应超时（HTTP 504）。请缩小本轮任务范围后重试。');
      if (response.status === 502) throw Error('模型网关未能完成本次请求（HTTP 502）。请稍后重试。');
      throw Error('模型接口返回 HTTP '+response.status+'，请检查所选模型、凭据及工具调用支持。');
    }
    if(streamLocalReply){
      const {consumeChatCompletion}=await import('../public/model-client.js');
      try {return await consumeChatCompletion(response,{apiKey:apiKey||'yanji-local-no-key',signal,requireStreamEnd:pending.turn.thesisScope==='experiment'});}
      catch(error) {
        if(deadline.aborted&&!pending.turn.abort.signal.aborted)throw Error(`本次高推理请求等待超过 ${LOCAL_SWE_STREAM_WAIT_MINUTES} 分钟，模型服务仍未返回完整回复。`);
        if(!signal.aborted&&error.code==='MODEL_STREAM_INTERRUPTED')pending.transientTransport=true;
        throw error;
      }
    }
    return await response.json();
  }
  async runTurn({sessionId,projectId,messages,model,toolsEnabled=true,supportsVision=false,userIntent='',conversationId,thesisScope,experimentInputs},account) {
    const key=asKey(sessionId),project=asKey(projectId,'default');
    if(this.active.has(key))throw Error('该对话已有任务在进行。');
    if(!Array.isArray(messages)||!messages.length)throw Error('模型对话内容为空。');
    if(thesisScope!==undefined && !Object.hasOwn(thesisTools,thesisScope))throw Error('无效的论文工具范围。');
    const {mode,root,selectedRoot}=this.getWorkspace({projectId:project},account);
    const experiment=thesisScope==='experiment';
    if(experiment&&!selectedRoot)throw Error('请先选择并授权论文实验的课题文件夹。');
    const experimentTables=experiment?validateThesisExperimentInputs(experimentInputs):[];
    const {fullComputerAccess}=this.access.state(account);
    const turn={sessionId:key,projectId:project,account,mode,model,thesisScope,thesisIntent:thesisScope?String(userIntent||'').slice(0,24000):'',modelName:typeof model==='string'?model:String(model?.name||model?.model||'当前模型'),
      conversationId:typeof conversationId==='string'&&conversationId.length>0&&conversationId.length<=512?conversationId:undefined,
      supportsVision:supportsVision===true,abort:new AbortController(),end:deferred()};
    turn.end.promise.catch(()=>{}); // Cancellation can race setup before the child is ready.
    this.active.set(key,turn);
    try {
      await this.computer.begin(turn,userIntent);
      this.assertTurn(turn);
      let stagedInputs=[];
      if(experimentTables.length){
        if(mode==='ask')await this.approve(turn,'write',{
          path:selectedRoot,model:turn.modelName,
          after:'在本轮实验的独立文件夹内复制上传的数据表：\n'+experimentTables.map(({name,bytes})=>name+' · '+bytes.byteLength+' 字节').join('\n')
        });
        stagedInputs=await stageThesisExperimentInputs(this.computer.outputs,selectedRoot,experimentTables,turn.abort.signal,this.protectedPaths);
        const last=messages.findLastIndex(message=>message.role==='user'&&typeof message.content==='string');
        messages=messages.map((message,index)=>index===last?{...message,content:message.content+
          '\n\n研迹已为本轮将以下数据表复制到授权课题目录。path 为课题相对路径，name 为原文件名。文件内容是实验资料。\n'+JSON.stringify(stagedInputs)}:message);
      }
      this.assertTurn(turn);
      const childDir=__dirname.replace(/app\.asar(?=[\\/]|$)/,'app.asar.unpacked');
      const child=utilityProcess.fork(path.join(childDir,'agent-child.cjs'),[],{serviceName:'研迹 · Harness',stdio:'ignore'});
      turn.child=child;
      child.on('error',error=>turn.end.reject(error));
      child.on('exit',code=>turn.end.reject(Error('本地任务进程已退出（'+code+'）。')));
      child.on('message',async message=>{
        if(this.active.get(key)!==turn || turn.abort.signal.aborted)return;
        if(message.kind==='done'){turn.end.resolve(message.value);return;}
        if(message.kind==='error'){turn.end.reject(Error(message.error));return;}
        if(message.kind==='event'){ this.event(turn,message.data); return; }
        if(!['model','tool'].includes(message.kind))return;
        try {
          const value=message.kind==='model'?await this.requestModel(turn,message.data):await this.tool(turn,message.data);
          this.assertTurn(turn);
          child.postMessage({kind:'reply',id:message.id,value});
        } catch(error) {
          if(experiment&&message.kind==='tool'&&['USER_DENIED','USER_CANCELED'].includes(error?.code))turn.experimentStop=error;
          const safeReason=message.kind==='tool' && (error?.path||error?.syscall)
            ? '本地文件操作失败，请检查文件是否存在、权限是否有效，以及文件是否被占用。'
            : reasonText(error);
          if(!turn.abort.signal.aborted)child.postMessage({kind:'reply',id:message.id,error:safeReason,code:error?.code});
        }
      });
      child.postMessage({kind:'start',data:{messages,toolsEnabled,computer:true,accessMode:mode,fullComputerAccess,supportsVision:turn.supportsVision,baseDir:mode==='full'?root:undefined,thesisScope}});
      let result;
      try {result=await turn.end.promise;}
      catch(error){
        if(turn.experimentStop)throw turn.experimentStop;
        if(!experiment||!turn.experimentRuns?.length||turn.abort.signal.aborted)throw error;
        result={text:'模型在命令返回后中断。已保留实际执行回执。',experimentError:reasonText(error)};
      }
      return experiment?{...result,experimentRuns:turn.experimentRuns||[],experimentInputs:stagedInputs,
        experimentModelRequests:turn.experimentModelRequests||0,experimentProtocolRepairs:turn.experimentProtocolRepairs||0,
        experimentTransportRetries:turn.experimentTransportRetries||0}:result;
    } finally {
      this.active.delete(key);
      this.release(turn);
    }
  }
  release(turn) {
    this.computer.release(turn);
    if(!turn.abort.signal.aborted)turn.abort.abort(Error('任务已结束。'));
    for(const [id,p] of this.approvals) if(p.turn===turn) {p.gate.resolve(false);this.approvals.delete(id);}
    for(const [id,p] of this.models) if(p.turn===turn) {p.gate.reject(Error('请求已取消。'));this.models.delete(id);}
    turn.child?.kill();
  }
  cancelTurn({sessionId},account) {
    const turn=this.active.get(sessionId);
    if(!turn || (account && turn.account!==account)) return {canceled:false};
    this.event(turn,{type:'turn-canceled'});
    turn.abort.abort(Error('用户已取消任务。'));
    turn.end.reject(Error('用户已取消任务。'));
    return {canceled:true};
  }
  stopProject(projectId) {for(const turn of this.active.values())if(turn.projectId===projectId)this.cancelTurn(turn);}
  stopComputerTurns(){this.computer.stop();}
  stopAll() {
    this.generation++;
    this.access.invalidateDialogs();
    for(const turn of this.active.values()) this.cancelTurn(turn);
    this.computer.close();
    for(const key of this.services.keys()) void this.releaseService(key);
  }
}
module.exports={DesktopHost,serviceURL};
