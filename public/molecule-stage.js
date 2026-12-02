import { parseMoleculeSdf } from './molecule-data.js';

// Each dialog owns this iframe. Removing it releases 3Dmol's document-level
// listeners, observers, render loop, and WebGL context together.
const channel = location.hash.slice(1);
const targetOrigin = location.origin;
const canvas = document.getElementById('molecule-canvas');
const errorElement = document.getElementById('molecule-error');
const styles = new Set(['ball-stick', 'spacefill', 'stick']);
let viewer, initialView, hasModel = false, moleculeAtoms = [], selectedIndex = null;
let options = { style: 'ball-stick', hydrogens: true, labels: false, background: 'white', spin: false };

const send = message => parent.postMessage({ channel, ...message }, targetOrigin);
function showError(message) {
  errorElement.textContent = message;
  errorElement.hidden = false;
}
function settings(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('显示选项无效，请重试。');
  const next = { ...options };
  for (const key of ['style', 'hydrogens', 'labels', 'background', 'spin']) {
    if (Object.hasOwn(payload, key)) next[key] = payload[key];
  }
  if (!styles.has(next.style) || !['white', 'dark'].includes(next.background) ||
      ['hydrogens', 'labels', 'spin'].some(key => typeof next[key] !== 'boolean')) {
    throw new Error('显示选项无效，请重新选择模型样式。');
  }
  return next;
}
function setSpin(enabled) {
  viewer.spin(enabled ? 'y' : false, 0.5, true);
}
function appearance(next) {
  const selection = next.hydrogens ? {} : { not: { elem: 'H' } };
  const atomStyle = next.style === 'spacefill' ? { sphere: {} } : next.style === 'stick'
    ? { stick: { radius: 0.2 } }
    : { stick: { radius: 0.14 }, sphere: { scale: 0.28 } };
  // Empty styles hide atoms; selection never deletes hydrogens or changes bonds.
  viewer.setStyle({}, {});
  viewer.setStyle(selection, atomStyle);
  viewer.removeAllLabels();
  viewer.setBackgroundColor(next.background === 'dark' ? '#111827' : '#ffffff', 1);
  if (next.labels) {
    viewer.addPropertyLabels('elem', selection, {
      font: 'sans-serif', fontSize: 15, fontColor: next.background === 'dark' ? '#ffffff' : '#172033',
      showBackground: false, alignment: 'center', inFront: true,
    });
  }
  if (Number.isInteger(selectedIndex) && moleculeAtoms[selectedIndex]) {
    const atom=moleculeAtoms[selectedIndex];
    viewer.addLabel('#'+(selectedIndex+1)+' '+atom.element,{position:{x:atom.x,y:atom.y,z:atom.z},fontSize:15,fontColor:'#ffffff',backgroundColor:'#b45309',backgroundOpacity:0.92,inFront:true,showBackground:true});
  }
  setSpin(next.spin);
  options = next;
}
function requireModel() {
  if (!hasModel) throw new Error('请先载入一个分子模型。');
}
function action(name, payload) {
  if (!viewer) throw new Error('三维画布尚未准备好，请关闭后重试。');
  if (name === 'load') {
    const next = settings(payload);
    const molecule = parseMoleculeSdf(payload.sdf);
    const previousView=hasModel&&payload.preserveView===true?viewer.getView().slice():null;
    const previousInitial=previousView?initialView:undefined;
    try {
      // Validation above is non-destructive. From this point on, any failure
      // invalidates the previous model and must also invalidate the parent's UI.
      hasModel = false;
      initialView = undefined;
      viewer.spin(false);
      viewer.clear();
      moleculeAtoms=[];selectedIndex=null;
      // SDF already supplies coordinates and bonds. Do not use remote download,
      // format conversion, inferred connectivity, or generated conformations here.
      const model = viewer.addModel(molecule.sdf.replace(/^\uFEFF/, ''), 'sdf', { keepH: true });
      if (model.selectedAtoms({}).length !== molecule.atomCount) {
        throw new Error('模型中的原子数量与结构文件不一致，请检查文件。');
      }
      moleculeAtoms=molecule.atoms;
      selectedIndex=Number.isInteger(payload.selectedIndex)&&payload.selectedIndex>=0&&payload.selectedIndex<molecule.atomCount?payload.selectedIndex:null;
      viewer.setClickable({},true,atom=>{
        if(!hasModel||!Number.isInteger(atom.index)||!moleculeAtoms[atom.index])return;
        selectedIndex=atom.index;appearance(options);viewer.render();
        send({type:'atom-selected',index:selectedIndex,element:moleculeAtoms[selectedIndex].element});
      });
      appearance(next);
      if(previousView)viewer.setView(previousView);else viewer.zoomTo();
      viewer.render();
      initialView = previousInitial||viewer.getView().slice();
      hasModel = true;
      errorElement.hidden = true;
      return { atomCount: molecule.atomCount };
    } catch (error) {
      hasModel = false;
      moleculeAtoms=[];selectedIndex=null;
      initialView = undefined;
      // A broken WebGL context can make cleanup throw too. Preserve the original
      // operation error while making both cleanup attempts independently.
      try { viewer.spin(false); } catch { /* The iframe will be destroyed on close. */ }
      try { viewer.clear(); } catch { /* The error overlay covers a failed canvas. */ }
      showError('三维模型未能显示，请重新载入结构，或关闭窗口后重试。');
      throw error;
    }
  }
  requireModel();
  if(name==='select'){
    if(payload?.index===null){selectedIndex=null;appearance(options);viewer.render();return {};}
    if(!Number.isInteger(payload?.index)||payload.index<0||payload.index>=moleculeAtoms.length)throw new Error('原子编号无效。');
    selectedIndex=payload.index;appearance(options);viewer.render();
    return {index:selectedIndex,element:moleculeAtoms[selectedIndex].element};
  }
  if (name === 'style') {
    appearance(settings(payload));
    viewer.render();
    return {};
  }
  if (name === 'reset') {
    viewer.setView(initialView.slice());
    viewer.zoomTo();
    viewer.render();
    return {};
  }
  if (name === 'zoom') {
    if (!payload || ![1.2, 0.83].includes(payload.factor)) throw new Error('缩放选项无效。');
    viewer.zoom(payload.factor);
    viewer.render();
    return {};
  }
  if (name === 'spin') {
    if (!payload || typeof payload.enabled !== 'boolean') throw new Error('旋转选项无效。');
    setSpin(payload.enabled);
    options.spin = payload.enabled;
    viewer.render();
    return {};
  }
  if (name === 'png') {
    viewer.render();
    const dataUrl = viewer.pngURI();
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) throw new Error('图片导出失败，请重试。');
    return { dataUrl };
  }
  throw new Error('暂不支持此模型操作。');
}

window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== targetOrigin) return;
  const request = event.data;
  if (!request || request.channel !== channel ||
      !((typeof request.id === 'string' && request.id.length > 0 && request.id.length <= 128) || Number.isSafeInteger(request.id))) return;
  try {
    send({ id: request.id, result: action(request.action, request.payload) });
  } catch (error) {
    const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
      ? error.message : '三维模型操作失败，请关闭后重试，或检查结构文件。';
    send({ id: request.id, error: message, invalidated: !hasModel });
  }
});

try {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(channel) || parent === window) {
    throw new Error('请从研迹的分子三维模型窗口打开此画布。');
  }
  if (!window.$3Dmol?.createViewer) throw new Error('三维组件未能加载，请关闭后重试。');
  viewer = window.$3Dmol.createViewer(canvas, { backgroundColor: '#ffffff', backgroundAlpha: 1, antialias: true });
  if (!viewer) throw new Error('当前浏览器无法创建三维画布，请启用硬件加速或换用支持 WebGL 的浏览器。');
  viewer.resize();
  viewer.render();
  viewer.getCanvas().addEventListener('webglcontextlost', () => {
    viewer.spin(false);
    hasModel = false;
    const error = '三维画布暂时不可用，请关闭窗口后重新打开。';
    showError(error);
    send({ type: 'error', error });
  });
  send({ type: 'ready' });
} catch (error) {
  const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
    ? error.message : '当前浏览器无法显示三维模型，请启用硬件加速或换用支持 WebGL 的浏览器。';
  showError(message);
  send({ type: 'error', error: message });
}
