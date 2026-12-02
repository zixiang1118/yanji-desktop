import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { PDFDocument } from '../public/vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const title = 'Synthetic Retrieval Benchmark';
const fullText = 'The synthetic benchmark contains exactly 37 independent trials.';
const author = 'Example Researcher';
const arxiv = '2411.13579v1';
const searchedAt = '2026-11-28T02:00:00.000Z';
const published = '2024-11-20T09:00:00Z';
const file = await PDFDocument.create();
file.addPage([595,842]).drawText(fullText,{x:30,y:740,size:12});
const bytes = Buffer.from(await file.save());
const browser = await chromium.launch({channel:'msedge',headless:true});
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(16000);
const completions = value => ({json:{choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}});
let searches = 0, downloads = 0, edits = 0;
let sourceId, requestedQuery, downloadedDocument;
const errors = [];
page.on('pageerror',error => errors.push(error.message));
page.on('dialog',dialog => { errors.push('Unexpected approval dialog: ' + dialog.type()); void dialog.dismiss(); });
try {
  await installThesisTestAccount(context);
  await context.route('**/api/literature/search', async route => {
    searches++;
    requestedQuery = route.request().postDataJSON();
    await route.fulfill({json:{status:'success',provider:'arXiv',searchedAt,query:requestedQuery.query,
      records:[{id:arxiv,provider:'arXiv',title,authors:[author],published,abstract:'A synthetic retrieval benchmark.'}],
      sources:[{provider:'arXiv',status:'success',count:1,searchedAt}]}});
  });
  await context.route('**/api/literature/fulltext?**', async route => {
    downloads++;
    downloadedDocument = Object.fromEntries(new URL(route.request().url()).searchParams);
    await route.fulfill({contentType:'application/pdf',body:bytes});
  });
  await context.route('**/__research_qa/v1/chat/completions', async route => {
    const {messages} = route.request().postDataJSON();
    const prompt = messages[0].content, input = JSON.parse(messages[1].content);
    if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
      await route.fulfill(completions({action:'citations',destination:'manuscript',targets:['intro'],blockIds:['target'],
        search:{purpose:'evidence',reason:'核对试验次数',academic:'synthetic retrieval benchmark',providers:['arxiv']}}));
    } else if (prompt.includes('[YANJI_THESIS_EDIT]')) {
      const source = input.materials.find(material => material.name === title && material.excerpt?.includes(fullText));
      if (!source) errors.push('The writer did not receive the downloaded PDF text.');
      sourceId = source?.id;
      edits++;
      await route.fulfill(completions({reply:'已写入引言。',edits:[{op:'replace',target:'target',
        blocks:[{type:'paragraph',text:`该研究包含 37 次独立试验[[cite:${sourceId}]]。`}]}]}));
    } else {
      errors.push('Unexpected model step: ' + prompt.slice(0,60));
      await route.fulfill(completions({edits:[]}));
    }
  });
  await page.goto(origin + '/#writing/thesis', {waitUntil:'domcontentloaded'});
  const id = await page.evaluate(async base => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({id:'research-qa',name:'检索验收',model:'research-qa',baseUrl:base + '/__research_qa/v1'},'fixture-key');
    const paper = createThesis({title:'检索与下载验收'});
    paper.stage = 'generated';
    paper.outline = [{id:'intro',title:'引言',role:'introduction',level:1,numbered:true}];
    paper.drafted = ['intro'];
    paper.doc = {type:'doc',content:[thesisHeading(paper.outline[0]),thesisParagraph('需要核对评测规模。','target')]};
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0);
    return paper.id;
  },origin);
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.getByRole('textbox',{name:'论文协作消息'}).fill('把引言中的基准评测规模写准确，给这句话加上依据。');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  const answer = page.locator('.thesis-message:not(.is-user) .thesis-message-text').last();
  await answer.waitFor({timeout:36000});
  assert.deepEqual(errors,[]);
  assert.equal(edits,1, await answer.innerText());
  assert.deepEqual([searches,downloads],[1,1]);
  assert.deepEqual(requestedQuery.providers,['arxiv']);
  assert.deepEqual(downloadedDocument,{provider:'arxiv',id:arxiv});
  await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  await page.reload({waitUntil:'domcontentloaded'});
  const reference = page.locator('.thesis-reference-list button');
  await reference.waitFor();
  assert.match(await reference.innerText(),new RegExp(title));
  assert.match(await reference.innerText(),new RegExp(author));
  await reference.click();
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.locator('[name="title"]').inputValue(),title);
  assert.equal(await dialog.locator('[name="authors"]').inputValue(),author);
  assert.equal(await dialog.getByRole('link',{name:'查看来源网页'}).getAttribute('href'),'https://arxiv.org/abs/' + arxiv);
  assert.ok((await dialog.innerText()).includes('发布日期 ' + published.slice(0,10)));
  assert.ok((await dialog.innerText()).includes('检索日期 ' + searchedAt.slice(0,10)));
  const saved = await page.evaluate(async ({id,sourceId}) => {
    const { initTeam } = await import('/team-client.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const store = await openThesisStore((await initTeam()).user.id);
    const {paper} = (await store.list()).find(record => record.paper.id === id);
    const record = paper.materials.find(item => item.id === sourceId);
    const file = await store.file(sourceId);
    return {evidence:record.evidence,text:record.text,ids:paper.research.latest.ids,
      fileType:file?.type,bytes:[...new Uint8Array(await file.arrayBuffer())]};
  },{id,sourceId});
  assert.equal(saved.evidence,'开放全文正文');
  assert.ok(saved.text.includes(fullText));
  assert.deepEqual(saved.ids,[sourceId]);
  assert.equal(saved.fileType,'application/pdf');
  assert.ok(Buffer.from(saved.bytes).equals(bytes));
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({waitUntil:'domcontentloaded'});
  const previousReplies = page.locator('.thesis-message:not(.is-user) .thesis-message-text');
  await previousReplies.first().waitFor();
  const previousCount = await previousReplies.count();
  await page.getByRole('textbox',{name:'论文协作消息'}).fill('用同一份实验依据再核对一次这个数字。');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await previousReplies.nth(previousCount).waitFor({timeout:36000});
  assert.deepEqual([searches,downloads,edits],[1,1,2]);
  assert.deepEqual(errors,[]);
  console.log('PASS 改写时模型按证据需要检索、取回 PDF 全文、据实写入引用，刷新后保留来源与原始 PDF，再次核对复用缓存');
} finally { await browser.close(); }
