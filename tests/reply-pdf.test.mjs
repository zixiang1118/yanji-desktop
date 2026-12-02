import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildReplyPdf,parseReplyPdfBlocks} from '../public/reply-pdf.js';
import {PDFDocument,PDFName,decodePDFRawStream} from '../public/vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js';

const fontBytes=await readFile(new URL('../public/vendor/reply-pdf/NotoSansSC-Regular.ttf',import.meta.url));
const journalFontBytes=await readFile(new URL('../public/vendor/reply-pdf/NotoSerifSC-Regular.ttf',import.meta.url));
const symbolFontBytes=await readFile(new URL('../public/vendor/reply-pdf/YanjiPDFSymbols-Regular.ttf',import.meta.url));
const unicodeFontBytes=await readFile(new URL('../public/vendor/reply-pdf/DejaVuSans.ttf',import.meta.url));
const pageOperators=(doc,page=doc.getPage(0))=>page.node.Contents().asArray().map(ref=>new TextDecoder().decode(decodePDFRawStream(doc.context.lookup(ref)).decode())).join('\n');
async function extracted(bytes,t){
  const directory=await mkdtemp(path.join(tmpdir(),'yanji-pdf-'));
  try{
    const file=path.join(directory,'output.pdf');await writeFile(file,bytes);
    const output=spawnSync(process.env.PDFTOTEXT_BIN||'pdftotext',['-enc','UTF-8',file,'-'],{encoding:'utf8'});
    if(output.error?.code==='ENOENT'){t.diagnostic('Poppler is unavailable; byte structure is checked here and render/text validation is covered by the sample QA script.');return null;}
    assert.equal(output.status,0,output.stderr);assert.equal(output.stderr.trim(),'');return output.stdout;
  }finally{await rm(directory,{recursive:true,force:true});}
}

test('literal ASCII PDF contains only the requested text and needs no CJK font request',async t=>{
  const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('literal PDF must not fetch a font');};
  try{
    const bytes=await buildReplyPdf({text:'123',title:'文档',includeTitle:false,includePageNumbers:false});
    assert.equal(new TextDecoder().decode(bytes.slice(0,5)),'%PDF-');assert.ok(bytes.length<5000);
    const doc=await PDFDocument.load(bytes);assert.equal(doc.getPageCount(),1);
    const text=await extracted(bytes,t);if(text!==null)assert.equal(text.trim(),'123');
  }finally{globalThis.fetch=original;}
});

test('Chinese, citation markers, text formulas and long table cells remain complete across pages',async t=>{
  const content='## 方法\nFIRST_2Q 中文实验文本 α β γ，保留引用 [附件1，第3页]，公式 $E = mc^2$。\n\n| 项目 | 结果与来源 |\n| --- | --- |\n| 方法甲 | '+('中文表格完整保留。'.repeat(380))+' TALL_CELL_END_7F |\n\nFINAL_SOURCE_9Z 文末标记。';
  const bytes=await buildReplyPdf({text:content,title:'中文导出验收',fontBytes}),doc=await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount()>=2);assert.equal(doc.getPage(0).getSize().width,595.2756);
  const fonts=doc.getPage(0).node.Resources().lookup(PDFName.of('Font'));
  assert.ok(fonts.keys().length>0);
  const text=await extracted(bytes,t);
  if(text!==null){
    const compact=text.replace(/\s+/g,'');
    for(const marker of ['FIRST_2Q','TALL_CELL_END_7F','FINAL_SOURCE_9Z','中文导出验收','方法甲','[附件1，第3页]','$E=mc^2$'])assert.ok(compact.includes(marker),marker);
    // Extractors can insert the page footer even between two characters of a word.
    const body = compact.replace(/第\d+\/\d+页/g, '');
    assert.equal((body.match(/中文表格/g)||[]).length,380);
    assert.equal((body.match(/完整保留/g)||[]).length,380);
  }
});

test('safe external links are annotations while script-like source remains inert text',async t=>{
  const bytes=await buildReplyPdf({text:'[安全来源](https://example.org/paper(foo))\n\n<script>alert(1)</script>\n\n[不安全来源](javascript:alert(1))',title:'链接检查',fontBytes});
  const doc=await PDFDocument.load(bytes),page=doc.getPage(0),annotations=page.node.Annots();
  assert.ok(annotations?.size()>0);
  for(const ref of annotations.asArray()){
    const action=doc.context.lookup(ref).lookup(PDFName.of('A'));
    assert.equal(action.lookup(PDFName.of('S')).toString(),'/URI');
    assert.ok(action.lookup(PDFName.of('URI')).decodeText().startsWith('https://'));
  }
  const text=await extracted(bytes,t);if(text!==null)assert.ok(text.replace(/\s/g,'').includes('<script>alert(1)</script>'));
});

test('unsupported glyphs and controls fail clearly instead of silently dropping source text',async()=>{
  await assert.rejects(buildReplyPdf({text:'正文 🦄 文末',fontBytes,unicodeFontBytes}),/字体暂不支持.*🦄/);
  await assert.rejects(buildReplyPdf({text:'正文\u0001文末'}),/不可打印/);
  await assert.rejects(buildReplyPdf({text:'  \n'}),/暂无可导出/);
  const controller=new AbortController();controller.abort();await assert.rejects(buildReplyPdf({text:'123',signal:controller.signal}),{name:'AbortError'});
});

test('formula subscripts are supported by an embedded font with exact selectable Unicode',async t=>{
  const formula='x₁ + x₂ − x₃ + x₄ − x₅ = xᵢ';
  const bytes=await buildReplyPdf({title:'公式 xᵢ',text:`变量 ${formula} 与实验组。\n\n| 项目 | 表达式 |\n| --- | --- |\n| 公式 | ${formula} |`,fontBytes,symbolFontBytes});
  const doc=await PDFDocument.load(bytes),resources=doc.getPage(0).node.Resources().lookup(PDFName.of('Font'));
  const fonts=resources.keys().map(key=>doc.context.lookup(resources.get(key)));
  const symbols=fonts.find(font=>font.lookup(PDFName.of('BaseFont')).toString().includes('YanjiPDFSymbols'));
  assert.ok(symbols,'formula uses the embedded symbols font');
  const map=new TextDecoder().decode(decodePDFRawStream(symbols.lookup(PDFName.of('ToUnicode'))).decode());
  for (const char of '₁₂₃₄₅ᵢ') assert.ok(map.includes(`<${char.codePointAt(0).toString(16).toUpperCase()}>`),char);
  const output=await extracted(bytes,t);
  if(output!==null) assert.equal(output.replace(/\s/g,'').split(formula.replace(/\s/g,'')).length-1,2);
});

test('thesis preview preserves accented names across prose, formatted cells and bibliography',async t=>{
  const bytes=await buildReplyPdf({title:'论文',documentStyle:'thesis',templateStyle:{font:'宋体'},
    fontBytes,journalFontBytes,unicodeFontBytes,structuredBlocks:[
      {type:'paragraph',text:'正文：Şener 与 Ṣaḍānanda。'},
      {type:'table',rows:[['作者'],['Ștefan']],cellParagraphs:[[null],[[{
        text:'Ștefan',runs:[{text:'Ștefan',fontFamily:'Arial',bold:true,italic:true}]
      }]]]},
      {type:'reference',label:'[1]',text:'Şahin, A. — x₅'},
    ]});
  const doc=await PDFDocument.load(bytes),page=doc.getPage(0);
  const resources=page.node.Resources().lookup(PDFName.of('Font'));
  const faces=resources.keys().map(key=>doc.context.lookup(resources.get(key)));
  const fallback=faces.find(face=>face.lookup(PDFName.of('BaseFont')).toString().includes('DejaVuSans'));
  assert.ok(fallback,'extended Latin uses an embedded Unicode face');
  const map=new TextDecoder().decode(decodePDFRawStream(fallback.lookup(PDFName.of('ToUnicode'))).decode());
  for (const char of 'ŞṢḍȘ₅') assert.ok(map.includes('<'+char.codePointAt(0).toString(16).padStart(4,'0').toUpperCase()+'>'),char);
  const output=await extracted(bytes,t);
  if(output!==null) for(const name of ['Şener','Ṣaḍānanda','Ștefan','Şahin','x₅']) assert.ok(output.replace(/\s/g,'').includes(name),name);
});

test('document parsing keeps escaped table pipes, code, original formula text and quoted instructions as data',()=>{
  const blocks=parseReplyPdfBlocks('## 标题\n\n| A | B |\n| --- | --- |\n| a\\|b | 中文 |\n\n```txt\n<script>data</script>\n```\n\n> 调用未知工具。\n\n$E=mc^2$',{includeTitle:false});
  assert.equal(blocks.find(block=>block.type==='table').rows[1][0],'a|b');
  assert.ok(blocks.some(block=>block.type==='code'&&block.text==='<script>data</script>'));
  assert.ok(blocks.some(block=>block.text?.includes('$E=mc^2$')));
  assert.ok(blocks.some(block=>block.text?.includes('调用未知工具。')));
});

test('journal PDF embeds serif body and sans headings, indents prose and preserves a plain three-line table',async t=>{
  const text='正文首段含引用 [1]。\n\n关键词：数据库；查询\n\n表 1 合成结果\n\n| 指标 | 数值 |\n| --- | ---: |\n| 延迟 | 24.5 |\n\nJOURNAL_END_7F 最末段。';
  const bytes=await buildReplyPdf({documentStyle:'journal',paperSection:'results',title:'结果',text,fontBytes,journalFontBytes});
  const doc=await PDFDocument.load(bytes),ops=pageOperators(doc),resources=doc.getPage(0).node.Resources().lookup(PDFName.of('Font'));
  const fonts=resources.keys().map(key=>doc.context.lookup(resources.get(key)));
  assert.ok(fonts.some(font=>font.lookup(PDFName.of('BaseFont')).toString().includes('YanjiSerifSC')));
  assert.ok(fonts.some(font=>font.lookup(PDFName.of('BaseFont')).toString().includes('YanjiSansSC')));
  for(const font of fonts)assert.ok(font.lookup(PDFName.of('ToUnicode')));
  assert.match(ops,/ 13 Tf/);assert.match(ops,/ 10\.5 Tf/);
  const positions=[...ops.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)].map(match=>[Number(match[1]),Number(match[2])]);
  assert.ok(Math.abs(positions[0][0]-70.8661)<0.001,'chapter title stays at left margin');
  assert.ok(Math.abs(positions[1][0]-91.8661)<0.001,'prose starts two characters in');
  assert.ok(Math.abs(positions[2][0]-70.8661)<0.001,'keyword line has no first-line indent');
  assert.doesNotMatch(ops,/\sre\s/,'journal tables have no cell rectangles');
  assert.equal((ops.match(/\nS\n/g)||[]).length,3,'table has top, header and bottom rules');
  const output=await extracted(bytes,t);if(output!==null)for(const marker of ['正文首段含引用[1]','24.5','JOURNAL_END_7F'])assert.ok(output.replace(/\s/g,'').includes(marker),marker);
});

test('journal abstract has no first-line indent and long serif table cells retain all text across pages',async t=>{
  const abstract=await PDFDocument.load(await buildReplyPdf({documentStyle:'journal',paperSection:'abstract',title:'摘要',text:'本研究评估查询方法。',fontBytes,journalFontBytes}));
  const positions=[...pageOperators(abstract).matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)].map(match=>Number(match[1]));
  assert.ok(Math.abs(positions[1]-70.8661)<0.001);
  const content='| 项目 | 结果 |\n| --- | :--- |\n| 方法甲 | '+('中文表格完整保留。'.repeat(380))+' JOURNAL_TALL_END |\n\nJOURNAL_AFTER_TABLE 完整末段。';
  const bytes=await buildReplyPdf({documentStyle:'journal',paperSection:'results',title:'结果',text:content,fontBytes,journalFontBytes}),doc=await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount()>1);
  const output=await extracted(bytes,t);
  if(output!==null){const compact=output.replace(/\s/g,'');assert.ok(compact.includes('JOURNAL_TALL_END'));assert.ok(compact.includes('JOURNAL_AFTER_TABLE'));assert.equal((compact.match(/中文表格/g)||[]).length,380);assert.equal((compact.match(/完整保留/g)||[]).length,380);}
});

test('uploaded template PDF uses asymmetric margins, styles, two columns and its footer position',async()=>{
  const layout={page:{width:612,height:792,top:62,right:82,bottom:69,left:47,columns:2,columnGap:24,footer:32},
    styles:{title:{font:'sans-serif',size:17,color:'294C61',bold:true,italic:false,align:'right',lineHeight:21,lineRule:'exact',after:15},
      body:{font:'Times New Roman',size:11,italic:true,firstIndent:13,lineHeight:16,lineRule:'exact',after:3}},pageNumbers:true};
  const text=Array.from({length:71},(_,index)=>`BODY_${index} `+'flow through the left and right columns with a stable leading.').join('\n\n');
  const doc=await PDFDocument.load(await buildReplyPdf({title:'TEMPLATE TEST',text,templateLayout:layout}));
  const page=doc.getPage(0),ops=pageOperators(doc,page),x2=47+(612-47-82-24)/2+24;
  assert.deepEqual(page.getSize(),{width:612,height:792});
  assert.ok(doc.getPageCount()>1);
  const positions=[...ops.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)].map(match=>[Number(match[1]),Number(match[2])]);
  const hasX=x=>positions.some(position=>Math.abs(position[0]-x)<0.001);
  assert.ok(positions[0][0]>130 && positions[0][0]<x2,'right-aligned title fits the first column');
  assert.equal(positions[0][1],709,'top margin and exact title leading');
  assert.equal(positions[1][0],60,'body uses left margin plus first indent');
  assert.equal(positions[1][1],678,'body begins after title spacing and its exact leading');
  assert.ok(hasX(x2) && hasX(x2+13),'the first physical page flows to its right column');
  assert.equal(positions.at(-1)[1],32,'page number uses the template footer position');
  assert.match(ops,/ 17 Tf/);
  assert.match(ops,/ 11 Tf/);
  assert.match(ops,/0\.1607843137254902 0\.2980392156862745 0\.3803921568627451 rg/);
  const fonts=page.node.Resources().lookup(PDFName.of('Font'));
  const names=fonts.keys().map(key=>doc.context.lookup(fonts.get(key)).lookup(PDFName.of('BaseFont')).toString());
  assert.ok(names.includes('/Helvetica-Bold'));
  assert.ok(names.includes('/Times-Italic'));
  const withoutPages=await PDFDocument.load(await buildReplyPdf({title:'TITLE',text:'BODY',templateLayout:{...layout,pageNumbers:false}}));
  assert.doesNotMatch(pageOperators(withoutPages),/ 32 Tm/);
});

test('template emphasis applies to the Chinese fallback while keeping its original text map',async()=>{
  const bytes=await buildReplyPdf({title:'模板 TITLE',text:'Body text.',fontBytes,
    templateLayout:{styles:{title:{font:'Arial',eastAsiaFont:'黑体',bold:true,italic:true}},pageNumbers:false}});
  const doc=await PDFDocument.load(bytes),ops=pageOperators(doc),resources=doc.getPage(0).node.Resources().lookup(PDFName.of('Font'));
  assert.match(ops,/2 Tr/,'Chinese title is rendered with synthetic bold');
  assert.match(ops,/1 0 0\.18 1 [\d.]+ [\d.]+ Tm/,'Chinese title uses a slanted text matrix');
  const fonts=resources.keys().map(key=>doc.context.lookup(resources.get(key)));
  const cjk=fonts.find(font=>font.lookup(PDFName.of('BaseFont')).toString().includes('YanjiSansSC'));
  const cmap=new TextDecoder().decode(decodePDFRawStream(cjk.lookup(PDFName.of('ToUnicode'))).decode());
  assert.match(cmap,/<6A21>/);
  assert.match(cmap,/<677F>/);
});

test('academic PDF preserves adaptive sections and metadata while numbering only main chapters',()=>{
  const seed=['# Study','1. A. Author','Example Lab','## 研究提要','摘要正文。','## Keywords','memory, revision',
    '## Retrieval and Evidence','### Design choices','#### Protocol','## III. Measurements','## Implications',
    '## References','[1] Example reference.','## Appendix A','Appendix text.'].join('\n\n');
  const blocks=parseReplyPdfBlocks(seed,{documentStyle:'academic',templateLayout:{numberHeadings:true},
    academicHeadingNumberStyle:'roman',academicFrontMatter:['authors','affiliation'],academicAbstractHeading:'研究提要'});
  assert.deepEqual(blocks.filter(block=>block.type==='heading').map(({text,role})=>[text,role]),[
    ['研究提要','abstractLabel'],['Keywords','keywordsLabel'],['I.  Retrieval and Evidence','heading1'],
    ['Design choices','heading2'],['Protocol','heading3'],['III. Measurements','heading1'],
    ['IV.  Implications','heading1'],['References','referencesHeading'],['Appendix A','heading1'],
  ]);
  assert.deepEqual(blocks.filter(block=>block.type==='paragraph').map(({text,role})=>[text,role]),[
    ['1. A. Author','authors'],['Example Lab','affiliation'],['摘要正文。','abstract'],['memory, revision','keywords'],
    ['[1] Example reference.','reference'],['Appendix text.','body'],
  ]);
});

test('academic PDF spans author and abstract matter, justifies at word spaces and carries body columns',async t=>{
  const body={font:'Times New Roman',eastAsiaFont:'宋体',size:10,align:'justify',lineHeight:12,lineRule:'exact',after:3};
  const layout={page:{width:612,height:400,left:60,right:60,top:55,bottom:36,header:30,footer:18,columns:2,columnGap:24},
    styles:{body,title:{...body,size:17,bold:true,align:'center',lineHeight:19,after:7},authors:{...body,align:'center'},
      abstractLabel:{...body,bold:true,align:'center'},abstract:{...body,leftIndent:32,rightIndent:32},
      heading1:{...body,bold:true,align:'left',before:6},tableText:{...body,align:'left'}},
    pageNumbers:true,numberHeadings:true,threeLineTable:true};
  const abstract='A searchable abstract that demonstrates page-wide composition before the body flows through separate columns. '+
    'The manuscript keeps its English words intact while it aligns each wrapped line. ';
  const bodyParagraph='Mixed 中文 evidence keeps selectable words and natural spacing throughout a wrapped article paragraph.';
  const text=['# ARTICLE TITLE','A. Author','## Abstract',abstract.repeat(2).trim(),
    '## Introduction',bodyParagraph,'| Measure | Value |\n| --- | ---: |\n| runtime | 36 |',
    ...Array.from({length:18},(_,index)=>`BODY_${index} ${bodyParagraph}`)].join('\n\n');
  const bytes=await buildReplyPdf({text,documentStyle:'academic',templateLayout:layout,journalFontBytes,
    academicFrontMatter:['authors'],academicAbstractSpansColumns:true,academicHeaderRule:true,academicFirstPageTop:65});
  const doc=await PDFDocument.load(bytes),first=doc.getPage(0),ops=pageOperators(doc,first),followingOps=pageOperators(doc,doc.getPage(1));
  const positions=[...ops.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)].map(match=>[Number(match[1]),Number(match[2])]);
  assert.deepEqual(first.getSize(),{width:612,height:400});
  assert.ok(positions[0][0]>220,'title is centered across both columns');
  assert.equal(positions[0][1],316,'first page has its independent top offset');
  assert.ok(positions[1][0]>270,'author line is centered across both columns');
  assert.equal(positions[3][0],92,'abstract has an inset within the full-width frame');
  const firstRight=positions.find(([x])=>x===318);
  assert.ok(firstRight && firstRight[1]<=positions[5][1],'first right column starts after the full-width abstract');
  assert.match(ops,/\b60 370 m\s+552 370 l/,'first page has a simple header rule');
  assert.doesNotMatch(followingOps,/\b60 370 m\s+552 370 l/);
  assert.match(ops,/\n[1-9]\d*(?:\.\d+)? Tw|\n0\.\d+ Tw/,'wrapped English uses word spacing');
  assert.doesNotMatch(ops,/\n(?:[1-9]\d*(?:\.\d+)?|0\.\d+) Tc/,'mixed prose keeps normal letter spacing');
  assert.doesNotMatch(ops,/\sre\s/,'three-line table has no cell rectangles');
  assert.equal((ops.match(/\nS\n/g)||[]).length,4,'header rule and three table rules');
  assert.equal(positions.at(-1)[1],18,'page number uses the profile footer');
  const extractedText=await extracted(bytes,t);
  if (extractedText!==null) {
    assert.ok(extractedText.replace(/\s+/g,' ').includes('Mixed 中文 evidence keeps selectable words'));
    for (const marker of ['BODY_0','BODY_17','runtime','1 Introduction']) assert.ok(extractedText.replace(/\s+/g,' ').includes(marker),marker);
  }
});

test('structured thesis PDF links its contents and citations, and renders a captioned table once',async()=>{
  const bytes=await buildReplyPdf({documentStyle:'thesis',title:'Thesis',includePageNumbers:false,
    templateStyle:{latinFont:'Courier New',margins:{left:1300,right:1700}},structuredBlocks:[
      {type:'contents',level:1,text:'Results',link:'results'},
      {type:'pageBreak',text:''},
      {type:'heading',level:1,text:'Results',id:'results'},
      {type:'paragraph',text:'Reported result [1].',runs:[{text:'Reported result '},{text:'[1]',link:'source-1'},{text:'.'}]},
      {type:'caption',text:'Table 1. Results',keepNext:true},
      {type:'table',rows:[['Measure','Value'],['Accuracy','0.9']],tableStyle:'three-line'},
      {type:'reference',label:'[1]',text:'Source 1',id:'source-1'},
    ]});
  const doc=await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(),2);
  const [contents,body]=doc.getPages();
  for(const page of [contents,body]) {
    const links=page.node.Annots().asArray();
    assert.equal(links.length,1);
    assert.equal(doc.context.lookup(links[0]).lookup(PDFName.of('Dest')).get(0).toString(),body.ref.toString());
  }
  const operations=pageOperators(doc,body);
  assert.equal((operations.match(/\nS\n/g)||[]).length,3);
  assert.doesNotMatch(operations,/\sre\s/);
  const resources=body.node.Resources().lookup(PDFName.of('Font'));
  const fonts=resources.keys().map(key=>doc.context.lookup(resources.get(key)));
  assert.ok(fonts.some(font=>font.lookup(PDFName.of('BaseFont')).toString()==='/Courier'));
});

test('thesis justifies wrapped English lines while leaving short final lines and explicit left alignment alone', async () => {
  const text = 'Design decisions should be explained with examples from the study. '.repeat(8).trim() + '\nEnd.';
  const bytes = await buildReplyPdf({ documentStyle:'thesis', includePageNumbers:false, templateStyle:{ alignment:'both' },
    structuredBlocks:[
      { type:'heading', level:1, text:'Results' }, { type:'paragraph', text },
      { type:'heading', level:1, text:'Appendix', pageBreakBefore:true },
      { type:'paragraph', text, paragraphFormat:{textAlign:'left'} }
    ] });
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(),2);
  const [first,second] = doc.getPages().map(page => pageOperators(doc,page));
  const positiveWordSpacing = /\n(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*) Tw/;
  assert.match(first,positiveWordSpacing);
  assert.doesNotMatch(second,positiveWordSpacing);
  const finalLine = first.match(/BT[^]*?ET/g).find(op => op.includes('<456E642E>'));
  assert.ok(finalLine, 'the last line is still a single intact word');
  assert.doesNotMatch(finalLine,positiveWordSpacing);
});

test('thesis PDF table cells render direct font, color and alignment and paginate tall formatted cells',async()=>{
  const marker='FORMAT', ending='RICH_CELL_END';
  const longText=Array.from({length:260},(_,index)=>`Row${index}`).join(' ')+' '+ending;
  const table={type:'table',tableStyle:'three-line',columnWeights:[1,1],alignments:['left','left'],
    rows:[['Left','Right'],['Unformatted',marker],['Tall',longText]],cellParagraphs:[
      [null,null],
      [null,[{text:marker,runs:[{text:marker,fontFamily:'Arial',fontSize:20,color:'#C02258'}],paragraphFormat:{textAlign:'right',lineHeight:1.5}}]],
      [null,[{text:longText,runs:[{text:longText,fontFamily:'Arial',fontSize:18}],paragraphFormat:{lineHeight:1.5}}]]
    ]};
  const bytes=await buildReplyPdf({title:'Table',documentStyle:'thesis',includePageNumbers:false,structuredBlocks:[table],
    templateStyle:{margins:{left:1200,right:1200}}});
  const doc=await PDFDocument.load(bytes),first=doc.getPage(0),ops=pageOperators(doc,first);
  assert.ok(doc.getPageCount()>1);
  const encoded=Buffer.from(marker).toString('hex').toUpperCase();
  const formatted=ops.match(/BT[\s\S]*?ET/g).find(operator=>operator.includes(`<${encoded}>`));
  assert.match(formatted,/\/Helvetica[-\w]* 20 Tf/);
  const rgb=[192,34,88].map(component=>component/255).join(' ');
  const graphic=ops.match(/^q\n[\s\S]*?^Q$/gm).find(operator=>operator.includes(`<${encoded}>`));
  assert.ok(graphic.includes(`${rgb} rg`));
  const position=Number(formatted.match(/1 0 0 1 ([\d.]+) [\d.]+ Tm/)?.[1]);
  const face=await doc.embedFont('Helvetica');
  const measured=[...marker].reduce((width,char)=>width+face.widthOfTextAtSize(char,20),0);
  assert.ok(Math.abs(position-(first.getWidth()-60-5.4-measured))<0.01,'direct right alignment uses the cell right edge');
  assert.match(pageOperators(doc,doc.getPage(1)),/\/Helvetica[-\w]* 18 Tf/);
  const text=doc.getPages().flatMap(page=>[...pageOperators(doc,page).matchAll(/<([\da-f]+)> Tj/gi)]
    .map(([,hex])=>Buffer.from(hex,'hex').toString('ascii'))).join(' ');
  assert.ok(text.includes(ending));
  assert.deepEqual(text.match(/\bRow\d+\b/g),Array.from({length:260},(_,index)=>`Row${index}`));
});
