import test from 'node:test';
import assert from 'node:assert/strict';
import { createThesis, thesisDocumentIndex, thesisHeading, thesisModelBlocks, thesisParagraph, thesisTableData, thesisTaskGroups } from '../public/thesis-document.js';
import { applyThesisEdits, draftThesisSection, illustrateThesisDraft, reviseWithThesisDialogue } from '../public/thesis-generation.js';

const section = {id:'results',title:'测试结果',role:'results',level:1};
const source = {
  id:'test-records',name:'演示模拟结果.csv',kind:'related',type:'csv',
  dataset:{columns:['功能','用例数','通过数','未通过数','通过率（%）'],rowCount:3,rows:[
    {'功能':'正常预约','用例数':10,'通过数':10,'未通过数':0,'通过率（%）':100},
    {'功能':'冲突拦截','用例数':10,'通过数':8,'未通过数':2,'通过率（%）':80},
    {'功能':'取消预约','用例数':10,'通过数':10,'未通过数':0,'通过率（%）':100}
  ]}
};
const pending = id => ({id,type:'pending',category:'material',taskKey:'test-outcomes',label:'功能测试执行结果',text:'上传三类功能用例的结果。'});
const draft = () => createThesis({title:'预约系统设计',student:'演示学生',researchScope:'off'},[source]);
const charts = content => content.filter(node=>node.type==='thesisFigure' && node.attrs.kind==='chart');
const testPlan = {action:'revise',destination:'manuscript',targets:[section.id],blockIds:['result-p']};
const receipt = {
  resolvedPendingIds:['task-one'],
  edits:[{op:'replace',target:'result-p',blocks:[
    {type:'paragraph',text:'30 条用例中通过 28 条，冲突拦截有 2 条失败。'},pending('echo')
  ]}]
};
function establishedPaper() {
  const paper = draft();
  paper.doc.content = [
    thesisHeading(section),thesisParagraph('已设计三类测试。','result-p'),
    ...thesisModelBlocks([pending('task-one'),pending('task-two')],paper.materials),
    thesisHeading({id:'discussion',title:'讨论',role:'discussion',level:1}),
    thesisParagraph('实验范围待后续明确。','discussion-p'),
    ...thesisModelBlocks([pending('task-three'),{id:'independent',type:'pending',category:'material',taskKey:'source-photo',label:'设备照片'}],paper.materials)
  ];
  return paper;
}

test('47 positions requesting one source are grouped as one author task',()=>{
  const paper = draft();
  paper.doc.content = [thesisHeading(section),thesisParagraph('请基于测试结果写入。'),
    ...thesisModelBlocks(Array.from({length:47},(_,index)=>{
      const { taskKey, ...legacy } = pending('row-'+index);
      return legacy;
    }),paper.materials)];
  const missing = thesisDocumentIndex(paper.doc,paper.materials).missing;
  assert.equal(missing.length,47);
  const groups = thesisTaskGroups(missing);
  assert.equal(groups.length,1);
  assert.equal(groups[0].locations.length,47);
});

test('writing new attachment evidence closes the same author request and plots the validated source columns',async()=>{
  const paper = establishedPaper();
  const result = await reviseWithThesisDialogue(paper,'按我上传的结果修改正文。',[source.id],async (prompt,input)=>{
    assert.ok(input.reviewItems.some(item=>item.id==='task-one'));
    assert.match(prompt,/resolvedPendingIds/);
    return receipt;
  },{plan:testPlan});
  const edited = applyThesisEdits(paper.doc,paper.doc,result.edits).doc;
  assert.deepEqual(thesisDocumentIndex(edited,paper.materials).missing.map(item=>item.id),['independent']);
  const [comparison] = charts(edited.content);
  assert.equal(comparison.attrs.datasetId,source.id);
  assert.equal(comparison.attrs.x,'功能');
  assert.equal(comparison.attrs.y,'通过率（%）');
  assert.equal(charts(edited.content).length,1);
});

test('a receipt alone or a concurrent edit to the supporting paragraph leaves open requests intact',async()=>{
  const paper = establishedPaper();
  const again = ask => reviseWithThesisDialogue(paper,'根据附件补充测试。',[source.id],ask,{plan:testPlan});
  const noWrite = await again(async()=>({resolvedPendingIds:['task-one'],edits:[]}));
  assert.equal(noWrite.edits.length,0);

  const proposed = await again(async()=>receipt);
  const changed = structuredClone(paper.doc);
  changed.content[1].content[0].text = '提交时另有手动编辑。';
  const merged = applyThesisEdits(changed,paper.doc,proposed.edits);
  assert.equal(merged.applied.length,0);
  assert.equal(thesisDocumentIndex(merged.doc,paper.materials).missing.length,4);
});

test('a results revision can request table-only and avoid adding a fallback chart',async()=>{
  const paper = establishedPaper();
  const result = await reviseWithThesisDialogue(paper,'只写表格。',[source.id],
    async()=>({...receipt,includeEvidenceChart:false}),{plan:testPlan});
  assert.equal(charts(result.edits.flatMap(edit=>edit.blocks)).length,0);
});

test('a draft keeps one copy of a workflow, redirects references and adds a data chart',async()=>{
  const paper = draft();
  const diagram = {nodes:['提交','审批','归档'],edges:[[0,1],[1,2]],layout:'horizontal'};
  const supplied = [
    {type:'paragraph',id:'text',text:'预约关系见 [[ref:duplicate]]。'},
    {type:'figure',id:'process',kind:'diagram',caption:'预约流程',diagram},
    {type:'figure',id:'duplicate',kind:'diagram',caption:'审批步骤',diagram:{...diagram,layout:'vertical'}},
    pending('one'),pending('two')
  ];
  const generated = await draftThesisSection(paper,section,async()=>({blocks:supplied}));
  assert.deepEqual(generated.blocks.filter(node=>node.type==='thesisFigure').map(node=>node.attrs.kind),['diagram','chart']);
  assert.equal(generated.blocks[0].content.find(node=>node.type==='thesisCrossref').attrs.targetId,'results-process');
  assert.equal(generated.blocks.filter(node=>node.type==='thesisPending').length,1);
  const noData = await draftThesisSection({...paper,materials:[]},section,async()=>({blocks:supplied}));
  assert.equal(charts(noData.blocks).length,0);
});

test('layer membership remains a structure figure when the model omits its layout field',async()=>{
  const paper = draft();
  paper.materials = [];
  const plan = {id:'design',title:'系统结构',role:'design',level:1};
  const result = await draftThesisSection(paper,plan,async()=>({
    blocks:[
      {type:'paragraph',text:'学生端与审批端共用预约服务。'},
      {id:'structure',type:'figure',kind:'diagram',caption:'系统分层',diagram:{
        nodes:['学生端','管理端','预约服务'],edges:[[0,2],[1,2]],
        groups:[{label:'界面',nodes:[0,1]},{label:'业务',nodes:[2]}]
      }}
    ]
  }));
  const figure = result.blocks.find(node=>node.type==='thesisFigure');
  assert.equal(figure.attrs.diagram.layout,'layered');
  assert.deepEqual(figure.attrs.diagram.groups.map(group=>group.label),['界面','业务']);
});

test('an unplanned native results table reads the original CSV and marks its displayed range',async()=>{
  const paper = draft();
  paper.info.requirements = '保留正文和表格，不要绘图。';
  paper.doc.content = [thesisHeading(section),thesisParagraph('下面按测试功能报告原始记录。','result-p')];
  const rows = Array.from({length:161},(_,index) => `用例 ${(index+1)},${index*3}`);
  const csv = new Blob(['功能,通过数\n',rows.join('\n')]);
  const writes = [];
  let planned;
  const options = {
    async readFile(id) { assert.equal(id,source.id); return csv; },
    async onPlan(plan) { planned = plan; },
    async onArtifact(artifact) { assert.ok(planned.includes(artifact.plan)); writes.push(artifact); }
  };
  const planner = async (prompt,input) => {
    assert.match(prompt,/YANJI_THESIS_DRAFT_FIGURES/);
    assert.deepEqual(input.allowed,{figures:false,charts:false,tables:true});
    return {figures:[]};
  };
  const result = await illustrateThesisDraft(paper,planner,options);
  assert.equal(result.tableCount,1);
  assert.equal(result.figureCount,0);
  const [write] = writes;
  assert.equal(write.after,'result-p');
  assert.equal(write.plan.kind,'table');
  assert.match(write.node.attrs.caption,/演示模拟结果\.csv，前 150\/161 条/);
  const table = thesisTableData(write.node);
  assert.equal(table.rowCount,150);
  assert.deepEqual(table.rows[149],{'功能':'用例 150','通过数':'447'});
  const repeated = await illustrateThesisDraft({...paper,doc:result.doc},planner,options);
  assert.equal(repeated.tableCount,0);
  assert.deepEqual(planned,[]);
  assert.equal(writes.length,1);
});

test('diagram failures are reported for item-only retry through the drawing model',async()=>{
  const paper = draft();
  paper.materials = [];
  paper.doc.content = [thesisHeading(section),thesisParagraph('结果和预约能力相关。','result-p')];
  const diagram = {kind:'diagram',caption:'预约设计',after:'result-p',fill:'用框表示预约能力'};
  const seen = [];
  const options = {
    async drawingAsk(prompt,input) {
      assert.match(prompt,/YANJI_THESIS_DRAW_SVG/);
      seen.push(input.caption);
      throw Object.assign(Error('绘图模型额度不足'),{status:429});
    }
  };
  const first = await illustrateThesisDraft(paper,async prompt=>{
    assert.match(prompt,/YANJI_THESIS_DRAFT_FIGURES/);
    return {figures:[diagram,{...diagram,caption:'写入设计'}]};
  },options);
  assert.deepEqual(seen,['预约设计']);
  assert.equal(first.skipped,2);
  assert.deepEqual(first.failures[0],{plan:diagram,reason:'绘图模型额度不足'});
  const retry = await illustrateThesisDraft(paper,()=>assert.fail('Retry must use the original plan.'),{
    ...options,only:[first.failures[1].plan]
  });
  assert.equal(retry.skipped,1);
  assert.deepEqual(seen,['预约设计','写入设计']);
});

test('prose-only drafting suppresses a model table and skips the full visual phase',async()=>{
  const paper = draft();
  paper.info.requirements = '只生成正文，不要图表。';
  paper.doc.content = [thesisHeading(section),thesisParagraph('预约测试正文。','result-p')];
  const generated = await draftThesisSection(paper,section,async()=>({blocks:[
    {type:'paragraph',text:'所得数据单独说明。'},
    {type:'table',caption:'测试情况',rows:[['类型','数量'],['预约',21]]},
    {type:'markdown',text:'| 类别 | 数据 |\n| --- | --- |\n| 预约 | 21 |'}
  ]}),{deferFigures:true});
  assert.deepEqual(generated.blocks.map(node=>node.type),['paragraph']);
  const visual = await illustrateThesisDraft(paper,()=>assert.fail('Visual planning is disabled.'));
  assert.equal(visual.count,0);
});

test('table-only section output is repaired unless the author explicitly wants tables only',async()=>{
  const paper = draft();
  const table = {type:'table',caption:'术语',rows:[['术语','解释'],['预约','预留时段']]};
  let calls = 0;
  const write = async () => ({blocks:++calls === 1 ? [table] : [{type:'paragraph',text:'预约指预先分配时段。'},table]});
  const result = await draftThesisSection(paper,section,write,{deferFigures:true});
  assert.deepEqual(result.blocks.map(block=>block.type),['paragraph','thesisTable']);
  calls = 0;
  const tabular = await draftThesisSection(paper,section,write,{deferFigures:true,request:'只写表格'});
  assert.deepEqual(tabular.blocks.map(block=>block.type),['thesisTable']);
});

test('initial draft sections with only open tasks need repair before they can be saved',async()=>{
  const paper = draft();
  const outstanding = { blocks:[pending('results-needed')] };
  const repaired = await draftThesisSection(paper,section,async(prompt,input)=>{
    if (!input.previousOutput) return outstanding;
    assert.deepEqual(input.previousOutput,outstanding);
    assert.match(prompt,/根据已有资料/);
    return { blocks:['已定义正常预约、冲突拦截和取消预约三类用例。',...outstanding.blocks] };
  },{deferFigures:true});
  assert.deepEqual(repaired.blocks.map(block=>block.type),['paragraph','thesisPending']);

  await assert.rejects(draftThesisSection(paper,section,async()=>outstanding,{deferFigures:true}),{
    name:'ThesisModelOutputError', message:'本节只有待补事项，缺少正文。'
  });
});

test('a confirmed diagram still renders if the drawing service is unavailable',async()=>{
  const paper = draft();
  paper.materials = [];
  paper.doc.content = [thesisHeading(section),thesisParagraph('先受理申请，再核验时段。','p')];
  const plan = {after:'p',kind:'diagram',caption:'预约步骤',fill:'受理后核验',diagram:{nodes:['受理','核验'],edges:[[0,1]]}};
  const result = await illustrateThesisDraft(paper,async()=>({figures:[plan]}),{
    drawingAsk:async()=>{throw Object.assign(Error('Unavailable'),{status:503});}
  });
  assert.equal(result.figureCount,1);
  assert.equal(result.skipped,0);
  assert.deepEqual(result.doc.content.at(-1).attrs.diagram,plan.diagram);
});

test('the writer binds CSV result tables to the original file and keeps their paragraph references',async()=>{
  const paper = draft();
  const csv = new Blob(['功能,通过数\n正常预约,12\n冲突拦截,6']);
  const options = { deferFigures:true,readFile:async id => { assert.equal(id,source.id); return csv; } };
  const unrelated = { id:'terms',type:'table',caption:'术语定义',rows:[['术语','解释'],['预约','预留时段']] };
  const explicit = { id:'result-table',type:'table',caption:'测试记录',datasetId:source.id,columns:['功能','通过数'] };
  const mismatched = { id:'result-table',type:'table',caption:'测试记录',rows:[['功能','通过数'],['正常预约','999']] };
  for (const table of [explicit,mismatched]) {
    const result = await draftThesisSection(paper,section,async prompt => {
      assert.match(prompt,/真实 CSV 资料 ID/);
      return { blocks:[{type:'paragraph',text:'通过数见 [[ref:result-table]]。'},table,unrelated] };
    },options);
    const [paragraph,compiled,kept] = result.blocks;
    assert.equal(paragraph.content.find(node=>node.type==='thesisCrossref').attrs.targetId,compiled.attrs.thesisId);
    assert.deepEqual(thesisTableData(compiled).rows,[{'功能':'正常预约','通过数':'12'},{'功能':'冲突拦截','通过数':'6'}]);
    assert.match(compiled.attrs.caption,/来源：演示模拟结果\.csv/);
    assert.deepEqual(thesisTableData(kept).rows,[{'术语':'预约','解释':'预留时段'}]);
  }
});

