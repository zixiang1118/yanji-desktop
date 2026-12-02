import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { safeReactionLabState } from '../public/reaction-data.js';

const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const start=source.indexOf('function openProjectLab(projectId){'),end=source.indexOf('\nasync function sendQuestion(',start);
assert.ok(start>=0&&end>start);
const projectSource=source.slice(start,end);
const example=()=>safeReactionLabState({templateId:'proton-transfer',progress:.63,labels:false,speed:2});
function workspace(projects){return {version:1,projects,papers:[],experiments:[],tasks:[],chats:[]};}
function projectHarness(data,{save=()=>true,route='project/a'}={}){
  const opened=[],toasts=[];let renders=0;
  const open=new Function('data','save','openReactionLab','safeReactionLabState','toast','render','route',`${projectSource};return openProjectLab;`)(data,save,value=>opened.push(value),safeReactionLabState,value=>toasts.push(value),()=>{renders++;},route);
  return {open,opened,toasts,get renders(){return renders;}};
}
async function importProjects(data,incoming){
  const from=source.indexOf("document.addEventListener('change',async e=>"),to=source.indexOf("\ndocument.addEventListener('keydown'",from);
  assert.ok(from>=0&&to>from);
  let handler;const error={textContent:''},messages=[];
  const document={addEventListener(_type,fn){handler=fn;},querySelector(){return error;}};
  const workbench={async handleChange(){return false;}},knowledge={async handleChange(){return false;},async refresh(){}};
  const handlerSource = source.slice(from,to).replaceAll("import('./", "import('../public/");
  new Function('document','data','workbench','knowledge','safeReactionLabState','save','syncLegacyPapers','closeModal','render','savedToast',handlerSource)(document,data,workbench,knowledge,safeReactionLabState,()=>true,async()=>{},()=>{},()=>{},message=>messages.push(message));
  const text=JSON.stringify(incoming);await handler({target:{id:'backup-file',value:'fixture.json',files:[{size:text.length,text:async()=>text}]}});
  return {error:error.textContent,messages};
}

test('project lab storage failure restores the exact prior scene and sample status',()=>{
  const old=safeReactionLabState({progress:.2}),project={id:'a',name:'课题 A',demo:true,reactionLab:old};
  const h=projectHarness(workspace([project]),{save:()=>false});h.open('a');
  assert.throws(()=>h.opened[0].onSave(example()),/未能保存/);
  assert.equal(project.reactionLab,old);assert.equal(project.demo,true);assert.equal(h.renders,0);
  const fresh={id:'b',name:'课题 B'},next=projectHarness(workspace([fresh]),{save:()=>false});next.open('b');
  assert.throws(()=>next.opened[0].onSave(example()),/未能保存/);
  assert.equal(Object.hasOwn(fresh,'reactionLab'),false);assert.equal(Object.hasOwn(fresh,'demo'),false);
});
test('deleted projects cannot open or save an already-open lab',()=>{
  const old=example(),project={id:'a',name:'课题 A',reactionLab:old};let writes=0;
  const h=projectHarness(workspace([project]),{save:()=>{writes++;return true;}});h.open('a');project.deleted=true;
  assert.throws(()=>h.opened[0].onSave({progress:.1}),/归档/);assert.equal(writes,0);assert.equal(project.reactionLab,old);
  h.open('a');h.open('missing');assert.equal(h.opened.length,1);assert.equal(h.toasts.length,2);
});
test('each project receives only its own chat models and stores its own scene',()=>{
  const a={id:'a',name:'课题 A'},b={id:'b',name:'课题 B',reactionLab:safeReactionLabState({progress:.1})};
  const data=workspace([a,b]);data.chats=[{project:'a',messages:[{moleculeModel:{title:'A'}}]},{project:'b',messages:[{moleculeModel:{title:'B'}}]},{project:'a',deleted:true,messages:[{moleculeModel:{title:'deleted'}}]}];
  const h=projectHarness(data);h.open('a');h.open('b');
  assert.deepEqual(h.opened[0].models,[{title:'A'}]);assert.deepEqual(h.opened[1].models,[{title:'B'}]);
  h.opened[0].onSave(example());assert.equal(a.reactionLab.templateId,'proton-transfer');assert.equal(a.reactionLab.progress,.63);assert.equal(b.reactionLab.progress,.1);
  h.opened[1].onSave({templateId:'sn2',progress:.9});assert.equal(b.reactionLab.progress,.9);assert.equal(a.reactionLab.progress,.63);
});
test('a saved scene marks a sample project as edited so backup restores it into a fresh workspace',async()=>{
  const edited={id:'a',name:'示例课题',demo:true},data=workspace([edited]),h=projectHarness(data);h.open('a');h.opened[0].onSave(example());
  assert.equal(edited.demo,false,'saving research state must distinguish it from untouched seed data');
  const fresh=workspace([{id:'a',name:'示例课题',demo:true}]);
  const result=await importProjects(fresh,JSON.parse(JSON.stringify(data)));
  assert.equal(result.error,'');assert.deepEqual(fresh.projects[0].reactionLab,example());assert.equal(fresh.projects[0].demo,false);
});
test('backup validates every lab scene before merging and preserves an existing user project on ID collision',async()=>{
  const old=example(),data=workspace([{id:'a',name:'已有课题',demo:false,reactionLab:old}]);
  const replacement=workspace([{id:'a',name:'导入同名编号',demo:false,reactionLab:{progress:.1}}]);
  assert.equal((await importProjects(data,replacement)).error,'');assert.equal(data.projects[0].reactionLab,old);
  const invalid=workspace([{id:'new',name:'新课题',reactionLab:{progress:.4}},{id:'bad',name:'损坏课题',reactionLab:{version:999}}]);
  const before=JSON.stringify(data),result=await importProjects(data,invalid);
  assert.match(result.error,/版本|不受支持/);assert.equal(JSON.stringify(data),before);
});
