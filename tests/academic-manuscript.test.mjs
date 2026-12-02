import test from 'node:test';
import assert from 'node:assert/strict';
import { academicPlainDoc } from '../public/academic-manuscript-data.js';
import { findJournalTemplate } from '../public/writing-journals.js';
import { createWritingProject, reviseAcademicRichSection, reviseWritingSection, safeWritingProject, setWritingSources, writingProjectText } from '../public/writing-workflow.js';
import { createThesisEditor, setThesisParagraphFormat, setThesisTextFormat } from '../public/thesis-editor.js';
import { buildReviewDocx } from '../public/review-docx.js';
import { unzipSync, strFromU8 } from '../public/vendor/fflate-0.8.2/esm/browser.js';

const project = () => createWritingProject({title:'Example',academic:{template:findJournalTemplate('acs-applied-materials-interfaces'),authors:'A. Author'}});

test('academic rich edits share the chapter text, restore their formatting and export it only at the correct location', t => {
  const paper = project();
  reviseWritingSection(paper,'abstract','Repeated line');
  reviseWritingSection(paper,'methods','Repeated line\n\nNext paragraph');
  const editor = createThesisEditor({element:null,sectionDocument:true,paper:{doc:academicPlainDoc(paper.sections.methods.text),materials:[]},onUpdate() {},onTransaction() {}});
  t.after(() => editor.destroy());
  editor.commands.setTextSelection({from:1,to:9});
  editor.commands.toggleBold();
  setThesisTextFormat(editor,'fontSize',18);
  setThesisTextFormat(editor,'color','#1268aa');
  setThesisParagraphFormat(editor,'textAlign','right');
  reviseAcademicRichSection(paper,'methods',editor.getJSON());
  const loaded = safeWritingProject(JSON.parse(JSON.stringify(paper)));
  assert.equal(loaded.sections.methods.text,'Repeated line\n\nNext paragraph');
  assert.deepEqual(loaded.sections.methods.richDoc,paper.sections.methods.richDoc);
  const paragraphFormats = new Map();
  const text = writingProjectText(loaded,{clean:true,paragraphFormats});
  const docx = buildReviewDocx({text,title:loaded.title,documentStyle:'academic',academicFrontMatter:['authors'],paragraphFormats});
  const xml = strFromU8(unzipSync(docx)['word/document.xml']);
  assert.equal((xml.match(/w:color w:val="1268AA"/g) || []).length,1);
  assert.match(xml,/<w:jc w:val="right"\/>.*?<w:b\/>.*?<w:color w:val="1268AA"\/>.*?<w:sz w:val="36"\/>.*?>Repeated<\/w:t>/);
  assert.match(xml,/>Repeated line<\/w:t>/);
  reviseWritingSection(loaded,'methods','Updated by collaboration');
  assert.equal(loaded.sections.methods.richDoc,undefined);
  assert.equal(safeWritingProject(loaded).sections.methods.text,'Updated by collaboration');
});

test('a malformed optional rich document cannot displace the saved section text', () => {
  const paper = project();
  reviseWritingSection(paper,'methods','Retained');
  for (const doc of [academicPlainDoc('Stale'),{type:'doc',content:[{type:'unsupported'}]}, {type:'doc',content:[{type:'table',content:[]}]}]) {
    paper.sections.methods.richDoc = doc;
    const restored = safeWritingProject(paper);
    assert.equal(restored.sections.methods.text,'Retained');
    assert.equal(restored.sections.methods.richDoc,undefined);
  }
});

test('Word preserves editor heading levels and partial direct style overrides in an academic manuscript', () => {
  const paper = project();
  reviseAcademicRichSection(paper,'methods',{type:'doc',content:[
    {type:'heading',attrs:{level:2},content:[
      {type:'text',text:'Research '},
      {type:'text',text:'methods',marks:[{type:'thesisTextStyle',attrs:{fontFamily:'Cambria',fontSize:15.5,fontWeight:'normal'}}]},
    ]},
  ]});
  const restored = safeWritingProject(paper);
  const paragraphFormats = new Map(), text = writingProjectText(restored,{clean:true,paragraphFormats});
  const bytes = buildReviewDocx({text,title:paper.title,documentStyle:'academic',academicHeadingLevel:2,paragraphFormats});
  const xml = strFromU8(unzipSync(bytes)['word/document.xml']);
  const heading = xml.match(/<w:p><w:pPr><w:pStyle w:val="Heading2".*?<\/w:p>/)?.[0];
  assert.ok(heading);
  assert.match(heading,/>Research <\/w:t>/);
  assert.match(heading,/<w:rFonts w:ascii="Cambria".*?<w:b w:val="0"\/>.*?<w:sz w:val="31"\/>.*?>methods<\/w:t>/);
});

test('Word keeps numbered references split across marks and single-column editable tables', () => {
  const paper = project();
  setWritingSources(paper,[{id:'S1',title:'Reference title',text:'Reference text'}]);
  const styled = text => ({type:'text',text,marks:[{type:'underline'}]});
  const cell = (type,value) => ({type:'tableRow',content:[{type,content:[{type:'paragraph',content:[styled(value)]}]}]});
  reviseAcademicRichSection(paper,'methods',{type:'doc',content:[
    {type:'paragraph',content:[styled('Assertion [来源:'),{type:'text',text:'S1] and conclusion.'}]},
    {type:'table',content:[cell('tableHeader','Heading'),cell('tableCell','Reading')]},
  ]});
  const paragraphFormats = new Map(), text = writingProjectText(paper,{clean:true,paragraphFormats});
  const docx = buildReviewDocx({text,title:paper.title,paragraphFormats});
  const xml = strFromU8(unzipSync(docx)['word/document.xml']);
  assert.match(xml,/<w:u w:val="single"\/><\/w:rPr>.*?>Assertion \[1\]<\/w:t>/);
  assert.match(xml,/<w:tbl>.*?<w:u w:val="single"\/><\/w:rPr>.*?>Reading<\/w:t>.*?<\/w:tbl>/);
});
