import {desktopToolLabels as labels,privateTarget,visibleOperatorText} from './desktop-operator.js';
const stateLabels = {running:'进行中',waiting:'等待确认',complete:'已完成',error:'失败',stopped:'已停止'};
const fileActions = new Set(['propose_write','propose_replace','propose_copy','propose_move','browser_download','command_run','desktop_click','desktop_type','desktop_key','desktop_word_insert_picture','desktop_word_replace_text','desktop_save']);
const operator = name => /^(command|browser|desktop|computer)_/.test(name);
const liveOutputs=new Map();
function addLogChunk(id,stream,chunk,finish=false){
  // A password assignment or bearer token may be split between IPC chunks.
  // Only complete, redacted lines become visible. The final line flushes on exit.
  const log=liveOutputs.get(id)||{text:'',pending:{stdout:'',stderr:''}};
  const combined=log.pending[stream]+(typeof chunk==='string'?chunk.slice(0,10000):'');
  const lines=combined.split(/\r?\n/);
  log.pending[stream]=finish?'':lines.pop();
  if(log.pending[stream].length>10000)log.pending[stream]='[长输出已截断]';
  const completed=lines.filter(Boolean).map(line=>(stream==='stderr'?'[标准错误] ':'')+visibleOperatorText(line,1000)).join('\n');
  if(completed)log.text=(log.text+completed+'\n').slice(-2400);
  liveOutputs.delete(id);liveOutputs.set(id,log);
  if(liveOutputs.size>32)liveOutputs.delete(liveOutputs.keys().next().value);
}
const active = row => row.status==='running'||row.status==='waiting';
const text = (value,max=1200) => typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max):'';
const html = value => String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nameOf = path => path.replace(/[\\/]+$/,'').split(/[\\/]/).pop()||path;
export const toolLabel = name => labels[name] || '桌面操作';

function safeArtifact(value,projectId){
  if(!value||!['open','reveal'].includes(value.openAction))return null;
  const id=text(value.id,160),scope=text(value.projectId,400),receipt=text(value.receipt,2000),path=text(value.path,2000);
  if(!id||!scope||!receipt||!path||(projectId&&projectId!==scope))return null;
  const sourcePath=text(value.sourcePath,2000);
  return {id,projectId:scope,receipt,path,...(sourcePath&&{sourcePath}),kind:text(value.kind,50),openAction:value.openAction};
}
export function safeDesktopTools(items,{interrupted=false}={}){
  if(!Array.isArray(items))return [];
  return items.slice(-320).flatMap(row=>{
    if(!Object.hasOwn(labels,row?.name)||!Object.hasOwn(stateLabels,row.status))return [];
    const entry={name:row.name,status:interrupted&&active(row)?'stopped':row.status};
    for(const [field,limit] of [['id',420],['path',2000],['to',2000],['query',180]]){
      const val=text(row[field],limit);if(val)entry[field]=val;
    }
    if(row.denied===true&&entry.status==='error')entry.denied=true;
    if(operator(row.name)){
      const target=visibleOperatorText(row.target);
      if(target)entry.target=target;
      if(entry.status==='error'&&row.issue)entry.issue=visibleOperatorText(row.issue,300);
      if(row.name==='command_run'&&Number.isSafeInteger(row.exitCode))entry.exitCode=row.exitCode;
    }
    const artifact=(fileActions.has(row.name)||operator(row.name))&&safeArtifact(row.artifact);
    if(artifact){
      entry.artifact=artifact;
      if(Number.isSafeInteger(row.committedOrder)&&row.committedOrder>0)entry.committedOrder=row.committedOrder;
      if(Array.isArray(row.extraArtifacts)){
        const extra=row.extraArtifacts.slice(0,32).map(item=>safeArtifact(item,artifact.projectId)).filter(Boolean);
        if(extra.length)entry.extraArtifacts=extra;
      }
      if(Array.isArray(row.artifactOrders))entry.artifactOrders=row.artifactOrders.slice(0,33).map(n=>Number.isSafeInteger(n)&&n>0?n:0);
    }
    return [entry];
  });
}
const artifactKey=(artifact,path)=>JSON.stringify([artifact.projectId,artifact.receipt,path.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase()]);
function finalFiles(rows){
  const ordered=rows.flatMap((row,index)=>row.artifact?[row.artifact,...row.extraArtifacts||[]].map((artifact,i)=>({row,artifact,order:row.artifactOrders?.[i]||row.committedOrder||index+1})):[]).sort((a,b)=>a.order-b.order);
  const files=new Map();
  for(const item of ordered){
    const {row,artifact:file}=item,source=file.sourcePath || (row.name==='propose_move'&&row.to?row.path:'');
    if(source&&['move','rename'].includes(file.kind))files.delete(artifactKey(file,source));
    const key=artifactKey(file,file.path);
    files.delete(key);files.set(key,item);
  }
  return [...files.values()];
}
export function recordDesktopTool(owner,entry){
  const items=owner.desktopTools ||= [];
  const index=entry.id?items.findIndex(item=>item.id===entry.id):-1;
  if(entry.artifact){
    const previous=items[index];
    const previousFiles=previous?.artifact?[previous.artifact,...previous.extraArtifacts||[]]:[];
    let maxOrder=items.reduce((max,row,i)=>Math.max(max,row.committedOrder||(row.artifact?i+1:0),...(row.artifactOrders||[])),0);
    const orders=[entry.artifact,...entry.extraArtifacts||[]].map(file=>{
      const pos=previousFiles.findIndex(old=>old.id===file.id&&old.receipt===file.receipt);
      return pos<0?++maxOrder:previous.artifactOrders?.[pos]||previous.committedOrder||++maxOrder;
    });
    entry={...entry,committedOrder:orders[0],...(orders.length>1&&{artifactOrders:orders})};
  }
  if(index<0)items.push(entry);else items[index]=entry;
  if(items.length>64){
    const keep=new Set([...items.slice(-64),...finalFiles(items).slice(-256).map(item=>item.row)]);
    for(let i=items.length-1;i>=0;i--)if(!keep.has(items[i]))items.splice(i,1);
  }
}
export function desktopActivityTracker(sessionId,projectId,onTool){
  const rows=new Map();
  function publish(id,row){rows.set(id,row);onTool?.({...row});}
  return {
    accept(event){
      if(event.projectId&&event.projectId!==projectId||event.sessionId&&event.sessionId!==sessionId)return;
      const call=text(event.callId,280);
      if(!call)return;
      const prev=rows.get(call),name=prev?.name||event.name;
      if(!Object.hasOwn(labels,name))return;
      const row={...prev,id:sessionId+':'+call,name,status:prev?.status||'running'};
      if(event.type==='tool-start'){
        if(prev&&!active(row))return;
        if(operator(name)){
          const details=event.details;
          const target=['desktop_type','browser_fill'].includes(name)?event.windowId||event.appId||event.elementId||event.id:
            typeof details==='string'?details:details?.target||details?.url||details?.app||details?.command||details?.description||event.command||event.url||event.path||event.documentPath||event.appId||event.windowId||event.tabId;
          row.target=event.sensitive||details?.sensitive||privateTarget(target)?'敏感输入已交由用户':visibleOperatorText(target);
        }else{row.path=text(event.path,2000)||prev?.path||'';row.to=text(event.to,2000)||prev?.to||'';}
        if(name==='search_files')row.query=text(event.query,180);
      }else if(event.type==='tool-output'){
        if(name!=='command_run'||!prev||!active(row))return;
        if(event.sensitive||!['stdout','stderr'].includes(event.stream))return;
        addLogChunk(row.id,event.stream,event.text);
      }else if(event.type==='approval'){
        if(!active(row))return;
        row.status='waiting';
      }else if(event.type==='tool-result'||event.type==='tool-error'){
        if(name==='command_run'&&liveOutputs.has(row.id))for(const stream of ['stdout','stderr'])addLogChunk(row.id,stream,'',true);
        if(name==='command_run'&&Number.isSafeInteger(event.exitCode))row.exitCode=event.exitCode;
        const failed=event.type==='tool-error'||event.ok===false||(row.exitCode!=null&&row.exitCode!==0);
        // A committed receipt is authoritative even if a later model step or undo fails.
        row.status=row.artifact&&!operator(name)?'complete':failed?(event.outcome==='canceled'||/已停止|已取消|aborted|cancelled|canceled/i.test(event.error||'')?'stopped':'error'):'complete';
        row.denied=failed&&(event.outcome==='denied'||/拒绝|denied|declined/i.test(event.error||''));
        if(failed&&operator(name)&&typeof event.error==='string')row.issue=event.sensitive||privateTarget(event.error)?'操作涉及敏感字段，请手动处理。':visibleOperatorText(event.error,300);
        if(!operator(name)){row.path ||= text(event.path,2000);row.to ||= text(event.to,2000);}
        if(name==='search_files')row.query ||= text(event.query,180);
      }else if(event.type==='file-applied'){
        const artifact=(fileActions.has(name)||operator(name))&&safeArtifact(event.artifact,projectId);
        if(!artifact)return;
        const all=row.artifact?[row.artifact,...row.extraArtifacts||[]]:[];
        if(!all.some(item=>item.id===artifact.id&&item.receipt===artifact.receipt))all.push(artifact);
        row.artifact=all[0];if(all.length>1)row.extraArtifacts=all.slice(1,33);
        if(!operator(name)||!prev){row.status='complete';delete row.denied;}
      }else return;
      publish(call,row);
    },
    finish(stopped){
      for(const [call,row] of rows)if(active(row))publish(call,{...row,status:stopped?'stopped':'error'});
    }
  };
}
const fileIcon='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h4M9 12h6m-6 4h6"/></svg>';
const activityIcons={
  command:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  browser:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z"/>',
  desktop:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>'
};
function activityIcon(name){
  const icon=activityIcons[name.startsWith('computer_')?'desktop':name.split('_')[0]];
  return icon?'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+icon+'</svg>':fileIcon;
}

function rowMarkup(row){
  const status=row.denied?'已拒绝':stateLabels[row.status],from=row.path||'',to=row.to||'';
  const detail=[from&&nameOf(from),to&&'→ '+nameOf(to),row.query&&'“'+row.query+'”',row.target].filter(Boolean).join(' ');
  const title=[from,to,row.query,row.target].filter(Boolean).join(' → ');
  const output=row.name==='command_run'&&liveOutputs.get(row.id)?.text;
  const label=toolLabel(row.name);
  return `<li data-tool-activity data-tool="${row.name}" data-status="${row.status}">
    <span class="desktop-activity-icon" aria-hidden="true">${activityIcon(row.name)}</span>
    <div class="desktop-activity-copy">
      <div class="desktop-activity-line">
        <span class="desktop-activity-title"${title?' title="'+html(label+' · '+title)+'"':''}>${html(label)}${detail?' <span>'+html(detail)+'</span>':''}</span>
        <small>${status}${row.exitCode!=null?' · 退出码 '+row.exitCode:''}</small>
      </div>
      ${row.issue?'<span class="desktop-activity-issue">'+html(row.issue)+'</span>':''}
      ${output?'<details class="desktop-tool-output"'+(active(row)?' open':'')+'><summary>查看本次输出</summary><pre>'+html(output)+'</pre></details>':''}
    </div>
  </li>`;
}
const activityIds=new WeakMap();
let activitySequence=0;
function timelineMarkup(items,rows){
  let id=activityIds.get(items);
  if(!id){id='desktop-activity-'+ ++activitySequence;activityIds.set(items,id);}
  // A reply keeps the same operation array throughout a turn. Restore the live disclosure on redraw.
  const expanded=globalThis.document?.getElementById(id)?.open;
  const current=rows.findLast(row=>row.status==='waiting')||rows.findLast(active);
  const states=new Map();
  for(const row of rows){
    const label=row.denied?'已拒绝':stateLabels[row.status];
    states.set(label,(states.get(label)||0)+1);
  }
  const status=current?stateLabels[current.status]+' · '+toolLabel(current.name):states.size===1?states.keys().next().value:
    [...states].map(([label,count])=>label+' '+count).join(' · ');
  return `<details id="${id}" class="desktop-activity"${expanded?' open':''}>
    <summary data-status="${current?.status||''}">
      <span class="desktop-activity-icon" aria-hidden="true">${activityIcon((current||rows.at(-1)).name)}</span>
      <span>电脑操作 · ${rows.length} 项</span>
      <span class="desktop-activity-status" aria-live="polite">${html(status)}</span>
      <span class="desktop-activity-chevron" aria-hidden="true"></span>
    </summary>
    <ul>${rows.map(rowMarkup).join('')}</ul>
  </details>`;
}
const artifactVerbs = {create:'已创建',write:'已修改',replace:'已修改',copy:'已复制',move:'已移动',rename:'已重命名',export:'已导出',download:'已下载',log:'已保存日志',command_log:'已保存日志'};
function artifactMarkup(artifact){
  const action=artifact.openAction==='open'?'打开':'打开所在位置';
  const name=nameOf(artifact.path);
  const verb=artifactVerbs[artifact.kind]||'已保存';
  const extension=name.includes('.')?name.split('.').at(-1).toLowerCase():'';
  const formats={md:'Markdown 文档',markdown:'Markdown 文档',docx:'Word 文档',doc:'Word 文档',pdf:'PDF 文档',xlsx:'Excel 表格',xls:'Excel 表格',csv:'CSV 表格',tsv:'TSV 表格',pptx:'PowerPoint 演示文稿',txt:'文本文档',log:'命令日志'};
  const format=formats[extension]||(extension?extension.toUpperCase()+' 文件':'本地文件');
  const folder=artifact.path.replaceAll('\\','/').split('/').filter(Boolean).at(-2);
  const path=folder?format+' · '+folder:format;
  return '<button type="button" class="desktop-artifact" data-open-artifact="'+html(artifact.id)+'" data-project-id="'+html(artifact.projectId)+'" data-receipt="'+html(artifact.receipt)+'" title="'+html(artifact.path)+'" aria-label="'+html(action+' '+name)+'"><span class="desktop-artifact-icon">'+fileIcon+'</span><span class="desktop-artifact-copy"><strong>'+verb+' <span>'+html(name)+'</span></strong><small>'+html(path)+'</small></span><span class="desktop-artifact-open">'+action+' <span aria-hidden="true">↗</span></span></button>';
}
export function desktopToolMarkup(items,part='all'){
  const rows=safeDesktopTools(items);if(!rows.length)return '';
  let timeline='',cards='';
  if(part!=='artifacts')timeline=timelineMarkup(items,rows);
  if(part!=='timeline'){
    const artifacts=finalFiles(rows);
    if(artifacts.length)cards='<div class="desktop-artifacts" aria-label="文件产物">'+artifacts.map(row=>artifactMarkup(row.artifact)).join('')+'</div>';
  }
  return timeline+cards;
}
export function bindDesktopArtifacts(notice){
  document.addEventListener('click',async e=>{
    const button=e.target.closest?.('button[data-open-artifact]');
    if(!button||button.disabled)return;
    const api=window.yanjiDesktop;
    if(!api?.openArtifact){notice?.('请在研迹桌面版打开这个文件。');return;}
    button.disabled=true;
    try{await api.openArtifact({id:button.dataset.openArtifact,projectId:button.dataset.projectId,receipt:button.dataset.receipt});}
    catch(error){notice?.(error.message||'文件无法打开。');}
    finally{button.disabled=false;}
  });
}
const validTask = key => /^(?:quick|idea|(?:section|paragraph):[a-zA-Z0-9_-]{1,100})$/.test(key);
export function safePaperActivities(input){
  const result={};
  if(!input||typeof input!=='object'||Array.isArray(input))return result;
  for(const [key,rows] of Object.entries(input).slice(-60)){
    if(!validTask(key))continue;
    const tools=safeDesktopTools(rows,{interrupted:true});if(tools.length)result[key]=tools;
  }
  return result;
}
export function paperTaskActivity(paper,key,save){
  return tool=>{
    if(!validTask(key))return;
    const tasks=paper.desktopActivities ||= {},owner={desktopTools:tasks[key]||[]};
    recordDesktopTool(owner,tool);tasks[key]=owner.desktopTools;
    save?.();
    for(const node of document.querySelectorAll('[data-paper-activity]')){
      if(node.dataset.paperId===paper.id&&node.dataset.paperActivity===key)node.innerHTML=desktopToolMarkup(owner.desktopTools);
    }
  };
}
export function paperTaskMarkup(paper,key){
  if(!globalThis.window?.yanjiDesktop && !paper?.desktopActivities?.[key]?.length)return '';
  return '<div data-paper-activity="'+html(key)+'" data-paper-id="'+html(paper?.id)+'">'+desktopToolMarkup(paper?.desktopActivities?.[key])+'</div>';
}
