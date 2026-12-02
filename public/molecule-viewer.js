import { parseMoleculeSdf, fetchPubChem3D, MAX_SDF_BYTES, MOLECULE_ELEMENTS } from './molecule-data.js';
import { replaceMoleculeAtom, moleculeEditWarnings } from './molecule-edit.js';

let active = null;
const icon = content => `<svg width="30" height="24" viewBox="0 0 30 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${content}</svg>`;
const styles = [
  ['ball-stick', '球棍', '<path d="M8 15 22 8"/><circle cx="7" cy="16" r="4"/><circle cx="23" cy="7" r="4"/>'],
  ['spacefill', '空间填充', '<circle cx="11" cy="14" r="8"/><circle cx="21" cy="9" r="7"/>'],
  ['stick', '棍状', '<path d="m5 17 10-10 10 10" stroke-width="4" stroke-linecap="round"/>'],
];
const commonElements=[['H','氢','#eeeeee'],['C','碳','#909090'],['N','氮','#3050f8'],['O','氧','#ff0d0d'],['F','氟','#90e050'],['P','磷','#ff8000'],['S','硫','#ffff30'],['Cl','氯','#1ff01f'],['Br','溴','#a62929'],['I','碘','#940094']];

export function savedMolecule(value) {
  if (!value || typeof value !== 'object') throw Error('分子结构记录不完整。');
  const model = parseMoleculeSdf(value.sdf, value);
  return { sdf: model.sdf, title: model.title, source: model.source, ...(model.cid ? { cid: model.cid } : {}), ...(model.editLog ? {editLog:model.editLog} : {}) };
}

function download(name, value, type) {
  const blob = value instanceof Blob ? value : new Blob([value], {type});
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadMolecule(value) {
  const model = savedMolecule(value);
  download((model.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '分子') + '.sdf', model.sdf, 'chemical/x-mdl-sdfile');
}

function markup() {
  return `<dialog class="mv-dialog" aria-labelledby="mv-title"><header class="mv-header"><div><h2 id="mv-title">分子 3D</h2><p>拖动旋转，滚轮缩放，查看分子的空间结构</p></div><div class="mv-header-actions"><button type="button" data-mv="save" class="mv-primary" disabled>保存到对话</button><button type="button" data-mv="close" aria-label="关闭三维模型">关闭</button></div></header>
    <div class="mv-body"><aside class="mv-sidebar"><section class="mv-section"><h3>打开分子</h3><form class="mv-search" id="mv-search"><label for="mv-query">中文 / 英文名称或 PubChem 编号</label><input id="mv-query" name="query" maxlength="160" placeholder="例如 阿司匹林、咖啡因或 2244" autocomplete="off"><button type="submit" data-mv="search">生成三维模型</button></form><section class="mv-choices" data-mv="choices" aria-labelledby="mv-choices-title" hidden></section><div class="mv-source-actions"><button type="button" data-mv="demo">试试咖啡因</button><button type="button" data-mv="import">导入结构文件</button><input type="file" data-mv="file" accept=".sdf,.mol" hidden></div><p class="mv-hint">可直接输入中文名。常用别名在本地识别，其他中文名会发送到 Wikidata 查询；三维结构从 PubChem 获取。SDF / MOL 文件仅在本地读取。</p></section>
    <fieldset data-mv="tools" disabled><section class="mv-section"><h3>显示方式</h3><div class="mv-style-grid">${styles.map(([id,label,drawing])=>`<button type="button" data-mv-style="${id}" aria-label="${label}模型" aria-pressed="${id==='ball-stick'}">${icon(drawing)}<span>${label}</span></button>`).join('')}</div></section>
    <section class="mv-section mv-editor"><h3>修改原子</h3><label for="mv-atom">选择要修改的原子</label><select id="mv-atom" data-mv="atom"><option value="">点击模型中的原子，或选择编号</option></select><p class="mv-hint" data-mv="selected">先选择一个原子。</p><label for="mv-element">替换成</label><div class="mv-element-grid">${commonElements.map(([symbol,name,color])=>`<button type="button" data-mv-element="${symbol}" aria-label="选择${name} ${symbol}" aria-pressed="${symbol==='C'}"><i style="background:${color}"></i><b>${symbol}</b><span>${name}</span></button>`).join('')}</div><select id="mv-element" data-mv="element" aria-label="替换元素">${MOLECULE_ELEMENTS.map(symbol=>`<option value="${symbol}"${symbol==='C'?' selected':''}>${symbol}</option>`).join('')}</select><button type="button" data-mv="replace" class="mv-replace" disabled>替换选中原子</button><div class="mv-edit-history"><button type="button" data-mv="undo" disabled>撤销</button><button type="button" data-mv="redo" disabled>重做</button><button type="button" data-mv="restore" disabled>恢复打开时</button></div><p class="mv-hint" data-mv="edit-note">替换只更改元素，保留原坐标与化学键；结果会标记为编辑草稿。</p><p class="mv-hint" data-mv="edit-log" hidden></p></section>
    <section class="mv-section mv-options"><label><input type="checkbox" data-mv="hydrogens" checked>显示氢原子</label><label><input type="checkbox" data-mv="labels">原子标签</label><label><input type="checkbox" data-mv="spin">自动旋转</label></section>
    <section class="mv-section"><h3>背景</h3><div class="mv-background"><button type="button" data-mv-background="white" aria-pressed="true">白底</button><button type="button" data-mv-background="dark" aria-pressed="false">深色</button></div></section></fieldset>
    <section class="mv-section"><h3>按元素配色</h3><div class="mv-legend">${[['C','#909090'],['H','#ffffff'],['N','#3050f8'],['O','#ff0d0d'],['S','#ffff30'],['Cl','#1ff01f']].map(([name,color])=>`<span><i style="background:${color}"></i>${name}</span>`).join('')}</div></section><section class="mv-source" data-mv="source" hidden></section></aside>
    <main class="mv-main"><div class="mv-model-info"><h3 data-mv="name">打开一个分子</h3><span data-mv="counts"></span></div><div class="mv-stage" data-mv="stage"><div class="mv-empty" data-mv="empty">选择示例、查询分子，或导入三维结构文件。</div><div class="mv-stage-controls"><button type="button" data-mv="reset" disabled>复位</button><button type="button" data-mv="zoom-in" aria-label="放大模型" disabled>＋</button><button type="button" data-mv="zoom-out" aria-label="缩小模型" disabled>−</button></div></div><p class="mv-status" data-mv="status" role="status" aria-live="polite">模型使用已有三维坐标；不会把二维结构自动伪装成三维构象。</p></main></div>
    <footer class="mv-footer"><p class="mv-hint" data-mv="footer-note">数据库构象是计算得到的参考结构，不代表唯一构象或实验测定结果。</p><div><button type="button" data-mv="png" disabled>导出当前视角 PNG</button><button type="button" data-mv="sdf" disabled>下载三维结构 SDF</button></div></footer></dialog>`;
}

/** Every viewer lives in its own iframe so closing it releases WebGL and listeners. */
export function openMoleculeViewer({ model: initial, onSave } = {}) {
  active?.close();
  const root = document.createElement('div'); root.id = 'molecule-viewer-root'; root.innerHTML = markup(); document.body.append(root);
  const get = name => root.querySelector(`[data-mv="${name}"]`), dialog = root.querySelector('dialog');
  const previousFocus = document.activeElement, events = new AbortController(), channel = crypto.randomUUID();
  let closed = false, busy = false, failed = false, current = null, sequence = 0, loading = null, requestId = 0;
  let mode = 'ball-stick', background = 'white', candidates = [], selectedAtom = null, replacement='C', history=[], historyIndex=-1;
  const pending = new Map();
  let resolveReady, rejectReady;
  const ready = new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;}); ready.catch(()=>{});
  const readyTimer = setTimeout(()=>rejectReady(Error('三维画布未能启动，请关闭后重试。')),15000);
  const frame = document.createElement('iframe'); frame.title = '可旋转的分子三维模型'; frame.className = 'mv-frame';
  frame.src = new URL('./molecule-stage.html#'+channel,import.meta.url).href;
  const listen = (target,type,fn) => target.addEventListener(type,fn,{signal:events.signal});
  const status = (message,error=false) => {get('status').textContent=message;get('status').classList.toggle('mv-error',error);};
  function clearChoices(){candidates=[];get('choices').replaceChildren();get('choices').hidden=true;}
  function showChoices(items){
    clearChoices();candidates=items.slice(0,6);const section=get('choices');
    const heading=document.createElement('h3');heading.id='mv-choices-title';heading.textContent='请选择具体分子';section.append(heading);
    const hint=document.createElement('p');hint.className='mv-hint';hint.textContent='以下是名称索引中的候选，选择后再获取三维结构。';section.append(hint);
    candidates.forEach((item,index)=>{
      const button=document.createElement('button');button.type='button';button.dataset.mvCandidate=String(index);
      const title=document.createElement('strong');title.textContent=item.title;
      const detail=document.createElement('span');detail.textContent=[item.englishName,item.formula,'CID '+item.cid].filter(Boolean).join(' · ');
      button.append(title,detail);if(item.description){const note=document.createElement('small');note.textContent=item.description;button.append(note);}section.append(button);
    });section.hidden=false;
  }
  function clearModel(){current=null;selectedAtom=null;history=[];historyIndex=-1;get('name').textContent='打开一个分子';get('counts').textContent='';get('source').hidden=true;get('empty').hidden=true;updateEditor();}
  function updateEditor(rebuild=false){
    const select=get('atom');
    if(rebuild||!current){select.replaceChildren();const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='点击模型中的原子，或选择编号';select.append(placeholder);current?.atoms.forEach((atom,index)=>{const option=document.createElement('option');option.value=String(index);option.textContent='#'+(index+1)+' '+atom.element;select.append(option);});}
    select.value=Number.isInteger(selectedAtom)?String(selectedAtom):'';
    const atom=current?.atoms[selectedAtom];get('selected').textContent=atom?`已选 #${selectedAtom+1} ${atom.element}`:'先选择一个原子。';
    get('element').value=replacement;
    for(const button of root.querySelectorAll('[data-mv-element]'))button.setAttribute('aria-pressed',String(button.dataset.mvElement===replacement));
    get('replace').disabled=failed||busy||!atom||atom.element===replacement;
    get('undo').disabled=failed||busy||historyIndex<=0;get('redo').disabled=failed||busy||historyIndex<0||historyIndex>=history.length-1;get('restore').disabled=failed||busy||historyIndex<=0;
    get('edit-note').textContent=current?.source==='edited'?(Number.isInteger(selectedAtom)?moleculeEditWarnings(current,selectedAtom).join(' '):'编辑草稿：保留原坐标与化学键，未补氢、优化几何或验证稳定性。'):'替换只更改元素，保留原坐标与化学键；结果会标记为编辑草稿。';
    const log=current?.editLog||[];get('edit-log').hidden=!log.length;get('edit-log').textContent=log.length?'最近修改：'+log.slice(-3).map(item=>`#${item.atomIndex+1} ${item.from} → ${item.to}`).join('；'):'';
    get('footer-note').textContent=current?.source==='edited'?'当前为编辑草稿；未验证价态、稳定性或优化后的三维构象。':'数据库构象是计算得到的参考结构，不代表唯一构象或实验测定结果。';
  }
  function controls() {
    get('tools').disabled = failed || busy || !current;
    for (const name of ['save','png','sdf','reset','zoom-in','zoom-out']) get(name).disabled = failed || busy || !current || name==='save' && !onSave;
    for (const name of ['search','demo','import']) get(name).disabled = failed || busy;
    for(const button of get('choices').querySelectorAll('button'))button.disabled=failed||busy;
    get('labels').disabled = !current || current.atomCount > 80;
    get('labels').title = current?.atomCount > 80 ? '超过 80 个原子时不显示标签，以免遮挡结构。' : '';
    updateEditor();
  }
  listen(window,'message',event=>{
    if(event.origin!==location.origin||event.source!==frame.contentWindow||event.data?.channel!==channel)return;
    const message=event.data;
    if(message.type==='ready'){clearTimeout(readyTimer);resolveReady();return;}
    if(message.type==='atom-selected'){if(!busy&&!failed&&current&&Number.isInteger(message.index)&&current.atoms[message.index]?.element===message.element){selectedAtom=message.index;updateEditor();}return;}
    if(message.type==='error'){
      clearTimeout(readyTimer);failed=true;const error=Error(String(message.error||'三维画布不可用，请关闭后重试。'));rejectReady(error);
      for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(error);}pending.clear();
      loading?.abort();clearChoices();clearModel();controls();status(error.message,true);return;
    }
    const entry=pending.get(message.id);if(!entry)return;
    pending.delete(message.id);clearTimeout(entry.timer);
    if(message.error){const error=Error(String(message.error));error.invalidated=message.invalidated===true;entry.reject(error);}else entry.resolve(message.result);
  });
  get('stage').prepend(frame);
  async function command(action,payload={}) {
    await ready;
    if(closed)throw new DOMException('窗口已关闭','AbortError');
    if(failed)throw Error('三维画布不可用，请关闭后重试。');
    return new Promise((resolve,reject)=>{
      const id=++requestId,timer=setTimeout(()=>{pending.delete(id);reject(Error('三维画布响应超时，请关闭后重试。'));},15000);
      pending.set(id,{resolve,reject,timer});
      frame.contentWindow.postMessage({channel,id,action,payload},location.origin);
    });
  }
  const display = () => ({style:mode,background,hydrogens:get('hydrogens').checked,labels:get('labels').checked,spin:get('spin').checked});
  function sourceInfo(model) {
    const section=get('source');section.replaceChildren();section.hidden=false;
    const title=document.createElement('strong');title.textContent=model.source==='pubchem'?'PubChem 计算构象':model.source==='edited'?'用户编辑草稿':'本地三维结构文件';section.append(title);
    if(model.sourceUrl){const link=document.createElement('a');link.href=model.sourceUrl;link.target='_blank';link.rel='noopener noreferrer';link.textContent='查看来源 · CID '+model.cid;section.append(link);}
    else {const note=document.createElement('p');note.className='mv-hint';note.textContent=model.source==='edited'?'原始数据库身份已移除。元素已修改，坐标与键仍沿用编辑前结构，需进一步核对。':'按文件提供的坐标与化学键显示，未重新计算或优化构象。';section.append(note);}
  }
  async function loadModel(producer,{edit=false,historyTarget=null}={}) {
    if(busy||failed||closed)return;
    clearChoices();
    loading?.abort();loading=new AbortController();const token=++sequence,signal=loading.signal;
    busy=true;controls();status('正在准备三维结构…');
    try {
      const model=await producer(signal);if(closed||token!==sequence)return;
      await ready;if(closed||token!==sequence)return;
      if(model.atomCount>80)get('labels').checked=false;
      await command('load',{sdf:model.sdf,...display(),preserveView:edit,selectedIndex:edit?selectedAtom:null});if(closed||token!==sequence)return;
      current=model;get('empty').hidden=true;get('name').textContent=model.title;get('counts').textContent=`${model.atomCount} 个原子 · ${model.bondCount} 条键`;
      if(!edit){selectedAtom=null;history=[savedMolecule(model)];historyIndex=0;}
      else if(Number.isInteger(historyTarget))historyIndex=historyTarget;
      else {history=history.slice(0,historyIndex+1);history.push(savedMolecule(model));if(history.length>51)history.splice(1,1);historyIndex=history.length-1;}
      updateEditor(true);
      sourceInfo(model);status('拖动旋转 · 滚轮缩放 · 可导出当前视角');
    } catch(error){if(!closed&&token===sequence&&error.name!=='AbortError'){if(error.invalidated)clearModel();if(error.code==='AMBIGUOUS_NAME'&&Array.isArray(error.candidates)&&error.candidates.length)showChoices(error.candidates);status(error.message||'无法打开这份结构。',!candidates.length);}}
    finally {if(!closed&&token===sequence){busy=false;controls();}}
  }
  async function demo(signal) {
    const response=await fetch(new URL('./molecules/caffeine-2519.sdf',import.meta.url),{signal,credentials:'same-origin'});
    if(!response.ok)throw Error('示例结构未能加载，请稍后重试。');
    return parseMoleculeSdf(await response.text(),{title:'咖啡因',source:'pubchem',cid:2519});
  }
  async function refreshStyle(){if(current&&!busy){await command('style',display());}}
  function close(){
    if(closed)return;closed=true;sequence++;loading?.abort();clearTimeout(readyTimer);rejectReady(new DOMException('窗口已关闭','AbortError'));
    for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(new DOMException('窗口已关闭','AbortError'));}pending.clear();
    events.abort();dialog.close();frame.remove();root.remove();if(active===controller)active=null;
    if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
  }
  listen(root,'click',async event=>{
    const button=event.target.closest('button');if(!button||button.disabled)return;
    const action=button.dataset.mv;
    try {
      if(action==='close'){close();return;}
      if(action==='demo'){void loadModel(demo);return;}
      if(action==='import'){get('file').click();return;}
      if(button.dataset.mvElement){replacement=button.dataset.mvElement;updateEditor();return;}
      if(action==='replace'&&current&&Number.isInteger(selectedAtom)){const updated=replaceMoleculeAtom(current,selectedAtom,replacement);void loadModel(async()=>updated,{edit:true});return;}
      if(['undo','redo','restore'].includes(action)){const index=action==='undo'?historyIndex-1:action==='redo'?historyIndex+1:0;if(index<0||index>=history.length)return;const model=history[index];void loadModel(async()=>parseMoleculeSdf(model.sdf,model),{edit:true,historyTarget:index});return;}
      if(button.dataset.mvCandidate!==undefined){
        const choice=candidates[Number(button.dataset.mvCandidate)];if(!choice||busy||failed)return;
        root.querySelector('#mv-query').value=choice.title;
        void loadModel(async signal=>{const model=await fetchPubChem3D(String(choice.cid),{signal});return {...model,title:choice.title};});return;
      }
      if(button.dataset.mvStyle){mode=button.dataset.mvStyle;for(const control of root.querySelectorAll('[data-mv-style]'))control.setAttribute('aria-pressed',String(control===button));await refreshStyle();}
      else if(button.dataset.mvBackground){background=button.dataset.mvBackground;for(const control of root.querySelectorAll('[data-mv-background]'))control.setAttribute('aria-pressed',String(control===button));await refreshStyle();}
      else if(action==='reset')await command('reset');
      else if(action==='zoom-in'||action==='zoom-out')await command('zoom',{factor:action==='zoom-in'?1.2:0.83});
      else if(action==='sdf')downloadMolecule(current);
      else if(action==='png'){
        const token=sequence,title=current.title,result=await command('png');
        if(closed||token!==sequence)return;
        if(typeof result?.dataUrl!=='string'||!/^data:image\/png;base64,/.test(result.dataUrl)||result.dataUrl.length>16*1024*1024)throw Error('图片导出失败，请重试。');
        const response=await fetch(result.dataUrl);download(title.replace(/[\\/:*?"<>|]/g,'_').slice(0,80)+'.png',await response.blob(),'image/png');status('已导出当前视角的 PNG 图片。');
      } else if(action==='save'&&current&&onSave){busy=true;controls();await onSave(savedMolecule(current));close();}
    }catch(error){if(!closed&&error.name!=='AbortError'){status(error.message||'操作未完成，请重试。',true);if(action==='save'){busy=false;controls();}}}
  });
  listen(root.querySelector('#mv-search'),'submit',event=>{event.preventDefault();const query=root.querySelector('#mv-query').value.trim();if(query)void loadModel(signal=>fetchPubChem3D(query,{signal}));});
  listen(root.querySelector('#mv-query'),'input',clearChoices);
  listen(get('element'),'change',()=>{replacement=get('element').value;updateEditor();});
  listen(get('atom'),'change',async()=>{if(busy||failed||!current)return;const value=get('atom').value;const index=value===''?null:Number(value);if(index!==null&&(!Number.isInteger(index)||!current.atoms[index]))return;selectedAtom=index;updateEditor();try{await command('select',{index});}catch(error){if(!closed)status(error.message,true);}});
  listen(get('file'),'change',()=>{const file=get('file').files?.[0];get('file').value='';if(!file)return;void loadModel(async signal=>{if(file.size>MAX_SDF_BYTES)throw Error('文件过大，请使用 256 KB 以内的分子结构。');const sdf=await file.text();if(signal.aborted)throw new DOMException('已取消','AbortError');return parseMoleculeSdf(sdf,{title:file.name.replace(/\.(sdf|mol)$/i,''),source:'file'});});});
  for(const name of ['hydrogens','labels','spin'])listen(get(name),'change',async()=>{try{await refreshStyle();}catch(error){if(!closed)status(error.message,true);}});
  listen(dialog,'cancel',event=>{event.preventDefault();close();});
  const controller={close};active=controller;dialog.showModal();
  void loadModel(initial?async()=>parseMoleculeSdf(initial.sdf,initial):demo);
  return controller;
}
