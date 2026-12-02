import {initTeam, teamRequest, teamState} from './team-client.js';
import {getModels, getModelKey} from './model-store.js';
import {getReadingModel, getReadingModelSelection, readingModelStorageKey} from './knowledge-reading-model.js';
import {createKnowledgeAnalysisService, planDocumentAnalysis} from './knowledge-analysis.js';
import {getDocumentCard} from './knowledge-analysis-store.js';
import {requestChat} from './model-client.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const action = (name,label,id='') => `<button type="button" class="secondary-button" data-action="ka-auto-${name}" data-id="${escape(id)}">${label}</button>`;
const post = (name,body) => teamRequest('/reading-jobs/'+name,{method:'POST',body});
const settingsKey = () => 'yanji-auto-reading-paused:'+teamState.user?.id+':'+teamState.activeTeam?.id;
// Refresh shared document metadata when new completions appear, including
// completions observed from another browser. Retry transient refresh errors.
export function createCompletionStatusSync({refresh,activeTeam,retryMs=5000}) {
  let team='',completed=new Set(),timer,stopped=false;
  function request(id) {
    clearTimeout(timer);
    Promise.resolve().then(()=>refresh(id)).then(()=>{
      if(team===id)clearTimeout(timer);
    }).catch(()=>{
      if(!stopped&&team===id&&activeTeam()===id){clearTimeout(timer);timer=setTimeout(()=>request(id),retryMs);}
    });
  }
  return {
    update(snapshot){
      if(stopped||!snapshot.teamId)return;
      if(team!==snapshot.teamId){clearTimeout(timer);team=snapshot.teamId;completed=new Set();}
      const next=new Set(snapshot.jobs.filter(job=>job.state==='complete').map(job=>job.documentId));
      const added=[...next].some(id=>!completed.has(id));completed=next;
      if(added)request(team);
    },
    stop(){stopped=true;clearTimeout(timer);}
  };
}
function releaseOnExit(teamId,body) {
  if (teamState.activeTeam?.id!==teamId || !teamState.user) return;
  return fetch('/api/teams/'+encodeURIComponent(teamId)+'/reading-jobs/release',{
    method:'POST',credentials:'same-origin',keepalive:true,
    headers:{'Content-Type':'application/json','X-Yanji-User':teamState.user.id},
    body:JSON.stringify(body)
  });
}

export function createAutoReader(overrides={}) {
  const deps = {
    initTeam, model:getReadingModel, models:getModels, selection:getReadingModelSelection, key:getModelKey, post, releaseOnExit,
    list:() => teamRequest('/reading-jobs'),
    errorForDocument:async id => (await getDocumentCard(id))?.error || '',
    analyze:async (job,options) => {
      const service = createKnowledgeAnalysisService({
        // Fence each checkpoint/card mutation independently of model credentials.
        write:(key,record) => teamRequest('/artifacts/'+encodeURIComponent(key),{method:'PUT',body:{...record,readingLease:job.lease}}),
        remove:key => teamRequest('/artifacts/'+encodeURIComponent(key),{method:'DELETE',body:{readingLease:job.lease}}),
        request:async options => {
          // A sleeping tab may wake after the lease has been reassigned.
          await post('renew',{documentId:job.documentId,lease:job.lease});
          if (options.signal.aborted) throw new DOMException('阅读已暂停','AbortError');
          return requestChat(options);
        },
        read:async key => key==='card:'+job.documentId ? getDocumentCard(job.documentId) : teamRequest('/artifacts/'+encodeURIComponent(key))
      });
      // Fast background extraction does not change the user's chat settings.
      return service.analyzeKnowledgeDocument({...options,model:{...options.model,reasoningEffort:'none'},documentId:job.documentId,base:job.base,requireEvidence:true});
    },
    getPaused:() => {try{return localStorage.getItem(settingsKey())==='1';}catch{return false;}},
    setPaused:value => {try{localStorage.setItem(settingsKey(),value?'1':'0');}catch{}},
    ...overrides
  };
  let started=false, suspended=false, busy=false, timer, immediate=false, active=null, jobs=[], progress='', paused=false;
  let waitingModel=false, serviceError=false, blocked=null, cooldown=0, teamId='', callbacks={}, lastView='', credentialsVersion=0;
  const snapshot=() => ({teamId,jobs,progress,activeDocument:active?.job.documentId||'',paused,waitingModel,serviceError,cooldown});
  function notify() {
    const view=JSON.stringify(snapshot());
    if (lastView!==view) { lastView=view; callbacks.onUpdate?.(snapshot()); }
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (started && !suspended) timer=setTimeout(tick,delay);
  }
  function wake() {
    if (!started) return;
    if (busy) immediate=true;
    else schedule(0);
  }
  function syncPause() {
    paused=deps.getPaused();
    if (paused) active?.controller.abort();
    notify(); wake();
  }
  function credentialsChanged() {
    credentialsVersion++;
    blocked=null; cooldown=0; waitingModel=!credentials();
    active?.controller.abort();
    notify(); wake();
  }
  function credentials() {
    const model=deps.model(), apiKey=model && deps.key(model.id);
    if (!apiKey || blocked?.(model,apiKey)) return null;
    return {model,apiKey};
  }
  async function read(job,chosen) {
    const controller=new AbortController(), body={documentId:job.documentId,lease:job.lease};
    active={job,controller}; progress='准备阅读';
    jobs=jobs.map(item=>item.documentId===job.documentId?{...item,state:'reading'}:item);
    notify();
    let renewing=false;
    const renewal=setInterval(async()=>{
      if (renewing || controller.signal.aborted) return;
      renewing=true;
      try { await deps.post('renew',body); } catch { controller.abort(); }
      finally { renewing=false; }
    },25_000);
    try {
      const record=await deps.analyze(job,{...chosen,signal:controller.signal,onProgress:update=>{
        if (!controller.signal.aborted) {progress=update.stage||progress;notify();}
      }});
      if (controller.signal.aborted) throw new DOMException('阅读已暂停','AbortError');
      if (record?.status!=='complete') throw Error('文献卡未完成。');
      await deps.post('finish',{...body,sourceSignature:record.sourceSignature});
      jobs=jobs.map(item=>item.documentId===job.documentId?{...item,state:'complete'}:item);
      Promise.resolve().then(()=>callbacks.onComplete?.(job.documentId)).catch(()=>{});
    } catch (error) {
      let outcome='fail';
      if (controller.signal.aborted || error.name==='AbortError') outcome='release';
      else if (/HTTP (?:401|403|404)\b/.test(error.message)) {
        blocked=(model,key)=>model.id===chosen.model.id && model.baseUrl===chosen.model.baseUrl && model.model===chosen.model.model && key===chosen.apiKey;
        waitingModel=true; outcome='release';
      } else if (/HTTP (?:429|5\d\d)\b|无法连接模型服务|模型回复传输中断|本步总结超过/.test(error.message)) {
        cooldown=Date.now()+60_000; outcome='release';
      }
      // Discard an expired lease without interfering with its successor.
      await deps.post(outcome,cooldown && outcome==='release'?{...body,retryAfterMs:60_000}:body).catch(()=>{});
    } finally {
      clearInterval(renewal); active=null; progress=''; notify();
    }
  }
  async function tick() {
    if (!started || suspended || busy) return;
    busy=true;
    let delay=30_000;
    try {
      const team=await deps.initTeam();
      teamId=team.activeTeam?.id || '';
      if (!teamId || !team.user) {jobs=[];return;}
      paused=deps.getPaused();
      const claimVersion=credentialsVersion, chosen=credentials();
      waitingModel=!chosen;
      if (cooldown && Date.now()>=cooldown) cooldown=0;
      const result=await deps.list();
      jobs=await Promise.all(result.jobs.map(async item=>item.state==='failed'?{...item,error:await deps.errorForDocument(item.documentId).catch(()=> '')}:item)); serviceError=false; notify();
      if (paused || !chosen || jobs.every(item=>item.state==='complete' || item.state==='failed')) delay=120_000;
      if (paused || !chosen || cooldown || !started || suspended) return;
      if (!jobs.some(item=>item.state==='reading' || (item.state==='queued' && item.availableAt<=Date.now()))) return;
      const {job}=await deps.post('claim',{});
      if (job) {
        if (deps.getPaused() || !started || suspended || credentialsVersion!==claimVersion) await deps.post('release',{documentId:job.documentId,lease:job.lease});
        else await read(job,chosen);
        delay=500;
      }
    } catch { serviceError=true; }
    finally {
      busy=false; notify(); schedule(immediate?0:delay); immediate=false;
    }
  }
  function start(options={}) {
    callbacks={...callbacks,...options};
    if (!started) {started=true;wake();}
  }
  function stop() {
    started=false; clearTimeout(timer); active?.controller.abort();
  }
  function pageHidden() {
    suspended=true; clearTimeout(timer);
    if (!active) return;
    const {job,controller}=active;
    controller.abort();
    const body={documentId:job.documentId,lease:job.lease};
    // A crashed/offline tab still relinquishes the lease by expiry.
    Promise.resolve(deps.releaseOnExit(teamId,body)).catch(()=>{});
  }
  function pageShown() {suspended=false;wake();}
  async function handleAction(name,element) {
    if (!name?.startsWith('ka-auto-')) return false;
    if (name==='ka-auto-retry') {
      await deps.post('retry',{documentId:element.dataset.id});
    } else if (name==='ka-auto-pause' || name==='ka-auto-resume') {
      paused=name==='ka-auto-pause'; deps.setPaused(paused);
      if (paused) active?.controller.abort();
    } else return false;
    notify(); wake(); return true;
  }
  function markup(documentId) {
    if (documentId) {
      const job=jobs.find(item=>item.documentId===documentId);
      if (!job) return '';
      const label={reading:'正在阅读',queued:job.attempts?'等待重试':'待阅读',failed:'阅读失败',complete:'已生成文献卡'}[job.state];
      const state=job.state==='queued' && waitingModel?'等待模型配置':label;
      return `<span class="ka-read-status"${job.error?' title="'+escape(job.error)+'"':''}>${escape(state)}</span>${job.state==='failed'?action('retry','重新阅读',job.documentId):''}${job.error?`<span class="ka-read-error">${escape(job.error)}</span>`:''}`;
    }
    if (!teamId) return '';
    const pending=jobs.filter(item=>item.state==='queued'||item.state==='reading');
    const failures=jobs.filter(item=>item.state==='failed');
    const calls=pending.reduce((sum,item)=>sum+planDocumentAnalysis({characters:item.characters}).estimatedCalls,0);
    const message=paused?'此浏览器已暂停阅读':waitingModel?'等待可用的模型配置':cooldown?'模型服务暂不可用，稍后重试':serviceError?'暂时无法读取队列，稍后重试':active?progress:'自动阅读已开启';
    const model=deps.model();
    const selection=deps.selection(), models=deps.models();
    const missing=selection && !models.some(item=>item.id===selection);
    return `<div class="ka-reading-queue"><strong>${escape(message)}</strong>${model?' · '+escape(model.model):''} · ${pending.length} 篇待完成 · ${jobs.filter(j=>j.state==='complete').length} 篇已完成${failures.length?' · '+failures.length+' 篇失败':''}
      <label for="kb-reading-model">阅读模型</label> <select id="kb-reading-model"><option value=""${selection?'':' selected'}>跟随对话模型</option>${missing?`<option value="${escape(selection)}" selected>已删除的模型，请重新选择</option>`:''}${models.map(item=>`<option value="${escape(item.id)}"${selection===item.id?' selected':''}>${escape(item.name)} · ${escape(item.model)}</option>`).join('')}</select>
      ${waitingModel && !paused ? '<button type="button" class="secondary-button" data-action="model-settings">配置模型</button>' : ''}
      ${action(paused?'resume':'pause',paused?'恢复此浏览器阅读':'暂停此浏览器阅读')}
      ${pending.length?`<p>按剩余论文篇幅估计，重新处理约需 ${calls} 次模型请求。成功分段会复用，重试可能增加用量。</p>`:''}
    </div>`;
  }
  return {start,stop,wake,syncPause,credentialsChanged,snapshot,markup,handleAction,pageHidden,pageShown};
}

export const autoReader=createAutoReader();
if (typeof window!=='undefined') {
  window.addEventListener('pagehide',()=>autoReader.pageHidden());
  window.addEventListener('pageshow',()=>autoReader.pageShown());
  window.addEventListener('online',()=>autoReader.wake());
  window.addEventListener('storage',event=>{if(event.key===settingsKey()) autoReader.syncPause();if(event.key===readingModelStorageKey())autoReader.credentialsChanged();});
}
