import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,strFromU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';
import {formatManuscriptKeywords} from '../public/manuscript-keywords.js';
import {academicPlainDoc,academicRichText,recordAcademicParagraphFormats,safeAcademicRichDoc} from '../public/academic-manuscript-data.js';
import {createThesis,thesisHeading,thesisModelBlocks,thesisParagraph} from '../public/thesis-document.js';
import {buildThesisFile} from '../public/thesis-export.js';
import {buildReviewDocx} from '../public/review-docx.js';

const documentXml = bytes => strFromU8(unzipSync(bytes)['word/document.xml']);
const wordRuns = xml => [...xml.matchAll(/<w:r>([\s\S]*?)<\/w:r>/g)].map(([,run]) => ({
  text:[...run.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map(hit => hit[1]).join(''),
  bold:/<w:b(?:\s+w:val="(?:1|true)")?\s*\/>/.test(run),
}));

test('generated and historical keyword paragraphs emphasize bilingual labels across text runs and line breaks', () => {
  const [generated] = thesisModelBlocks([{type:'paragraph',text:'**关键词：** 检索；写作'}],[]);
  assert.deepEqual(generated.content.map(node=>[node.text,!!node.marks?.some(mark=>mark.type==='bold')]),
    [['关键词：',true],[' 检索；写作',false]]);
  const old = academicPlainDoc('Abstract prose.\nKeywords: retrieval, writing');
  old.content[0].content.splice(2,1,
    {type:'text',text:'Key',marks:[{type:'italic'}]}, {type:'text',text:'words: retrieval, writing',marks:[{type:'bold'}]});
  const doc = formatManuscriptKeywords(old);
  assert.deepEqual(doc.content[0].content.map(({type,text,marks})=>[type,text,marks?.map(mark=>mark.type)]),[
    ['text','Abstract prose.',undefined],['hardBreak',undefined,undefined],['text','Key',['italic','bold']],
    ['text','words:',['bold']],['text',' retrieval, writing',undefined],
  ]);
  assert.deepEqual(formatManuscriptKeywords(doc),doc);
  const whole = formatManuscriptKeywords(academicPlainDoc('**Keywords: all bold in the old draft**'));
  assert.deepEqual(whole.content[0].content,[{type:'text',text:'Keywords:',marks:[{type:'bold'}]},{type:'text',text:' all bold in the old draft'}]);
  assert.equal(old.content[0].content.at(-1).text,'words: retrieval, writing');
});

test('both Word exports give the label and terms different weights on a preexisting manuscript', async () => {
  const paper = createThesis({title:'历史文稿'});
  const section = {id:'abs',title:'Abstract',role:'abstract',numbered:false,level:1};
  paper.outline = [section];
  paper.doc = {type:'doc',content:[thesisHeading(section),thesisParagraph('Key words: retrieval, writing')]};
  const thesis = await buildThesisFile(paper,'docx',async()=>null);
  const thesisRuns = wordRuns(documentXml(new Uint8Array(await thesis.blob.arrayBuffer())));
  assert.ok(thesisRuns.some(run => run.text === 'Key words:' && run.bold));
  assert.ok(thesisRuns.some(run => run.text === ' retrieval, writing' && !run.bold));

  const academic = documentXml(buildReviewDocx({documentStyle:'academic',title:'学术论文',text:'## 摘要\n\n摘要正文。\n关键词： 检索；写作\n\n**Index Terms**— Retrieval',
    templateLayout:{styles:{keywords:{bold:true},keywordsLabel:{bold:false}}}}));
  const academicRuns = wordRuns(academic);
  for (const label of ['关键词：','Index Terms—']) assert.ok(academicRuns.some(run => run.text === label && run.bold));
  for (const terms of [' 检索；写作',' Retrieval']) assert.ok(academicRuns.some(run => run.text === terms && !run.bold));
  assert.match(academic,/<w:b w:val="0"\/>[^<]*(?:<[^>]+>)* 检索；写作/);
});

test('an author can change the default label and term weights and keep them after reload and Word export', () => {
  const initial = formatManuscriptKeywords(academicPlainDoc('摘要正文。\n关键词：自选格式'));
  const runs = initial.content[0].content;
  delete runs[2].marks;
  runs[3].marks = [{type:'bold'}];
  const reloaded = formatManuscriptKeywords(safeAcademicRichDoc(initial));
  const text = academicRichText(reloaded), paragraphFormats = new Map();
  recordAcademicParagraphFormats(paragraphFormats,0,text,reloaded,()=> '');
  const exported = wordRuns(documentXml(buildReviewDocx({documentStyle:'academic',text,includeTitle:false,paragraphFormats})));
  assert.ok(exported.some(run => run.text === '关键词：' && !run.bold));
  assert.ok(exported.some(run => run.text === '自选格式' && run.bold));
});
