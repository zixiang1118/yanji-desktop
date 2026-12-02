import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge',headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(12000);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="white"/><circle cx="100" cy="50" r="30" fill="#324f72"/></svg>';
const completion = payload => ({ json:{ choices:[{ finish_reason:'stop',message:{ content:JSON.stringify(payload) } }] } });
const initialHold = Promise.withResolvers(), editHold = Promise.withResolvers();
const first = '预约状态组成', second = '审核关系结构';
const calls = [], fixtureErrors = [];
let secondAttempts = 0;

await installThesisTestAccount(context);
await context.route('**/__visual_recovery_qa/v1/chat/completions', async route => {
  try {
    const { messages } = route.request().postDataJSON();
    const prompt = messages[0].content;
    const input = JSON.parse(messages[1].content);
    const stage = prompt.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
    if (stage === 'INDEPENDENT_REVIEW') {
      calls.push('review');
      return route.fulfill(completion({ findings:[] }));
    }
    if (stage === 'DRAFT_FIGURES') {
      calls.push('plan');
      assert.ok(input.anchors.some(block => block.id === 'design-p'));
      return route.fulfill(completion({ figures:[first,second].map(caption => ({
        after:'design-p',kind:'diagram',caption,fill:'用概念图表达原文描述的预约和审核关系。'
      })) }));
    }
    assert.equal(stage,'DRAW_SVG');
    calls.push(input.caption);
    if (input.caption === first) return route.fulfill(completion({ svg }));
    assert.equal(input.caption,second);
    if (++secondAttempts === 1) {
      initialHold.resolve(route);
      return;
    }
    if (secondAttempts === 2) return route.fulfill({ status:429,json:{error:{message:'图表测试限流'}} });
    if (secondAttempts === 3) {
      editHold.resolve(route);
      return;
    }
    return route.fulfill(completion({ svg }));
  } catch (error) {
    fixtureErrors.push(error.message);
    await route.fulfill({ status:422,json:{error:{message:error.message}} }).catch(() => {});
  }
});

try {
  await page.goto(origin + '/#writing/thesis',{ waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async base => {
    const { createThesis,thesisHeading,thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'visual-recovery',name:'图表恢复验收模型',model:'fixture',baseUrl:base + '/__visual_recovery_qa/v1' },'fixture-key');
    const paper = createThesis({ title:'预约设计图表恢复验收',student:'测试学生',researchScope:'off' });
    const section = { id:'design',title:'预约设计',role:'design',level:1,numbered:true };
    paper.stage = 'drafting';
    paper.outline = [section];
    paper.drafted = [section.id];
    paper.doc.content = [thesisHeading(section),thesisParagraph('预约请求形成审核状态。','design-p')];
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0);
    return paper.id;
  },origin);
  const read = () => page.evaluate(async paperId => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const store = await openThesisStore((await initTeam()).user.id);
    return (await store.list()).find(record => record.paper.id === paperId).paper;
  },id);
  const figures = paper => paper.doc.content.filter(node => node.type === 'thesisFigure').map(node => node.attrs.caption);
  const paragraph = paper => paper.doc.content.find(node => node.attrs?.thesisId === 'design-p');
  const continueDraft = () => page.getByRole('button',{ name:'继续生成初稿',exact:true }).click();
  const awaitDrawing = caption => page.waitForRequest(request => request.url().includes('/__visual_recovery_qa/v1/chat/completions') &&
    request.postDataJSON()?.messages?.[0]?.content.includes('YANJI_THESIS_DRAW_SVG') &&
    JSON.parse(request.postDataJSON().messages[1].content).caption === caption);
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  const initialDraw = awaitDrawing(second);
  await continueDraft();
  await initialDraw;
  const initialRequest = await initialHold.promise;
  const interrupted = await read();
  assert.deepEqual(figures(interrupted),[first]);
  assert.deepEqual(interrupted.visualQueue.remaining.map(item => item.caption),[second]);
  assert.equal(paragraph(interrupted).content.filter(node => node.type === 'thesisCrossref').length,1);

  await page.reload({ waitUntil:'domcontentloaded' });
  await initialRequest.abort().catch(() => {});
  await continueDraft();
  await page.getByText(/初稿已生成，共 1 个章节/).waitFor();
  const failed = await read();
  assert.deepEqual(figures(failed),[first]);
  assert.equal(failed.visualQueue,undefined);
  assert.deepEqual(failed.visualFailures.map(item => item.plan.caption),[second]);
  assert.deepEqual(calls,['review','plan',first,second,second]);

  await page.getByRole('button',{ name:'论文文稿',exact:true }).click();
  const objects = page.locator('[data-thesis-action="objects"]');
  await objects.click();
  const retry = page.getByRole('button',{ name:'重试此项',exact:true });
  const editDraw = awaitDrawing(second);
  await retry.click();
  await editDraw;
  const editRequest = await editHold.promise;
  await page.locator('[data-thesis-editor] p').filter({ hasText:'预约请求形成审核状态' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.insertText('手工修订：');
  await editRequest.fulfill(completion({ svg }));
  await retry.waitFor();
  const preserved = await read();
  assert.match(paragraph(preserved).content[0].text,/手工修订/);
  assert.deepEqual(figures(preserved),[first]);
  assert.deepEqual(preserved.visualFailures.map(item => item.plan.caption),[second]);
  assert.match(preserved.messages.at(-1).text,/正文位置已变更/);

  await retry.click();
  await page.locator('.thesis-widget-figure figcaption').filter({ hasText:second }).waitFor();
  const complete = await read();
  assert.deepEqual(figures(complete),[first,second]);
  assert.equal(complete.doc.content.filter(node => node.type === 'thesisFigure').length,2);
  assert.match(paragraph(complete).content[0].text,/手工修订/);
  assert.equal(paragraph(complete).content.filter(node => node.type === 'thesisCrossref').length,2);
  assert.deepEqual(complete.visualFailures,[]);
  assert.deepEqual(calls,['review','plan',first,second,second,second,second]);
  assert.deepEqual(fixtureErrors,[]);
  console.log('PASS 第二幅图中断后只恢复未完成图，失败可单项重试，重试期间的手工编辑得以保留。');
} finally {
  await browser.close();
}
