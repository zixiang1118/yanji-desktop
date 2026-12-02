import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { reactionFrame, safeReactionLabState } from '../public/reaction-data.js';
const source=(await readFile(new URL('../public/reaction-stage.js',import.meta.url),'utf8')).replace(/^import[^\n]+\n/,'');
const channel='abc12345-1234-1234-1234-123456789abc',origin='https://example.test';
function stage(){
  const sent=[],calls=[],handlers={},documentHandlers={},canvasHandlers={},scheduled=new Map();let nextId=0,now=0,fail=false,view=[0,0,0,0,0,0,0,1];
  const parent={postMessage(message){sent.push(message);}},errorElement={hidden:true,textContent:''};
  const viewer={};
  for(const name of ['removeAllModels','removeAllShapes','removeAllLabels','addCylinder','addLabel','setBackgroundColor','zoomTo','zoom','rotate','resize'])viewer[name]=(...args)=>calls.push([name,...args]);
  Object.assign(viewer,{addModel(){return {addAtoms(atoms){calls.push(['atoms',atoms]);},setStyle(...args){calls.push(['style',...args]);}};},render(){calls.push(['render']);if(fail)throw Error('render failed');},getView(){return view.slice();},setView(next){view=next;calls.push(['setView',next]);},getCanvas(){return {addEventListener(name,fn){canvasHandlers[name]=fn;}};},pngURI(){return 'data:image/png;base64,test';}});
  const window={addEventListener(name,fn){handlers[name]=fn;},$3Dmol:{createViewer(){return viewer;}}};
  const document={hidden:false,getElementById(id){return id==='reaction-error'?errorElement:{};},addEventListener(name,fn){documentHandlers[name]=fn;}};
  vm.runInNewContext(source,{reactionFrame,safeReactionLabState,location:{origin,hash:'#'+channel},window,parent,document,performance:{now:()=>now},requestAnimationFrame:fn=>{const id=++nextId;scheduled.set(id,fn);return id;},cancelAnimationFrame:id=>scheduled.delete(id),Error});
  return {sent,calls,errorElement,canvasHandlers,documentHandlers,document,
    request(action,payload={},override={}){handlers.message({source:parent,origin,data:{channel,id:sent.length+1,action,payload},...override});return sent.at(-1);},
    tick(ms){now+=ms;const callbacks=[...scheduled.values()];scheduled.clear();callbacks.forEach(fn=>fn(now));},
    fail(){fail=true;},scheduled,
  };
}
test('reaction iframe rejects wrong sources and restores saved scenes paused',()=>{
  const h=stage();assert.equal(h.sent[0].type,'ready');
  h.request('load',{state:{}},{origin:'https://bad.invalid'});h.request('load',{state:{}},{source:{}});h.request('load',{state:{}},{data:{channel:'wrong',id:1,action:'load',payload:{state:{}}}});
  assert.equal(h.sent.length,1);
  const result=h.request('load',{state:{templateId:'proton-transfer',progress:.5}}).result;
  assert.equal(result.progress,.5);assert.equal(result.playing,false);assert.equal(h.scheduled.size,0);
  assert.ok(h.calls.some(call=>call[0]==='atoms'&&call[1].length===7));
});
test('play/pause/seek are deterministic and preserve the user camera after initial fitting',()=>{
  const h=stage();h.request('load',{state:{}});const fits=h.calls.filter(call=>call[0]==='zoomTo').length;
  assert.equal(h.request('play',{playing:true}).result.playing,true);h.tick(200);h.tick(200);
  assert.ok(h.sent.some(message=>message.type==='progress'&&message.progress>0));
  const paused=h.request('play',{playing:false}).result;assert.ok(paused.progress>0);assert.equal(h.scheduled.size,0);
  h.request('seek',{progress:.5});assert.equal(h.scheduled.size,0);
  h.request('options',{background:'dark',style:'spacefill'});
  assert.equal(h.calls.filter(call=>call[0]==='zoomTo').length,fits);
  assert.equal(h.request('seek',{progress:2}).result,undefined);
});
test('hidden frames stop playback and WebGL loss makes later operations fail',()=>{
  const h=stage();h.request('load',{state:{}});h.request('play',{playing:true});h.document.hidden=true;h.documentHandlers.visibilitychange();
  assert.equal(h.scheduled.size,0);assert.equal(h.sent.at(-1).playing,false);
  h.canvasHandlers.webglcontextlost();assert.equal(h.sent.at(-1).type,'error');assert.equal(h.errorElement.hidden,false);
  assert.ok(h.request('play',{playing:true}).error);
});
test('render failure reports a fatal error instead of continuing playback or claiming success',()=>{
  const h=stage();h.request('load',{state:{}});h.fail();const reply=h.request('seek',{progress:.5});assert.ok(reply.error);assert.equal(h.scheduled.size,0);assert.ok(h.sent.some(message=>message.type==='error'));assert.equal(h.errorElement.hidden,false);
});
