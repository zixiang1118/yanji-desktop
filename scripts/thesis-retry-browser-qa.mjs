import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { fixtureThesisAbstract, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(6000);

let outlines = 0;
let allowMiddleSection = false;
let wrongEdits = 0;
const calls = [];
const draftSections = Array.from({ length:3 }, (_, i) => ({
  id:`step-${i + 1}`, title:`测试章节 ${i + 1}`, level:1, role:'other', numbered:true
}));
const complete = value => ({ json:{ choices:[{ finish_reason:'stop', message:{ role:'assistant', content:JSON.stringify(value) } }] } });

await installThesisTestAccount(context);
await context.route('**/__thesis_retry/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const prompt = messages[0].content;
  const input = JSON.parse(messages[1].content);
  if (prompt.includes('[YANJI_THESIS_DIRECTIONS]')) return route.fulfill(complete({ questions:[] }));
  if (prompt.includes('[YANJI_THESIS_OUTLINE]')) {
    outlines++;
    const sections = outlines === 1 ? [{ id:'original', title:'原始章节', level:1, role:'other', numbered:true }] : draftSections;
    return route.fulfill(complete({ sections }));
  }
  if (prompt.includes('[YANJI_THESIS_SECTION]')) {
    const id = input.section.id;
    calls.push(id);
    if (input.section.role === 'abstract') return route.fulfill(complete(fixtureThesisAbstract(input.section)));
    if (id === 'step-2' && !allowMiddleSection) {
      return route.fulfill({ json:{ choices:[{ finish_reason:'stop', message:{ content:'{"blocks":[{"id":"p",' } }] } });
    }
    const text = id === 'original' ? '这是原有的文稿。' : `新文稿中保留的 ${id}。`;
    return route.fulfill(complete({ blocks:[{ id:'p', type:'paragraph', text }] }));
  }
  if (prompt.includes('[YANJI_THESIS_DRAFT_FIGURES]')) return route.fulfill(complete({ figures:[] }));
  if (prompt.includes('[YANJI_THESIS_INDEPENDENT_REVIEW]')) return route.fulfill(complete({ findings:[] }));
  if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    if (input.failedTask) {
      assert.equal(input.failedTask.question, '重新生成初稿');
      assert.equal(input.question, '刚才没完成的按原方案接上，不用从头来。');
      return route.fulfill(complete({ action:'retry' }));
    }
    return route.fulfill(complete({ action:'regenerate', destination:'manuscript' }));
  }
  if (prompt.includes('[YANJI_THESIS_EDIT]')) {
    wrongEdits++;
    return route.fulfill(complete({ edits:[{ op:'remove', target:'missing-block' }] }));
  }
  throw Error('验收遇到未预期的模型请求');
});

const dialogue = () => page.getByRole('button', { name:'论文协作', exact:true }).click();
const manuscript = async () => {
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  await page.locator('.thesis-prose').waitFor();
  return page.locator('.thesis-prose').innerText();
};
async function send(text) {
  await page.locator('[name="question"]').fill(text);
  await page.locator('[data-thesis-form="chat"] button[type="submit"]').click();
  if (text === '重新生成初稿') await page.getByRole('button', { name:'按现有资料生成', exact:true }).click();
  await page.locator('[data-thesis-run-status]').waitFor({ state:'hidden' });
}

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  await page.evaluate(async base => {
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'retry-fixture', name:'重试验收模型', model:'retry-fixture', baseUrl:base + '/__thesis_retry/v1' }, 'fixture-key');
  }, origin);
  await page.getByRole('button', { name:'新建毕设', exact:true }).click();
  const form = page.locator('dialog[open] [data-thesis-form="info"]');
  await form.locator('[name="title"]').fill('重新生成断点验收');
  await form.locator('[name="student"]').fill('测试学生');
  await form.locator('[name="researchScope"][type="checkbox"]').uncheck();
  await form.getByRole('button', { name:'生成初稿' }).click();
  await page.getByRole('button', { name:'按现有资料生成', exact:true }).click();
  await page.getByText('初稿已生成', { exact:false }).waitFor();
  await send('重新生成初稿');
  const failure = await page.locator('.thesis-message:not(.is-user) .thesis-message-text').last().innerText();
  assert.deepEqual([...new Set(calls)], ['original','abstract-zh','abstract-en','step-1','step-2','step-3']);
  assert.deepEqual(calls, ['original','abstract-zh','abstract-en','step-1','step-2','step-2','step-3','step-2','step-2'], '中间章节失败时先保存后续章节，再单独补写缺章');
  assert.match(failure, /2\/5 个章节/);
  assert.match(await manuscript(), /这是原有的文稿/);

  const beforeRetry = calls.length;
  const outlinesBeforeRetry = outlines;
  await dialogue();
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.locator('[name="question"]:enabled').waitFor();
  await page.getByRole('button', { name:'继续重新生成' }).waitFor();
  allowMiddleSection = true;
  await send('刚才没完成的按原方案接上，不用从头来。');
  const outcome = await page.locator('.thesis-message:not(.is-user) .thesis-message-text').last().innerText();
  console.log('首次失败', failure);
  console.log('输入重试后的回复', outcome);
  console.log('重试后的章节请求', calls.slice(beforeRetry), '局部改稿请求数', wrongEdits);
  assert.equal(wrongEdits, 0, '重试应继续同一次整稿任务');
  assert.equal(outlines, outlinesBeforeRetry, '重试应沿用已保存的目录');
  assert.deepEqual(calls.slice(beforeRetry), ['step-2','abstract-zh','abstract-en']);
  const text = await manuscript();
  for (const section of draftSections) assert.ok(text.includes(section.id));
  assert.doesNotMatch(text, /这是原有的文稿/);
  await page.getByRole('button', { name:'版本记录' }).click();
  await page.locator('dialog[open] .thesis-version-row').filter({ hasText:'当前文稿' }).getByText('初稿', { exact:true }).waitFor();
} finally {
  await browser.close();
}
