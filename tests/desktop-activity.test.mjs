import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopActivityTracker,desktopToolMarkup,recordDesktopTool,safeDesktopTools,safePaperActivities} from '../public/desktop-activity.js';

const projectId='owner:project';
const artifact={id:'record-2',projectId,receipt:'ask.journal',kind:'copy',path:'exports/结果.md',openAction:'open'};
function fixture(){
  const owner={};const tracker=desktopActivityTracker('session',projectId,row=>recordDesktopTool(owner,row));
  return {owner,tracker,emit:(type,data={})=>tracker.accept({type,callId:'copy-1',projectId,name:'propose_copy',...data})};
}
test('an actual commit receipt survives delayed or duplicated events and model failure',()=>{
  const {owner,tracker,emit}=fixture();
  emit('tool-start',{path:'原稿.md',to:'exports/结果.md'});
  emit('approval');assert.equal(owner.desktopTools[0].status,'waiting');
  emit('tool-result',{ok:true,artifact});assert.doesNotMatch(desktopToolMarkup(owner.desktopTools),/data-open-artifact/);
  emit('file-applied',{artifact});emit('file-applied',{artifact});
  emit('tool-result',{ok:false,error:'later model failure'});tracker.finish(true);
  const html=desktopToolMarkup(owner.desktopTools);
  assert.equal(owner.desktopTools.length,1);assert.equal((html.match(/data-open-artifact/g)||[]).length,1);
  assert.match(html,/已复制/);assert.match(html,/结果\.md/);assert.match(html,/打开 结果/);
  assert.deepEqual(safeDesktopTools(JSON.parse(JSON.stringify(owner.desktopTools)))[0].artifact,artifact);
});
test('request denial, cancellation, interrupted reload and mismatched receipts do not create outputs',()=>{
  const {owner,emit,tracker}=fixture();
  emit('tool-start',{path:'private.txt'});emit('tool-result',{ok:false,outcome:'denied'});
  assert.match(desktopToolMarkup(owner.desktopTools),/已拒绝/);
  emit('file-applied',{artifact:{...artifact,projectId:'other'}});assert.equal(owner.desktopTools[0].artifact,undefined);
  emit('tool-start',{name:'search_files',callId:'read-2',query:'hello',path:'study'});tracker.finish(true);
  assert.equal(owner.desktopTools.at(-1).status,'stopped');
  emit('tool-start',{name:'read_file',callId:'read-3',path:'<example>.txt'});
  const backup=safePaperActivities({'section:methods':owner.desktopTools,irrelevant:[{name:'bogus'}]});
  assert.equal(backup['section:methods'].at(-1).status,'stopped');
  const html=desktopToolMarkup(backup['section:methods']);assert.match(html,/&lt;example&gt;/);
  assert.doesNotMatch(html,/<example>|data-open-artifact/);
});
test('copy/move destination, program reveal and old records use the same read-only display',()=>{
  const {owner,emit}=fixture();
  emit('file-applied',{artifact:{...artifact,kind:'move',path:'program.cmd',openAction:'reveal'},name:'propose_move'});
  emit('tool-start');assert.equal(owner.desktopTools[0].status,'complete');
  const html=desktopToolMarkup(owner.desktopTools);assert.match(html,/已移动/);assert.match(html,/打开所在位置/);
  assert.match(desktopToolMarkup([{name:'read_file',status:'complete'}]),/读取文件/);
  assert.deepEqual(safeDesktopTools([{name:'read_file',status:'complete',artifact,text:'secret',query:undefined}]),[{name:'read_file',status:'complete'}]);
});

test('one collapsed progress disclosure summarizes and retains every operation',()=>{
  const rows=Array.from({length:6},(_,index)=>({
    id:'read-'+index,name:'read_file',status:index===5?'running':'complete',path:'样本-'+index+'.txt',
  }));
  const markup=desktopToolMarkup(rows,'timeline');
  const [,disclosure,summary,operations]=markup.match(/^(<details\b[^>]*>)\s*<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>$/)||[];
  assert.match(disclosure,/class="desktop-activity"/);
  assert.doesNotMatch(disclosure,/\sopen\b/);
  assert.match(summary,/6\s*项/);
  assert.match(summary,/进行中/);
  assert.doesNotMatch(operations,/<details\b/);
  assert.equal((operations.match(/data-tool-activity/g)||[]).length,6);
  assert.match(operations,/data-status="running"[\s\S]*样本-5\.txt/);
  for(const row of rows)assert.equal(operations.split('>'+row.path+'<').length,2);
});

test('artifact cards reflect the final path and receipt, with copy and journal isolation',()=>{
  const owner={};
  const add=(id,kind,path,sourcePath,receipt='ask.journal')=>{
    const name={create:'propose_write',write:'propose_write',move:'propose_move',copy:'propose_copy'}[kind];
    const result={...artifact,id,kind,path,receipt,...(sourcePath&&{sourcePath})};
    recordDesktopTool(owner,{id,name,status:'complete',artifact:result});
  };
  add('created','create','Proj/稿件.md');add('edited','write','PROJ\\稿件.md');
  assert.equal((desktopToolMarkup(owner.desktopTools,'artifacts').match(/data-open-artifact=/g)||[]).length,1);
  add('moved','move','archive/定稿.md','proj/稿件.md');
  add('copied','copy','share/副本.md','archive/定稿.md');
  add('external','create','share/副本.md',null,'full.another-journal');
  for(let i=0;i<100;i++)recordDesktopTool(owner,{id:'read'+i,name:'read_file',status:'complete'});
  const cards=desktopToolMarkup(safeDesktopTools(owner.desktopTools),'artifacts');
  assert.equal((cards.match(/data-open-artifact=/g)||[]).length,3);assert.match(cards,/moved/);assert.match(cards,/copied/);assert.match(cards,/external/);
  assert.doesNotMatch(cards,/data-open-artifact="(?:created|edited)"/);
  assert.match(cards,/Markdown 文档 · archive/);
});
