import test from 'node:test';
import assert from 'node:assert/strict';
import { rankChunks } from '../public/knowledge-store.js';
import { retrieveLocalEvidence } from '../public/knowledge-retrieval.js';

test('disabled or empty local search does no work', async () => {
  const unexpected = () => assert.fail('Should not call a dependency');
  assert.deepEqual(await retrieveLocalEvidence({ query: '长期记忆', baseIds: [], search: unexpected, expandQuery: unexpected }), { hits: [], status: 'off' });
  assert.deepEqual(await retrieveLocalEvidence({ query: ' ', baseIds: ['chosen'], search: unexpected, expandQuery: unexpected }), { hits: [], status: 'no-match' });
});

test('an original local match is returned unchanged without query expansion', async () => {
  const hits = [{ documentId: 'original', text: '长期记忆实验原文', page: 4 }];
  const baseIds = ['chosen'];
  const result = await retrieveLocalEvidence({
    query: '长期记忆', baseIds,
    search: async (query, scope, options) => {
      assert.equal(query, '长期记忆'); assert.equal(scope, baseIds);
      assert.deepEqual(options, { limit: 6, maxChars: 10000 }); return hits;
    },
    expandQuery: () => assert.fail('A match needs no model call'),
  });
  assert.equal(result.hits, hits); assert.equal(result.status, 'matched');
});

test('a partial Chinese match expands once and combines verified hits from different papers', async () => {
  const original={documentId:'a',baseId:'chosen',chunkIndex:0,text:'长期记忆研究结果'};
  const english={documentId:'b',baseId:'chosen',chunkIndex:0,text:'Long-term memory improves recall.'};
  const searches=[];
  const result=await retrieveLocalEvidence({query:'比较两篇长期记忆的方法',baseIds:['chosen'],expectedDocumentCount:2,
    search:async query=>{searches.push(query);return query==='比较两篇长期记忆的方法'?[original]:[english];},
    expandQuery:async()=> 'long-term memory methods'});
  assert.deepEqual(searches,['比较两篇长期记忆的方法','long-term memory methods']);
  assert.equal(result.status,'matched');assert.deepEqual(result.hits.map(hit=>hit.documentId),['a','b']);
  assert.deepEqual(result.hits.map(hit=>hit.label),['知识库1','知识库2']);
});

test('partial expansion preserves initial evidence on failure and never claims full coverage', async () => {
  const hit={documentId:'a',baseId:'chosen',chunkIndex:0,text:'已有原文'};
  for(const failAt of ['planner','search']){
    const result=await retrieveLocalEvidence({query:'比较两篇长期记忆',baseIds:['chosen'],expectedDocumentCount:2,
      search:async query=>{if(query!=='比较两篇长期记忆'&&failAt==='search')throw Error('private error');return [hit];},
      expandQuery:async()=>{if(failAt==='planner')throw Error('private error');return 'long-term memory';}});
    assert.equal(result.status,'matched');assert.deepEqual(result.hits,[hit]);
    assert.match(result.queryWarning,/尚不能排除/);assert.doesNotMatch(result.queryWarning,/private/);
  }
});

test('complete original coverage, a single document and English queries do not add a model call', async () => {
  for(const [query,count,hits] of [
    ['长期记忆',2,[{documentId:'a',text:'a'},{documentId:'b',text:'b'}]],
    ['长期记忆',1,[{documentId:'a',text:'a'}]],
    ['long-term memory',3,[{documentId:'a',text:'a'}]],
  ]) {
    const result=await retrieveLocalEvidence({query,baseIds:['chosen'],expectedDocumentCount:count,search:async()=>hits,
      expandQuery:()=>assert.fail('No expansion needed')});
    assert.equal(result.hits,hits);assert.equal(result.status,'matched');
  }
});

test('cancelling partial expansion aborts instead of returning stale evidence', async () => {
  const controller=new AbortController();let entered;
  const ready=new Promise(resolve=>{entered=resolve;});
  const pending=retrieveLocalEvidence({query:'比较两篇长期记忆',baseIds:['chosen'],expectedDocumentCount:2,signal:controller.signal,
    search:async()=>[{documentId:'a',text:'原文'}],expandQuery:()=>{entered();return new Promise(()=>{});}});
  await ready;controller.abort();await assert.rejects(pending,{name:'AbortError'});
});

test('single-paper Chinese questions do not add a partial expansion call in a large library', async () => {
  for(const query of ['这篇论文的长期记忆方法是什么','第二篇论文中的长期记忆方法是什么','请总结这篇论文全部的长期记忆方法']){
    const hits=[{documentId:'a',text:'已有原文'}];
    const result=await retrieveLocalEvidence({query,baseIds:['chosen'],expectedDocumentCount:20,search:async()=>hits,
      expandQuery:()=>assert.fail('Targeted query should not expand a partial hit')});
    assert.equal(result.hits,hits);assert.equal(result.status,'matched');
  }
});

test('a Chinese question finds English source text only inside selected libraries', async () => {
  const query = '请确认资料中是否包含长期记忆的内容';
  const baseIds = ['chosen'];
  const documents = [
    { id: 'source', baseId: 'chosen', name: 'Cognitive study.pdf', text: '[第 7 页]\nLong-term memory stores learned information for later retrieval.' },
    { id: 'other', baseId: 'unselected', name: 'Long-term memory.pdf', text: 'Long-term memory in another private library.' },
  ];
  const searches = [], expansionCalls = [];
  const result = await retrieveLocalEvidence({
    query, baseIds, attachments: ['must not be sent'], history: ['must not be sent'],
    search: async (keywords, scope, options) => {
      assert.equal(scope, baseIds);
      searches.push(keywords);
      return rankChunks(keywords, documents.filter(document => scope.includes(document.baseId)), options);
    },
    expandQuery: async (...args) => { expansionCalls.push(args); return 'long-term memory'; },
  });
  assert.deepEqual(expansionCalls, [[query]]);
  assert.deepEqual(searches, [query, 'long-term memory']);
  assert.equal(result.status, 'matched'); assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].documentId, 'source'); assert.equal(result.hits[0].baseId, 'chosen');
  assert.equal(result.hits[0].page, 7);
  assert.equal(result.hits[0].text, 'Long-term memory stores learned information for later retrieval.');
});

test('translation cannot fabricate evidence from unrelated documents', async () => {
  const result = await retrieveLocalEvidence({
    query: '长期记忆', baseIds: ['chosen'], expandQuery: async () => 'long-term memory',
    search: async (query, scope, options) => rankChunks(query, [{ id: 'unrelated', baseId: scope[0], name: 'Botany.txt', text: 'Photosynthesis converts sunlight into chemical energy.' }], options),
  });
  assert.deepEqual(result, { hits: [], status: 'no-match' });
});

test('a saved custom title and the original filename both retrieve the same real paper', () => {
  const doc={id:'paper',baseId:'chosen',name:'2210.03629v3.pdf',title:'智能体推理行动研究',text:'Actual extracted paper text.'};
  for(const query of ['智能体推理行动研究','2210.03629']) {
    const hits=rankChunks(query,[doc]);assert.equal(hits.length,1,query);
    assert.equal(hits[0].documentId,'paper');assert.equal(hits[0].name,doc.name);
    assert.equal(hits[0].text,doc.text);
  }
});

test('English punctuation and missing query planners do not trigger expansion', async () => {
  for (const query of ['long-term memory', 'Find “long-term memory” in my sources.']) {
    let calls = 0;
    assert.deepEqual(await retrieveLocalEvidence({ query, baseIds: ['chosen'], search: async () => { calls++; return []; }, expandQuery: () => assert.fail('No cross-language question') }), { hits: [], status: 'no-match' });
    assert.equal(calls, 1);
  }
  assert.deepEqual(await retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async () => [] }), { hits: [], status: 'no-match' });
});

test('empty, invalid or unchanged expansions never cause duplicate searches', async () => {
  for (const expansion of ['', '   ', { query: 'memory' }, '长期记忆', '  长期记忆  ']) {
    let calls = 0;
    const result = await retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async () => { calls++; return []; }, expandQuery: async () => expansion });
    assert.equal(calls, 1); assert.equal(result.status, 'no-match');
    assert.match(result.queryWarning, /未能生成有效/);
  }
});

test('expanded search keywords are bounded to 500 characters', async () => {
  const searches = [];
  await retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async query => { searches.push(query); return []; }, expandQuery: async () => 'memory '.repeat(200) });
  assert.equal(searches.length, 2); assert.equal(searches[1].length, 500);
});

test('model failure leaves the local miss intact with a truthful, sanitized warning', async () => {
  let searches = 0;
  const result = await retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async () => { searches++; return []; }, expandQuery: async () => { throw Error('private service key failure'); } });
  assert.equal(searches, 1); assert.equal(result.status, 'no-match'); assert.deepEqual(result.hits, []);
  assert.match(result.queryWarning, /跨语言检索未完成/);
  assert.match(result.queryWarning, /尚不能排除/);
  assert.ok(!result.queryWarning.includes('private'));
});

test('initial and fallback storage errors propagate instead of becoming no-match', async () => {
  const error = Error('IndexedDB unavailable');
  await assert.rejects(retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async () => { throw error; }, expandQuery: () => assert.fail('Storage errors cannot be expanded') }), value => value === error);
  let calls = 0;
  await assert.rejects(retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async () => { if (++calls > 1) throw error; return []; }, expandQuery: async () => 'long-term memory' }), value => value === error);
});

test('an already aborted signal prevents all work and keeps its reason', async () => {
  const controller = new AbortController();
  const reason = new DOMException('Stopped', 'AbortError'); controller.abort(reason);
  await assert.rejects(retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], signal: controller.signal, search: () => assert.fail('Already cancelled'), expandQuery: () => assert.fail('Already cancelled') }), value => value === reason);
});

test('cancellation stops waiting for an uncooperative query planner immediately', async () => {
  const controller = new AbortController();
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  let searches = 0;
  const pending = retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], signal: controller.signal, search: async () => { searches++; return []; }, expandQuery: () => { entered(); return new Promise(() => {}); } });
  await ready; controller.abort();
  await assert.rejects(pending, { name: 'AbortError' }); assert.equal(searches, 1);
});

test('cancellation stops waiting for local storage and does not start the model', async () => {
  const controller = new AbortController();
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  const pending = retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], signal: controller.signal, search: () => { entered(); return new Promise(() => {}); }, expandQuery: () => assert.fail('Cancelled before expansion') });
  await ready; controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('planner AbortError propagates even without a supplied signal', async () => {
  const reason = new DOMException('Stopped', 'AbortError');
  await assert.rejects(retrieveLocalEvidence({ query: '长期记忆', baseIds: ['chosen'], search: async () => [], expandQuery: async () => { throw reason; } }), value => value === reason);
});
