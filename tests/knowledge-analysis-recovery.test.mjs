import test from 'node:test';
import assert from 'node:assert/strict';
import { createKnowledgeAnalysisService, planDocumentAnalysis } from '../public/knowledge-analysis.js';

const model = { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', reasoningEffort: 'max' };
const document = { id: 'paper-1', baseId: 'library-1', name: 'Evo-Memory.pdf', text: '[第 1 页]\nReasoning and acting improve task performance.', hash: 'fixture-hash', warnings: [] };
const options = { documentId: document.id, model, apiKey: 'synthetic-key' };
const card = (evidence = []) => JSON.stringify({ summary: 'Agent study.', researchQuestion: 'How can agents solve tasks?', methods: 'Reasoning and actions.', findings: 'Improved performance.', limitations: 'Reported tasks only.', keywords: ['agents'], evidence });
const overview = () => JSON.stringify({ summary: 'Agent research [文献1].', themes: ['Agents [文献1]'], agreements: [], disagreements: [], gaps: [] });
const truncated = () => Object.assign(new Error('Output exceeded budget'), { name: 'ModelTruncatedError', finishReason: 'length', partialText: 'UNTRUSTED_PARTIAL' });
const input = request => JSON.parse(request.messages[1].content.split('\n').at(-1));
const candidateInput = request => JSON.parse(request.messages[1].content.match(/\n原文候选：([^\n]*)\n/)[1]);

function harness(doc = document) {
  const records = new Map(), calls = [], writes = [];
  let respond = async () => card(), current = doc;
  const clone = value => value === undefined ? undefined : structuredClone(value);
  const deps = {
    getDocument: async id => current?.id === id ? clone(current) : null,
    listDocuments: async baseId => current?.baseId === baseId ? [clone(current)] : [],
    listCards: async baseId => [...records.entries()].filter(([key, value]) => key.startsWith('card:') && value.baseId === baseId).map(([, value]) => clone(value)),
    read: async key => clone(records.get(key)) || null,
    write: async (key, value) => { records.set(key, clone(value)); writes.push({ key, value: clone(value) }); },
    remove: async key => records.delete(key),
    request: async request => { calls.push(request); return respond(request, calls.length); },
  };
  return { records, calls, writes, service: createKnowledgeAnalysisService(deps), restart: () => createKnowledgeAnalysisService(deps), respond: value => { respond = value; }, deleteDocument: () => { current = null; } };
}

test('automatic reading upgrades a legacy card with no quotations and resumes a verified complete save without model calls',async()=>{
  const h=harness();
  await h.service.analyzeKnowledgeDocument(options);
  assert.equal(h.records.get('card:paper-1').card.evidence.length,0);
  const strict={...options,requireEvidence:true};
  await assert.rejects(h.service.analyzeKnowledgeDocument(strict),/缺少可核对/);
  assert.equal(h.records.get('card:paper-1').status,'complete');
  h.respond(async()=>card([{sourceId:'paper-1:s1',quote:'Reasoning and acting'}]));
  const quoted=await h.service.analyzeKnowledgeDocument(strict),calls=h.calls.length;
  assert.equal(quoted.card.evidence.length,1);
  h.records.set('checkpoint:paper-1',{sourceSignature:quoted.sourceSignature,parts:[quoted.card],nodes:{}});
  await h.restart().analyzeKnowledgeDocument(strict);
  assert.equal(h.records.has('checkpoint:paper-1'),false);
  assert.equal(h.calls.length,calls);
});

test('analysis reserves reasoning room while retaining the selected mode on both attempts', async t => {
  for (const [effort, budget] of [['none',8192], ['low',16384], ['high',32768], ['max',64000], [undefined,32768]]) {
    await t.test(String(effort), async () => {
      const h = harness(), chosen = { ...model, reasoningEffort: effort }, progress = [];
      h.respond(async (_request, attempt) => { if (attempt === 1) throw truncated(); return card([{ sourceId: 'paper-1:s1', quote: 'Reasoning and acting' }]); });
      const result = await h.service.analyzeKnowledgeDocument({ ...options, model: chosen, onProgress: value => progress.push(value) });
      assert.deepEqual(h.calls.map(call => call.maxOutputTokens), [budget, budget * 2]);
      for (const call of h.calls) {
        assert.equal(call.thinking, effort === 'none' ? 'disabled' : 'enabled');
        assert.equal(call.reasoningEffort, effort === 'none' ? undefined : effort || 'high');
        assert.ok(!JSON.stringify(call.messages).includes('UNTRUSTED_PARTIAL'));
      }
      assert.equal(h.calls[0].messages[1].content, h.calls[1].messages[1].content);
      assert.match(h.calls[1].messages[0].content, /从头生成完整 JSON/);
      assert.ok(progress.some(value => /扩大额度重试/.test(value.stage)));
      assert.equal(result.version, 1);
      assert.equal(result.status, 'complete');
      assert.equal(result.coverage.processedCharacters, document.text.length);
      assert.equal(result.sources[0].page, 1);
      assert.equal(h.records.has('checkpoint:paper-1'), false);
    });
  }
});

test('compatible providers receive a chosen effort but no DeepSeek-specific thinking toggle', async () => {
  const h = harness();
  await h.service.analyzeKnowledgeDocument({ ...options, model: { ...model, baseUrl: 'https://example.invalid/v1' } });
  assert.equal(h.calls[0].thinking, undefined);
  assert.equal(h.calls[0].reasoningEffort, 'max');
  assert.equal(h.calls[0].maxOutputTokens, 64000);
  const defaults=harness();
  await defaults.service.analyzeKnowledgeDocument({ ...options, model: { ...model, baseUrl: 'https://example.invalid/v1',reasoningEffort:'default' } });
  assert.equal(defaults.calls[0].thinking, undefined);
  assert.equal(defaults.calls[0].reasoningEffort, undefined);
  assert.equal(defaults.calls[0].maxOutputTokens, 8192);
});

test('real SSE length termination recovers without promoting partial JSON or reasoning to evidence', async t => {
  const requests = [], h = harness();
  const { requestChat } = await import('../public/model-client.js');
  h.respond(requestChat);
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body); requests.push(body);
    if (requests.length > 1) return Response.json({ choices: [{ message: { content: card() }, finish_reason: 'stop' }] });
    const events = [
      { choices: [{ delta: { reasoning_content: 'UNTRUSTED_REASONING' }, finish_reason: null }] },
      { choices: [{ delta: { content: '{"summary":"UNTRUSTED_PARTIAL' }, finish_reason: 'length' }] },
    ];
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const result = await h.service.analyzeKnowledgeDocument(options);
  assert.equal(result.status, 'complete');
  assert.deepEqual(requests.map(request => request.max_tokens), [64000, 128000]);
  assert.deepEqual(requests.map(request => request.reasoning_effort), ['max','max']);
  assert.ok(!JSON.stringify(h.writes).includes('UNTRUSTED_'));
});

test('two truncations stop without a complete card and without replaying successful parts on resume', async () => {
  const doc = { ...document, text: 'a'.repeat(12000) }, h = harness(doc), groups = [];
  h.respond(async request => {
    const sources = input(request); groups.push(sources[0].sourceId);
    if (sources[0].sourceId === 'paper-1:s5') throw truncated();
    return card();
  });
  await assert.rejects(h.service.analyzeKnowledgeDocument(options), error => error.name === 'ModelTruncatedError' && /成功分段已保留/.test(error.message) && !error.partialText);
  assert.deepEqual(groups, ['paper-1:s1','paper-1:s5','paper-1:s5']);
  assert.equal(h.records.get('card:paper-1').status, 'error');
  assert.equal(h.records.get('checkpoint:paper-1').parts.filter(Boolean).length, 1);
  assert.equal(h.writes.some(({value}) => value.status === 'complete'), false);
  groups.length = 0;
  h.respond(async request => { groups.push(input(request)[0].sourceId || 'merge'); return card(); });
  const result = await h.restart().analyzeKnowledgeDocument(options);
  assert.deepEqual(groups, ['paper-1:s5','merge']);
  assert.equal(result.status, 'complete');
  assert.equal(result.coverage.processedParts, planDocumentAnalysis(doc).parts);
  assert.equal(result.coverage.processedCharacters, doc.text.length);
});

test('merges and overviews use the same bounded recovery and preserve validated citations', async () => {
  const h = harness({ ...document, text: 'a'.repeat(12000) }), progress = [];
  let merges = 0;
  h.respond(async request => {
    if (!input(request)[0].sourceId && ++merges === 1) throw truncated();
    return card();
  });
  await h.service.analyzeKnowledgeDocument({ ...options, onProgress: value => progress.push(value) });
  assert.equal(merges, 2);
  assert.ok(progress.some(value => /合并输出被截断/.test(value.stage)));
  let attempts = 0;
  h.respond(async () => { if (++attempts === 1) throw truncated(); return overview(); });
  const result = await h.service.generateKnowledgeOverview({ baseId: document.baseId, model, apiKey: options.apiKey, onProgress: value => progress.push(value) });
  assert.equal(result.status, 'complete');
  assert.equal(result.coveredDocuments, 1);
  assert.ok(progress.some(value => /总览输出被截断/.test(value.stage)));
  assert.deepEqual(h.calls.slice(-2).map(call => call.maxOutputTokens), [64000,128000]);
});

test('transport, authentication, malformed JSON and invented evidence are never accepted or automatically retried', async t => {
  for (const [name, respond, pattern] of [
    ['network', async () => { throw Error('network unavailable'); }, /network/],
    ['authentication', async () => { throw Error('HTTP 401'); }, /401/],
    ['rate limit', async () => { throw Error('HTTP 429'); }, /429/],
    ['JSON', async () => '{unfinished', /JSON/],
    ['evidence', async () => card([{ sourceId:'paper-1:s1',quote:'fabricated finding' }]), /逐字对应/],
  ]) await t.test(name, async () => {
    const h = harness(); h.respond(respond);
    await assert.rejects(h.service.analyzeKnowledgeDocument(options), pattern);
    assert.equal(h.calls.length, 1);
    assert.ok(!h.writes.some(({value}) => value.status === 'complete'));
  });
});

test('cancellation before, during or between recovery attempts prevents subsequent calls and writes', async t => {
  for (const stage of ['before','during','between']) await t.test(stage, async () => {
    const h = harness(), controller = new AbortController();
    if (stage === 'before') controller.abort();
    h.respond(async () => { if (stage === 'during') controller.abort(); throw truncated(); });
    await assert.rejects(h.service.analyzeKnowledgeDocument({ ...options, signal: controller.signal, onProgress: value => { if (stage === 'between' && /扩大额度重试/.test(value.stage)) controller.abort(); } }), {name:'AbortError'});
    assert.equal(h.calls.length, stage === 'before' ? 0 : 1);
    assert.equal(h.writes.length, 0);
  });
});

test('each attempt has a fresh timeout, and a timed out late response is never saved', async t => {
  const timers = [], cleared = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => { const timer={callback,delay};timers.push(timer);return timer; });
  t.mock.method(globalThis, 'clearTimeout', timer => cleared.push(timer));
  const h = harness();
  h.respond(async (_request, attempt) => { if (attempt === 1) throw truncated(); assert.deepEqual(cleared,[timers[0]]); return card(); });
  await h.service.analyzeKnowledgeDocument(options);
  assert.deepEqual(timers.map(timer => timer.delay), [300000,300000]);
  assert.deepEqual(cleared,timers);
  assert.notEqual(h.calls[0].signal,h.calls[1].signal);
  const late = harness();
  late.respond(async () => { timers.at(-1).callback(); return card(); });
  await assert.rejects(late.service.analyzeKnowledgeDocument(options), /超过 5 分钟/);
  assert.equal(late.calls.length,1);
  assert.equal(late.writes.some(({value}) => value.status === 'complete'),false);
});

test('deletion during recovery and failed forced regeneration never overwrite a valid old card', async () => {
  const deleted = harness();
  deleted.respond(async (_request, attempt) => { if(attempt===1)throw truncated();deleted.deleteDocument();return card(); });
  await assert.rejects(deleted.service.analyzeKnowledgeDocument(options), /已删除/);
  assert.equal(deleted.writes.length,0);
  const h = harness(), old = await h.service.analyzeKnowledgeDocument(options);
  h.respond(async () => { throw truncated(); });
  await assert.rejects(h.service.analyzeKnowledgeDocument({...options,force:true}), {name:'ModelTruncatedError'});
  assert.deepEqual(h.records.get('card:paper-1'),old);
});

test('automatic reading corrects invalid quotations once and only saves verified evidence', async () => {
  const h=harness(); let count=0;
  h.respond(async () => ++count===1 ? card([{sourceId:'paper-1:s1',quote:'invented quote'}]) : card([{sourceId:'paper-1:s1',quote:'Reasoning and acting'}]));
  const result=await h.service.analyzeKnowledgeDocument({...options,requireEvidence:true});
  assert.equal(count,2);
  assert.match(h.calls[1].messages[0].content,/仅使用提供的候选编号/);
  assert.equal(result.card.evidence[0].quote,'Reasoning and acting');
});

test('automatic reading resolves a chosen PDF candidate to the exact original text',async()=>{
  const text='[第 1 页]\nOur trans form\ner system improves\n performance in held-out tasks.';
  const h=harness({...document,text});
  h.respond(async request=>{
    const anchors=candidateInput(request);
    assert.ok(!request.messages[0].content.includes('trans form'));
    assert.ok(anchors[0].quote.includes('trans form\ner'));
    return card([{anchorId:anchors[0].anchorId}]);
  });
  const result=await h.service.analyzeKnowledgeDocument({...options,requireEvidence:true});
  assert.equal(h.calls.length,1);
  assert.equal(result.card.evidence[0].quote,'Our trans form\ner system improves\n performance in held-out tasks.');
  assert.ok(result.sources[0].text.includes(result.card.evidence[0].quote));
});

test('legacy quotations map whitespace to original text, preserve valid entries and reject ambiguous or invented text',async t=>{
  for(const [text,evidence,expected] of [
    ['First\n  result is stable.',[{sourceId:'paper-1:s1',quote:'First result is stable.'}],'First\n  result is stable.'],
    ['The measured result is stable.',[{sourceId:'paper-1:s1',quote:'invented result'},{sourceId:'paper-1:s1',quote:'measured result'}],'measured result'],
    ['same\n result. same  result.',[{sourceId:'paper-1:s1',quote:'same result'}],null],
    ['No useful evidence here.',[{anchorId:'unprovided-anchor'}],null],
    ['Observed a decrease.',[{sourceId:'paper-1:s1',quote:'Observed an increase.'}],null]
  ]) await t.test(text,async()=>{
    const h=harness({...document,text});h.respond(async()=>card(evidence));
    if(expected){const result=await h.service.analyzeKnowledgeDocument({...options,requireEvidence:true});assert.deepEqual(result.card.evidence,[{sourceId:'paper-1:s1',quote:expected}]);}
    else {await assert.rejects(h.service.analyzeKnowledgeDocument({...options,requireEvidence:true}),/逐字对应/);assert.ok(!h.writes.some(({value})=>value.status==='complete'));}
  });
});

test('merging uses only supplied earlier quotations as candidates, not arbitrary source text',async()=>{
  const text=('BEGIN '+('x'.repeat(2390))+' END\n').repeat(5),h=harness({...document,text});let merges=0;
  h.respond(async request=>{
    const anchors=candidateInput(request);
    const values=input(request);
    if(!values[0].sourceId){
      merges++;
      const earlier=values.flatMap(value=>value.evidence);
      assert.ok(anchors.every(anchor=>earlier.some(item=>item.sourceId===anchor.sourceId&&item.quote.includes(anchor.quote))));
    }
    return card([{anchorId:anchors[0].anchorId}]);
  });
  const result=await h.service.analyzeKnowledgeDocument({...options,requireEvidence:true});
  assert.ok(merges>0);
  assert.ok(result.sources[0].text.includes(result.card.evidence[0].quote));
});

test('automatic reading keeps a successful parallel section when its peer fails', {timeout:3000}, async () => {
  const h=harness({...document,text:'a'.repeat(12000)}); let release;
  const gate=new Promise(resolve=>{release=resolve;}); let entered=0;
  h.respond(async request=>{
    const sources=input(request); entered++;
    if(entered===2)release();
    await gate;
    if(sources[0].sourceId==='paper-1:s1')throw Error('HTTP 503');
    return card([{sourceId:sources[0].sourceId,quote:'aaaa'}]);
  });
  await assert.rejects(h.service.analyzeKnowledgeDocument({...options,requireEvidence:true}),/503/);
  assert.equal(entered,2);
  assert.equal(h.records.get('checkpoint:paper-1').parts[1].evidence[0].quote,'aaaa');
  assert.equal(h.records.get('checkpoint:paper-1').parts[0],undefined);
});

test('cancelling parallel automatic reading prevents late checkpoint writes', {timeout:3000}, async () => {
  const h=harness({...document,text:'a'.repeat(12000)}), controller=new AbortController(); let entered=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  h.respond(async request=>{
    const sources=input(request); if(++entered===2){controller.abort();release();}
    await gate; return card([{sourceId:sources[0].sourceId,quote:'aaaa'}]);
  });
  await assert.rejects(h.service.analyzeKnowledgeDocument({...options,signal:controller.signal,requireEvidence:true}),{name:'AbortError'});
  assert.equal(entered,2); assert.equal(h.writes.length,0);
});

test('a completed parallel section is saved before its peer finishes and survives cancellation', {timeout:3000}, async () => {
  const h=harness({...document,text:'a'.repeat(12000)}), controller=new AbortController();let notify;
  const saved=new Promise(resolve=>{notify=resolve;});
  h.respond(async request=>{
    const sources=input(request);
    if(sources[0].sourceId!=='paper-1:s1')await new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
    return card([{sourceId:sources[0].sourceId,quote:'aaaa'}]);
  });
  const running=h.service.analyzeKnowledgeDocument({...options,signal:controller.signal,requireEvidence:true,onProgress:value=>{if(value.stage==='已保存分段进度')notify();}});
  await saved;
  assert.equal(h.records.get('checkpoint:paper-1').parts[0].evidence[0].quote,'aaaa');
  controller.abort();await assert.rejects(running,{name:'AbortError'});
  assert.equal(h.records.get('checkpoint:paper-1').parts.filter(Boolean).length,1);
});

test('parallel authentication errors take precedence over transient service errors', async () => {
  const h=harness({...document,text:'a'.repeat(12000)});
  h.respond(async request=>{throw Error(input(request)[0].sourceId==='paper-1:s1'?'HTTP 503':'HTTP 401');});
  await assert.rejects(h.service.analyzeKnowledgeDocument({...options,requireEvidence:true}),/401/);
});
