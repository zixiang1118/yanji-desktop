import test from 'node:test';
import assert from 'node:assert/strict';
import { createThesis, thesisHeading, thesisParagraph, thesisTable } from '../public/thesis-document.js';
import { clearThesisTextFormat, createThesisEditor, setThesisParagraphFormat, setThesisTextFormat, thesisEditorFormatting, toggleThesisBold } from '../public/thesis-editor.js';
import { thesisExportBlocks } from '../public/thesis-export.js';
import { buildReviewDocx } from '../public/review-docx.js';
import { buildReplyPdf } from '../public/reply-pdf.js';
import { unzipSync, strFromU8 } from '../public/vendor/fflate-0.8.2/esm/browser.js';
import { PDFDocument, PDFName, decodePDFRawStream } from '../public/vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js';

const open = paper => createThesisEditor({ element:null, paper, onUpdate() {}, onTransaction() {} });

test('selecting text or formatting at the caret preserves formatting of other words', t => {
  const paper = createThesis({title:'Format'});
  paper.doc.content = [thesisParagraph('pre selected post','sample')];
  const editor = open(paper);
  t.after(() => editor.destroy());

  editor.commands.setTextSelection({ from:5, to:13 });
  for (const [attr, value] of [['fontFamily','Arial'], ['fontSize',14], ['color','#1268aa']]) {
    assert.equal(setThesisTextFormat(editor,attr,value),true);
  }
  editor.commands.toggleBold();
  assert.equal(setThesisParagraphFormat(editor,'textAlign','right'),true);
  assert.equal(setThesisParagraphFormat(editor,'lineHeight','1.5'),true);
  assert.equal(setThesisParagraphFormat(editor,'firstLineIndent','2'),true);
  assert.deepEqual(thesisEditorFormatting(editor), {
    mixed:[], fontFamily:'Arial', fontSize:14, color:'#1268AA', fontWeight:'bold', textAlign:'right', lineHeight:1.5, firstLineIndent:2
  });
  assert.deepEqual(editor.getJSON().content[0].content.map(node => [node.text,node.marks?.map(mark => mark.type)]),
    [['pre ',undefined], ['selected',['bold','thesisTextStyle']], [' post',undefined]]);

  paper.doc = editor.getJSON();
  const reloaded = open(paper);
  t.after(() => reloaded.destroy());
  reloaded.commands.setTextSelection({ from:1, to:7 });
  assert.deepEqual(thesisEditorFormatting(reloaded).mixed,['fontFamily','fontSize','color','fontWeight']);
  reloaded.commands.setTextSelection(10);
  assert.equal(setThesisTextFormat(reloaded,'fontSize',16),true);
  assert.equal(setThesisParagraphFormat(reloaded,'textAlign','justify'),true);
  reloaded.view.dispatch(reloaded.state.tr.insertText('typed'));
  assert.ok(reloaded.getJSON().content[0].content.some(node => node.text === 'typed' &&
    node.marks?.some(mark => mark.attrs?.fontSize === 16)));
  clearThesisTextFormat(reloaded);
  assert.equal(thesisEditorFormatting(reloaded).fontSize,12);
});

test('selection reads the effective template family and point size and can turn off inherited bold', async t => {
  const paper = createThesis({title:'标题'},[{kind:'template',style:{
    font:'仿宋',latinFont:'Cambria',headingFont:'黑体',headingSizes:[34,27,22],headingBold:[true,true,false],size:23,
  }}]);
  paper.doc.content = [thesisHeading({id:'h',title:'实验Study',level:2,role:'other',numbered:false}),thesisParagraph('正文')];
  const editor = open(paper);
  t.after(() => editor.destroy());
  const selection = (from,to=from) => { editor.commands.setTextSelection({from,to}); return thesisEditorFormatting(editor); };
  assert.equal(selection(2).fontFamily,'黑体');
  assert.equal(selection(5).fontFamily,'Cambria');
  assert.equal(selection(1,3).fontSize,13.5);
  assert.equal(selection(2,5).mixed.includes('fontFamily'),true);
  assert.equal(thesisEditorFormatting(editor).mixed.includes('fontSize'),false);
  assert.equal(selection(10).fontFamily,'仿宋');
  assert.equal(thesisEditorFormatting(editor).fontSize,11.5);
  assert.equal(selection(1,3).fontWeight,'bold');
  assert.ok(toggleThesisBold(editor));
  assert.equal(thesisEditorFormatting(editor).fontWeight,'normal');
  assert.equal(selection(1,8).mixed.includes('fontWeight'),true);
  selection(4,6);
  setThesisTextFormat(editor,'fontFamily','Cambria');
  assert.equal(selection(4,8).mixed.includes('fontFamily'),false);
  paper.doc = editor.getJSON();
  const profile = {contents:false,style:paper.materials[0].style};
  const blocks = await thesisExportBlocks(paper,'docx',() => null,profile);
  const xml = strFromU8(unzipSync(buildReviewDocx({documentStyle:'thesis',title:'标题',structuredBlocks:blocks,templateStyle:profile.style}))['word/document.xml']);
  assert.match(xml,/<w:b w:val="0"\/><w:bCs w:val="0"\/><\/w:rPr><w:t xml:space="preserve">实验<\/w:t>/);
});

test('manuscript direct formatting reaches editable Word and searchable PDF', async () => {
  const paper = createThesis({title:'Format'});
  const formatting = { type:'thesisTextStyle', attrs:{fontFamily:'Arial',fontSize:14,color:'#1268AA'} };
  const chapter = thesisHeading({id:'title', title:'Heading', level:1, role:'other', numbered:false});
  chapter.content[0].marks = [{type:'underline'}, formatting];
  const paragraph = thesisParagraph('', 'sample');
  Object.assign(paragraph.attrs, {textAlign:'right',lineHeight:1.5,firstLineIndent:2});
  paragraph.content = [{type:'text',text:'pre '},{type:'text',text:'selected',marks:[{type:'bold'},formatting]},
    {type:'text',text:' post'}];
  paper.doc.content = [chapter,paragraph];
  const profile = {contents:false,style:{}};
  const blocks = await thesisExportBlocks(paper,'docx',() => assert.fail('unexpected file'),profile);
  const word = buildReviewDocx({documentStyle:'thesis',title:'Format',structuredBlocks:blocks,templateStyle:profile.style});
  const xml = strFromU8(unzipSync(word)['word/document.xml']);
  assert.match(xml, /<w:spacing w:line="360" w:lineRule="auto"\/>/);
  assert.match(xml, /<w:ind w:firstLine="480" w:firstLineChars="200"\/>/);
  assert.match(xml, /<w:jc w:val="right"\/>/);
  assert.match(xml, /<w:rFonts w:ascii="Arial".*?<w:b\/>.*?<w:color w:val="1268AA"\/>.*?<w:sz w:val="28"\/>.*?>selected<\/w:t>/);
  assert.match(xml, /<w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve">Heading<\/w:t>/);
  const pdf = await buildReplyPdf({documentStyle:'thesis',title:'Format',structuredBlocks:blocks,templateStyle:profile.style,includePageNumbers:false});
  const doc = await PDFDocument.load(pdf), page = doc.getPage(0);
  const fonts = page.node.Resources().lookup(PDFName.of('Font'));
  assert.ok(fonts.keys().some(key => doc.context.lookup(fonts.get(key)).lookup(PDFName.of('BaseFont')).toString() === '/Helvetica-Bold'));
  const operators = page.node.Contents().asArray().map(ref => new TextDecoder().decode(decodePDFRawStream(doc.context.lookup(ref)).decode())).join('\n');
  assert.match(operators, /\/Helvetica-Bold[-\w]* 14 Tf/);
  assert.match(operators, /0\.070588.*0\.407843.*0\.666666.* rg/);
});

test('Word table exports preserve rich cell paragraphs and continue using flat text for ordinary cells', async () => {
  const paper = createThesis({title:'Table format'});
  const table = thesisTable([['Column', 'Second'], ['first word', 'Plain cell']]);
  const firstCell = table.content[0].content[1].content[0];
  const paragraph = firstCell.content[0];
  paragraph.attrs.textAlign = 'center';
  paragraph.content = [{ type:'text', text:'first ' }, {
    type:'text', text:'word', marks:[{ type:'thesisTextStyle', attrs:{fontFamily:'Courier New',fontSize:18,color:'#C02258'} }]
  }];
  firstCell.content.push(thesisParagraph('Second line'));
  paper.doc.content = [table];
  const profile = {contents:false,style:{tableStyle:'three-line'}};
  const blocks = await thesisExportBlocks(paper,'docx',() => assert.fail('unexpected file'),profile);
  const [tableBlock] = blocks.filter(block => block.type === 'table');
  assert.deepEqual(tableBlock.rows,[['Column','Second'],['first word\nSecond line','Plain cell']]);
  assert.deepEqual(tableBlock.cellParagraphs[0],[null,null]);
  assert.equal(tableBlock.cellParagraphs[1][1],null);
  assert.equal(tableBlock.cellParagraphs[1][0].length,2);
  const word = buildReviewDocx({documentStyle:'thesis',title:'Table format',structuredBlocks:blocks,templateStyle:profile.style});
  const xml = strFromU8(unzipSync(word)['word/document.xml']);
  assert.match(xml, /<w:pStyle w:val="TableText"\/><w:jc w:val="center"\/>.*?<w:rFonts w:ascii="Courier New".*?<w:color w:val="C02258"\/>.*?<w:sz w:val="36"\/>.*?>word<\/w:t>/);
  assert.match(xml, /Second line<\/w:t><\/w:r><\/w:p><\/w:tc>/);
  assert.match(xml, /Plain cell<\/w:t><\/w:r><\/w:p><\/w:tc>/);
});
