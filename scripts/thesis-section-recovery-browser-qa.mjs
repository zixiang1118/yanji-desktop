import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from '../public/vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js';
import { fixtureThesisAbstract, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const fullText = 'The test collection contains exactly 37 records.';
const pdf = await PDFDocument.create();
pdf.addPage().drawText(fullText, { x:30, y:740, size:12 });
const bytes = Buffer.from(await pdf.save());
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message));
const completion = (content, finishReason = 'stop') => ({ json:{ choices:[{ finish_reason:finishReason, message:{ content } }] } });
const result = value => completion(JSON.stringify(value));
const sectionTitles = ['背景','方法','讨论'];
const sectionIds = ['intro','methods','discussion'];
const budgetParagraphs = {
  intro:'第一节讨论检索条件与范围。',
  methods:'第二节保留独立完成的引用核查步骤。',
  discussion:'第三节讨论公开记录的覆盖范围。'
};
let scenario, calls, searches, downloads, allowResume, pendingRoute;

await installThesisTestAccount(context);
await context.route('**/api/literature/search', route => {
  searches++;
  const { query } = route.request().postDataJSON();
  const searchedAt = '2026-11-28T02:00:00.000Z';
  return route.fulfill({ json:{ query, status:'success', provider:'arXiv', searchedAt,
    sources:[{ provider:'arXiv', status:'success', count:1, searchedAt }],
    records:[{ id:'2411.13579v1', provider:'arXiv', title:'Sample collection', authors:['Test Author'],
      published:'2024-11-20T09:00:00Z', abstract:'A collection is documented.' }] } });
});
await context.route('**/api/literature/fulltext?**', route => {
  downloads++;
  return route.fulfill({ contentType:'application/pdf', body:bytes });
});
const modelReply = route => {
  const { messages, max_tokens, thinking, reasoning_effort } = route.request().postDataJSON();
  const prompt = messages[0].content, data = JSON.parse(messages[1].content);
  if (prompt.includes('[YANJI_THESIS_DRAFT_FIGURES]')) return route.fulfill(result({ figures:[] }));
  if (prompt.includes('[YANJI_THESIS_INDEPENDENT_REVIEW]')) return route.fulfill(result({ findings:[] }));
  assert.match(prompt,/\[YANJI_THESIS_SECTION\]/);
  const id = data.section.id;
  const source = [...(data.materials || []), ...(data.research?.materials || [])].find(item => item.excerpt?.includes(fullText));
  calls.push({ id, evidenceId:source?.id, budget:max_tokens, thinking:thinking?.type, effort:reasoning_effort });
  if (data.section.role === 'abstract') return route.fulfill(result(fixtureThesisAbstract(data.section)));
  if (scenario === 'official-budget') return route.fulfill(result({ blocks:[{ id:'p', type:'paragraph', text:budgetParagraphs[id] }] }));
  if (scenario === 'length-budget') {
    if (!max_tokens) return route.fulfill(completion('{"blocks":[{"type":"paragraph","text":"截断片段','length'));
    const json = JSON.stringify({ blocks:[{ id:'p', type:'paragraph', text:budgetParagraphs[id] }] });
    // The body is complete even though the provider stopped during a trailing explanation.
    if (id === 'methods') return route.fulfill(completion(json + '\n已完成上述整理，后续说明','length'));
    return route.fulfill(completion(json));
  }
  if (id === 'methods') {
    if (scenario === 'unauthorized') return route.fulfill({ status:401, json:{ error:{ message:'Invalid test credential' } } });
    if (scenario === 'cancel') {
      if (calls.filter(call => call.id === id).length === 1) return route.fulfill(completion('{"blocks":[','length'));
      pendingRoute = route;
      return;
    }
    if (!source) return route.fulfill(result({ search:{ academic:'sample collection', providers:['arxiv'] } }));
    const laterSectionWritten = calls.some(call => call.id === 'discussion');
    if (!laterSectionWritten || scenario === 'persistent' && !allowResume) return route.fulfill(completion('{"blocks":['));
  }
  const text = id === 'methods' ? `公开资料收录了 37 条记录[[cite:${source.id}]]。` : ({
    intro:'本文考察公开资料的检索方法。', discussion:'讨论覆盖资料的代表性与样本偏差。', abstract:'研究基于公开样本，分析检索方法和适用范围。'
  })[id];
  return route.fulfill(result({ blocks:[{ type:'paragraph', id:'p', text }] }));
};
await context.route('**/__section_recovery/v1/chat/completions',modelReply);
await context.route('https://api.deepseek.com/**',route => new URL(route.request().url()).pathname === '/v1/chat/completions'
  ? modelReply(route) : route.fulfill({ status:404, json:{} }));

async function seedAndOpen(name) {
  scenario = name;
  calls = [];
  searches = downloads = 0;
  allowResume = false;
  const id = await page.evaluate(async ({ name, sectionIds, sectionTitles }) => {
    const { createThesis, thesisHeading } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const paper = createThesis({ title:'章节恢复验收 ' + name });
    paper.stage = 'drafting';
    paper.outline = sectionIds.map((id, i) => ({ id, title:sectionTitles[i], role:['introduction','methods','discussion'][i], level:1, numbered:true }));
    if (name === 'persistent') paper.outline.unshift({ id:'abstract', title:'摘要', role:'abstract', level:1, numbered:false });
    paper.doc = { type:'doc', content:paper.outline.map(thesisHeading) };
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0);
    return paper.id;
  }, { name, sectionIds, sectionTitles });
  await page.goto(origin + '/?scenario=' + name + '#writing/thesis/' + id + '/dialogue', { waitUntil:'domcontentloaded' });
  return id;
}

const replies = page.locator('.thesis-message:not(.is-user) .thesis-message-text');
async function generate(id, previous = 0) {
  await page.locator('[data-thesis-action="generate"]').click();
  return savedAfterReply(id,previous);
}
async function savedAfterReply(id, previous = 0) {
  await replies.nth(previous).waitFor({ timeout:30000 });
  return page.evaluate(async paperId => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    return (await (await openThesisStore((await initTeam()).user.id)).list()).find(item => item.paper.id === paperId).paper;
  }, id);
}

function verifyRecoveryCalls() {
  const ids = calls.map(call => call.id);
  const later = ids.indexOf('discussion');
  assert.ok(later > 1,'其余章节应在出错章节的补写之前完成，实际调用顺序为 ' + ids.join(' → '));
  assert.equal(ids.filter(id => id === 'intro').length,1);
  assert.equal(ids.filter(id => id === 'discussion').length,1);
  const attempts = calls.slice(1,later);
  assert.equal(attempts[0].evidenceId,undefined);
  assert.ok(attempts.slice(1).length >= 2 && attempts.slice(1).every(call => call.id === 'methods' && call.evidenceId),'补检后先重试本章');
  const backfill = calls.slice(later + 1);
  assert.ok(backfill.length && backfill.every(call => call.id === 'methods' && call.evidenceId === attempts[1].evidenceId),'末尾补写应复用同一份已读取的全文');
  assert.deepEqual([searches,downloads],[1,1]);
}

function body(paper,id) {
  const index = paper.doc.content.findIndex(node => node.type === 'heading' && node.attrs.thesisId === id);
  return paper.doc.content[index + 1];
}
function verifyComplete(paper) {
  assert.equal(paper.stage,'generated');
  const expected = scenario === 'persistent' ? ['abstract', ...sectionIds] : sectionIds;
  assert.deepEqual([...paper.drafted].sort(),[...expected].sort());
  assert.deepEqual(paper.doc.content.map(node => node.type),expected.flatMap(id => id === 'abstract' ? ['heading','paragraph','paragraph'] : ['heading','paragraph']));
  assert.deepEqual(paper.doc.content.filter(node => node.type === 'heading').map(node => node.attrs.thesisId),expected);
  const citation = body(paper,'methods').content.find(node => node.type === 'thesisCitation');
  assert.equal(citation.attrs.refId,paper.materials.find(item => item.text?.includes(fullText)).id);
}

function verifyTrace(paper, backfillState) {
  const { steps } = paper.messages.at(-1).trace;
  assert.equal(steps.find(step => step.label.includes('正在写作') && step.label.endsWith('方法')).state,'skipped');
  const download = steps.find(step => step.label.includes('下载并阅读'));
  assert.equal(download.state,'completed');
  assert.match(download.detail,/已读取 1 篇开放全文/);
  assert.equal(steps.find(step => step.label.includes('自动补写') && step.label.endsWith('方法')).state,backfillState);
  assert.ok(steps.every(step => step.endedAt));
}

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  await page.evaluate(async base => {
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'section-recovery', name:'章节恢复验收模型', model:'section-recovery', baseUrl:base + '/__section_recovery/v1' },'fixture-key');
  }, origin);
  const adaptive = await generate(await seedAndOpen('length-budget'));
  assert.equal(adaptive.stage,'generated');
  assert.deepEqual(calls.map(call => call.id),['intro','intro','methods','discussion']);
  const [first,retry,...later] = calls;
  assert.equal(first.budget,undefined);
  assert.ok(Number.isSafeInteger(retry.budget) && retry.budget > 0);
  assert.ok(later.every(call => call.budget >= retry.budget));
  assert.ok(calls.every(call => call.thinking === undefined && call.effort === undefined));
  assert.deepEqual(adaptive.drafted,sectionIds);
  assert.deepEqual(adaptive.doc.content.map(node => node.type),sectionIds.flatMap(() => ['heading','paragraph']));
  for (const id of sectionIds) assert.equal(body(adaptive,id).content[0].text,budgetParagraphs[id]);
  console.log('PASS 首次长度截断后后续章节复用有效预算，完整正文保留一次且未写入截断片段');

  const recovered = await generate(await seedAndOpen('recover'));
  verifyRecoveryCalls();
  verifyComplete(recovered);
  verifyTrace(recovered,'completed');
  console.log('PASS 补检后模型连续输出错误，自动完成后续章节并用已读取全文补回缺章');

  const id = await seedAndOpen('persistent');
  const partial = await generate(id);
  verifyRecoveryCalls();
  verifyTrace(partial,'failed');
  assert.equal(partial.stage,'drafting');
  assert.deepEqual(partial.drafted,['intro','discussion']);
  assert.match(partial.messages.at(-1).text,/方法/);
  assert.match(partial.messages.at(-1).text,/摘要/);
  assert.equal(calls.some(call => call.id === 'abstract'),false);
  assert.equal(partial.doc.content.filter(node => node.type === 'paragraph').length,2);
  await page.reload({ waitUntil:'domcontentloaded' });
  const beforeResume = calls.length;
  allowResume = true;
  const resumed = await generate(id,1);
  assert.deepEqual(calls.slice(beforeResume).map(call => call.id),['methods','abstract']);
  assert.deepEqual([searches,downloads],[1,1]);
  verifyComplete(resumed);
  for (const id of ['intro','discussion']) assert.deepEqual(body(resumed,id),body(partial,id));
  console.log('PASS 补写失败后刷新仅续写缺失的正文，完成后生成摘要，保留已写正文及文献');

  const blocked = await generate(await seedAndOpen('unauthorized'));
  assert.deepEqual(calls.map(call => call.id),['intro','methods']);
  assert.equal(blocked.stage,'drafting');
  assert.deepEqual(blocked.drafted,['intro']);
  assert.match(blocked.messages.at(-1).text,/401/);
  console.log('PASS 模型服务拒绝身份验证后停止并保留已写章节');

  const cancelId = await seedAndOpen('cancel');
  let methodRequests = 0;
  const writingMethods = page.waitForRequest(request => request.url().includes('/__section_recovery/') &&
    JSON.parse(request.postDataJSON().messages[1].content).section.id === 'methods' && ++methodRequests === 2);
  await page.locator('[data-thesis-action="generate"]').click();
  await writingMethods;
  assert.match(await page.locator('[data-thesis-activity-slot]').innerText(), /正在自动重试/);
  await page.getByRole('button',{ name:'停止生成', exact:true }).click();
  const cancelled = await savedAfterReply(cancelId);
  await pendingRoute.abort();
  assert.equal(cancelled.messages.at(-1).trace.state,'stopped');
  assert.deepEqual(cancelled.drafted,['intro']);
  assert.equal(cancelled.doc.content.filter(node => node.type === 'paragraph').length,1);
  assert.deepEqual(calls.map(call => call.id),['intro','methods','methods']);
  const stoppedHistory = page.locator('.thesis-message .thesis-activity').last();
  await stoppedHistory.locator('summary').click();
  assert.match(await stoppedHistory.innerText(), /在自动重试期间停止了生成/);
  assert.doesNotMatch(await stoppedHistory.innerText(), /正在自动重试|自动重试成功/);
  console.log('PASS 手动停止正在重试的章节，已写正文和实际停止原因得以保留');

  await page.evaluate(async () => {
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'official-section', name:'推理预算验收', model:'deepseek-flash',
      baseUrl:'https://api.deepseek.com/v1', reasoningEffort:'max' },'fixture-key');
  });
  const official = await generate(await seedAndOpen('official-budget'));
  assert.equal(official.stage,'generated');
  assert.deepEqual(calls.map(call => call.id),sectionIds);
  assert.ok(calls.every(call => call.budget === 393216 && call.thinking === 'enabled' && call.effort === 'max'));
  assert.deepEqual(pageErrors,[]);
  console.log('PASS 已识别的 DeepSeek 正文首轮为推理留出预算，并保留用户选择的推理强度');
} catch (error) {
  console.error(page.url(), pageErrors, (await page.locator('body').innerText()).slice(-1800));
  throw error;
} finally {
  await browser.close();
}
