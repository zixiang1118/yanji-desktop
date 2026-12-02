import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from 'playwright-core';
import { unzipSync, strFromU8 } from '../public/vendor/fflate-0.8.2/esm/browser.js';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';
import accountFixture from '../tests/fixtures/desktop-account.cjs';

const executable = process.argv[2];
const publicRoot = fileURLToPath(new URL('../public', import.meta.url));
const origin = 'http://127.0.0.1:8794';
const paragraph = '研究材料独立核验。';
const formatted = '材料';
const keywords = '关键词：排版；方法';
const titlePart = '排版';
const titles = { thesis:'毕业文稿排版验收', academic:'学术文稿排版验收' };
let app, browser, account, profile, page;
const errors = [];

async function openApplication() {
  if (executable) {
    profile = await fs.mkdtemp(path.join(os.tmpdir(),'yanji-typography-'));
    account = await accountFixture.startTestAccount();
    const env = { ...process.env, YANJI_LOCAL_ACCOUNT_URL:account.url };
    delete env.ELECTRON_RUN_AS_NODE;
    const development = executable === '--desktop';
    app = await _electron.launch({
      executablePath:development ? createRequire(import.meta.url)('electron') : path.resolve(executable),
      args:[...(development ? ['.'] : []),'--user-data-dir='+profile], env,
    });
    page = await app.firstWindow();
    await app.evaluate(({app,BrowserWindow},directory)=>{
      app.setPath('downloads',directory);
      app.typographyCrashes = [];
      for (const win of BrowserWindow.getAllWindows()) win.webContents.on('render-process-gone',(_,details)=>app.typographyCrashes.push(details));
      app.on('child-process-gone',(_,details)=>app.typographyCrashes.push(details));
    },profile);
    await page.locator('.welcome-intro-skip').click();
    const form = page.locator('[data-team-form="login"]');
    await form.locator('[name=username]').fill(account.username);
    await form.locator('[name=password]').fill(account.password);
    await form.locator('[type=submit]').click();
    await page.locator('#main').waitFor();
    await page.evaluate(() => { location.hash = 'writing/thesis'; });
  } else {
    browser = await chromium.launch({ channel:'msedge', headless:true });
    const context = await browser.newContext({ viewport:{ width:1440,height:940 }, acceptDownloads:true });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith('/api/')) return route.fulfill({ status:404 });
      const file = path.resolve(publicRoot,'.'+decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (!file.startsWith(publicRoot + path.sep)) return route.fulfill({ status:403 });
      try { return await route.fulfill({ path:file }); } catch { return route.fulfill({ status:404 }); }
    });
    await installThesisTestAccount(context);
    page = await context.newPage();
    await page.goto(origin + '/#writing/thesis');
  }
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  await page.locator('[data-thesis-root]').waitFor();
}

async function seed() {
  const { thesisId, academic } = await page.evaluate(async ({ titles,paragraph,keywords }) => {
    const { createThesis,thesisHeading,thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { createWritingProject,reviseWritingSection } = await import('/writing-workflow.js');
    const thesis = createThesis({ title:titles.thesis, student:'验收', researchScope:'off' });
    const abstract = { id:'abstract',title:'摘要',role:'abstract',level:1,numbered:false };
    thesis.outline = [abstract];
    thesis.stage = 'generated';
    thesis.drafted = ['abstract'];
    const oldKeywords = thesisParagraph(keywords);
    oldKeywords.content[0].marks = [{ type:'bold' }];
    thesis.doc = { type:'doc',content:[thesisHeading(abstract),thesisParagraph(paragraph),thesisParagraph('混排Alpha例'),oldKeywords,thesisParagraph('Keywords: typography; editor')] };
    await (await openThesisStore((await initTeam()).user.id)).save(thesis,0);
    const academic = createWritingProject({ title:titles.academic, academic:{ template:{ id:'scientific-reports',name:'Scientific Reports',articleType:'原创研究',requirements:'核对资料' } } });
    reviseWritingSection(academic,'abstract',paragraph+'\n\n混排Alpha例\n\n**关键词：**排版；方法\n\n**Key words**: typography; editor');
    return { thesisId:thesis.id,academic };
  }, { titles,paragraph,keywords });
  await page.addInitScript(paper => {
    if (sessionStorage.getItem('typography-seeded')) return;
    const data = JSON.parse(localStorage.getItem('yanji-workspace-v1') || 'null') || { version:1,projects:[],papers:[],experiments:[],tasks:[],chats:[] };
    data.writingProjects = [...(data.writingProjects || []),paper];
    localStorage.setItem('yanji-workspace-v1',JSON.stringify(data));
    sessionStorage.setItem('typography-seeded','true');
  },academic);
  await page.reload();
  return thesisId;
}

async function drag(node, fragment, backwards = false) {
  if (await page.evaluate(()=>!getSelection().isCollapsed)) await page.keyboard.press('ArrowRight');
  await node.scrollIntoViewIfNeeded();
  const [start,end] = await node.evaluate(async (element,text) => {
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const leaves = [], walker = document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    let all = '';
    while (walker.nextNode()) {
      leaves.push({ node:walker.currentNode,offset:all.length });
      all += walker.currentNode.textContent;
    }
    const index = all.indexOf(text);
    if (index < 0) throw Error('找不到选区文字 '+text);
    const point = (offset,end) => {
      const entry = leaves.find(({ node,offset:start }) => (end ? offset > start : offset >= start) && (end ? offset <= start + node.length : offset < start + node.length));
      const range = document.createRange();
      range.setStart(entry.node,offset-entry.offset);
      range.collapse(true);
      const box = range.getBoundingClientRect();
      return { x:box.x,y:box.y + box.height/2 };
    };
    return [point(index,false),point(index+text.length,true)];
  },fragment);
  const [from,to] = backwards ? [end,start] : [start,end];
  await page.mouse.move(from.x,from.y);
  await page.mouse.down();
  await page.mouse.move(to.x,to.y,{ steps:12 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => getSelection().toString().trim()),fragment);
}

const paperNode = () => page.locator('.thesis-paper');
const toolbar = () => page.locator('.thesis-editor-toolbar');
const font = () => toolbar().locator('[data-thesis-font-family]');
const size = () => toolbar().locator('[data-thesis-font-size]');
const boldButton = () => toolbar().locator('[data-thesis-action="bold"]');
const miniToolbar = () => page.locator('[data-manuscript-mini-toolbar]:visible');

async function checkMiniToolbar(fragment) {
  const mini = miniToolbar();
  await mini.waitFor();
  assert.equal(await mini.count(),1);
  const state = await mini.evaluate(element => {
    const selection = getSelection();
    const range = selection.getRangeAt(0).getBoundingClientRect(), box = element.getBoundingClientRect();
    const nativeBar = document.querySelector('#desktop-titlebar:not([hidden])')?.getBoundingClientRect();
    return { selected:selection.toString().trim(), box:box.toJSON(), range:range.toJSON(), width:innerWidth, height:innerHeight, top:nativeBar?.bottom || 0 };
  });
  assert.equal(state.selected,fragment);
  const { box,range } = state;
  assert.ok(box.left >= -1 && box.top >= state.top - 1 && box.right <= state.width + 1 && box.bottom <= state.height + 1, JSON.stringify(state));
  const vertical = Math.max(0,range.top-box.bottom,box.top-range.bottom);
  const horizontal = Math.max(0,range.left-box.right,box.left-range.right);
  assert.ok(vertical <= 45 && horizontal <= 45, '工具栏应紧邻选区 '+JSON.stringify(state));
  assert.equal(await mini.locator('[data-thesis-format="fontFamily"]').inputValue(),await font().inputValue());
  assert.equal(await mini.locator('[data-thesis-format="fontSize"]').inputValue(),await size().inputValue());
  assert.equal(await mini.locator('[data-mini-action="bold"]').getAttribute('aria-pressed'),await boldButton().getAttribute('aria-pressed'));
}

async function setMiniField(property,value,fragment) {
  const field = miniToolbar().locator(`[data-thesis-format="${property}"]`);
  await field.focus();
  await field.selectOption(value);
  if (await field.evaluate(element=>document.activeElement===element)) await page.keyboard.press('Enter');
  await checkMiniToolbar(fragment);
  assert.equal(await field.inputValue(),value);
}

async function selectNextMiniFont(fragment) {
  const field = miniToolbar().locator('[data-thesis-format="fontFamily"]');
  await page.evaluate(() => {
    const events = window.miniQaEvents = [];
    for (const name of ['pointerdown','focusin','focusout','change','keydown','keyup','blur','focus']) {
      window.addEventListener(name, e => {
        if (events.length < 60) events.push([name,e.key || '',e.target === window ? 'window' : e.target.dataset?.thesisFormat || e.target.className,
          document.activeElement?.tagName,getSelection().toString().trim(),document.querySelector('[data-manuscript-mini-toolbar]')?.hidden]);
      },true);
    }
  });
  const next = await field.evaluate(select => {
    const choices = [...select.options].filter(option => !option.disabled && !option.hidden);
    return choices[choices.findIndex(option => option.selected) + 1].value;
  });
  await field.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  try { await checkMiniToolbar(fragment); }
  catch (error) { console.error('mini native events',await page.evaluate(()=>window.miniQaEvents)); throw error; }
  assert.equal(await field.inputValue(),next);
  assert.equal(await font().inputValue(),next);
}

async function assertSelectedBold(expected) {
  assert.equal(await boldButton().getAttribute('aria-pressed'),String(expected));
  const rendered = await page.evaluate(() => {
    const range = getSelection().getRangeAt(0), root = range.commonAncestorContainer;
    const walker = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentElement : root,NodeFilter.SHOW_TEXT);
    const weights = new Set();
    while (walker.nextNode()) {
      const text = walker.currentNode;
      const from = text === range.startContainer ? range.startOffset : 0;
      const to = text === range.endContainer ? range.endOffset : text.length;
      if (range.intersectsNode(text) && from < to) weights.add(Number(getComputedStyle(text.parentElement).fontWeight) >= 600);
    }
    return [...weights];
  });
  assert.deepEqual(rendered,[expected]);
}

async function checkReadout(family,points) {
  const expected = [family,String(points)];
  await page.waitForFunction(([family,points]) =>
    document.querySelector('[data-thesis-font-family]')?.value === family &&
    document.querySelector('[data-thesis-font-size]')?.value === points, expected, { timeout:2500 }
  ).catch(async () => assert.deepEqual([await font().inputValue(),await size().inputValue()],expected));
}

async function checkInherited(node, text) {
  // CSS font stacks put the Latin font before the CJK font.
  await drag(node,text);
  const effective = await node.evaluate((_,text) => {
    const selected = getSelection().getRangeAt(0).startContainer;
    const css = getComputedStyle(selected.nodeType === Node.TEXT_NODE ? selected.parentElement : selected);
    const fonts = css.fontFamily.split(',').map(font => font.trim().replace(/^["']|["']$/g,''));
    const family = /[\u3400-\u9fff]/u.test(text) ? fonts.find(font => /[\u3400-\u9fff]/u.test(font)) : fonts[0];
    return { family,points:Math.round(parseFloat(css.fontSize) * .75 * 2) / 2 };
  },text);
  assert.ok(effective.family,'应能读取所选文字的字体');
  await checkReadout(effective.family,effective.points);
}

async function assertKeywordAppearance(node, bold, plain) {
  const groups = await node.evaluate(element => {
    const walker = document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
    const groups = { bold:'',plain:'' };
    while (walker.nextNode()) {
      const text = walker.currentNode;
      groups[Number(getComputedStyle(text.parentElement).fontWeight) >= 600 ? 'bold' : 'plain'] += text.textContent;
    }
    return groups;
  });
  assert.deepEqual(groups,{ bold,plain });
}

async function verifyWord(kind) {
  let trigger;
  if (kind === 'thesis') {
    await page.getByRole('button',{ name:'预览与导出',exact:true }).click();
    const dialog = page.getByRole('dialog',{ name:'预览与导出' });
    await dialog.getByRole('radio',{ name:/Word 文档/ }).check();
    trigger = dialog.getByRole('button',{ name:'导出文件' });
  } else {
    trigger = page.locator('[data-academic-manuscript]').getByRole('button',{ name:'导出 Word' });
  }
  let file;
  if (app) {
    file = path.join(profile,kind+'.docx');
    await app.evaluate(({BrowserWindow},target) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.typographyDownload = new Promise(resolve => {
        const timer = setTimeout(()=>resolve('timeout'),45000);
        win.webContents.session.once('will-download',(_,item) => {
          item.setSavePath(target);
          item.once('done',(_,status) => { clearTimeout(timer); resolve(status); });
        });
      });
    },file);
    await trigger.click();
    assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].typographyDownload),'completed');
  } else {
    const [download] = await Promise.all([page.waitForEvent('download',{timeout:45000}),trigger.click()]);
    file = await download.path();
  }
  const xml = strFromU8(unzipSync(await fs.readFile(file))['word/document.xml']);
  const actual = await page.evaluate(({ xml,title,formatted }) => {
    const doc = new DOMParser().parseFromString(xml,'application/xml');
    const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const nodes = (node,name) => Array.from(node.getElementsByTagNameNS(w,name));
    const lines = nodes(doc,'p').map(p => {
      const runs = nodes(p,'r').map(r => ({
        text:nodes(r,'t').map(t=>t.textContent).join(''),
        family:nodes(r,'rFonts')[0]?.getAttributeNS(w,'eastAsia'),
        halfPoints:Number(nodes(r,'sz')[0]?.getAttributeNS(w,'val')),
        bold:nodes(r,'b').some(b => !['false','0','off'].includes(b.getAttributeNS(w,'val'))),
        plain:nodes(r,'b').some(b => ['false','0','off'].includes(b.getAttributeNS(w,'val'))),
      }));
      return { text:runs.map(run=>run.text).join(''),runs };
    });
    const titleLines = lines.filter(line=>line.text===title);
    return { titleLines,body:lines.find(line=>line.text.includes(formatted)),
      heading:lines.find(line=>line.text.replace(/\s/g,'')==='摘要' && line.runs.some(run=>run.family==='黑体' && run.halfPoints===40)),
      keyword:lines.find(line=>line.text.includes('关键词：排版')), english:lines.find(line=>line.text.includes('typography; editor')) };
  },{ xml,title:titles[kind],formatted });
  assert.equal(actual.titleLines.length,1);
  const titleRuns = actual.titleLines[0].runs.filter(run=>run.text);
  assert.ok(titleRuns.some(run=>run.text===titlePart && run.family==='微软雅黑' && run.halfPoints===36 && run.plain),JSON.stringify(titleRuns));
  assert.ok(titleRuns.filter(run=>run.text!==titlePart).every(run=>run.family==='楷体' && run.halfPoints===44),JSON.stringify(titleRuns));
  assert.ok(actual.body.runs.some(run=>run.text===formatted && run.family==='仿宋' && run.halfPoints===32),JSON.stringify(actual.body));
  assert.ok(actual.heading,'实际 Word 应保留章标题的字体字号');
  assert.equal(actual.keyword.runs.filter(run=>run.bold).map(run=>run.text).join(''),'关键词：');
  assert.equal(actual.keyword.runs.filter(run=>!run.bold).map(run=>run.text).join(''),'排版；方法');
  assert.equal(actual.english.runs.filter(run=>run.bold).map(run=>run.text).join(''),kind==='academic'?'Key words:':'Keywords:');
  assert.equal(actual.english.runs.filter(run=>!run.bold).map(run=>run.text).join(''),' typography; editor');
  if (kind === 'thesis') {
    const dialog = page.getByRole('dialog',{name:'预览与导出'});
    await dialog.getByRole('button',{name:'返回文稿',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
  }
}

async function run(kind,thesisId) {
  if (kind === 'thesis') {
    await page.evaluate(id=>{location.hash='writing/thesis/'+id+'/manuscript';},thesisId);
  } else {
    await page.evaluate(()=>{location.hash='writing/academic';});
    await page.locator('.academic-recent-paper').filter({hasText:titles.academic}).click();
    await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  }
  const body = paperNode().locator('p').filter({hasText:paragraph});
  const mixedBody = paperNode().locator('p').filter({hasText:'混排Alpha例'});
  const key = paperNode().locator('p').filter({hasText:keywords});
  const english = paperNode().locator('p').filter({hasText:'typography; editor'});
  const title = paperNode().getByText(titles[kind],{exact:true}).first();
  const heading = paperNode().getByText('摘要',{exact:true}).first();
  await body.waitFor();
  await assertKeywordAppearance(key,'关键词：','排版；方法');
  await assertKeywordAppearance(english,kind==='academic'?'Key words:':'Keywords:',' typography; editor');
  await checkInherited(body,'研究');
  await checkMiniToolbar('研究');
  await body.click();
  await miniToolbar().waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>getSelection().isCollapsed),true);
  await checkInherited(mixedBody, 'Alpha');
  const latinSize = await size().inputValue();
  await checkInherited(mixedBody, '混排');
  await drag(mixedBody,'混排Alpha',true);
  await checkReadout('mixed',latinSize);
  await checkMiniToolbar('混排Alpha');
  await checkInherited(key,'关键词');
  await checkInherited(heading,'摘要');
  await checkMiniToolbar('摘要');
  await setMiniField('fontFamily','黑体','摘要');
  await setMiniField('fontSize','20','摘要');
  await checkInherited(title,titles[kind]);
  if (kind === 'academic') await checkReadout('黑体',26);
  await font().selectOption('楷体');
  await size().selectOption('22');
  await drag(title,titlePart);
  await assertSelectedBold(true);
  await checkMiniToolbar(titlePart);
  await miniToolbar().locator('[data-mini-action="bold"]').click();
  await checkMiniToolbar(titlePart);
  await assertSelectedBold(false);
  await font().selectOption('微软雅黑');
  await size().selectOption('18');
  await drag(title,titles[kind]);
  await checkReadout('mixed','mixed');
  await checkMiniToolbar(titles[kind]);
  assert.equal(await boldButton().getAttribute('aria-pressed'),'mixed');
  await drag(body,formatted);
  await checkMiniToolbar(formatted);
  await selectNextMiniFont(formatted);
  // A pointer choice in the native menu can emit change without an Enter event.
  const fontChoice = miniToolbar().locator('[data-thesis-format="fontFamily"]');
  await fontChoice.focus();
  await fontChoice.selectOption('仿宋');
  for (const [action,tag] of [['italic','em'],['underline','u']]) {
    const button = miniToolbar().locator(`[data-mini-action="${action}"]`);
    await button.click();
    await checkMiniToolbar(formatted);
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    assert.equal(await body.locator(tag).textContent(),formatted);
    await button.click();
    await body.locator(tag).waitFor({state:'detached'});
  }
  await setMiniField('fontFamily','仿宋',formatted);
  await setMiniField('fontSize','16',formatted);
  await drag(body,paragraph);
  await checkReadout('mixed','mixed');
  await checkMiniToolbar(paragraph);
  await drag(body,formatted);
  await checkReadout('仿宋',16);
  await page.keyboard.press('Control+s');
  if (kind==='thesis') await page.getByText('文稿已保存。',{exact:true}).waitFor();
  await page.getByRole('button',{name:kind==='thesis'?'返回毕设首页':'返回最近的学术论文',exact:true}).click();
  await page.locator(kind==='thesis'?'.thesis-recent-paper':'.academic-recent-paper').filter({hasText:titles[kind]}).click();
  await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  await key.waitFor();
  await drag(title,titlePart);
  await checkReadout('微软雅黑',18);
  if (app) {
    const reloaded = page.waitForEvent('domcontentloaded');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.reload());
    await reloaded;
  } else await page.reload();
  if (kind==='academic' && !await title.isVisible()) await page.getByRole('button',{name:'论文文稿',exact:true}).click();
  await key.waitFor();
  await drag(title,titlePart);
  await checkReadout('微软雅黑',18);
  await assertSelectedBold(false);
  await drag(title,'验收');
  await checkReadout('楷体',22);
  await assertSelectedBold(true);
  await drag(body,formatted);
  await checkReadout('仿宋',16);
  await checkInherited(key,'关键词');
  await assertKeywordAppearance(key,'关键词：','排版；方法');
  await drag(heading,'摘要');
  await checkReadout('黑体',20);
  if (!app) {
    const viewport = page.viewportSize();
    await page.setViewportSize({width:480,height:760});
    await drag(body,formatted);
    await checkMiniToolbar(formatted);
    await body.click();
    await miniToolbar().waitFor({state:'hidden'});
    await page.setViewportSize(viewport);
  }
  await verifyWord(kind);
  assert.deepEqual(errors,[]);
  console.log('PASS '+kind+' 拖选正文、题目及章标题弹出迷你工具栏，字体字号及混合读数正确，修改保留选区、重开和 DOCX 格式一致');
}

async function reopenAcademicAfterPdf() {
  // Electron's native PDF guest can detach from the DevTools target. Inspect the
  // application WebContents directly and use native mouse events for this transition.
  await app.evaluate(async ({BrowserWindow},titlePart) => {
    const win = BrowserWindow.getAllWindows()[0], web = win.webContents;
    async function wait(expr) {
      for (let count=0; count<80; count++) {
        const result = await web.executeJavaScript(expr);
        if (result) return result;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw Error('桌面界面等待超时 '+expr);
    }
    async function click(selector) {
      const point = await wait(`(() => {
        const node = document.querySelector(${JSON.stringify(selector)});
        const box = node?.getBoundingClientRect();
        return box?.width && {x:Math.round(box.left + box.width/2),y:Math.round(box.top + box.height/2)};
      })()`);
      web.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
      web.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    }
    await click('[data-thesis-action="home"]');
    await wait('Boolean(document.querySelector(".thesis-recent-paper"))');
    if (await web.executeJavaScript('document.querySelector("#workspace-options").hidden')) await click('[data-action="workspace-menu"]');
    await click('#workspace-options [data-route="writing/academic"]');
    await click('.academic-recent-paper');
    await click('[data-academic-action="workspace-tab"][data-tab="manuscript"]');
    await wait(`[...document.querySelectorAll(".thesis-paper-title span")].some(node =>
      node.textContent === ${JSON.stringify(titlePart)} && node.style.fontFamily.includes("微软雅黑"))`);
    if (web.isCrashed()) throw Error('桌面窗口渲染进程异常');
  },titlePart);
  console.log('PASS 关闭毕业论文 PDF 预览后，经桌面工作台菜单重新进入学术文稿并读到已保存的题目格式');
}

try {
  await openApplication();
  const id = await seed();
  for (const kind of process.argv[3] ? [process.argv[3]] : ['academic','thesis']) {
    try { await run(kind,id); }
    catch (error) {
      console.error(kind,error);
      if (app) console.error('Electron process status',await app.evaluate(({app,BrowserWindow})=>({
        events:app.typographyCrashes,windows:BrowserWindow.getAllWindows().map(win=>({crashed:win.webContents.isCrashed(),url:win.webContents.getURL()}))
      })));
      process.exitCode = 1;
      await page.keyboard.press('Escape');
    }
  }
  if (app && !process.argv[3] && !process.exitCode) await reopenAcademicAfterPdf();
} finally {
  await browser?.close();
  await app?.close();
  await account?.close();
  if (profile) await fs.rm(profile,{ recursive:true,force:true,maxRetries:5,retryDelay:150 });
}
