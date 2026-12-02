import test from 'node:test';
import assert from 'node:assert/strict';
import { createThesis, thesisHeading, thesisModelBlocks, thesisParagraph, thesisTable, thesisWordCount } from '../public/thesis-document.js';
import { adjustThesisLength, applyThesisEdits, draftThesisSection, planThesisDialogue, planThesisDraft, reviseWithThesisDialogue } from '../public/thesis-generation.js';
import { thesisDraftWordTarget } from '../public/thesis-length.js';

const heading = { id:'intro', title:'绪论', role:'introduction', level:1, numbered:true };

test('draft planning preserves the total target in free-form writing requirements', async () => {
  const paper = createThesis({ title:'大学生阅读习惯研究', requirements:'结合访谈资料撰写。要求字数 1.2 万字。' });
  let goal, plans = 0;
  await planThesisDraft(paper, async (prompt, input) => {
    assert.match(prompt, /documentLength/);
    assert.deepEqual(input.lengthClues, ['1.2 万字']);
    plans++;
    return { sections:[heading], ...(plans === 2 ? { documentLength:{ target:12000 } } : {}) };
  }, { onLengthGoal:value => { goal = value; } });
  assert.equal(plans,2);
  assert.deepEqual(goal,{ target:12000, min:11400, max:12000 });
});

test('early and late draft sections keep usable prose when they miss the suggested word count', async () => {
  const paper = createThesis({ title:'设备预约系统' });
  paper.doc.content = [thesisHeading(heading)];
  for (const [words,min,max] of [[432,437,557],[737,437,557],[642,448,570]]) {
    let drafts = 0;
    const budget = { target:Math.round((min + max)/2),min,max };
    const part = await draftThesisSection(paper,heading,async (_prompt,input) => {
      assert.deepEqual(input.lengthBudget,budget);
      drafts++;
      return { blocks:[{ type:'paragraph', text:'证'.repeat(words) }] };
    }, { lengthBudget:budget });
    assert.equal(drafts,1);
    assert.equal(thesisWordCount({ content:part.blocks }),words);
  }
});

test('draft targets stay usable when the remaining length is exhausted or has a large deficit', () => {
  const goal = { target:12000, min:11400, max:12000 };
  assert.equal(thesisDraftWordTarget(goal,9155,[1,1,1,1,1],30),509);
  const overBudget = thesisDraftWordTarget(goal,12534,[1,1],30);
  const underBudget = thesisDraftWordTarget(goal,6000,[1],30);
  assert.ok(overBudget > 0 && overBudget < 509);
  assert.ok(underBudget < 1000);
});

test('automatic draft length adjustment compares the combined draft and preserves unselected text', async () => {
  const paper = createThesis({ title:'跨学科设计研究' });
  const goal = { target:1000,min:950,max:1000 };
  const held = thesisParagraph('证'.repeat(100),'held');
  paper.doc.content = [
    thesisHeading(heading),thesisParagraph('的'.repeat(700),'intro-p'),
    thesisHeading({ ...heading,id:'methods',title:'方法',role:'methods' }),thesisParagraph('法'.repeat(500),'methods-p'),
    thesisHeading({ ...heading,id:'results',title:'结果',role:'results' }),held
  ];
  const plan = { action:'revise',documentLength:goal };
  const viewed = [];
  const run = async drafts => adjustThesisLength(paper,'调整完整初稿篇幅',plan,async (prompt,input) => {
    if (prompt.startsWith('[YANJI_THESIS_LENGTH_PLAN]')) {
      return { sections:[
        { id:'intro',targetWords:400,instruction:'精简重复背景。' },
        { id:'methods',targetWords:470,instruction:'合并相似表述。' }
      ] };
    }
    assert.match(prompt,/\[YANJI_THESIS_LENGTH_EDIT\]/);
    assert.deepEqual(Object.keys(input.lengthBudget),['target']);
    viewed.push(input.chapter.id);
    return { blocks:[{ type:'paragraph',text:'证'.repeat(drafts[input.chapter.id]) }] };
  }, { draft:true });

  const result = await run({ intro:470, methods:388 });
  const { doc, conflicts } = applyThesisEdits(paper.doc,paper.doc,result.edits);
  assert.deepEqual(conflicts,[]);
  assert.deepEqual(viewed,['intro','methods']);
  assert.equal(thesisWordCount(doc),964);
  assert.equal(thesisWordCount(paper.doc),1306);
  assert.equal(doc.content.find(node => node.attrs?.thesisId === 'held'),held);

  const improved = await run({ intro:520, methods:400 });
  assert.equal(thesisWordCount(applyThesisEdits(paper.doc,paper.doc,improved.edits).doc),1026);
  await assert.rejects(run({ intro:710,methods:550 }),/未缩小全文篇幅差距/);
});

function longManuscript() {
  const paper = createThesis({ title:'访谈材料分析' },[{ kind:'reference', id:'interview', pages:10 }]);
  const [intro] = thesisModelBlocks([{ type:'paragraph', text:String.raw`证据[[cite:interview@2]]参见[[ref:table]]与\(x_1\)。` }],paper.materials);
  const table = thesisTable([['类别','数量'],['线下','20']],{ thesisId:'table', caption:'访谈资料' });
  const rest = Array.from({ length:25 }, () => thesisParagraph('证'.repeat(1000)));
  const methods = thesisHeading({ ...heading, id:'methods', title:'分析方法', role:'methods' });
  const bibliography = thesisHeading({ ...heading, id:'refs', title:'参考文献', numbered:false });
  const reference = thesisParagraph('[1] 已保存的参考文献。');
  paper.doc.content = [thesisHeading(heading), intro, table, ...rest, methods,
    ...Array.from({ length:25 }, () => thesisParagraph('据'.repeat(1000))), bibliography, reference];
  return { paper, table, methods, bibliography, reference };
}

test('whole-document compression ignores incomplete local scopes, preserves scholarly objects and skips incidental search', async () => {
  const { paper, table, methods, bibliography, reference } = longManuscript();
  const oldCount = thesisWordCount(paper.doc);
  const question = '把这篇五万多字的稿子压到两万字，保留核心论证。';
  const seenChapters = new Set();
  const plan = await planThesisDialogue(paper, question, [], async (_prompt, input) => {
    assert.equal(input.documentWords,oldCount);
    return { action:'polish', destination:'manuscript', targets:['intro'], documentLength:{target:20000},
      search:{ purpose:'evidence', reason:'补充研究背景', academic:'interview analysis' } };
  }, { search:true });
  assert.equal(plan.search,null);
  const result = await reviseWithThesisDialogue(paper,question,[],async (prompt,input) => {
    if (prompt.startsWith('[YANJI_THESIS_LENGTH_PLAN]')) return wholeLengthPlan(input);
    assert.match(prompt,/\[YANJI_THESIS_LENGTH_EDIT\]/);
    assert.match(input.chapterPlan.instruction, /精简|合并/);
    seenChapters.add(input.chapter.id);
    const markers = input.paragraphs.map(item => item.text).join('\n').match(/\[\[.+?\]\]|\\\(.+?\\\)/g) || [];
    return { blocks:[{type:'paragraph',text:'据'.repeat(Math.max(1,input.lengthBudget.target)) + markers.join('')}] };
  }, { plan, search:async () => assert.fail('全文精简无需调用外部检索') });
  assert.deepEqual([...seenChapters],['intro','methods']);
  const { doc, conflicts } = applyThesisEdits(paper.doc,paper.doc,result.edits);
  const shortened = thesisWordCount(doc);
  assert.deepEqual(conflicts,[]);
  assert.ok(shortened >= 19000 && shortened <= 20000);
  assert.equal(thesisWordCount(paper.doc),oldCount);
  for (const node of [table,methods,bibliography,reference]) assert.ok(doc.content.includes(node));
  assert.deepEqual(doc.content[1].content.filter(node => node.type.startsWith('thesis')),
    paper.doc.content[1].content.filter(node => node.type.startsWith('thesis')));
  assert.ok(result.reply.includes(shortened.toLocaleString('zh-CN')));
});

test('if the model cannot satisfy the length budget, no staged group modifies the current manuscript', async () => {
  const { paper } = longManuscript();
  const before = structuredClone(paper.doc);
  let goodGroup = false, count = 0;
  await assert.rejects(reviseWithThesisDialogue(paper,'压到 2 万字',[],async (prompt,input) => {
    if (prompt.startsWith('[YANJI_THESIS_LENGTH_PLAN]')) return wholeLengthPlan(input);
    count++;
    if (goodGroup) return { blocks:[{type:'paragraph',text:'证'.repeat(4900)}] };
    goodGroup = true;
    const markers = input.paragraphs[0].text.match(/\[\[.+?\]\]|\\\(.+?\\\)/g) || [];
    return { blocks:[{type:'paragraph',text:'证'.repeat(input.lengthBudget.target) + markers.join('')}] };
  }, { plan:{ action:'revise', destination:'manuscript', documentLength:{ target:20000, min:19000, max:20000 } } }), /这一部分有/);
  assert.equal(count,3);
  assert.deepEqual(paper.doc,before);
});


function wholeLengthPlan(input) {
  return { sections:[
    { id:'intro', targetWords:19500 - input.protectedWords - 8000, instruction:'合并重复的研究背景。' },
    { id:'methods', targetWords:8000, instruction:'保留方法细节，精简重复的流程描述。' }
  ] };
}

test('the model plans chapter-by-chapter changes before drafting and leaves unselected content intact', async () => {
  const paper = createThesis({ title:'跨学科研究' });
  const results = thesisParagraph('证'.repeat(600),'results-prose');
  paper.doc.content = [
    thesisHeading(heading), thesisParagraph('铺'.repeat(800),'intro-prose'),
    thesisHeading({ ...heading, id:'results', title:'结果', role:'results' }), results
  ];
  const question = '全文压缩到一千字，结果章保持原样。';
  const stages = [], plans = [];
  const outcome = await reviseWithThesisDialogue(paper, question, [], async (prompt,input) => {
    const stage = prompt.split('\n')[0];
    stages.push(stage);
    if (stage === '[YANJI_THESIS_CHANGE_PLAN]') {
      assert.equal(input.question,question);
      return { action:'polish',destination:'manuscript',documentLength:{target:1000} };
    }
    if (stage === '[YANJI_THESIS_LENGTH_PLAN]') {
      assert.deepEqual(input.candidates.map(section => [section.id,section.editableWords]),[['intro',800],['results',600]]);
      assert.ok(input.candidates[1].excerpts[0].includes('证'));
      const correction = Boolean(input.previousOutput);
      if (correction) assert.equal(input.projectedWords,1254);
      return { sections:[{ id:'intro',targetWords:correction ? 380 : 650,instruction:'合并重复的背景。' }] };
    }
    assert.equal(stage,'[YANJI_THESIS_LENGTH_EDIT]');
    assert.equal(input.chapter.id,'intro');
    assert.equal(input.chapterPlan.instruction,'合并重复的背景。');
    assert.equal(input.lengthBudget.target,380);
    return { blocks:[{ type:'paragraph',text:'改'.repeat(380) }] };
  }, { onLengthPlan:plan => { if (plan) plans.push(plan); } });
  assert.deepEqual(stages,['[YANJI_THESIS_CHANGE_PLAN]','[YANJI_THESIS_LENGTH_PLAN]','[YANJI_THESIS_LENGTH_PLAN]','[YANJI_THESIS_LENGTH_EDIT]']);
  assert.deepEqual(plans,[[{ title:'绪论',targetWords:380,instruction:'合并重复的背景。' }]]);
  const { doc } = applyThesisEdits(paper.doc,paper.doc,outcome.edits);
  assert.equal(thesisWordCount(doc),984);
  assert.equal(doc.content.find(node => node.attrs?.thesisId === 'results-prose'),results);
});
