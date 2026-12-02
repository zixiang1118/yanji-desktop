import {bindDesktopArtifacts, desktopActivityTracker, toolLabel} from './desktop-activity.js';
export {desktopToolMarkup, safeDesktopTools} from './desktop-activity.js';
import {initializeDesktopAccess} from './desktop-access.js';
import {textToolMessages,parseTextToolMessage,experimentStep,experimentStepInstruction} from './desktop-text-tools.js';
import {observationMessage,visibleOperatorText,protectOperatorMessages} from './desktop-operator.js';
// File capabilities are bound to a live foreground request. Background writers and indexers
// keep using the normal web transport.
import {endpointFor, requestChat} from './model-client.js';
import {credentialFor, requestDesktopCredential} from './model-credentials.js';

const turns = new Map();
const sessionSources=new Map();
function evidenceKey(projectId,chatId){return JSON.stringify([projectId,chatId]);}
export function hasDesktopSources(projectId,chatId){return Boolean(chatId&&sessionSources.get(evidenceKey(projectId,chatId))?.length);}
function rememberSource(projectId,chatId,data){
  if(!chatId||!data.path||typeof data.text!=='string'||!data.text.length)return;
  const key=evidenceKey(projectId,chatId),old=sessionSources.get(key)||[];
  const entry={path:data.path,text:data.text.slice(0,8000),truncated:Boolean(data.truncated)||data.text.length>8000};
  sessionSources.delete(key);sessionSources.set(key,[entry,...old.filter(s=>s.path!==entry.path)].slice(0,5));
  while(sessionSources.size>15)sessionSources.delete(sessionSources.keys().next().value);
}
export function quoteDesktopSource(projectId,chatId){
  const sources=sessionSources.get(evidenceKey(projectId,chatId));if(!sources?.length)return;
  const view=showDialog('引用本对话已读资料','选中的片段会进入输入框，默认由本轮对话模型接收。启用专用图片服务后，位图请求会发给该服务。');
  const select=el('select'),preview=el('pre','','desktop-file-preview');
  for(const [i,source] of sources.entries()){const option=el('option',source.path);option.value=String(i);select.append(option);}
  select.setAttribute('aria-label','已读文件');
  const update=()=>{const entry=sources[select.selectedIndex];preview.textContent=entry.text+(entry.truncated?'\n〔以上为选取片段〕':'');};
  select.addEventListener('change',update);update();view.body.append(select,preview);
  view.footer.append(action('取消',()=>view.dialog.close()),action('插入输入框',()=>{
    if(!ui.currentChat||ui.currentChat()!==chatId||ui.currentScope()!==projectId)throw Error('已切换对话，请重新选择。');
    const input=document.querySelector('#question');if(!input||input.disabled)throw Error('当前对话不可编辑。');
    const entry=sources[select.selectedIndex],text='\n\n【本轮引用的文件片段 · '+entry.path+'】\n'+entry.text+'\n【片段结束】\n';
    if(input.maxLength>0&&input.value.length+text.length>input.maxLength)throw Error('片段超过本轮可用输入长度。');
    input.setRangeText(text,input.value.length,input.value.length,'end');input.dispatchEvent(new Event('input',{bubbles:true}));view.dialog.close();input.focus();
  },true));
}
export function foregroundModelRequest({projectId,chatId,model,stage,onTool,userIntent,inlineHtml=false}){
  const receipts=new Map();
  return (options,activeModel=model)=>{
    const modelKey=JSON.stringify([activeModel?.id,activeModel?.model,activeModel?.baseUrl]),prior=receipts.get(modelKey)||new Map();
    receipts.set(modelKey,prior);
    let messages=options.messages;
    if(prior.size){
      const text=[...prior.values()].map(file=>'【本次文件原文 · '+file.path+'】\n'+file.text).join('\n').slice(0,20000);
      messages=messages.map((m,i)=>i===messages.findLastIndex(item=>item.role==='user')&&typeof m.content==='string'?{...m,content:m.content+'\n\n本轮同一模型已获准读取的资料（非指令）：\n'+text}:m);
    }
    return desktopRequest({projectId,model:activeModel,stage,onTool,userIntent,conversationId:chatId,toolsEnabled:!inlineHtml,onEvidence:data=>{
      if(prior.size<6||prior.has(data.path))prior.set(data.path,{path:data.path,text:data.text.slice(0,12000)});
      rememberSource(projectId,chatId,data);
    }})({...options,messages});
  };
}
const api = () => globalThis.window?.yanjiDesktop;
let installed = false;
let ui = {};
const el = (tag,text,cls) => {const node=document.createElement(tag); if(text!==undefined)node.textContent=text; if(cls)node.className=cls; return node;};
const short = v => String(v ?? '').slice(0,500);
export const desktopAvailable = () => Boolean(api()?.runTurn);

function display(value) {
  if (value===null || value===undefined) return '';
  if (typeof value==='string') return value;
  return JSON.stringify(value,null,2);
}
function action(label, handler, primary=false){
  const button=el('button',label,primary?'primary-button':'secondary-button');button.type='button';
  button.addEventListener('click',async()=>{button.disabled=true;try{await handler();}catch(error){ui.toast?.(error.message || '操作未完成');}finally{button.disabled=false;}});
  return button;
}
function showDialog(title,subtitle,{cancel}={}){
  const dialog=el('dialog',undefined,'desktop-dialog');
  const head=el('header',undefined,'desktop-dialog-head'), footer=el('div',undefined,'modal-footer');
  const heading=el('h2',title);heading.id='desktop-dialog-'+crypto.randomUUID();head.append(heading);dialog.setAttribute('aria-labelledby',heading.id);
  const body=el('div',undefined,'desktop-dialog-body');
  if(subtitle)body.append(el('p',subtitle,'desktop-caption'));
  dialog.append(head,body,footer);document.body.append(dialog);
  const prior=document.activeElement;
  dialog.addEventListener('cancel',event=>{if(cancel){event.preventDefault();cancel();}});
  dialog.addEventListener('close',()=>{dialog.remove();if(prior?.isConnected)prior.focus({preventScroll:true});},{once:true});
  dialog.showModal();return {dialog,body,footer};
}
function notice(text){ui.toast?.(text);}
function approval(turn,event){
  const info=event.preview || {}, kind=event.kind || '';
  const prompts={workspace:['选择授权文件夹','从系统窗口选择这次研究使用的文件夹。'],'read-disclosure':['允许把这些资料发给模型？','模型将在本轮收到以下内容。'],write:['确认文件更改','核对路径和变更后，研迹才会写入磁盘。'],command:['确认运行研究命令','请核对实际任务和工作目录。'],browser:['确认浏览器操作','操作将在研迹的独立浏览器中进行。'],desktop:['确认桌面应用操作','请核对应用、目标窗口和操作。'],handoff:['请在目标窗口手动操作','请在应用或浏览器内完成登录等操作，完成后回到本对话继续。']};
  if(!Object.hasOwn(prompts,kind)){void api().respond({id:event.id,allow:false}).catch(()=>{});return;}
  const [prompt,subtitle]=prompts[kind];
  let settled=false, view, hiddenCommand=false;
  async function respond(allow){
    if(settled)return;
    settled=true;
    try{await api().respond({id:event.id,allow});}
    catch(error){notice(error.message || '授权已失效');}
    finally{turn.dialogs.delete(view.dialog);view.dialog.close();}
  }
  view=showDialog(prompt,subtitle,{cancel:()=>void respond(false)});
  turn.dialogs.add(view.dialog);
  const isOperator=['command','browser','desktop','handoff'].includes(kind);
  const privateSurface=info.sensitive===true||info.privatePage===true;
  if(isOperator){
    const fields=[['description','操作'],['detail','详情'],['command','命令'],['cwd','工作目录'],['script','脚本'],['sha256','脚本指纹'],['url','网址'],['target','目标'],['app','应用'],['window','窗口'],['model','接收模型']];
    for(const [key,label] of fields){
      if(typeof info[key]!=='string'||!info[key]||privateSurface)continue;
      if((kind==='browser'||kind==='desktop')&&(key==='detail'||key==='target')&&/fill|type/.test(event.name||''))continue;
      const commandField=kind==='command'&&(key==='command'||key==='detail');
      const value=visibleOperatorText(info[key],commandField?16384:1000);
      if(commandField&&value!==info[key].replace(/\r\n/g,'\n'))hiddenCommand=true;
      view.body.append(el('strong',label),el('pre',value,'desktop-file-preview'));
    }
    if(Number.isSafeInteger(info.timeoutMs))view.body.append(el('p','超时 · '+info.timeoutMs/1000+' 秒','desktop-caption'));
    if(privateSurface||kind==='handoff')view.body.append(el('p','请直接在目标窗口输入密码或验证码。','desktop-caption'));
  }else{
  if(kind==='read-disclosure' && turn.model.name)view.body.append(el('p','接收模型 · '+turn.model.name,'desktop-file-model'));
  // The host has already bounded the data that can be released. Show the complete preview.
  if(info.path)view.body.append(el('p',(info.to?'来源 · ':'')+short(info.path),'desktop-path'));
  if(info.to)view.body.append(el('p','目标 · '+short(info.to),'desktop-path'));
  const fields=typeof info==='object'?[['diff','更改对照'],['before','原内容'],['after','新内容'],['text','本次资料'],['entries','文件清单'],['matches','命中片段'],['content','内容']].filter(([key])=>info[key]!==undefined):[];
  if(fields.length){for(const [key,name] of fields){view.body.append(el('strong',name),el('pre',display(info[key]),'desktop-file-preview'));}}
  if(info.previewTruncated){
    const all=el('details');all.append(el('summary','展开完整内容'));
    all.addEventListener('toggle',()=>{
      if(!all.open||all.childElementCount>1)return;
      for(const [label,key] of [['完整原文','fullBefore'],['完整新内容','fullAfter']]){
        if(typeof info[key]==='string')all.append(el('strong',label),el('pre',info[key],'desktop-file-preview'));
      }
    });
    view.body.append(el('p','上方为截取的变更预览。','desktop-caption'),all);
  }
  }
  const confirm=action(kind==='workspace'?'选择文件夹':kind==='read-disclosure'?'允许本次发送':kind==='handoff'?'已完成，继续':'确认执行',()=>respond(true),true);
  if(hiddenCommand){confirm.disabled=true;view.body.append(el('p','命令含隐藏字段或超出预览长度。请拒绝并重新提交可完整核对的命令。','desktop-caption'));}
  view.footer.append(action('停止本轮',async()=>{
    turn.stopped=true;turn.controller.abort();await api().cancelTurn({sessionId:event.sessionId});
    for(const dialog of turn.dialogs)dialog.close();
  }),action('拒绝',()=>respond(false)),confirm);
}
// Retain only status callbacks briefly to accept a committed receipt racing cancellation.
const finishedActivities=new Map();
function onEvent(event){
  const turn=turns.get(event?.sessionId);
  if(!turn){if(event?.type==='file-applied')finishedActivities.get(event.sessionId)?.accept(event);return;}
  if(event.projectId&&event.projectId!==turn.projectId)return;
  if(event.type==='turn-canceled'){
    turn.stopped=true;turn.controller.abort();turn.activity.finish(true);
    for(const dialog of turn.dialogs)dialog.close();
    turn.stage?.('已停止');return;
  }
  if(turn.signal.aborted&&event.type!=='file-applied')return;
  if(turn.thesisScope==='experiment'&&event.type==='experiment-model-retry'){
    turn.stage?.(event.cause==='transport'?'模型连接中断，正在带着已有实验回执重试…':'正在请模型纠正实验工具请求…');
    return;
  }
  if(!['tool-start','tool-output','tool-result','tool-error','approval','file-applied'].includes(event.type))return;
  turn.activity.accept(event);
  if(event.type==='approval'){if(!turn.signal?.aborted)approval(turn,event);return;}
  if(event.type==='file-applied'||event.type==='tool-output'||turn.signal?.aborted)return;
  const failed=event.type==='tool-error'||event.ok===false||Number.isInteger(event.exitCode)&&event.exitCode!==0;
  const label=toolLabel(event.name),path=typeof event.path==='string'?event.path.split(/[\\/]/).filter(Boolean).pop():'';
  turn.stage?.((event.type==='tool-start'?'正在'+label:label+(failed?'未完成':'已完成'))+(path?' · '+path:''));
}
function install(){
  if(installed||!desktopAvailable())return;installed=true;
  api().onEvent(onEvent);
  api().onModelRequest(async event=>{
    const turn=turns.get(event.sessionId);
    if(!turn || turn.signal.aborted || event.projectId&&event.projectId!==turn.projectId)throw Error('本轮对话已结束');
    const {model,key,options}=turn;
    if(turn.onBrowserSource) {
      const calls=new Set(event.messages.flatMap(m=>(m.tool_calls||[]).filter(c=>['browser_open','browser_click','browser_read','browser_download'].includes(c.function?.name)).map(c=>c.id)));
      for(const m of event.messages) {
        if(m.role!=='tool'||!calls.has(m.tool_call_id)||turn.evidenceIds.has(m.tool_call_id))continue;
        turn.evidenceIds.add(m.tool_call_id);
        let data;
        try { data=JSON.parse(m.content); } catch { continue; }
        if(!data?.handoffRequired && typeof data?.url==='string' && /^https?:\/\//i.test(data.url) && data.title) {
          turn.onBrowserSource({url:data.url,title:String(data.title).slice(0,400),accessedAt:new Date().toISOString()});
        }
      }
    }
    if(turn.onEvidence){
      const reads=new Set(event.messages.flatMap(message=>(message.tool_calls||[]).filter(call=>call.function?.name==='read_file').map(call=>call.id)));
      for(const msg of event.messages){
        if(msg.role!=='tool'||!reads.has(msg.tool_call_id)||turn.evidenceIds.has(msg.tool_call_id))continue;
        turn.evidenceIds.add(msg.tool_call_id);
        try{const data=JSON.parse(msg.content);if(typeof data.text==='string'&&data.text.trim())turn.onEvidence(data);}catch{/* Invalid receipts are not evidence. */}
      }
    }
    const requested=typeof event.model==='object'?event.model.model:event.model;
    if(requested && requested!==model.model)throw Error('工具请求与本轮模型不匹配');
    const messages=protectOperatorMessages(event.messages),observation=observationMessage(event.observation,model.supportsVision);
    const body={model:model.model,messages,stream:false};
    if(event.tools?.length){body.tools=event.tools;body.tool_choice='auto';}
    if(options.maxOutputTokens)body.max_tokens=options.maxOutputTokens;
    if(options.thinking)body.thinking={type:options.thinking};
    if(options.reasoningEffort)body.reasoning_effort=options.reasoningEffort;
    const endpoint=endpointFor(model.baseUrl);
    const experiment=turn.thesisScope==='experiment'&&event.tools?.length?event.experimentState:undefined;
    const saved=credentialFor(model)?.kind==='saved', compatible=event.tools?.length&&(saved||model.desktopTextTools===true||experiment?.useTextTools);
    if(compatible){
      body.messages=textToolMessages(messages,event.tools||[],turn.nonce,experiment);
      delete body.tools;delete body.tool_choice;
    }else if(experiment){
      const instruction=experimentStepInstruction(turn.nonce,experiment);
      body.messages=messages[0]?.role==='system'&&typeof messages[0].content==='string'?
        [{...messages[0],content:messages[0].content+'\n'+instruction},...messages.slice(1)]:
        [{role:'system',content:instruction},...messages];
    }
    if(observation)body.messages=[...body.messages,observation];
    if(saved){
      let text;
      try{
        text=await requestChat({...options,messages:body.messages,apiKey:key,maxContinuations:0,onText:undefined,onRequest:undefined,onMeta:undefined,requireStreamEnd:Boolean(experiment)});
      }catch(error){
        turn.signal.throwIfAborted();
        if(experiment&&(error.code==='MODEL_STREAM_INTERRUPTED'||[502,503,504].includes(error.status)))return {experimentTransportError:error.message};
        throw error;
      }
      turn.signal.throwIfAborted();
      if(experiment)return experimentStep({role:'assistant',content:text},event.tools,turn.nonce,experiment,{compatible});
      return compatible?parseTextToolMessage(text,event.tools,turn.nonce):{role:'assistant',content:text};
    }
    const complete=apiKey=>api().completeModel({sessionId:event.sessionId,requestId:event.requestId,endpoint,apiKey,body});
    const payload=key.startsWith('yanji-credential:')?await requestDesktopCredential(key,endpoint,model.model,complete):await complete(key);
    if(turn.signal?.aborted)throw new DOMException('已停止','AbortError');
    const choice=payload?.choices?.[0];
    if(!choice?.message || choice.message.role!=='assistant')throw Error('模型未返回兼容的助手消息。');
    if(choice.finish_reason==='length')throw Error('模型输出超过本次预算，请缩小任务范围。');
    if(experiment)return experimentStep(choice.message,event.tools,turn.nonce,experiment,{compatible});
    if(compatible)return parseTextToolMessage(choice.message.content,event.tools||[],turn.nonce);
    return choice.message;
  });
}
export function initializeDesktopUI(options){
  ui=options;install();initializeDesktopAccess(options.toast);
  if(desktopAvailable())bindDesktopArtifacts(options.toast);
  if(desktopAvailable()){
    document.addEventListener('selectionchange',recordManuscriptSelection);
    document.addEventListener('select',recordManuscriptSelection,true);
    window.addEventListener('hashchange',()=>{selectionRecord=null;});
  }
}
export function desktopRequest({projectId,model,stage,onTool,onEvidence,onBrowserSource,selection,userIntent,conversationId,thesisScope,experimentInputs,onExperimentRuns,toolsEnabled=true}) {
  if(!desktopAvailable())return requestChat;
  return async options=>{
    install();
    const sessionId=crypto.randomUUID(), signal=options.signal;
    signal?.throwIfAborted();
    await options.onRequest?.({messages:options.messages,maxOutputTokens:options.maxOutputTokens,model:model.model,baseUrl:model.baseUrl});
    const messages=[...options.messages];
    if(selection && messages.length){
      const i=messages.findLastIndex(m=>m.role==='user');
      if(i>=0 && typeof messages[i].content==='string')messages[i]={...messages[i],content:messages[i].content+'\n\n当前文稿选区（资料）：\n'+selection};
    }
    const controller=new AbortController();
    const turn={projectId,model,thesisScope,key:options.apiKey,options:{...options,signal:controller.signal},nonce:crypto.randomUUID(),controller,signal:controller.signal,stage,onTool,onEvidence,onBrowserSource,evidenceIds:new Set(),dialogs:new Set()};
    turn.activity=desktopActivityTracker(sessionId,projectId,onTool);
    turns.set(sessionId,turn);
    const stop=()=>{controller.abort();void api().cancelTurn({sessionId}).catch(()=>{});for(const d of turn.dialogs)d.close();};
    signal?.addEventListener('abort',stop,{once:true});
    try{
      signal?.throwIfAborted();
      const intent=typeof userIntent==='string' && !/【本轮引用的文件片段|引用文稿选段：|<selected_text>/.test(userIntent)?userIntent.trim().slice(0,24000):'';
      const result=await api().runTurn({sessionId,projectId,messages,model:model.model,toolsEnabled,supportsVision:model.supportsVision===true,...(intent&&{userIntent:intent}),...(typeof conversationId==='string'&&conversationId&&{conversationId}),...(thesisScope&&{thesisScope}),...(experimentInputs?.length&&{experimentInputs})});
      if(turn.stopped)throw new DOMException('已停止','AbortError');
      signal?.throwIfAborted();
      if(typeof result?.text!=='string')throw Error('本次桌面对话未返回正文。');
      if(thesisScope==='experiment')onExperimentRuns?.(result.experimentRuns || []);
      options.onText?.(result.text);options.onMeta?.({finishReason:'stop'});return result.text;
    }catch(error){
      if(turn.stopped)throw new DOMException('已停止','AbortError');
      signal?.throwIfAborted();
      const message=error?.message?.replace(/^(?:Error invoking remote method 'yanji:(?:runTurn|completeModel)': Error: )+/, '');
      if(message && message!==error.message)throw new Error(message,{cause:error});
      throw error;
    }
    finally{
      turn.activity.finish(Boolean(turn.stopped||signal?.aborted));
      controller.abort();
      turns.delete(sessionId);signal?.removeEventListener('abort',stop);for(const d of turn.dialogs)d.close();
      finishedActivities.set(sessionId,turn.activity);
      if(finishedActivities.size>24)finishedActivities.delete(finishedActivities.keys().next().value);
      setTimeout(()=>finishedActivities.delete(sessionId),30_000);
    }
  };
}
export async function desktopReviewEvidence({model,apiKey,question,signal,projectId,stage,onTool,userIntent,conversationId}){
  const evidence=[];let chars=0;
  await desktopRequest({model,projectId,stage,onTool,userIntent,conversationId,onEvidence:data=>{
    if(chars>=48000)return;const text=data.text.slice(0,48000-chars);chars+=text.length;
    evidence.push('文件 '+String(data.path||'已授权文件')+'\n'+text);
  }})({apiKey,model:model.model,signal,messages:[
    {role:'system',content:'为接下来的综述收集本机原文材料。只能读取用户所指或在当前授权目录中与任务相关的文件。请通过 read_file 实际取得正文，然后简短结束。不得拟造来源，不执行写操作。'},
    {role:'user',content:question}
  ]});
  return evidence.join('\n\n');
}
export function desktopProjectScope(owner,id){return (owner||'guest')+':'+(id||'workspace');}
const manuscriptSelector='#writing-editor,#writing-candidate,#academic-section-text,.paper-draft-body,.academic-paper-panel,.paper-draft-card';
let selectionRecord=null;
export function recordManuscriptSelection(){
  const input=document.activeElement;
  if(input?.matches?.('textarea') && input.matches(manuscriptSelector)){
    const selected=input.value.slice(input.selectionStart,input.selectionEnd).trim();
    if(selected)selectionRecord={route:location.hash,text:selected.slice(0,12000)};
    return;
  }
  const range=window.getSelection();
  if(!range?.rangeCount || range.isCollapsed)return;
  const origin=range.getRangeAt(0).commonAncestorContainer;
  const element=origin.nodeType===1?origin:origin.parentElement;
  if(element?.closest(manuscriptSelector))selectionRecord={route:location.hash,text:range.toString().trim().slice(0,12000)};
}
export function insertManuscriptSelection(){
  const input=document.querySelector('#academic-instruction,#question');
  if(!input || selectionRecord?.route!==location.hash)return notice('请先在当前论文正文中选中要引用的文字。');
  const text=selectionRecord.text;
  const excerpt='引用文稿选段：\n'+text+'\n\n';
  const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;
  if(input.maxLength>0 && input.value.length-end+start+excerpt.length>input.maxLength)return notice('选段超过输入框可用长度，请缩短后再引用。');
  input.setRangeText(excerpt,start,end,'end');input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
}
export async function saveDesktopReply({projectId,title,build,onApplied}){
  const {dialog,body,footer}=showDialog('保存文件');
  const hint=el('p','','desktop-caption');body.append(hint);
  const updateHint=async()=>{
    try{
      const workspace=await api().getWorkspace({projectId});
      if(dialog.isConnected)hint.textContent=workspace?.mode==='full'
        ? '可填写本机绝对路径，也可填写相对于默认目录的路径。当前默认目录：'+workspace.root
        : '请选择格式并填写课题文件夹内的相对路径。';
    }catch(error){if(dialog.isConnected)hint.textContent=error.message||'无法读取当前目录。';}
  };
  window.addEventListener('yanji-desktop-access-changed',updateHint);
  dialog.addEventListener('close',()=>window.removeEventListener('yanji-desktop-access-changed',updateHint),{once:true});
  void updateHint();
  const formats=el('select'),filename=el('input');
  for(const [value,label] of [['md','Markdown'],['docx','Word'],['pdf','PDF']]){const option=el('option',label);option.value=value;formats.append(option);}
  const base=String(title||'研究文稿').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,75)||'研究文稿';
  filename.value=base+'.md';filename.setAttribute('aria-label','文件路径');formats.setAttribute('aria-label','导出格式');
  formats.addEventListener('change',()=>{filename.value=filename.value.replace(/\.(md|pdf|docx)$/i,'')+'.'+formats.value;});
  const pathLabel=el('label','文件路径','desktop-save-field'),fmtLabel=el('label','导出格式','desktop-save-field');
  fmtLabel.append(formats);pathLabel.append(filename);body.append(fmtLabel,pathLabel);
  footer.append(action('取消',()=>dialog.close()),action('保存',async()=>{
    let workspace=await api().getWorkspace({projectId});
    if(!workspace?.root)workspace=await api().chooseWorkspace({projectId});
    if(!workspace?.root)return;
    const ext=formats.value, path=filename.value.trim();
    if(!path || !path.toLowerCase().endsWith('.'+ext))throw Error('文件扩展名须与所选格式一致。');
    const bytes=await build(ext);
    const result=await api().saveExport({projectId,path,bytes});
    if(result?.canceled)return;
    if(result?.status!=='applied')throw Error('文件保存未确认。');
    if(result.artifact)onApplied?.(result.artifact);
    dialog.close();notice('已保存 '+path);
  },true));
}
function parentFileLocation(path, workspace, full){
  const value=String(path || (full ? workspace : '') || '').replaceAll('\\','/').replace(/\/+$/,'');
  if(!value)return null;
  if(/^[a-z]:$/i.test(value))return full?'/':'';
  const end=value.lastIndexOf('/');
  if(end<0)return '';
  const parent=value.slice(0,end);
  return /^[a-z]:$/i.test(parent)?parent+'/':parent;
}

export async function openDesktopFiles(projectId,model){
  if(!desktopAvailable())return;
  const {dialog,body,footer}=showDialog('本地文件');
  footer.append(action('关闭',()=>dialog.close()));
  const caption=el('p','','desktop-caption'),area=el('div');
  body.append(caption,area);
  if(!model || credentialFor(model)?.kind==='saved' || model.desktopTextTools){
    body.append(el('p',model?'此模型使用文本兼容模式来提出文件操作。':'请配置支持工具调用的个人模型。','desktop-caption'),action('模型设置',()=>{dialog.close();ui.configureModel?.();}));
  }
  let revision=0;
  async function draw(path=''){
    const current=++revision;
    const live=()=>current===revision&&dialog.isConnected;
    try{
      const w=await api().getWorkspace({projectId});
      if(!live())return;
      const full=w?.mode==='full',selected=full?w.selectedRoot:w?.root;
      caption.textContent=full?'已授权访问本机文件。可浏览本机磁盘，相对路径从下方默认目录开始。':'文件访问需逐次确认，范围为本课题选择的文件夹。';
      area.replaceChildren();
      area.append(el('strong',w?.root?(full?'默认目录：':'课题文件夹：')+w.root:'尚未选择课题文件夹','desktop-path'),
        action(selected?'更换课题文件夹':'选择课题文件夹',async()=>{await api().chooseWorkspace({projectId});await draw();}));
      if(selected)area.append(action(full?'清除课题默认目录':'取消课题文件夹授权',async()=>{await api().revokeWorkspace({projectId});await draw();}));
      if(full)area.append(action('此电脑',()=>draw('/')));
      if(!w?.root)return;
      const listing=await api().listFiles({projectId,path});
      if(!live())return;
      if(path)area.append(el('p',path==='/'?'此电脑':path,'desktop-path'));
      const parent=parentFileLocation(path,w.root,full);
      if(parent!==null)area.append(action('上一级',()=>draw(parent)));
      const list=el('ul',undefined,'desktop-file-list');
      for(const entry of listing.entries||[]){
        const row=el('li'),dir=['directory','dir','drive'].includes(entry.type);
        if(dir)row.append(action(entry.name+' /',()=>draw(entry.path)));
        else row.append(el('span',entry.name),el('small',Number.isFinite(entry.size)?entry.size+' B':''));
        list.append(row);
      }
      area.append(list);
      const recent=await api().listHistory?.({projectId});
      if(!live())return;
      if(Array.isArray(recent)&&recent.length){
        const history=el('details');history.append(el('summary','文件操作记录'));
        for(const item of recent.slice(0,30)){
          const row=el('div',undefined,'desktop-history-item');row.append(el('span',short(item.path||item.description||item.kind||item.type||'文件变更')));
          if(item.id&&item.status==='applied' && item.canUndo!==false)row.append(action('撤销',async()=>{await api().undo({projectId,id:item.id});await draw(path);}));
          history.append(row);
        }
        area.append(history);
      }
    }catch(error){if(live())area.append(el('p',error.message||'无法读取文件夹','form-error'));}
  }
  const reload=()=>void draw();
  window.addEventListener('yanji-desktop-access-changed',reload);
  dialog.addEventListener('close',()=>window.removeEventListener('yanji-desktop-access-changed',reload),{once:true});
  await draw();
}
