import assert from 'node:assert/strict';
import test from 'node:test';
import { blockId, createThesis, thesisHeading, thesisNodeText, thesisParagraph, thesisTable } from '../public/thesis-document.js';
import { buildThesisFile, thesisExportBlocks, thesisExportProof } from '../public/thesis-export.js';
import { strFromU8, unzipSync } from '../public/vendor/fflate-0.8.2/esm/browser.js';

function manuscript(...blocks) {
  const paper = createThesis({title:'校样'});
  paper.doc.content = [thesisHeading({id:'methods',title:'方法',level:1,numbered:true,role:'methods'}), ...blocks];
  return paper;
}

test('export removes control tokens across styled text runs and preserves surrounding claim, styles and literal examples', () => {
  const paragraph = thesisParagraph('', 'evidence');
  paragraph.content = [
    {type:'text',text:'效果待确认（[[pen',marks:[{type:'bold'}]},
    {type:'text',text:'ding:training]]），运行记录尚缺。',marks:[{type:'italic'}]},
    {type:'text',text:'示例 `[[pending:example]]`，'},
    {type:'text',text:'[[pending:literal]]',marks:[{type:'code'}]}
  ];
  const paper = manuscript(paragraph);
  const before = structuredClone(paper);
  const {paper:clean,issues} = thesisExportProof(paper);
  assert.deepEqual(paper,before);
  assert.equal(thesisNodeText(clean.doc.content[1]),'效果待确认，运行记录尚缺。示例 `[[pending:example]]`，[[pending:literal]]');
  assert.deepEqual(clean.doc.content[1].content[0].marks,[{type:'bold'}]);
  assert.deepEqual(clean.doc.content[1].content[1].marks,[{type:'italic'}]);
  assert.deepEqual(issues.map(({code,fixed,chapterId,anchorId}) => [code,fixed,chapterId,anchorId]),[['pending-token',true,'methods','evidence']]);
});

test('a wrapped marker may cross a hard break; prose line breaks outside it are preserved', () => {
  const p = thesisParagraph('', 'wrap');
  p.content = [{type:'text',text:'依据[[pending:train-'},{type:'hardBreak'},{type:'text',text:'model]]待补。'},
    {type:'hardBreak'},{type:'text',text:'下一行仍独立。'}];
  const cleaned = thesisExportProof(manuscript(p));
  assert.equal(cleaned.issues[0].code,'pending-token');
  assert.equal(thesisNodeText(cleaned.paper.doc.content[1]),'依据待补。\n下一行仍独立。');
  assert.equal(cleaned.paper.doc.content[1].content.filter(node => node.type === 'hardBreak').length,1);
});

test('identical item labels and missing referents are located for the author, keeping both distinct claims readable', () => {
  const paper = manuscript(thesisParagraph('第三项工作是对照分析。','a'),thesisParagraph('第三项工作是界面设计。','b'),
    thesisParagraph('细节已在[[pending:scope]]和中展开。','c'),
    thesisParagraph('本段留待作者补写。','d'),thesisParagraph('见[[ref:gone]]。','e'));
  const {paper:clean,issues} = thesisExportProof(paper);
  const pending = issues.filter(issue => !issue.fixed);
  assert.deepEqual(pending.map(issue => [issue.code,issue.anchorId]),[
    ['repeated-ordinal','b'],['dangling-reference','c'],['editorial-note','d'],['missing-crossref','e']
  ]);
  assert.equal(thesisNodeText(clean.doc.content[2]),thesisNodeText(paper.doc.content[2]));
});

test('previews and both exporters share repaired table references, headings, and cells', async () => {
  const paper = manuscript(thesisParagraph('见表[[ref:data]]。另见表表 2-3。','p'),
    thesisTable([['字段','取值'],['状态','待测[[pending:value]]']],{thesisId:'data',caption:'数据[[pending:caption]]'}),
    thesisParagraph('另见[[ref:methods]]。','link'));
  paper.info.title = '论文[[pending:title]]';
  const copy = structuredClone(paper);
  for (const format of ['docx','pdf']) {
    const blocks = await thesisExportBlocks(paper,format,() => null);
    assert.equal(blocks.find(row => row.id === 'p').text,'见表 1-1。另见表 2-3。');
    assert.equal(blocks.find(row => row.id === 'link').text,'另见第1章。');
    assert.deepEqual(blocks.find(row => row.type === 'table').rows,[['字段','取值'],['状态','待测']]);
    assert.equal(blocks.find(row => row.type === 'title').text,'论文');
  }
  const word = await buildThesisFile(paper,'docx',() => null);
  const xml = strFromU8(unzipSync(new Uint8Array(await word.blob.arrayBuffer()))['word/document.xml']);
  assert.doesNotMatch(xml,/\[\[pending|表表/u);
  assert.match(xml,/w:hyperlink w:anchor=/u);
  assert.equal(word.issues.filter(issue => issue.code === 'pending-token').length,3);
  assert.deepEqual(paper,copy);
  assert.ok(blockId(paper.doc.content[1]));
});
