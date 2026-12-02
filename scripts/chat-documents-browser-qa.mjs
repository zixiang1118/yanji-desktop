import assert from 'node:assert/strict';
import {readFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {zipSync, unzipSync, strToU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';
import {docxFixture, pdfFixture} from '../tests/fixtures/document-files.mjs';

const origin = new URL(process.argv[2] || 'http://127.0.0.1:8794').origin;
const output = process.env.CHAT_DOCUMENT_QA_OUTPUT;
const browser = await chromium.launch({channel:'msedge',headless:true});
const marker = 'WORD-END-47Q';
const paragraphs = Array.from({length:10500}, (_,i) => '<w:p><w:r><w:t>Experiment '+i+' control group and procedure.</w:t></w:r></w:p>');
const archive = unzipSync(docxFixture());
archive['word/document.xml'] = strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+
  paragraphs.join('')+'<w:p><w:r><w:t>'+marker+'</w:t></w:r></w:p></w:body></w:document>');
const pdf = pdfFixture({pages:134});
const docx = Buffer.from(zipSync(archive,{level:0}));
const files = [{name:'实验附录.pdf',mimeType:'application/pdf',buffer:pdf},
  {name:'实验记录.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:docx},
  ...Array.from({length:4}, (_,i)=>({name:'说明'+(i+1)+'.txt',mimeType:'text/plain',buffer:Buffer.from('Sample notes for record '+i)}))];
const requests = [], errors = [];
async function isolatedPage() {
  const context = await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://api.deepseek.com') {
      const body = route.request().postDataJSON();
      requests.push(body.messages);
      return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'测试答复已完成。'}}]}});
    }
    // Exercise sending while the saved credential is still being restored.
    if (url.origin === origin && url.pathname === '/api/account/session') {
      await new Promise(resolve=>setTimeout(resolve,2000));
      return route.continue();
    }
    if (url.origin === origin || !['http:','https:'].includes(url.protocol)) return route.continue();
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem('yanji-knowledge-scope','off');

  });
  const page = await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(45000);
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#question').waitFor();
  await page.evaluate(async()=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'qa',name:'DeepSeek',model:'deepseek-flash',baseUrl:'https://api.deepseek.com'},'synthetic-qa-key');
  });
  return page;
}
async function ask(page, question) {
  const count = requests.length;
  await page.locator('#question').fill(question);
  const response=page.waitForResponse(response=>response.url().startsWith('https://api.deepseek.com/'),{timeout:45000});
  await page.locator('#send').click();
  await response;
  await page.waitForFunction(() => !!document.querySelector('#send') && !document.querySelector('[data-action="stop-generation"]'));
  const turns = requests.slice(count);
  assert.ok(turns.length,'a model request should complete');
  return JSON.stringify(turns.at(-1));
}
async function inspect(page) {
  return page.evaluate(async () => {
    const raw = localStorage.getItem('yanji-workspace-v1');
    const list = JSON.parse(raw).chats.flatMap(c=>c.messages.flatMap(m=>m.attachments||[]));
    const {readChatAttachment}=await import('/chat-attachments.js');
    const values=[];
    for(const ref of list) {
      const item=await readChatAttachment(ref);
      values.push({name:ref.name, length:item.text.length, tail:item.text.slice(-80),pages:ref.pages,size:item.file?.size});
    }
    return {values,rawLength:raw.length,inline:list.some(a=>typeof a.text==='string')};
  });
}
try {
  const page = await isolatedPage();
  await page.locator('#composer-tools').click();
  const picker = page.waitForEvent('filechooser');
  await page.locator('[data-picker-value="choose-attachments"]').click();
  await (await picker).setFiles(files);
  await page.waitForFunction(()=>document.querySelectorAll('#attachment-tray .attachment-open').length===6 && !document.querySelector('#send')?.disabled,null,{timeout:90000});
  const desktop = await page.locator('#question-form').boundingBox();
  assert.ok(desktop.height<280,'compact composer with six files');
  if(output){await mkdir(output,{recursive:true});await page.locator('#question-form').screenshot({path:path.join(output,'composer-desktop.png')});}
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no mobile overflow');
  if(output)await page.locator('#question-form').screenshot({path:path.join(output,'composer-mobile.png')});
  await page.setViewportSize({width:1440,height:900});
  await page.locator('#attachment-tray .attachment-open').filter({hasText:'实验记录.docx'}).click();
  const originalEvent=page.waitForEvent('download');
  await page.locator('[data-download-attachment]').click();
  assert.deepEqual(await readFile(await (await originalEvent).path()),docx);
  await page.keyboard.press('Escape');
  const answer=await ask(page,'请阅读实验记录.docx，文件最后一段的校验码是什么？');
  assert.ok(answer.includes(marker),'last paragraph reaches the model');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#question').waitFor();
  const state=await inspect(page);
  assert.equal(state.values.length,6);assert.equal(state.inline,false);
  assert.ok(state.rawLength<70000,'localStorage contains metadata only');
  const word=state.values.find(v=>v.name.endsWith('.docx'));
  assert.ok(word.length>320000 && word.tail.includes(marker));assert.equal(word.size,docx.length);
  assert.equal(state.values.find(v=>v.name.endsWith('.pdf')).pages,134);
  const followup=await ask(page,'实验附录.pdf 第 131 页的英文原文是什么？');
  assert.ok(followup.includes('Cross browser PDF text - page 131'),'page beyond the old limit reaches the model after reload');
  await page.locator('[data-action="settings"]:visible').first().click();
  const event=page.waitForEvent('download');
  await page.locator('[data-action="export-data"]').click();
  const download=await event;
  const backup=await readFile(await download.path());
  assert.equal(JSON.parse(backup).chatAttachmentFiles.length,6);
  assert.equal(backup.includes('synthetic-qa-key'),false);
  const restored=await isolatedPage();
  await restored.locator('[data-action="settings"]:visible').first().click();
  await restored.locator('#backup-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:backup});
  await restored.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}').chats?.some(c=>c.messages.some(m=>m.attachments?.length===6)));
  assert.deepEqual((await inspect(restored)).values,state.values);
  assert.deepEqual(errors,[]);
  console.log('PASS compact composer, 6 attachments, 134-page PDF, complete long Word, persisted originals, tail/page follow-up and backup restore (synthetic model).');
} finally { await browser.close(); }
