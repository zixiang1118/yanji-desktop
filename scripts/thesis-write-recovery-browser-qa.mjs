import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(8000);
const completion = result => ({ json:{ choices:[{ finish_reason:'stop', message:{ content:JSON.stringify(result) } }] } });
const targets = ['results', 'discussion', 'conclusion'];
const calls = [];
let canFormatDiscussion = false;

await installThesisTestAccount(context);
await context.route('**/__write_recovery_test/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const prompt = messages[0].content, data = JSON.parse(messages[1].content);
  if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    calls.push('plan');
    return route.fulfill(completion({ action:'revise', destination:'manuscript', targets }));
  }
  assert.match(prompt, /\[YANJI_THESIS_EDIT\]/);
  const id = data.targetSectionId;
  calls.push(id);
  if (data.previousOutput) {
    assert.equal(id, 'discussion');
    assert.deepEqual(data.previousOutput.edits[0].blocks[0].quartiles, [1, 3, 5]);
  }
  const edits = {
    results: [
      { type:'paragraph', id:'new-result', text:'本组实测通过 18 项。' },
      { type:'assessmentGrid', id:'measurements', caption:'实测记录', rows:[['指标','结果'],['通过数','18']] }
    ],
    discussion: canFormatDiscussion
      ? [{ type:'paragraph', id:'new-discussion', text:'本次样本较小，解释范围限于所测任务。' }]
      : [{ type:'boxWhiskerPlot', id:'distribution', quartiles:[1, 3, 5] }],
    conclusion: [{ type:'editorNote', id:'new-conclusion', text:'本轮验证覆盖了目标场景。' }]
  };
  return route.fulfill(completion({ reply:'已更新指定内容。', edits:[
    { op:'replace', target:id + '-p', blocks:edits[id] }
  ] }));
});

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async base => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'write-recovery-test', name:'文稿验收模型', model:'write-recovery-test', baseUrl:base + '/__write_recovery_test/v1' }, 'fixture-key');
    const paper = createThesis({ title:'科研写作保存验收', student:'测试学生', researchScope:'off' });
    paper.stage = 'generated';
    paper.outline = [
      { id:'results', title:'结果', role:'results', level:1, numbered:true },
      { id:'discussion', title:'讨论', role:'discussion', level:1, numbered:true },
      { id:'conclusion', title:'结论', role:'conclusion', level:1, numbered:true }
    ];
    paper.drafted = paper.outline.map(section => section.id);
    paper.doc = { type:'doc', content:paper.outline.flatMap(section => [
      thesisHeading(section), thesisParagraph(section.title + '的旧正文', section.id + '-p')
    ]) };
    await (await openThesisStore((await initTeam()).user.id)).save(paper, 0);
    return paper.id;
  }, origin);
  const load = () => page.evaluate(async paperId => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    return (await (await openThesisStore((await initTeam()).user.id)).list()).find(record => record.paper.id === paperId).paper;
  }, id);
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  const textbox = page.getByRole('textbox', { name:'论文协作消息' });
  await textbox.fill('请根据提供的实测记录补正文，写清结果、讨论和结论。18 项通过。');
  await page.getByRole('button', { name:'发送', exact:true }).click();
  const responses = page.locator('.thesis-message:not(.is-user) .thesis-message-text');
  await responses.first().waitFor();
  assert.match(await responses.first().innerText(), /已保存.*结果.*结论/);
  const partial = await load();
  assert.deepEqual(calls, ['plan','results','discussion','discussion','conclusion']);
  const textAt = (paper, blockId) => paper.doc.content.find(node => node.attrs.thesisId === blockId).content[0].text;
  assert.match(textAt(partial,'results-p'), /18 项/);
  assert.match(textAt(partial,'conclusion-p'), /覆盖了目标场景/);
  assert.equal(textAt(partial,'discussion-p'),'讨论的旧正文');
  assert.ok(partial.doc.content.some(node => node.type === 'thesisTable'));
  assert.ok(partial.messages.at(-1).trace.steps.some(step => /boxWhiskerPlot/.test(step.detail || '')));

  canFormatDiscussion = true;
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('button', { name:'继续未完成的修改', exact:true }).click();
  await responses.nth(1).waitFor();
  const done = await load();
  assert.deepEqual(calls, ['plan','results','discussion','discussion','conclusion','discussion']);
  for (const id of ['results-p','conclusion-p']) assert.equal(textAt(done,id),textAt(partial,id));
  assert.match(textAt(done,'discussion-p'), /样本较小/);
  assert.equal(done.doc.content.filter(node => node.type === 'thesisTable').length,1);
  assert.equal(await page.getByRole('button', { name:'继续未完成的修改', exact:true }).count(),0);
  console.log('PASS 不兼容的图形保留原章，其他章节正常保存，重载后只重试未完成章');
} finally {
  await browser.close();
}
