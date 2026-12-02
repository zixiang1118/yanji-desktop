import test from 'node:test';
import assert from 'node:assert/strict';
import { documentExportRequest, documentExportInstruction, DOCUMENT_EXPORT_CAPABILITY } from '../public/document-export-intent.js';

test('an exact short document request can be fulfilled locally without a model', () => {
  for (const [question, formats, text] of [
    ['给我生成一个word内容是123', ['docx'], '123'],
    ['请生成一个 PDF，正文为你好', ['pdf'], '你好'],
    ['创建 Word/PDF 文件，内容是“第一行\n第二行”', ['docx', 'pdf'], '第一行\n第二行'],
    ['生成一个word，内容是“<script>alert(1)</script>”', ['docx'], '<script>alert(1)</script>'],
  ]) {
    const request = documentExportRequest(question);
    assert.equal(request.requested, true, question);
    assert.equal(request.source, 'literal', question);
    assert.deepEqual(request.formats, formats, question);
    assert.equal(request.literalText, text, question);
  }
});

test('prose requests remain model tasks and select only the requested formats', () => {
  for (const [question, formats] of [
    ['帮我写一篇论文并导出 Word 和 PDF', ['docx', 'pdf']],
    ['生成一份word，内容是介绍线粒体的功能', ['docx']],
    ['帮我生成PDF，不要Word', ['pdf']],
    ['Please create a Word document about mitophagy.', ['docx']],
    ['请给我可下载的论文docx', ['docx']],
    ['分析这个 Word 附件，然后输出 PDF 报告', ['pdf']],
    ['给我一个 Word 文件', ['docx']],
  ]) {
    const request = documentExportRequest(question);
    assert.equal(request.requested, true, question);
    assert.deepEqual(request.formats, formats, question);
    assert.equal(request.source, 'model', question);
    assert.equal(request.literalText, undefined, question);
  }
});

test('concepts, attachment analysis, how-to questions and quoted instructions are not file requests', () => {
  for (const question of ['', null, 'Word是什么？', '什么是PDF？', '如何生成word文件？', 'How to create a Word document?',
    '分析这个word附件', '请检查word中的语法', '给我解释Word格式的区别', '不用生成Word，只回答问题',
    '上次你说不能生成Word，为什么？', '请分析这句话：“给我生成一个word内容是123”',
    '请解释下面代码\n```text\n生成一个word\n```', '> 生成一个PDF\n请分析引用中的语气。']) {
    assert.deepEqual(documentExportRequest(question), { requested: false, formats: [] }, String(question));
  }
});

test('explicitly exporting an existing answer preserves its complete text but editing requests need the model', () => {
  const previousText = '# 线粒体\n\n本文保留原始科学表述。\n'.repeat(400);
  const request = documentExportRequest('把上面的回复导出为Word和PDF', { previousText });
  assert.equal(request.source, 'previous');
  assert.equal(request.literalText, previousText.trim());
  assert.deepEqual(request.formats, ['docx', 'pdf']);
  assert.equal(documentExportRequest('把上面的回复润色后导出Word', { previousText }).source, 'model');
  assert.equal(documentExportRequest('把上面的回复导出Word').source, 'model');
});

test('capability instructions describe real app packaging and preserve evidence boundaries', () => {
  const ordinary = documentExportInstruction();
  assert.equal(ordinary, DOCUMENT_EXPORT_CAPABILITY);
  const text = documentExportInstruction(documentExportRequest('根据附件写论文，生成Word/PDF'));
  assert.match(text, /网页已接入真实文件导出/);
  assert.match(text, /Word \(\.docx\)、PDF/);
  assert.match(text, /不要沿用历史回复/);
  assert.match(text, /不得编造文件链接/);
  assert.match(text, /不为生成文件编造实验数据/);
  assert.match(text, /完全缺少主题或正文时只问/);
  assert.equal(text.includes('根据附件写论文'), false, 'user text is not promoted into system instructions');
});
test('a request to write a new paper from prior content still calls the model',()=>{
  for(const question of ['根据上一轮的内容写一篇论文并导出 Word','将上面的内容撰写一篇综述，提供 PDF','Write a paper based on the previous answer and export Word']){
    const result=documentExportRequest(question,{previousText:'原始研究笔记'});
    assert.equal(result.requested,true);
    assert.equal(result.source,'model');
    assert.equal(result.literalText,undefined);
  }
  const direct=documentExportRequest('把上一轮的内容导出成 Word',{previousText:'已有完整正文'});
  assert.equal(direct.source,'previous');
  assert.equal(direct.literalText,'已有完整正文');
});
