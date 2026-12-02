import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQuickDraftRequirements, quickDraftIsCurrent, quickDraftProject, quickDraftSections, runAcademicQuickDraft,
} from '../public/academic-quick-draft.js';
import {createWritingProject, reviseWritingSection, safeWritingProject, setWritingSources, updateWritingProject, writingProjectText} from '../public/writing-workflow.js';

const connection = {model:{baseUrl:'https://fixture.invalid/v1',model:'fixture'},apiKey:'test-key'};
const method = {id:'method-test',kind:'method',title:'实际方法',text:'样本按预设流程测量，全部研究对象 n=24。'};
const result = {id:'result-test',kind:'result',title:'实际数据',text:'结果分析集 n=24，观察到准确率为 83.5%。'};
const literature = {id:'source-test',kind:'literature',title:'参考文献',text:'重复测试是用于提高可重复性的常用策略。'};
const original = {id:'generic',name:'通用模板',articleType:'原创研究论文',requirements:'通用原创研究论文结构。'};

function paperWith(sources = [method,result,literature]) {
  const paper = createWritingProject({title:'数据驱动的实验比较',topic:'比较不同的设置',academic:{template:original}});
  setWritingSources(paper,sources);
  return paper;
}

function modelFixture(callLog,{plan,section} = {}) {
  return async ({messages}) => {
    const marker = messages[0].content.split('\n')[0];
    const part = marker.match(/QUICK_SECTION:([^\]]+)/)?.[1] || (marker.includes('PLAN') ? 'plan' : 'audit');
    callLog.push(part);
    if (part === 'plan') return JSON.stringify(plan || {
      question:'设置与准确率存在何种关系？',outline:{},conflicts:[],
      evidence:[['methods',method],['results',result],['literature',literature]]
        .map(([kind,source]) => ({kind,sourceId:source.id,quote:source.text})),
    });
    if (part === 'audit') return '{"issues":[]}';
    return section?.(part) || (part === 'results' ? '观察到准确率为 83.5%，分析集 n=24。无依据的 p=0.01。'
      : part === 'introduction' ? `重复测试可以检验可重复性。[来源:${literature.id}｜${literature.text}] [来源:unknown｜捏造引文]`
      : '围绕研究问题撰写本章，说明样本测量和分析依据。');
  };
}

test('quick draft recognizes explicit language, body length, structured abstract and maximum abstract length', () => {
  const requirements = parseQuickDraftRequirements('英文，正文约 6,000 词，摘要不超过 250 词，结构式摘要，结果与讨论分开');
  assert.equal(requirements.language,'English');
  assert.deepEqual(requirements.bodyLength,{value:6_000,unit:'words',relation:'approx'});
  assert.deepEqual(requirements.abstractLimit,{value:250,unit:'words',relation:'max'});
  assert.equal(requirements.abstractStructured,true);
  assert.equal(requirements.separateResultsDiscussion,true);
  assert.equal(parseQuickDraftRequirements('英文',{language:'中文'}).language,'中文');
});

test('full quick draft preserves author text, runs abstract last and checks source-backed statements', async () => {
  const paper = paperWith(), calls = [];
  reviseWritingSection(paper,'introduction','作者的引言需要保留。');
  const snapshot = structuredClone(paper);
  const draft = await runAcademicQuickDraft(paper,{...connection,request:modelFixture(calls),
    requirements:parseQuickDraftRequirements('中文原创研究论文，正文约 1000 字，摘要不超过 250 字')});
  assert.deepEqual(calls,['plan','methods','results','introduction','discussion','conclusion','abstract','audit']);
  assert.deepEqual(paper,snapshot);
  assert.equal(draft.complete,true);
  assert.equal(draft.facts.methods[0].paragraph,1);
  assert.equal(draft.facts.hasResults,true);
  assert.match(draft.chapters.results.text,/83\.5%/);
  assert.doesNotMatch(draft.chapters.results.text,/p=0\.01/);
  assert.match(draft.chapters.results.text,/待核实/);
  assert.match(draft.chapters.introduction.text,/来源:source-test/);
  assert.doesNotMatch(draft.chapters.introduction.text,/来源:unknown/);
  assert.ok(draft.checks.some(check => check.status === 'warning' && /正文.*1000/.test(check.message)));
  assert.ok(draft.checks.some(check => check.status === 'pass' && check.sectionId === 'abstract' && /摘要 21 字/.test(check.message)));
  const exported = writingProjectText(quickDraftProject(paper,draft));
  assert.match(exported,/参考文献/);
  assert.match(exported,/## 摘要[\s\S]+## 引言[\s\S]+## 方法/);
  assert.doesNotMatch(exported,/作者的引言需要保留/);
});

test('restarting an interrupted run uses stored facts and continues at the first unfinished chapter', async () => {
  const paper = paperWith(), firstCalls = [], remainingCalls = [], controller = new AbortController();
  let checkpoint;
  await assert.rejects(runAcademicQuickDraft(paper,{...connection,request:modelFixture(firstCalls),signal:controller.signal,
    onProgress(draft) {
      checkpoint = draft;
      if (draft.chapters.methods) controller.abort();
    }}),{name:'AbortError'});
  assert.deepEqual(firstCalls,['plan','methods']);
  assert.equal(checkpoint.chapters.methods.status,'ready');
  const resumed = await runAcademicQuickDraft(paper,{...connection,request:modelFixture(remainingCalls),checkpoint});
  assert.deepEqual(remainingCalls,['results','introduction','discussion','conclusion','abstract','audit']);
  assert.deepEqual(resumed.chapters.methods,checkpoint.chapters.methods);
  reviseWritingSection(paper,'introduction','之后更新过的正文');
  assert.equal(quickDraftIsCurrent(paper,resumed),true);
  updateWritingProject(paper,{brief:{methods:'新填入的事实已更新。'}});
  assert.equal(quickDraftIsCurrent(paper,resumed),false);
  assert.throws(() => quickDraftProject(paper,resumed),/已经改变/);
});

test('an interrupted streamed chapter is missing from the export checkpoint and can be retried', async () => {
  const paper = paperWith(), calls = [];
  let checkpoint;
  const complete = modelFixture(calls);
  await assert.rejects(runAcademicQuickDraft(paper,{...connection,request:async options => {
    if (options.messages[0].content.startsWith('[YANJI_ACADEMIC_QUICK_SECTION:results]')) {
      options.onText?.('模型还没写完的试探性结果。');
      throw Error('连接中断');
    }
    return complete(options);
  },onProgress:draft => {checkpoint = draft;}}),/连接中断/);
  assert.equal(checkpoint.chapters.methods.status,'ready');
  assert.equal(checkpoint.chapters.results,undefined);
  assert.doesNotMatch(writingProjectText(quickDraftProject(paper,checkpoint)),/试探性结果/);
});

test('draft length audit uses English words rather than characters', async () => {
  const calls = [];
  const draft = await runAcademicQuickDraft(paperWith(),{...connection,request:modelFixture(calls,{section:() => 'This short draft contains six words.'}),
    requirements:parseQuickDraftRequirements('英文，正文约 30 词，摘要不超过 5 词')});
  assert.ok(draft.checks.some(check => check.status === 'pass' && /正文 30 词/.test(check.message)));
  assert.ok(draft.checks.some(check => check.status === 'warning' && /摘要 6 词/.test(check.message)));
});

test('sparse draft cannot establish findings from literature or nonexistent experimental quotes', async () => {
  const pending = {id:'pending-test',kind:'experiment',title:'记录',text:'实际实验尚未开展，所有实验结果待补充。'};
  const paper = paperWith([result,literature,pending]), calls = [];
  const draft = await runAcademicQuickDraft(paper,{...connection,request:modelFixture(calls,{plan:{question:'Does this work?',outline:{},
    evidence:[{kind:'results',sourceId:literature.id,quote:literature.text},{kind:'results',sourceId:pending.id,quote:pending.text},
      {kind:'results',sourceId:result.id,quote:'实际不存在并且不能核对的结果文字。'}]}})});
  assert.equal(draft.facts.hasResults,false);
  assert.deepEqual(calls,['plan','methods','introduction','discussion','conclusion','abstract','audit']);
  assert.equal(draft.chapters.results.status,'missing');
  assert.equal(draft.chapters.results.text,'');
  for (const id of ['discussion','conclusion','abstract']) assert.equal(draft.chapters[id].status,'ready');
  assert.match(draft.chapters.methods.text,/拟议方法/);
  assert.match(draft.chapters.abstract.text,/待补充/);
  assert.match(draft.chapters.conclusion.text,/待补充/);
  assert.match(writingProjectText(quickDraftProject(paper,draft)),/## 结果\n\n\[待补充/);
});

test('retrieved literature survives pause and restore, grounds prose and exports its citation as literature', async () => {
  const paper = paperWith([method]), signal = new AbortController();
  const remote = {id:'LIT-open',kind:'literature',title:'An Open Article',locator:'公开摘要',
    url:'https://fixture.invalid/article',text:'Repeated evaluation supports assessing the reproducibility of a comparison.'};
  const lookup = [], phases = [];
  const researchLiterature = async (paperInput,{model,apiKey,signal:researchSignal,onProgress}) => {
    assert.equal(paperInput,paper);
    assert.equal(model,connection.model);
    assert.equal(apiKey,connection.apiKey);
    assert.equal(researchSignal,signal.signal);
    onProgress('downloading');
    lookup.push(paperInput.title);
    return {status:'success',sources:[remote]};
  };
  let interrupted;
  await assert.rejects(runAcademicQuickDraft(paper,{...connection,researchLiterature,signal:signal.signal,
    request:() => assert.fail('paper planning should wait until the literature checkpoint is saved'),
    onProgress(draft,{phase,detail}) {
      phases.push(detail || phase);
      if (detail === 'literature-complete') {interrupted = draft; signal.abort();}
    }}),{name:'AbortError'});
  assert.deepEqual(phases.slice(0,3),['searching','downloading','literature-complete']);
  assert.equal(lookup.length,1);
  updateWritingProject(paper,{academic:{quickDraft:{input:{text:'',language:'中文'},checkpoint:interrupted}}});
  const restored = safeWritingProject(paper), calls = [];
  const fixture = modelFixture(calls,{plan:{question:'如何检验比较结果的可复现性？',outline:{},evidence:[
    {kind:'methods',sourceId:method.id,quote:method.text},
    {kind:'results',sourceId:remote.id,quote:remote.text}, // the checker must not promote a literature passage to an author result
  ]},section(id) {
    if (id === 'discussion') return `既有研究指出，重复评估可用于检查比较结果的可复现性。[来源:${remote.id}｜${remote.text}] 本研究将据此检验结果的稳定性。`;
    if (id === 'conclusion') return '本稿讨论在固定流程中比较不同设置的可行性。';
    if (id === 'abstract') return '本研究探讨控制实验设置时结果是否具有可复现性。';
  }});
  const draft = await runAcademicQuickDraft(restored,{...connection,checkpoint:restored.academic.quickDraft.checkpoint,
    researchLiterature:() => assert.fail('completed literature search must not repeat'),request:async options => {
      if (options.messages[0].content.startsWith('[YANJI_ACADEMIC_QUICK_PLAN]')) {
        const entry = JSON.parse(options.messages[1].content).sources.find(source => source.id === remote.id);
        assert.equal(entry.text,remote.text);
        assert.equal(entry.locator,remote.locator);
      }
      return fixture(options);
    }});
  assert.deepEqual(restored.sources.map(({id}) => id),[method.id]);
  assert.equal(quickDraftIsCurrent(restored,draft),true);
  assert.equal(draft.facts.hasResults,false);
  assert.equal(draft.facts.literature[0].sourceId,remote.id);
  assert.deepEqual(calls,['plan','methods','introduction','discussion','conclusion','abstract','audit']);
  assert.equal(draft.chapters.results.status,'missing');
  assert.match(draft.chapters.abstract.text,/可复现性[\s\S]*待补充/);
  assert.match(draft.chapters.discussion.text,/来源:LIT-open/);
  const exported = writingProjectText(quickDraftProject(restored,draft));
  assert.match(exported,/既有研究指出[\s\S]*An Open Article/);
  assert.match(exported,/https:\/\/fixture\.invalid\/article/);
});

test('a literature outage leaves a trace and quick drafting still completes from supplied sources', async () => {
  const draft = await runAcademicQuickDraft(paperWith(),{...connection,request:modelFixture([]),
    researchLiterature:async () => {throw Error('fixture network unavailable');}});
  assert.equal(draft.complete,true);
  assert.equal(draft.facts.hasResults,true);
  assert.deepEqual(draft.supplementalSources,[]);
  assert.ok(draft.checks.some(({message}) => /未能完成外部文献检索/.test(message)));
});

test('a combined results and discussion section keeps sourced analysis while holding the original results', async () => {
  const paper = paperWith([method,literature]), calls = [];
  const request = modelFixture(calls,{plan:{sections:[
    {id:'results-context',label:'结果与讨论',role:'results'}, {id:'closing',label:'结论',role:'conclusion'},
  ],evidence:[{kind:'literature',sourceId:literature.id,quote:literature.text}]},section(id) {
    if (id === 'results-context') return `已有研究建议重复测试。[来源:${literature.id}｜${literature.text}]`;
  }});
  const draft = await runAcademicQuickDraft(paper,{...connection,request});
  assert.equal(draft.facts.hasResults,false);
  assert.deepEqual(calls,['plan','results-context','closing','audit']);
  assert.equal(draft.chapters['results-context'].status,'ready');
  assert.match(draft.chapters['results-context'].text,/^\[待补充：已核实的研究结果[^\]]*\][\s\S]*\[来源:source-test/);
});

test('different author sample counts defer the dependent sections and retain both source locations', async () => {
  const unmatched = {...result,text:'结果分析集 n=20，观察到准确率为 83.5%。'};
  const calls = [];
  const draft = await runAcademicQuickDraft(paperWith([method,unmatched]),{...connection,request:modelFixture(calls,{plan:{outline:{},
    evidence:[{kind:'methods',sourceId:method.id,quote:method.text},
      {kind:'results',sourceId:unmatched.id,quote:unmatched.text}]}})});
  assert.equal(draft.facts.hasResults,false);
  assert.equal(draft.chapters.results.status,'missing');
  const conflict = draft.checks.find(check => check.evidence?.length === 2);
  assert.deepEqual(conflict.evidence.map(item => item.sourceId),[method.id,result.id]);
  assert.match(conflict.message,/24.*20/);
});

function lengthStop(partialText = '{"evidence":[') {
  const error = Error('model ended with finish_reason=length');
  return Object.assign(error,{name:'ModelTruncatedError',finishReason:'length',partialText});
}

const otherReferences = [
  {id:'ref-2',kind:'literature',title:'第二份资料.pdf',text:'跨条件对照有助于判断测量结果能否重复。'},
  {id:'ref-3',kind:'literature',title:'第三份资料.pdf',text:'测试过程应保留完整记录以便核对样本选择和分析。'},
];

test('length-truncated DeepSeek plan uses one compact retry and retains only verified literature evidence', async () => {
  const paper = paperWith([literature,...otherReferences]);
  const calls = [], plans = [], details = [];
  const safePlan = {question:'如何验证方法的复现性？',outline:{},evidence:[]};
  const other = modelFixture(calls,{plan:safePlan});
  const official = {model:{baseUrl:'https://api.deepseek.com/v1',model:'deepseek-flash',reasoningEffort:'high'},apiKey:'test-key'};
  const draft = await runAcademicQuickDraft(paper,{...official,onProgress:(_,event) => details.push(event.detail),request:async options => {
    if (!options.messages[0].content.startsWith('[YANJI_ACADEMIC_QUICK_PLAN]')) return other(options);
    const payload = JSON.parse(options.messages[1].content);
    plans.push({payload,thinking:options.thinking,maxContinuations:options.maxContinuations});
    if (plans.length === 1) throw lengthStop();
    assert.equal(payload.mode,'compact');
    assert.ok(payload.sources.every(source => source.excerpts.length === 1));
    return JSON.stringify({...safePlan,evidence:[{kind:'literature',sourceId:literature.id,quote:literature.text},
      {kind:'results',sourceId:otherReferences[0].id,quote:otherReferences[0].text}]});
  }});
  assert.equal(plans.length,2);
  assert.equal(plans[0].thinking,'enabled');
  assert.equal(plans[1].thinking,'disabled');
  assert.ok(plans.every(call => call.maxContinuations === 0));
  assert.ok(details.includes('compact-plan'));
  assert.equal(draft.facts.literature[0].quote,literature.text);
  assert.equal(draft.facts.hasResults,false);
  assert.equal(draft.chapters.results.status,'missing');
  assert.ok(draft.checks.some(check => /原文短摘录/.test(check.message)));
  assert.deepEqual(calls,['methods','introduction','discussion','conclusion','abstract','audit']);
});

test('repeated planning truncation uses literal excerpts and never promotes an unclassified mixed record', async () => {
  const paper = paperWith([literature,...otherReferences,{id:'mixed',title:'实验笔记',kind:'experiment',text:'一份未确认的混合实验笔记。记录中提到结果数值 95%。'}]);
  const calls = [], details = [], other = modelFixture(calls);
  let attempts = 0;
  const draft = await runAcademicQuickDraft(paper,{...connection,onProgress:(_,status) => details.push(status.detail),request:async options => {
    if (options.messages[0].content.startsWith('[YANJI_ACADEMIC_QUICK_PLAN]')) {
      attempts++;
      throw lengthStop(attempts === 1 ? '' : '{"evidence":[{"kind":"results"');
    }
    return other(options);
  }});
  assert.equal(attempts,2);
  assert.ok(details.includes('local-plan'));
  assert.equal(draft.complete,true);
  assert.deepEqual(draft.facts.literature.map(evidence => evidence.sourceId),[literature.id,...otherReferences.map(source => source.id)]);
  assert.equal(draft.facts.hasResults,false);
  assert.equal(draft.chapters.results.status,'missing');
  assert.match(draft.chapters.conclusion.text,/待补充/);
  assert.ok(draft.checks.some(check => /未能完整整理/.test(check.message)));
  assert.deepEqual(calls,['methods','introduction','discussion','conclusion','abstract','audit']);
});

test('planner compacts oversized input without losing literal tail evidence or calling the oversize request', async () => {
  const tail = '在资料尾部，结果说明对照测量是必须保留的步骤。';
  const paper = paperWith([{...literature,text:`${'需要整理的长文。'.repeat(3_400)}\n\n${tail}`}]);
  const plans = [], calls = [], other = modelFixture(calls);
  const draft = await runAcademicQuickDraft(paper,{...connection,model:{...connection.model,contextWindow:8_192},request:async options => {
    if (!options.messages[0].content.startsWith('[YANJI_ACADEMIC_QUICK_PLAN]')) return other(options);
    const payload = JSON.parse(options.messages[1].content);
    plans.push(payload);
    assert.equal(payload.mode,'compact');
    assert.ok(payload.sources[0].excerpts.some(excerpt => excerpt.includes(tail)));
    return JSON.stringify({evidence:[{kind:'literature',sourceId:literature.id,quote:tail}]});
  }});
  assert.equal(plans.length,1);
  assert.equal(draft.facts.literature[0].quote,tail);
});

test('automatic chapter continuation stops at a fixed bound and retries only that chapter in compact form', async () => {
  const paper = paperWith(), calls = [], sections = [], details = [], other = modelFixture(calls);
  const draft = await runAcademicQuickDraft(paper,{...connection,onProgress:(_,status) => details.push(status.detail),request:async options => {
    const marker = options.messages[0].content.split('\n')[0];
    const id = marker.match(/QUICK_SECTION:([^\]]+)/)?.[1];
    if (id) sections.push(id);
    if (id !== 'results') return other(options);
    if (options.maxContinuations === 0) {
      assert.equal(JSON.parse(options.messages[1].content).mode,'compact');
      return '结果分析集 n=24，观察到准确率为 83.5%。';
    }
    options.onText?.('尚不能采用的未完成句子。');
    for (let continuation = 1; continuation <= 3; continuation++) options.onContinuation({continuation});
    assert.fail('third continuation must not reach the model');
  }});
  assert.deepEqual(sections,['methods','results','results','introduction','discussion','conclusion','abstract']);
  assert.equal(details.filter(value => value === 'section-continuation').length,2);
  assert.ok(details.includes('compact-section'));
  assert.doesNotMatch(draft.chapters.results.text,/尚不能采用/);
  assert.match(draft.chapters.results.text,/83\.5%/);
});

test('an authentication error stops the planner without a compact request or a local fallback', async () => {
  const failure = Error('模型请求失败（HTTP 401）：认证失败。');
  let attempts = 0;
  await assert.rejects(runAcademicQuickDraft(paperWith(),{...connection,request:async () => {
    attempts++;
    throw failure;
  }}),error => error === failure);
  assert.equal(attempts,1);
});

test('an adaptive outline survives pause and restore, exports in display order, and retains an existing editor outline', async () => {
  const paper = paperWith([literature]);
  updateWritingProject(paper,{title:'认知记忆的理论论文',academic:{referenceTemplate:{
    filename:'同类文章.docx',text:'## 框架\n## 适用范围',layout:{headings:[{text:'框架',level:1}]},
  }}});
  const plan = {paperType:'conceptual',sections:[
    {id:'summary',label:'摘要',role:'abstract'},
    {id:'framework',label:'认知记忆框架',role:'other',outline:'区分编码和检索阶段'},
    {id:'boundaries',label:'适用范围',role:'discussion'},
    {id:'ablation',label:'消融分析',role:'other'},
  ],evidence:[{kind:'literature',sourceId:literature.id,quote:literature.text}]};
  const controller = new AbortController(), calls = [];
  const fixture = modelFixture(calls,{plan});
  let checkpoint;
  await assert.rejects(runAcademicQuickDraft(paper,{...connection,signal:controller.signal,onProgress(draft) {
    checkpoint = draft;
    if (draft.chapters.framework) controller.abort();
  },request:async options => {
    if (options.messages[0].content.startsWith('[YANJI_ACADEMIC_QUICK_PLAN]')) {
      const data = JSON.parse(options.messages[1].content);
      assert.deepEqual(data.template,{id:'generic',name:'通用模板'});
      assert.deepEqual(data.formatReference.headings,[{text:'框架',level:1}]);
      assert.equal(data.sources[0].text,literature.text);
    }
    return fixture(options);
  }}),{name:'AbortError'});
  assert.deepEqual(calls,['plan','framework']);
  assert.equal(checkpoint.outline.framework,'区分编码和检索阶段');
  updateWritingProject(paper,{academic:{quickDraft:{input:{text:'',language:'中文'},checkpoint}}});
  const restored = safeWritingProject(paper);
  const resumeCalls = [];
  const draft = await runAcademicQuickDraft(restored,{...connection,checkpoint:restored.academic.quickDraft.checkpoint,
    request:modelFixture(resumeCalls)});
  assert.deepEqual(resumeCalls,['boundaries','summary','audit']);
  assert.deepEqual(quickDraftSections(draft).map(({id}) => id),['summary','framework','boundaries','ablation']);
  assert.equal(draft.chapters.ablation.status,'missing');
  const exported = quickDraftProject(restored,draft);
  assert.equal(exported.academic.paperType,'conceptual');
  assert.match(writingProjectText(exported),/## 摘要[\s\S]+## 认知记忆框架[\s\S]+## 适用范围[\s\S]+## 消融分析/);
  const changedPlan = {...plan,sections:[{id:'a',label:'甲',role:'other'},{id:'b',label:'乙',role:'other'}]};
  const refreshed = await runAcademicQuickDraft(exported,{...connection,request:modelFixture([],{plan:changedPlan})});
  assert.deepEqual(quickDraftSections(refreshed),quickDraftSections(draft));
});

test('a literature review can synthesize sourced findings without presenting them as original data', async () => {
  const paper = paperWith([literature]);
  updateWritingProject(paper,{title:'重复测试方法的结构与用途'});
  const plan = {
    sections:[{id:'scope',label:'综述范围',role:'introduction'},
      {id:'synthesis',label:'已有研究发现',role:'results'}],
    evidence:[{kind:'literature',sourceId:literature.id,quote:literature.text}],
  };
  const section = id => id === 'synthesis' ? `已有研究指出，${literature.text}[来源:${literature.id}｜${literature.text}]` : '';
  for (const [goal,paperType] of [['写一篇中文综述','empirical'],['','literature']]) {
    const calls = [];
    const draft = await runAcademicQuickDraft(paper,{...connection,requirements:parseQuickDraftRequirements(goal),
      request:modelFixture(calls,{plan:{...plan,paperType},section})});
    assert.equal(draft.facts.hasResults,false);
    assert.deepEqual(calls,['plan','scope','synthesis','audit']);
    assert.match(draft.chapters.synthesis.text,/来源:source-test/);
    assert.equal(draft.chapters.synthesis.status,'ready');
  }
  const empirical = await runAcademicQuickDraft(paper,{...connection,requirements:parseQuickDraftRequirements('撰写原创研究论文'),
    request:modelFixture([],{plan:{...plan,paperType:'literature'},section})});
  assert.equal(empirical.paperType,'empirical');
  assert.equal(empirical.chapters.synthesis.status,'missing');
});

test('a review outline with verified supplemental evidence uses review writing rules', async () => {
  const paper = paperWith([]);
  updateWritingProject(paper,{title:'Long-Term Memory and Cognitive Science'});
  const sections = [
    {id:'abstract',label:'Abstract',role:'abstract'},
    {id:'review-method',label:'Review Method',role:'methods'},
    {id:'synthesis',label:'Synthesis of Reviewed Evidence',role:'results'},
  ];
  const source = {...literature,id:'LIT-review',title:'A study of memory retrieval'};
  const request = modelFixture([],{plan:{paperType:'empirical',sections,evidence:[
    {kind:'literature',sourceId:source.id,quote:source.text},
  ]}});
  let abstractPrompt;
  const draft = await runAcademicQuickDraft(paper,{...connection,
    researchLiterature:async () => ({sources:[source]}),
    request:async options => {
      if (options.messages[0].content.includes('QUICK_SECTION:abstract')) {
        abstractPrompt = options.messages.at(-1).content;
        return 'This review compares studies of memory retrieval.';
      }
      return request(options);
    }});
  assert.equal(draft.paperType,'literature');
  assert.equal(draft.facts.literature[0].sourceId,source.id);
  assert.equal(draft.chapters.synthesis.status,'ready');
  assert.doesNotMatch(draft.chapters.abstract.text,/待补充/);
  assert.match(abstractPrompt,/摘要用少量完整、易读的句子/);
  assert.match(abstractPrompt,/引用标记放在完整论断之后/);
  assert.doesNotMatch(abstractPrompt,/当前没有可用的作者研究结果/);
});

test('a new explicit review request overrides a previously inferred empirical genre', async () => {
  const paper = paperWith([literature]);
  const sections = [
    {id:'abstract',label:'摘要',role:'abstract'},
    {id:'synthesis',label:'文献综合',role:'results'},
  ];
  updateWritingProject(paper,{academic:{paperType:'empirical',sectionPlan:sections}});
  const draft = await runAcademicQuickDraft(paper,{...connection,
    requirements:parseQuickDraftRequirements('不要写成原创研究论文，改写成一篇关于重复测试方法的文献综述'),
    request:modelFixture([],{plan:{paperType:'empirical',sections,evidence:[
      {kind:'literature',sourceId:literature.id,quote:literature.text},
    ]}})});
  assert.equal(draft.paperType,'literature');
  assert.equal(paper.academic.paperType,'empirical');
  assert.deepEqual(quickDraftSections(draft),sections);
});

test('review editing adopts a clean and grounded abstract but rejects an invented statistic', async () => {
  const paper = paperWith([literature]);
  const sections = [{id:'abstract',label:'Abstract',role:'abstract'},
    {id:'synthesis',label:'Evidence Synthesis',role:'other'}];
  const initial = 'The review examines measurement consistency across studies.';
  const supported = `The review identifies repeated testing as a strategy for evaluating reproducibility [来源:${literature.id}｜${literature.text}].`;
  for (const [proposed,expected] of [[supported,supported],['The review measured a 99% improvement.',initial]]) {
    const fixture = modelFixture([],{plan:{paperType:'literature',sections,evidence:[
      {kind:'literature',sourceId:literature.id,quote:literature.text},
    ]},section:() => `<think>Plan the prose.</think> I searched arXiv to write this abstract. ${initial}`});
    const draft = await runAcademicQuickDraft(paper,{...connection,
      requirements:parseQuickDraftRequirements('Write a literature review.',{language:'English'}),
      request:options => options.messages[0].content.includes('QUICK_AUDIT')
        ? JSON.stringify({issues:[],revisedAbstract:proposed}) : fixture(options)});
    assert.equal(draft.chapters.abstract.text,expected);
    assert.equal(draft.chapters.synthesis.text,initial);
  }
});
