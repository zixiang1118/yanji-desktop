import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(6000);
const question = '就按你说的移动';
const movedIds = ['intro','method','results','discussion','conclusion','refs','refs-detail','appendix'];
const response = value => ({ json:{ choices:[{ finish_reason:'stop', message:{ role:'assistant', content:JSON.stringify(value) } }] } });
let alwaysInvalid = false;
let editAttempts = 0;
let plans = 0;
await installThesisTestAccount(context);
await context.route('**/__reorder_test/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const prompt = messages[0].content, data = JSON.parse(messages[1].content);
  if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    plans++;
    assert.equal(data.question, question);
    assert.ok(data.history.some(message => message.role === 'assistant' && message.text.includes('参考文献整章移到结论后')));
    const target = { action:'revise', destination:'manuscript', targets:['intro'] };
    if (prompt.includes('chapterMoves')) target.chapterMoves = [{ chapterId:'refs', anchorId:'conclusion', position:'after', numbered:false }];
    return route.fulfill(response(target));
  }
  if (prompt.includes('[YANJI_THESIS_EDIT]')) {
    editAttempts++;
    assert.equal(data.targetSectionId, 'intro');
    if (data.chapters.findIndex(chapter => chapter.id === 'refs') < data.chapters.findIndex(chapter => chapter.id === 'conclusion')) {
      return route.fulfill(response({ edits:[{ op:'move', target:'refs', after:'conclusion' }] }));
    }
    assert.deepEqual(data.chapters.map(chapter => chapter.id), movedIds);
    if (alwaysInvalid || editAttempts === 1) {
      return route.fulfill(response({ edits:[{ op:'replace', target:'intro-p', blocks:[{ id:'p', type:'bulletList' }] }] }));
    }
    return route.fulfill(response({ reply:'已修正引言里的章号。', edits:[
      { op:'replace', target:'intro-p', blocks:[{ id:'p', type:'paragraph', text:'第3章报告实验结果。' }] }
    ] }));
  }
  throw Error('遇到未预期的模型请求');
});

const open = async id => {
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('textbox', { name:'论文协作消息' }).waitFor();
};
const send = async () => {
  await page.getByRole('textbox', { name:'论文协作消息' }).fill(question);
  await page.getByRole('button', { name:'发送', exact:true }).click();
  return page.locator('.thesis-message:not(.is-user) .thesis-message-text').nth(1);
};
const read = id => page.evaluate(async paperId => {
  const { openThesisStore } = await import('/thesis-store.js');
  const { initTeam } = await import('/team-client.js');
  return (await (await openThesisStore((await initTeam()).user.id)).list()).find(record => record.paper.id === paperId).paper;
}, id);

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  const ids = await page.evaluate(async base => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'reorder-test', name:'重排验收模型', model:'reorder-test', baseUrl:base + '/__reorder_test/v1' }, 'fixture-key');
    const paper = createThesis({ title:'模型评估研究', student:'测试学生', researchScope:'off' });
    const outline = [
      ['intro','引言','introduction'], ['method','研究方法','methods'], ['refs','参考文献','other'],
      ['refs-detail','补充题录','other',2], ['results','实验结果与分析','results'],
      ['discussion','泛化边界讨论','discussion'], ['conclusion','结论','conclusion'], ['appendix','附录 A 数据字典','other']
    ].map(([id,title,role,level = 1]) => ({ id,title,role,level,numbered:true }));
    paper.stage = 'generated';
    paper.outline = outline;
    paper.drafted = outline.map(chapter => chapter.id);
    paper.doc = { type:'doc', content:outline.flatMap(section => [thesisHeading(section), thesisParagraph(
      section.id === 'intro' ? '第4章报告实验结果。' : '原有' + section.title + '内容。', section.id + '-p'
    )]) };
    paper.messages = [{ role:'assistant', text:'建议将参考文献整章移到结论后、附录前，取消参考文献编号，并修正引言中的章号。' }];
    const store = await openThesisStore((await initTeam()).user.id);
    const second = crypto.randomUUID();
    await store.save(paper, 0);
    await store.save({ ...paper, id:second }, 0);
    return [paper.id, second];
  }, origin);

  await open(ids[0]);
  const before = await read(ids[0]);
  const reply = await send();
  await reply.waitFor();
  assert.doesNotMatch(await reply.innerText(), /修改位置无效|不支持的内容类型/);
  const updated = await read(ids[0]);
  const headings = updated.doc.content.filter(block => block.type === 'heading');
  assert.deepEqual(headings.map(block => block.attrs.thesisId), movedIds);
  assert.equal(headings.find(block => block.attrs.thesisId === 'refs').attrs.numbered, false);
  assert.equal(updated.doc.content.find(block => block.attrs.thesisId === 'intro-p').content[0].text, '第3章报告实验结果。');
  const originalNode = id => before.doc.content.find(block => block.attrs.thesisId === id);
  for (const id of ['refs-p','refs-detail','refs-detail-p','results-p','discussion-p','conclusion-p']) {
    assert.deepEqual(updated.doc.content.find(block => block.attrs.thesisId === id), originalNode(id));
  }
  assert.equal(plans, 1);
  assert.equal(editAttempts, 2);
  console.log('PASS 按上轮确认方案整章移动参考文献，保留原块和子节，修复不合规类型后只更新引言');

  alwaysInvalid = true;
  await open(ids[1]);
  const unchanged = await read(ids[1]);
  const failed = await send();
  await failed.waitFor();
  const failureRecord = await read(ids[1]);
  assert.deepEqual(failureRecord.doc, unchanged.doc);
  const last = failureRecord.messages.at(-1);
  assert.equal(last.error, true);
  assert.ok(last.trace.steps.some(step => /列表须有有效条目/.test(step.detail || '')));
  assert.equal(editAttempts, 4);
  console.log('PASS 修复后仍不合规时保留原稿，执行过程保存具体校验原因');
} finally {
  await browser.close();
}
