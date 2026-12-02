import test from 'node:test';
import assert from 'node:assert/strict';
import { XMLValidator, XMLParser } from 'fast-xml-parser';
import { unzipSync, strFromU8 } from '../public/vendor/fflate-0.8.2/esm/browser.js';
import { buildReviewDocx, downloadReviewDocx, REVIEW_DOCX_MIME } from '../public/review-docx.js';

function files(options) {
  return Object.fromEntries(Object.entries(unzipSync(buildReviewDocx(options))).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

test('thesis Word layout uses the shared page margins, heading hierarchy and explicit paragraph overrides', () => {
  const blocks = [
    { type:'heading', level:1, text:'第一章', pageBreakBefore:true },
    { type:'paragraph', text:'正文包含中英文 Research。' },
    { type:'abstract', text:'关键词：资料', flush:true },
    { type:'abstract', text:'Keywords: Evidence', flush:true, paragraphFormat:{ firstLineIndent:2, textAlign:'right' } },
    { type:'heading', level:2, text:'研究方法' },
    { type:'heading', level:3, text:'数据来源' }
  ];
  const options = { documentStyle:'thesis', structuredBlocks:blocks };
  const docx = files(options);
  const parser = new XMLParser({ ignoreAttributes:false, attributeNamePrefix:'' });
  const read = name => parser.parse(docx['word/' + name + '.xml']);
  const styleFor = (tree, id) => tree['w:styles']['w:style'].find(style => style['w:styleId'] === id);
  const styles = read('styles');
  const defaults = styles['w:styles']['w:docDefaults']['w:rPrDefault']['w:rPr'];
  assert.equal(defaults['w:rFonts']['w:eastAsia'],'宋体');
  assert.equal(defaults['w:rFonts']['w:ascii'],'Times New Roman');
  assert.equal(defaults['w:sz']['w:val'],'24');
  const normal = styleFor(styles,'Normal')['w:pPr'];
  assert.deepEqual(normal['w:spacing'],{ 'w:before':'0','w:after':'0','w:line':'460','w:lineRule':'exact' });
  assert.equal(normal['w:jc']['w:val'],'both');
  assert.equal(normal['w:ind']['w:firstLineChars'],'200');
  // Word inherits the character-unit first line offset unless it is explicitly cleared.
  const reference = styleFor(styles,'ThesisBibliography')['w:pPr'];
  assert.deepEqual(reference['w:ind'],{ 'w:left':'720','w:hanging':'720','w:firstLineChars':'0' });
  assert.equal(reference['w:tabs']['w:tab']['w:pos'],'720');
  for (const [index, spacing] of [300,224,120].entries()) {
    const heading = styleFor(styles,'Heading' + (index + 1));
    assert.equal(heading['w:pPr']['w:spacing']['w:after'],String(spacing));
    assert.equal(heading['w:pPr']['w:spacing']['w:before'],String(spacing));
    assert.equal(heading['w:pPr']['w:jc']['w:val'],index ? 'left' : 'center');
    assert.equal(heading['w:rPr']['w:rFonts']['w:eastAsia'],'黑体');
    assert.equal(heading['w:rPr']['w:sz']['w:val'],String([36,28,24][index]));
    assert.equal('w:b' in heading['w:rPr'],index === 0);
  }
  const body = read('document')['w:document']['w:body'];
  const margins = body['w:sectPr']['w:pgMar'];
  assert.deepEqual(['top','bottom','left','right'].map(key => margins['w:' + key]),['1587','1417','1701','1417']);
  const paragraphs = body['w:p'].map(node => node['w:pPr']);
  assert.deepEqual(paragraphs.map(p => 'w:pageBreakBefore' in p),[true,false,false,false,false,false]);
  assert.equal(paragraphs[2]['w:ind']['w:firstLineChars'],'0');
  assert.equal(paragraphs[3]['w:ind']['w:firstLineChars'],'200');
  assert.equal(paragraphs[3]['w:jc']['w:val'],'right');

  const custom = files({ ...options, templateStyle:{ margins:{left:280}, headingBefore:[0,60,0],
    headingAfter:[0,80,0], headingBold:[false,true,false], paragraphAfter:100 } });
  const customStyles = parser.parse(custom['word/styles.xml']);
  assert.equal(styleFor(customStyles,'Heading2')['w:pPr']['w:spacing']['w:before'],'60');
  assert.equal(styleFor(customStyles,'Heading2')['w:pPr']['w:spacing']['w:after'],'80');
  assert.ok('w:b' in styleFor(customStyles,'Heading2')['w:rPr']);
  assert.equal(styleFor(customStyles,'Normal')['w:pPr']['w:spacing']['w:after'],'100');
  assert.match(custom['word/document.xml'],/w:left="280" w:header/);
  const numbered = files({ ...options, templateStyle:{ pageNumberFormat:'number' } });
  assert.match(numbered['word/footer1.xml'],/w:instr=" PAGE "/);
  assert.doesNotMatch(numbered['word/footer1.xml'],/第|页/);
  assert.match(custom['word/footer1.xml'],/第 /);
});

test('Word review is a well-formed OOXML package with Chinese text, heading styles, A4 and page fields', () => {
  const result = files({ text: '# 炎症机制研究综述\n\n## 摘要\n研究显示 A & B < C [1–3]。\n\n## 方法\n参考原文 [附件2，第8页]。' });
  for (const [name, content] of Object.entries(result)) assert.equal(XMLValidator.validate(content), true, name);
  assert.match(result['[Content_Types].xml'], /wordprocessingml.document.main\+xml/);
  assert.match(result['word/document.xml'], /炎症机制研究综述/);
  assert.equal((result['word/document.xml'].match(/炎症机制研究综述/g) || []).length, 1);
  assert.match(result['word/document.xml'], /A &amp; B &lt; C \[1–3\]/);
  assert.match(result['word/document.xml'], /\[附件2，第8页\]/);
  assert.match(result['word/document.xml'], /w:pgSz w:w="11906" w:h="16838"/);
  assert.match(result['word/footer1.xml'], /w:instr=" PAGE "/);
  assert.match(result['word/styles.xml'], /w:eastAsia="宋体"/);
});

test('Word export creates usable numbered lists, restarts and repeated table header rows', () => {
  const result = files({ title: '综述', text: '3. 第一条\n4. 第二条\n\n## 对照\n1. 新列表\n\n- 要点一\n  - 子项\n\n| 方法 | 结论 |\n| --- | :---: |\n| 方法A | 解释较长的研究结果 |\n| 方法B | 保留 \\| 字符 |' });
  const doc = result['word/document.xml'];
  assert.match(doc, /<w:numPr>/);
  assert.match(result['word/numbering.xml'], /w:startOverride w:val="3"/);
  assert.match(result['word/numbering.xml'], /w:startOverride w:val="1"/);
  assert.match(doc, /<w:tblHeader\/>/);
  assert.match(doc, /保留 \| 字符/);
  assert.match(doc, /w:color="D9D9D9"/);
  assert.equal((doc.match(/<w:tr>/g) || []).length, 3);
  assert.equal(XMLValidator.validate(doc), true);
});

test('Untrusted model content cannot inject XML, package parts, or executable hyperlinks', () => {
  const result = files({ title: '<evil & title>', text: '坏字符\u0000\ud800 以及 [恶意](javascript:alert) [文件](file:///secret)\n\n[原文](https://example.org/paper?a=1&b=2)\n\n<w:object> **关键点** *不确定性* `x<y`' });
  const doc = result['word/document.xml'], rels = result['word/_rels/document.xml.rels'];
  for (const [name, content] of Object.entries(result)) assert.equal(XMLValidator.validate(content), true, name);
  assert.doesNotMatch(rels, /javascript:|file:/);
  assert.match(rels, /https:\/\/example.org\/paper\?a=1&amp;b=2/);
  assert.match(doc, /&lt;w:object&gt;/);
  assert.doesNotMatch(doc, /<w:object>/);
  assert.match(doc, /<w:b\/>/);
});

test('A long review exports in full without truncation and relationships resolve to package parts', () => {
  const text = '# 长篇综述\n\n' + Array.from({ length: 24 }, (_, index) => `## 第${index + 1}章\n\n${'有依据的研究结果与限制 [1]。'.repeat(100)}\n\n`).join('') + '末尾校验标记';
  const result = files({ text });
  assert.match(result['word/document.xml'], /末尾校验标记/);
  assert.equal((result['word/document.xml'].match(/有依据的研究结果与限制/g) || []).length, 2400);
  const parser = new XMLParser({ ignoreAttributes: false });
  const rels = parser.parse(result['word/_rels/document.xml.rels']).Relationships.Relationship;
  for (const rel of rels) if (rel['@_TargetMode'] !== 'External') assert.ok(result['word/' + rel['@_Target']]);
});

test('Empty review refuses export, and markdown input alias is supported', () => {
  assert.throws(() => buildReviewDocx({ text: '  ' }), /暂无可导出/);
  assert.match(files({ markdown: '正文 [1]' })['word/document.xml'], /正文 \[1\]/);
});

test('an exact literal document contains only the requested body without an added title or page number', () => {
  const result=files({text:'123',title:'文档',includeTitle:false,includePageNumbers:false});
  const parser=new XMLParser({ignoreAttributes:false});
  const body=parser.parse(result['word/document.xml'])['w:document']['w:body'];
  assert.equal(body['w:p']['w:r']['w:t']['#text'],123);
  assert.doesNotMatch(result['word/document.xml'],/w:pStyle w:val="Title"|w:footerReference/);
  assert.equal((result['word/document.xml'].match(/<w:t /g)||[]).length,1);
});

test('Browser download returns sanitized DOCX filename and an actual Word MIME blob', () => {
  const saved = { document: globalThis.document, create: URL.createObjectURL, revoke: URL.revokeObjectURL, timeout: globalThis.setTimeout };
  let downloaded = false, removed = false, revoked = false, blob, node;
  try {
    globalThis.document = { createElement() { return node = { click() { downloaded = true; }, remove() { removed = true; } }; }, body: { append() {} } };
    URL.createObjectURL = value => { blob = value; return 'blob:test'; };
    URL.revokeObjectURL = value => { revoked = value === 'blob:test'; };
    globalThis.setTimeout = callback => callback();
    assert.equal(downloadReviewDocx({ text: '正文', filename: '综述:测试.docx' }), '综述-测试.docx');
    assert.equal(node.download, '综述-测试.docx');
    assert.equal(blob.type, REVIEW_DOCX_MIME);
    assert.ok(downloaded && removed && revoked);
  } finally {
    globalThis.document = saved.document; URL.createObjectURL = saved.create; URL.revokeObjectURL = saved.revoke; globalThis.setTimeout = saved.timeout;
  }
});

test('journal sections use a readable A4 manuscript hierarchy without changing ordinary exports', () => {
  const journal=files({documentStyle:'journal',paperSection:'introduction',title:'引言',text:'正文首段。\n\n## 研究问题\n第二段含 [1]。'});
  for(const [name,content] of Object.entries(journal))assert.equal(XMLValidator.validate(content),true,name);
  const parser=new XMLParser({ignoreAttributes:false}),styles=parser.parse(journal['word/styles.xml'])['w:styles'];
  const named=id=>styles['w:style'].find(style=>style['@_w:styleId']===id);
  const defaults=styles['w:docDefaults'];
  assert.equal(defaults['w:rPrDefault']['w:rPr']['w:rFonts']['@_w:eastAsia'],'宋体');
  assert.equal(defaults['w:rPrDefault']['w:rPr']['w:sz']['@_w:val'],'21');
  assert.equal(defaults['w:pPrDefault']['w:pPr']['w:spacing']['@_w:line'],'340');
  assert.equal(defaults['w:pPrDefault']['w:pPr']['w:spacing']['@_w:lineRule'],'exact');
  assert.equal(named('Normal')['w:pPr']['w:ind']['@_w:firstLineChars'],'200');
  assert.equal(named('Normal')['w:pPr']['w:jc']['@_w:val'],'both');
  assert.equal(named('Title')['w:rPr']['w:sz']['@_w:val'],'26');
  assert.equal(named('Title')['w:pPr']['w:jc']['@_w:val'],'left');
  assert.equal(named('Title')['w:pPr']['w:ind']['@_w:firstLineChars'],'0');
  assert.match(journal['word/document.xml'],/w:pgMar w:top="1361" w:right="1417" w:bottom="1247" w:left="1417"/);
  const ordinary=files({title:'引言',text:'正文首段。',paperSection:'introduction'});
  assert.match(ordinary['word/styles.xml'],/w:line="360" w:lineRule="auto"/);
  assert.doesNotMatch(ordinary['word/styles.xml'],/w:firstLineChars/);
});

test('journal abstracts, keyword lines, captions and display equations stay flush without rewriting their text',()=>{
  const abstract=files({documentStyle:'journal',paperSection:'abstract',title:'摘要',text:'摘要正文。'});
  assert.match(abstract['word/styles.xml'],/w:eastAsia="楷体"/);
  assert.match(abstract['word/styles.xml'],/w:firstLine="0" w:firstLineChars="0"/);
  const special=files({documentStyle:'journal',paperSection:'methods',title:'方法',text:'普通正文。\n\n**关键词**：数据库；性能\n\n表 1 运行结果\n\n$$E = mc^2$$'});
  assert.equal((special['word/document.xml'].match(/w:pStyle w:val="FlushParagraph"/g)||[]).length,1);
  assert.match(special['word/document.xml'],/w:pStyle w:val="DisplayEquation"/);
  assert.match(special['word/document.xml'],/w:pStyle w:val="Caption"/);
  for(const content of ['数据库；性能','表 1 运行结果','$$E = mc^2$$'])assert.ok(special['word/document.xml'].includes(content));
});

test('journal tables use three horizontal rules with repeated headers and no vertical grid or shading',()=>{
  const result=files({documentStyle:'journal',paperSection:'results',title:'结果',text:'| 指标 | 数值 |\n| --- | ---: |\n| 时间 | 24.5 |\n| 完整率 | 100% |'});
  const doc=result['word/document.xml'];
  assert.match(doc,/<w:top w:val="single" w:sz="8" w:color="000000"\/>/);
  assert.match(doc,/<w:tcBorders><w:bottom w:val="single" w:sz="4" w:color="000000"\/><\/w:tcBorders>/);
  for(const side of ['left','right','insideH','insideV'])assert.ok(doc.includes(`<w:${side} w:val="nil"/>`));
  assert.doesNotMatch(doc,/<w:shd/);
  assert.match(doc,/<w:tblHeader\/>/);
  assert.equal((doc.match(/<w:tr>/g)||[]).length,3);
  assert.match(doc,/w:tblW w:w="9072"/);
  assert.match(doc,/w:jc w:val="right"/);
});

test('academic template styles keep manuscript text, inline abstract labels, numbered headings and compact tables',()=>{
  const templateLayout = {
    page:{width:522,height:737,left:41.1,right:41.1,top:39.65,bottom:62.35,header:36.85,footer:28.35,gridLine:14.25},
    styles:{body:{size:9,firstIndent:18,firstIndentChars:2,lineHeight:14.25,lineRule:'exact',align:'justify'},
      title:{size:14,align:'left',bold:false,eastAsiaFont:'黑体'},
      heading1:{size:10.5,before:8,after:8},abstract:{size:9,eastAsiaFont:'楷体'},abstractLabel:{size:9,eastAsiaFont:'黑体'},
      keywords:{size:9,eastAsiaFont:'楷体'},keywordsLabel:{size:9,eastAsiaFont:'黑体'},
      referencesHeading:{size:9},reference:{size:7.5,leftIndent:21,firstIndent:-21,lineHeight:13,lineRule:'exact'},
      tableCaption:{size:9,align:'center'},tableText:{size:7.5}},
    numberHeadings:true,threeLineTable:true,superscriptCitations:true,pageNumbers:true,pageNumberPosition:'header',firstPageNumber:false,
  };
  const text = '# 实际论文标题\n\n# 摘要\n\n根据材料得到摘要文字 [1]。\n**关键词**：数据库；**检索**\n\n# 引言\n\n保留正文与数据 x₁ [1]。\n\n## 相关工作\n\n- 研究步骤\n\n表 1 合成测试\n\n| 方法 | 结果 |\n| --- | --- |\n| A | 3 |\n\n# 参考文献\n\n[1] 真实来源单位。';
  const result = files({text,templateLayout});
  const doc = result['word/document.xml'], styles = result['word/styles.xml'];
  for (const [name,content] of Object.entries(result)) assert.equal(XMLValidator.validate(content),true,name);
  assert.match(doc,/<w:pgSz w:w="10440" w:h="14740"\/>/);
  assert.match(doc,/<w:docGrid w:type="lines" w:linePitch="285"\/>/);
  assert.match(doc,/<w:headerReference w:type="default" r:id="header"\/>.*<w:titlePg\/>/);
  assert.match(result['word/header1.xml'],/w:instr=" PAGE "/);
  const paragraphs = doc.match(/<w:p>.*?<\/w:p>/g);
  const abstract = paragraphs.find(paragraph=>paragraph.includes('根据材料'));
  assert.match(abstract,/w:pStyle w:val="Abstract".*w:eastAsia="黑体".*摘要.*：.*根据材料/);
  const keywords = paragraphs.find(paragraph=>paragraph.includes('数据库；'));
  assert.match(keywords,/w:pStyle w:val="Keywords".*<w:b\/>.*检索/);
  assert.match(doc,/Heading1.*?<w:ilvl w:val="0"\/><w:numId w:val="1"\/>.*?引言/);
  assert.match(doc,/Heading2.*?<w:ilvl w:val="1"\/><w:numId w:val="1"\/>.*?相关工作/);
  assert.match(doc,/ListParagraph.*?<w:numId w:val="2"\/>/);
  assert.match(result['word/numbering.xml'],/w:lvlText w:val="%1\.%2"/);
  assert.match(doc,/w:vertAlign w:val="superscript".*?\[1\]/);
  assert.match(doc,/w:tblCellMar><w:top w:w="0"/);
  assert.match(doc,/w:tcBorders><w:bottom w:val="single" w:sz="4"/);
  const reference = paragraphs.find(paragraph=>paragraph.includes('真实来源'));
  assert.match(reference,/ReferenceEntry.*\[1\].*<w:tab\/>.*真实来源/);
  assert.doesNotMatch(reference,/superscript/);
  assert.match(styles,/firstLineChars="200"/);
  assert.match(styles,/w:styleId="TableText".*?<w:sz w:val="15"/);
});

test('thesis image paragraphs expand for inline figures despite fixed body spacing and a document grid', () => {
  const image = { type:'image', id:'figure', png:{ bytes:Uint8Array.of(1), width:900, height:500 }, description:'测试流程' };
  const templateLayout = { page:{ gridLine:23 }, styles:{ body:{ before:0, after:0, lineHeight:23, lineRule:'exact' } } };
  const members = unzipSync(buildReviewDocx({ documentStyle:'thesis', templateLayout,
    structuredBlocks:[{ type:'paragraph', text:'正文' },image,{ type:'caption', text:'图 1 测试流程' }] }));
  const document = strFromU8(members['word/document.xml']);
  const styles = strFromU8(members['word/styles.xml']);
  const paragraph = document.match(/<w:p>[^]*?<\/w:p>/g).find(value => value.includes('<wp:inline'));
  assert.match(styles,/<w:spacing w:before="0" w:after="0" w:line="460" w:lineRule="exact"\/>/);
  assert.match(paragraph,/<w:keepNext\/><w:snapToGrid w:val="0"\/><w:spacing w:line="240" w:lineRule="auto"\/>/);
  assert.match(paragraph,/<w:ind w:firstLine="0" w:firstLineChars="0"\/><w:jc w:val="center"\/>/);
  assert.match(paragraph,/<wp:extent cx="\d+" cy="\d+"\/>/);
});
