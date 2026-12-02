import test from 'node:test';
import assert from 'node:assert/strict';
import { blockId, createThesis, thesisBodyEnd, thesisDocumentIndex, thesisHeading, thesisModelBlocks, thesisParagraph } from '../public/thesis-document.js';
import { applyThesisEdits, draftThesisSection, failedThesisRequest, planThesisDirections, planThesisDraft, reviseWithThesisDialogue, thesisContinuationPlan, thesisRequester, thesisSkills } from '../public/thesis-generation.js';
import { thesisTableLayout } from '../public/thesis-table-layout.js';
import { thesisDiagramSvg } from '../public/thesis-diagram-svg.js';

test('drafts keep useful planned figures while ignoring unavailable data and duplicated graphics', async () => {
  const records = { id:'runs',kind:'related',type:'csv',dataset:{ columns:['批次','耗时（ms）'], rowCount:2,
    rows:[{ 批次:'1','耗时（ms）':'25' },{ 批次:'2','耗时（ms）':'31' }] } };
  const paper = createThesis({ title:'系统验证' },[records]);
  const diagram = { kind:'diagram',caption:'验证系统组件',diagram:{
    nodes:['采集','计算','记录'], edges:[], layout:'layered',
    groups:[{ label:'采集层', nodes:[0] },{ label:'处理层', nodes:[1,2] }]
  } };
  const chart = { kind:'chart',caption:'分批耗时',datasetId:'runs',x:'批次',y:'耗时（ms）',chartType:'line' };
  const outline = await planThesisDraft(paper,async () => ({ sections:[
    { id:'abstract',title:'摘要',role:'abstract',figures:[diagram] },
    { id:'method',title:'方法',role:'methods',figures:[diagram] },
    { id:'result',title:'结果',role:'results',figures:[chart,{ ...chart,datasetId:'invented' }] }
  ] }));
  assert.equal(outline[0].figures,undefined);
  const methodSection = outline.find(section => section.id === 'method');
  const resultSection = outline.find(section => section.id === 'result');
  assert.equal(resultSection.figures.length,1);
  const method = await draftThesisSection(paper,methodSection,async prompt => {
    assert.match(prompt,/Nature 科研绘图/);
    assert.doesNotMatch(prompt,/Nature 统计报告审查/);
    return { blocks:[{ id:'text',type:'paragraph',text:'验证系统组件见 [[ref:planned-figure-1]]。' }] };
  });
  assert.equal(method.blocks[1].type,'thesisFigure');
  assert.equal(method.blocks[1].attrs.thesisId,'method-planned-figure-1');
  assert.equal(method.blocks[0].content.find(node => node.type === 'thesisCrossref').attrs.targetId,method.blocks[1].attrs.thesisId);
  assert.equal(method.blocks[1].attrs.diagram.groups[1].label,'处理层');
  const result = await draftThesisSection(paper,resultSection,async prompt => {
    assert.match(prompt,/Nature 科研绘图/);
    assert.match(prompt,/Nature 统计报告审查/);
    assert.match(prompt,/Nature 论文写作/);
    return { blocks:[{ ...chart,type:'figure',id:'drawn',caption:'实测耗时' }] };
  });
  assert.equal(result.blocks.length,1);
  assert.equal(result.blocks[0].attrs.datasetId,'runs');
});

test('model Markdown tables retain actual values and gain the shared table layout', () => {
  const content = thesisModelBlocks('正文说明。\n表2.1 响应耗时\n| 环节 | 平均值（ms） | 说明 |\n| --- | ---: | --- |\n| 解析 | 18.25 | 固定输入 |\n| 存储 | 1,025.6 | 测试样本 |',[]);
  assert.deepEqual(content.map(node=>node.type),['paragraph','thesisTable']);
  assert.equal(content[1].attrs.caption,'响应耗时');
  const rows = content[1].content[0].content.map(row => row.content.map(cell => cell.content[0].content[0].text));
  assert.deepEqual(rows.map(row=>row[1]),['平均值（ms）','18.25','1,025.6']);
  assert.deepEqual(thesisTableLayout(rows).alignments,['left','right','left']);
});

test('outline and chapter generation repair invalid characters and apply only catalogued Skills', async () => {
  const paper = createThesis({ title:'系统性能评估' });
  let outlineRequests = 0, chapterRequests = 0;
  const outline = await planThesisDraft(paper, async (prompt, data) => {
    outlineRequests++;
    assert.match(prompt, /Academic Paper/);
    assert.match(prompt, /要回答的问题、承接前文的关系和可用的依据/);
    assert.ok(data.skillCatalog.some(skill => skill.id === 'statistical-analysis'));
    assert.ok(data.skillCatalog.some(skill => skill.id === 'nature-figure'));
    return { sections:[
      { id:'intro', title:outlineRequests === 1 ? '系统�评估' : '系统评估', role:'introduction', skillIds:['statistical-analysis','unavailable-skill'] },
      { id:'refs', title:'参考文献', role:'other' }
    ] };
  });
  assert.equal(outlineRequests,2);
  assert.deepEqual(outline.map(section => section.id),['abstract-zh','abstract-en','intro']);
  const chapter = await draftThesisSection(paper, outline.at(-1), async prompt => {
    chapterRequests++;
    assert.match(prompt,/样本范围、指标口径和对照条件/);
    assert.match(prompt,/Academic Paper/);
    assert.doesNotMatch(prompt,/Nature 科研绘图|用柱状图/);
    assert.doesNotMatch(prompt,/unavailable-skill/);
    return { blocks:[{ type:'paragraph',text:chapterRequests === 1 ? '\uD801不完整的输出。' : '测量范围以原始样本为准。' }] };
  });
  assert.equal(chapterRequests,2);
  assert.equal(chapter.blocks[0].content[0].text,'测量范围以原始样本为准。');
  assert.ok(chapter.skills.some(skill => skill.id === 'academic-paper'));
});

const doc = (...content) => ({ type: 'doc', content });
const heading = (id, title) => thesisHeading({ id, title, level: 1, role: 'other', numbered: true });

test('the manuscript body boundary recognises legacy headings but ignores mentions inside body paragraphs', () => {
  const text = thesisParagraph('这一段介绍参考文献的选择。');
  for (const title of ['参考文献', '9.参考文献', '第九章 参考文献', 'References', '附录 A 用例']) {
    assert.equal(thesisBodyEnd(doc(heading('intro', '引言'), text, heading('tail', title))), 2);
  }
  assert.equal(thesisBodyEnd(doc(heading('intro', '引言'), text)), 2);
});

test('continuation normalisation rejects back matter and reuses an exact existing body heading', () => {
  const paper = createThesis({ title:'评估研究' });
  paper.doc = doc(heading('intro', '评估实现'), heading('results', '实验结果'), heading('refs', '参考文献'));
  assert.equal(thesisContinuationPlan(paper, { after:'refs', sections:[{ title:'补充分析' }] }), null);
  assert.equal(thesisContinuationPlan(paper, { after:'', sections:[{ existingId:'refs' }] }), null);
  assert.equal(thesisContinuationPlan(paper, { after:'', sections:[{ title:'补充分析' }] }), null);
  const plan = thesisContinuationPlan(paper, { after:'intro', sections:[{ title:'实验结果', level:1 }] });
  assert.deepEqual(plan.sections.map(({ id, existing }) => ({ id, existing })), [{ id:'results', existing:true }]);
});

test('a chapter-only move preserves its complete contents and needs no prose-edit call', async () => {
  const paper = createThesis({ title:'实验报告' });
  const refs = heading('refs', '参考文献');
  const entry = thesisParagraph('已有的真实文献条目。', 'entry');
  paper.doc = doc(heading('intro', '引言'), refs, entry, heading('end', '结论'));
  let requests = 0;
  const result = await reviseWithThesisDialogue(paper, '把参考文献挪到结论后面即可', [], async prompt => {
    requests++;
    assert.match(prompt, /\[YANJI_THESIS_CHANGE_PLAN\]/);
    return { action:'revise', destination:'manuscript', chapterMoves:[{ chapterId:'refs', anchorId:'end', position:'after' }] };
  });
  assert.equal(requests, 1);
  assert.deepEqual(result.edits, []);
  assert.deepEqual(result.reordered.doc.content.map(blockId), ['intro','end','refs','entry']);
  assert.equal(result.reordered.doc.content.at(-1), entry);
  assert.equal(paper.doc.content[1], refs);
});

test('a direction round preserves recommendations and skips previous choices and invalid options', async () => {
  const paper = createThesis({ title:'校园互助平台' });
  paper.directions = { answers:[{ key:'scope', title:'研究范围', value:'校园内' }] };
  const questions = await planThesisDirections(paper, async (prompt, data) => {
    assert.match(prompt, /依赖关系/);
    assert.equal(data.confirmedDirections[0].value, '校园内');
    return { questions:[
      { key:'scope', title:'再确认范围', options:['校内', '校外'] },
      { key:'focus', title:'论文主线', prompt:'不同主线会改变章节比重。', options:['系统实现', '系统实现', { label:'使用效果', description:'重点讨论验证方式' }], recommended:2 },
      { key:'method', title:'测试方案', options:['先写实验设计', '先做对比测试'] },
    ] };
  }, 1);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].title, '论文主线');
  assert.equal(questions[0].options[questions[0].recommended].label, '使用效果');
});

test('confirmed direction choices are included in both outline and chapter requests', async () => {
  const paper = createThesis({ title:'校园互助平台' });
  const answer = { title:'验证方法', value:'用例测试' };
  paper.directions = { answers:[{ key:'test', ...answer }] };
  const outline = await planThesisDraft(paper, async (_prompt, data) => {
    assert.deepEqual(data.confirmedDirections, [answer]);
    return { sections:[{ id:'tests', title:'系统测试', role:'results', level:1, numbered:true }] };
  });
  await draftThesisSection(paper, outline.find(section => section.id === 'tests'), async (_prompt, data) => {
    assert.deepEqual(data.confirmedDirections, [answer]);
    return { blocks:[{ id:'p', type:'paragraph', text:'测试待完成。' }] };
  });
});

test('a reply-only rewrite uses the supplied text without editing or searching just because it names a provider', async () => {
  const paper = createThesis({ title:'实验报告' });
  paper.messages = [{ role:'user', text:'这段原文提到了 arXiv，等下按原意改写。' }];
  const completed = await reviseWithThesisDialogue(paper, '把刚才那段发我一个更简短的版本。', [], async (prompt, data) => {
    assert.match(data.history[0].text, /arXiv/);
    if (prompt.includes('CHANGE_PLAN')) return { action:'polish', destination:'reply', search:null };
    assert.match(prompt, /\[YANJI_THESIS_EXCERPT\]/);
    return { reply:'我们通过 arXiv 查阅了相关资料。' };
  }, { search:async () => assert.fail('应由模型计划决定是否检索') });
  assert.equal(completed.reply, '我们通过 arXiv 查阅了相关资料。');
  assert.deepEqual(completed.edits, []);
  assert.equal(completed.skills[0].id, 'scientific-writing');
});

test('a planned manuscript revision with an empty edit list is marked as an attempted edit', async () => {
  const paper = createThesis({ title:'实验报告' });
  paper.doc = doc(heading('intro', '绪论'), thesisParagraph('原文', 'p'));
  const result = await reviseWithThesisDialogue(paper, '修改绪论', [], async system => system.includes('CHANGE_PLAN')
    ? { targets:['intro'], action:'revise', destination:'manuscript' }
    : { edits:[], reply:'已修改绪论。' });
  assert.equal(result.attemptedEdit, true);
  assert.deepEqual(result.edits, []);
});

test('an object keeps its references when moved to a differently numbered chapter', () => {
  const materials = [{ id: 'ref', name: '来源.pdf', kind: 'reference', pages: 9 }];
  const [figure, paragraph] = thesisModelBlocks([
    { id: 'chart', type: 'figure', kind: 'chart', caption: '验证结果', missing: '待上传实测数据' },
    { id: 'body', type: 'paragraph', text: '见[[ref:chart]]，参考[[cite:ref@4]]或[[cite:nonexistent]]。' }
  ], materials);
  const first = heading('intro', '绪论'), second = heading('result', '验证');
  const before = thesisDocumentIndex(doc(first, second, figure, paragraph), materials);
  const after = thesisDocumentIndex(doc(second, figure, paragraph, first), materials);
  assert.equal(before.labels.get('chart').label, '图 2-1');
  assert.equal(after.labels.get('chart').label, '图 1-1');
  assert.equal(paragraph.content.find(node => node.type === 'thesisCrossref').attrs.targetId, 'chart');
  assert.equal(paragraph.content.find(node => node.type === 'thesisCitation').attrs.page, 4);
  assert.equal(after.cited.size, 1);
  assert.equal(after.missing.filter(item => item.id === 'chart').length, 1);
  assert.ok(thesisDocumentIndex(doc(first, paragraph), materials).missing.some(item => item.label.includes('交叉引用')));
});

test('a late dialogue update preserves a manually edited block and still applies other edits', () => {
  const base = doc(thesisParagraph('原来的方法', 'method'), thesisParagraph('待补结果', 'result'));
  const current = doc(thesisParagraph('手动方法', 'method'), base.content[1]);
  const edits = [
    { op: 'replace', target: 'method', blocks: [thesisParagraph('生成的方法')] },
    { op: 'insertAfter', target: 'method', blocks: [thesisParagraph('根据旧段落扩写的方法')] },
    { op: 'replace', target: 'result', blocks: [thesisParagraph('新填入的实际结果')] }
  ];
  const applied = applyThesisEdits(current, base, edits);
  assert.deepEqual(applied.applied, ['result']);
  assert.deepEqual(applied.conflicts.map(edit => edit.op), ['replace', 'insertAfter']);
  assert.deepEqual(applied.doc.content.map(blockId), ['method', 'result']);
  assert.equal(applied.doc.content[0].content[0].text, '手动方法');
});

test('a figure cannot complete an abstract, and a missing summary and keywords are repaired', async () => {
  const paper = createThesis({ title: '毕业设计题目', student: '学生' });
  paper.materials = [{ id: 'data', name: '实测.csv', type: 'csv', kind: 'related', dataset: { columns: ['用例', '通过数'], rows: [{ 用例: '发布', 通过数: '8' }], rowCount: 1 } }];
  const outline = { id: 'abstract', title: '中文摘要', role: 'abstract' };
  const repairs = [];
  const result = await draftThesisSection(paper, outline, async (system, data) => {
    assert.match(system, /科学写作.*稿件自查/);
    assert.equal(data.materials[0].rowCount, 1);
    if (!data.previousOutput) return { blocks: [{ id:'chart',type:'figure',kind:'chart',datasetId:'data',x:'不存在',y:'通过数' }] };
    return { blocks:[{ type:'paragraph',text:'本文根据原始记录分析发布验证用例。' },{ type:'paragraph',text:'关键词：发布验证；用例' }] };
  }, { onRepair:message => repairs.push(message) });
  assert.equal(repairs.length,1);
  assert.equal(result.blocks.length,2);
  assert.deepEqual(result.blocks[1].content,[{type:'text',text:'关键词：',marks:[{type:'bold'}]},{type:'text',text:'发布验证；用例'}]);
  const polish = thesisSkills('results', 'polish');
  assert.deepEqual(polish.skills.map(skill => skill.id), ['scientific-writing', 'academic-paper', 'nature-polishing']);
  assert.doesNotMatch(polish.instruction, /类别比较用柱状图/);
  assert.ok(!thesisSkills('results', 'citations').skills.some(skill => skill.id === 'academic-paper'));
});

test('bilingual abstracts receive evidence from early body sections and the companion abstract', async () => {
  const paper = createThesis({ title:'批次发布验证' });
  const head = (id, title, role) => thesisHeading({ id, title, role, level:1, numbered:role !== 'abstract' });
  paper.doc.content = [
    head('summary','摘要','abstract'),
    thesisParagraph('已有中文摘要。'),
    head('english','Abstract','abstract'),
    thesisParagraph('旧英文摘要。'),
    head('intro','研究目的','introduction'),
    thesisParagraph('验证批次发布是否达到预定稳定性。'),
    head('method','方法','methods'),
    thesisParagraph('每批固定输入和硬件条件。'),
    head('result','结果','results'),
    ...thesisModelBlocks([{ type:'table', caption:'实测结果', rows:[['用例','通过数'],['发布','8']] }],[]),
    head('conclusion','结论','conclusion'),
    thesisParagraph('讨论仅适用于验证条件。'.repeat(550)),
    head('references','参考文献','other'),
    thesisParagraph('单独的参考文献表。')
  ];
  const section = { id:'english', title:'Abstract', role:'abstract' };
  const result = await draftThesisSection(paper, section, async (prompt, data) => {
    assert.match(prompt, /Academic Paper/);
    assert.match(prompt, /中英文的术语、数值、单位和结论范围/);
    assert.deepEqual(data.abstractEvidence.map(item => item.role), ['introduction','methods','results','conclusion']);
    assert.match(data.abstractEvidence[0].text, /预定稳定性/);
    assert.match(data.abstractEvidence[1].text, /固定输入和硬件条件/);
    assert.match(data.abstractEvidence[2].text, /发布 \| 8/);
    assert.ok(data.abstractEvidence[3].partial);
    assert.match(data.companionAbstract.text, /已有中文摘要/);
    return { blocks:[{ type:'paragraph',text:'The study evaluates the stability of batch releases.' },{ type:'paragraph',text:'Keywords: batch release; stability' }] };
  });
  assert.ok(result.skills.some(skill => skill.id === 'academic-paper'));
});

test('planning repairs missing or duplicate abstracts and accepts an explicit language requirement', async () => {
  const paper = createThesis({ title:'图书馆访问研究', requirements:'按学校要求只写中文摘要。' });
  const sections = [
    { id:'intro',title:'访问记录',role:'introduction' },
    { id:'summary',title:'Abstract',role:'other',level:2 },
    { id:'duplicate',title:'英文摘要',role:'abstract' }
  ];
  const plan = override => planThesisDraft(paper, async () => ({ sections, abstractOverride:override }));
  const defaults = await plan({ languages:[],quote:'不存在的免写摘要要求' });
  assert.deepEqual(defaults.map(item => [item.title,item.level,item.numbered]),[['摘要',1,false],['Abstract',1,false],['访问记录',1,true]]);
  assert.equal(defaults[1].id,'summary');
  const onlyZh = await plan({ languages:['zh'],quote:'只写中文摘要' });
  assert.deepEqual(onlyZh.map(item => item.title),['摘要','访问记录']);
});

test('empty or wrong-language English abstract prose cannot complete the section', async () => {
  const paper = createThesis({ title:'院藏检索' });
  const section = { id:'en',title:'Abstract',role:'abstract' };
  for (const body of ['Abstract', '研究考察馆藏元数据及其关联因素。']) {
    await assert.rejects(draftThesisSection(paper,section,async () => ({ blocks:[
      { type:'paragraph',text:body },{ type:'paragraph',text:'Keywords: metadata; retrieval' }
    ] })),/摘要正文或关键词不完整/);
  }
});

test('figure layout preserves layers and supports hub and feedback diagrams without altering legacy figures', () => {
  const diagram = (layout, groups) => thesisModelBlocks([{
    type:'figure', kind:'diagram', diagram:{ nodes:['界面','','服务','数据'], edges:[[0,2],[2,3],[3,0]], layout, groups }
  }],[])[0].attrs.diagram;
  const layered = diagram('layered', [
    { label:'业务与展示层', nodes:[0,1,2] },
    { label:'数据层', nodes:[2,3,7] }
  ]);
  assert.deepEqual(layered.groups, [
    { label:'业务与展示层', nodes:[0,1] }, { label:'数据层', nodes:[2] }
  ]);
  assert.deepEqual(layered.edges, [[0,1],[1,2],[2,0]]);
  const svg = thesisDiagramSvg(layered);
  assert.match(svg,/diagram-layer-1/);
  assert.match(svg,/业务与展示层/);
  assert.match(svg,/数据层/);
  const flow = thesisDiagramSvg(diagram('horizontal'));
  const hub = thesisDiagramSvg(diagram('radial'));
  const loop = thesisDiagramSvg(diagram('cycle'));
  assert.doesNotMatch(flow,/diagram-layer/);
  assert.notEqual(hub,flow);
  assert.notEqual(loop,hub);
  assert.match(flow,/marker-end/);
  assert.match(loop,/marker-end/);
});

test('Nature writing follows the section, and a polish job avoids statistical and figure rules', () => {
  const ids = (role, action, requested, context) => thesisSkills(role,action,requested,context).skills.map(skill => skill.id);
  const proposed = ['nature-figure','nature-statistics','nature-writing','nature-polishing'];
  assert.deepEqual(ids('results','polish',proposed,{ figure:true, quantitative:true }),
    ['scientific-writing','academic-paper','nature-polishing']);
  assert.deepEqual(ids('results','draft').filter(id => id.startsWith('nature-')), ['nature-writing']);
  assert.deepEqual(ids('discussion','revise',[]).filter(id => id.startsWith('nature-')), []);
  assert.deepEqual(ids('discussion','revise',['nature-writing']).filter(id => id.startsWith('nature-')), ['nature-writing']);
  assert.deepEqual(ids('abstract','draft',proposed,{ figure:true, quantitative:true }).filter(id => id.startsWith('nature-')), []);
  assert.deepEqual(ids('methods','citations',proposed).filter(id => id.startsWith('nature-')), []);
});

test('compatible manuscript content is written by data shape across model formats', () => {
  const blocks = thesisModelBlocks([
    '提交后进行独立复核。',
    { type:'reviewCallout', content:[{ type:'text', text:'保留原始记录。' }] },
    { type:'comparisonMatrix', rows:[['版本','用时'],['改进版',18]] },
    { type:'displayFormula', latex:'s = a + b' },
    { type:'flowDiagram', diagram:{ nodes:['准备','记录'], edges:[[0,1]] } }
  ], []);
  assert.deepEqual(blocks.map(block => block.type), ['paragraph','paragraph','thesisTable','thesisEquation','thesisFigure']);
  assert.equal(blocks[2].content[0].content[1].content[1].content[0].content[0].text, '18');
  assert.equal(blocks[3].attrs.latex, 's = a + b');
  assert.deepEqual(blocks[4].attrs.diagram.edges, [[0,1]]);
  assert.throws(() => thesisModelBlocks([
    { type:'distributionChart', text:'分布图', quartiles:[4, 10, 17] }
  ], []), error => /distributionChart/.test(error.detail));
});

test('chapter generation converts an incompatible payload using its original evidence', async () => {
  const paper = createThesis({ title:'方法评估' });
  const section = { id:'analysis', title:'数据分析', role:'results' };
  const previousOutput = { blocks:[{ id:'trend', type:'rangePlot', percentiles:[4, 17] }] };
  const repairs = [];
  const result = await draftThesisSection(paper, section, async (prompt, data) => {
    if (!data.previousOutput) return previousOutput;
    assert.match(prompt, /rangePlot/);
    assert.deepEqual(data.previousOutput, previousOutput);
    return { blocks:[{ id:'trend', type:'table', rows:[['下界','上界'],[4,17]] }] };
  }, { onRepair:detail => repairs.push(detail) });
  assert.equal(repairs.length, 1);
  assert.match(repairs[0], /rangePlot/);
  assert.equal(result.blocks[0].type, 'thesisTable');
  assert.equal(blockId(result.blocks[0]), 'analysis-trend');
});

const recoveryPaper = { info: { title: '校园失物招领系统' }, materials: [] };
const fixtureModel = { baseUrl: 'http://127.0.0.1:9919/v1', model: 'fixture' };
const outlineJson = JSON.stringify({ sections: [{ id: 'intro', title: '绪论', role: 'introduction', level: 1, numbered: true }] });
const completion = (finish_reason, content) => Response.json({ choices: [{ index: 0, finish_reason, message: { role: 'assistant', content } }] });

test('the thesis model retries broken JSON even when the provider reports a normal finish', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => completion('stop', ++calls === 1 ? '{"sections":[' : outlineJson));
  const ask = thesisRequester(fixtureModel, 'fixture-token');
  assert.equal((await planThesisDraft(recoveryPaper, ask)).at(-1).title, '绪论');
  assert.equal(calls, 2);
});

test('an unambiguous JSON code fence can be read around surrounding text', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return completion('stop', '以下是论文目录。\n```json\n' + outlineJson + '\n```\n目录拟定完成。');
  });
  assert.equal((await planThesisDraft(recoveryPaper, thesisRequester(fixtureModel, 'fixture-token'))).at(-1).id, 'intro');
  assert.equal(calls, 1);
});

test('a legacy retry recovers the original request and trusts only a matching checkpoint', () => {
  const paper = createThesis({ title:'校园检索系统' });
  const request = '重新生成初稿，保留目前的写作方向。';
  paper.messages = [
    { role:'user', text:request },
    { role:'assistant', text:'模型未返回完整的文稿数据', error:true },
    { role:'user', text:'重试' },
    { role:'assistant', text:'模型返回的修改位置无效', error:true }
  ];
  assert.deepEqual(failedThesisRequest(paper), { question:request, regenerating:false, continuing:false, sourceIds:[] });
  paper.pendingRegeneration = { question:request };
  assert.equal(failedThesisRequest(paper).regenerating, true);
  paper.messages.push({ role:'assistant', text:'当前文稿已保存。' });
  assert.equal(failedThesisRequest(paper), null);
});

for (const partial of ['', '{"sections":[{"id":"intro"']) {
  test(`a saved thesis can recover its outline after ${partial ? 'partial JSON' : 'a truncation before any JSON'}`, async t => {
    const limits = [];
    let retries = 0;
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
      const { max_tokens } = JSON.parse(init.body);
      limits.push(max_tokens);
      return max_tokens >= 4000 ? completion('stop', outlineJson) : completion('length', partial);
    });
    const ask = thesisRequester(fixtureModel, 'fixture-token', { onRetry: () => retries++ });
    const result = await planThesisDraft(recoveryPaper, ask);
    assert.equal(result.at(-1).title, '绪论');
    assert.equal(retries, 1);
    assert.equal(limits.length, 2);
    assert.equal(limits[0], undefined);
    assert.ok(limits[1] >= 4000);
  });
}

test('a compatible endpoint can reject an increased budget and recover with its native default', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (requests.length === 1) return completion('length', '');
    if (body.max_tokens !== undefined) return Response.json({ error: { message: 'maximum max_tokens exceeded' } }, { status: 400 });
    return completion('stop', outlineJson);
  });
  const ask = thesisRequester({ ...fixtureModel, reasoningEffort:'high' }, 'fixture-token');
  const outline = await planThesisDraft(recoveryPaper, ask);
  assert.equal(outline.at(-1).id, 'intro');
  assert.equal(requests.length, 3);
  assert.ok(requests.every(body => body.thinking === undefined && body.reasoning_effort === 'high'));
  assert.equal(requests[2].max_tokens, undefined);
  assert.match(requests[2].messages[0].content, /原定任务和篇幅/);
});

test('official Flash keeps the supported budget and maximum reasoning on format and length recovery', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body));
    if (requests.length === 1) return completion('stop', '{"sections":[');
    if (requests.length === 3) return completion('length', '');
    return completion('stop', outlineJson);
  });
  const ask = thesisRequester({ baseUrl:'https://api.deepseek.com/v1', model:'deepseek-flash', reasoningEffort:'max' }, 'fixture-token');
  for (let i = 0; i < 2; i++) assert.equal((await planThesisDraft(recoveryPaper, ask)).at(-1).id, 'intro');
  assert.equal(requests.length, 4);
  for (const body of requests) {
    assert.equal(body.max_tokens, 393216);
    assert.equal(body.thinking.type, 'enabled');
    assert.equal(body.reasoning_effort, 'max');
  }
});

test('reported truncated output guides the next budget without an 8192-token ceiling', async t => {
  const limits = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    limits.push(JSON.parse(init.body).max_tokens);
    if (limits.length === 1) return Response.json({
      choices:[{ finish_reason:'length', message:{ content:'' } }], usage:{ completion_tokens:16000 }
    });
    return completion('stop', outlineJson);
  });
  const ask = thesisRequester(fixtureModel, 'fixture-token');
  await ask('任务', {}, undefined, {purpose:'section'});
  await ask('下一节', {}, undefined, {purpose:'section'});
  await ask('另一种任务', {}, 1800);
  assert.deepEqual(limits,[undefined,32000,32000,undefined]);
});

test('an outline that is repeatedly truncated exits with a message that retains the saved work', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return completion('length', ''); });
  const ask = thesisRequester(fixtureModel, 'fixture-token');
  await assert.rejects(planThesisDraft(recoveryPaper, ask), error => error.name === 'ThesisModelOutputError' &&
    /达到长度上限/.test(error.detail) && /论文信息和已完成章节已保留/.test(error.message));
  assert.equal(calls, 2);
});

test('an empty model reply is diagnosed before retrying a section request', async t => {
  let calls = 0;
  const notes = [];
  t.mock.method(globalThis, 'fetch', async () => completion('stop', ++calls === 1 ? '' : outlineJson));
  const ask = thesisRequester(fixtureModel, 'fixture-token', { onRetry:(_kind, detail) => notes.push(detail) });
  assert.equal((await planThesisDraft(recoveryPaper, ask)).at(-1).id, 'intro');
  assert.deepEqual(notes, ['模型返回了空回复。']);
  assert.equal(calls, 2);
});
