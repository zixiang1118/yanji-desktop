import test from 'node:test';
import assert from 'node:assert/strict';
import {paperOutputInstruction,parsePaperReply,safePaperDraft,resolvePaperDeliverable} from '../public/paper-deliverable.js';

const envelope=(body,notes='',section='abstract')=>`[YANJI_PAPER_BODY:${section}]\n${body}\n[/YANJI_PAPER_BODY]${notes?`\n[YANJI_PAPER_NOTES]\n${notes}\n[/YANJI_PAPER_NOTES]`:''}`;
const message=(text,extra={})=>({role:'assistant',workspace:'paper',paperSection:'abstract',text,status:'complete',...extra});

test('section output contract separates manuscript prose from commentary without changing section identity',()=>{
  for(const id of ['abstract','introduction','methods','results','discussion','conclusion']){
    const instruction=paperOutputInstruction(id);assert.ok(instruction.includes(`[YANJI_PAPER_BODY:${id}]`));assert.ok(instruction.includes('[/YANJI_PAPER_BODY]'));
    assert.match(instruction,/只有咨询、追问或尚无可写正文时，仅输出说明块/);assert.match(instruction,/只导出正文/);
    assert.match(instruction,/正文块内不重复“摘要”“引言”等章节总标题/);assert.match(instruction,/保留结构式摘要的目的、方法、结果、结论等必要小标题/);
  }
  for(const id of ['constructor','__proto__','unknown','',null,{}])assert.equal(paperOutputInstruction(id),'');
});

test('one complete matched body is the only auto-exportable model content; surrounding prose stays in notes',()=>{
  const text='下面给出修改版本。\n'+envelope('研究对象为24份样本，主要描述性差异为15%。[来源1]','未提供推断统计，请补充。')+'\n如需进一步修改，请提供期刊要求。';
  const parsed=parsePaperReply(text,'abstract');assert.equal(parsed.body,'研究对象为24份样本，主要描述性差异为15%。[来源1]');
  assert.equal(parsed.complete,true);assert.equal(parsed.needsConfirmation,false);assert.equal(parsed.source,'marked');
  assert.ok(parsed.notes.includes('下面给出'));assert.ok(parsed.notes.includes('未提供推断统计'));assert.ok(parsed.notes.includes('期刊要求'));
  assert.ok(!parsed.notes.includes('YANJI_PAPER_'));assert.ok(!parsed.body.includes('推断统计'));
});

test('streamed fragments never expose transport prefixes or become exportable before completion',()=>{
  const full=envelope('正文第一段。\n\n正文第二段。','修改了句序。');
  for(let index=1;index<=full.length;index++){
    const parsed=parsePaperReply(full.slice(0,index),'abstract',{streaming:true});assert.equal(parsed.complete,false);
    assert.ok(!parsed.body.includes('[YANJI_'));assert.ok(!parsed.body.includes('[/YANJI_'));
    assert.ok(!parsed.notes.includes('[YANJI_'));assert.ok(!parsed.notes.includes('[/YANJI_'));
  }
  const partial=parsePaperReply('[YANJI_PAPER_BODY:abstract]\n尚未完成的正文。','abstract');
  assert.equal(partial.body,'尚未完成的正文。');assert.equal(partial.complete,false);assert.equal(partial.needsConfirmation,true);
});

test('multiple, wrong-section, malformed, reversed and fenced boundaries cannot silently export',()=>{
  const bad=[envelope('第一版')+'\n'+envelope('第二版'),envelope('这是引言。','','introduction'),
    '[YANJI_PAPER_BODY:abstract]\n正文\n[/YANJI_PAPER_BOD]',
    '[/YANJI_PAPER_BODY]\n[YANJI_PAPER_BODY:abstract]\n正文',
    '[YANJI_PAPER_BODY:abstract]\n正文\n[YANJI_PAPER_NOTES]\n说明\n[/YANJI_PAPER_NOTES]\n[/YANJI_PAPER_BODY]',
    '```text\n'+envelope('示例，不是用户正文。')+'\n```',
    envelope('正文')+'\n[YANJI_PAPER_NOTES]\n未闭合说明',
    envelope('正文')+'\n[YANJI_PAPER_BODY:results]\n额外内容',
    '[YANJI_PAPER_BODY:abstract] 同行解释\n正文\n[/YANJI_PAPER_BODY]'];
  for(const text of bad){const parsed=parsePaperReply(text,'abstract');assert.equal(parsed.complete,false,text);assert.ok(parsed.needsConfirmation||!parsed.body,text);}
  const empty=parsePaperReply(envelope('','没有足够材料。'),'abstract');assert.equal(empty.body,'');assert.equal(empty.complete,false);
});

test('notes-only clarification never turns into a draft even if it names a paper section',()=>{
  const parsed=parsePaperReply('[YANJI_PAPER_NOTES]\n## 摘要\n请先提供主要结果。\n[/YANJI_PAPER_NOTES]','abstract');
  assert.equal(parsed.source,'none');assert.equal(parsed.body,'');assert.equal(parsed.needsConfirmation,false);assert.match(parsed.notes,/主要结果/);
});

test('historical heading extraction suggests only the selected section and always requires confirmation',()=>{
  const text='下面是引言草稿。\n## 引言\n研究背景与研究缺口。[1]\n\n### 理论背景\n相关研究证据。[2]\n## 修改说明\n简化了过渡句。';
  const parsed=parsePaperReply(text,'introduction');assert.equal(parsed.body,'研究背景与研究缺口。[1]\n\n### 理论背景\n相关研究证据。[2]');
  assert.equal(parsed.source,'heading');assert.equal(parsed.needsConfirmation,true);assert.ok(parsed.notes.includes('简化了过渡句'));
  for(const title of ['# 摘要','**摘要**','摘要：','Abstract','## 1. 摘要（修订稿）']){
    const item=parsePaperReply(`${title}\n本研究评估24份样本。\n写作说明：没有新增统计量。`,'abstract');
    assert.equal(item.body,'本研究评估24份样本。',title);assert.equal(item.needsConfirmation,true);assert.ok(item.notes.includes('没有新增统计量'));
  }
  assert.equal(parsePaperReply('**摘要：** 本研究评估24份样本。\n\n**备注：** 缺少统计检验。','abstract').body,'本研究评估24份样本。');
});

test('structured abstract headings remain manuscript content while keywords and editorial labels end it',()=>{
  const text='## 摘要\n## 目的\n评估方案。\n## 方法\n分析24份样本。\n## 结果\n观察到15%的描述性差异。\n## 结论\n结果仍需外部验证。\n关键词：方案；样本\n修改说明：请补全文献。';
  const parsed=parsePaperReply(text,'abstract');assert.ok(parsed.body.includes('## 结论'));assert.ok(parsed.body.includes('15%'));
  assert.ok(!parsed.body.includes('关键词'));assert.ok(!parsed.body.includes('修改说明'));assert.ok(parsed.notes.includes('关键词'));
  const unstructured=parsePaperReply('## 摘要\n本研究分析24份样本。\n## 方法\n另一完整章节，不应出现在摘要里。','abstract');
  assert.equal(unstructured.body,'本研究分析24份样本。');
  const colon=parsePaperReply('摘要：\n目的：评估方案。\n方法：分析24份样本。\n结果：差异15%。\n结论：需外部验证。','abstract');
  assert.ok(colon.body.includes('结论：需外部验证。'));
});

test('unlabelled prose, duplicated target headings and heading examples remain unconfirmed',()=>{
  for(const text of ['这是摘要正文。\n我已为你优化文字。','# 摘要\n版本一\n# 摘要\n版本二','```markdown\n## 摘要\n标题示例\n```']){
    const parsed=parsePaperReply(text,'abstract');assert.equal(parsed.body,'');assert.equal(parsed.source,'unconfirmed');assert.equal(parsed.needsConfirmation,true);assert.equal(parsed.notes,text);
  }
});

test('confirmed drafts preserve only intended author text and cannot be inherited, empty, oversized or mismatched',()=>{
  assert.deepEqual(safePaperDraft({sectionId:'abstract',text:'  确认后的摘要。  ',confirmed:true,apiKey:'secret',notes:'不导出'},'abstract'),{sectionId:'abstract',text:'确认后的摘要。',confirmed:true});
  for(const draft of [null,{},[],{sectionId:'abstract',text:'',confirmed:true},{sectionId:'introduction',text:'段落',confirmed:true},{sectionId:'abstract',text:'段落',confirmed:false},Object.create({sectionId:'abstract',text:'段落',confirmed:true}),{sectionId:'abstract',text:'x'.repeat(400001),confirmed:true}])assert.equal(safePaperDraft(draft,'abstract'),undefined);
  assert.equal(safePaperDraft({sectionId:'constructor',text:'段落',confirmed:true},'constructor'),undefined);
});

test('deliverable resolution uses saved mode and explicit body trust; model/previous plain flags are insufficient',()=>{
  const marked=message(envelope('真实摘要正文。','修改说明。'));assert.equal(resolvePaperDeliverable(marked).body,'真实摘要正文。');
  const edited=resolvePaperDeliverable({...marked,paperDraft:{sectionId:'abstract',text:'作者确认稿。',confirmed:true}});assert.equal(edited.source,'confirmed');assert.equal(edited.body,'作者确认稿。');assert.equal(edited.notes,'修改说明。');
  const literal=resolvePaperDeliverable(message('123',{documentExport:{source:'literal',plain:true}}));assert.equal(literal.body,'123');assert.equal(literal.source,'literal');assert.equal(literal.complete,true);
  for(const source of ['model','previous']){const parsed=resolvePaperDeliverable(message('正文和模型说明',{documentExport:{source,plain:true}}));assert.equal(parsed.needsConfirmation,true);assert.equal(parsed.body,'');}
  assert.equal(resolvePaperDeliverable(message(envelope('摘要'),{paperSection:'introduction'})).complete,false);
  assert.equal(resolvePaperDeliverable({...marked,status:'generating'}).complete,false);
  assert.equal(resolvePaperDeliverable({...marked,workspace:'daily'}).source,'none');assert.equal(resolvePaperDeliverable({...marked,role:'user'}).source,'none');
  assert.equal(resolvePaperDeliverable(Object.create(marked)).source,'none');
});

test('scientific text and markup-like content stay inert strings; unrelated brackets do not create boundaries',()=>{
  const body='A < B，效应为15%。[来源1]\n<script>alert(1)</script>\n公式 $x^2$。';
  const parsed=parsePaperReply(envelope(body,'HTML示例仅为文本。'),'abstract');assert.equal(parsed.body,body);assert.equal(parsed.complete,true);
  const markerLike=parsePaperReply(envelope('普通正文。\n[YANJI_PAPER_BODY:introduction]\n潜在错误块'),'abstract');assert.equal(markerLike.complete,false);
  const invalid=parsePaperReply(envelope('不能激活未知章节。'),'<script>');assert.equal(invalid.source,'none');assert.equal(invalid.body,'');
});

test('confirmed shortcut exports do not repeat the same body as notes, while distinct original notes remain visible',()=>{
  const text='第一段摘要。\n\n第二段摘要。';
  const direct=resolvePaperDeliverable(message('  第一段摘要。\r\n\r\n第二段摘要。  ',{paperDraft:{sectionId:'abstract',text,confirmed:true}}));
  assert.equal(direct.body,text);assert.equal(direct.notes,'');assert.equal(direct.source,'confirmed');assert.equal(direct.complete,true);
  const changed=resolvePaperDeliverable(message('原始未分离回复，含修改说明。',{paperDraft:{sectionId:'abstract',text,confirmed:true}}));
  assert.equal(changed.body,text);assert.equal(changed.notes,'原始未分离回复，含修改说明。');
  const marked=resolvePaperDeliverable(message(envelope(text,'保留这条具体修改说明。'),{paperDraft:{sectionId:'abstract',text,confirmed:true}}));
  assert.equal(marked.notes,'保留这条具体修改说明。');
});
