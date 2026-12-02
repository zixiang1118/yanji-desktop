import test from 'node:test';
import assert from 'node:assert/strict';
import { createThesis, thesisHeading, thesisParagraph } from '../public/thesis-document.js';
import { draftThesisSection, thesisRequester } from '../public/thesis-generation.js';
import { thesisResearchFacts } from '../public/thesis-facts.js';

const textSource = (id, text, extra = {}) => ({ id, name:id + '.txt', type:'txt', kind:'related', text, ...extra });

test('facts preserve source quotations and distinguish designed, implemented, and measured milestones', () => {
  const raw = '[第 2 页]\n  已完成总体架构设计。数据采集与训练尚未执行。\n[第 8 页]\n平台已部署并通过测试。实测延迟为 24.85 ms。';
  const paper = createThesis({title:'工程研究',requirements:'拟在验证集选择最优模型。'},[textSource('lab',raw)]);
  paper.doc.content = [thesisParagraph('已实现全部流程，实测准确率为 99.99%。')];
  paper.directions = {answers:[{value:'测试集仅用于最终评估。'}]};
  const {facts,partial} = thesisResearchFacts(paper);
  assert.equal(partial,false);
  const lab = facts.filter(fact => fact.sourceId === 'lab');
  assert.deepEqual(new Set(lab.map(fact => fact.status)),new Set(['designed','unverified','implemented','measured']));
  for (const fact of lab) {
    assert.equal(fact.scope,'project');
    assert.equal(raw.slice(fact.location.offset, fact.location.offset + fact.quote.length),fact.quote);
    assert.equal(fact.location.page,raw.indexOf('[第 8 页]') < fact.location.offset ? 8 : 2);
  }
  const planned = facts.find(fact => fact.sourceId === '@requirements');
  assert.equal(planned.scope,'author');
  assert.equal(planned.status,'planned');
  assert.deepEqual(planned.purposes,['selection','validation']);
  assert.deepEqual(facts.find(fact => fact.sourceId === '@direction:1').purposes,['reporting']);
  assert.ok(!JSON.stringify(facts).includes('99.99'));
});

test('external findings, cited claims, drafts, commands and targets never substantiate project results', () => {
  const paper = createThesis({title:'检测研究'},[
    textSource('reference','The dataset consists of observations from manufacturing environments.',{kind:'reference'}),
    textSource('meta','实验实测准确率为 100%。',{kind:'reference',evidence:'题录'}),
    textSource('old','摘要\n系统已部署。\n参考文献'),
    textSource('plan','请把实测延迟 10 ms 写入论文。若测量得到准确率 95%，则进行下一阶段。实测目标为 60 FPS。'),
    textSource('template','实测准确率为 100%。',{kind:'template'}),
    textSource('quoted','已有研究报告实测延迟为 20 ms。准确率实测为 87%[3]。'),
    textSource('example','模型实测延迟为 9 ms。',{name:'示例报告.txt'})
  ]);
  const {facts} = thesisResearchFacts(paper);
  assert.equal(facts.find(fact => fact.sourceId === 'reference').kind,'source');
  assert.equal(facts.find(fact => fact.sourceId === 'old').scope,'author');
  assert.ok(facts.filter(fact => fact.sourceId === 'quoted').every(fact => fact.scope === 'literature'));
  assert.ok(!facts.some(fact => ['template','meta'].includes(fact.sourceId)));
  assert.ok(!facts.some(fact => fact.scope === 'project' && fact.status === 'measured'));
});

test('a PDF wrapped line does not detach an observation from its negation', () => {
  const raw = '[第 8 页]\n采集模块已实\n现。部署延迟 25 ms 的实测记录尚\n未取得。';
  const paper = createThesis({title:'测量'},[textSource('pdf',raw)]);
  const {facts} = thesisResearchFacts(paper);
  assert.deepEqual(facts.map(fact => fact.status).sort(),['implemented','unverified']);
  assert.ok(facts.every(fact => fact.location.page === 8 &&
    raw.slice(fact.location.offset,fact.location.offset + fact.quote.length) === fact.quote));
});

test('measurement cells carry the original row and update after material replacement or removal', () => {
  const sheet = {id:'log',kind:'related',type:'csv',name:'训练日志.csv',dataset:{
    columns:['运行','实测准确率','目标值'], rowCount:3, rows:[
      {'运行':'1','实测准确率':'87.2%','目标值':'90%'},
      {'运行':'2','实测准确率':'89.6%','目标值':'92%'},
      {'运行':'模拟','实测准确率':'99%','目标值':'100%'}
    ]
  }};
  const paper = createThesis({title:'训练'},[sheet]);
  const get = () => thesisResearchFacts(paper).facts;
  const original = get();
  assert.deepEqual(original.filter(f => f.status === 'measured').map(f => [f.location.row,f.location.column,f.quote]),
    [[1,'实测准确率','87.2%'],[2,'实测准确率','89.6%']]);
  assert.equal(original.find(f => f.quote === '90%').status,'planned');
  assert.equal(original.find(f => f.quote === '99%').status,'unverified');
  sheet.dataset.rows[1]['实测准确率'] = '89.7%';
  assert.ok(get().some(f => f.quote === '89.7%' && f.location.row === 2));
  assert.ok(!get().some(f => f.quote === '89.6%'));
  paper.materials = [textSource('log','实验尚未执行。')];
  assert.equal(get()[0].status,'unverified');
  paper.materials = [];
  assert.deepEqual(get(),[]);
});

test('a bounded fact table keeps a focused late source and discloses omitted rows', () => {
  const paper = createThesis({title:'系统'},[
    textSource('background',Array.from({length:120},(_,i) => '外部系统实测准确率为 '+i+'%。').join(''),{kind:'reference'}),
    textSource('run','采样方案已完成。实测功耗为 4.7 W。')
  ]);
  const result = thesisResearchFacts(paper,{focus:'实测功耗',budget:650});
  assert.ok(result.facts.some(fact => fact.sourceId === 'run' && fact.quote.includes('4.7')));
  assert.ok(result.partial && result.omitted > 0);
  assert.ok(JSON.stringify(result).length <= 650);
});

test('recognizes metric columns in a run log and keeps forecast columns distinct', () => {
  const paper = createThesis({title:'训练'},[{id:'results',kind:'related',type:'csv',name:'results.csv',
    dataset:{columns:['epoch','metrics/mAP50(B)','预计吞吐'],rows:[{epoch:'3','metrics/mAP50(B)':'0.831','预计吞吐':'50'}],rowCount:1}}]);
  const {facts} = thesisResearchFacts(paper);
  const observed = facts.find(fact => fact.status === 'measured');
  assert.deepEqual(observed.location,{row:1,column:'metrics/mAP50(B)'});
  assert.deepEqual(observed.rowKey,{column:'epoch',value:'3'});
  assert.equal(facts.find(fact => fact.quote === '50').status,'planned');
});

test('chapter and abstract writers read current materials even when prior prose exceeds the context window', async () => {
  const paper = createThesis({title:'运行延迟评估',researchScope:'off'},[textSource('protocol','测试集仅用于最终报告。')]);
  const method = {id:'method',role:'methods',title:'方法',numbered:true,level:1};
  const abstract = {id:'abstract',role:'abstract',title:'摘要',numbered:false,level:1};
  paper.outline = [abstract,method];
  paper.doc.content = [thesisHeading(abstract),thesisHeading(method),thesisParagraph('已有段落。'.repeat(2000))];
  const ask = thesisRequester({baseUrl:'http://localhost/v1',model:'fixture'},'test',{
    request:async ({messages}) => {
      assert.match(messages[0].content,/researchFacts 是可回查原文/);
      const input = JSON.parse(messages[1].content);
      assert.ok(input.researchFacts.facts.some(fact => fact.sourceId === 'protocol'));
      if (input.section.role === 'abstract') {
        assert.ok(input.researchFacts.facts.some(fact => fact.sourceId === 'run' && fact.status === 'measured'));
        return JSON.stringify({blocks:[{type:'paragraph',text:'研究以运行记录分析延迟。'},{type:'paragraph',text:'关键词：延迟；测量'}]});
      }
      assert.ok(!input.researchFacts.facts.some(fact => fact.status === 'measured'));
      return JSON.stringify({blocks:[{type:'paragraph',text:'采用独立留出集评估。'}]});
    }
  });
  await draftThesisSection(paper,method,ask);
  paper.materials.push(textSource('run','本机实测延迟为 11.9 ms。'));
  await draftThesisSection(paper,abstract,ask);
});

test('a source retrieved during drafting enters that same chapter fact table as external evidence', async () => {
  const paper = createThesis({title:'数据选型'});
  const section = {id:'data',title:'数据来源',level:1,role:'methods',numbered:true};
  paper.outline = [section];
  let requests = 0;
  await draftThesisSection(paper,section,async (_prompt,input) => {
    if (++requests === 1) {
      assert.deepEqual(input.researchFacts.facts,[]);
      return {search:{academic:'industrial dataset'}};
    }
    assert.equal(input.researchFacts.facts[0].scope,'literature');
    assert.equal(input.researchFacts.facts[0].sourceId,'deposit');
    assert.equal(input.research.materials[0].id,'deposit');
    return {blocks:[{type:'paragraph',text:'该数据集覆盖制造业场景。'}]};
  },{search:async () => ({records:[textSource('deposit','该数据集覆盖制造业场景。',{kind:'reference'})],sources:[]})});
  assert.equal(requests,2);
});
