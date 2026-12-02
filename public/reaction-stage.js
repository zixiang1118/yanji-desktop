import { reactionFrame, safeReactionLabState } from './reaction-data.js';

const channel = location.hash.slice(1), origin = location.origin;
const canvas = document.getElementById('reaction-canvas'), errorElement = document.getElementById('reaction-error');
const colors = { H: '#e8edf3', C: '#7a8598', N: '#3050f8', O: '#ef4444', Br: '#a62929' };
let viewer, state = safeReactionLabState(), playing = false, frameId = 0, lastTime = 0, lastPaint = 0, initialView, loaded = false, failed = false;
const send = data => parent.postMessage({ channel, ...data }, origin);
function pause() { playing = false; cancelAnimationFrame(frameId); frameId = 0; }
function fatal(message) { pause(); failed = true; errorElement.textContent = message; errorElement.hidden = false; send({ type: 'error', error: message }); }
function cylinder(a, b, color, radius = .11) { viewer.addCylinder({ start: a, end: b, radius, color, fromCap: 1, toCap: 1 }); }
function draw(fit = false) {
  const data = reactionFrame(state.templateId, state.progress);
  try {
  viewer.removeAllModels(); viewer.removeAllShapes(); viewer.removeAllLabels();
  const model = viewer.addModel();
  model.addAtoms(data.atoms.map(atom => ({ elem: atom.element, x: atom.x, y: atom.y, z: atom.z, serial: atom.id + 1, bonds: [], bondOrder: [] })));
  for (const [element, color] of Object.entries(colors)) {
    const radius = state.style === 'spacefill' ? (element === 'H' ? .53 : element === 'Br' ? .92 : .8) : (element === 'H' ? .21 : element === 'Br' ? .43 : .34);
    model.setStyle({ elem: element }, { sphere: { radius, color } });
  }
  for (const bond of data.bonds) {
    const a = data.atoms[bond.from], b = data.atoms[bond.to];
    if (bond.kind === 'forming' || bond.kind === 'breaking') {
      const color = bond.kind === 'forming' ? '#12a57b' : '#e29022';
      const distance = Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z), parts = Math.max(4, Math.ceil(distance / .25));
      const point = t => ({ x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t });
      for (let i=0;i<parts;i+=2) cylinder(point(i/parts),point(Math.min(i+1,parts)/parts),color,.075);
    } else cylinder(a,b,bond.kind==='formed'?'#12a57b':'#9aa7b8');
  }
  for (const atom of data.atoms) {
    if (!state.labels && !atom.chargeLabel) continue;
    const label = state.labels ? `${atom.element}${atom.chargeLabel} · ${atom.id+1}` : atom.element + atom.chargeLabel;
    viewer.addLabel(label,{position:{x:atom.x,y:atom.y+.44,z:atom.z},font:'sans-serif',fontSize:13,fontColor:state.background==='dark'?'#ffffff':'#26354d',backgroundColor:state.background==='dark'?'#111827':'#ffffff',backgroundOpacity:.75,showBackground:true,inFront:true},undefined,true);
  }
  viewer.setBackgroundColor(state.background==='dark'?'#111827':'#ffffff',1);
  if (fit) {
    viewer.zoomTo(); viewer.zoom(canvas.clientWidth < 600 ? 1.2 : 1.6); viewer.rotate(12,'y'); viewer.rotate(8,'x');
    initialView=viewer.getView().slice();
  }
  viewer.render(); errorElement.hidden=true;
  return data;
  } catch(error) { fatal('三维反应画布未能渲染，请关闭后重新打开。'); throw error; }
}
function tick(now) {
  if(!playing||failed)return;
  const elapsed=Math.min(.25,Math.max(0,(now-lastTime)/1000));lastTime=now;
  state.progress=Math.min(1,state.progress+elapsed*state.speed/12);
  if(now-lastPaint>=65||state.progress===1){
    try{draw();}catch{fatal('三维反应画布暂时不可用，请关闭后重新打开。');return;}
    lastPaint=now;send({type:'progress',progress:state.progress,playing:state.progress<1});
  }
  if(state.progress>=1){playing=false;frameId=0;return;}
  frameId=requestAnimationFrame(tick);
}
function action(name,payload={}){
  if(!viewer||failed)throw Error('三维反应画布不可用，请关闭后重试。');
  if(name==='load'){
    const next=safeReactionLabState(payload.state);pause();state=next;draw(true);loaded=true;return {...state,playing:false};
  }
  if(!loaded)throw Error('请先选择反应模板。');
  if(name==='play'){
    if(typeof payload.playing!=='boolean')throw Error('播放选项无效。');
    pause();
    if(payload.playing){if(state.progress>=1)state.progress=0;playing=true;lastTime=performance.now();lastPaint=0;frameId=requestAnimationFrame(tick);}
    return {progress:state.progress,playing};
  }
  if(name==='seek'){
    const next=safeReactionLabState({...state,progress:payload.progress});pause();state=next;draw();return {progress:state.progress,playing:false};
  }
  if(name==='options'){
    const next={...state};for(const key of ['style','labels','background','speed'])if(Object.hasOwn(payload,key))next[key]=payload[key];state=safeReactionLabState(next);draw();return {...state,playing};
  }
  if(name==='reset-view'){viewer.setView(initialView.slice());viewer.render();return {};}
  if(name==='zoom'){if(![1.2,.83].includes(payload.factor))throw Error('缩放选项无效。');viewer.zoom(payload.factor);viewer.render();return {};}
  if(name==='png'){viewer.render();return {dataUrl:viewer.pngURI()};}
  throw Error('暂不支持这个实验平台操作。');
}
window.addEventListener('message',event=>{
  if(event.origin!==origin||event.source!==parent||event.data?.channel!==channel||!Number.isSafeInteger(event.data?.id))return;
  const request=event.data;
  try{send({id:request.id,result:action(request.action,request.payload)});}
  catch(error){pause();send({id:request.id,error:error instanceof Error&&/[\u3400-\u9fff]/.test(error.message)?error.message:'反应演示未能完成，请关闭窗口后重试。'});}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&playing){pause();send({type:'progress',progress:state.progress,playing:false});}});
try{
  if(!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(channel)||parent===window)throw Error('请从课题的实验平台打开反应画布。');
  if(!window.$3Dmol?.createViewer)throw Error('三维组件未能加载，请关闭后重试。');
  viewer=window.$3Dmol.createViewer(canvas,{backgroundColor:'#ffffff',backgroundAlpha:1,antialias:true});
  if(!viewer)throw Error('浏览器无法建立三维画布，请启用硬件加速或更换浏览器。');
  viewer.resize();viewer.render();viewer.getCanvas().addEventListener('webglcontextlost',()=>fatal('三维画布连接已中断，请关闭后重新打开。'));
  send({type:'ready'});
}catch(error){fatal(error instanceof Error&&/[\u3400-\u9fff]/.test(error.message)?error.message:'当前浏览器无法显示三维反应演示。');}
