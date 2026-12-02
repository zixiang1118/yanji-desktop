import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { CELL_LINES } from '../public/cell-lines.js';

const origin = process.argv[2] || 'http://127.0.0.1:8876';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const page = await browser.newPage({viewport:{width:1360,height:960}});
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const query = page.locator('[data-cell-search]');
const detail = page.locator('[data-cell-detail]');
const photo = page.locator('[data-cell-photo]');
const output = process.env.CELL_QA_OUTPUT;
async function screenshot(name) {
  if (!output) return;
  await mkdir(output,{recursive:true});
  await page.screenshot({path:path.join(output, name + '.png')});
}
try {
  await page.goto(origin + '/#library');
  const nav = page.getByRole('navigation',{name:'资料库类型'});
  await nav.getByRole('link',{name:'论文资料库'}).waitFor();
  assert.equal(await nav.getByRole('link',{name:'论文资料库'}).getAttribute('aria-current'),'page');
  await page.locator('#kb-files').waitFor({state:'attached'});
  await nav.getByRole('link',{name:'细胞库'}).click();
  await query.waitFor();
  assert.equal(await nav.getByRole('link',{name:'细胞库'}).getAttribute('aria-current'),'page');
  for (const cell of CELL_LINES) {
    await query.fill('ATCC ' + cell.id);
    await page.locator('[data-cell-detail="' + cell.id + '"]').waitFor();
    assert.ok((await detail.innerText()).includes(cell.medium));
    assert.equal(await detail.locator('.cell-passage li').count(),cell.passageSteps.length);
    assert.equal(await detail.getByRole('link',{name:/ATCC 原始条目/}).getAttribute('href'),cell.sourceUrl);
    await page.waitForFunction(() => {const img=document.querySelector('[data-cell-photo]');return img?.complete && img.naturalWidth>100;});
    assert.equal(await photo.getAttribute('src'),cell.image.src);
  }
  await query.fill('海拉');
  await page.locator('[data-cell-detail="CCL-2"]').waitFor();
  await query.fill('');
  await screenshot('cells-desktop');
  await query.fill('293T');
  await page.getByText('尚未收录这个细胞株').waitFor();
  assert.equal(await detail.count(),0);
  assert.ok((await page.getByRole('link',{name:/在 ATCC 搜索/}).getAttribute('href')).includes('293T'));
  await query.fill('CRL-3216');
  assert.ok((await page.getByRole('link',{name:/产品说明书 PDF/}).getAttribute('href')).endsWith('id=CRL-3216'));
  if (process.env.CELL_QA_PDF) {
    await page.locator('.sheet-reader summary').click();
    await page.locator('.sheet-reader input').setInputFiles(process.env.CELL_QA_PDF);
    await page.getByText(/正在查找 CRL-3216，.*CCL-243/).waitFor();
    assert.equal(await page.locator('.sheet-locations button').count(),0);
    await query.fill('其他株的产品说明书');
    await page.locator('.sheet-reader summary').click();
    await page.locator('.sheet-reader input').setInputFiles(process.env.CELL_QA_PDF);
    await page.getByRole('button',{name:/传代步骤 · 第/}).waitFor();
    assert.match(await page.locator('.sheet-reader [role="status"]').innerText(),/CCL-243/);
    await page.getByRole('button',{name:/培养形态 · 第/}).waitFor();
  }
  await nav.getByRole('link',{name:'论文资料库'}).click();
  await page.locator('#kb-files').waitFor({state:'attached'});
  await page.goBack();
  await query.waitFor();
  await page.reload();
  await query.waitFor();
  await page.setViewportSize({width:390,height:844});
  await query.fill('MCF-7');
  await page.locator('[data-cell-detail="HTB-22"]').waitFor();
  assert.ok(await page.locator('[data-cell-select]').isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await screenshot('cells-mobile');
  assert.deepEqual(errors,[]);
  console.log('Verified paper navigation, ' + CELL_LINES.length + ' catalogue identities with licensed photos, independent subline search, ATCC fallback, refresh and mobile layout.');
} finally {
  await browser.close();
}
