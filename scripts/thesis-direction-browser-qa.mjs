import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { fixtureThesisAbstract, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(5000);

const existingTitle = '旧稿方向确认验收';
const newTitle = '新建方向确认验收';
const requests = [];
const checks = [];
const form = () => page.locator('[data-thesis-form="directions"]');
const openVersions = async () => {
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  await page.locator('.thesis-prose').waitFor();
  await page.getByRole('button', { name:'版本记录', exact:true }).click();
  return page.locator('dialog[open]');
};
const reply = value => ({ json:{ choices:[{ finish_reason:'stop', message:{ role:'assistant', content:JSON.stringify(value) } }] } });

await installThesisTestAccount(context);
await context.route('**/__direction_test/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const type = messages[0].content.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
  const input = JSON.parse(messages[1].content);
  requests.push({ type, input });
  if (type === 'DIRECTIONS') {
    const questions = input.info.title === existingTitle && !input.confirmedDirections.length
      ? [{ key:'focus', title:'本轮论文主线', options:['侧重系统实现', '侧重设计验证'], recommended:0 }] : [];
    return route.fulfill(reply({ questions }));
  }
  if (type === 'OUTLINE') return route.fulfill(reply({ sections:[{ id:'new', title:'系统设计', role:'design', level:1, numbered:true }] }));
  if (type === 'SECTION') return route.fulfill(reply(input.section.role === 'abstract' ? fixtureThesisAbstract(input.section) : { blocks:[{ id:'p', type:'paragraph', text:'这是在确认方向后生成的正文。' }] }));
  if (type === 'DRAFT_FIGURES') return route.fulfill(reply({ figures:[] }));
  if (type === 'INDEPENDENT_REVIEW') return route.fulfill(reply({ findings:[] }));
  if (type === 'CHANGE_PLAN') return route.fulfill(reply({ action:'regenerate', destination:'manuscript' }));
  throw Error('遇到了未预期的模型请求');
});

async function check(name, evaluate) {
  try { await evaluate(); checks.push({ name, passed:true }); }
  catch (error) { checks.push({ name, passed:false, reason:error.message }); }
}

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async ({ base, title }) => {
    const { saveConfiguredModel } = await import('/model-store.js');
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    await saveConfiguredModel({ id:'direction-test', name:'方向验收模型', model:'direction-test', baseUrl:base + '/__direction_test/v1' }, 'fixture-key');
    const paper = createThesis({ title, student:'测试学生', researchScope:'off' });
    const outline = [{ id:'intro', title:'绪论', role:'introduction', level:1, numbered:true }];
    const document = text => ({ type:'doc', content:[thesisHeading(outline[0]), thesisParagraph(text, 'intro-1')] });
    const early = document('最初的正文。');
    const late = document('重新生成并保存的正文。');
    paper.stage = 'generated';
    paper.doc = late;
    paper.outline = outline;
    paper.drafted = ['intro'];
    paper.versions = [
      { id:'r3', label:'恢复前', time:'2026-11-22T11:56:54.000Z', doc:early },
      { id:'r2', label:'恢复前', time:'2026-11-22T11:56:49.000Z', doc:late },
      { id:'r1', label:'恢复前', time:'2026-11-22T11:56:46.000Z', doc:early },
      { id:'redo', label:'重新生成初稿', time:'2026-11-22T11:53:33.000Z', doc:late },
      { id:'first', label:'初稿', time:'2026-11-22T10:06:05.000Z', doc:early }
    ];
    const store = await openThesisStore((await initTeam()).user.id);
    await store.save(paper, 0);
    return paper.id;
  }, { base:origin, title:existingTitle });
  await page.goto(origin + `/#writing/thesis/${id}/manuscript`, { waitUntil:'domcontentloaded' });
  await page.reload({ waitUntil:'domcontentloaded' });

  await check('非相邻的重复快照只显示一个当前稿，来回恢复不会新增重复记录', async () => {
    const history = await openVersions();
    const rows = history.locator('.thesis-version-row');
    assert.equal(await history.getByText('当前文稿', { exact:true }).count(), 1);
    assert.equal(await rows.count(), 2);
    assert.equal(await history.getByText('初稿', { exact:true }).count(), 2);
    for (let round = 0; round < 2; round++) {
      await rows.getByRole('button', { name:'恢复', exact:true }).click();
      await history.waitFor({ state:'hidden' });
      await page.getByRole('button', { name:'版本记录', exact:true }).click();
      assert.equal(await rows.count(), 2);
      assert.equal(await history.getByText('当前文稿', { exact:true }).count(), 1);
    }
  });
  if (await page.locator('dialog[open]').isVisible()) await page.keyboard.press('Escape');

  await check('已有文稿在对话发生成初稿时等待 Grill Me 确认', async () => {
    await page.getByRole('button', { name:'论文协作', exact:true }).click();
    await page.locator('[name="question"]').fill('生成初稿');
    await page.locator('[data-thesis-form="chat"] button[type="submit"]').click();
    await form().getByText('本轮论文主线', { exact:true }).waitFor({ timeout:2400 });
    assert.deepEqual(requests.map(request => request.type), ['CHANGE_PLAN','DIRECTIONS']);
    await page.reload({ waitUntil:'domcontentloaded' });
    await form().getByText('本轮论文主线', { exact:true }).waitFor();
    await form().getByRole('radio', { name:'侧重设计验证' }).check();
    await form().getByRole('button', { name:'确认并继续' }).click();
    await page.getByText('初稿已重新生成并保存', { exact:false }).waitFor();
    const planned = requests.find(request => request.type === 'OUTLINE');
    assert.ok(planned.input.confirmedDirections.some(answer => answer.value === '侧重设计验证'));
  });

  await check('新建时模型返回空问题仍会等待用户确认方向', async () => {
    await page.getByRole('button', { name:'我的毕设', exact:true }).click();
    await page.getByRole('button', { name:'新建毕设', exact:true }).click();
    const info = page.locator('[data-thesis-form="info"]');
    await info.locator('[name="title"]').fill(newTitle);
    await info.locator('[name="student"]').fill('测试学生');
    await info.locator('[name="researchScope"][type="checkbox"]').uncheck();
    await info.getByRole('button', { name:'生成初稿', exact:true }).click();
    await form().getByRole('heading', { name:'确认写作方向' }).waitFor({ timeout:2400 });
    assert.deepEqual(requests.filter(request => request.input.info?.title === newTitle).map(request => request.type), ['DIRECTIONS']);
    await form().getByRole('button', { name:'确认并继续' }).click();
    await page.getByText('初稿已生成', { exact:false }).waitFor();
    assert.ok(requests.find(request => request.type === 'OUTLINE' && request.input.info.title === newTitle).input.confirmedDirections.length);
  });

  for (const item of checks) console.log(`${item.passed ? 'PASS' : 'FAIL'} ${item.name}${item.reason ? '\n' + item.reason : ''}`);
  assert.ok(checks.every(item => item.passed), '版本或方向确认验收失败');
} finally {
  await browser.close();
}
