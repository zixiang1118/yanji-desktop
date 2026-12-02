import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { fixtureThesisAbstract, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';
import { strFromU8, unzipSync } from '../public/vendor/fflate-0.8.2/esm/browser.js';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const artifacts = process.argv[3];
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext({ viewport:{ width:1460, height:1000 } });
const page = await context.newPage();
page.setDefaultTimeout(20000);

const counts = Array.from({ length:44 },(_,index) => 21 + index % 9);
const dataRows = counts.map((count,index) => [String(index + 1),String(count),'预约写入成功']);
const headers = ['试验批次','成功数','判定依据'];
const csv = '试验批次,成功数\n' + counts.map((count,index) => (index + 1) + ',' + count).join('\n');
const supplemental = { name:'辅助耗时.csv', caption:'辅助测试耗时', columns:['试验批次','响应耗时'], content:'试验批次,响应耗时\n1,123\n2,157' };
const extraFile = '第二轮实测.csv';
const survey = '满意度问卷分布';
const second = '第二轮批次通过数';
const roles = { writer:'独立写作模型', reviewer:'独立审阅模型', drawing:'独立绘图模型', default:'默认对话模型' };
const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 220"><rect width="600" height="220" fill="white"/><circle cx="210" cy="100" r="70" fill="#b4d4e7"/><circle cx="310" cy="100" r="70" fill="#eed0ad" opacity=".7"/><text x="160" y="110">时段</text><text x="320" y="110">资源</text></svg>';
const complete = result => ({ json:{ choices:[{ finish_reason:'stop',message:{ content:JSON.stringify(result) } }] } });
const requestErrors = [];
const stages = [];
let tableId, modelFigureId, secondId, surveyId, designId, resultId;
let uploadPlanCount = 0;

await installThesisTestAccount(context);
await context.route('**/__thesis_visual_qa_*/v1/chat/completions',async route => {
  try {
    const { model,messages } = route.request().postDataJSON();
    const prompt = messages[0].content, input = JSON.parse(messages[1].content);
    const type = prompt.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
    const send = result => route.fulfill(complete(result));
    stages.push(type);
    const role = type === 'DRAW_SVG' ? 'drawing' : type === 'INDEPENDENT_REVIEW' ? 'reviewer' : 'writer';
    assert.ok(route.request().url().includes(`/__thesis_visual_qa_${role}/v1/`),`${type} 应发送给 ${role}`);
    assert.equal(model,'thesis-fixture-' + role);
    if (type === 'DIRECTIONS') return send({ questions:[] });
    if (type === 'OUTLINE') return send({ sections:[
      { id:'design',title:'研究设计',role:'design',level:1 },
      { id:'results',title:'实测结果',role:'results',level:1 }
    ] });
    if (type === 'SECTION' && input.section.id === 'design') {
      assert.ok(!input.section.figures?.length);
      return send({ blocks:[
        { id:'design-p',type:'paragraph',text:'预约冲突同时取决于时段与资源。附加安排设有满意度调查。' },
        { id:'survey-note',type:'pending',category:'material',label:'学生满意度问卷',text:'上传真实问卷数据。',priority:'required',taskKey:'survey' },
        { id:'photo-note',type:'pending',category:'material',label:'现场实拍',text:'提交现场照片。',priority:'required',taskKey:'photo' },
        { id:'optional-note',type:'pending',category:'material',label:'补充访谈',text:'提供访谈记录。',priority:'optional' }
      ] });
    }
    if (type === 'SECTION' && input.section.role === 'abstract') return send(fixtureThesisAbstract(input.section));
    if (type === 'SECTION') return send({ blocks:[
      { id:'result-p',type:'paragraph',text:'第一轮记录已完成，首批通过 20 项。第二轮需要补充原始记录。' },
      { id:'tested',type:'table',caption:'预约操作测试记录',rows:[headers,...dataRows] },
      { id:'runs-note',type:'pending',category:'material',label:'第二轮执行记录',text:'上传第二轮各批次通过数。',priority:'required',taskKey:'second-batch' }
    ] });
    if (type === 'DRAFT_FIGURES') {
      assert.match(prompt,/Nature/);
      designId = input.anchors.find(block => block.text.startsWith('预约冲突')).id;
      resultId = input.anchors.find(block => block.text.startsWith('第一轮记录')).id;
      tableId = input.objects.find(block => block.caption === '预约操作测试记录').id;
      const datasetId = input.materials.find(item => item.name === supplemental.name).id;
      return send({ tables:[{ caption:supplemental.caption, after:tableId, datasetId, columns:supplemental.columns }], figures:[
        { kind:'diagram',caption:'时段与资源的约束关系',after:designId,design:true,fill:'两个相交区域，分别表示时段和资源' },
        { kind:'missing',medium:'image',caption:survey,after:designId,taskKey:'survey',missing:'提供实际问卷数据和结果图。' },
        { kind:'chart',caption:'各批次通过数量',after:tableId,tableId,x:headers[0],y:headers[1],yLabel:'成功数（项）',chartType:'line' },
        { kind:'missing',medium:'chart',caption:second,after:resultId,taskKey:'second-batch',missing:'提供第二轮的 CSV 批次通过数。' }
      ] });
    }
    if (type === 'DRAW_SVG') {
      assert.match(input.figurePurpose,/相交区域/);
      assert.match(input.excerpt,/预约冲突/);
      return send({ svg:drawing });
    }
    if (type === 'INDEPENDENT_REVIEW') {
      const target = input.blocks.find(block => block.text.includes('首批通过 20 项'));
      const source = input.materials.find(item => item.name === '批次记录.csv');
      assert.ok(target && source);
      return send({ findings:[{ targetId:target.id, quote:'首批通过 20 项', category:'evidence', issue:'首批通过数与记录不符。',
        recommendation:'以第一行的成功数修正。', sourceRefs:[{ id:source.id, unit:'row', start:1, column:'成功数', quote:'21' }] }] });
    }
    if (type === 'REVIEW_REVISION') {
      assert.equal(input.findings.length,1);
      const [finding] = input.findings;
      assert.equal(finding.quote,'首批通过 20 项');
      assert.equal(finding.sourceRefs[0].quote,'21');
      return send({ edits:[{ targetId:finding.targetId, replacement:'首批通过 21 项' }] });
    }
    if (type === 'CHANGE_PLAN' && input.closeout) {
      assert.equal(input.closeout.cancelled.length,1);
      assert.ok(input.closeout.references.includes(resultId));
      return send({ action:'review',destination:'manuscript',blockIds:[designId],
        closeoutImpact:'保留两轮预约测试。论文讨论范围缩至预约记录。',
        requirementImpact:'任务书要求说明满意度调查的执行情况。'
      });
    }
    if (type === 'CHANGE_PLAN') {
      uploadPlanCount++;
      const source = input.materials.find(item => item.name === extraFile);
      assert.ok(input.newMaterialIds.includes(source.id));
      assert.ok(input.pendingItems.some(item => item.taskKey === 'second-batch'));
      const figs = input.outline.objects;
      secondId = figs.find(item => item.caption === second).id;
      surveyId = figs.find(item => item.caption === survey).id;
      modelFigureId = figs.find(item => item.caption === '各批次通过数量').id;
      return send({ action:'review',destination:'manuscript',
        review:{ ids:[secondId] },blockIds:[resultId,tableId,modelFigureId],skillIds:['nature-figure'] });
    }
    assert.equal(type,'EDIT');
    const replace = (target,blocks) => ({ op:'replace',target,blocks });
    if (input.omitUnsupported) {
      const edits = input.targetSectionId === 'design'
        ? [replace(designId,'本研究核对预约中的时段与资源冲突。')]
        : [replace(resultId,'第二轮通过 31 项。结论适用于本研究的两轮预约测试。')];
      return send({ edits });
    }
    const source = input.materials.find(item => item.name === extraFile);
    if (!source) return send({ edits:[] });
    const related = input.reviewItems.find(item => item.code === 'placeholder');
    assert.ok(related);
    return send({
      reply:'已同步正文、表格和图。',
      resolvedPendingIds:[related.id],
      edits:[
        replace(resultId,'第二轮通过 31 项。附加问卷设计见 [[ref:' + surveyId + ']]。'),
        replace(tableId,[{ type:'table',caption:'预约操作测试记录',rows:[[headers[0],'累计成功数',headers[2]],...dataRows,['45','31','第二轮预约写入成功']] }]),
        replace(modelFigureId,[{ type:'figure',kind:'chart',caption:'各批次通过数量',tableId,x:headers[0],y:'累计成功数',chartType:'line',yLabel:'成功数（项）' }]),
        replace(secondId,[{ type:'figure',kind:'chart',caption:second,datasetId:source.id,x:headers[0],y:headers[1],chartType:'bar' }])
      ]
    });
  } catch (error) {
    requestErrors.push(error.message);
    await route.fulfill({ status:422,json:{ error:{ message:'Fixture error' } } });
  }
});

try {
  if (artifacts) await mkdir(artifacts,{ recursive:true });
  await page.goto(origin + '/#writing/thesis',{ waitUntil:'domcontentloaded' });
  const id = await page.evaluate(async ({ origin,csv,supplemental,roles }) => {
    const { createThesis } = await import('/thesis-document.js');
    const { prepareThesisMaterial } = await import('/thesis-materials.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    for (const [role,name] of Object.entries(roles)) {
      await saveConfiguredModel({ id:`thesis-visual-qa-${role}`, name, model:`thesis-fixture-${role}`, baseUrl:`${origin}/__thesis_visual_qa_${role}/v1` },'fixture-key');
    }
    const { material,upload } = await prepareThesisMaterial(new File([csv],'批次记录.csv'),'related');
    const evidence = await prepareThesisMaterial(new File([supplemental.content],supplemental.name),'related');
    const paper = createThesis({ title:'共享设备预约系统设计',student:'测试学生',researchScope:'off',requirements:'任务书要求说明满意度调查。' },[material,evidence.material]);
    await (await openThesisStore((await initTeam()).user.id)).save(paper,0,[upload,evidence.upload]);
    return paper.id;
  },{ origin,csv,supplemental,roles });
  const read = () => page.evaluate(async paperId => {
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    return (await (await openThesisStore((await initTeam()).user.id)).list()).find(record => record.paper.id === paperId).paper;
  },id);
  const getBlock = (paper,blockId) => paper.doc.content.find(node => node.attrs?.thesisId === blockId);
  const dialogue = () => page.getByRole('button',{ name:'论文协作',exact:true }).click();
  const manuscript = () => page.getByRole('button',{ name:'论文文稿',exact:true }).click();
  const modal = page.locator('dialog[open]');
  const openObjects = () => page.locator('[data-thesis-action="objects"]').click();
  const figures = page.locator('.thesis-widget-figure');
  const images = figures.locator('img');
  const table = page.locator('.thesis-widget-table').filter({ hasText:'预约操作测试记录' });
  const generatedTable = page.locator('.thesis-widget-table').filter({ hasText:supplemental.caption });

  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.locator('[data-thesis-action="configure"]').click();
  await page.getByText('毕业论文协作模型',{ exact:true }).waitFor();
  for (const role of ['writer','reviewer','drawing']) {
    await page.locator(`#settings-thesis-model-${role}`).selectOption(`thesis-visual-qa-${role}`);
  }
  await page.getByRole('button',{ name:'完成',exact:true }).click();
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('button',{ name:'生成初稿',exact:true }).click();
  await page.getByRole('button',{ name:'按现有资料生成',exact:true }).click();
  await page.getByText(/初稿已生成，共 4 个章节/).waitFor();
  await manuscript();
  await images.nth(1).waitFor();
  assert.equal(await figures.count(),4);
  assert.equal(await figures.locator('.thesis-figure-placeholder').count(),2);
  assert.match(await table.locator('figcaption [data-thesis-label]').innerText(),/^表\s+2-1\s+预约操作测试记录$/);
  assert.equal(await table.locator('tr').nth(1).locator('td').nth(1).evaluate(node => getComputedStyle(node).textAlign),'right');
  assert.match(await generatedTable.innerText(),/响应耗时[\s\S]*123[\s\S]*157/);
  assert.deepEqual(stages.filter(type => ['DIRECTIONS','OUTLINE','SECTION'].includes(type)),['DIRECTIONS','OUTLINE','SECTION','SECTION','SECTION','SECTION']);
  assert.ok(stages.indexOf('DRAFT_FIGURES') < stages.indexOf('DRAW_SVG') && stages.includes('DRAFT_FIGURES'));
  assert.ok(stages.indexOf('INDEPENDENT_REVIEW') < stages.indexOf('REVIEW_REVISION') && stages.includes('INDEPENDENT_REVIEW'));
  assert.match(await images.first().evaluate(async image => (await fetch(image.src)).text()),/<circle/);
  const initial = await read();
  assert.equal(initial.versions.length,1);
  assert.ok(JSON.stringify(getBlock(initial,resultId)).includes('首批通过 21 项'));
  assert.ok(initial.messages.some(message => message.role === 'assistant' && /独立审阅已完成.*已修订 1 项/.test(message.text)));
  await openObjects();
  await modal.getByText('首批通过数与记录不符。',{ exact:true }).waitFor();
  await page.keyboard.press('Escape');

  await dialogue();
  await page.locator('[data-thesis-files="chat"]').setInputFiles({
    name:extraFile,mimeType:'text/csv',buffer:Buffer.from('试验批次,成功数\n45,31\n46,27')
  });
  await page.getByRole('button',{ name:'发送',exact:true }).click();
  await page.getByText(/已保存文稿的核对结果/).filter({ hasText:'已关闭待办' }).waitFor();
  await manuscript();
  await images.nth(2).waitFor();
  const updated = await read();
  assert.equal(uploadPlanCount,1);
  assert.equal(updated.versions.length,2);
  assert.equal(updated.versions.at(0).label,'对话修改');
  assert.equal(getBlock(updated,secondId).attrs.datasetId,updated.materials.find(item => item.name === extraFile).id);
  assert.equal(getBlock(updated,modelFigureId).attrs.tableId,tableId);
  assert.equal(getBlock(updated,modelFigureId).attrs.y,'累计成功数');
  assert.ok(JSON.stringify(getBlock(updated,resultId)).includes('31'));
  assert.equal(await table.locator('tr').count(),counts.length + 2);
  const marks = await page.getByAltText('各批次通过数量',{ exact:true }).evaluate(async image => (await fetch(image.src)).text());
  assert.match(marks,/chart-y-axis-title/);
  assert.doesNotMatch(marks,/id="chart-heading"/);
  assert.equal(await figures.locator('.thesis-figure-placeholder').count(),1);

  await page.getByRole('button',{ name:'预览与导出',exact:true }).click();
  const iframe = modal.locator('[data-thesis-pdf]');
  await iframe.waitFor();
  const bodyPages = await page.evaluate(async src => {
    const module = await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
    module.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
    const job = module.getDocument({ data:new Uint8Array(await (await fetch(src)).arrayBuffer()),isEvalSupported:false });
    try {
      const pdf = await job.promise;
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) pages.push((await (await pdf.getPage(i)).getTextContent()).items.map(item => item.str).join(''));
      return pages;
    } finally { await job.destroy(); }
  },await iframe.getAttribute('src'));
  assert.ok(bodyPages.filter(text => text.includes('判定依据')).length >= 2,'PDF 长表应重复表头');
  assert.match(bodyPages.join(''),/各批次通过数量/);
  assert.ok(!bodyPages.join('').includes(survey));
  const download = async name => {
    const [file] = await Promise.all([page.waitForEvent('download'),modal.getByRole('button',{ name:'导出文件',exact:true }).click()]);
    if (artifacts) await file.saveAs(join(artifacts,name));
    return readFile(await file.path());
  };
  if (artifacts) await download('figures-and-tables.pdf');
  await modal.getByRole('radio',{ name:/Word 文档/ }).check();
  const word = unzipSync(await download('figures-and-tables.docx'));
  const xml = strFromU8(word['word/document.xml']);
  assert.match(xml,/<w:tblHeader\/>/);
  assert.match(xml,/<w:insideV w:val="nil"\/>/);
  assert.match(xml,/<w:jc w:val="right"\/>/);
  assert.match(xml,/辅助测试耗时/);
  assert.ok(/<w:t(?: [^>]*)?>157<\/w:t>/.test(xml),'生成的数据值应进入 Word 表格单元格');
  assert.equal(Object.keys(word).filter(name => name.startsWith('word/media/')).length,3);
  assert.ok(!xml.includes(survey));
  await page.keyboard.press('Escape');

  await openObjects();
  await modal.getByText('可选补充（1）',{ exact:true }).waitFor();
  await modal.getByRole('button',{ name:'查看收尾方案',exact:true }).click();
  assert.equal(await modal.getByRole('checkbox').count(),2);
  await modal.getByRole('checkbox',{ name:/学生满意度问卷|满意度问卷分布/ }).check();
  await modal.getByRole('button',{ name:'预览改动',exact:true }).click();
  await modal.getByText('任务书要求说明满意度调查的执行情况。',{ exact:true }).waitFor();
  const comparison = modal.locator('.thesis-closeout-comparison');
  await comparison.locator('summary').click();
  await comparison.getByText(/结论适用于本研究的两轮预约测试/).waitFor();
  assert.equal((await read()).revision,updated.revision);
  await modal.getByRole('button',{ name:'应用收尾方案',exact:true }).click();
  await modal.getByText('已取消（1）',{ exact:true }).waitFor();
  const closed = await read();
  assert.equal(closed.versions.length,3);
  assert.equal(closed.versions[0].label,'对话修改');
  assert.equal(closed.cancelledTasks[0].key,'material:request:survey');
  assert.equal(getBlock(closed,surveyId),undefined);
  assert.ok(!JSON.stringify(getBlock(closed,resultId)).includes(surveyId));
  assert.ok(closed.doc.content.some(node => node.attrs?.taskKey === 'photo'));
  await page.keyboard.press('Escape');

  await page.getByRole('button',{ name:'版本记录',exact:true }).click();
  await modal.getByRole('button',{ name:'恢复',exact:true }).first().click();
  await modal.waitFor({ state:'hidden' });
  const restored = await read();
  assert.equal(restored.cancelledTasks.length,0);
  assert.ok(getBlock(restored,surveyId));
  assert.deepEqual(requestErrors,[]);
  console.log('PASS 写作、示意图及独立审阅按角色分派，真实 CSV 建表，按原图位和表格补数据，Word/PDF、收尾预览与版本恢复');
} catch (error) {
  if (requestErrors.length) console.error('Fixture errors',requestErrors);
  console.error('Stages',stages);
  throw error;
} finally {
  await browser.close();
}

