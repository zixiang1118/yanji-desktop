import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { fixtureThesisAbstract, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(6000);
const action = type => page.locator(`[data-thesis-action="${type}"]:visible`);
const opened = () => page.locator('dialog[open]');
const initialText = '这里保留最早写入的初稿。';
const regeneratedText = '这是按本轮要求从头生成的新正文。';
const primaryTitle = '毕设状态验收论文';
const secondaryTitle = '应继续保留的另一份论文';
let outlineCalls = 0;
let failLaterSection = false;
let pausedSection;
let directionCalls = 0;
let truncatedFirstOutline = false;
const initialRetry = Promise.withResolvers();
const errors = [];
const checks = [];
page.on('pageerror', error => errors.push(error.message));
await installThesisTestAccount(context);
await context.route('**/__thesis_test/v1/chat/completions', async route => {
  const { messages } = route.request().postDataJSON();
  const [system] = messages;
  const input = JSON.parse(messages[1].content);
  let result;
  if (system.content.includes('[YANJI_THESIS_DIRECTIONS]')) {
    if (input.request) return route.fulfill({ json:{ choices:[{ finish_reason:'stop', message:{ content:'{"questions":[]}' } }] } });
    directionCalls++;
    if (!input.confirmedDirections.length) {
      result = { questions:[
        { key:'focus', title:'论文主线', prompt:'选择主线后再决定验证方式。', options:['业务需求分析', '系统实现'], recommended:0 },
        { key:'data', title:'数据来源', options:['使用公开资料', '使用现有项目日志'], recommended:0 }
      ] };
    } else {
      assert.deepEqual(input.confirmedDirections.map(answer => answer.value), ['系统实现', '学校开放数据']);
      result = { questions:[{ key:'verification', title:'原型验证方式', options:['用例测试', '用户访谈'], recommended:0 }] };
    }
  } else if (system.content.includes('[YANJI_THESIS_OUTLINE]')) {
    if (outlineCalls === 0 && !truncatedFirstOutline) {
      truncatedFirstOutline = true;
      return route.fulfill({ json:{ choices:[{ finish_reason:'length', message:{ content:'{"sections":[' } }] } });
    }
    if (input.info.title === primaryTitle) {
      assert.deepEqual(input.confirmedDirections.map(answer => answer.value), ['系统实现', '学校开放数据', '用例测试']);
    }
    if (outlineCalls === 0) await initialRetry.promise;
    outlineCalls++;
    const sections = [{ id:'intro', title:'绪论', role:'introduction', level:1, numbered:true }];
    if (failLaterSection) sections.push({ id:'testing', title:'系统验证', role:'results', level:1, numbered:true });
    result = { sections };
  } else if (system.content.includes('[YANJI_THESIS_SECTION]')) {
    if (input.info.title === primaryTitle) assert.equal(input.confirmedDirections.length, 3);
    if (pausedSection) await pausedSection.promise;
    if (failLaterSection && input.section.id === 'testing') {
      return route.fulfill({ status:503, json:{ error:{ message:'模拟第二章生成失败' } } });
    }
    const text = failLaterSection ? '这段临时草稿在后续章节失败时应当舍弃。' : outlineCalls === 1 ? initialText : regeneratedText;
    result = input.section.role === 'abstract' ? fixtureThesisAbstract(input.section) : { blocks:[{ id:'p1', type:'paragraph', text }] };
  } else if (system.content.includes('[YANJI_THESIS_DRAFT_FIGURES]')) {
    result = { figures:[] };
  } else if (system.content.includes('[YANJI_THESIS_INDEPENDENT_REVIEW]')) {
    result = { findings:[] };
  } else if (system.content.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    result = input.question.startsWith('重新生成初稿')
      ? { action:'regenerate', destination:'manuscript' }
      : { action:'revise', destination:'manuscript', targets:['intro'] };
  } else if (system.content.includes('[YANJI_THESIS_EDIT]')) {
    result = { reply:'已按当前章节重新生成初稿。', edits:[] };
  } else throw Error('验收遇到未预期的模型请求');
  return route.fulfill({ json:{ choices:[{ index:0, finish_reason:'stop', message:{ role:'assistant', content:JSON.stringify(result), reasoning_content:'模型私有推理测试标记' } }] } });
});

async function create(title, generate = false) {
  await action('new').first().click();
  await opened().locator('[name="title"]').fill(title);
  await opened().locator('[name="student"]').fill('验收用学生');
  await opened().locator('input[type="checkbox"][name="researchScope"]').uncheck();
  await opened().getByRole('button', { name: generate ? '生成初稿' : '保存草稿' }).click();
  await opened().waitFor({ state:'hidden' });
  if (generate) await page.locator('[data-thesis-form="directions"]').waitFor();
}
async function openManuscript() {
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  await page.locator('.thesis-prose').waitFor();
}
async function askFor(text) {
  await page.getByRole('button', { name:'论文协作', exact:true }).click();
  await page.locator('[name="question"]').fill(text);
  await page.locator('[data-thesis-form="chat"] button[type="submit"]').click();
  if (text.startsWith('重新生成初稿')) await page.getByRole('button', { name:'按现有资料生成', exact:true }).click();
  await page.locator('[data-thesis-run-status]').waitFor({ state:'hidden' });
}

async function runCheck(label, fn) {
  try { await fn(); checks.push({ label, ok:true }); }
  catch (error) { checks.push({ label, ok:false, reason:error.message }); }
}

try {
  await page.goto(base + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  await page.evaluate(async origin => {
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'thesis-fixture', name:'毕设验收模型', model:'thesis-fixture', baseUrl:origin + '/__thesis_test/v1' }, 'fixture-key');
  }, base);
  await create(primaryTitle, true);
  const directionForm = page.locator('[data-thesis-form="directions"]');
  assert.equal(await directionForm.locator('fieldset').count(), 2);
  assert.equal(outlineCalls, 0);
  await page.reload({ waitUntil:'domcontentloaded' });
  await directionForm.waitFor();
  assert.equal(directionCalls, 1);
  assert.equal(await directionForm.getByRole('radio', { name:'业务需求分析', exact:false }).isChecked(), true);
  await directionForm.getByRole('radio', { name:'系统实现' }).check();
  await directionForm.locator('fieldset').nth(1).getByRole('radio', { name:'自定义' }).check();
  await directionForm.getByRole('textbox', { name:'填写数据来源' }).fill('学校开放数据');
  await directionForm.getByRole('button', { name:'确认并继续' }).click();
  await directionForm.getByText('原型验证方式').waitFor();
  assert.equal(outlineCalls, 0);
  assert.equal(directionCalls, 2);
  assert.equal(await directionForm.locator('fieldset').count(), 1);
  checks.push({ label:'方向选择支持推荐、自定义、刷新恢复和按选择追问', ok:true });

  const retryRequest = page.waitForRequest(request => request.url().includes('/__thesis_test/v1/chat/completions') &&
    request.postDataJSON().messages[0].content.includes('原定任务和篇幅'), { timeout:6000 });
  retryRequest.catch(() => {});
  try {
    await directionForm.getByRole('button', { name:'确认并继续' }).click();
    await retryRequest;
    const running = page.locator('[data-thesis-activity-slot]');
    await running.getByText('正在规划论文目录…', { exact:true }).waitFor();
    assert.match(await running.innerText(), /首次回复因达到输出上限而被截断。正在自动重试/);
    assert.doesNotMatch(await running.innerText(), /自动重试成功|模型私有推理测试标记/);
  } finally { initialRetry.resolve(); }
  await page.getByText('初稿已生成', { exact:false }).waitFor();
  const recorded = page.locator('.thesis-message .thesis-activity').last();
  await recorded.locator('summary').click();
  assert.match(await recorded.innerText(), /正在写作 1\/3/);
  assert.match(await recorded.innerText(), /系统实现.*学校开放数据/s);
  assert.match(await recorded.innerText(), /首次回复因达到输出上限而被截断。自动重试成功/);
  assert.doesNotMatch(await recorded.innerText(), /正在自动重试|正在恢复本步骤|模型私有推理测试标记/);
  checks.push({ label:'自动重试保持当前进度，完成后保留真实执行步骤', ok:true });
  await openManuscript();
  await action('versions').click();

  await runCheck('恢复当前初稿不会连续新增「恢复前」记录', async () => {
    const rows = opened().locator('.thesis-version-row');
    const initial = rows.filter({ hasText:'初稿' });
    const before = await rows.count();
    const restore = initial.locator('[data-thesis-action="restore"]');
    if (await restore.count() && await restore.isEnabled()) {
      await restore.click();
      if (!await opened().isVisible()) await action('versions').click();
      await restore.click();
      if (!await opened().isVisible()) await action('versions').click();
    }
    assert.equal(await rows.count(), before, '恢复相同正文时，版本数量发生了变化');
  });
  await page.keyboard.press('Escape');

  await runCheck('重新生成初稿会写入正文和版本记录', async () => {
    await askFor('重新生成初稿');
    await openManuscript();
    const text = await page.locator('.thesis-prose').innerText();
    await action('versions').click();
    const history = await opened().innerText();
    const labels = await opened().locator('.thesis-version-row strong').allTextContents();
    assert.ok(outlineCalls === 2 && text.includes(regeneratedText) && !text.includes(initialText) && labels.filter(label => label === '初稿').length === 2,
      JSON.stringify({ outlineCalls, text, history }));
    await opened().getByRole('button', { name:'恢复', exact:true }).last().click();
    await opened().waitFor({ state:'hidden' });
    assert.match(await page.locator('.thesis-prose').innerText(), /保留最早写入的初稿/);
  });
  if (await opened().isVisible()) await page.keyboard.press('Escape');

  await runCheck('重生成第二章失败时保留原正文和版本记录', async () => {
    await action('versions').click();
    const before = await opened().locator('.thesis-version-row').count();
    await page.keyboard.press('Escape');
    failLaterSection = true;
    try {
      await askFor('重新生成初稿，重点说明验证方法');
      await page.locator('.thesis-message.is-error').last().waitFor();
      await openManuscript();
      assert.match(await page.locator('.thesis-prose').innerText(), /保留最早写入的初稿/);
      await action('versions').click();
      assert.equal(await opened().locator('.thesis-version-row').count(), before);
    } finally {
      failLaterSection = false;
      if (await opened().isVisible()) await page.keyboard.press('Escape');
    }
  });

  await runCheck('模型返回空编辑时提示正文没有变化', async () => {
    await askFor('请修改绪论');
    const reply = page.locator('.thesis-message:not(.is-user)').last();
    assert.match(await reply.innerText(), /没有产生可应用的正文修改/);
    await reply.locator('.thesis-activity summary').click();
    assert.match(await reply.innerText(), /正在分析本轮请求/);
    await openManuscript();
    assert.match(await page.locator('.thesis-prose').innerText(), /保留最早写入的初稿/);
  });

  await runCheck('重新生成期间的手动编辑受到保留', async () => {
    const paused = Promise.withResolvers();
    pausedSection = paused;
    try {
      await page.getByRole('button', { name:'论文协作', exact:true }).click();
      await page.locator('[name="question"]').fill('重新生成初稿');
      await page.locator('[data-thesis-form="chat"] button[type="submit"]').click();
      await page.getByRole('button', { name:'按现有资料生成', exact:true }).click();
      await page.locator('[data-thesis-run-status]').filter({ hasText:'正在重新生成 1/3' }).waitFor();
      await openManuscript();
      await page.locator('.thesis-prose p').first().click();
      await page.keyboard.press('End');
      await page.keyboard.insertText('手动修改应保留。');
      await page.getByRole('button', { name:'论文协作', exact:true }).click();
      paused.resolve();
      await page.getByText('生成期间论文信息或正文已更新。已保留你当前的文稿。').waitFor();
      await openManuscript();
      assert.match(await page.locator('.thesis-prose').innerText(), /手动修改应保留/);
    } finally {
      paused.resolve();
      pausedSection = undefined;
    }
  });

  await runCheck('删除指定毕设，取消保留记录，确认后刷新仍只保留另一篇', async () => {
    await action('papers').click();
    await create(secondaryTitle, true);
    await directionForm.getByRole('button', { name:'按现有资料生成' }).click();
    await page.getByText('初稿已生成', { exact:false }).waitFor();
    await action('papers').click();
    await action('open-paper').filter({ hasText:primaryTitle }).click();
    await page.locator('.thesis-title-group h1').filter({ hasText:primaryTitle }).waitFor();
    await action('papers').click();
    const remove = opened().getByRole('button', { name:`删除${primaryTitle}`, exact:true });
    assert.equal(await remove.count(), 1, '论文列表中找不到指定论文的删除入口');
    await remove.click();
    await opened().getByRole('button', { name:'取消', exact:true }).click();
    assert.equal(await remove.count(), 1);
    await remove.click();
    await opened().getByRole('button', { name:'删除毕设', exact:true }).click();
    await opened().getByText(primaryTitle, { exact:true }).waitFor({ state:'hidden' });
    assert.equal(new URL(page.url()).hash, '#writing/thesis');
    await page.reload({ waitUntil:'domcontentloaded' });
    await page.getByRole('button', { name:'我的毕设', exact:true }).click();
    await opened().getByText(secondaryTitle, { exact:true }).waitFor();
    assert.equal(await opened().getByText(primaryTitle, { exact:true }).count(), 0);
  });
  assert.deepEqual(errors, []);
  for (const check of checks) console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.label}${check.reason ? '\n  ' + check.reason : ''}`);
  assert.ok(checks.every(check => check.ok), '论文状态验收存在失败项');
} finally {
  initialRetry.resolve();
  await browser.close();
}
