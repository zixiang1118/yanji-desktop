import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importThesisText } from '../public/thesis-import.js';
import { blockId, createThesis, thesisDocumentIndex, thesisHeading, thesisNodeText, updateThesisDocument } from '../public/thesis-document.js';
import { thesisExportBlocks } from '../public/thesis-export.js';

test('manuscript import preserves the original numbering and continues at the next section', () => {
  const { doc, chapters } = importThesisText('4.4评估实现\n原稿内容。\n\n参考文献\n[8] 旧文献。');
  assert.deepEqual(chapters.map(section => section.title), ['4.4评估实现', '参考文献']);
  assert.equal(thesisNodeText(doc.content[1]), '原稿内容。');
  assert.equal(thesisNodeText(doc.content[3]), '[8] 旧文献。');

  doc.content.splice(2, 0, thesisHeading({ id:'next', title:'指标比较', level:2, numbered:true, role:'results' }));
  const index = thesisDocumentIndex(doc);
  assert.equal(index.chapters.find(section => section.id === 'next').number, '4.5');
  assert.ok(!index.bibliographyBlocks.has(blockId(doc.content[3])));
});

test('imported bibliography remains in Word export and later references use fresh numbers', async () => {
  const { doc } = importThesisText('# 结果\n原稿用了 [8]。\n\n参考文献\n[8] 旧文献。\n\n致谢\n感谢参与。');
  const source = { id:'new-source', kind:'reference', name:'后续引文' };
  doc.content[1].content.push({ type:'thesisCitation', attrs:{ refId:source.id, page:null } });
  const paper = createThesis({ title:'导入测试稿' }, [source]);
  updateThesisDocument(paper, doc);

  const index = thesisDocumentIndex(paper.doc, paper.materials);
  assert.equal(index.cited.get(source.id).number, 9);

  const blocks = await thesisExportBlocks(paper, 'docx', () => null);
  assert.ok(blocks.some(block => block.type === 'paragraph' && block.text.includes('原稿用了 [8]。')));
  assert.ok(blocks.some(block => block.type === 'paragraph' && block.text === '[8] 旧文献。'));
  const added = blocks.findIndex(block => block.type === 'reference' && block.label === '[9]');
  const thanks = blocks.findIndex(block => block.type === 'heading' && block.text === '致谢');
  assert.ok(added > 0 && added < thanks);
});

test('plain text without headings becomes editable body, and titles alone cannot be imported', () => {
  const { doc, chapters } = importThesisText('一段没有标题的正文。');
  assert.equal(chapters[0].title, '正文');
  assert.equal(doc.content[1].content[0].text, '一段没有标题的正文。');
  assert.throws(() => importThesisText('# 第一节'), /没有读到正文/);
});

