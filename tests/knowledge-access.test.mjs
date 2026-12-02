import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { isKnowledgeAccessQuery, buildKnowledgeInventory, knowledgeEvidenceContext, knowledgeAccessAnswer } from '../public/knowledge-overview.js';
import { resolveKnowledgeQuery, resolveLiteratureQuery } from '../public/literature-query.js';
import { createKnowledgeBase, createKnowledgeRecord, addKnowledgeDocument, deleteKnowledgeDocument } from '../public/knowledge-store.js';
import { researchSourcePolicy } from '../public/research-sources.js';
import { knowledge } from '../public/knowledge-ui.js';

const screenshot='你可以看到我的知识库';
test('access questions and counts do not become research-topic or external searches', () => {
  for (const query of [screenshot,'你能看到我的知识库吗？','为什么还是读取不了我的本地知识库','你能读取知识库里面的文件吗','我的资料库有几篇论文','你有没有访问我的知识库','我的知识库','Can you access my local knowledge base?','How many documents are in my library?']) {
    assert.equal(isKnowledgeAccessQuery(query),true,query);
    assert.equal(researchSourcePolicy('combined',query).external,false,query);
  }
  for (const query of ['读取我的知识库中的长期记忆论文','我的知识库里有多少关于记忆的论文','请查看知识库里的 Transformer 方法','如何建立知识库','Can you find memory papers in my library?','Read the methodology of the memory paper in my library.']) assert.equal(isKnowledgeAccessQuery(query),false,query);
});

test('successful no-topic planning is distinct from malformed responses or real API errors', async () => {
  const options={model:{model:'test',baseUrl:'https://example.invalid'},apiKey:'synthetic',translate:async()=>'{"query":""}'};
  assert.equal(await resolveKnowledgeQuery('继续吧',options),null);
  await assert.rejects(resolveLiteratureQuery('请帮我找论文',options),/未能确定检索主题/);
  for (const reply of ['{}','null','not JSON','{"query":123}']) await assert.rejects(resolveKnowledgeQuery('继续吧',{...options,translate:async()=>reply}),/未能确定检索主题/);
  await assert.rejects(resolveKnowledgeQuery('记忆',{...options,translate:async()=>{throw Error('service unavailable')}}),/失败/);
});

test('inventory is bounded, counts all current records, and excludes original text and private notes', () => {
  const docs=Array.from({length:1000},(_,i)=>({id:'d'+i,baseId:'b',name:'题录'+i,characters:i%2?100:0,text:'PRIVATE_FULL_TEXT',notes:'PRIVATE_NOTES'}));
  docs.push({id:'outside',baseId:'outside',name:'NOT_IN_SCOPE',characters:50});
  const inventory=buildKnowledgeInventory([{id:'b',name:'已选库'}],docs);
  assert.equal(inventory.totalDocuments,1000);assert.equal(inventory.fullTextDocuments,500);assert.equal(inventory.catalog.length,20);assert.equal(inventory.truncated,true);
  const context=knowledgeEvidenceContext([],{status:'no-match',inventory});
  assert.match(context,/<knowledge_inventory/);assert.match(context,/"totalDocuments":1000/);assert.match(context,/不能把检索未命中说成无法读取/);
  for(const secret of ['PRIVATE_FULL_TEXT','PRIVATE_NOTES','NOT_IN_SCOPE'])assert.ok(!context.includes(secret));
  assert.ok(context.length<8000);
});

test('access answers report storage facts and safely quote titles without requiring a model', () => {
  const inventory=buildKnowledgeInventory([{id:'b',name:'资料'}],[{id:'d',baseId:'b',name:'[伪造链接](https://example.invalid)\n# 题名',characters:20}]);
  const answer=knowledgeAccessAnswer(inventory);assert.match(answer,/共 1 篇资料，其中 1 篇/);assert.ok(answer.includes('\\[伪造链接\\]\\('));assert.ok(!answer.includes('\n# 题名'));
  assert.match(knowledgeAccessAnswer(buildKnowledgeInventory([],[])),/当前课题组/);
  assert.throws(()=>knowledgeAccessAnswer(null),/不可用/);
});

test('real knowledge UI always attaches current storage facts across access, misses, no-topic, empty and disabled modes', async () => {
  globalThis.document={querySelector:()=>null,addEventListener:()=>{}};
  const base=await createKnowledgeBase({name:'本机资料'});
  const content='Long-term memory enables agents to retain learned information.',blob=new Blob([content]);
  const original=await addKnowledgeDocument(base.id,{name:'Memory.txt',text:content,type:'txt',size:blob.size},blob);
  const record=await createKnowledgeRecord(base.id,{title:'仅题录资料',notes:'PRIVATE_NOTES'});
  await knowledge.init({icon:()=>'',onChange:()=>{},getProjects:()=>[],toast:()=>{}});
  const unexpected=()=>assert.fail('Access and disabled modes must not call query planning');
  const access=await knowledge.retrieve(screenshot,{expandQuery:unexpected});
  assert.equal(access.status,'inventory');assert.equal(access.inventory.totalDocuments,2);assert.equal(access.inventory.fullTextDocuments,1);assert.equal(access.queryWarning,undefined);
  assert.match(knowledge.inventoryMarkup(access.inventory),/课题组知识库已读取 · 2 篇资料 · 1 篇有原文/);
  const miss=await knowledge.retrieve('quasarbloop');assert.equal(miss.status,'no-match');assert.equal(miss.inventory.totalDocuments,2);assert.match(knowledge.context(miss.hits,miss),/Memory.txt/);
  const noTopic=await knowledge.retrieve('继续吧',{expandQuery:async()=>null});assert.equal(noTopic.status,'no-topic');assert.equal(noTopic.queryWarning,undefined);assert.equal(noTopic.inventory.totalDocuments,2);
  const failedPlan=await knowledge.retrieve('星际推进',{expandQuery:async()=>{throw Error('model failure')}});assert.match(failedPlan.queryWarning,/未完成/);assert.equal(failedPlan.inventory.totalDocuments,2);
  assert.deepEqual(await knowledge.retrieve(screenshot,{sourceMode:'off',expandQuery:unexpected}),{hits:[],status:'off'});
  await deleteKnowledgeDocument(original.id);
  const metadata=await knowledge.retrieve('星际推进',{expandQuery:unexpected});assert.equal(metadata.status,'no-text');assert.equal(metadata.inventory.totalDocuments,1);assert.equal(metadata.inventory.fullTextDocuments,0);
  await deleteKnowledgeDocument(record.id);
  const empty=await knowledge.retrieve(screenshot,{expandQuery:unexpected});assert.equal(empty.inventory.totalDocuments,0);assert.match(knowledgeAccessAnswer(empty.inventory),/0 篇资料/);
});
