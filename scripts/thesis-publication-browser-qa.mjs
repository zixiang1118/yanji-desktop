import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';
import { strFromU8, unzipSync } from '../public/vendor/fflate-0.8.2/esm/browser.js';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(45000);
const modelPath = '/__thesis_publication_qa/v1';
const edits = [];
const completed = value => ({ json:{ choices:[{ finish_reason:'stop', message:{ content:JSON.stringify(value) } }] } });

await installThesisTestAccount(context);
await context.route('**' + modelPath + '/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const prompt = messages[0].content, input = JSON.parse(messages[1].content);
  if (prompt.includes('[YANJI_THESIS_CHANGE_PLAN]')) {
    assert.ok(input.pendingItems.length);
    return route.fulfill(completed({ action:'review', destination:'manuscript', skillIds:['scientific-critical-thinking','unknown-skill'],
      review:{ omitUnsupported:input.question === '不用再找我补资料，能改就按已有事实改，剩下的空图位请去掉。' } }));
  }
  assert.match(prompt, /\[YANJI_THESIS_EDIT\]/);
  assert.match(prompt, /替代解释/);
  assert.ok(!prompt.includes('unknown-skill'));
  assert.ok(input.reviewItems.length);
  edits.push(input.targetSectionId);
  if (input.targetSectionId === 'intro') {
    assert.ok(input.materials.some(source => source.excerpt.includes('原文支持')));
    return route.fulfill(completed({ reply:'已依据摘要核对并改写。',
      edits:[{ op:'replace', target:'intro-p', blocks:'原文支持该方法用于测试流程[5]。' },
        { op:'remove', target:'verify', blocks:[] }] }));
  }
  if (!input.omitUnsupported) {
    const result = input.materials.find(source => source.name === '系统测试.csv');
    assert.match(JSON.stringify(result.rows), /9/);
    return route.fulfill(completed({ edits:[
      { op:'replace', target:'results-p', blocks:'本轮共测试 10 项，其中 9 项通过。' },
      { op:'remove', target:'results-data', blocks:[] }
    ] }));
  }
  return route.fulfill(completed({ edits:[] }));
});

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async ({ modelPath, origin }) => {
    const { createThesis, thesisModelBlocks, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    const { prepareThesisMaterial } = await import('/thesis-materials.js');
    await saveConfiguredModel({ id:'thesis-publication-qa', name:'毕设验收模型', model:'qa', baseUrl:origin + modelPath }, 'fixture-key');
    const { material, upload } = await prepareThesisMaterial(new File(['测试项,通过项\n10,9'], '系统测试.csv'), 'related');
    const paper = createThesis({ title:'毕业论文排版验收', student:'测试学生', researchScope:'off' }, [{
      id:'source-qa', kind:'reference', name:'可靠测试流程研究', type:'external', text:'摘要原文支持该方法用于测试流程。', evidence:'摘要',
      bibliography:{ title:'可靠测试流程研究', authors:['测试作者','Şahin'], type:'journal-article', venue:'测试学报', year:2025, volume:'1', pages:'2-7' }
    }, material]);
    const chapter = (id,title,role) => thesisHeading({ id,title,role,level:1,numbered:true });
    const block = (...values) => thesisModelBlocks(values, paper.materials);
    paper.stage = 'generated';
    paper.doc.content = [
      chapter('intro','绪论','introduction'),
      thesisParagraph('此处文稿�需要修正[5]。【待补：编辑说明】','intro-p'),
      thesisParagraph('样本名称保留原文拼写，例如 Şener 和 Ṣaḍānanda。','sample-names'),
      ...block({ id:'verify',type:'pending',category:'evidence',label:'背景引用待核实',text:'核对摘要是否支持正文论断' }),
      chapter('results','实验设计与结果','results'),
      thesisParagraph('此处的测试结果还未记录。','results-p'),
      ...block({ id:'results-data',type:'pending',category:'material',label:'实验实测数据',text:'需要用户上传实际试验结果' },
        { id:'missing-photo',type:'figure',caption:'界面实拍图',kind:'image',missing:'需要提供截图' }),
      chapter('refs','参考文献','other'),
      thesisParagraph('这是旧版参考文献生成说明，请用户自行核对。','refs-note'),
      thesisParagraph('[5] 测试作者. 可靠测试流程研究[J]. 2025. 此条目之后附有解释。','refs-item'),
    ];
    paper.versions = [
      { id:'draft',time:'2026-11-22T15:00:00Z',label:'重新生成初稿',doc:structuredClone(paper.doc) },
      { id:'edit',time:'2026-11-22T14:00:00Z',label:'手动编辑前',doc:{ type:'doc',content:[thesisParagraph('较早的版本','previous')] } },
      { id:'chat',time:'2026-11-22T13:00:00Z',label:'对话续写',doc:{ type:'doc',content:[thesisParagraph('较早的对话版本','previous')] } }
    ];
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0,[upload]);
    return paper.id;
  }, { origin, modelPath });
  const manuscript = () => page.getByRole('button',{ name:'论文文稿', exact:true }).click();
  const panel = () => page.locator('[data-thesis-action="objects"]').click();
  const open = () => page.locator('dialog[open]');
  const close = () => open().getByRole('button',{ name:'关闭', exact:true }).click();
  const dialogue = page.getByRole('textbox',{ name:'论文协作消息' });
  const paperText = () => page.locator('.thesis-paper').innerText();
  await page.goto(origin + '/#writing/thesis/' + id + '/manuscript');
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.locator('.thesis-prose').waitFor();
  assert.doesNotMatch(await paperText(), /旧版参考文献生成说明|此条目之后|背景引用待核实|提供截图|编辑说明/);
  assert.equal(await page.locator('.thesis-bibliography h2').textContent(), '参考文献');
  assert.match(await paperText(), /需要修正\[1\]/);
  await page.getByRole('button',{ name:'版本记录', exact:true }).click();
  assert.deepEqual(await open().locator('.thesis-version-row strong').allTextContents(), ['初稿','编辑修改','对话修改']);
  await close();
  await panel();
  assert.match(await open().innerText(), /需要你补充或确认/u);
  assert.doesNotMatch(await open().innerText(), /文献与论据|文字与结构/u);
  await open().getByRole('button',{ name:'自动核对',exact:true }).click();
  await page.getByText(/还有 1 项需要你补充或确认/u).waitFor();
  assert.deepEqual(edits, ['intro','results']);
  await dialogue.fill('不用再找我补资料，能改就按已有事实改，剩下的空图位请去掉。');
  await page.getByRole('button',{ name:'发送',exact:true }).click();
  await page.getByText(/已保存文稿的核对结果。.*当前没有待补事项。/su).waitFor();
  assert.deepEqual(edits, ['intro','results','results']);
  await manuscript();
  await page.locator('.thesis-prose').waitFor();
  assert.match(await paperText(), /本轮共测试 10 项，其中 9 项通过/);
  assert.doesNotMatch(await paperText(), /�|需要用户上传|界面实拍图/);
  await panel();
  await open().getByText('当前没有待补事项。').waitFor();
  await close();
  await page.getByRole('button',{ name:'预览与导出', exact:true }).click();
  const iframe = open().locator('[data-thesis-pdf]');
  await iframe.filter({visible:true}).or(open().getByRole('button',{name:'重试预览'})).waitFor();
  assert.ok(await iframe.isVisible(), await open().locator('[data-thesis-preview-status]').textContent());
  const pdf = await page.evaluate(async src => {
    const bytes = new Uint8Array(await (await fetch(src)).arrayBuffer());
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte => byte.toString(16).padStart(2,'0')).join('');
    const lib = await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
    const job = lib.getDocument({ data:bytes, isEvalSupported:false });
    try {
      const document = await job.promise;
      const first = await document.getPage(1);
      const entries = (await first.getTextContent()).items;
      const linkedPages = await Promise.all((await first.getAnnotations()).filter(annot => annot.dest).map(async annot => 1 + await document.getPageIndex(annot.dest[0])));
      const text = [];
      for (let number = 1; number <= document.numPages; number++) {
        const current = await document.getPage(number);
        text.push((await current.getTextContent()).items.map(item => item.str).join(''));
      }
      return { hash, text, linkedPages, pageNumbers:entries.filter(item => item.transform[4] > 460 && /^\d+$/.test(item.str)).map(item => Number(item.str)) };
    } finally { await job.destroy(); }
  }, await iframe.getAttribute('src'));
  assert.match(pdf.text[0], /目录/);
  assert.deepEqual(pdf.linkedPages, [2,2,2]);
  assert.deepEqual(pdf.pageNumbers, pdf.linkedPages);
  assert.match(pdf.text[1], /参考文献/);
  assert.match(pdf.text[1], /Şener/);
  assert.match(pdf.text[1], /Ṣaḍānanda/);
  assert.match(pdf.text[1], /Şahin/);
  assert.doesNotMatch(pdf.text.join(''), /编辑说明|待补|自行核对/);
  const download = () => Promise.all([page.waitForEvent('download'), open().getByRole('button',{ name:'导出文件',exact:true }).click()]).then(([file]) => file.path()).then(path => readFile(path));
  const downloaded = await download();
  assert.equal(createHash('sha256').update(downloaded).digest('hex'), pdf.hash);
  await open().getByRole('radio',{ name:/Word 文档/ }).check();
  const word = strFromU8(unzipSync(await download())['word/document.xml']);
  assert.match(word, />目录</);
  assert.match(word, /PAGEREF Thesis_/);
  assert.match(word, /w:hyperlink w:anchor=/);
  assert.match(word, /Şahin. 可靠测试流程研究\[J\]/);
  assert.doesNotMatch(word, /编辑说明|自行核对|实测数据|�/);
  console.log('Thesis publication QA passed: legacy references, grouped reviews, Unicode, Skills, labels, PDF identity and TOC, Word TOC.');
} finally { await browser.close(); }
