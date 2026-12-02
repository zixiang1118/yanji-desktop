import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const origin = process.argv[2] || 'http://127.0.0.1:8895';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];

async function openPage(viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/#knowledge/cells', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-cell-add]').waitFor();
  return page;
}

async function copyResult(page) {
  const hit = page.locator('.atcc-result').filter({ hasText:'CRL-3216' }).last();
  assert.match(await hit.innerText(), /HEK293T/i);
  assert.match(await hit.getByRole('link', {name:/Cellosaurus/}).getAttribute('href'), /CVCL_0063$/);
  await hit.getByRole('button', {name:'复制案例到细胞库'}).click();
  await page.locator('[data-cell-detail="CRL-3216"] .cell-saved-details').waitFor();
}

try {
  const page = await openPage({ width:1360, height:960 });
  const name = '实验室株 QA-47';
  await page.locator('[data-cell-add]').click();
  const form = page.locator('[data-cell-form]');
  await form.locator('[name=name]').fill(name);
  await form.locator('[name=aliases]').fill('QA47');
  await form.locator('[name=notes]').fill('独立批次 <A>');
  await form.getByRole('button', {name:'保存到细胞库'}).click();
  await page.locator('[data-cell-detail]').getByText('独立批次 <A>').waitFor();
  await page.reload();
  await page.locator('[data-cell-search]').fill('QA47');
  await page.locator('[data-cell-detail]').getByRole('heading', {name,exact:true}).waitFor();

  await page.getByRole('button', {name:'工作台',exact:true}).click();
  await page.locator('#composer-tools').click();
  await page.getByRole('menuitem', {name:'ATCC 检索',exact:true}).click();
  await page.locator('#field-atcc-query').fill('ATCC CRL-3216');
  await page.getByRole('button', {name:'检索细胞',exact:true}).click();
  await copyResult(page);
  await page.getByRole('button', {name:'编辑记录'}).click();
  await form.locator('[name=notes]').fill('本批次待核对培养记录');
  await form.getByRole('button', {name:'保存修改'}).click();
  await page.locator('[data-cell-detail]').getByText('本批次待核对培养记录').waitFor();
  await page.getByRole('button', {name:'工作台',exact:true}).click();
  await page.locator('#question').fill('帮我查一下 293T 细胞');
  await page.locator('#send').click();
  await page.locator('.atcc-results').nth(1).waitFor();
  await copyResult(page);

  // Exercise model planning without a paid model. The resulting catalogue lookup is live.
  await page.getByRole('button', {name:'工作台',exact:true}).click();
  const description = '在 ATCC 检索乳腺癌细胞株';
  const modelRequests = [];
  const modelBase = 'https://planner.invalid/v1';
  await page.route(modelBase + '/chat/completions', route => {
    modelRequests.push(route.request().postDataJSON());
    return route.fulfill({json:{choices:[{finish_reason:'stop',message:{content:'{"query":"breast cancer"}'}}]}});
  });
  await page.evaluate(async baseUrl => {
    const {saveModel} = await import('/model-store.js');
    saveModel({name:'QA',model:'query-planner',baseUrl}, 'fixture-planner-key');
  }, modelBase);
  await page.locator('#question').fill(description);
  await page.locator('#send').click();
  const plannedResults = page.locator('.atcc-results').nth(2);
  await plannedResults.waitFor();
  assert.ok(await plannedResults.locator('.atcc-result').count());
  assert.equal(modelRequests.length, 1);
  const messages = modelRequests[0].messages;
  assert.equal(messages.length, 2);
  assert.equal(messages[1].content, description);

  await page.getByRole('button', {name:'数据与设置',exact:true}).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', {name:'导出全部数据'}).click();
  const download = await downloaded;
  const bytes = await readFile(await download.path());
  const backup = JSON.parse(bytes);
  assert.equal(backup.cellCases.length, 2);
  assert.equal(backup.cellCases.filter(cell => cell.catalog === 'CRL-3216').length, 1);
  assert.ok(backup.cellCases.find(cell => cell.name === name));
  assert.ok(backup.chats.some(chat => chat.messages.some(message => message.atccSearch?.results.length)));

  const mobile = await openPage({ width:390, height:844 });
  assert.equal(await mobile.getByText(name, {exact:true}).count(), 0);
  await mobile.goto(origin + '/#home');
  await mobile.locator('#composer-tools').click();
  await mobile.getByRole('menuitem', {name:'ATCC 检索',exact:true}).click();
  assert.ok(await mobile.getByRole('button', {name:'检索细胞'}).isVisible());
  await mobile.getByRole('button', {name:'取消',exact:true}).click();
  await mobile.setViewportSize({ width:1180, height:880 });
  await mobile.getByRole('button', {name:'数据与设置',exact:true}).click();
  await mobile.locator('#backup-file').setInputFiles({ name:'qa.json', mimeType:'application/json', buffer:bytes });
  await mobile.locator('#backup-file').waitFor({state:'detached'});
  await mobile.goto(origin + '/#knowledge/cells');
  await mobile.setViewportSize({ width:390, height:844 });
  await mobile.locator('[data-cell-search]').fill('CRL-3216');
  await mobile.locator('[data-cell-detail="CRL-3216"] .cell-saved-details').waitFor();
  await mobile.locator('[data-cell-detail="CRL-3216"]').getByText('本批次待核对培养记录').waitFor();
  await mobile.locator('[data-cell-search]').fill('QA47');
  await mobile.locator('[data-cell-detail]').getByText('独立批次 <A>').waitFor();
  await mobile.locator('[data-cell-add]').click();
  assert.equal(await mobile.locator('[data-cell-dialog]').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  assert.deepEqual(errors, []);
  console.log('Passed manual entry, refresh, live ATCC lookup, chat lookup, model-planned search (fixture model), duplicate copy, backup round trip and mobile layout.');
} finally {
  await browser.close();
}
