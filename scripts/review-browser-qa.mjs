import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { unzipSync, strFromU8 } from '../public/vendor/fflate-0.8.2/esm/browser.js';
import { pdfFixture } from '../tests/fixtures/document-files.mjs';

// All model traffic is intercepted; this script never uses a real model key.
const origin = new URL(process.argv[2] || 'http://127.0.0.1:8794').origin;
const output = process.env.REVIEW_QA_OUTPUT || 'D:/科研agent/outputs/long-review-fix-20261115';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const requests = [], errors = [], checks = [];
const headings = ['摘要', '研究背景与证据', '研究方法比较', '结果与适用边界', '局限与未来研究', '结论与参考资料'];
const firstHalf = '本段为自动化测试使用的合成综述正文，不代表真实研究结论。';
const sectionTexts = headings.map((heading, section) => Array.from({ length:38 }, (_, paragraph) =>
  `第${section + 1}节第${paragraph + 1}段。${firstHalf}比较参考研究A与参考研究B提供的方法、证据范围和局限；仅用于检查分章写作、进度保留和格式导出。[参考研究A.pdf，第1页] [参考研究B.pdf，第2页]`
).join('\n\n') + `\n\nSECTION_${section + 1}_COMPLETE` + (section === 5 ? '\n\n[1] 参考研究A.pdf，合成测试资料，第1页。\n[2] 参考研究B.pdf，合成测试资料，第2页。\nREVIEW_LAST_REFERENCE_7Q' : ''));
const cut = 780;
const sectionCalls = new Map();
let regularCalls = 0, outlineCalls = 0;
const json = (content, finish_reason = 'stop') => ({ choices:[{ index:0, message:{ role:'assistant', content }, finish_reason }] });
const stream = frames => frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n';

async function isolatedPage() {
  const context = await browser.newContext({ viewport:{ width:1440, height:980 }, acceptDownloads:true });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://api.deepseek.com') {
      const body = route.request().postDataJSON();
      const system = String(body.messages[0]?.content || '');
      requests.push({ stage:system.includes('[YANJI_REVIEW_OUTLINE]') ? 'outline' : system.includes('[YANJI_REVIEW_SECTION]') ? 'section' : 'chat', body });
      if (system.includes('[YANJI_REVIEW_OUTLINE]')) {
        outlineCalls++;
        assert.ok(JSON.stringify(body.messages).includes('参考研究A.pdf'), 'first PDF reaches outline');
        assert.ok(JSON.stringify(body.messages).includes('参考研究B.pdf'), 'second PDF reaches outline');
        return route.fulfill({ json:json(JSON.stringify({ title:'合成文献综述验收样本', sections:headings.map(heading => ({ heading, brief:'对比两份合成资料的方法、结果和局限，保留文件页码引用。' })) })) });
      }
      if (system.includes('[YANJI_REVIEW_SECTION]')) {
        const section = Number(String(body.messages[1]?.content).match(/当前章节：(\d+)\./)?.[1]);
        assert.ok(section >= 1 && section <= 6, 'current section is explicit');
        const count = (sectionCalls.get(section) || 0) + 1;
        sectionCalls.set(section, count);
        if (section === 2 && count === 1) return route.fulfill({ json:json(sectionTexts[1].slice(0, cut), 'length') });
        if (section === 2 && count === 2) {
          assert.match(body.messages.at(-1).content, /输出长度限制中断/);
          assert.equal(body.messages.at(-2).content, sectionTexts[1].slice(0, cut));
          return route.fulfill({ json:json(sectionTexts[1].slice(cut)) });
        }
        if (section === 3 && count === 1) return route.fulfill({ contentType:'text/event-stream', body:stream([
          { choices:[{ index:0, delta:{ content:sectionTexts[2].slice(0, cut) }, finish_reason:null }] },
          { error:{ message:'SYNTHETIC_CHAPTER_INTERRUPTION' } }
        ]) });
        if (section === 3 && count === 2) {
          assert.match(body.messages.at(-1).content, /上次写作中断/);
          assert.equal(body.messages.at(-2).content, sectionTexts[2].slice(0, cut));
          return route.fulfill({ json:json(sectionTexts[2].slice(cut)) });
        }
        return route.fulfill({ json:json(sectionTexts[section - 1]) });
      }
      regularCalls++;
      return route.fulfill({ json:json(regularCalls === 1 ? '普通聊天也会保留已经生成的前半句，' : '继续完成后半句。REGULAR_CONTINUED_9K', regularCalls === 1 ? 'length' : 'stop') });
    }
    if (url.origin === origin && url.pathname === '/api/documents/convert') return route.fulfill({ status:503, json:{ error:'Synthetic QA uses the local PDF text fallback.' } });
    if (url.origin === origin || !['http:', 'https:'].includes(url.protocol)) return route.continue();
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem('yanji-knowledge-scope', 'off');
    localStorage.setItem('yanji-skill-selection-mode-v1', 'off');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin, { waitUntil:'domcontentloaded', timeout:60000 });
  await page.locator('#question').waitFor();
  await page.evaluate(async () => {
    const { saveConfiguredModel } = await import('/model-store.js');
    const { setSkillSelectionMode } = await import('/figure-skills.js');
    setSkillSelectionMode('off');
    await saveConfiguredModel({ id:'qa-review', name:'Synthetic DeepSeek QA', model:'deepseek-flash', baseUrl:'https://api.deepseek.com' }, 'synthetic-qa-only-key');
  });
  return page;
}

async function currentReply(page) {
  return page.evaluate(() => {
    const workspace = JSON.parse(localStorage.getItem('yanji-workspace-v1'));
    return workspace.chats.find(chat => chat.id === workspace.currentChat)?.messages.at(-1);
  });
}

async function send(page, question) {
  await page.locator('#question').fill(question);
  await page.locator('#send').click();
  await page.waitForFunction(() => {
    const workspace = JSON.parse(localStorage.getItem('yanji-workspace-v1') || '{}');
    const reply = workspace.chats?.find(chat => chat.id === workspace.currentChat)?.messages.at(-1);
    return reply?.role === 'assistant' && ['complete','error','stopped'].includes(reply.status) && !document.querySelector('[data-action="stop-generation"]');
  }, null, { timeout:90000 });
}

try {
  await mkdir(output, { recursive:true });
  const page = await isolatedPage();
  const files = [
    { name:'参考研究A.pdf', mimeType:'application/pdf', buffer:pdfFixture({ pages:3, textPerPage:'Synthetic reference A. Controlled method comparison. ' }) },
    { name:'参考研究B.pdf', mimeType:'application/pdf', buffer:pdfFixture({ pages:4, textPerPage:'Synthetic reference B. Limits of evidence and future validation. ' }) }
  ];
  await page.locator('#chat-files').setInputFiles(files);
  await page.waitForFunction(() => document.querySelectorAll('#attachment-tray .attachment-open').length === 2, null, { timeout:90000 });
  await send(page, '仅依据我提供的全部附件，写一篇20-30页的论文综述，比较研究方法和局限，最后给我一个Word版。');
  const failed = await currentReply(page);
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /SYNTHETIC_CHAPTER_INTERRUPTION/);
  assert.equal(failed.reviewJob.sections[0].status, 'complete');
  assert.equal(failed.reviewJob.sections[1].status, 'complete');
  assert.equal(failed.reviewJob.sections[1].text, sectionTexts[1]);
  assert.equal(failed.reviewJob.sections[2].text, sectionTexts[2].slice(0, cut));
  assert.equal(failed.reviewJob.sections[2].status, 'pending');
  assert.equal(sectionCalls.get(2), 2);
  checks.push('Two uploaded PDFs reach review planning and chapter evidence; truncated chapter automatically continues without repeated text.');
  await page.screenshot({ path:path.join(output, 'review-interrupted-desktop.png'), fullPage:false });

  await page.reload({ waitUntil:'domcontentloaded' });
  await page.locator('[data-action="resume-review"]').waitFor();
  const reloaded = await currentReply(page);
  assert.equal(reloaded.reviewJob.sections[2].text, failed.reviewJob.sections[2].text);
  await page.locator('[data-action="resume-review"]').click();
  await page.waitForFunction(() => {
    const workspace = JSON.parse(localStorage.getItem('yanji-workspace-v1') || '{}');
    return workspace.chats?.find(chat => chat.id === workspace.currentChat)?.messages.at(-1)?.reviewJob?.status === 'complete' && !document.querySelector('[data-action="stop-generation"]');
  }, null, { timeout:90000 });
  const completed = await currentReply(page);
  assert.equal(completed.status, 'complete');
  assert.ok(completed.reviewJob.sections.every(section => section.status === 'complete'));
  for (let index = 0; index < sectionTexts.length; index++) assert.equal(completed.reviewJob.sections[index].text, sectionTexts[index], `chapter ${index + 1} is preserved exactly`);
  assert.equal(sectionCalls.get(1), 1, 'completed chapter is never regenerated');
  assert.equal(sectionCalls.get(2), 2, 'completed continued chapter is never regenerated');
  assert.equal(sectionCalls.get(3), 2, 'interrupted chapter resumes once');
  assert.equal(outlineCalls, 1, 'outline survives reload');
  checks.push('Provider error preserves in-progress chapter; reload and resume skip completed chapters and append only unfinished content.');

  const downloadEvent = page.waitForEvent('download');
  await page.locator('[data-action="download-word-reply"]').click();
  const download = await downloadEvent;
  const bytes = await readFile(await download.path());
  await writeFile(path.join(output, 'browser-review.docx'), bytes);
  const archive = unzipSync(bytes), documentXml = strFromU8(archive['word/document.xml']);
  for (let section = 1; section <= 6; section++) assert.ok(documentXml.includes(`SECTION_${section}_COMPLETE`));
  assert.ok(documentXml.includes('REVIEW_LAST_REFERENCE_7Q'));
  assert.ok(documentXml.includes('参考研究A.pdf，第1页'));
  assert.ok(documentXml.includes('参考研究B.pdf，第2页'));
  assert.ok(archive['[Content_Types].xml'] && archive['word/styles.xml']);
  assert.ok(!bytes.includes(Buffer.from('synthetic-qa-only-key')));
  checks.push('Download is a complete DOCX archive containing every chapter, the final reference and file/page citations.');
  await page.screenshot({ path:path.join(output, 'review-complete-desktop.png'), fullPage:false });
  await page.setViewportSize({ width:390, height:844 });
  await page.locator('.sidebar').waitFor({ state:'hidden' });
  await page.locator('[data-action="download-word-reply"]').scrollIntoViewIfNeeded();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'mobile document does not overflow horizontally');
  assert.ok(await page.locator('[data-action="download-word-reply"]').isVisible());
  await page.screenshot({ path:path.join(output, 'review-complete-mobile.png'), fullPage:false, animations:'disabled' });
  checks.push('Completed review, progress and Word download remain usable at 390px width without horizontal overflow.');

  const regular = await isolatedPage();
  await send(regular, '用一段话解释为什么需要设置对照组。');
  const regularReply = await currentReply(regular);
  assert.equal(regularReply.status, 'complete');
  assert.equal(regularReply.text, '普通聊天也会保留已经生成的前半句，继续完成后半句。REGULAR_CONTINUED_9K');
  assert.equal(regularReply.reviewJob, undefined);
  assert.equal(regularCalls, 2);
  checks.push('Ordinary chat also recovers from one length cutoff without entering the review workflow.');
  assert.deepEqual(errors, []);
  const report = { passed:true, origin, syntheticModel:true, checks, outlineCalls, sectionCalls:Object.fromEntries(sectionCalls), regularCalls, modelRequests:requests.length, pageErrors:errors, docxBytes:bytes.length };
  await writeFile(path.join(output, 'browser-qa-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await writeFile(path.join(output, 'browser-qa-failure.json'), JSON.stringify({ message:error.message, stack:error.stack, requests:requests.map(request => ({ stage:request.stage, currentSection:String(request.body.messages[1]?.content).match(/当前章节：(\d+)\./)?.[1] })), pageErrors:errors }, null, 2));
  throw error;
} finally {
  await browser.close();
}
