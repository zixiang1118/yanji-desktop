import assert from 'node:assert/strict';
import test from 'node:test';
import {academicCitationBody, academicCitationDetailMarkup} from '../public/academic-citations.js';
import {locateCitationEvidence, sourcePdfMapping, writingCitations} from '../public/writing-citations.js';
import {findJournalTemplate} from '../public/writing-journals.js';
import {checkWritingProject, createWritingProject, reviseWritingSection, safeWritingProject, setWritingSources,
  writingProjectText} from '../public/writing-workflow.js';

const pdf = {
  id:'S1', title:'评估记录', kind:'literature', locator:'eval.pdf',
  text:'[第 1 页]\n摘要用于介绍问题。\n\n[第 2 页]\n对照评估集包含 42 条\n人工标注的问题。',
  ...sourcePdfMapping({coverage:{totalPages:2,pagesWithText:2}}),
};
const record = {id:'S2',title:'尚未下载的论文',kind:'literature',text:''};
const exact = '对照评估集包含 42 条 人工标注的问题。';

test('locates verbatim evidence on the matching extracted page and preserves the original whitespace', () => {
  const found = locateCitationEvidence(pdf,exact);
  assert.equal(found.status,'located');
  assert.equal(found.page,2);
  assert.equal(found.excerpt,'对照评估集包含 42 条\n人工标注的问题。');
  assert.equal(pdf.text.slice(found.offset,found.offset + found.excerpt.length),found.excerpt);
  assert.equal(locateCitationEvidence(pdf,exact.replace('42','41')).status,'unverified');
  assert.equal(locateCitationEvidence(pdf,exact.replace('对照','')).status,'located');
  assert.equal(locateCitationEvidence({...pdf,text:pdf.text + '\n' + found.excerpt},exact).status,'unverified');
  assert.equal(locateCitationEvidence(pdf).status,'unverified');
  assert.equal(locateCitationEvidence(record,exact).status,'record');
  assert.equal(locateCitationEvidence(undefined,exact).status,'unverified');
});

test('never infers a PDF page from untrusted markers or incomplete pagination', () => {
  const {pdfMapping, ...unmapped} = pdf;
  assert.equal(locateCitationEvidence(unmapped,exact).page,null);
  assert.equal(locateCitationEvidence({...unmapped,pdfMapping:{...pdfMapping,textPages:1}},exact).page,null);
  assert.equal(locateCitationEvidence(unmapped,exact).paragraph,2);
  assert.deepEqual(sourcePdfMapping({conversion:{pageMapping:false},coverage:{totalPages:2,pagesWithText:2}}),{});
});

test('rich academic citations survive backup, retain stable IDs and export only numbered references', () => {
  const paper = createWritingProject({title:'合成评估',academic:{template:findJournalTemplate('generic')}});
  setWritingSources(paper,[pdf,record]);
  reviseWritingSection(paper,'introduction',`评估集有 42 条样本。[来源:S1｜${exact}]\n\n先前研究存在偏差。[来源:S2]\n\n旧评估曾覆盖五类模型。[来源:S1]`);
  const restored = safeWritingProject(JSON.parse(JSON.stringify(paper)));
  assert.deepEqual(restored.sources[0].pdfMapping,{pages:2,textPages:2});
  assert.deepEqual(restored.sections.introduction.usedSourceIds,['S1','S2']);
  const citations = checkWritingProject(restored).filter(item => item.citation).map(item => item.citation);
  assert.deepEqual(citations.map(({sourceId,status})=>[sourceId,status]),[['S2','record'],['S1','unverified']]);
  assert.equal(citations[0].claim,'先前研究存在偏差。');
  const exported = writingProjectText(restored);
  assert.match(exported,/评估集有 42 条样本。\[1\]/);
  assert.match(exported,/旧评估曾覆盖五类模型。\[1\]/);
  assert.ok(!exported.includes(exact));
});

test('interactive academic citation labels escape source text and keep quotes out of visible prose', () => {
  const quote = '详细引用 <script> 标签作为纯文字。';
  const html = academicCitationBody(`论断。[来源:S1｜${quote}]`,{sources:[pdf]});
  const detail = academicCitationDetailMarkup({...pdf,title:'标题 <script>'},{status:'located',excerpt:quote,page:2},{sourceId:'S1',claim:'已汇报论断。'});
  assert.match(html,/data-academic-action="citation"/);
  assert.match(html,/>查看引用<\/button>/);
  assert.match(html,/aria-label="查看引用：评估记录"/);
  assert.match(html,/&lt;script&gt;/);
  assert.ok(!html.includes('<script>'));
  assert.match(detail,/已定位原文/);
  assert.match(detail,/PDF 第 2 页/);
  assert.ok(!detail.includes('<script>'));
  assert.deepEqual(writingCitations('[来源:S1] [来源：S2|原文摘录]').map(item=>[item.sourceId,item.quote]),[['S1',''],['S2','原文摘录']]);
});
