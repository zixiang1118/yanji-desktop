import {test} from 'node:test';
import assert from 'node:assert/strict';
import {academicChatContextSection, academicChatIntent} from '../public/academic-chat-intent.js';

test('explicit instructions target the requested chapter instead of the current chat chapter', () => {
  const cases = new Map([
    ['把这段内容加到摘要','abstract'],
    ['能不能帮我把这段内容加到“摘要”里？','abstract'],
    ['你能把这段内容加到摘要吗？','abstract'],
    ['可以帮我润色摘要吗','abstract'],
    ['帮我把这段内容加到摘要可以吗？','abstract'],
    ['把这段内容加到摘要吧','abstract'],
    ['把这段整合到摘要','abstract'],
    ['把这段融入摘要','abstract'],
    ['摘要很长，帮我把摘要压缩到250字','abstract'],
    ['请在摘要中，补充研究动机','abstract'],
    ['补充摘要','abstract'],
    ['帮我再丰富一下摘要的内容','abstract'],
    ['继续完善本章内容','methods'],
    ['请进一步丰富一点本章的正文。','methods'],
    ['把摘要里的研究动机完善一下','abstract'],
    ['修改摘要，把研究问题提前说明','abstract'],
    ['把引言里的背景补进摘要','abstract'],
    ['将摘要和引言的内容加入讨论','discussion'],
    ['把结论里的最后一段删去','conclusion'],
    ['润色我的前言','introduction'],
    ['帮忙改下实验设计，聚焦对照组','methods'],
    ['请在实验结果中补充组间对比','results'],
    ['润色本节','methods'],
    ['请润色本节草稿，保留已有事实、数据和引文。','methods'],
    ['Could you please add the findings from the introduction to the abstract?','abstract'],
    ['In the abstract, add a sentence about the design.','abstract'],
    ['Please revise this section.','methods'],
    ['Could you further enrich the abstract?','abstract'],
  ]);
  for (const [prompt,sectionId] of cases) {
    assert.deepEqual(academicChatIntent(prompt,'methods'),{kind:'edit',sectionId},prompt);
  }
});

test('ordinary questions, suggested edits, examples and do-not-write requests stay in chat', () => {
  const cases = [
    '你好，我想讨论一下摘要应该怎么写',
    '怎么把这段内容加到摘要？',
    '你觉得把这段内容加到摘要合适吗？',
    '把这段内容加到摘要是否合适？',
    '把这段内容加到摘要，是不是更好？',
    '改写摘要是什么？',
    '在摘要中加入数据有什么风险？',
    '请在摘要加哪些信息？',
    '在摘要补充什么？',
    '在摘要里写得过长吗？',
    '修改摘要后影响什么？',
    '摘要写作技巧有哪些？',
    '把摘要的修改建议解释给我',
    '如果把这段内容加到摘要，会怎样？',
    '比如，把这段内容加到摘要',
    '“把这段内容加到摘要”',
    '> 修改摘要\n这个说法是什么意思？',
    '先不要修改摘要，只给我建议',
    '修改摘要。但不要写入正文。',
    '请说说怎样丰富摘要的背景',
    '请扩充摘要，但不要丰富摘要',
    '把这段加到摘要，只是给我看建议不要保存。',
    'What if I add this to the abstract?',
    'Please tell me how to revise the abstract.',
    'Please update the abstract class with a constructor.',
    'Add this to the abstract (do not update anything yet).',
  ];
  for (const prompt of cases) assert.deepEqual(academicChatIntent(prompt,'methods'),{kind:'chat'},prompt);
});

test('read-only discussion sees the uniquely named chapter and ignores broad mentions and quotes', () => {
  assert.equal(academicChatContextSection('为什么摘要中的结论这么写？','methods'),'abstract');
  assert.equal(academicChatContextSection('什么方法比较适合解释摘要？','introduction'),'abstract');
  assert.equal(academicChatContextSection('请比较摘要和引言。','methods'),'methods');
  assert.equal(academicChatContextSection('请解释这句“为什么摘要中的结论这么写”。','methods'),'methods');
  assert.equal(academicChatContextSection('What would help here?','methods'),'methods');
});

test('ambiguous edit instructions require a single explicit destination', () => {
  const cases = [
    '把这段内容加进去',
    '修改论文',
    '修改摘要和引言',
    '请修改摘要，再润色结论',
    '把这段内容加到摘要和讨论',
    'Revise the abstract and the introduction.',
    'Would you add it to the abstract or the conclusion?',
  ];
  for (const prompt of cases) assert.deepEqual(academicChatIntent(prompt,'methods'),{kind:'clarify'},prompt);
  assert.deepEqual(academicChatIntent('修改本节'),{kind:'clarify'});
});

test('adaptive chapter titles and unambiguous role aliases resolve to the saved manuscript sections', () => {
  const sections = [
    {id:'problem',label:'问题定义',role:'introduction'},
    {id:'current',label:'Trade-offs (deployment)',role:'other'},
    {id:'outlook',label:'研究展望',role:'other'},
  ];
  for (const [prompt,sectionId] of [
    ['请将这段补充到「研究展望」','outlook'],
    ['润色前言','problem'],
    ['修改本节','problem'],
    ['Please revise Trade-offs (deployment).','current'],
  ]) {
    assert.deepEqual(academicChatIntent(prompt,'problem',sections),{kind:'edit',sectionId},prompt);
  }
  assert.deepEqual(academicChatIntent('修改摘要','problem',sections),{kind:'clarify'});
  assert.deepEqual(academicChatIntent('修改研究展望，但不要修改研究展望','problem',sections),{kind:'chat'});
  assert.deepEqual(academicChatIntent('润色前言','problem',
    [...sections,{id:'scope',label:'研究范围',role:'introduction'}]),{kind:'clarify'});
});
