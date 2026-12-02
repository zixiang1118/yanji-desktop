import assert from 'node:assert/strict';
import test from 'node:test';
import { createThesis, thesisHeading, thesisParagraph, thesisTable, thesisModelText } from '../public/thesis-document.js';
import { reviewThesisDraftIndependently } from '../public/thesis-draft-review.js';
import { sameThesisReviewConcern } from '../public/thesis-cross-review.js';

const chapter = (id,title) => thesisHeading({id,title,level:1,role:'other',numbered:true});
const p = (id,text) => thesisParagraph(text,id);
function manuscript(content,materials = []) {
  return {...createThesis({title:'城市骑行检测'},materials),doc:{type:'doc',content}};
}

test('offline review locates incompatible roles, metric denominators and implementation states across distant chapters',async () => {
  const contents = [
    chapter('method','方法'),p('protocol','测试集样本不参与训练与调参。'),
    p('def1','判定准确率为人工复核确认正确的未佩戴事件数占全部复核事件数之比。'),
    p('ui','本节所有界面功能、配色与交互细节均为拟采用方案。'),
    chapter('conclusion','结论'),p('select','普通文字。'.repeat(1800) + '所有候选配置在同一测试集上评估，满足约束者中 mAP@0.5 最高者入选。'),
    p('def2','未佩戴事件判定准确率按正确判定的未佩戴事件数占全部未佩戴事件数之比计算。'),
    p('claimed','本文设计并实现了一套路侧检测系统。')
  ];
  const paper = manuscript(contents);
  const result = await reviewThesisDraftIndependently(paper);
  assert.equal(result.doc,paper.doc);
  assert.match(result.summary,/本地跨章节检查/);
  assert.equal(result.findings.length,3);
  for (const [kind,id,otherId] of [['method','select','protocol'],['metric','def2','def1'],['status','claimed','ui']]) {
    const found = result.findings.find(f => f.reviewType === kind);
    assert.equal(found.targetId,id);
    assert.equal(found.relatedPassages[0].targetId,otherId);
    assert.ok(thesisModelText(contents.find(n => n.attrs.thesisId === id)).includes(found.quote));
  }
  paper.doc = manuscript([chapter('a','方法'),p('a1','测试集仅用于最终评估。'),chapter('b','讨论'),
    p('b1','不得在测试集上选择最优配置。所有配置用验证集完成选择。')]).doc;
  assert.deepEqual((await reviewThesisDraftIndependently(paper)).findings,[]);
});

test('a reviewer must quote actual passages in different sections or provide a verifiable source',async () => {
  const start = '系统实现状态至今待确认。', end = '我们已实现了这个系统。';
  const paper = manuscript([chapter('start','进度'),p('early',start),chapter('end','结语'),p('late',end)]);
  const modelFinding = {targetId:'late',quote:end,category:'consistency',reviewType:'status',issue:'项目进度表述冲突',
    recommendation:'取得运行记录后核对两处工作。',sourceRefs:[]};
  const result = await reviewThesisDraftIndependently(paper,{
    reviewAsk(prompt,input) {
      if (!prompt.includes('CROSS_CHAPTER_REVIEW')) return {findings:[]};
      assert.deepEqual(input.chapters.map(c=>c.id),['end','start']);
      return {findings:[
        {...modelFinding, relatedPassages:[{targetId:'late',quote:end}]},
        {...modelFinding, relatedPassages:[{targetId:'early',quote:'这条原文不存在'}]},
        {...modelFinding, relatedPassages:[{targetId:'early',quote:start}]}
      ]};
    },
    writeAsk:() => assert.fail('unconfirmed completion status must await evidence')
  });
  assert.equal(result.status,'partial');
  assert.equal(result.applied,0);
  assert.equal(result.findings[0].origin,'model');
  assert.deepEqual(result.findings[0].relatedPassages,[{targetId:'early',chapterId:'start',quote:start}]);
});

test('source review can repair a unique authored table cell using original text, even after the normal row preview',async () => {
  const claim = 'Lumen 数据集来自交通工具';
  const evidence = 'The Lumen dataset contains manufacturing equipment.';
  const rowRef = {id:'lumen',unit:'text',start:1,quote:evidence};
  const materials = [...Array.from({length:16},(_,i) => ({id:'extra'+i,kind:'reference',name:'其他参考资料',text:'一般资料'})),
    {id:'lumen',kind:'reference',name:'Lumen dataset',text:evidence}];
  const rows = [['数据集','候选来源','共同场景'],...Array.from({length:8},(_,i) => ['其他'+i,'普通','']),['Lumen 与 Acme',claim,'车辆监控']];
  const table = thesisTable(rows,{thesisId:'table',caption:'候选数据集'});
  table.content[0].content[9].content[1].content[0].content[0].marks = [{type:'bold'}];
  const paper = manuscript([chapter('a','相关研究'),p('source','本研究讨论 Lumen 数据集。'),chapter('b','数据资料'),table],materials);
  const result = await reviewThesisDraftIndependently(paper,{
    reviewAsk(prompt,input) {
      if (!prompt.includes('CROSS_CHAPTER_REVIEW')) return {findings:[]};
      assert.ok(input.passages.some(item => item.quote.includes(claim)));
      assert.ok(input.materials.find(m => m.id === 'lumen').passages.some(p => p.text === evidence));
      return {findings:[{targetId:'table',quote:claim,category:'citation',reviewType:'source',
        issue:'来源领域不一致。',recommendation:'依原文更正应用领域。',sourceRefs:[rowRef],relatedPassages:[]}]};
    },
    writeAsk:() => ({edits:[{targetId:'table',replacement:'Lumen 数据集来自制造业'}]})
  });
  assert.equal(result.applied,1);
  assert.equal(result.resolved,0);
  assert.equal(result.partiallyApplied,1);
  assert.equal(result.findings[0].status,'partial');
  assert.deepEqual(result.findings[0].cell,{row:10,column:2});
  assert.match(result.findings[0].remaining,/核对同一行其余列/);
  assert.match(result.summary,/1 处单元格已更新、所在行待复核，1 项待确认/);
  const updated = result.doc.content.at(-1);
  assert.equal(updated.content[0].content[0],table.content[0].content[0]);
  assert.equal(updated.content[0].content[9].content[1].content[0].content[0].text,'Lumen 数据集来自制造业');
  assert.deepEqual(updated.content[0].content[9].content[1].content[0].content[0].marks,[{type:'bold'}]);
  assert.match(thesisModelText(table),/来自交通工具/);
  assert.equal(thesisModelText(updated.content[0].content[9].content[2]),'车辆监控');
});

test('overlapping quotes across batches merge the same diagnosis but preserve independent concerns in the same sentence',async () => {
  const short = '设计并实现了一套管理系统';
  const full = '本文为现场检查设计并实现了一套管理系统，指标按事件数计算。';
  const early = '管理系统目前只完成了设计方案，程序实现状态还待确认。';
  const paper = manuscript([chapter('a','设计'),p('early',early),chapter('b','结论'),p('late',full)]);
  const issue = {targetId:'late',category:'consistency',quote:short,issue:'结论将系统表述为已实现，项目仅完成实现方案。',recommendation:'核对已完成的工作。',sourceRefs:[]};
  const result = await reviewThesisDraftIndependently(paper,{
    reviewAsk(prompt) {
      if (!prompt.includes('CROSS_CHAPTER_REVIEW')) return {findings:[issue]};
      return {findings:[{...issue,category:'evidence',reviewType:'status',quote:full,
        issue:'可运行代码尚待核对，整套系统的实现进度不明确。',relatedPassages:[{targetId:'early',quote:early}]}]};
    }
  });
  assert.equal(result.findings.filter(f=>f.targetId === 'late').length,1);
  assert.equal(result.findings[0].relatedPassages[0].targetId,'early');
  assert.equal(sameThesisReviewConcern(issue,{...issue,quote:full,issue:'评价指标的分母不一致。'}),false);
  const generic = {targetId:'t',category:'citation',quote:'LUMEN 和 NOVA 的数据集分类待核。'};
  assert.equal(sameThesisReviewConcern({...generic,issue:'LUMEN 的应用领域有误。'},{...generic,issue:'NOVA 的应用领域有误。'}),false);
});

test('duplicated table-cell phrases and header values stay open when their intended cell is ambiguous',async () => {
  const ref = {id:'source',kind:'reference',text:'资料记载实际为制造业。',name:'来源'};
  const table = thesisTable([['制造业','类别'],['交通','交通'],['工业','制造业']],{thesisId:'table',caption:'数据集类型'});
  const paper = manuscript([chapter('a','数据'),table],[ref]);
  const result = await reviewThesisDraftIndependently(paper,{
    reviewAsk:() => ({findings:['制造业','交通'].map(quote => ({targetId:'table',category:'citation',quote,issue:'待核',
      recommendation:'核对具体位置',sourceRefs:[{id:'source',unit:'text',start:1,quote:'实际为制造业'}]}))}),
    writeAsk:() => assert.fail('repeated cell or header must be checked by author')
  });
  assert.equal(result.findings.length,2);
  assert.equal(result.doc,paper.doc);
});
