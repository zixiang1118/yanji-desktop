import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {safeReactionLabState} from '../public/reaction-data.js';
import {workspaceBackupBlob} from '../public/chat-attachment-backup.js';
import {createWritingProject, safeWritingProject, setWritingSources, reviseWritingSection, confirmWritingSection, runWritingSection} from '../public/writing-workflow.js';

const appSource = await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const from = appSource.indexOf("document.addEventListener('change',async e=>");
const to = appSource.indexOf("\ndocument.addEventListener('keydown'",from);
assert.ok(from >= 0 && to > from,'exercise the actual app backup change handler');
const handlerSource = appSource.slice(from,to).replaceAll("import('./", "import('../public/");
const model = {baseUrl:'https://example.invalid/v1',model:'synthetic',reasoningEffort:'default'};
const modelOptions = {model,apiKey:'fixture-private-key'};
const workspace = (writingProjects = []) => ({version:1,projects:[],papers:[],experiments:[],tasks:[],chats:[],writingProjects});

async function manuscript(id = 'paper-a', {interrupted = false} = {}) {
  const paper = createWritingProject({id,title:'可恢复的论文',topic:'论文工作台备份测试',projectId:'project-a',language:'中文'});
  setWritingSources(paper,[{id:'S1',title:'实验数据',text:'n=40，结果变化12%。',locator:'实验记录第2段',kind:'results',url:'https://example.invalid/source'}]);
  reviseWritingSection(paper,'methods','最初的方法正文。');
  confirmWritingSection(paper,'methods');
  reviseWritingSection(paper,'methods','经过人工修改的方法正文。');
  const generate = runWritingSection(paper,'methods',{...modelOptions,instruction:'保留人工术语，补充流程。',request:async input => {
    input.onText('候选方法的第一段。[来源:S1]');
    if (interrupted) throw Object.assign(Error('模拟断网'),{partialText:'候选方法的第一段。[来源:S1]'});
    return '候选方法的第一段。[来源:S1]\n\n完整的第二段。';
  }});
  if (interrupted) await assert.rejects(generate,/模拟断网/); else await generate;
  return paper;
}

async function importBackup(data, incoming, {persist = true} = {}) {
  let handler;
  const error = {textContent:''}, messages = [], saved = [], effects = [];
  const document = {addEventListener(type,fn){assert.equal(type,'change');handler=fn;},querySelector(){return error;}};
  const workbench = {async handleChange(){return false;},async restore(){effects.push('drawing');}};
  const knowledge = {async handleChange(){return false;},async restore(){effects.push('knowledge');},async refresh(){effects.push('refresh');}};
  const save = () => {saved.push(JSON.parse(JSON.stringify(data)));return persist;};
  new Function('document','data','workbench','knowledge','safeWritingProject','safeReactionLabState','save','syncLegacyPapers','closeModal','render','savedToast','deleteChatAttachments',handlerSource)(
    document,data,workbench,knowledge,safeWritingProject,safeReactionLabState,save,
    async()=>effects.push('sync'),()=>effects.push('close'),()=>effects.push('render'),message=>messages.push(message),async()=>effects.push('delete-attachments'));
  const text = typeof incoming === 'string' ? incoming : JSON.stringify(incoming);
  const input = {id:'backup-file',value:'fixture.json',files:[{size:new TextEncoder().encode(text).byteLength,text:async()=>text}]};
  await handler({target:input});
  return {error:error.textContent,messages,saved,effects,input};
}

test('actual export and import preserve whole manuscripts, sources, history and complete/interrupted candidates', async () => {
  const complete = await manuscript('paper-complete'), partial = await manuscript('paper-partial',{interrupted:true});
  const exported = await workspaceBackupBlob(workspace([complete,partial]));
  const fresh = workspace();
  const result = await importBackup(fresh,await exported.text());
  assert.equal(result.error,'');
  assert.equal(result.saved.length,1);
  assert.equal(result.input.value,'');
  assert.equal(fresh.writingProjects.length,2);
  assert.deepEqual(fresh.writingProjects[0],safeWritingProject(complete));
  assert.deepEqual(fresh.writingProjects[1],safeWritingProject(partial));
  const restored = fresh.writingProjects[0];
  assert.equal(restored.sections.methods.text,'经过人工修改的方法正文。');
  assert.equal(restored.sections.methods.history[0].text,'最初的方法正文。');
  assert.equal(restored.sections.methods.candidateComplete,true);
  assert.equal(restored.sections.methods.candidateStale,false);
  assert.equal(restored.sections.methods.candidateInstruction,'保留人工术语，补充流程。');
  assert.equal(fresh.writingProjects[1].sections.methods.candidateComplete,false);
  assert.equal(fresh.writingProjects[1].sections.methods.candidate,'候选方法的第一段。[来源:S1]');
  assert.match(result.messages[0],/已导入 2 条/);
});

test('importing an existing manuscript ID leaves its current prose and version history untouched', async () => {
  const existing = await manuscript('same-id'), duplicate = await manuscript('same-id');
  reviseWritingSection(existing,'methods','当前浏览器中最新的人工正文。');
  duplicate.sections.methods.text='旧备份中的正文，不应覆盖。';
  const fresh = workspace([existing]), before = JSON.stringify(existing);
  const result = await importBackup(fresh,workspace([duplicate]));
  assert.equal(result.error,'');
  assert.equal(fresh.writingProjects.length,1);
  assert.equal(fresh.writingProjects[0],existing);
  assert.equal(JSON.stringify(existing),before);
  assert.match(result.messages[0],/已导入 0 条/);
});

test('one invalid manuscript rejects the complete backup before any workspace or external restore effects', async () => {
  const data = workspace([await manuscript('existing')]);
  const incoming = workspace([await manuscript('valid-new'),{version:1,id:'broken',title:'损坏文稿'}]);
  incoming.projects.push({id:'new-project',name:'不应导入的课题'});
  incoming.drawing = {present:true}; incoming.knowledge = {present:true};
  const before = JSON.stringify(data);
  const result = await importBackup(data,incoming);
  assert.match(result.error,/论文文稿备份格式不完整/);
  assert.equal(JSON.stringify(data),before);
  assert.equal(result.saved.length,0);
  assert.deepEqual(result.effects,[]);
  assert.deepEqual(result.messages,[]);
});

test('an explicitly malformed writingProjects list cannot be mistaken for an old backup without that field', async () => {
  for (const malformed of [null,{},'not-an-array',1]) {
    const data = workspace(), incoming = {...workspace(),writingProjects:malformed};
    incoming.projects.push({id:'new-project',name:'不应部分导入的课题'});
    const before = JSON.stringify(data);
    const result = await importBackup(data,incoming);
    assert.match(result.error,/论文文稿备份.*格式/);
    assert.equal(JSON.stringify(data),before);
    assert.equal(result.saved.length,0);
    assert.deepEqual(result.effects,[]);
  }
});

test('legacy workspaces and backups without writingProjects still import normally', async () => {
  const legacy = workspace(), incoming = workspace();
  delete legacy.writingProjects; delete incoming.writingProjects;
  incoming.projects.push({id:'legacy-project',name:'旧版研究课题'});
  const result = await importBackup(legacy,incoming);
  assert.equal(result.error,'');
  assert.equal(legacy.projects[0].name,'旧版研究课题');
  assert.deepEqual(legacy.writingProjects,[]);
  assert.equal(result.saved.length,1);
  assert.match(result.messages[0],/已导入 1 条/);
});

test('unknown credentials at manuscript, source, section and history levels never enter stored workspace data', async () => {
  const paper = await manuscript();
  const secret = 'must-not-be-restored-as-a-credential';
  paper.apiKey=secret; paper.model={apiKey:secret};
  paper.sources[0].apiKey=secret;
  paper.sections.methods.apiKey=secret;
  paper.sections.methods.history[0].credentials={token:secret};
  const incoming = {...workspace([paper]),apiKey:secret,model:{apiKey:secret}};
  const fresh=workspace(), result=await importBackup(fresh,incoming);
  assert.equal(result.error,'');
  assert.equal(JSON.stringify(fresh).includes(secret),false);
  assert.equal(JSON.stringify(result.saved).includes(secret),false);
  assert.equal(fresh.writingProjects[0].sections.methods.text,paper.sections.methods.text);
  assert.equal(fresh.writingProjects[0].sources[0].text,paper.sources[0].text);
});

test('failed local persistence rolls back imported manuscripts and keeps the existing array and prose', async () => {
  const data=workspace([await manuscript('original')]), original=data.writingProjects, before=JSON.stringify(original);
  const result=await importBackup(data,workspace([await manuscript('new-paper')]),{persist:false});
  assert.match(result.error,/浏览器空间不足/);
  assert.equal(data.writingProjects,original);
  assert.equal(JSON.stringify(data.writingProjects),before);
  assert.equal(result.saved.length,1);
  assert.deepEqual(result.messages,[]);
});
