import { REACTION_TEMPLATES, reactionTemplate, reactionFrame, safeReactionLabState } from './reaction-data.js';
export { safeReactionLabState } from './reaction-data.js';
let active=null;
const esc=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function markup(projectName){return `<dialog class="rl-dialog" aria-labelledby="rl-title"><header class="rl-header"><div><p class="rl-kicker">${esc(projectName||'当前课题')}</p><h2 id="rl-title">实验平台 <span>反应机理演示</span></h2></div><div class="rl-header-actions"><button type="button" data-rl="save" class="rl-primary" disabled>保存到课题</button><button type="button" data-rl="close" aria-label="关闭实验平台">关闭</button></div></header>
  <div class="rl-body"><aside class="rl-sidebar"><section><h3>选择反应</h3><div class="rl-templates">${REACTION_TEMPLATES.map(item=>`<button type="button" data-rl-template="${item.id}" aria-pressed="false"><strong>${esc(item.title)}</strong><span>${esc(item.subtitle)}</span><small>${esc(item.equation)}</small></button>`).join('')}</div></section>
  <section><h3>这个反应怎么发生</h3><p class="rl-hint" data-rl="mechanism"></p><p class="rl-hint rl-mechanism-note" data-rl="limit"></p></section><section><h3>显示方式</h3><div class="rl-options"><label>模型样式<select data-rl="style"><option value="ball-stick">球棍</option><option value="spacefill">球体</option></select></label><label>画布背景<select data-rl="background"><option value="white">白底</option><option value="dark">深色</option></select></label><label class="rl-check"><input type="checkbox" data-rl="labels">原子标签与编号</label></div></section>
  <section class="rl-legend"><h3>怎样读这张图</h3><p><i class="rl-line stable"></i>灰色：已有化学键</p><p><i class="rl-line forming"></i>绿色：形成中的键</p><p><i class="rl-line breaking"></i>橙色：断开中的键</p><p class="rl-hint">虚线是部分成键示意；编号在全过程保持一致。δ 符号不表示计算得到的部分电荷。</p></section>
  <section class="rl-source"><h3>机理依据</h3><a data-rl="source" target="_blank" rel="noopener noreferrer"></a><p class="rl-hint">依据教材机理制作的原创三维示意。</p></section></aside>
  <main class="rl-main"><div class="rl-model-info"><div><h3 data-rl="reaction-title"></h3><p data-rl="equation"></p></div><span class="rl-badge" data-rl="charge"></span></div><div class="rl-stage" data-rl="stage"><div class="rl-stage-controls"><button type="button" data-rl="reset" disabled>复位视角</button><button type="button" data-rl="zoom-in" aria-label="放大反应模型" disabled>＋</button><button type="button" data-rl="zoom-out" aria-label="缩小反应模型" disabled>−</button></div><span class="rl-canvas-hint">拖动旋转 · 滚轮缩放</span></div>
  <div class="rl-timeline"><div class="rl-playback"><button type="button" data-rl="play" class="rl-primary" disabled>播放演示</button><button type="button" data-rl="restart" disabled>回到起点</button><label>播放速度<select data-rl="speed"><option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option></select></label><output data-rl="percent">0%</output></div><label class="rl-range-label" for="rl-progress">演示进度（非真实反应时间）</label><input id="rl-progress" data-rl="progress" type="range" min="0" max="1000" step="1" value="0" disabled><div class="rl-step-list" data-rl="steps"></div><div class="rl-step-detail"><strong data-rl="step-title"></strong><p data-rl="step-detail"></p></div></div></main></div>
  <footer class="rl-footer"><p class="rl-hint">这是已知机理的三维示意，不计算反应路径、能量、速率或产率。坐标和播放时长仅用于演示。</p><p class="rl-status" data-rl="status" role="status" aria-live="polite">正在打开三维画布…</p></footer></dialog>`;}

/** One isolated WebGL frame per open project lab. No model key or upload needed. */
export function openReactionLab({projectId,projectName,saved,onSave,models}={}){
  active?.close();
  let state=safeReactionLabState(saved||{}),closed=false,failed=false,busy=true,playing=false,readyResolved=false,requestId=0,scrubbing=false,pendingSeek=null,seekTask=null;
  const root=document.createElement('div');root.id='reaction-lab-root';root.innerHTML=markup(projectName);document.body.append(root);
  const dialog=root.querySelector('dialog'),get=name=>root.querySelector(`[data-rl="${name}"]`),previousFocus=document.activeElement;
  const events=new AbortController(),channel=crypto.randomUUID(),pending=new Map();
  const listen=(target,type,callback)=>target.addEventListener(type,callback,{signal:events.signal});
  const frame=document.createElement('iframe');frame.className='rl-frame';frame.title='可交互的三维反应机理演示';frame.src=new URL('./reaction-stage.html#'+channel,import.meta.url).href;
  let resolveReady,rejectReady;
  const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});ready.catch(()=>{});
  const status=(message,error=false)=>{get('status').textContent=message;get('status').classList.toggle('rl-error',error);};
  const readyTimer=setTimeout(()=>fatal('三维画布未能启动，请关闭后重试。'),15000);
  function controls(){
    const unavailable=busy||failed||!readyResolved,disabled=unavailable||scrubbing;
    for(const name of ['play','restart','style','background','labels','speed','reset','zoom-in','zoom-out'])get(name).disabled=disabled;
    get('progress').disabled=unavailable;
    get('save').disabled=disabled||!onSave;
    for(const button of root.querySelectorAll('[data-rl-template]'))button.disabled=disabled;
    for(const button of get('steps').querySelectorAll('button'))button.disabled=disabled;
    get('play').textContent=playing?'暂停演示':state.progress>=1?'再播放一次':'播放演示';
  }
  function fatal(message){if(closed)return;failed=true;playing=false;clearTimeout(readyTimer);const error=Error(message);rejectReady(error);for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(error);}pending.clear();controls();status(message,true);}
  function updateProgress(){
    const data=reactionFrame(state.templateId,state.progress);
    get('progress').value=String(Math.round(state.progress*1000));get('percent').textContent=Math.round(state.progress*100)+'%';
    get('step-title').textContent=data.step.title;get('step-detail').textContent=data.step.detail;
    for(const [index,button] of [...get('steps').querySelectorAll('button')].entries())button.setAttribute('aria-current',index===data.stepIndex?'step':'false');
    get('play').textContent=playing?'暂停演示':state.progress>=1?'再播放一次':'播放演示';
  }
  function updateTemplate(){
    const template=reactionTemplate(state.templateId);
    get('reaction-title').textContent=template.title;get('equation').textContent=template.equation;
    get('charge').textContent='总电荷 '+(template.totalCharge===0?'0':'−1')+' · 原子守恒';
    get('source').href=template.sourceUrl;get('source').textContent=template.sourceTitle;
    get('mechanism').textContent=template.description;get('limit').textContent=template.note;
    get('steps').replaceChildren();
    template.steps.forEach((step,index)=>{const button=document.createElement('button');button.type='button';button.dataset.rlStep=String(index);button.textContent=(index+1)+' · '+step.title;get('steps').append(button);});
    for(const button of root.querySelectorAll('[data-rl-template]'))button.setAttribute('aria-pressed',String(button.dataset.rlTemplate===state.templateId));
    get('style').value=state.style;get('background').value=state.background;get('labels').checked=state.labels;get('speed').value=String(state.speed);
    updateProgress();controls();
  }
  listen(window,'message',event=>{
    if(event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.channel!==channel)return;
    const message=event.data;
    if(message.type==='ready'){clearTimeout(readyTimer);readyResolved=true;resolveReady();return;}
    if(message.type==='error'){fatal(String(message.error||'三维画布不可用。'));return;}
    if(message.type==='progress'){
      if(failed||busy||scrubbing||typeof message.progress!=='number'||!Number.isFinite(message.progress)||message.progress<0||message.progress>1||typeof message.playing!=='boolean')return;
      state.progress=message.progress;playing=message.playing;updateProgress();return;
    }
    const entry=pending.get(message.id);if(!entry)return;pending.delete(message.id);clearTimeout(entry.timer);
    message.error?entry.reject(Error(String(message.error))):entry.resolve(message.result);
  });
  get('stage').prepend(frame);
  async function command(action,payload={}){
    await ready;if(closed)throw new DOMException('窗口已关闭','AbortError');if(failed)throw Error('三维画布不可用，请关闭后重试。');
    return new Promise((resolve,reject)=>{const id=++requestId,timer=setTimeout(()=>{pending.delete(id);reject(Error('三维画布响应超时，请关闭后重试。'));},15000);pending.set(id,{resolve,reject,timer});frame.contentWindow.postMessage({channel,id,action,payload},location.origin);});
  }
  async function chooseTemplate(id){if(busy||failed)return;busy=true;playing=false;controls();try{const next=safeReactionLabState({...state,templateId:id,progress:0});await command('load',{state:next});state=next;updateTemplate();status('可以播放、拖动进度，或点击任一步骤。');}finally{busy=false;controls();}}
  function seek(progress){
    if(failed||busy||closed)return Promise.resolve();
    safeReactionLabState({...state,progress});
    // A seek also pauses playback. Keep the slider available while an iframe
    // reply is pending, and coalesce rapid drag/keyboard inputs to the newest one.
    pendingSeek=progress;scrubbing=true;playing=false;state.progress=progress;updateProgress();controls();
    if(seekTask)return seekTask;
    seekTask=(async()=>{
      try{
        while(pendingSeek!==null&&!closed&&!failed){
          const target=pendingSeek;pendingSeek=null;
          const result=await command('seek',{progress:target});
          if(closed||failed)break;
          // An older acknowledgement must not overwrite a newer dragged value.
          if(pendingSeek===null){state.progress=result.progress;updateProgress();}
        }
      }finally{scrubbing=false;pendingSeek=null;seekTask=null;if(!closed)controls();}
    })();
    return seekTask;
  }
  async function changeOptions(){if(failed||busy||scrubbing)return;const next=safeReactionLabState({...state,style:get('style').value,background:get('background').value,labels:get('labels').checked,speed:Number(get('speed').value)});const result=await command('options',next);state=safeReactionLabState(scrubbing?{...result,progress:state.progress}:result);playing=!scrubbing&&result.playing===true;updateProgress();}
  function close(){if(closed)return;closed=true;clearTimeout(readyTimer);rejectReady(new DOMException('窗口已关闭','AbortError'));for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(new DOMException('窗口已关闭','AbortError'));}pending.clear();events.abort();dialog.close();frame.remove();root.remove();if(active===controller)active=null;if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});}
  listen(root,'click',async event=>{
    const button=event.target.closest('button');if(!button||button.disabled)return;const action=button.dataset.rl;
    try{
      if(action==='close'){close();return;}
      if(button.dataset.rlTemplate){await chooseTemplate(button.dataset.rlTemplate);return;}
      if(button.dataset.rlStep!==undefined){const step=reactionTemplate(state.templateId).steps[Number(button.dataset.rlStep)];if(step)await seek(step.at);return;}
      if(action==='play'){const result=await command('play',{playing:!playing});playing=result.playing===true;state.progress=result.progress;updateProgress();}
      else if(action==='restart')await seek(0);
      else if(action==='reset')await command('reset-view');
      else if(action==='zoom-in'||action==='zoom-out')await command('zoom',{factor:action==='zoom-in'?1.2:.83});
      else if(action==='save'&&onSave){busy=true;controls();try{const result=await command('play',{playing:false});playing=false;state.progress=result.progress;updateProgress();await onSave(safeReactionLabState(state));status('已保存到当前课题，下次打开会恢复在这一进度。');}finally{busy=false;controls();}}
    }catch(error){if(!closed&&error.name!=='AbortError'){playing=false;controls();status(error.message||'操作未完成，请重试。',true);}}
  });
  listen(get('progress'),'input',async()=>{try{await seek(Number(get('progress').value)/1000);}catch(error){if(!closed)status(error.message,true);}});
  for(const name of ['style','background','labels','speed'])listen(get(name),'change',async()=>{try{await changeOptions();}catch(error){if(!closed)status(error.message,true);}});
  listen(dialog,'cancel',event=>{event.preventDefault();close();});
  const controller={close};active=controller;updateTemplate();dialog.showModal();
  void (async()=>{try{await command('load',{state});status(saved?'已恢复课题中的演示，可以继续播放或调整。':'选择一个反应模板，点击播放演示。');}catch(error){if(!closed)status(error.message,true);}finally{if(!closed){busy=false;controls();}}})();
  return controller;
}
