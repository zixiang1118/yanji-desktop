import test from 'node:test';
import assert from 'node:assert/strict';
import { openReactionLab } from '../public/reaction-lab.js';
const nextTurn=()=>new Promise(resolve=>setImmediate(resolve));
class Target{
  handlers=new Map();
  addEventListener(type,callback,{signal}={}){const handlers=this.handlers.get(type)||[];handlers.push({callback,signal});this.handlers.set(type,handlers);}
  dispatch(type,event={}){event.preventDefault||=()=>{};return Promise.all((this.handlers.get(type)||[]).filter(item=>!item.signal?.aborted).map(item=>item.callback(event)));}
}
class Element extends Target{
  constructor(tag){super();this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.dataset={};this.disabled=false;this.hidden=false;this.value='';this.textContent='';this.isConnected=true;this.classList={toggle(){}};}
  set innerHTML(html){this.children=[...html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)].map(([,tag,attrs])=>{const node=new Element(tag);for(const [,name,value='']of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g))node.setAttribute(name,value);node.parentElement=this;return node;});}
  setAttribute(name,value){this.attributes[name]=String(value);if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=String(value);else if(['disabled','hidden','checked'].includes(name))this[name]=true;else if(name==='id')this.id=value;}
  matches(selector){if(selector.startsWith('#'))return this.id===selector.slice(1);const attr=selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);if(attr)return Object.hasOwn(this.attributes,attr[1])&&(attr[2]===undefined||this.attributes[attr[1]]===attr[2]);return this.tagName===selector.toUpperCase();}
  querySelectorAll(selector){return this.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)]);}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  closest(selector){return this.matches(selector)?this:this.parentElement?.closest(selector)||null;}
  append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
  prepend(node){node.parentElement=this;this.children.unshift(node);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  remove(){this.isConnected=false;if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);}
  showModal(){this.open=true;}close(){this.open=false;}focus(){}
}
function harness(t,{saved,onSave=()=>{}}={}){
  const body=new Element('body'),window=new Target(),commands=[],document={body,activeElement:null,createElement(tag){const element=new Element(tag);if(tag==='iframe')element.contentWindow={postMessage(message){commands.push(message);}};return element;}};
  const globals={document,window,location:{origin:'https://example.test'}},originals={};
  for(const [key,value]of Object.entries(globals)){originals[key]=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
  const controller=openReactionLab({projectId:'project-one',projectName:'测试课题',saved,onSave}),root=body.querySelector('#reaction-lab-root'),frame=root.querySelector('iframe');
  const get=name=>root.querySelector(`[data-rl="${name}"]`),message=data=>window.dispatch('message',{origin:globals.location.origin,source:frame.contentWindow,data:{channel:new URL(frame.src).hash.slice(1),...data}});
  t.after(()=>{controller.close();for(const[key,value]of Object.entries(originals)){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}});
  return {get,root,frame,commands,controller,message,click:name=>root.dispatch('click',{target:get(name)}),reply:(command,result={})=>message({id:command.id,result})};
}
async function ready(h){await h.message({type:'ready'});await nextTurn();assert.equal(h.commands[0].action,'load');await h.reply(h.commands[0]);await nextTurn();assert.equal(h.get('play').disabled,false);}
test('project lab restores saved progress paused and saves the exact acknowledged pause position',async t=>{
  const saves=[],h=harness(t,{saved:{templateId:'proton-transfer',progress:.45},onSave:state=>saves.push(state)});await ready(h);
  assert.equal(h.commands[0].payload.state.progress,.45);assert.equal(h.commands[0].payload.state.templateId,'proton-transfer');assert.equal(h.get('play').textContent,'播放演示');
  await h.message({type:'progress',progress:.63,playing:true});assert.equal(h.get('percent').textContent,'63%');
  const saving=h.click('save');await nextTurn();const pause=h.commands.at(-1);assert.equal(pause.action,'play');assert.equal(pause.payload.playing,false);
  await h.reply(pause,{progress:.65,playing:false});await saving;
  assert.equal(saves.length,1);assert.equal(saves[0].progress,.65);assert.equal(saves[0].templateId,'proton-transfer');assert.equal(saves[0].playing,undefined);assert.match(h.get('status').textContent,/已保存/);
});
test('failed project persistence is shown without a false saved status and controls recover',async t=>{
  const h=harness(t,{onSave:()=>{throw Error('本地空间不足，无法保存');}});await ready(h);
  const saving=h.click('save');await nextTurn();await h.reply(h.commands.at(-1),{progress:.2,playing:false});await saving;
  assert.match(h.get('status').textContent,/无法保存/);assert.equal(h.get('status').textContent.includes('已保存'),false);assert.equal(h.get('save').disabled,false);assert.equal(h.get('play').textContent,'播放演示');
});
test('fatal canvas error disables operations and closing releases pending requests and iframe',async t=>{
  const h=harness(t);await ready(h);const playing=h.click('play');await nextTurn();await h.message({type:'error',error:'三维画布不可用'});await playing;
  assert.equal(h.get('play').disabled,true);assert.equal(h.get('save').disabled,true);assert.match(h.get('status').textContent,/不可用/);
  h.controller.close();assert.equal(h.root.isConnected,false);assert.equal(h.frame.isConnected,false);
});
test('dragging or keyboard seeking pauses playback, ignores stale progress, and coalesces to the newest slider target',async t=>{
  const h=harness(t);await ready(h);
  await h.message({type:'progress',progress:.2,playing:true});assert.equal(h.get('progress').value,'200');
  h.get('progress').value='500';const first=h.get('progress').dispatch('input');await nextTurn();
  assert.equal(h.commands.at(-1).action,'seek');assert.equal(h.commands.at(-1).payload.progress,.5);
  assert.equal(h.get('progress').disabled,false,'slider remains usable during the pending seek');
  assert.equal(h.get('save').disabled,true);assert.equal(h.get('play').textContent,'播放演示');
  await h.message({type:'progress',progress:.23,playing:true});assert.equal(h.get('progress').value,'500');
  h.get('progress').value='800';const last=h.get('progress').dispatch('input');await nextTurn();
  assert.equal(h.commands.length,2,'there is only one in-flight seek');
  const oldSeek=h.commands.at(-1);await h.reply(oldSeek,{progress:.5,playing:false});await nextTurn();
  assert.equal(h.get('progress').value,'800','older acknowledgement cannot pull the slider back');
  assert.equal(h.commands.length,3);assert.equal(h.commands.at(-1).payload.progress,.8);
  await h.message({type:'progress',progress:.24,playing:true});assert.equal(h.get('progress').value,'800');
  await h.reply(h.commands.at(-1),{progress:.8,playing:false});await Promise.all([first,last]);
  assert.equal(h.get('progress').value,'800');assert.equal(h.get('percent').textContent,'80%');
  assert.equal(h.get('play').textContent,'播放演示');assert.equal(h.get('play').disabled,false);assert.equal(h.get('save').disabled,false);
});
