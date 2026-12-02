import assert from 'node:assert/strict';
import test from 'node:test';
import { createThesis, thesisParagraph, thesisTable } from '../public/thesis-document.js';
import { createThesisEditor } from '../public/thesis-editor.js';
import { captureThesisExcerpt, resolveThesisExcerpt } from '../public/thesis-floating-chat.js';
import { planThesisDialogue } from '../public/thesis-generation.js';
import { applyThesisAgentFormat, directThesisFontPlan } from '../public/thesis-agent-format.js';

const open = paper => createThesisEditor({ element:null, paper, onUpdate() {}, onTransaction() {} });
function selectionFor(paper, phrase, occurrence) {
  const editor = open(paper);
  try {
    const positions = [];
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      for (const match of node.text.matchAll(new RegExp(phrase, 'gu'))) positions.push(pos + match.index);
    });
    const from = positions[occurrence];
    assert.ok(Number.isInteger(from));
    editor.commands.setTextSelection({ from, to:from + phrase.length });
    const captured = captureThesisExcerpt(editor, paper);
    return { selectedExcerpt:resolveThesisExcerpt(paper, captured), selectionRanges:captured.ranges };
  } finally { editor.destroy(); }
}

test('chat font command changes precisely the selected occurrence while preserving inline citations and previous marks', async () => {
  const paper = createThesis({ title:'选段排版' });
  const para = thesisParagraph('', 'p');
  const ref = { type:'thesisCitation', attrs:{ refId:'r' } };
  para.content = [
    { type:'text', text:'示例词🔬' }, ref,
    { type:'text', text:'同句示例词结尾', marks:[{ type:'bold' }, { type:'thesisTextStyle', attrs:{ fontSize:18 } }] }
  ];
  paper.doc.content = [thesisParagraph('示例词', 'other'), para];
  const excerpt = selectionFor(paper, '示例词', 2);
  const plan = await planThesisDialogue(paper, '帮我把字体样式改成黑体', [], () => assert.fail('unexpected model request'), excerpt);
  assert.equal(plan.action, 'format');
  const result = applyThesisAgentFormat(paper.doc, plan, excerpt);
  assert.equal(result.doc.content[0], paper.doc.content[0]);
  assert.deepEqual(result.updatedIds, ['p']);
  const updated = result.doc.content[1].content;
  assert.equal(updated[1], ref);
  assert.deepEqual(updated.slice(2).map(run => [run.text,run.marks]), [
    ['同句',para.content[2].marks],
    ['示例词',[{ type:'bold' }, { type:'thesisTextStyle', attrs:{ fontSize:18, fontFamily:'黑体' } }]],
    ['结尾',para.content[2].marks]
  ]);
  assert.throws(() => applyThesisAgentFormat(result.doc,plan,excerpt), /重新选择/);
  assert.throws(() => applyThesisAgentFormat(paper.doc,plan,{ ...excerpt, selectionRanges:null }), /重新选中/);
  const reopened = open({ ...paper, doc:result.doc });
  try { assert.equal(reopened.getJSON().content[1].content[3].marks[1].attrs.fontFamily,'黑体'); }
  finally { reopened.destroy(); }
});

test('model-planned formatting of a table selection affects only that occurrence and its paragraph', async () => {
  const paper = createThesis({ title:'表格排版' });
  paper.doc.content = [thesisTable([['表头'],['重复'],['重复']],{ thesisId:'table', caption:'说明' })];
  const excerpt = selectionFor(paper, '重复', 1);
  const plan = await planThesisDialogue(paper, '这一处请居中并使用小四号', [], (instructions, input) => {
    assert.match(instructions, /"action":"format"/);
    assert.equal(input.selectedExcerpt.text, '重复');
    return { action:'format', destination:'manuscript', format:{ scope:'selection', attrs:{ fontSize:12, textAlign:'center' } } };
  }, { ...excerpt, requestMode:'revision' });
  const result = applyThesisAgentFormat(paper.doc,plan,excerpt);
  const rows = result.doc.content[0].content[0].content;
  assert.equal(rows[1],paper.doc.content[0].content[0].content[1]);
  const paragraph = rows[2].content[0].content[0];
  assert.equal(paragraph.attrs.textAlign,'center');
  assert.equal(paragraph.content[0].marks[0].attrs.fontSize,12);
});

test('whole-document formatting is idempotent and rejects unsupported or unlocatable changes', () => {
  const paper = createThesis({ title:'全文排版' });
  paper.doc.content = [thesisParagraph('甲','p1'), thesisParagraph('乙','p2')];
  const plan = directThesisFontPlan('把全文字体统一设为宋体。');
  const result = applyThesisAgentFormat(paper.doc,plan);
  assert.deepEqual(result.updatedIds,['p1','p2']);
  assert.equal(applyThesisAgentFormat(result.doc,plan).doc,result.doc);
  assert.equal(directThesisFontPlan('请问怎样把全文字体统一设为宋体？'),null);
  assert.equal(directThesisFontPlan('查一查使用黑体的论文，并把字体改为宋体'),null);
  assert.throws(() => applyThesisAgentFormat(paper.doc,{ format:{ scope:'blocks', attrs:{ fontSize:12 } }, blockIds:['gone'] }), /指定/);
  assert.throws(() => applyThesisAgentFormat(paper.doc,{ format:{ scope:'document', attrs:{ fontSize:120 } } }), /支持的范围/);
  assert.throws(() => applyThesisAgentFormat(paper.doc,{ format:{ scope:'document', attrs:{ customStyle:'anything' } } }), /尚不支持/);
});
