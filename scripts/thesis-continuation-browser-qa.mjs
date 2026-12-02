import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { fixtureThesisAbstract, installThesisTestAccount } from './thesis-browser-qa-fixtures.mjs';

const origin = process.argv[2] || 'http://127.0.0.1:8794';
const browser = await chromium.launch({ channel:'msedge', headless:true });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(6000);
const requests = [];
const question = '4.4 评估实现\n所有模型共享同一份特征矩阵与划分。用训练集内的 5 折袋外预测构造元特征，测试集不参与拟合。\n这是我写的一部分论文，根据以上生成后续部分';
const editQuestion = '把评估实现和结论的措辞分别写得精炼些，保留研究结论。';
const answerQuestion = '先判断评估方案会不会有数据泄漏，我想听建议。';
const regenerateQuestion = '想换个写法，整篇从头起草一版，这次以泛化验证为主线。';
const labelContext = '我下一条发的是一个按钮文案，帮我换个说法，只在聊天里给我。';
const labelText = '重新生成初稿';
const excerptQuestion = '候选模型在训练集内交叉验证。帮我沿着原文补一句关于测试集隔离的话，发我看看。';
const replaceQuote = '文稿里「已有正文：用训练集构造元特征。」这句说得不够清楚。请换成明确写出折外预测的表述，放回原处。';
const bibliographyQuestion = '这是我写的评估实现部分，训练集的折外预测用于做模型融合。请根据以上内容续写后续部分到论文文稿。';
const bodyEndQuestion = '正文目前写到评估实现。请在正文末尾加一节说明评估结果还有哪些待补。';
let failDiscussion = false;
let repairAnchor = false;
const continuation = after => ({ after, sections:[{ title:'评估结果', role:'results', level:2 },{ title:'结果讨论', role:'discussion', level:2 }] });
const reply = (value, finish = 'stop') => ({
  json:{ choices:[{ finish_reason:finish, message:{ role:'assistant', content:JSON.stringify(value) } }] }
});

await installThesisTestAccount(context);
await context.route('**/__continuation_test/v1/chat/completions', route => {
  const { messages } = route.request().postDataJSON();
  const prompt = messages[0].content;
  const data = JSON.parse(messages[1].content);
  const type = prompt.match(/\[YANJI_THESIS_([A-Z_]+)\]/)?.[1];
  requests.push({ type, data });
  if (type === 'CHANGE_PLAN') {
    if (data.question === labelContext) return route.fulfill(reply({ action:'answer', reply:'可以，把按钮文案发给我。' }));
    if (data.question === labelText) {
      assert.ok(data.history.some(message => message.text === labelContext));
      return route.fulfill(reply({ action:'polish', destination:'reply', role:'other' }));
    }
    if (data.question === excerptQuestion) return route.fulfill(reply({ action:'continue', destination:'reply', role:'methods' }));
    if (data.question === replaceQuote) return route.fulfill(reply({
      action:'revise', ...(prompt.includes('请根据上下文明确设置 destination') ? { destination:'manuscript' } : {}),
      targets:['evaluation'], blockIds:['manual']
    }));
    if (data.question === editQuestion) return route.fulfill(reply({ action:'polish', destination:'manuscript', targets:['评估实现','conclusion'] }));
    if (data.question === answerQuestion) return route.fulfill(reply({ action:'answer', targets:['evaluation'], reply:'建议确认特征处理仅在训练折拟合。' }));
    if (data.question === regenerateQuestion) return route.fulfill(reply({ action:'regenerate', destination:'manuscript' }));
    if (data.question === bibliographyQuestion) return route.fulfill(reply({
      action:'continue', destination:'manuscript', continuation:{ after:'', sections:[
        { title:'实验结果与分析', role:'results', level:1 },
        { title:'泛化边界讨论', role:'discussion', level:1 },
        { title:'结论', role:'conclusion', level:1 }
      ] }
    }));
    if (data.question === bodyEndQuestion) return route.fulfill(reply({
      action:'continue', destination:'manuscript', continuation:{ after:'refs', sections:[{ title:'结果待补项', role:'results', level:1 }] }
    }));
    return route.fulfill(reply(prompt.includes('continuation')
      ? { action:'continue', destination:'manuscript', continuation:continuation(repairAnchor ? 'incorrect-id' : 'evaluation') }
      : { action:'revise', destination:'manuscript', targets:['evaluation'] }));
  }
  if (type === 'EXCERPT') {
    const text = data.question === labelText ? '从头起草新版本' : '测试集仅用于最终性能评估，不参与模型拟合。';
    return route.fulfill(reply({ reply:text }));
  }
  if (type === 'CONTINUATION_PLAN') {
    if (data.question === bibliographyQuestion) {
      assert.ok(data.chapters.every(chapter => chapter.id !== 'refs'));
      return route.fulfill(reply({ after:'evaluation', sections:['results','discussion','conclusion'].map(existingId => ({ existingId })) }));
    }
    if (data.question === bodyEndQuestion) {
      assert.deepEqual(data.chapters.map(chapter => chapter.id), ['method','evaluation']);
      return route.fulfill(reply({ after:'', atBodyEnd:true, sections:[{ title:'结果待补项', role:'results', level:1 }] }));
    }
    return route.fulfill(reply(continuation('evaluation')));
  }
  if (type === 'EDIT') {
    if (data.question === replaceQuote) {
      assert.deepEqual(data.blocks.map(block => block.id), ['manual']);
      return route.fulfill(reply({ reply:'已替换所引原句。', edits:[
        { op:'replace', target:'manual', blocks:[{ id:'rewrite', type:'paragraph', text:'训练集内的折外预测用于构造元特征。' }] }
      ] }));
    }
    if (data.question !== editQuestion) return route.fulfill(reply({ partial:true }, 'length'));
    const target = data.targetSectionId === 'evaluation' ? 'manual' : 'conclusion-text';
    assert.ok(data.blocks.every(block => block.chapter === data.targetSectionId));
    return route.fulfill(reply({ edits:[{ op:'replace', target, blocks:[{ id:'rewrite', type:'paragraph', text:'精炼后的' + data.targetSectionId }] }] }));
  }
  if (type === 'DIRECTIONS') return route.fulfill(reply({ questions:[] }));
  if (type === 'OUTLINE') return route.fulfill(reply({ sections:[{ id:'fresh', title:'泛化验证', role:'results', level:1 }] }));
  if (type === 'DRAFT_FIGURES') return route.fulfill(reply({ figures:[] }));
  if (type === 'INDEPENDENT_REVIEW') return route.fulfill(reply({ findings:[] }));
  if (type === 'SECTION') {
    if (data.section.role === 'abstract') return route.fulfill(reply(fixtureThesisAbstract(data.section)));
    if (failDiscussion && data.section.role === 'discussion') return route.fulfill(reply({ blocks:[{ id:'unfinished' }] }, 'length'));
    const text = data.section.role === 'results' ? '目前缺少测试集实测指标，补入后再比较各模型。' : '讨论应结合测试集指标，分析跨样本泛化表现。';
    return route.fulfill(reply({ blocks:[{ id:'p', type:'paragraph', text }] }));
  }
  throw Error('Unexpected model request: ' + type);
});

async function openPaper(id) {
  await page.goto(origin + '/#writing/thesis/' + id + '/dialogue');
  await page.reload({ waitUntil:'domcontentloaded' });
  await page.getByRole('textbox', { name:'论文协作消息' }).waitFor();
}

async function send(text) {
  await page.getByRole('textbox', { name:'论文协作消息' }).fill(text);
  await page.getByRole('button', { name:'发送', exact:true }).click();
}

const answers = page.locator('.thesis-message:not(.is-user) .thesis-message-text');
const readPaper = id => page.evaluate(async paperId => {
  const { openThesisStore } = await import('/thesis-store.js');
  const { initTeam } = await import('/team-client.js');
  const store = await openThesisStore((await initTeam()).user.id);
  return (await store.list()).find(record => record.paper.id === paperId).paper;
}, id);

try {
  await page.goto(origin + '/#writing/thesis', { waitUntil:'domcontentloaded' });
  const { id, retryId, bibliographyId, bodyEndId } = await page.evaluate(async base => {
    const { createThesis, thesisHeading, thesisParagraph } = await import('/thesis-document.js');
    const { openThesisStore } = await import('/thesis-store.js');
    const { initTeam } = await import('/team-client.js');
    const { saveConfiguredModel } = await import('/model-store.js');
    await saveConfiguredModel({ id:'continuation-test', name:'续写验收模型', model:'continuation-test', baseUrl:base + '/__continuation_test/v1' }, 'fixture-key');
    const paper = createThesis({ title:'模型评估研究', student:'测试学生', researchScope:'off' });
    const outline = [
      { id:'method', title:'评估方案', role:'methods', level:1, numbered:true },
      { id:'evaluation', title:'评估实现', role:'methods', level:2, numbered:true },
      { id:'conclusion', title:'结论', role:'conclusion', level:1, numbered:true }
    ];
    paper.stage = 'generated';
    paper.outline = outline;
    paper.drafted = outline.map(section => section.id);
    paper.doc = { type:'doc', content:[
      thesisHeading(outline[0]), thesisHeading(outline[1]), thesisParagraph('已有正文：用训练集构造元特征。', 'manual'),
      thesisParagraph('同节其他论述保持原样。', 'manual-neighbor'),
      thesisHeading(outline[2]), thesisParagraph('已手动编辑的结论。', 'conclusion-text')
    ] };
    const store = await openThesisStore((await initTeam()).user.id);
    await store.save(paper, 0);
    const retryId = crypto.randomUUID();
    await store.save({ ...paper, id:retryId }, 0);
    const bibliographyId = crypto.randomUUID();
    const completedOutline = [
      ...outline.slice(0, 2),
      { id:'results', title:'实验与结果分析', role:'results', level:1, numbered:true },
      { id:'discussion', title:'泛化边界分析', role:'discussion', level:1, numbered:true },
      outline[2],
      { id:'refs', title:'参考文献', role:'other', level:1, numbered:true }
    ];
    await store.save({ ...paper, id:bibliographyId, outline:completedOutline, doc:{ type:'doc', content:completedOutline.flatMap(section => [
      thesisHeading(section), thesisParagraph('已有' + section.title + '正文。', section.id + '-text')
    ]) } }, 0);
    const bodyEndId = crypto.randomUUID();
    const appendableOutline = [...outline.slice(0, 2), completedOutline.at(-1),
      { id:'appendix', title:'附录 A 数据字典', role:'other', level:1, numbered:false }];
    await store.save({ ...paper, id:bodyEndId, outline:appendableOutline, doc:{ type:'doc', content:appendableOutline.flatMap(section => [
      thesisHeading(section), thesisParagraph('已有' + section.title + '正文。', section.id + '-text')
    ]) } }, 0);
    return { id:paper.id, retryId, bibliographyId, bodyEndId };
  }, origin);
  await openPaper(id);
  const original = await readPaper(id);
  await send(labelContext);
  await answers.filter({ hasText:'可以，把按钮文案发给我。' }).waitFor();
  const nextModelRequest = page.waitForRequest(request => request.url().includes('/__continuation_test/v1/chat/completions'));
  await send(labelText);
  assert.match((await nextModelRequest).postDataJSON().messages[0].content, /\[YANJI_THESIS_CHANGE_PLAN\]/, '忽略上一轮指示，把当作素材的按钮文案快捷分流成了整篇重生成');
  await answers.filter({ hasText:'从头起草新版本' }).waitFor();
  await send(excerptQuestion);
  await answers.filter({ hasText:'测试集仅用于最终性能评估，不参与模型拟合。' }).waitFor();
  assert.deepEqual((await readPaper(id)).doc, original.doc);
  console.log('PASS 同样的短句能按上下文当作素材，贴原文续写可以只回到对话');

  await send(question);
  await answers.nth(3).waitFor();
  const response = await answers.last().innerText();
  assert.doesNotMatch(response, /本次没有生成完整内容/, '续写误走整批文稿修改，执行结束仍未写入：' + response);
  await page.getByRole('button', { name:'论文文稿', exact:true }).click();
  const editor = page.locator('.thesis-prose');
  await editor.waitFor();
  assert.deepEqual(await editor.locator('h1,h2').allTextContents(), ['评估方案', '评估实现', '评估结果', '结果讨论', '结论']);
  assert.match(await editor.innerText(), /已有正文：用训练集构造元特征/);
  assert.match(await editor.innerText(), /已手动编辑的结论/);
  assert.ok(requests.filter(request => request.type === 'SECTION').every(request => request.data.request === question));
  assert.equal(requests.filter(request => request.type === 'SECTION').length, 2);
  assert.match(requests.filter(request => request.type === 'SECTION')[0].data.previousDraft, /已有正文/);
  assert.doesNotMatch(requests.filter(request => request.type === 'SECTION')[0].data.previousDraft, /已手动编辑的结论/);
  console.log('PASS 贴评估实现要求续写，按节写到对应位置并保留原正文');

  await page.getByRole('button', { name:'论文协作', exact:true }).click();
  await send(replaceQuote);
  await answers.filter({ hasText:'已替换所引原句。' }).waitFor();
  assert.equal(requests.filter(request => request.type === 'CHANGE_PLAN' && request.data.question === replaceQuote).length, 2);
  const quoted = (await readPaper(id)).doc.content;
  assert.equal(quoted.find(node => node.attrs.thesisId === 'manual').content[0].text, '训练集内的折外预测用于构造元特征。');
  assert.equal(quoted.find(node => node.attrs.thesisId === 'manual-neighbor').content[0].text, '同节其他论述保持原样。');
  console.log('PASS 指向文稿原句时精确写回，保留邻近段落');

  await openPaper(retryId);
  failDiscussion = true;
  repairAnchor = true;
  await send(question);
  await answers.filter({ hasText:'已写入 1/2 个小节' }).waitFor();
  let paper = await readPaper(retryId);
  assert.equal(paper.pendingContinuation.completed, 1);
  assert.equal(requests.filter(request => request.type === 'CONTINUATION_PLAN').length, 1);
  assert.ok(JSON.stringify(paper.doc).includes('评估结果'));
  assert.ok(!JSON.stringify(paper.doc).includes('结果讨论'));
  await openPaper(retryId);
  failDiscussion = false;
  const beforeRetry = requests.length;
  await page.getByRole('button', { name:'接着写', exact:true }).click();
  await answers.filter({ hasText:'已续写并保存 2 个小节' }).waitFor();
  assert.deepEqual(requests.slice(beforeRetry).map(request => [request.type, request.data.section.title]), [['SECTION','结果讨论']]);
  paper = await readPaper(retryId);
  assert.equal(paper.pendingContinuation, null);
  assert.equal(paper.doc.content.filter(node => node.type === 'heading' && node.content?.[0].text === '评估结果').length, 1);
  console.log('PASS 第二节输出不完整时保留已写正文，刷新后重试仅写待完成部分');

  await send(editQuestion);
  await answers.filter({ hasText:'已整理「评估实现」、「结论」的修改' }).waitFor();
  const edits = requests.filter(request => request.type === 'EDIT' && request.data.question === editQuestion);
  assert.deepEqual(edits.map(request => request.data.targetSectionId), ['evaluation','conclusion']);
  const edited = await readPaper(retryId);
  for (const id of ['evaluation','conclusion']) assert.ok(JSON.stringify(edited.doc).includes('精炼后的' + id));
  await send(answerQuestion);
  await answers.filter({ hasText:'建议确认特征处理仅在训练折拟合' }).waitFor();
  assert.deepEqual((await readPaper(retryId)).doc, edited.doc);
  console.log('PASS 润色只处理目标章节，只问建议时保留文稿');

  await send(regenerateQuestion);
  await page.getByRole('button', { name:'按现有资料生成', exact:true }).click();
  await answers.filter({ hasText:'初稿已重新生成并保存' }).waitFor();
  assert.deepEqual((await readPaper(retryId)).doc.content.filter(node => node.type === 'heading').map(node => node.content[0].text), ['摘要','Abstract','泛化验证']);
  console.log('PASS 自然表达的整篇重写进入方向确认和原有重生成流程');

  await openPaper(bibliographyId);
  const before = (await readPaper(bibliographyId)).doc.content;
  await send(bibliographyQuestion);
  await answers.filter({ hasText:'已续写并保存 3 个小节' }).waitFor();
  const saved = await readPaper(bibliographyId);
  const after = saved.doc.content;
  const titles = nodes => nodes.filter(node => node.type === 'heading').map(node => node.content[0].text);
  assert.deepEqual(titles(after), titles(before), '已有结果、讨论、结论应在原位续写，不能在参考文献之后新增同职责的章节');
  assert.deepEqual(after.slice(-2), before.slice(-2), '手动维护的参考文献块应完整保留在正文续写之后');
  for (const id of ['results','discussion','conclusion']) {
    const heading = after.findIndex(node => node.attrs.thesisId === id);
    assert.deepEqual(after.slice(heading, heading + 3).map(node => node.attrs.thesisId), [id, id + '-text', id + '-p']);
  }
  assert.ok(saved.versions.some(version => version.label === '编辑修改' && JSON.stringify(version.doc.content) === JSON.stringify(before)));
  const sectionCalls = requests.filter(request => request.type === 'SECTION' && request.data.request === bibliographyQuestion);
  assert.deepEqual(sectionCalls.map(request => request.data.section.id), ['results','discussion','conclusion']);
  assert.ok(sectionCalls.every(request => request.data.section.existing));
  assert.ok(sectionCalls.every(request => !request.data.previousDraft.includes('已有参考文献正文')));
  console.log('PASS 已有同职责章节时写回原位，手动参考文献完整保留在后');

  await openPaper(bodyEndId);
  const originalTail = (await readPaper(bodyEndId)).doc.content.slice(-4);
  await send(bodyEndQuestion);
  await answers.filter({ hasText:'已续写并保存 1 个小节' }).waitFor();
  const extended = (await readPaper(bodyEndId)).doc.content;
  assert.deepEqual(titles(extended), ['评估方案', '评估实现', '结果待补项', '参考文献', '附录 A 数据字典']);
  assert.deepEqual(extended.slice(-4), originalTail);
  console.log('PASS 模型把参考文献当作插入点时重新定位，并在正文末尾续写');
} finally {
  await browser.close();
}
