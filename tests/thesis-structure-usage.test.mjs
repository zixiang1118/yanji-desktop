import test from 'node:test';
import assert from 'node:assert/strict';
import { addThesisSection, createThesis, thesisDocumentIndex, thesisHeading, thesisParagraph, thesisWordCount } from '../public/thesis-document.js';
import { planThesisDraft, thesisRequester } from '../public/thesis-generation.js';
import { thesisExportBlocks } from '../public/thesis-export.js';
import { addThesisUsage, thesisRequestContext, thesisRequestUsage } from '../public/thesis-usage.js';
import { fetchDeepSeekBalance } from '../public/model-balance.js';
import { estimateMessagesTokens } from '../public/context-meter.js';
import { thesisViews } from '../public/thesis-view.js';

const flatSections = [
  { id:'intro', title:'绪论', role:'introduction', level:1 },
  { id:'sources', title:'研究材料与方法', role:'methods', level:1 },
  { id:'analysis', title:'展览叙事策略', role:'results', level:1 },
  { id:'conclusion', title:'结语', role:'conclusion', level:1 }
];
const nestedSections = [
  ...flatSections.slice(0,3),
  { id:'comparison', title:'展陈空间分区的比较', role:'results', level:2 },
  { id:'route', title:'参观路径与叙事节奏', role:'results', level:3 },
  flatSections.at(-1)
];
const model = { id:'fixture', model:'test-model', baseUrl:'https://api.deepseek.com', contextWindow:16000 };

test('thesis activity shows and updates the total time separately from each step', t => {
  const startedAt = 1000;
  let now = startedAt + 917_000;
  t.mock.method(Date, 'now', () => now);
  const views = thesisViews(() => '');
  const step = { label:'正在写作…', state:'running', startedAt:now - 5000 };
  const trace = { startedAt, state:'running', steps:[step] };
  const running = views.activity(trace, {live:true});
  assert.match(running, /data-thesis-total-clock data-thesis-clock="1000" role="timer" aria-label="本轮用时" aria-live="off">用时 15m 17s/);
  assert.match(running, /data-thesis-clock="913000">5 秒/);

  const total = {dataset:{thesisClock:String(startedAt)}, hasAttribute:name => name === 'data-thesis-total-clock'};
  const currentStep = {dataset:{thesisClock:String(step.startedAt)}, hasAttribute:() => false};
  now += 2000;
  views.tickActivity({querySelectorAll:() => [total,currentStep]});
  assert.equal(total.textContent,'用时 15m 19s');
  assert.equal(currentStep.textContent,'7 秒');

  const finished = views.activity({...trace, state:'completed', endedAt:now, steps:[{...step, state:'completed', endedAt:now}]});
  assert.match(finished, /data-thesis-total-clock>用时 15m 19s/);
  assert.doesNotMatch(finished, /data-thesis-clock|role="timer"/);
});

test('full thesis planning rechecks a flat outline and keeps meaningful second and third levels', async () => {
  const paper = createThesis({ title:'地方博物馆展览叙事的研究', student:'验收用学生', requirements:'使用三级目录' });
  const calls = [];
  const plan = await planThesisDraft(paper, async (prompt, data) => {
    calls.push({prompt, data});
    return calls.length === 1
      ? { sections:flatSections, requiredDepth:3 }
      : { sections:nestedSections };
  });
  assert.equal(calls.length,2);
  assert.equal(calls[1].data.requiredDepth,3);
  assert.equal(calls[1].data.previousOutline.length,6);
  assert.deepEqual(plan.map(section => section.level),[1,1,1,1,1,2,3,1]);
});

test('a submitted template may explicitly specify a flat outline', async () => {
  const paper = createThesis({ title:'展览说明', student:'验收用学生', requirements:'只用一级标题' });
  let calls = 0;
  const plan = await planThesisDraft(paper, async () => {
    calls++;
    return { sections:flatSections, requiredDepth:1 };
  });
  assert.equal(calls,1);
  assert.ok(plan.every(section => section.level === 1));
});

test('chapter management inserts child headings inside the chosen subtree and exports their numbering', async () => {
  const paper = createThesis({ title:'文化研究', student:'验收用学生' });
  paper.doc.content = [
    thesisHeading(flatSections[0]),
    thesisParagraph('文稿内容'),
    thesisHeading(flatSections[3]),
    thesisHeading({ id:'refs', title:'参考文献', level:1, role:'other' })
  ];
  const subsection = addThesisSection(paper.doc,'研究对象','intro');
  const detail = addThesisSection(subsection.doc,'选择依据',subsection.id);
  const second = addThesisSection(detail.doc,'材料来源','intro');
  paper.doc = second.doc;
  const index = thesisDocumentIndex(paper.doc,paper.materials);
  assert.deepEqual(index.chapters.slice(0,5).map(chapter => [chapter.title,chapter.level,chapter.number]),[
    ['绪论',1,'1'],['研究对象',2,'1.1'],['选择依据',3,'1.1.1'],['材料来源',2,'1.2'],['结语',1,'2']
  ]);
  assert.throws(() => addThesisSection(second.doc,'超出三级',detail.id),/一级或二级/u);
  assert.throws(() => addThesisSection(second.doc,'参考文献的子节','refs'),/一级或二级/u);
  for (const format of ['docx','pdf']) {
    const blocks = await thesisExportBlocks(paper,format,() => null);
    const toc = blocks.filter(block => block.type === 'contents');
    assert.deepEqual(toc.slice(1,4).map(block => [block.level,block.text]),[
      [2,'1.1  研究对象'],[3,'1.1.1  选择依据'],[2,'1.2  材料来源']
    ]);
  }
});

test('live count includes Chinese characters and English words across formatting and line breaks', () => {
  const paper = createThesis({ title:'文化研究', student:'验收用学生' });
  const heading = level => thesisHeading({ id:'intro', title:'绪论', level, role:'introduction' });
  const paragraph = thesisParagraph('正文 paper draft 2026','body');
  paragraph.content.push({type:'hardBreak'},{type:'text',text:'second'});
  paper.doc.content = [heading(1), paragraph, {type:'thesisPending',attrs:{label:'资料待补',text:'请补充'}}];
  assert.equal(thesisWordCount(paper.doc),8);
  paragraph.content.push({type:'text',text:' 添加内容'});
  assert.equal(thesisWordCount(paper.doc),12);
});

test('writing records actual transport usage and leaves missing reports distinguishable from estimates', async () => {
  const records = [];
  const reported = { prompt_tokens:1024, completion_tokens:128, total_tokens:1152 };
  const ask = thesisRequester(model,'fixture-key',{
    onUsage(receipt) { records.push(receipt); },
    request({ onRequest, onMeta, messages, maxOutputTokens }) {
      onRequest({ messages, maxOutputTokens, model:model.model });
      onMeta({ usage:reported });
      return '{"ok":true}';
    }
  });
  assert.deepEqual(await ask('任务说明',{ instruction:'输入材料' }),{ok:true});
  const [{payload,usage,text}] = records;
  const context = thesisRequestContext(payload,model,usage);
  assert.deepEqual(context,{ model:model.model, input:1024, estimated:false, limit:16000, reserve:16000 - estimateMessagesTokens(payload.messages) - 512 });
  const actual = thesisRequestUsage(context,usage,text);
  const estimate = thesisRequestUsage(thesisRequestContext(payload,model),undefined,text);
  const unknown = thesisRequestUsage(context,undefined,'');
  assert.equal(actual.total,1152);
  assert.equal(estimate.estimated,1);
  assert.equal(unknown.unknown,1);
  assert.deepEqual(
    ['reported','estimated','unknown','requests'].map(key => addThesisUsage(addThesisUsage(actual,estimate),unknown)[key]),
    [1,1,1,3]
  );
});

test('the official balance request keeps exact currency and amount and refuses redirects', async () => {
  const balance = await fetchDeepSeekBalance('fixture-key',{fetchImpl: async (url,request) => {
    assert.equal(url,'https://api.deepseek.com/user/balance');
    assert.equal(request.headers.Authorization,'Bearer fixture-key');
    assert.equal(request.redirect,'error');
    assert.equal(request.credentials,'omit');
    return Response.json({is_available:true,balance_infos:[
      {currency:'CNY',total_balance:'12.50',topped_up_balance:'10.00'},
      {currency:'USD',total_balance:'0.20'},
      {currency:'BAD',total_balance:'123'}
    ]});
  }});
  assert.deepEqual(balance,{available:true,balances:[{currency:'CNY',amount:'12.50'},{currency:'USD',amount:'0.20'}]});
});
