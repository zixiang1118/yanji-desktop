import test from 'node:test';
import assert from 'node:assert/strict';
import { createThesis, stableThesisDocument, thesisAuthorTasks, thesisDocumentIndex,
  thesisHeading, thesisModelBlocks, thesisParagraph, thesisTable } from '../public/thesis-document.js';
import { applyThesisEdits, reviseWithThesisDialogue } from '../public/thesis-generation.js';
import { thesisExportBlocks } from '../public/thesis-export.js';
import { compactThesisEvidenceArtifacts } from '../public/thesis-visuals.js';

const heading = {id:'results',title:'测试与分析',role:'results',level:1};

test('material reconciliation opens the task chapter with its table and figure even when the plan names only prose', async () => {
  const measures = { id:'measure',title:'调查结果',role:'results',level:1 };
  const paper = createThesis({ title:'出行行为调查' },[{
    id:'summary',kind:'related',type:'csv',name:'群组汇总.csv',
    dataset:{ columns:['组别','完成数'],rows:[{组别:'甲',完成数:'8'},{组别:'乙',完成数:'5'}],rowCount:2 }
  }]);
  paper.doc.content = [
    thesisHeading(measures),thesisParagraph('本节汇总各组完成数。','findings'),
    ...thesisModelBlocks([
      { id:'group-table',type:'table',caption:'问卷完成数汇总',rows:[['组别','完成数'],['','']],missing:'补汇总。' },
      { id:'group-chart',type:'figure',kind:'chart',caption:'逐个答卷状态',placeholder:true,missing:'补完成数据。' },
      { id:'records',type:'pending',category:'material',label:'提交答卷记录',text:'提交完成数和逐个答卷状态。',taskKey:'records' }
    ],paper.materials),
    thesisHeading({ id:'discussion',title:'讨论',role:'discussion',level:1 }),
    thesisParagraph('待说明研究范围。','discussion-p')
  ];
  const result = await reviseWithThesisDialogue(paper,'按表里的结果把能补的都写上。',['summary'],async (_,input) => {
    if (input.targetSectionId === 'discussion') {
      assert.equal(input.writableTaskIds.includes('records'),false);
      return {
        edits:[{ op:'replace',target:'discussion-p',blocks:'这次只观察群组层面的完成数。' }],
        pendingUpdates:[{ id:'records',remaining:'结果表和图位尚未在本次可编辑范围内写入。' }]
      };
    }
    const targets = new Set(input.editTargets.map(item => item.id));
    assert.ok(targets.has('group-table') && targets.has('group-chart'));
    assert.ok(input.writableTaskIds.includes('records'));
    return {
      edits:[
        { op:'replace',target:'findings',blocks:'甲组有 8 份，乙组有 5 份。' },
        { op:'replace',target:'group-table',blocks:[{ type:'table',caption:'问卷完成数汇总',rows:[['组别','完成数'],['甲',8],['乙',5]] }] },
        { op:'replace',target:'group-chart',blocks:[{ type:'figure',kind:'chart',caption:'各组答卷完成数',datasetId:'summary',x:'组别',y:'完成数' }] }
      ],
      pendingUpdates:[{ id:'records',remaining:'需要逐个答卷的原始状态记录。' }]
    };
  },{ plan:{ action:'review',destination:'manuscript',targets:['measure','discussion'],
    blockIds:['findings','discussion-p'],review:{ ids:['records'] } } });
  const doc = applyThesisEdits(paper.doc,paper.doc,result.edits).doc;
  const node = id => doc.content.find(block => block.attrs?.thesisId === id);
  assert.equal(node('group-chart').attrs.datasetId,'summary');
  assert.equal(node('group-chart').attrs.missing,'');
  assert.equal(node('group-table').attrs.missing,'');
  assert.equal(node('records').attrs.remaining,'需要逐个答卷的原始状态记录。');
  assert.match(node('discussion-p').content[0].text,/群组层面/);
});

const newPaper = () => createThesis({title:'验收用文稿',student:'验收用户',researchScope:'off'});
const authorNote = {
  id:'runs',type:'pending',category:'material',taskKey:'test-records',priority:'required',
  label:'提交两批用例记录',text:'提供第一批和第二批执行结果。',impact:'补齐测试章节的对比。'
};


test('completed legacy tables and charts do not add tasks alongside the request for raw evidence', () => {
  const paper = newPaper();
  paper.materials = [{ id:'summary',name:'汇总.csv',kind:'related',type:'csv',
    dataset:{ columns:['组别','完成数'],rowCount:2,rows:[{组别:'甲',完成数:'8'},{组别:'乙',完成数:'5'}] } }];
  const rows = [['组别','完成数'],['甲','8'],['乙','5']];
  paper.doc.content = [thesisHeading(heading),
    thesisTable(rows,{ thesisId:'first',caption:'汇总',missing:'可补逐项记录。' }),
    thesisTable(rows,{ thesisId:'second',caption:'汇总',missing:'可补其他记录。' }),
    thesisTable([['编号','检测结果'],['A','']],{ thesisId:'unfilled',caption:'检测记录',missing:'补检测结果。' }),
    ...thesisModelBlocks([
      { id:'chart',type:'figure',kind:'chart',caption:'各组完成数',datasetId:'summary',x:'组别',y:'完成数',missing:'可补逐条情况。' },
      { id:'response-log',type:'pending',category:'material',label:'原始响应记录',text:'只在验证响应情况时需要。',priority:'required' }
    ],paper.materials)];
  const index = thesisDocumentIndex(paper.doc,paper.materials);
  assert.deepEqual(index.objects.map(item => [item.id,item.pending]),[
    ['first',false],['second',false],['unfilled',true],['chart',false]
  ]);
  assert.deepEqual(thesisAuthorTasks(index.missing).map(task => [task.item.id,task.priority]),[
    ['response-log','required'],['unfilled','recommended']
  ]);
});

test('evidence reconciliation accepts completed output without creating new author tasks', async () => {
  const paper = newPaper();
  paper.materials = [{ id:'summary',name:'汇总.csv',kind:'related',type:'csv',
    dataset:{ columns:['组别','完成数'],rowCount:1,rows:[{组别:'甲',完成数:'8'}] } }];
  paper.doc.content = [thesisHeading(heading),thesisParagraph('目前只有汇总。','body'),
    ...thesisModelBlocks([authorNote],paper.materials)];
  const q = '按我已经发过的汇总把能补的补上。';
  const plan = { action:'review',destination:'manuscript',targets:[heading.id],review:{ ids:['runs'] } };
  const result = await reviseWithThesisDialogue(paper,q,[],async()=>({
    edits:[{ op:'replace',target:'body',blocks:[
      { type:'paragraph',text:'甲组完成 8 项。' },
      { type:'table',id:'result',caption:'完成数汇总',rows:[['组别','完成数'],['甲',8]],missing:'可以提供更多指标。' },
      { type:'figure',id:'new-empty-chart',kind:'chart',caption:'逐条分布',missing:'请再提供逐项计数。' },
      { type:'pending',id:'new-request',category:'material',priority:'required',label:'上传额外记录',text:'请额外测两组。' }
    ]}],
    pendingUpdates:[{ id:'runs',remaining:'还需要第二批的原始响应记录。' }]
  }),{ plan });
  const document = applyThesisEdits(paper.doc,paper.doc,result.edits).doc;
  const index = thesisDocumentIndex(document,paper.materials);
  assert.deepEqual(index.objects.map(({ id,pending }) => [id,pending]),[['result',false]]);
  assert.deepEqual(thesisAuthorTasks(index.missing).map(({ item }) => [item.id,item.remaining]),[
    ['runs','还需要第二批的原始响应记录。']
  ]);
});


test('reconciliation consolidates exact copies in the results chapter and preserves links and distinct tables', () => {
  const paper = newPaper();
  const summary = { id:'summary',title:'现场观察结果',role:'results',level:2 };
  const metrics = [['组别','完成数'],['A',8],['B',5]];
  const parent = thesisTable(metrics,{ thesisId:'parent-table',caption:'观察结果汇总',missing:'可补逐项日志。' });
  const detail = thesisTable(metrics,{ thesisId:'detail-table',caption:'观察结果汇总' });
  const changed = thesisTable([['组别','完成数'],['A',9],['B',5]],{ thesisId:'distinct-table',caption:'观察结果汇总' });
  const anotherChapter = thesisTable(metrics,{ thesisId:'appendix-table',caption:'观察结果汇总' });
  const [reference, figure] = thesisModelBlocks([
    { type:'paragraph',id:'table-description',text:'统计情况见 [[ref:parent-table]]。' },
    { type:'figure',id:'chart-reference',kind:'chart',tableId:'parent-table',x:'组别',y:'完成数',caption:'完成情况' }
  ],[],{ doc:{ content:[parent] } });
  paper.doc.content = [thesisHeading(heading),parent,thesisHeading(summary),detail,changed,reference,figure,
    thesisHeading({ id:'independent',title:'独立调查',role:'other',level:1 }),anotherChapter];
  const inserted = thesisTable(metrics,{ thesisId:'new-copy',caption:'观察结果汇总' });
  const proposal = { ...paper.doc,content:[...paper.doc.content.slice(0,4),inserted,...paper.doc.content.slice(4)] };
  const compacted = compactThesisEvidenceArtifacts(proposal,paper.doc,['summary']);
  const ids = compacted.doc.content.map(node => node.attrs.thesisId);
  assert.ok(!ids.includes('parent-table') && !ids.includes('new-copy'));
  for (const id of ['detail-table','distinct-table','appendix-table']) assert.ok(ids.includes(id));
  assert.equal(compacted.doc.content.find(node => node.attrs.thesisId === 'table-description')
    .content.find(node => node.type === 'thesisCrossref').attrs.targetId,'detail-table');
  assert.equal(compacted.doc.content.find(node => node.attrs.thesisId === 'chart-reference').attrs.tableId,'detail-table');
  assert.deepEqual(compactThesisEvidenceArtifacts(compacted.doc,paper.doc,['summary']).changedIds,[]);
});


test('completing a linked summary preserves an existing request for deeper records', async () => {
  const paper = newPaper();
  const [note] = thesisModelBlocks([authorNote],[]);
  note.attrs.remaining = '需要两批的逐条响应记录。';
  paper.doc.content = [thesisHeading(heading),thesisParagraph('结果待补。','body'),
    thesisTable([['批次','通过数'],['第一批','']],{thesisId:'summary',caption:'汇总表',taskKey:'test-records',missing:'补汇总。'}),note];
  const result = await reviseWithThesisDialogue(paper,'先使用我提供的汇总。',[],async()=>({
    edits:[{op:'replace',target:'summary',blocks:[{type:'table',caption:'汇总表',rows:[['批次','通过数'],['第一批',8]]}]}],
    pendingUpdates:[{id:'runs',remaining:note.attrs.remaining}]
  }),{ plan:{action:'review',destination:'manuscript',review:{ids:['summary']}} });
  const doc = applyThesisEdits(paper.doc,paper.doc,result.edits).doc;
  const pending = thesisAuthorTasks(thesisDocumentIndex(doc).missing);
  assert.deepEqual(pending.map(task => [task.item.id,task.item.remaining]),[['runs',note.attrs.remaining]]);
});

test('the index covers incomplete objects and an existing native table in document order',async()=>{
  const paper = newPaper();
  const old = thesisTable([['项目','通过数'],['第一批','8']]).content[0];
  old.attrs = {thesisId:'old-table'};
  paper.doc = stableThesisDocument({ type:'doc',content:[
    thesisHeading(heading),
    thesisParagraph('测试设计。','design-p'),
    thesisTable([['项目','结果'],['第二批','']],{thesisId:'results-table',caption:'第二批记录',missing:'补第二批执行结果。'}),
    old,
    ...thesisModelBlocks([{ id:'photo',type:'figure',kind:'image',caption:'设备原图' },
      { id:'formula',type:'equation',latex:'p=k/n',caption:'通过率' }],[])
  ]});
  const index = thesisDocumentIndex(paper.doc);
  assert.deepEqual(index.objects.map(({ id,pending,anchorId }) => [id,pending,anchorId]),[
    ['results-table',true,'results-table'],['old-table',false,'old-table'],
    ['photo',true,'old-table'],['formula',false,'formula']
  ]);
  const tablePaper = { ...paper, doc:{ ...paper.doc, content:paper.doc.content.filter(node => node.type !== 'thesisEquation') } };
  const blocks = await thesisExportBlocks(tablePaper,'docx',() => null);
  assert.equal(blocks.filter(block => block.type==='table').length,2);
});

test('author tasks retain only material and confirmation requests and sort by impact level',()=>{
  const paper = newPaper();
  paper.doc.content = [thesisHeading(heading),thesisParagraph('测试设计。','p'), ...thesisModelBlocks([
    {id:'opt',type:'pending',category:'material',priority:'optional',label:'辅助照片'},
    {id:'term',type:'pending',category:'content',label:'术语不一致'},
    authorNote,
    {id:'confirm',type:'pending',category:'confirmation',priority:'recommended',label:'确认两批是否用相同测试环境'},
    {id:'citation',type:'pending',category:'evidence',label:'可从文献核对的背景'}
  ],[])];
  const groups = thesisAuthorTasks(thesisDocumentIndex(paper.doc).missing);
  assert.deepEqual(groups.map(({item,priority})=>[item.id,priority]),[
    ['runs','required'],['confirm','recommended'],['opt','optional']
  ]);
  assert.equal(groups[0].item.impact,'补齐测试章节的对比。');
});

test('partial evidence updates the same author task, and a supported write closes it',async()=>{
  const paper = newPaper();
  paper.doc.content = [thesisHeading(heading),thesisParagraph('本节计划执行两批测试。','result-p'),
    ...thesisModelBlocks([authorNote],[])];
  const original = thesisAuthorTasks(thesisDocumentIndex(paper.doc).missing);
  const change = ask => reviseWithThesisDialogue(paper,'补充测试记录。',[],ask,{
    plan:{action:'revise',destination:'manuscript',targets:[heading.id],blockIds:['result-p']}
  });
  const partial = await change(async(prompt,input) => {
    assert.match(prompt,/pendingUpdates/u);
    assert.equal(input.reviewItems[0].id,'runs');
    return {edits:[{op:'replace',target:'result-p',blocks:[{type:'paragraph',text:'第一批执行 10 次，通过 8 次。'}]}],
      pendingUpdates:[{id:'runs',remaining:'请提供第二批执行记录。'},{id:'invented',remaining:'其他内容'}]};
  });
  paper.doc = applyThesisEdits(paper.doc,paper.doc,partial.edits).doc;
  const current = thesisAuthorTasks(thesisDocumentIndex(paper.doc).missing);
  assert.equal(current.length,1);
  assert.equal(current[0].key,original[0].key);
  assert.equal(current[0].item.remaining,'请提供第二批执行记录。');
  const resolved = await change(async()=>({edits:[{op:'replace',target:'result-p',blocks:[
    {type:'paragraph',text:'第一批 8 次通过，第二批 10 次通过。'}]}],resolvedPendingIds:['runs']}));
  paper.doc = applyThesisEdits(paper.doc,paper.doc,resolved.edits).doc;
  assert.equal(thesisAuthorTasks(thesisDocumentIndex(paper.doc).missing).length,0);
});

test('completing a linked table closes the corresponding note without deleting unrelated evidence',async()=>{
  const paper = newPaper();
  paper.doc.content = [thesisHeading(heading),thesisParagraph('测试设计。','p'),
    ...thesisModelBlocks([authorNote],[]),
    thesisTable([['项目','结果'],['第一批','']],{thesisId:'table',taskKey:'test-records',missing:'补两批数据。'}),
    ...thesisModelBlocks([{id:'photo',type:'pending',category:'material',label:'现场照片',text:'提供实际原图。'}],[])];
  const result = await reviseWithThesisDialogue(paper,'根据记录补齐测试表。',[],async()=>({
    edits:[{op:'replace',target:'table',blocks:[{type:'table',caption:'测试对比',rows:[['批次','通过'],['第一批',8],['第二批',10]]}]}]
  }),{plan:{action:'revise',destination:'manuscript',targets:[heading.id],blockIds:['table']}});
  const written = applyThesisEdits(paper.doc,paper.doc,result.edits).doc;
  assert.deepEqual(thesisAuthorTasks(thesisDocumentIndex(written).missing).map(group => group.item.id),['photo']);
});

