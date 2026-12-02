import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:8794').origin;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname));
const publicRoot = fileURLToPath(new URL('../public', import.meta.url));
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext({ viewport:{ width:1280, height:900 }, reducedMotion:'no-preference' });
const page = await context.newPage();
page.setDefaultTimeout(10000);

const titles = { active:'正在生成的验收文稿', paused:'暂停等待续写的验收文稿', completed:'已完成的验收文稿' };
const completeText = '完成文稿的正文必须保留。';
const gate = Promise.withResolvers();
const errors = [];
page.on('pageerror', error => errors.push(error.message));

try {
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (process.argv[2]) return route.continue();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status:404 });
    const file = path.resolve(publicRoot, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(publicRoot + path.sep)) return route.fulfill({ status:403 });
    try { await route.fulfill({ path:file }); }
    catch { await route.fulfill({ status:404 }); }
  });
  await installThesisTestAccount(context);
  await context.route('**/__recent_thesis_qa/v1/chat/completions', async route => {
    const { messages } = route.request().postDataJSON();
    const stage = messages[0].content.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
    let result;
    if (stage === 'SECTION') {
      const input = JSON.parse(messages[1].content);
      assert.equal(input.info.title, titles.active);
      await gate.promise;
      result = { blocks:[{ id:'p', type:'paragraph', text:'本次初稿已写完。' }] };
    } else if (stage === 'INDEPENDENT_REVIEW') result = { findings:[] };
    else if (stage === 'DRAFT_FIGURES') result = { figures:[] };
    else throw Error('Unexpected task ' + stage);
    await route.fulfill({ json:{ choices:[{ message:{ content:JSON.stringify(result) }, finish_reason:'stop' }] } });
  });

  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  await page.evaluate(async ({ origin, titles, completeText }) => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'recent-thesis-qa', name:'最近文稿验收模型', model:'fixture',
      baseUrl:origin + '/__recent_thesis_qa/v1' }, 'fixture-key');
    const store = await openThesisStore((await initTeam()).user.id);
    for (const [state, title] of Object.entries(titles)) {
      const paper = createThesis({ title, student:'测试学生', researchScope:'off' });
      const intro = { id:'intro', role:'introduction', title:'绪论', level:1, numbered:true };
      paper.outline = [intro];
      paper.stage = state === 'completed' ? 'generated' : 'drafting';
      paper.doc = { type:'doc', content:[thesisHeading(intro)] };
      if (state === 'completed') {
        paper.drafted = ['intro'];
        paper.doc.content.push(thesisParagraph(completeText,'intro-completed'));
      }
      await store.save(paper, 0);
    }
  }, { origin, titles, completeText });
  await page.reload({ waitUntil:'domcontentloaded' });

  const list = page.locator('.thesis-recent-papers');
  const row = key => list.locator('li').filter({ hasText:titles[key] });
  const open = key => row(key).locator('[data-thesis-action="open-paper"]');
  const remove = key => row(key).getByRole('button', { name:'删除' + titles[key], exact:true });
  const status = key => row(key).locator('.thesis-recent-status');
  const ring = key => status(key).locator('.thesis-loader');
  const animated = (active) => page.waitForFunction(({ title, active }) => {
    const row = [...document.querySelectorAll('.thesis-recent-papers li')].find(item => item.textContent.includes(title));
    const loader = row?.querySelector('.thesis-recent-status .thesis-loader');
    return loader && loader.getAnimations({ subtree:true }).some(animation => animation.playState === 'running') === active;
  }, { title:titles.active, active });

  await status('paused').getByText('初稿待继续', { exact:true }).waitFor();
  assert.equal(await list.locator('li').count(), 3);
  assert.equal(await status('completed').innerText(), '编辑中');
  assert.equal(await ring('paused').count(), 0);
  assert.equal(await ring('completed').count(), 0);
  for (const key of Object.keys(titles)) {
    await remove(key).waitFor();
    assert.equal(await open(key).locator('[data-thesis-action="delete-paper"]').count(), 0);
    const openBox = await open(key).boundingBox();
    const removeBox = await remove(key).boundingBox();
    assert.ok(openBox && removeBox && openBox.x + openBox.width <= removeBox.x + 1, 'The trash button must be at the trailing edge of its row.');
  }

  const section = page.waitForRequest(request => request.url().includes('/__recent_thesis_qa/v1/chat/completions') &&
    request.postDataJSON()?.messages?.[0]?.content.includes('[YANJI_THESIS_SECTION]'));
  section.catch(() => {});
  await open('active').click();
  await page.getByRole('button', { name:'继续生成初稿', exact:true }).click();
  await section;
  await page.getByRole('button', { name:'返回毕设首页', exact:true }).click();
  await status('active').getByText('初稿生成中', { exact:true }).waitFor();
  await ring('active').waitFor();
  await animated(true);
  assert.equal(await remove('active').isDisabled(), true);
  assert.equal(await ring('paused').count(), 0);
  assert.equal(await ring('completed').count(), 0);
  await page.emulateMedia({ reducedMotion:'reduce' });
  await animated(false);
  await page.emulateMedia({ reducedMotion:'no-preference' });
  await animated(true);
  if (process.env.THESIS_RECENT_QA_SCREENSHOT) {
    await page.locator('.thesis-home-library').screenshot({ path:process.env.THESIS_RECENT_QA_SCREENSHOT });
  }

  await page.setViewportSize({ width:390, height:844 });
  assert.equal(await list.evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
  const compactRemove = await remove('paused').boundingBox();
  const compactStatus = await status('paused').boundingBox();
  assert.ok(compactStatus && compactRemove && compactStatus.x + compactStatus.width <= compactRemove.x &&
    compactRemove.x + compactRemove.width <= 390, 'The narrow row must keep both the status and trash in view.');
  await page.setViewportSize({ width:1280, height:900 });

  await page.getByRole('button', { name:'我的毕设', exact:true }).click();
  const drawer = page.getByRole('dialog', { name:'我的毕设' });
  for (const [key, label] of [['active','初稿生成中'], ['paused','初稿待继续'], ['completed','编辑中']]) {
    await drawer.locator('.thesis-paper-list-row').filter({ hasText:titles[key] }).getByText(label, { exact:true }).waitFor();
  }
  await page.keyboard.press('Escape');

  gate.resolve();
  await status('active').getByText('编辑中', { exact:true }).waitFor();
  assert.equal(await ring('active').count(), 0);
  assert.equal(await remove('active').isEnabled(), true);
  await remove('paused').click();
  const confirmation = page.getByRole('dialog', { name:'删除毕设' });
  await confirmation.getByText(`删除「${titles.paused}」？`, { exact:true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#writing/thesis');
  await confirmation.getByRole('button', { name:'取消', exact:true }).click();
  await confirmation.waitFor({ state:'hidden' });
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await row('paused').count(), 1);
  await remove('paused').click();
  await confirmation.getByRole('button', { name:'删除毕设', exact:true }).click();
  await row('paused').waitFor({ state:'hidden' });
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await list.locator('li').count(), 2);
  await page.reload({ waitUntil:'domcontentloaded' });
  await row('active').waitFor();
  assert.equal(await row('paused').count(), 0);
  assert.equal(await status('active').innerText(), '编辑中');
  await open('completed').click();
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  await page.locator('[data-thesis-editor]').getByText(completeText, { exact:true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS 最近文稿末尾删除入口保留确认流程，运行中才显示旋转环，暂停与完成状态正确，其他文稿保留。');
} finally {
  gate.resolve();
  await browser.close();
}
