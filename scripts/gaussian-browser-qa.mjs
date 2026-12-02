// Run against a local dev server or the released site. All study data stays in
// disposable browser contexts. The printed values below are UI test fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const origin = process.argv[2] || 'http://127.0.0.1:8876';
const sdf = await fs.readFile(new URL('../public/molecules/caffeine-2519.sdf', import.meta.url), 'utf8');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const gl = key => page.locator('[data-gl="' + key + '"]');
const field = name => page.locator('#gaussian-lab-root [name="' + name + '"]');
const status = async text => page.waitForFunction(value => document.querySelector('[data-gl="status"]')?.textContent.includes(value), text);
const open = async () => {
  await page.locator('[data-action="project-gaussian"]').click();
  await page.locator('#gaussian-lab-root dialog[open]').waitFor();
};
async function blobText(download) {
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}
const captures = [];
await page.route('https://gaussian-qa.invalid/v1/chat/completions', async route => {
  captures.push(route.request().postDataJSON());
  await route.fulfill({ json: { choices: [{ message: { content: '验收用模型响应' }, finish_reason: 'stop' }] } });
});

async function addCandidate(name, band, failed, first) {
  if (!first) await gl('add').click();
  if (first) await field('source').selectOption('0');
  else await field('structureFile').setInputFiles({ name: 'fixture.sdf', mimeType: 'chemical/x-mdl-sdfile', buffer: Buffer.from(sdf) });
  await field('name').fill(name);
  await page.locator('[data-form="structure"] [type="submit"]').click();
  await field('task').selectOption('td');
  await field('reviewed').check();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-form="job"] [type="submit"]').click()]);
  const input = await blobText(dl), job = input.match(/YANJI-JOB ([\w-]+)/)[1];
  assert.equal(dl.suggestedFilename(), 'yanji-' + job + '.gjf');
  assert.match(input, /TD\(NStates=10\)/);
  const file = [
    ' Entering Gaussian System, Link 0=g16', ' -----', ' #p B3LYP/6-31G(d) TD(NStates=10)', ' -----',
    ' YANJI-JOB ' + job, ' Charge = 0 Multiplicity = 1',
    ' SCF Done: E(RB3LYP) = -76.0', ' Alpha  occ. eigenvalues --   -0.40100',
    ' Alpha virt. eigenvalues --   0.02000', ' Dipole moment (field-independent basis, Debye):',
    ' X=0.0 Y=0.0 Z=1.2 Tot=1.2', ' Excited State   1: Singlet-A ' + (1239.84/band).toFixed(4) + ' eV  ' + band + '.00 nm f=0.2510',
    failed ? ' Error termination via Lnk1e in /g16/l9999.exe' : ' Normal termination of Gaussian 16 at Mon Jan 01 02:00:00 2024.', ''
  ].join('\r\n');
  const upload = text => gl('log-file').setInputFiles({ name: name + '.log', mimeType: 'text/plain', buffer: Buffer.from(text) });
  if (first) {
    await upload(file.replace(job, 'different-task'));
    await status('另一个任务');
  }
  await upload(file);
  await gl('download-log').waitFor();
  const [raw] = await Promise.all([page.waitForEvent('download'), gl('download-log').click()]);
  assert.equal(await blobText(raw), file);
  if (!failed) {
    await page.locator('.gl-result table').first().locator('[data-line]').first().click();
    assert.match(await gl('source-lines').innerText(), /eigenvalues/);
  }
  return job;
}

try {
  await page.goto(origin + '/#project/p1');
  await page.locator('[data-action="project-gaussian"]').waitFor();
  // Seed the disposable context before the application reads its workspace.
  // A slow initial account/knowledge refresh can otherwise overwrite a fixture
  // written to localStorage after the page has initialized.
  await page.addInitScript(sdf => {
    if (sessionStorage.getItem('gaussian-fixture-ready')) return;
    const key = 'yanji-workspace-v1', data = JSON.parse(localStorage.getItem(key));
    data.chats.push({ id:'gaussian-browser-fixture', title:'测试结构', project:'p1', messages:[{role:'assistant', text:'测试结构', status:'complete', moleculeModel:{sdf, source:'file', title:'本课题模型'}}] });
    localStorage.setItem(key, JSON.stringify(data));

    sessionStorage.setItem('gaussian-fixture-ready', '1');
  }, sdf);
  await page.evaluate(async()=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'fixture',name:'QA',model:'qa',baseUrl:'https://gaussian-qa.invalid/v1'},'non-secret-test-value');
  });
  await page.reload();
  await open();
  await addCandidate('QA参照物', 400, false, true);
  await addCandidate('QA候选甲', 435, false, false);
  await field('uvNm').fill('429');
  await field('conditions').fill('仅供界面验证');
  await field('decision').selectOption('优先验证');
  await page.locator('[data-form="measurement"] [type="submit"]').click();
  await status('已保存实验');
  await addCandidate('QA候选乙', 600, true, false);
  await gl('compare').click();
  await field('objective').fill('比较强跃迁红移，测试数据');
  await field('metric').selectOption('uv');
  await page.locator('[data-form="objective"] [type="submit"]').click();
  await status('已保存筛选目标');
  const rows = page.locator('.gl-comparison tr');
  assert.match(await rows.filter({hasText:'QA候选甲'}).innerText(), /35\.000 nm/);
  assert.match(await rows.filter({hasText:'QA候选甲'}).innerText(), /429/);
  assert.doesNotMatch(await rows.filter({hasText:'QA候选乙'}).innerText(), /600/);
  await gl('explain').click();
  await page.getByText('验收用模型响应', {exact:true}).waitFor();
  assert.equal(captures.length, 1);
  const captured = JSON.parse(captures[0].messages.at(-1).content);
  assert.equal(captured.candidates.length, 1);
  assert.equal(captured.candidates[0].delta, 35);
  assert.doesNotMatch(JSON.stringify(captured), /V2000|eigenvalues|QA候选乙/);
  await gl('close').click();
  await page.reload();
  await open();
  await gl('compare').click();
  await rows.filter({hasText:'QA候选甲'}).waitFor();
  assert.match(await rows.filter({hasText:'QA候选甲'}).innerText(), /35\.000 nm/);
  const output = process.env.GAUSSIAN_QA_OUTPUT;
  if (output) {
    await fs.mkdir(output, {recursive:true});
    await page.screenshot({path:path.join(output,'comparison-desktop.png')});
  }
  await page.setViewportSize({ width:390, height:844 });
  const fits = await page.locator('#gaussian-lab-root dialog').evaluate(el => el.getBoundingClientRect().right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1);
  assert.ok(fits, 'The mobile dialog must fit the viewport; wide tables may scroll inside their container');
  if (output) await page.screenshot({path:path.join(output,'comparison-mobile.png')});
  assert.deepEqual(errors, []);
  console.log('Passed: project model and file import, verified job input, mismatched log, raw bytes, source lines, failed exclusion, numeric comparison, measurement, model evidence, persistence and mobile layout.');
} finally {
  await browser.close();
}
