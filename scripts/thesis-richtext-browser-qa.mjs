import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';
import { strFromU8, unzipSync } from '../public/vendor/fflate-0.8.2/esm/browser.js';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(9000);
const completion = value => ({ json:{ choices:[{ finish_reason:'stop', message:{ content:JSON.stringify(value) } }] } });
let writes = 0;
let localImagePath;
const wordTitle = 'Word 文稿编辑验收';
const formatCases = [
  { before:'保留前文，', selected:'这是第一处格式', after:'，原有后文保留。', font:'黑体', size:16, align:'center', spacing:1.5 },
  { before:'这段开头不变，', selected:'这是另一处格式', after:'，仍然保留句尾。', font:'楷体', size:20, align:'right', spacing:2 }
];
const imageAnchor = '图片插入在该段之后。';
const imageTail = '保留图片之后的正文。';
const saveMarker = '快捷键保存这一新增段落。';

async function dragText(paragraph, text) {
  await paragraph.scrollIntoViewIfNeeded();
  const [start, end] = await paragraph.evaluate((node, phrase) => {
    const textNode = node.firstChild;
    const start = textNode.textContent.indexOf(phrase);
    const range = document.createRange();
    return [start, start + phrase.length].map(offset => {
      range.setStart(textNode, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      return { x:rect.x, y:rect.top + rect.height / 2 };
    });
  }, text);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button:'left' });
  await page.mouse.move(end.x, end.y, { steps:9 });
  await page.mouse.up({ button:'left' });
  assert.equal(await page.evaluate(() => getSelection().toString()), text);
}

async function assertEditorFormatting(editor) {
  for (const item of formatCases) {
    const paragraph = editor.locator('p').filter({ hasText:item.selected });
    await paragraph.waitFor();
    const actual = await paragraph.evaluate(node => ({
      text:node.textContent, align:node.style.textAlign, spacing:Number(node.style.lineHeight),
      marks:[...node.querySelectorAll('span')].filter(mark => mark.style.fontFamily || mark.style.fontSize).map(mark => ({
        text:mark.textContent,
        font:mark.style.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, ''),
        size:Math.round(parseFloat(getComputedStyle(mark).fontSize) * 0.75 * 10) / 10
      }))
    }));
    assert.deepEqual(actual, { text:item.before + item.selected + item.after, align:item.align, spacing:item.spacing,
      marks:[{ text:item.selected, font:item.font, size:item.size }] });
  }
}

function assertWordFormatting(documentXml) {
  const paragraphs = documentXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g);
  for (const item of formatCases) {
    const paragraph = paragraphs.find(xml => xml.includes(item.selected));
    assert.ok(paragraph, item.selected);
    assert.ok(paragraph.includes(`<w:jc w:val="${item.align}"/>`), paragraph);
    assert.ok(paragraph.includes(`w:line="${item.spacing * 240}"`) && paragraph.includes('w:lineRule="auto"'), paragraph);
    const runs = paragraph.match(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g);
    const selected = runs.find(xml => xml.includes(`>${item.selected}</w:t>`));
    assert.ok(selected?.includes(`w:eastAsia="${item.font}"`) && selected.includes(`<w:sz w:val="${2 * item.size}"/>`), selected);
    for (const unchanged of [item.before,item.after]) {
      const run = runs.find(xml => xml.includes(`>${unchanged}</w:t>`));
      assert.ok(run, unchanged);
      assert.ok(!run.includes(`w:eastAsia="${item.font}"`) && !run.includes(`<w:sz w:val="${2 * item.size}"/>`), run);
    }
  }
}

async function assertWordImage(files, documentXml) {
  const relationship = documentXml.match(/\br:embed="([^"]+)"/)?.[1];
  assert.ok(relationship, 'Word XML should reference the inserted picture');
  const relations = strFromU8(files['word/_rels/document.xml.rels']).match(/<Relationship\b[^>]*>/g);
  const target = relations.find(xml => xml.includes(`Id="${relationship}"`))?.match(/Target="([^"]+)"/)?.[1];
  assert.match(target, /^media\/.+\.png$/);
  const png = files[`word/${target}`];
  assert.ok(png, target);
  assert.deepEqual([...png.subarray(0, 8)], [137,80,78,71,13,10,26,10]);
  const decoded = await page.evaluate(async raw => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(raw)], { type:'image/png' }));
    const canvas = Object.assign(document.createElement('canvas'), { width:image.width, height:image.height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const sample = fraction => [...ctx.getImageData(Math.floor(canvas.width * fraction), Math.floor(canvas.height / 2), 1, 1).data];
    image.close();
    return { ratio:canvas.width / canvas.height, left:sample(0.25), right:sample(0.75) };
  }, [...png]);
  assert.deepEqual(decoded, { ratio:2, left:[23,111,175,255], right:[252,194,76,255] });
}
await installThesisTestAccount(context);
await context.route('**/__richtext_test/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  if (messages[0].content.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    return route.fulfill(completion({ action:'revise', destination:'manuscript', targets:['methods'], blockIds:['original'] }));
  }
  assert.match(messages[0].content, /\[YANJI_THESIS_EDIT\]/);
  writes++;
  return route.fulfill(completion({ reply:'已改写并补充清单与引用段落。', edits:[
    { op:'insertAfter', target:'original', blocks:[
      { id:'outline', type:'markdown', text:'3. 训练集折外预测\n4. 隔离测试集\n   - 核查样本划分\n\n> 评估须保留原始记录[[cite:evidence]]。' },
      { id:'checks', type:'bulletList', content:[{ type:'listItem', content:[{ type:'paragraph', content:[{ type:'text', text:'记录评估条件' }] }] }] }
    ] },
    { op:'replace', target:'original', blocks:[{ id:'revised', type:'paragraph', text:'用折外预测构造元特征。' }] }
  ] }));
});

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async base => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'richtext-test', name:'排版验收模型', model:'richtext-test', baseUrl:base + '/__richtext_test/v1' }, 'fixture-key');
    const paper = createThesis({ title:'评估方法写作验收', student:'测试学生', researchScope:'off' }, [
      { id:'evidence', name:'评估研究', kind:'reference', bibliography:{title:'评估研究', authors:['示例作者'], year:2025} }
    ]);
    const section = { id:'methods', title:'评估方法', role:'methods', level:1, numbered:true };
    paper.stage = 'generated';
    paper.outline = [section];
    paper.drafted = [section.id];
    paper.doc = { type:'doc', content:[thesisHeading(section), thesisParagraph('旧的评估表述。','original'), thesisParagraph('保留后面的原文。','next')] };
    await (await openThesisStore((await initTeam()).user.id)).save(paper, 0);
    return paper.id;
  }, origin);
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('textbox', { name:'论文协作消息' }).fill('改写评估的首段，随后加上从第三项开始的编号清单和引用说明。');
  await page.getByRole('button', { name:'发送', exact:true }).click();
  const answer = page.locator('.thesis-message:not(.is-user) .thesis-message-text').last();
  await answer.waitFor();
  assert.match(await answer.innerText(), /已改写并补充/);
  assert.equal(writes, 1);
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  const editor = page.locator('.thesis-prose');
  await editor.locator('ol[start="3"] li ul li').filter({hasText:'核查样本划分'}).waitFor();
  await editor.locator('blockquote').filter({hasText:'评估须保留原始记录'}).waitFor();
  assert.match(await editor.innerText(), /用折外预测构造元特征/);
  assert.match(await editor.innerText(), /保留后面的原文/);
  console.log('PASS 同一段同时改写和追加，网页保留多级列表和引文');

  await page.locator('[data-thesis-start-request]').click();
  await dragText(editor.getByText('用折外预测构造元特征。', { exact:true }), '折外预测');
  await page.locator('[data-thesis-selection-request]').click();
  await page.getByRole('textbox', { name:'论文协作消息' }).fill('帮我把字体样式改成黑体');
  await page.getByRole('button', { name:'发送', exact:true }).click();
  const selectionFont = editor.locator('[data-thesis-anchor="original"] span').filter({ hasText:'折外预测' });
  await selectionFont.waitFor();
  await page.reload({ waitUntil:'domcontentloaded' });
  assert.equal(await selectionFont.textContent(), '折外预测');
  assert.equal(await selectionFont.evaluate(span => span.style.fontFamily.replace(/["']/g,'')), '黑体');
  const sourceParagraph = editor.locator('[data-thesis-anchor="original"]');
  assert.deepEqual(await sourceParagraph.evaluate(node => [...node.childNodes].map(child => [child.nodeName,child.textContent])), [
    ['#text','用'], ['SPAN','折外预测'], ['#text','构造元特征。']
  ]);
  console.log('PASS 合作对话收到改黑体指令后只修改真实选区，重新打开文稿后保留字体');

  const output = await page.evaluate(async paperId => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { thesisExportBlocks } = await import('/thesis-export.js');
    const { thesisFormat } = await import('/thesis-format.js');
    const { buildReviewDocx } = await import('/review-docx.js');
    const { buildReplyPdf } = await import('/reply-pdf.js');
    const { unzipSync, strFromU8 } = await import('/vendor/fflate-0.8.2/esm/browser.js');
    const pdfjs = await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs', location.origin).href;
    const store = await openThesisStore((await initTeam()).user.id);
    const { paper } = (await store.list()).find(record => record.paper.id === paperId);
    const format = thesisFormat(paper), options = { title:paper.info.title, documentStyle:'thesis', templateStyle:format.style };
    const word = buildReviewDocx({ ...options, structuredBlocks:await thesisExportBlocks(paper,'docx',() => null,format) });
    const bytes = await buildReplyPdf({ ...options, structuredBlocks:await thesisExportBlocks(paper,'pdf',() => null,format) });
    const pdfTask = pdfjs.getDocument({ data:bytes, isEvalSupported:false });
    const pdf = await pdfTask.promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) pages.push((await (await pdf.getPage(i)).getTextContent()).items.map(item => item.str).join(''));
    await pdfTask.destroy();
    return { ids:paper.doc.content.map(node => node.attrs.thesisId), word:strFromU8(unzipSync(word)['word/document.xml']), pdf:pages.join('').replace(/\s+/g,'') };
  }, id);
  assert.deepEqual(output.ids.slice(0, 3), ['methods','original','outline']);
  assert.equal(output.ids.at(-1), 'next');
  for (const text of [output.word, output.pdf]) {
    for (const value of ['训练集折外预测','隔离测试集','核查样本划分','评估须保留原始记录','记录评估条件','保留后面的原文','[1]']) assert.ok(text.includes(value), value);
  }
  assert.match(output.pdf, /3\.训练集折外预测/);
  console.log('PASS Word 和 PDF 保留改写、列表序号、引文和尾随原文');

  await page.getByRole('button', { name:'返回毕设首页', exact:true }).click();
  await page.getByRole('button', { name:'从已有稿开始', exact:true }).click();
  const importForm = page.locator('.thesis-import-form');
  await importForm.getByText('粘贴正文', { exact:true }).click();
  await importForm.locator('[name="title"]').fill(wordTitle);
  await importForm.locator('[name="manuscript"]').fill(['# 研究方法',
    ...formatCases.map(item => item.before + item.selected + item.after), imageAnchor, imageTail].join('\n\n'));
  await importForm.getByRole('button', { name:'预览章节' }).click();
  await importForm.getByRole('button', { name:'导入并打开' }).click();
  await editor.getByText(imageTail, { exact:true }).waitFor();
  const wordPaperId = new URL(page.url()).hash.split('/').at(-2);
  const defaults = await editor.getByText(imageAnchor, { exact:true }).evaluate(paragraph => {
    const text = getComputedStyle(paragraph), paper = paragraph.closest('.thesis-paper');
    return { paper:getComputedStyle(paper).backgroundColor, ink:text.color, font:text.fontFamily,
      size:text.fontSize, line:parseFloat(text.lineHeight), indent:text.textIndent, align:text.textAlign };
  });
  assert.equal(defaults.paper,'rgb(255, 255, 255)');
  assert.equal(defaults.ink,'rgb(24, 24, 24)');
  assert.match(defaults.font,/Times New Roman.*宋体/);
  assert.equal(defaults.size,'16px');
  assert.ok(Math.abs(defaults.line - 23 * 96 / 72) < .02);
  assert.equal(defaults.indent,'32px');
  assert.equal(defaults.align,'justify');
  console.log('PASS 默认稿纸为白色，正文按宋体小四、23 磅行距、两端对齐和两字缩进显示');

  const toolbar = page.locator('.thesis-editor-toolbar');
  const homeRibbon = toolbar.locator('[data-thesis-ribbon-panel="home"]');
  await homeRibbon.waitFor();
  for (const item of formatCases) {
    const paragraph = editor.getByText(item.before + item.selected + item.after, { exact:true });
    await dragText(paragraph, item.selected);
    await homeRibbon.locator('[data-thesis-font-family]').selectOption(item.font);
    await homeRibbon.locator('[data-thesis-font-size]').selectOption(String(item.size));
    await homeRibbon.locator(`[data-thesis-action="align-${item.align}"]`).click();
    await homeRibbon.locator('[data-thesis-line-height]').selectOption(String(item.spacing));
  }
  await assertEditorFormatting(editor);
  const imageData = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width:64, height:32 });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#176faf';
    ctx.fillRect(0, 0, 32, 32);
    ctx.fillStyle = '#fcc24c';
    ctx.fillRect(32, 0, 32, 32);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  localImagePath = path.join(os.tmpdir(), `yanji-thesis-figure-${randomUUID()}.png`);
  await writeFile(localImagePath, Buffer.from(imageData, 'base64'), { flag:'wx' });
  await editor.getByText(imageAnchor, { exact:true }).click();
  await page.keyboard.press('End');
  await toolbar.locator('[data-thesis-ribbon-tab][data-id="insert"]').click();
  const insertRibbon = toolbar.locator('[data-thesis-ribbon-panel="insert"]');
  await insertRibbon.waitFor();
  assert.equal(await homeRibbon.isVisible(), false);
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'), insertRibbon.locator('[data-thesis-action="insert-local-image"]').click()
  ]);
  assert.notEqual(await fileChooser.element().getAttribute('data-thesis-local-image'), null);
  await fileChooser.setFiles(localImagePath);
  const assertImagePlacement = async () => {
    const image = editor.locator('img');
    await image.waitFor();
    await page.waitForFunction(() => document.querySelector('.thesis-prose img')?.naturalWidth > 0);
    assert.deepEqual(await image.evaluate(node => [node.naturalWidth,node.naturalHeight]), [64,32]);
    const order = await editor.evaluate((node, [anchor, tail]) => [...node.children]
      .filter(block => block.textContent === anchor || block.textContent === tail || block.querySelector('img'))
      .map(block => block.querySelector('img') ? 'image' : block.textContent), [imageAnchor,imageTail]);
    assert.deepEqual(order, [imageAnchor,'image',imageTail]);
  };
  await assertImagePlacement();
  await editor.getByText(imageTail, { exact:true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText(saveMarker);
  await page.keyboard.press('Control+s');
  await page.getByText('文稿已保存。', { exact:true }).waitFor();
  await page.waitForFunction(async ({ paperId, text }) => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { thesisNodeText } = await import('/thesis-document.js');
    const store = await openThesisStore((await initTeam()).user.id);
    const record = (await store.list()).find(item => item.paper.id === paperId);
    const blocks = record?.paper.doc.content || [];
    const assetId = blocks.find(node => node.type === 'thesisFigure')?.attrs.assetId;
    return Boolean(blocks.some(node => thesisNodeText(node) === text) && assetId && await store.file(assetId));
  }, { paperId:wordPaperId, text:saveMarker });
  await page.reload({ waitUntil:'domcontentloaded' });
  await assertEditorFormatting(editor);
  await assertImagePlacement();
  await editor.getByText(saveMarker, { exact:true }).waitFor();
  assert.equal(writes, 1, 'manual formatting and insertion should not call the writing model');
  console.log('PASS 中文选区与段落独立排版，本地图片插入，Ctrl+S 保存后刷新恢复');

  await page.getByRole('button', { name:'预览与导出', exact:true }).click();
  const exportDialog = page.locator('dialog[open]');
  await exportDialog.getByRole('radio', { name:/Word 文档/ }).check();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout:30000 }), exportDialog.getByRole('button', { name:'导出文件', exact:true }).click()
  ]);
  assert.equal(download.suggestedFilename(), `${wordTitle}.docx`);
  const files = unzipSync(await readFile(await download.path()));
  const documentXml = strFromU8(files['word/document.xml']);
  const background = documentXml.match(/<w:background\b[^>]*\bw:color="([^"]+)"/)?.[1];
  assert.ok(!background || /^(?:FFFFFF|auto)$/i.test(background), background);
  const exportedColors = [...(documentXml + strFromU8(files['word/styles.xml'])).matchAll(/<w:color\b[^>]*\bw:val="([^"]+)"/g)];
  assert.ok(exportedColors.every(([,color]) => /^(?:000000|auto)$/i.test(color)));
  assertWordFormatting(documentXml);
  await assertWordImage(files, documentXml);
  assert.ok(documentXml.indexOf(imageAnchor) < documentXml.indexOf('r:embed=') &&
    documentXml.indexOf('r:embed=') < documentXml.indexOf(imageTail));
  assert.ok(documentXml.includes(saveMarker));
  console.log('PASS 实际下载的 Word 文件包含各选区格式、段落行距和对齐、图片关系及原图像素');
} finally {
  try { await browser.close(); }
  finally { if (localImagePath) await rm(localImagePath, { force:true }); }
}
