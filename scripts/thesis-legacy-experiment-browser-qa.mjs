import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {fixtureThesisAbstract,installThesisTestAccount} from './thesis-browser-qa-fixtures.mjs';

// Isolated renderer, IndexedDB and controlled model/command replies. Exercise the
// real workbench send, checkpoint, refresh, resume, regeneration and material reads.
const origin='http://127.0.0.1:18769';
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext(),page=await context.newPage();
const pageErrors=[];
page.on('pageerror',e=>pageErrors.push(e.message));
page.on('console',m=>{if(m.type()==='error')pageErrors.push(m.text().slice(0,220))});
page.setDefaultTimeout(12000);
const metric1='界面文件',metric2='核验计数';
const again='请从头重新生成整篇论文，以系统核验为主线。';
const question='请续写结果章节，把核验表及数据图放入正文。';
const sourceHtml='<!doctype html><html><head><title>示例</title></head><body><details><summary>查看</summary>资料</details></body></html>';
const rawCsv='组别,核验计数\n甲,12\n乙,18\n';
const analysisSource="export function sum(values) { return values.reduce((total, value) => total + value, 0); }\n";
const actionLog='点击显示 | 观察到核验表\n关闭 | 观察到面板已关闭\n';
const jsonl='{"operation":"click","observed":{"visible":true}}\n{"operation":"close","observed":{"visible":false}}\n';
const files=new Map([['界面.html',sourceHtml],['核验.csv',rawCsv],['分析.mjs',analysisSource],['交互.log',actionLog],['behavior_log.jsonl',jsonl]]);
let commandCount=0,omitOnce=false,repairs=0;
const stages=[];
await context.route(origin+'/**',async route=>{
  let name=decodeURIComponent(new URL(route.request().url()).pathname.slice(1))||'index.html';
  if(name.startsWith('api/'))return route.fulfill({json:{}});
  const file=path.resolve('public',name);
  if(!file.startsWith(path.resolve('public')+path.sep))return route.abort();
  const body=await readFile(file).catch(()=>null);
  await route.fulfill({status:body?200:404,body:body||'',contentType:({'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'})[path.extname(file)]||'application/octet-stream'});
});
await installThesisTestAccount(context);
await context.route('**/__legacy/v1/chat/completions',async route=>{
  const {messages}=route.request().postDataJSON();
  const sys=messages[0].content,d=JSON.parse(messages[1].content);
  const type=sys.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
  stages.push(type);
  let result;
  if(type==='CHANGE_PLAN')result=d.question===again?{action:'regenerate',destination:'manuscript'}:{action:'continue',destination:'manuscript',continuation:{after:'design',sections:[{title:'结果核验',role:'results',level:1}]}};
  else if(type==='DIRECTIONS')result={questions:[]};
  else if(type==='OUTLINE')result={sections:[{id:'new-result',title:'重写结果',role:'results',level:1}]};
  else if(type==='EXPERIMENT_AUDIT'){
    if(omitOnce){omitOnce=false;assert.deepEqual(new Set(d.requiredMetricNames),new Set([metric1,metric2]));result={metrics:[],action:'none'};}
    else{
      if(d.validationError)repairs++;
      const h=d.materials.find(m=>m.name==='界面.html'),c=d.materials.find(m=>m.name==='核验.csv');
      const metrics=[
        {name:metric1,claimType:'artifact',artifactFormat:'html',status:h?'supported':'compute',materialIds:h?[h.id]:[],detail:h?'已读回独立界面文件。':'生成独立 HTML 界面。'},
        {name:metric2,claimType:'measurement',status:c?'supported':'compute',materialIds:c?[c.id]:[],detail:c?'核验计数列及两组运行记录可复核。':'生成分组核验计数表。'}
      ];
      result={metrics,action:h&&c?'none':'run',instruction:'执行尚未完成的独立界面或数据表任务。'};
    }
  }else if(type==='SECTION')result=d.section.role==='abstract'?fixtureThesisAbstract(d.section):{blocks:[{id:'measured',type:'paragraph',text:'本例记录两组的核验计数，保留原始资料以供复核。'}]};
  else if(type==='EXPERIMENT_PLACEMENT')result={after:d.anchors.findLast(x=>x.type==='paragraph')?.id||d.anchors.at(-1).id};
  else if(type==='DRAFT_FIGURES')result={figures:[]};
  else if(type==='INDEPENDENT_REVIEW')result={findings:[]};
  else throw Error('Unexpected stage: '+type);
  await route.fulfill({json:{choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(result)}}]}});
});
await page.exposeFunction('legacyCommand',turn=>{
  assert.equal(turn.thesisScope,'experiment');
  commandCount++;
  if(commandCount===2)return {text:'第二次调用失败',experimentRuns:[{id:'failed',exitCode:9,artifacts:[]}]};
  const names=commandCount===1?['界面.html']:['核验.csv','分析.mjs','交互.log','behavior_log.jsonl'];
  const artifacts=names.map((name,index)=>({
    id:'o-'+commandCount+'-'+index,name,hash:createHash('sha256').update(files.get(name)).digest('hex')
  }));
  return {text:'测试命令返回',experimentRuns:[{id:'run-'+commandCount,command:'node sample.mjs',exitCode:0,artifacts}]};
});
async function desktop(){
  await page.evaluate(input=>{
    window.yanjiDesktop={runTurn:window.legacyCommand,onEvent(){},onModelRequest(){},onAccessMode(){},getAccessMode:async()=>({mode:'full',fullComputerAccess:true}),getWorkspace:async()=>({selectedRoot:'D:/fixture'}),readThesisExperimentArtifact:async a=>({name:a.name,bytes:new TextEncoder().encode(input[a.name])})};
  },Object.fromEntries(files));
}
async function enter(id){
  await page.goto(origin+'/#writing/thesis/'+id+'/dialogue');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('textbox',{name:'论文协作消息'}).waitFor();
  await desktop();
}
async function send(text){
  await page.getByRole('textbox',{name:'论文协作消息'}).fill(text);
  await page.getByRole('button',{name:'发送',exact:true}).click();
}
async function stored(id){
  return page.evaluate(async id=>{
    const {openThesisStore}=await import('/thesis-store.js');
    const store=await openThesisStore('thesis-qa');
    const paper=(await store.list()).find(x=>x.paper.id===id).paper;
    const html=paper.materials.find(m=>m.type==='html');
    return {paper,source:html&&await (await store.file(html.id)).text()};
  },id);
}
try{
  await page.goto(origin+'/#writing/thesis',{waitUntil:'domcontentloaded'});
  const id=await page.evaluate(async base=>{
    const {createThesis,thesisHeading,thesisParagraph}=await import('/thesis-document.js');
    const {openThesisStore}=await import('/thesis-store.js');
    const {initTeam}=await import('/team-client.js');
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'legacy-test',name:'旧稿验收',model:'legacy-test',baseUrl:base+'/__legacy/v1'},'fixture-key');
    const paper=createThesis({title:'旧项目继续研究',requirements:'提供系统界面与各组测量记录。',researchScope:'off'});
    const section={id:'design',title:'既有设计',role:'design',level:1,numbered:true};
    paper.stage='generated';paper.outline=[section];paper.drafted=['design'];
    paper.doc={type:'doc',content:[thesisHeading(section),thesisParagraph('旧稿正文正文。','legacy-p')]};
    delete paper.experimentAudit;delete paper.draftExperiment;
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0);return paper.id;
  },origin);
  await enter(id);await send(question);
  await page.locator('.thesis-message.is-error').last().waitFor();
  const failed=await stored(id);
  assert.equal(commandCount,2);assert.equal(failed.source,sourceHtml);
  assert.equal(failed.paper.draftExperiment.status,'ready');
  assert.equal(failed.paper.draftExperiment.materialIds.length,1);
  assert.equal(failed.paper.pendingContinuation.completed,0);
  assert.deepEqual(failed.paper.outline.map(x=>x.id),['design']);
  omitOnce=true;
  await enter(id);
  await page.getByRole('button',{name:'重试本次任务',exact:true}).click();
  await page.locator('.thesis-message-text').filter({hasText:'已续写并保存'}).last().waitFor();
  const resumed=await stored(id);
  assert.equal(repairs,1);assert.equal(commandCount,3);assert.equal(resumed.source,sourceHtml);
  assert.ok(resumed.paper.doc.content.some(x=>x.type==='thesisTable'));
  assert.ok(resumed.paper.doc.content.some(x=>x.type==='thesisFigure'));
  assert.equal(resumed.paper.materials.filter(m=>m.type==='html').length,1);
  assert.equal(resumed.paper.pendingContinuation,null);
  await send(again);
  await page.getByRole('button',{name:'按现有资料生成',exact:true}).click();
  await page.locator('.thesis-message-text').filter({hasText:'初稿已重新生成并保存'}).last().waitFor();
  const regenerated=await stored(id);
  assert.equal(commandCount,3);assert.equal(regenerated.source,sourceHtml);
  assert.equal(regenerated.paper.pendingRegeneration,null);
  assert.ok(regenerated.paper.doc.content.some(x=>x.type==='thesisTable'));
  assert.ok(regenerated.paper.versions.some(version=>JSON.stringify(version.doc)===JSON.stringify(resumed.paper.doc)));
  await enter(id);
  for(const [filename,original] of [['分析.mjs',analysisSource],['交互.log',actionLog],['behavior_log.jsonl',jsonl],['界面.html',sourceHtml]]){
    const downloadEvent=page.waitForEvent('download');
    await page.getByRole('button',{name:filename,exact:true}).click();
    const download=await downloadEvent;
    assert.equal(download.suggestedFilename(),filename);
    assert.equal(await readFile(await download.path(),'utf8'),original);
  }
  console.log('PASS legacy paper resumed after second-run failure, repaired an omitted metric, retained original HTML, placed verified table/chart, and regenerated from receipts.');
}catch(e){
  console.error({commandCount,repairs,stages,pageErrors:pageErrors.slice(-12),ui:(await page.locator('body').innerText().catch(()=>'' )).slice(-1200)});
  throw e;
}finally{await browser.close()}
