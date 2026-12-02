import test from 'node:test';
import assert from 'node:assert/strict';
import { blockId, createThesis, thesisHeading, thesisModelBlocks, thesisParagraph } from '../public/thesis-document.js';
import { applyThesisEdits, failedThesisRequest, planThesisDialogue, reviseWithThesisDialogue, thesisRequester } from '../public/thesis-generation.js';
import { protectThesisExcerptEdits } from '../public/thesis-editing.js';
import { createThesisEditor } from '../public/thesis-editor.js';
import { captureThesisExcerpt, resolveThesisExcerpt } from '../public/thesis-floating-chat.js';

const heading = (id, title) => thesisHeading({ id, title, level:1, role:'other', numbered:true });
const model = { baseUrl:'http://127.0.0.1:9919/v1', model:'fixture' };
const pending = (id, text) => thesisModelBlocks([{ id, type:'pending', category:'evidence', label:'核对来源', text }],[])[0];

test('a manuscript quote can direct an explicit edit to one of two identical passages', async () => {
  const paper = createThesis({ title:'样本试验', researchScope:'off' });
  const text = '采样条件相同。计算完成。';
  const question = '请在文稿中把这句话改为「计算已完成复核」。';
  const selectedExcerpt = { text:'计算完成', blockIds:['chosen'] };
  paper.doc.content = [heading('chapter','记录'), thesisParagraph(text,'other'), thesisParagraph(text,'chosen')];
  const result = await reviseWithThesisDialogue(paper, question, [], async (prompt, input) => {
    assert.equal(input.question, question);
    assert.deepEqual(input.selectedExcerpt, selectedExcerpt);
    if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) return { action:'revise', destination:'manuscript' };
    assert.deepEqual(input.editTargets.map(target => target.id), ['chosen']);
    return { edits:[{ op:'replace', blocks:'采样条件相同。计算已完成复核。' }] };
  }, { selectedExcerpt });
  const edit = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.deepEqual(edit.applied,['chosen']);
  assert.deepEqual(edit.doc.content[1],paper.doc.content[1]);
  assert.equal(edit.doc.content[2].content[0].text,'采样条件相同。计算已完成复核。');
});

test('an explicit revision changes only the selected occurrence inside a formatted paragraph', async () => {
  const paper = createThesis({ title:'样本试验', researchScope:'off' }, [{ id:'source', kind:'reference', name:'试验记录' }]);
  const repeated = '重复短句';
  const boldText = { type:'text', text:`🔬 ${repeated}；`, marks:[{ type:'bold' }] };
  const citation = { type:'thesisCitation', attrs:{ refId:'source', page:null } };
  const italicText = { type:'text', text:`再次出现${repeated}结尾。`, marks:[{ type:'italic' }] };
  const original = { ...thesisParagraph('', 'repeated'), content:[boldText, citation, italicText] };
  paper.doc.content = [heading('chapter', '记录'), original];

  const editor = createThesisEditor({ element:null, paper, onUpdate() {}, onTransaction() {} });
  let capture;
  try {
    const from = editor.state.doc.firstChild.nodeSize + 1 + boldText.text.length + 1 + '再次出现'.length;
    editor.commands.setTextSelection({ from, to:from + repeated.length });
    capture = captureThesisExcerpt(editor, paper);
  } finally {
    editor.destroy();
  }
  assert.equal(capture.ranges[0].from, boldText.text.length + 1 + '再次出现'.length);
  const selectedExcerpt = resolveThesisExcerpt(paper, capture);
  assert.deepEqual(selectedExcerpt, { text:repeated, blockIds:['repeated'] });

  const editWith = async text => (await reviseWithThesisDialogue(paper, '只把选中的文字替换为「已完成复核」。', [], async (prompt, input) => {
    assert.deepEqual(input.selectedExcerpt, selectedExcerpt);
    if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) return { action:'revise', destination:'manuscript' };
    assert.deepEqual(input.editTargets.map(target => target.id), ['repeated']);
    assert.deepEqual(input.excerptLocations.map(({ before, selected, after }) => ({ before, selected, after })), [{
      before:`${boldText.text}[[cite:source]]再次出现`, selected:repeated, after:'结尾。'
    }]);
    assert.equal(Object.hasOwn(input, 'selectionRanges'), false);
    return { edits:[{ op:'replace', blocks:text }] };
  }, { selectedExcerpt, requestMode:'revision', selectionRanges:capture.ranges })).edits;
  const revised = await editWith(`${boldText.text}[[cite:source]]再次出现已完成复核结尾。`);
  const guarded = protectThesisExcerptEdits(paper.doc, revised, capture.ranges);
  const result = applyThesisEdits(paper.doc, paper.doc, guarded);
  assert.deepEqual(result.applied, ['repeated']);
  assert.deepEqual(result.doc.content[1], { ...original, content:[
    boldText, citation, { ...italicText, text:'再次出现' }, { type:'text', text:'已完成复核' }, { ...italicText, text:'结尾。' }
  ] });

  const wrongOccurrence = await editWith(`🔬 已完成复核；[[cite:source]]${italicText.text}`);
  const lostCitation = await editWith(`${boldText.text}再次出现已完成复核结尾。`);
  for (const invalid of [wrongOccurrence, lostCitation]) {
    assert.throws(() => protectThesisExcerptEdits(paper.doc, invalid, capture.ranges), /原文已保留/);
  }
  const live = structuredClone(paper.doc);
  live.content[1].content[2].text += '手动更新。';
  assert.throws(() => protectThesisExcerptEdits(live, revised, capture.ranges), /原文已保留/);
  assert.deepEqual(applyThesisEdits(live, paper.doc, guarded).doc, live);
  assert.deepEqual(paper.doc.content[1], original);
});

test('a revision can append at a selected paragraph end or replace a fully selected paragraph', () => {
  const original = thesisParagraph('前面的原文。最后一句。', 'selected');
  const following = thesisParagraph('下一段保持原样。', 'following');
  const doc = { type:'doc', content:[heading('chapter','记录'), original, following] };
  const length = original.content[0].text.length;
  const range = (from, to) => [{ id:'selected', from, to, original:JSON.stringify(original) }];
  const blocks = [thesisParagraph('补写内容。', 'addition-1'), thesisParagraph('延伸说明。', 'addition-2')];
  const append = { op:'insertAfter', target:'selected', blocks };
  const replace = { ...append, op:'replace' };
  const remove = { op:'remove', target:'selected', blocks:[] };
  const apply = (edit, selection) => applyThesisEdits(doc, doc, protectThesisExcerptEdits(doc, [edit], selection)).doc.content;

  assert.deepEqual(apply(append, range(length - 5, length)), [doc.content[0], original, ...blocks, following]);
  assert.throws(() => apply(append, range(0, 4)), /原文已保留/);
  assert.deepEqual(apply(replace, range(0, length)), [doc.content[0], { ...blocks[0], attrs:original.attrs }, blocks[1], following]);
  assert.throws(() => apply(replace, range(length - 5, length)), /原文已保留/);
  assert.deepEqual(apply(remove, range(0, length)), [doc.content[0], following]);
  assert.throws(() => apply(remove, range(0, 4)), /原文已保留/);
});

test('chapter edits can append after a valid late position even if it is outside the model excerpt', async () => {
  const paper = createThesis({ title:'实验记录' });
  const records = Array.from({ length:13 }, (_, index) => thesisParagraph('保留原始记录和数值。'.repeat(200),'record-' + index));
  paper.doc.content = [heading('chapter','试验记录'), ...records];
  const target = blockId(records.at(-1));
  const result = await reviseWithThesisDialogue(paper,'给最后的记录补充分析。',[],async prompt => {
    assert.match(prompt, /Academic Paper/);
    assert.match(prompt, /从证据到结论的推断/);
    return { edits:[{ op:'insertAfter', target, blocks:'观察期间结果稳定。' }] };
  },{ plan:{ action:'revise', destination:'manuscript', targets:['chapter'] } });
  assert.ok(result.skills.some(skill => skill.id === 'academic-paper'));
  const edit = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.deepEqual(edit.applied,[target]);
  assert.deepEqual(edit.doc.content.slice(0,-1),paper.doc.content);
});

test('specialists stay with their chapter during a combined edit and its retry', async () => {
  const paper = createThesis({ title:'预约系统验证' });
  const [figure] = thesisModelBlocks([{
    id:'system-figure', type:'figure', kind:'diagram', caption:'应用架构',
    diagram:{ nodes:['界面','模块'], edges:[], layout:'layered', groups:[{ label:'应用层', nodes:[0,1] }] }
  }],[]);
  paper.doc.content = [
    heading('design','架构'), figure,
    heading('results','测试结果'), thesisParagraph('记录了 12 次用例。','results-data'),
    heading('intro','背景'), thesisParagraph('说明选题背景。','intro-text')
  ];
  const question = '调整架构图，核对结果统计，把背景里的用语改准确。';
  const plan = await planThesisDialogue(paper,question,[],async (prompt,data) => {
    assert.match(prompt,/chapterSkills/);
    assert.ok(data.skillCatalog.some(skill => skill.id === 'nature-statistics'));
    return {
      action:'revise', destination:'manuscript', targets:['design','results','intro'], blockIds:['system-figure','results-data','intro-text'],
      skillIds:['nature-figure','nature-statistics'], chapterSkills:{
        results:['nature-statistics','unknown-skill'], notAChapter:['nature-figure']
      }
    };
  });
  assert.deepEqual(plan.chapterSkills,{ results:['nature-statistics'] });
  const result = await reviseWithThesisDialogue(paper,question,[],async (prompt,input) => {
    if (input.targetSectionId === 'design') {
      assert.match(prompt,/Nature 科研绘图/);
      assert.doesNotMatch(prompt,/Nature 统计报告审查/);
      assert.equal(input.blocks[0].figureSpec.diagram.groups[0].label,'应用层');
      return { edits:[{ op:'replace', blocks:[{
        type:'figure', kind:'diagram', caption:'预约应用架构', diagram:input.blocks[0].figureSpec.diagram
      }] }] };
    }
    if (input.targetSectionId === 'results') {
      assert.match(prompt,/Nature 统计报告审查/);
      assert.doesNotMatch(prompt,/Nature 科研绘图/);
      return { edits:[{ op:'replace', blocks:'记录了 12 次用例。' }] };
    }
    assert.doesNotMatch(prompt,/Nature 科研绘图|Nature 统计报告审查/);
    return { edits:[{ op:'replace', target:'bad-target', blocks:'新背景。' }] };
  },{ plan });
  assert.deepEqual(result.retryPlan.targets,['intro']);
  assert.deepEqual(result.retryPlan.skillIds,[]);
  assert.ok(result.skills.some(skill => skill.id === 'nature-figure'));
  assert.equal(result.edits[0].blocks[0].attrs.diagram.layout,'layered');
  const retry = await reviseWithThesisDialogue(paper,question,[],async prompt => {
    assert.doesNotMatch(prompt,/Nature 科研绘图|Nature 统计报告审查/);
    return { edits:[{ op:'replace', blocks:'更新后的选题背景。' }] };
  },{ plan:result.retryPlan });
  assert.equal(retry.edits[0].target,'intro-text');
});

test('replacing an unshown block first loads the actual source text', async () => {
  const paper = createThesis({ title:'长章节修改' });
  const records = Array.from({ length:13 }, (_, index) => thesisParagraph('实验记录与分析。'.repeat(200) + '保留末尾、只换称谓。','row-' + index));
  paper.doc.content = [heading('chapter','试验记录'), ...records];
  const target = blockId(records.at(-1));
  let calls = 0;
  const result = await reviseWithThesisDialogue(paper,'修改最后一段中的称谓，其余保留。',[],async (_,input) => {
    calls++;
    const content = input.blocks.find(block => block.id === target);
    if (calls === 1) assert.equal(content,undefined);
    else assert.match(content.text,/保留末尾、只换称谓/);
    return { edits:[{ op:'replace',target,blocks:content?.text.replace('只换称谓','统一术语') || '统一术语。' }] };
  },{ plan:{ action:'revise', destination:'manuscript', targets:['chapter'] } });
  assert.equal(calls,2);
  assert.equal(result.edits[0].blocks[0].content[0].text,records.at(-1).content[0].text.replace('只换称谓','统一术语'));
});

test('the dialogue model can read later chapters by ID without an original passage from the author', async () => {
  const paper = createThesis({ title:'城市步行路线评估', researchScope:'off' });
  paper.doc.content = [
    ...Array.from({ length:32 },(_,index) => [
      heading('background-' + index,'背景资料 ' + index),
      ...Array.from({ length:5 },(_,block) => thesisParagraph('背景资料往往需要结合多种既有证据逐步核实。'.repeat(32),'background-' + index + '-p' + block))
    ]).flat(),
    heading('findings','观测汇总'),
    ...Array.from({length:7},(_,index) => thesisParagraph('观测条件与口径。','conditions-' + index)),
    thesisParagraph('各线路的完成数将在这一段汇总。','late-findings'),
    heading('implication','结论'),thesisParagraph('按观测记录修订结论。','late-summary')
  ];

  let calls = 0;
  const plan = await planThesisDialogue(paper,'表发你了，按里面的把稿子补一补。',[],async (_,input) => {
    calls++;
    if (calls === 1) {
      assert.ok(input.outline.blocks.some(block => block.id === 'late-summary'));
      return { action:'inspect',read:{ chapterRanges:[{ id:'findings',start:8,count:3 },{ id:'implication' }] } };
    }
    const observation = input.observations[0];
    assert.deepEqual(observation.blocks.map(block => block.id),['late-findings','late-summary']);
    assert.deepEqual(observation.chapters.map(({ id,start,total }) => [id,start,total]),[['findings',8,8],['implication',1,1]]);
    return { action:'revise',destination:'manuscript',targets:['findings','implication'] };
  });

  assert.equal(calls,2);
  assert.deepEqual(plan.targets,['findings','implication']);
});

test('a materials review can use exact results blocks and chapter scopes for related text', async () => {
  const paper = createThesis({ title:'路线观察报告', researchScope:'off' });
  const note = thesisModelBlocks([{ id:'observation',type:'pending',category:'material',label:'待补完成数',text:'上传线路记录。' }],[])[0];
  paper.doc.content = [
    heading('abstract','摘要'),thesisParagraph('保留摘要中的研究目的。','abstract-body'),
    heading('results','观测结果'),thesisParagraph('观测记录待补。','result-p'),note,
    heading('discussion','适用边界'),thesisParagraph('待按完成数说明范围。','discussion-p'),
    heading('conclusion','结论'),thesisParagraph('待按完成数整理结论。','conclusion-p')
  ];
  const materials = [{ id:'runs',name:'观测表.csv',kind:'related',type:'csv',dataset:{ columns:['线路','完成数'],rows:[{线路:'东线',完成数:'8'}],rowCount:1 } }];
  paper.materials = materials;
  const updates = [];
  const result = await reviseWithThesisDialogue(paper,'用这张表补一下。',['runs'],async (_,input) => {
    updates.push(input.targetSectionId);
    const target = input.blocks.find(block => block.type === 'paragraph').id;
    return { edits:[{ op:'replace',target,blocks:'东线的记录为 8 份，解释以这次观察为限。' }] };
  },{ plan:{ action:'review',destination:'manuscript',targets:['results','discussion','conclusion'],blockIds:['result-p'],review:{ ids:['observation'] } } });
  assert.deepEqual(updates,['results','discussion','conclusion']);
  const applied = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.deepEqual(applied.applied,['result-p','discussion-p','conclusion-p']);
  assert.ok(applied.doc.content.some(node => node === paper.doc.content[1]));
});

test('a saved attachment from an older location failure remains available to retry', () => {
  const paper = createThesis({ title:'旧文稿' },[{ id:'old-data',name:'原始记录.csv',kind:'related',type:'csv' }]);
  paper.messages = [
    { role:'user',text:'照这份表改。',sourceNames:['原始记录.csv'] },
    { role:'assistant',text:'我还没能确定要修改的段落。请指明章节标题，或者贴出需要改的原句。' }
  ];
  assert.deepEqual(failedThesisRequest(paper),{ question:'照这份表改。',regenerating:false,continuing:false,sourceIds:['old-data'] });
});

test('invalid initial scope gets one new plan before a manuscript write', async () => {
  const paper = createThesis({ title:'定位章节' });
  paper.doc.content = [heading('method','方法'), thesisParagraph('研究区间待补。','interval')];
  const calls = [];
  const result = await reviseWithThesisDialogue(paper,'把研究区间补为 2020 至 2024 年。',[],async (prompt,input) => {
    if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
      calls.push('plan');
      assert.deepEqual(input.scopeProblem.blockIds,['nonexistent']);
      assert.deepEqual(input.scopeProblem.issues.unknownBlocks,['nonexistent']);
      assert.equal(input.observations[0].blocks[0].id,'interval');
      return { action:'revise', destination:'manuscript', targets:['method'], blockIds:['interval'] };
    }
    calls.push('edit');
    assert.equal(input.fixedTarget,'interval');
    return { edits:[{ op:'replace',blocks:'研究区间为 2020 至 2024 年。' }] };
  },{ plan:{ action:'revise', destination:'manuscript', targets:['method'], blockIds:['nonexistent'] } });
  assert.deepEqual(calls,['plan','edit']);
  assert.equal(result.edits[0].target,'interval');
});

test('resuming a review does not redo a completed chapter that still has an item to check', async () => {
  const paper = createThesis({ title:'分章核查' });
  paper.doc.content = [
    heading('first','结果'), thesisParagraph('保留实验记录。','first-body'), pending('first-check','原始数据仍待确认。'),
    heading('second','讨论'), thesisParagraph('原讨论。','second-body'), pending('second-check','此段需核对资料。')
  ];
  const plan = { action:'review', destination:'manuscript', review:{} };
  const first = await reviseWithThesisDialogue(paper,'核对所有待办。',[],async (_,input) => ({
    edits:[{ op:'insertAfter', target:input.targetSectionId === 'first' ? 'first-body' : 'invalid-target', blocks:'已补充可核实的内容。' }]
  }),{ plan });
  assert.deepEqual(first.retryPlan.targets,['second']);
  paper.doc = applyThesisEdits(paper.doc,paper.doc,first.edits).doc;
  const called = [];
  const retry = await reviseWithThesisDialogue(paper,'核对所有待办。',[],async (_,input) => {
    called.push(input.targetSectionId);
    return { edits:[{ op:'remove', target:input.targetSectionId + '-check', blocks:[] }] };
  },{ plan:structuredClone(first.retryPlan) });
  assert.deepEqual(called,['second']);
  assert.deepEqual(retry.edits.map(edit => edit.target),['second-check']);
});

test('a cross-chapter review can resume its remaining edit after the original note was resolved', async () => {
  const paper = createThesis({ title:'跨章核查' });
  paper.doc.content = [
    heading('intro','引言'), thesisParagraph('前言。','intro-body'), pending('check','核对结果章节中的论断。'),
    heading('results','结果'), thesisParagraph('原有论断。','results-body')
  ];
  const first = await reviseWithThesisDialogue(paper,'核实引言待办和结果论断。',[],async (_,input) => ({
    edits:[{ op:'remove', target:input.targetSectionId === 'intro' ? 'check' : 'invalid-target', blocks:[] }]
  }),{ plan:{ action:'review', destination:'manuscript', review:{ ids:['check'] }, blockIds:['results-body'] } });
  assert.deepEqual(first.retryPlan.targets,['results']);
  paper.doc = applyThesisEdits(paper.doc,paper.doc,first.edits).doc;
  const called = [];
  const retry = await reviseWithThesisDialogue(paper,'核实引言待办和结果论断。',[],async (_,input) => {
    called.push(input.targetSectionId);
    assert.equal(input.reviewItems[0].detail,'核对结果章节中的论断。');
    return { edits:[{ op:'replace', target:'results-body', blocks:'根据已有结果收窄论断。' }] };
  },{ plan:structuredClone(first.retryPlan) });
  assert.deepEqual(called,['results']);
  assert.deepEqual(retry.edits.map(edit => edit.target),['results-body']);
});

test('a pending write cannot follow an untouched paragraph that moved to another chapter', async () => {
  const paper = createThesis({ title:'记录核对' });
  const target = thesisParagraph('原来的待核对陈述。','statement');
  const first = heading('one','结果'), second = heading('two','讨论');
  paper.doc.content = [first,target,second];
  const live = { ...paper.doc,content:[first,second,target] };
  const edit = applyThesisEdits(live,paper.doc,[{ op:'replace', target:'statement', blocks:[thesisParagraph('核实后的陈述。')] }]);
  assert.equal(edit.applied.length,0);
  assert.equal(edit.conflicts.length,1);
  assert.deepEqual(edit.doc,live);
});

test('edits can append after a planned anchor at the end of a long chapter', async () => {
  const paper = createThesis({ title:'实验报告', researchScope:'off' });
  const ids = Array.from({ length:5 }, (_, index) => 'results-' + index);
  paper.doc.content = [
    heading('results','实验结果与分析'),
    ...ids.map(id => thesisParagraph('这是需要保留的原始测试记录和实验分析。'.repeat(250), id))
  ];
  const details = [];
  const target = ids.at(-1);
  const result = await reviseWithThesisDialogue(paper, '在这些实验记录后补一段分析，不改原数据。', [], async (_prompt,input) => {
    const position = input.blocks.find(block => block.id === target)?.targetNumber;
    return { edits:[{ op:'insertAfter', target:position || target, blocks:'同批次内完成率稳定。' }] };
  }, {
    plan:{ action:'revise', destination:'manuscript', targets:['results'], blockIds:ids },
    onEditFailed:detail => details.push(detail)
  });
  assert.deepEqual(details, []);
  const edit = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.deepEqual(edit.applied,[target]);
  assert.deepEqual(edit.doc.content.slice(0,-1),paper.doc.content);
  assert.equal(edit.doc.content.at(-1).content[0].text,'同批次内完成率稳定。');
});

test('a bad model target is repaired against the single planned block without changing its neighbors', async () => {
  const paper = createThesis({ title:'实验报告', researchScope:'off' });
  const chapter = heading('results','实验结果与分析');
  const neighbor = thesisParagraph('保留独立的实验记录。','results-data');
  paper.doc.content = [chapter, thesisParagraph('该组通过率待计算。','results-summary'), neighbor];
  let requests = 0;
  const result = await reviseWithThesisDialogue(paper, '根据现有实验结果修改通过率一段。', [], async (_prompt, input) => {
    requests++;
    return { edits:[{ op:'replace', ...(input.locationRepair?.fixedTarget ? {} : { target:input.targetSectionId }), blocks:'该组 10 项测试通过 9 项。' }] };
  }, { plan:{ action:'revise', destination:'manuscript', targets:['results'], blockIds:['results-summary'] } });
  const edit = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.equal(requests,2);
  assert.deepEqual(edit.applied,['results-summary']);
  assert.deepEqual(edit.doc.content[0],chapter);
  assert.deepEqual(edit.doc.content[2],neighbor);
});

test('an explicit target outside the planned scope is never silently redirected', async () => {
  const paper = createThesis({ title:'实验报告', researchScope:'off' });
  paper.doc.content = [heading('results','实验结果'), thesisParagraph('分析待更新。','summary'),
    thesisParagraph('要保留的结果。','evidence')];
  const failed = [];
  const result = await reviseWithThesisDialogue(paper, '改写分析一段。', [], async () => ({
    edits:[{ op:'remove', target:'evidence', blocks:[] }]
  }), {
    plan:{ action:'revise', destination:'manuscript', targets:['results'], blockIds:['summary'] },
    onEditFailed:detail => failed.push(detail)
  });
  assert.equal(result.edits.length,0);
  assert.match(failed.join(''),/目标块 ID 不在本次允许修改的段落范围内/);
});

test('an edit can use a late manuscript passage and a CSV row outside the stored preview', async () => {
  const paper = createThesis({ title:'结果核验', researchScope:'off' });
  const quote = '本轮保留二级评定的原始值。';
  paper.doc.content = [
    heading('intro','引言'),
    ...Array.from({ length:170 }, (_, i) => thesisParagraph('用于对照的研究背景。'.repeat(24), 'intro-' + i)),
    heading('results','结果'), thesisParagraph(quote,'result-text')
  ];
  const columns = ['试验组','完成数'];
  const rows = Array.from({ length:75 }, (_, i) => ({ 试验组:'批次 ' + (i + 1), 完成数:String(18 + i) }));
  paper.materials.push({
    id:'runs', kind:'related', type:'csv', name:'实验结果.csv',
    dataset:{ columns, rowCount:rows.length, rows:rows.slice(0,60) }
  });
  const csv = new Blob([columns.join(',') + '\n' + rows.map(row => columns.map(column => row[column]).join(',')).join('\n')]);
  const question = '在文稿里找到「' + quote + '」，把第 75 条记录填在那段。';
  let calls = 0;
  const plan = await planThesisDialogue(paper, question, ['runs'], async (_prompt, input) => {
    calls++;
    if (calls === 1) {
      assert.ok(input.anchorHints.some(block => block.id === 'result-text'));
      return { action:'inspect', read:{ quote, sourceRanges:[{ id:'runs', unit:'row', start:1, count:1, match:'批次 75' }] } };
    }
    assert.equal(input.observations[0].blocks[0].id, 'result-text');
    assert.deepEqual(input.observations[0].sources[0].rows, [{ row:75, line:76, values:rows.at(-1) }]);
    return { action:'revise', destination:'manuscript', targets:['results'], blockIds:['result-text'] };
  }, { readFile:async id => id === 'runs' ? csv : null });
  assert.equal(calls, 2);
  const result = await reviseWithThesisDialogue(paper, question, ['runs'], async (_prompt, input) => {
    assert.deepEqual(input.blocks.map(block => block.id), ['result-text']);
    assert.equal(input.observations[0].sources[0].rows[0].values.完成数, '92');
    return { edits:[{ op:'replace', target:'result-text', blocks:'第 75 批次完成 92 项。' }] };
  }, { plan });
  const applied = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.deepEqual(applied.applied,['result-text']);
  assert.equal(applied.doc.content.find(block => blockId(block) === 'result-text').content[0].text,'第 75 批次完成 92 项。');
});

test('a service outage retains verified chapter edits and targets only the remaining chapters', async () => {
  const paper = createThesis({ title:'分章修改', researchScope:'off' });
  const ids = ['intro','results','conclusion'];
  paper.doc.content = ids.flatMap(id => [heading(id,id),thesisParagraph('旧正文',id + '-text')]);
  const calls = [];
  const result = await reviseWithThesisDialogue(paper, '请分章补充要点', [], async (_prompt, input) => {
    const id = input.targetSectionId;
    calls.push(id);
    if (id === 'results') throw Object.assign(Error('模型请求失败（HTTP 503）：服务暂不可用。'), { status:503 });
    return { edits:[{ op:'replace', target:id + '-text', blocks:'补入该章要点。' }] };
  }, { plan:{ action:'revise', destination:'manuscript', targets:ids } });
  assert.deepEqual(calls,['intro','results']);
  assert.deepEqual(result.edits.map(edit => edit.target),['intro-text']);
  assert.deepEqual(result.retryPlan.targets,['results','conclusion']);
});

test('a complete JSON result is reused when only its trailing explanation hit the output limit', async () => {
  let calls = 0;
  const ask = thesisRequester(model,'fixture-key',{ request:async () => {
    if (++calls > 1) return '{"reply":"不要重写该结果"}';
    throw Object.assign(Error('length limit'), {
      name:'ModelTruncatedError',
      partialText:'已处理任务。\n{"reply":"保留第一次产生的结果"}\n后续说明被截断'
    });
  } });
  assert.deepEqual(await ask('fixture',{}),{ reply:'保留第一次产生的结果' });
  assert.equal(calls,1);
});

test('the model client recovers a temporary service response at the same step', async () => {
  const calls = [];
  const ask = thesisRequester(model,'fixture-key',{
    request:async payload => {
      calls.push(payload.messages);
      if (calls.length === 1) throw Error('模型请求失败（HTTP 503）：服务暂不可用。');
      return '{"reply":"完成"}';
    }
  });
  assert.deepEqual(await ask('fixture',{}),{ reply:'完成' });
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],calls[1]);
});

test('authorization errors are returned to the user without automatic retries', async () => {
  let requests = 0;
  const ask = thesisRequester(model,'fixture-key',{ request:async () => {
    requests++;
    throw Error('模型请求失败（HTTP 401）：密钥无效。');
  } });
  await assert.rejects(ask('fixture',{}),/HTTP 401/);
  assert.equal(requests,1);
});
