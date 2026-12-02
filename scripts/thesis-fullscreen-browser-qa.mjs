import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { assertManuscriptDrawers, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const output = process.env.YANJI_QA_SCREENSHOTS;
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext({ viewport:{ width:1320, height:920 } });
const page = await context.newPage();
page.setDefaultTimeout(9000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));

const before = '这段前文保留，';
const selected = '这几个字加粗';
const after = '，其后的文字也保留。';
const firstText = before + selected + after;
const paragraphCount = 28;
const referenceCount = 36;
const laterId = 'pagination-26';
const edited = '在后面的页面直接输入。';
const editor = page.locator('.thesis-prose[contenteditable="true"]');
const sheets = page.locator('.thesis-paper[data-thesis-paginated] .thesis-page-sheet');
const menu = page.getByRole('dialog', { name:'文字编辑菜单' });
const longParagraph = editor.locator('[data-thesis-anchor="pagination-long"]');

async function screenshot(name) {
  if (!output) return;
  await mkdir(output, { recursive:true });
  await page.screenshot({ path:path.join(output, `${name}.png`), animations:'disabled' });
}

async function drag(start, end) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps:10 });
  await page.mouse.up();
}

async function selectText(paragraph, text) {
  await paragraph.scrollIntoViewIfNeeded();
  const [start, end] = await paragraph.evaluate((node, phrase) => {
    const range = document.createRange();
    const textNode = node.firstChild;
    const index = textNode.textContent.indexOf(phrase);
    return [index, index + phrase.length].map(offset => {
      range.setStart(textNode, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      return { x:rect.x, y:(rect.top + rect.bottom) / 2 };
    });
  }, text);
  await drag(start, end);
  assert.equal(await page.evaluate(() => getSelection().toString()), text);
  return { x:(start.x + end.x) / 2, y:start.y };
}

async function waitForPages() {
  await page.waitForFunction(() => document.querySelectorAll('.thesis-paper[data-thesis-paginated] .thesis-page-sheet').length >= 3);
}

async function assertPaperFits() {
  const geometry = await sheets.first().evaluate(sheet => {
    const area = sheet.closest('.thesis-paper-scroll');
    const bounds = area.getBoundingClientRect();
    const paper = sheet.getBoundingClientRect();
    return { left:paper.left, right:paper.right, width:paper.width, visibleLeft:bounds.left,
      visibleRight:Math.min(bounds.left + area.clientWidth, innerWidth) };
  });
  assert.ok(geometry.left >= geometry.visibleLeft - 1 && geometry.right <= geometry.visibleRight + 1, JSON.stringify(geometry));
  return geometry.width;
}

async function selectAcrossPageBreak() {
  const boundary = longParagraph.locator('.thesis-page-break').first();
  await boundary.evaluate(node => {
    const area = node.closest('.thesis-paper-scroll');
    const areaBounds = area.getBoundingClientRect();
    const gap = node.getBoundingClientRect();
    area.scrollTop += (gap.top + gap.bottom - areaBounds.top - areaBounds.bottom) / 2;
  });
  const { start, end, inside, phrase } = await boundary.evaluate(node => {
    const previous = node.previousSibling;
    const following = node.nextSibling;
    const range = document.createRange();
    const point = (text, offset) => {
      range.setStart(text, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      return { x:rect.x, y:rect.top + rect.height / 2 };
    };
    return { start:point(previous, previous.length - 4), end:point(following, 4), inside:point(following, 2),
      phrase:previous.textContent.slice(-4) + following.textContent.slice(0, 4) };
  });
  await screenshot('thesis-fullscreen-page-gap');
  await drag(start, end);
  assert.equal(await page.evaluate(() => getSelection().toString().replace(/\s/g, '')), phrase);
  await page.mouse.click(inside.x, inside.y, { button:'right' });
  await menu.getByRole('button', { name:'斜体', exact:true }).click();
  assert.equal((await longParagraph.locator('em').allTextContents()).join(''), phrase);
  await page.keyboard.press('Control+z');
  await longParagraph.locator('em').first().waitFor({ state:'detached' });
}

async function assertFormatted() {
  const paragraph = editor.locator('[data-thesis-anchor="pagination-first"]');
  await paragraph.locator('strong').waitFor();
  const actual = await paragraph.evaluate(node => Array.from(node.childNodes, child => [child.nodeName, child.textContent]));
  assert.deepEqual(actual, [['#text',before], ['STRONG',selected], ['#text',after]]);
}

async function assertReferencePages() {
  const layout = await page.locator('.thesis-paper[data-thesis-paginated]').evaluate(async paper => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const style = getComputedStyle(paper);
    const scale = paper.currentCSSZoom || paper.getBoundingClientRect().width / paper.offsetWidth;
    const pages = Array.from(paper.querySelectorAll('.thesis-page-sheet'), sheet => {
      const rect = sheet.getBoundingClientRect();
      return { top:rect.top + parseFloat(style.paddingTop) * scale, bottom:rect.bottom - parseFloat(style.paddingBottom) * scale,
        left:rect.left + parseFloat(style.paddingLeft) * scale, right:rect.right - parseFloat(style.paddingRight) * scale };
    });
    function locate(element) {
      const rect = element.getBoundingClientRect();
      const page = pages.findIndex(area => rect.top >= area.top - 2 && rect.bottom <= area.bottom + 2 &&
        rect.left >= area.left - 2 && rect.right <= area.right + 2);
      return { page, top:rect.top, bottom:rect.bottom, height:rect.height };
    }
    const section = paper.querySelector('.thesis-bibliography');
    const heading = section.querySelector('h2');
    return { pages, heading:locate(heading), headingBefore:parseFloat(getComputedStyle(section).marginTop) * scale,
      headingAfter:parseFloat(getComputedStyle(heading).marginBottom) * scale,
      entries:Array.from(section.querySelectorAll('li button'), locate) };
  });
  const { pages, heading, entries } = layout;
  assert.equal(entries.length, referenceCount);
  assert.equal(heading.page, 1, '短正文之后，参考文献标题应从第二页开始');
  assert.ok(heading.top - pages[1].top <= layout.headingBefore + 2, '参考文献标题偏离页首');
  assert.equal(entries[0].page, heading.page);
  assert.ok(Math.abs(entries[0].top - heading.bottom - layout.headingAfter) <= 2, '首条文献应紧接标题及其段后距');
  assert.ok(pages.length >= 3, '参考文献样例应横跨多页');
  for (const [index, entry] of entries.entries()) {
    assert.ok(entry.page >= 1, `第 ${index + 1} 条文献超出正文页边距`);
    if (!index) continue;
    const previous = entries[index - 1];
    if (entry.page === previous.page) {
      assert.ok(Math.abs(entry.top - previous.bottom) <= 2, `第 ${index + 1} 条文献与上条间距异常`);
    } else {
      assert.equal(entry.page, previous.page + 1, '参考文献之间出现空白页');
      assert.ok(pages[previous.page].bottom - previous.bottom < entry.height + 2, '上一页还有空间容纳下一条文献');
      assert.ok(Math.abs(entry.top - pages[entry.page].top) <= 2, '续页的参考文献应从上页边距开始');
    }
  }
  assert.equal(entries.at(-1).page, pages.length - 1, '文末出现空白页');
}

try {
  await installThesisTestAccount(context);
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  await page.locator('[data-thesis-root]').waitFor();
  const { id, shortId, styleIds, referencesId } = await page.evaluate(async ({ firstText, paragraphCount, referenceCount }) => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const repeated = '这份文稿用于验证连续编辑。写作过程中，正文会根据实际行高换页，章节和原有段落保持连贯。';
    const section = { id:'introduction', title:'研究背景', role:'introduction', level:1, numbered:true };
    const store = await openThesisStore((await initTeam()).user.id);
    async function seed(title, paragraphs, materials = []) {
      const paper = createThesis({ title, student:'测试学生', researchScope:'off' }, materials);
      paper.stage = 'generated';
      paper.outline = [section];
      paper.drafted = [section.id];
      paper.doc = { type:'doc', content:[thesisHeading(section), ...paragraphs] };
      await store.save(paper, 0);
      return paper.id;
    }
    const id = await seed('全屏文稿分页验收', [
      thesisParagraph(firstText, 'pagination-first'),
      thesisParagraph(repeated.repeat(37), 'pagination-long'),
      ...Array.from({ length:paragraphCount }, (_, index) =>
        thesisParagraph(`第 ${index + 1} 段。${repeated.repeat(3)}`, `pagination-${index + 1}`))
    ]);
    const shortId = await seed('全屏短文稿验收', [thesisParagraph('这是短文稿的正文。', 'pagination-short')]);
    const abstract = { id:'abstract', level:1, role:'abstract', numbered:false, title:'摘要' };
    const study = { id:'methods', level:2, role:'methods', numbered:true, title:'样本与方法' };
    const spans = [
      thesisParagraph('第一章简述研究范围与问题。','body-text'),
      thesisHeading(study), thesisParagraph('我们逐条记录处理过程。','methods-text'),
      thesisHeading(abstract), thesisParagraph('本研究整理了公开文献。','abstract-text'),
      thesisParagraph('关键词：公开文献；检索','keywords')
    ];
    const custom = { kind:'template', name:'用户格式', style:{ font:'楷体', size:28, line:360, lineRule:'auto',
      firstLine:0, alignment:'left', margins:{ left:720 }, headingAlign:['right'], headingBold:[false] } };
    const styleIds = [await seed('论文排版样例',spans), await seed('自定义模板样例',spans,[custom])];
    const references = Array.from({ length:referenceCount }, (_, i) => {
      const name = `文稿排版实验第 ${i + 1} 项${i % 2 ? '：多行文献与页边距的测量方法' : ''}`;
      return { id:`reference-${i + 1}`, kind:'reference', name, bibliography:{ title:name, authors:['周明','陈晓'],
        type:'journal-article', venue:'排版研究', year:'2024', doi:`10.12345/pagination.study.${i + 1}` } };
    });
    const citations = thesisParagraph('本章引用以下资料。');
    citations.content.push(...references.map(ref => ({ type:'thesisCitation', attrs:{ refId:ref.id } })));
    const referencesId = await seed('参考文献分页验收', [citations], references);
    return { id, shortId, styleIds, referencesId };
  }, { firstText, paragraphCount, referenceCount });

  await page.goto(origin + '/#writing/thesis/' + id + '/manuscript');
  await page.reload({ waitUntil:'domcontentloaded' });
  const first = editor.getByText(firstText, { exact:true });
  await first.waitFor();
  assert.equal(await sheets.count(), 0);
  await page.getByRole('button', { name:'文稿全屏', exact:true }).click();
  await waitForPages();
  assert.equal(await editor.count(), 1);
  await assertManuscriptDrawers(page, { fullscreen:true, captureChapters:() => screenshot('fullscreen-left-chapters') });
  const widePaper = await assertPaperFits();
  const layout = await sheets.evaluateAll((nodes, laterId) => {
    const pages = nodes.map(node => node.getBoundingClientRect());
    const long = document.querySelector('[data-thesis-anchor="pagination-long"]');
    const walker = document.createTreeWalker(long, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines = [];
    while (walker.nextNode()) {
      range.selectNodeContents(walker.currentNode);
      lines.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0));
    }
    const later = document.querySelector(`[data-thesis-anchor="${laterId}"]`).getBoundingClientRect();
    return {
      gaps:pages.slice(1).map((rect, index) => rect.top - pages[index].bottom),
      pagesWithLongParagraph:pages.filter(sheet => lines.some(line => line.top >= sheet.top && line.bottom <= sheet.bottom)).length,
      linesOutsidePages:lines.filter(line => !pages.some(sheet => line.top >= sheet.top && line.bottom <= sheet.bottom)).length,
      laterPage:pages.findIndex(sheet => later.top >= sheet.top && later.top < sheet.bottom),
      pageHeight:pages[0].height
    };
  }, laterId);
  assert.ok(layout.gaps.every(gap => gap >= 10), JSON.stringify(layout));
  assert.ok(layout.pagesWithLongParagraph >= 2, JSON.stringify(layout));
  assert.equal(layout.linesOutsidePages, 0, JSON.stringify(layout));
  assert.ok(layout.laterPage > 0, JSON.stringify(layout));
  console.log('PASS 全屏显示有间距的纸页，长段落跨页连续排版');

  const point = await selectText(first, selected);
  await page.mouse.click(point.x, point.y, { button:'right' });
  await menu.waitFor();
  await screenshot('thesis-fullscreen-format-menu');
  await menu.getByRole('button', { name:'加粗', exact:true }).click();
  await menu.waitFor({ state:'hidden' });
  await assertFormatted();
  await page.keyboard.press('Shift+F10');
  await menu.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state:'hidden' });
  assert.equal(await page.evaluate(() => getSelection().toString()), selected);
  await selectAcrossPageBreak();
  await assertFormatted();
  console.log('PASS 右键与键盘可打开格式菜单，加粗保留原选区，跨页斜体可以撤销');

  const later = editor.locator(`[data-thesis-anchor="${laterId}"]`);
  const originalText = await later.textContent();
  await later.scrollIntoViewIfNeeded();
  const pointInsideText = await later.evaluate(node => {
    const range = document.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, 1);
    const rect = range.getBoundingClientRect();
    return { x:rect.left + 1, y:rect.top + rect.height / 2 };
  });
  await page.mouse.click(pointInsideText.x, pointInsideText.y);
  await page.keyboard.insertText(edited);
  assert.equal(await later.textContent(), edited + originalText);
  await page.keyboard.press('Control+s');
  await page.getByText('文稿已保存。', { exact:true }).waitFor();
  const stored = await page.evaluate(async id => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const record = (await (await openThesisStore((await initTeam()).user.id)).list()).find(item => item.paper.id === id);
    return record.paper.doc.content.map(node => ({ id:node.attrs.thesisId, type:node.type }));
  }, id);
  assert.equal(stored.length, paragraphCount + 3);
  assert.deepEqual(stored.map(block => block.type), ['heading', ...Array(paragraphCount + 2).fill('paragraph')]);

  await page.locator('[data-thesis-action="zoom-out"]').click();
  await page.waitForFunction(oldHeight => document.querySelector('.thesis-page-sheet')?.getBoundingClientRect().height < oldHeight, layout.pageHeight);
  await waitForPages();
  await page.getByRole('button', { name:'退出文稿全屏', exact:true }).click();
  await sheets.first().waitFor({ state:'detached' });
  await assertManuscriptDrawers(page, { fullscreen:false });
  assert.equal(await later.textContent(), edited + originalText);
  await page.getByRole('button', { name:'文稿全屏', exact:true }).click();
  await waitForPages();
  assert.equal(await later.textContent(), edited + originalText);
  await page.reload({ waitUntil:'domcontentloaded' });
  await assertFormatted();
  await later.waitFor();
  assert.equal(await later.textContent(), edited + originalText);
  console.log('PASS 后续页可直接输入，缩放和切换全屏后重排，保存并刷新后保留编辑结果');

  await page.setViewportSize({ width:740, height:880 });
  await page.goto(origin + '/#writing/thesis/' + shortId + '/manuscript');
  await editor.getByText('这是短文稿的正文。', { exact:true }).waitFor();
  await page.getByRole('button', { name:'文稿全屏', exact:true }).click();
  await sheets.first().waitFor();
  assert.equal(await sheets.count(), 1);
  await assertManuscriptDrawers(page, { fullscreen:true });
  assert.ok(await assertPaperFits() < widePaper);
  assert.equal(await editor.locator('.thesis-page-break').count(), 0);
  await page.setViewportSize({ width:390, height:844 });
  await assertManuscriptDrawers(page, { fullscreen:true });
  await page.getByRole('button', { name:'退出文稿全屏', exact:true }).click();
  await sheets.first().waitFor({ state:'detached' });
  assert.equal(await editor.getByText('这是短文稿的正文。', { exact:true }).count(), 1);
  assert.deepEqual(errors, []);
  console.log('PASS 窄视口的短文稿保持单页，切换全屏时页面宽度适应可用区域');

  await page.setViewportSize({ width:1320, height:920 });
  for (const [index, paperId] of styleIds.entries()) {
    await page.goto(origin + '/#writing/thesis/' + paperId + '/manuscript');
    await editor.getByText('本研究整理了公开文献。', { exact:true }).waitFor();
    await page.getByRole('button', { name:'文稿全屏', exact:true }).click();
    await sheets.first().waitFor();
    const sample = await editor.evaluate(prose => {
      const paper = prose.closest('.thesis-paper'), first = getComputedStyle(prose.querySelector('h1'));
      const body = getComputedStyle(prose.querySelector('[data-thesis-anchor="body-text"]'));
      const ab = prose.querySelector('[data-thesis-anchor="abstract"]');
      const sheets = [...paper.querySelectorAll('.thesis-page-sheet')];
      const pageFor = element => sheets.findIndex(sheet => {
        const rect = sheet.getBoundingClientRect(), top = element.getBoundingClientRect().top;
        return top >= rect.top && top < rect.bottom;
      });
      return { pages:sheets.length, chapter:pageFor(prose.querySelector('h1')), abstract:pageFor(ab),
        paper:getComputedStyle(sheets[0]).backgroundColor, margin:parseFloat(getComputedStyle(paper).paddingLeft),
        headings:[first.fontSize, first.textAlign, first.fontWeight, getComputedStyle(prose.querySelector('h2')).fontWeight],
        body:[body.fontFamily, body.fontSize, body.textAlign, body.textIndent], line:parseFloat(body.lineHeight),
        abstractLine:parseFloat(getComputedStyle(prose.querySelector('[data-thesis-abstract]')).lineHeight),
        keywordIndent:getComputedStyle(prose.querySelector('[data-thesis-keywords]')).textIndent };
    });
    assert.equal(sample.paper,'rgb(255, 255, 255)');
    assert.deepEqual([sample.pages,sample.chapter,sample.abstract],index ? [1,0,0] : [2,0,1]);
    assert.deepEqual(sample.headings,['24px',index ? 'right' : 'center',index ? '400' : '700','400']);
    assert.match(sample.body[0],index ? /楷体/ : /宋体/);
    assert.equal(sample.body[2],index ? 'left' : 'justify');
    assert.equal(sample.body[3],index ? '0px' : '32px');
    assert.equal(sample.keywordIndent,'0px');
    assert.ok(Math.abs(sample.line - (index ? 28 : 23 * 96 / 72)) < .02);
    assert.ok(Math.abs(sample.abstractLine - 20 * 96 / 72) < .02);
    assert.ok(Math.abs(sample.margin - (index ? 48 : 113.4)) < .05);
    await screenshot(index ? 'thesis-custom-page' : 'thesis-default-page');
  }
  console.log('PASS 默认模板另页排章并区分摘要和正文行距，上传模板可以覆盖字体、对齐、缩进、行距、边距和换页');

  await page.goto(origin + '/#writing/thesis/' + referencesId + '/manuscript');
  const referenceButtons = page.locator('.thesis-reference-list li button');
  await referenceButtons.nth(referenceCount - 1).waitFor();
  await page.getByRole('button', { name:'文稿全屏', exact:true }).click();
  await waitForPages();
  await assertReferencePages();
  await page.locator('[data-thesis-action="zoom-out"]').click();
  await assertReferencePages();
  await page.getByRole('button', { name:'退出文稿全屏', exact:true }).click();
  await sheets.first().waitFor({ state:'detached' });
  const ordinary = await referenceButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
  assert.equal(ordinary.length, referenceCount);
  assert.ok(ordinary.slice(1).every((entry, index) => Math.abs(entry.top - ordinary[index].bottom) <= 2));
  await page.getByRole('button', { name:'文稿全屏', exact:true }).click();
  await waitForPages();
  await assertReferencePages();
  assert.deepEqual(errors, []);
  console.log('PASS 36 条参考文献在全屏、缩放及重新进入全屏后均按页边距连续排列');
} finally {
  await browser.close();
}
