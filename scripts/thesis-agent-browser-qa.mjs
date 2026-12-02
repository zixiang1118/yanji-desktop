import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(10000);
const calls = [];
let serviceUp = false;
let reviewServiceUp = false;
const reviewCalls = [];
const reviewQuestion = '核对引言的待办和结果章节的数据口径。';
const quote = '从原始批次记录核对通过数量。';
const complete = (value, stop = 'stop') => ({ json:{ choices:[{
  finish_reason:stop, message:{ content:JSON.stringify(value) + (stop === 'length' ? '\n附加说明' : '') }
}] } });

await installThesisTestAccount(context);
await context.route('**/__thesis_agent_qa/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const prompt = messages[0].content, input = JSON.parse(messages[1].content);
  if (input.question === reviewQuestion) {
    if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) return route.fulfill(complete({
      action:'review', destination:'manuscript', review:{ ids:['intro-check'] }, blockIds:['results-p']
    }));
    const id = input.targetSectionId;
    reviewCalls.push(id);
    assert.equal(input.reviewItems[0].detail,'核对结果章节的数据口径。');
    if (id === 'intro') return route.fulfill(complete({ edits:[{ op:'remove', target:'intro-check', blocks:[] }] }));
    if (!reviewServiceUp) return route.fulfill(complete({ edits:[{ op:'replace', target:'out-of-scope', blocks:'失败的编辑。' }] }));
    return route.fulfill(complete({ edits:[{ op:'replace', blocks:'第 78 批共有 31 项通过，此数值仅适用于该批次。' }] }));
  }
  if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]') && !input.observations?.length) {
    calls.push('plan');
    const id = input.materials.find(material => material.name === '实测结果.csv').id;
    return route.fulfill(complete({ action:'inspect', read:{ quote, sourceRanges:[{ id, unit:'row', start:78, count:1 }] } }));
  }
  assert.equal(input.observations[0].quoteMatches,serviceUp ? undefined : 1);
  assert.equal(input.observations[0].blocks[0].id,'results-p');
  assert.deepEqual(input.observations[0].sources[0].rows,[{ row:78, line:79, values:{ 批次:'78', 通过数:'31' } }]);
  if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    calls.push('located');
    return route.fulfill(complete({
      action:'revise', destination:'manuscript', targets:['results','conclusion'], blockIds:['results-p','conclusion-p']
    }));
  }
  assert.match(prompt,/\[YANJI_THESIS_EDIT\]/);
  const section = input.targetSectionId;
  calls.push(section);
  assert.deepEqual(input.blocks.map(block => block.id),[section + '-p']);
  if (section === 'conclusion' && !serviceUp) return route.fulfill({ status:503, json:{ error:{ message:'unavailable' } } });
  if (section === 'conclusion') assert.equal(input.observations[0].blocks[0].text,'第 78 批通过 31 项。');
  const blocks = section === 'results' ? '第 78 批通过 31 项。' : '第 78 批通过 31 项，结论限于该批次。';
  if (!input.locationRepair) return route.fulfill(complete({
    edits:[{ op:'replace', target:section, blocks }]
  }));
  assert.equal(input.locationRepair.fixedTarget,section + '-p');
  assert.deepEqual(input.locationRepair.allowedTargets.map(target => target.id),[section + '-p']);
  return route.fulfill(complete({
    reply:'已根据数据更新。',
    edits:[{ op:'replace', blocks }]
  },section === 'results' ? 'length' : 'stop'));
});

try {
  await page.goto(origin + '/#writing/thesis',{ waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async ({ origin,quote }) => {
    const { createThesis, thesisHeading, thesisModelBlocks, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { prepareThesisMaterial } = await import('/thesis-materials.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'thesis-agent-qa',name:'毕设验收模型',model:'qa',baseUrl:origin + '/__thesis_agent_qa/v1' },'fixture-key');
    const records = Array.from({ length:80 },(_,index) => String(index + 1) + ',' + (index === 77 ? '31' : '0'));
    const { material,upload } = await prepareThesisMaterial(new File(['批次,通过数\n' + records.join('\n')],'实测结果.csv'),'related');
    const paper = createThesis({ title:'长文稿证据及模型异常验收',researchScope:'off' },[material]);
    paper.stage = 'generated';
    paper.outline = [['intro','引言','introduction'],['results','结果','results'],['conclusion','结论','conclusion']]
      .map(([id,title,role]) => ({ id,title,role,level:1,numbered:true }));
    paper.drafted = paper.outline.map(section => section.id);
    const [intro,results,conclusion] = paper.outline;
    paper.doc = { type:'doc', content:[
      thesisHeading(intro),
      ...Array.from({ length:150 },(_,index) => thesisParagraph('引言背景。'.repeat(48),'background-' + index)),
      ...thesisModelBlocks([{ id:'intro-check', type:'pending', category:'evidence', label:'核对口径', text:'核对结果章节的数据口径。' }],[]),
      thesisHeading(results),thesisParagraph(quote,'results-p'),
      thesisHeading(conclusion),thesisParagraph('旧结论。','conclusion-p')
    ] };
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0,[upload]);
    return paper.id;
  },{ origin,quote });
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  const read = () => page.evaluate(async paperId => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    return (await (await openThesisStore((await initTeam()).user.id)).list()).find(record => record.paper.id === paperId).paper;
  },id);
  const text = (paper, id) => paper.doc.content.find(block => block.attrs.thesisId === id).content[0].text;
  await page.getByRole('textbox',{ name:'论文协作消息' }).fill('找出文稿中「' + quote + '」那段。请用资料里的第 78 批改结果和结论。');
  await page.getByRole('button',{ name:'发送',exact:true }).click();
  const replies = page.locator('.thesis-message:not(.is-user) .thesis-message-text');
  await replies.first().waitFor();
  assert.match(await replies.first().innerText(),/已保存「结果」/);
  assert.deepEqual(calls,['plan','located','results','results','conclusion','conclusion']);
  const partial = await read();
  assert.equal(text(partial,'results-p'),'第 78 批通过 31 项。');
  assert.equal(text(partial,'conclusion-p'),'旧结论。');
  assert.ok(partial.messages.at(-1).trace.steps.some(step => /HTTP 503/.test(step.detail || '')));
  assert.equal(partial.messages.at(-1).trace.steps.at(-1).state,'completed');
  assert.deepEqual(partial.messages.at(-1).retry.revision.targets,['conclusion']);

  serviceUp = true;
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('button',{ name:'继续未完成的修改',exact:true }).click();
  await replies.nth(1).waitFor();
  assert.deepEqual(calls,['plan','located','results','results','conclusion','conclusion','conclusion','conclusion']);
  const done = await read();
  assert.equal(text(done,'results-p'),text(partial,'results-p'));
  assert.match(text(done,'conclusion-p'),/通过 31 项/);
  assert.equal(await page.getByRole('button',{ name:'继续未完成的修改',exact:true }).count(),0);

  await page.getByRole('textbox',{ name:'论文协作消息' }).fill(reviewQuestion);
  await page.getByRole('button',{ name:'发送',exact:true }).click();
  await replies.nth(2).waitFor();
  const reviewPartial = await read();
  assert.ok(!reviewPartial.doc.content.some(block => block.attrs.thesisId === 'intro-check'));
  assert.deepEqual(reviewPartial.messages.at(-1).retry.revision.targets,['results']);
  assert.equal(text(reviewPartial,'results-p'),text(done,'results-p'));
  reviewServiceUp = true;
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('button',{ name:'继续未完成的修改',exact:true }).click();
  await replies.nth(3).waitFor();
  assert.deepEqual(reviewCalls,['intro','results','results','results']);
  const reviewDone = await read();
  assert.match(text(reviewDone,'results-p'),/数值仅适用于该批次/);
  assert.equal(await page.getByRole('button',{ name:'继续未完成的修改',exact:true }).count(),0);
  console.log('PASS 从 CSV 改稿、位置纠正、故障续跑、刷新后的文稿证据和跨章待办续跑');
} finally {
  await browser.close();
}
