import { parseMoleculeSdf } from './molecule-data.js';

let active=null;
export function disposeInlineMolecule(){active?.close();active=null;}

// Keep one live WebGL context per conversation; older versions remain reopenable.
export function previewInlineMolecule(host,value){
  disposeInlineMolecule();
  const molecule=parseMoleculeSdf(value.sdf,value),channel=crypto.randomUUID();
  const frame=document.createElement('iframe');frame.className='molecule-inline-frame';frame.title=molecule.title+'：拖动旋转、滚轮缩放';
  frame.src=new URL('./molecule-stage.html#'+channel,import.meta.url).href;
  const note=document.createElement('p');note.className='molecule-inline-note';note.setAttribute('role','status');note.textContent='正在加载三维模型…';
  host.replaceChildren(frame,note);
  let closed=false,loaded=false;
  const timer=setTimeout(()=>{if(!closed&&!loaded)note.textContent='三维预览未能加载，可点击下方“打开与编辑”重试。';},15000);
  const receive=event=>{
    if(closed||event.source!==frame.contentWindow||event.origin!==location.origin||event.data?.channel!==channel)return;
    const message=event.data;
    if(message.type==='ready')frame.contentWindow.postMessage({channel,id:1,action:'load',payload:{sdf:molecule.sdf,style:'ball-stick',hydrogens:true,labels:false,background:'white',spin:false}},location.origin);
    else if(message.type==='error'||message.error){clearTimeout(timer);note.textContent=String(message.error||'三维画布不可用，请打开编辑窗口重试。');}
    else if(message.id===1){loaded=true;clearTimeout(timer);note.textContent='拖动旋转 · 滚轮缩放 · 点击“打开与编辑”可替换原子';}
  };
  window.addEventListener('message',receive);
  active={host,close(){if(closed)return;closed=true;clearTimeout(timer);window.removeEventListener('message',receive);frame.remove();if(host.isConnected){note.textContent='此版本预览已暂停，点击“查看这个版本”可重新打开。';}}};
  return active;
}

export function hydrateInlineMolecules(root,messages){
  if(active&&!active.host.isConnected)disposeInlineMolecule();
  const hosts=[...root.querySelectorAll('[data-molecule-preview]')];
  if(!hosts.length){disposeInlineMolecule();return;}
  const host=hosts.at(-1);if(active?.host===host)return;
  const model=messages[Number(host.dataset.moleculePreview)]?.moleculeModel;
  if(model)try{previewInlineMolecule(host,model);}catch{host.textContent='分子结构无法预览，请重新导入。';}
}
