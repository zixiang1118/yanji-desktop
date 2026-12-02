import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as client from '../public/literature-search.js';
import * as sources from '../public/research-sources.js';
import 'fake-indexeddb/auto';
import {storeChatAttachments,deleteChatAttachments} from '../public/chat-attachments.js';
import {buildChatAttachmentContext} from '../public/chat-attachment-context.js';
import * as cells from '../public/atcc-workbench.js';
import { knowledgeEvidenceContext, isKnowledgeAccessQuery, knowledgeAccessAnswer } from '../public/knowledge-overview.js';
import { renderChatMarkdown, hasInteractiveCode } from '../public/chat-markdown.js';
import { modelSourceLabel } from '../public/model-identity.js';
import {detectReviewRequest} from '../public/review-workflow.js';
import {documentExportRequest,documentExportInstruction} from '../public/document-export-intent.js';
import * as paperChat from '../public/paper-chat.js';
import * as paperReply from '../public/paper-reply-ui.js';
import {safePaperDraft} from '../public/paper-deliverable.js';
import {isChartDataFollowup} from '../public/figure-workflow.js';
import {formatElapsedTime} from '../public/reply-time.js';
const source = await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
const lines = source.split(/\r?\n/);
const functionLine = name => { const value=lines.find(line=>line.startsWith('function '+name+'('));assert.ok(value,'Missing '+name);return value; };
const from=source.indexOf('function sendPreparedDocument('),to=source.indexOf('\nfunction safeKnowledgeHits',from);
assert.ok(from>=0&&to>from);
const elapsedFrom=source.indexOf('let replyElapsedTimer;'),elapsedTo=source.indexOf('\nconst contextRequestCache=',elapsedFrom);
assert.ok(elapsedFrom>=0&&elapsedTo>elapsedFrom);
const fixture={status:'success',provider:'arXiv',query:'transformer',searchedAt:'2026-10-21T10:00:00Z',records:[{id:'1706.03762v7',title:'Attention Is All You Need',authors:['Ashish Vaswani'],year:2017,abstract:'A model architecture based solely on attention mechanisms.',published:'2017-06-12T17:57:34Z',updated:'2023-08-02T00:41:18Z',categories:['cs.CL']}]};
const create=new Function('client','sources','cells','renderChatMarkdown','hasInteractiveCode','knowledgeEvidenceContext','isKnowledgeAccessQuery','knowledgeAccessAnswer','modelSourceLabel','storeChatAttachments','deleteChatAttachments','buildChatAttachmentContext','detectReviewRequest','documentExportRequest','documentExportInstruction','paperChat','paperReply','safePaperDraft','isChartDataFollowup','formatElapsedTime','options',`'use strict';
const {researchSourceInstruction}=sources;
const {isAtccRequest,safeAtccSearch,atccResultsMarkup}=cells;
const {paperChatMetadata,paperChatInstructions,paperMessageBadge}=paperChat;
const {isPaperReply,paperReplyLabel,readyPaperBody,paperReplyMarkup}=paperReply;
const canResumeBailianTask=()=>false,imageTaskMarkup=()=>'',reviewMarkup=()=>'';
const {shouldSearchLiterature,usesProvidedMaterialsOnly,hasLocalOnlyScope,selectLiteratureProviders,literatureContext,literatureSourcesMarkup,formatLiteratureFallback,safeLiteratureSearch}=client;
let requestState=null,enhancementState=null,attachmentBatchVersion=0,questionDraft='',currentProject='',route='home',pendingAttachments=options.attachments||[],sequence=0;
const desktopAvailable=()=>false,desktopToolMarkup=()=>'',desktopScope=()=>'',foregroundModelRequest=()=>undefined;
// Retrieval regression fixtures remain in the daily workspace.
const activePaperMetadata=()=>({}),isChatRoute=()=>['home','assistant','writing'].includes(route);
const initializeModelCredentials=async()=>{};
const data={currentChat:'qa',chats:[{id:'qa',messages:options.history||[]}]};
const question={value:options.question||'帮我在外部检索一篇有关transformer的论文'},replyNode={innerHTML:''},progressNode={textContent:'正在准备回复…'};
const document={querySelector(selector){return selector==='#question'?question:selector==='#retrieval-progress'?progressNode:selector.includes('data-reply-index')?replyNode:null;},querySelectorAll(){return [progressNode]}};
const setInterval=(...args)=>globalThis.setInterval(...args).unref();
${source.slice(elapsedFrom,elapsedTo)}
const records={route:[],search:[],resolve:[],localResolve:[],retrieve:[],model:[],notices:[],renders:[],saved:[]};
const resolveResearchSourcePolicy=(mode, question, settings)=>sources.resolveResearchSourcePolicy(mode,question,{
 ...settings, classify:async request=>{
  records.route.push(request);
  if(options.holdRouter)return new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError'))));
  return options.routingOutput??'{"source":"none","query":"","localQuery":""}';
 }
});
const resetPromptEnhancement=()=>{},attachmentsBusy=()=>false,toast=value=>records.notices.push(value),modelForm=()=>records.notices.push('model settings'),uid=()=>String(++sequence),today=()=>'2026-10-21',scrollConversation=()=>{},icon=()=>'';
const getSelectedFigureSkills=()=>options.skills||[],getFigureOutputPreference=()=>'text',buildFigureSkillsPrompt=()=>'';
// These checks exercise source retrieval with a fixed manual skill selection.
const getSkillSelectionMode=()=>'manual',getSelectedFigureSkillIds=()=>getSelectedFigureSkills().map(skill=>skill.id),getFigureSkill=id=>getSelectedFigureSkills().find(skill=>skill.id===id);
const resolveSkillSelection=async(_question,settings)=>({skillIds:settings.manualSkillIds,selection:'manual'});
const buildSkillDiscoveryPrompt=()=>'';
const parseMoleculeChatRequest=()=>null;
const getSelectedModel=()=>options.withModel?{id:'qa',name:'QA',model:'synthetic'}:null,getModelKey=()=>options.withModel?'test-key-not-for-search':'';
const knowledge={inventoryMarkup:()=>'',overviewMarkup:()=>'',sourceMode:()=>options.mode||'combined',retrieve:async(question,settings)=>{records.retrieve.push({question,settings});if(options.expandKnowledge)await settings.expandQuery?.(question);return options.evidence||{status:'no-match',hits:[]}},context:knowledgeEvidenceContext,citationsMarkup:(_hits,status)=>status==='no-match'?'<div class="kb-note">本次资料检索没有匹配片段</div>':''};
const resolveKnowledgeQuery=async(question,settings)=>{records.localResolve.push({question,settings});return options.expandedQuery||'长期记忆 long term memory'};
const resolveLiteratureQuery=async(question,settings)=>{records.resolve.push({question,settings});if(options.queryFailure)throw options.queryFailure;return client.suggestLiteratureQuery(question)||'translated query'};
const searchLiterature=async(query,settings)=>{records.search.push({query,settings});if(options.hold)return new Promise((resolve,reject)=>settings.signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError'))));return safeLiteratureSearch(options.result)};
const workbench={isBusy:()=>false,getRequest:()=>({referenceImages:[],revision:null}),preflight:()=>false,getTask:()=>({format:'text',isFigure:false}),hasVisionFor:()=>false,clearPending(){},async execute(settings){records.model.push(settings);if(options.modelFailure)throw Error('mock model unavailable');settings.onText?.('基于本轮 arXiv 记录的说明');return {text:'基于本轮 arXiv 记录的说明'}},outputMarkup(message,index,fallback){return fallback()}};
const sanitizeFigureSvg=value=>value,extractFigureSvg=()=>null,figurePreviewMarkup=()=>'',esc=value=>String(value??'').replace(/[&<>"']/g,'');
const save=()=>records.saved.push(JSON.stringify(data));
function render(){const last=data.chats[0].messages.at(-1);if(last?.role==='assistant')records.renders.push(baseFigureReplyMarkup(last,1));}
${['effectiveMessageText','promptText','figureReplyMarkup','baseFigureReplyMarkup','apiMessage'].map(functionLine).join('\n')}
${source.slice(from,to)}
return {send:sendQuestion,records,data,reply:()=>data.chats[0].messages.at(-1),replyMarkup:()=>apiMessage(data.chats[0].messages.at(-1),data.chats[0].messages.length-1),abort:()=>requestState?.controller.abort(),question,progressNode,promptText};
`);
const setup=options=>create(client,sources,cells,renderChatMarkdown,hasInteractiveCode,knowledgeEvidenceContext,isKnowledgeAccessQuery,knowledgeAccessAnswer,modelSourceLabel,storeChatAttachments,deleteChatAttachments,buildChatAttachmentContext,detectReviewRequest,documentExportRequest,documentExportInstruction,paperChat,paperReply,safePaperDraft,isChartDataFollowup,formatElapsedTime,{result:fixture,...options});
const checks=[];
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name)}
const settle=async()=>{for(let index=0;index<5;index++)await new Promise(resolve=>setImmediate(resolve))};

await check('无模型Key仍可查询真实接口结果，并直接呈现一篇题录',async()=>{
 const app=setup();await app.send();
 assert.equal(app.records.search.length,1);assert.equal(app.records.search[0].query,'transformer');
 assert.equal(app.records.search[0].settings.limit,1);assert.equal(app.records.search[0].settings.apiKey,undefined);
 assert.deepEqual(Object.keys(app.records.search[0].settings).sort(),['limit','providers','signal']);
 assert.deepEqual(app.records.search[0].settings.providers,['arxiv','pubmed','crossref']);
 assert.equal(app.records.model.length,0);assert.equal(app.reply().status,'complete');
 assert.ok(app.reply().text.includes('Attention Is All You Need'));assert.ok(app.reply().text.includes('https://arxiv.org/abs/1706.03762v7'));
 assert.equal(app.reply().source,'外部文献检索');assert.equal(app.reply().literatureSearch.records.length,1);
});
await check('有模型时先查来源再附真实记录，外部查询不会携带附件或Key',async()=>{
 const app=setup({withModel:true,attachments:[{id:'secret-file',name:'private.txt',status:'ready',text:'PRIVATE ATTACHMENT TEXT',warnings:[],type:'txt',size:20}]});await app.send();
 assert.equal(app.records.search.length,1);assert.equal(app.records.model.length,1);
 assert.ok(!app.records.resolve[0].question.includes('PRIVATE'));
 assert.ok(!JSON.stringify(app.records.search).includes('test-key-not-for-search'));
 assert.ok(!JSON.stringify(app.records.search).includes('PRIVATE'));
 const request=app.records.model[0];
 assert.ok(request.messages[0].content.includes('已执行外部文献检索'));
 assert.ok(request.messages.at(-1).content.includes('external_literature_evidence'));
 assert.ok(request.messages.at(-1).content.includes('1706.03762v7'));
 assert.ok(request.messages.at(-1).content.includes('PRIVATE ATTACHMENT TEXT'));
 assert.equal(app.reply().status,'complete');
});
await check('无结果和服务失败直接显示真实状态，不让模型填造结果',async()=>{
 for(const result of [{status:'no-results',provider:'arXiv',query:'x',searchedAt:fixture.searchedAt,records:[]},{status:'error',provider:'arXiv',query:'x',records:[],error:'arXiv 服务限流，请稍后再试。'}]){
  const app=setup({withModel:true,result});await app.send();
  assert.equal(app.records.model.length,0);assert.equal(app.reply().literatureSearch.status,result.status);
  assert.ok(!app.reply().text.includes('Attention Is All You Need'));assert.ok(app.reply().text.length>0);
 }
});
await check('部分库无结果、部分失败保留逐库状态和重试入口，重试不增加一条用户消息',async()=>{
 const result={status:'error',provider:'多数据库',query:'Agent Long-Term Memory',searchedAt:fixture.searchedAt,records:[],partial:true,error:'所选数据库未能完成检索，请稍后重试。',sources:[
  {provider:'arXiv',status:'no-results',query:'Agent Long-Term Memory',searchedAt:fixture.searchedAt,count:0},
  {provider:'PubMed',status:'error',query:'Agent Long-Term Memory',searchedAt:fixture.searchedAt,count:0,error:'暂时无法访问 PubMed，请稍后重试。'}
 ]};
 const app=setup({withModel:true,result});await app.send();
 assert.equal(app.reply().status,'error');assert.equal(app.records.model.length,0);
 assert.match(app.reply().text,/不表示该研究方向没有论文/);
 assert.match(app.reply().text,/arXiv 完成了当前关键词的查询，但未返回匹配/);
 const markup=app.replyMarkup();
 assert.match(markup,/未找到匹配文献/);assert.match(markup,/暂时无法访问 PubMed/);
 assert.match(markup,/retry-message/);assert.equal(markup.split(result.error).length-1,1);
 await app.send(true);
 assert.equal(app.records.search.length,2);
 assert.equal(app.data.chats[0].messages.filter(message=>message.role==='user').length,1);
 assert.equal(app.data.chats[0].messages.filter(message=>message.role==='assistant').length,1);
});
await check('文献清单生成明确有限样本、待核实字段和摘要证据边界',async()=>{
 const app=setup({withModel:true,question:'联网查找并整理 Agent Long-Term Memory 论文，按主题分组并列出 venue 和阅读优先级'});await app.send();
 const instruction=app.records.model[0].messages[0].content;
 assert.match(instruction,/实际查询词、来源与返回条数/);
 assert.match(instruction,/不得称为全面综述/);
 assert.match(instruction,/标注“待核实”/);
 assert.match(instruction,/没有摘要时只列题录/);
});
await check('停止检索会取消上游并保留停止状态，不继续请求模型',async()=>{
 const app=setup({withModel:true,hold:true});const pending=app.send();await settle();app.abort();await pending;
 assert.equal(app.records.search[0].settings.signal.aborted,true);
 assert.equal(app.reply().status,'stopped');assert.equal(app.reply().literatureSearch.status,'error');
 assert.ok(app.reply().literatureSearch.error.includes('停止'));assert.equal(app.records.model.length,0);
});
await check('普通解释与明确只用知识库不触发外部查询',async()=>{
 for(const question of ['解释 Transformer 的注意力机制。','不要联网，只在知识库检索 Transformer 论文。']){
  const app=setup({withModel:true,question,mode:'local'});await app.send();
  assert.equal(app.records.search.length,0);assert.equal(app.records.model.length,1);assert.equal(app.reply().literatureSearch,undefined);
 }
});
await check('模型失败后仍保留已查到题录，历史来源不冒充本轮联网',async()=>{
 const app=setup({withModel:true,modelFailure:true});await app.send();
 assert.equal(app.reply().status,'error');assert.equal(app.reply().literatureSearch.status,'success');
 assert.ok(app.reply().text.includes('Attention Is All You Need'));
 const context=app.promptText(app.reply());
 assert.ok(context.includes('不表示本轮重新查询'));assert.ok(context.includes('2026-10-21T10:00:00.000Z'));
});
await check('明确数据库及精确标识符传入真实检索入口，不把数据库名称作为主题',async()=>{
 const cases=[
  ['请在 PubMed 检索关于 PMID:26017442 的论文。',['pubmed'],'PMID:26017442'],
  ['请只在 Crossref 检索 DOI:10.1038/nature14539 的论文。',['crossref'],'10.1038/nature14539'],
  ['请在 PubMed、Crossref 检索关于 deep learning 的论文。',['pubmed','crossref'],'deep learning'],
 ];
 for(const [question,providers,query] of cases){
  const app=setup({question});await app.send();
  assert.equal(app.records.search.length,1);assert.deepEqual(app.records.search[0].settings.providers,providers);
  assert.equal(app.records.search[0].query.toLowerCase().replace(/^doi:/,''),query.toLowerCase());
 }
});
await check('一个数据库失败仍把成功记录和各库状态交给模型，历史记录保留来源时间',async()=>{
 const result={status:'success',provider:'多数据库',partial:true,query:'deep learning',searchedAt:fixture.searchedAt,
  records:[{provider:'PubMed',id:'26017442',pmid:'26017442',doi:'10.1038/nature14539',title:'Deep learning',authors:['Yann LeCun','Yoshua Bengio','Geoffrey Hinton'],year:2015,abstract:'A review of deep learning methods.'}],
  sources:[{provider:'PubMed',status:'success',query:'deep learning',searchedAt:fixture.searchedAt,count:1},{provider:'Crossref',status:'error',query:'deep learning',searchedAt:fixture.searchedAt,count:0,error:'Crossref 响应超时。'}]};
 const app=setup({question:'在 PubMed 和 Crossref 检索 deep learning 论文',withModel:true,result});await app.send();
 assert.equal(app.records.model.length,1);assert.equal(app.reply().literatureSearch.partial,true);
 const context=app.records.model[0].messages.at(-1).content;
 assert.ok(context.includes('pubmed.ncbi.nlm.nih.gov/26017442'));
 assert.ok(context.includes('Crossref 响应超时'));assert.ok(context.includes('"status":"error"'));
 const historical=app.promptText(app.reply());assert.ok(historical.includes('不表示本轮重新查询'));assert.ok(historical.includes('2026-10-21T10:00:00.000Z'));
});
await check('显式勾选数据库不被题名中的库名扩展，重新发送仍保留选择',async()=>{
 const app=setup({question:'请在 Crossref 检索关于 PubMed machine learning 的论文。'});
 await app.send(false,{providers:['crossref']});
 assert.deepEqual(app.records.search[0].settings.providers,['crossref']);
 assert.deepEqual(app.data.chats[0].messages[0].literatureProviders,['crossref']);
 await app.send(true);
 assert.deepEqual(app.records.search[1].settings.providers,['crossref']);
});
await check('截图原问题启用学术检索仍只使用所提供资料，历史助手结论不能成为证据',async()=>{
 const question='请基于我提供的资料，确认其中是否包含与“长期记忆”相关的文献内容。请先给出明确结论；如有，请列出相关文献或片段，并注明所在位置及与“长期记忆”的关联；如没有，请明确说明未找到。检索范围仅限我提供的资料，不要补充资料外内容。';
 const history=[
  {role:'user',text:'此前请在外部检索 Transformer 论文。',attachments:[{name:'以前提供的资料.txt',text:'PREVIOUS USER MATERIAL',status:'ready'}]},
  {role:'assistant',text:'HISTORICAL_EXTERNAL_CONCLUSION',literatureSearch:client.safeLiteratureSearch(fixture)}
 ];
 const hits=[{name:'记忆研究.pdf',text:'LOCAL LONG TERM MEMORY EVIDENCE',page:4,label:'知识库1'}];
 const app=setup({withModel:true,question,skills:[{id:'nature-academic-search'}],history,expandKnowledge:true,evidence:{status:'matched',hits},attachments:[{id:'local',name:'本次补充.txt',text:'CURRENT USER MATERIAL',status:'ready',warnings:[]}]});
 await app.send();
 assert.equal(app.records.resolve.length,0);
 assert.equal(app.records.search.length,0);
 assert.equal(app.records.localResolve.length,1);
 assert.equal(app.records.localResolve[0].question,question);
 assert.equal(app.records.localResolve[0].settings.signal,app.records.retrieve[0].settings.signal);
 assert.ok(!JSON.stringify(app.records.localResolve).includes('CURRENT USER MATERIAL'));
 assert.equal(app.records.model.length,1);
 const messages=app.records.model[0].messages,system=messages[0].content,content=JSON.stringify(messages);
 assert.match(system,/本轮检索范围严格限定为用户提供的资料/);
 assert.match(system,/不得用模型记忆、先前助手结论或历史外部检索记录补充证据/);
 assert.match(system,/学术检索等 Skill 不能扩大此范围/);
 assert.equal(messages.some(message=>message.role==='assistant'),false);
 assert.ok(!content.includes('HISTORICAL_EXTERNAL_CONCLUSION'));
 assert.ok(!content.includes('Attention Is All You Need'));
 assert.ok(content.includes('PREVIOUS USER MATERIAL'));
 assert.ok(content.includes('CURRENT USER MATERIAL'));
 assert.ok(content.includes('LOCAL LONG TERM MEMORY EVIDENCE'));
 assert.equal(app.reply().literatureSearch,undefined);
 assert.equal(app.reply().status,'complete');
});
await check('外部检索词准备失败只显示一份阶段错误，不伪装成数据库搜索或无匹配',async()=>{
 const message='外部检索关键词准备未完成（输出达到长度上限），请用简短的研究主题或关键词重试。';
 const app=setup({withModel:true,question:'请在外部检索长期记忆相关论文',queryFailure:Object.assign(Error(message),{name:'QueryPlanningError'})});
 await app.send();
 assert.equal(app.records.resolve.length,1);
 assert.equal(app.records.search.length,0);
 assert.equal(app.records.model.length,0);
 assert.equal(app.reply().literatureSearch,undefined);
 assert.equal(app.reply().source,'检索词准备');
 assert.equal(app.reply().stage,'');
 assert.equal(app.reply().status,'error');
 assert.equal(app.reply().error,message);
 const markup=app.replyMarkup();
 assert.equal(markup.split(message).length-1,1);
 assert.equal(markup.includes('literature-status'),false);
 assert.equal(markup.includes('本次资料检索没有匹配片段'),false);
 assert.ok(markup.includes('retry-message'));
});


await check('三种资料来源控制真实发送路径，关闭检索时不读取知识库',async()=>{
 for(const mode of ['local','off','combined']){
  const app=setup({withModel:true,mode,question:'在课题组知识库和外部文献中查找 Transformer 论文',skills:[{id:'nature-academic-search'}],evidence:{status:'matched',hits:[{name:'我的研究.txt',text:'LOCAL RESEARCH EVIDENCE',label:'知识库1'}]}});await app.send();
  assert.equal(app.records.retrieve.length,mode==='off'?0:1);
  assert.equal(app.records.search.length,mode==='combined'?1:0);
  assert.equal(app.records.model.length,1);
  const content=JSON.stringify(app.records.model[0].messages);
  assert.equal(content.includes('LOCAL RESEARCH EVIDENCE'),mode!=='off');
  assert.equal(content.includes('1706.03762v7'),mode==='combined');
  assert.equal(app.reply().researchSourceMode,mode);
 }
});
await check('联合检索外部失败或未命中仍使用实际知识库证据',async()=>{
 for(const status of ['no-results','error']){
  const app=setup({withModel:true,question:'在课题组知识库和外部文献中查找 memory 论文',result:{status,provider:'arXiv',query:'memory',records:[],...(status==='error'?{error:'模拟超时'}:{searchedAt:fixture.searchedAt})},evidence:{status:'matched',hits:[{name:'我的论文',text:'LOCAL FALLBACK EVIDENCE'}]}});await app.send();
  assert.equal(app.records.model.length,1);assert.equal(app.reply().literatureSearch.status,status);
  assert.match(app.records.model[0].messages.at(-1).content,/LOCAL FALLBACK EVIDENCE/);
  assert.equal(app.reply().status,'complete');
 }
});
await check('联合检索词准备失败保留本地回答，取消则不能降级继续生成',async()=>{
 for(const cancelled of [false,true]){
  const error=Object.assign(Error('模拟检索词准备失败'),{name:cancelled?'AbortError':'QueryPlanningError'});
  const app=setup({withModel:true,question:'在课题组知识库和外部文献中查找记忆方面的论文',queryFailure:error,evidence:{status:'matched',hits:[{name:'我的论文',text:'LOCAL QUERY FALLBACK'}]}});await app.send();
  assert.equal(app.records.search.length,0);assert.equal(app.records.model.length,cancelled?0:1);
  assert.equal(app.reply().status,cancelled?'stopped':'complete');
  if(!cancelled){assert.match(app.replyMarkup(),/外部检索未完成/);assert.match(app.records.model[0].messages.at(-1).content,/LOCAL QUERY FALLBACK/);}
 }
});



await check('知识库访问确认直接展示本机事实，无模型Key也不发模型或外部请求',async()=>{
 const inventory={totalDocuments:1,fullTextDocuments:1,includedDocuments:1,sampledDocuments:0,truncated:false,catalog:[{documentId:'d',baseId:'b',baseName:'我的库',name:'Actual paper.pdf',author:'',year:'',hasText:true}]};
 for(const withModel of [false,true]){
  const app=setup({withModel,mode:'combined',question:'你可以看到我的知识库',evidence:{hits:[],status:'inventory',inventory}});await app.send();
  assert.equal(app.records.model.length,0);assert.equal(app.records.resolve.length,0);assert.equal(app.records.search.length,0);assert.equal(app.records.notices.length,0);
  assert.equal(app.reply().source,'课题组知识库');assert.equal(app.reply().status,'complete');assert.match(app.reply().text,/共 1 篇资料/);assert.match(app.reply().text,/Actual paper/);
 }
});
await check('未命中时实际目录仍进入模型上下文，不再被旧的未命中提示替换',async()=>{
 const inventory={totalDocuments:1,fullTextDocuments:1,includedDocuments:1,sampledDocuments:0,truncated:false,catalog:[{documentId:'d',baseId:'b',baseName:'我的库',name:'Actual local document',author:'',year:'',hasText:true}]};
 for(const status of ['no-match','no-topic']){
  const app=setup({withModel:true,mode:'local',question:'解释一个没有命中的主题',evidence:{hits:[],status,inventory}});await app.send();
  const content=app.records.model[0].messages.at(-1).content;assert.match(content,/<knowledge_inventory/);assert.match(content,/Actual local document/);assert.match(content,/"totalDocuments":1/);
 }
});
await check('联合模式按本轮判断独立调用两种来源，只传入实际取得的证据',async()=>{
 const question='这个结论对记忆的长期保持也适用吗？';
 for(const source of ['none','local','external','both']){
  const local=source==='local'||source==='both',external=source==='external'||source==='both';
  const app=setup({withModel:true,question,routingOutput:JSON.stringify({source,query:external?'memory retention':'',localQuery:local?'记忆保持':''}),
   evidence:{hits:[{name:'组内资料',text:'ONLY_INTERNAL_EVIDENCE',label:'知识库1'}],status:'matched'}});
  await app.send();
  assert.equal(app.records.route.length,1,source);
  assert.equal(app.records.retrieve.length,Number(local),source);
  assert.equal(app.records.search.length,Number(external),source);
  assert.equal(app.records.resolve.length,0,source);
  if(external)assert.equal(app.records.search[0].query,'memory retention');
  assert.equal(app.records.model.length,1,source);
  const context=app.records.model[0].messages.at(-1).content;
  assert.equal(context.includes('ONLY_INTERNAL_EVIDENCE'),local,source);
  assert.equal(context.includes('1706.03762v7'),external,source);
  assert.equal(app.reply().status,'complete');
 }
});
await check('没有可用的自动检索主题或路由返回无效时，普通提问继续回答',async()=>{
 for(const routingOutput of ['{"source":"external","query":""}', 'invalid JSON']){
  const app=setup({withModel:true,question:'这些变化之间有什么联系？',routingOutput});
  await app.send();
  assert.equal(app.records.retrieve.length,0);
  assert.equal(app.records.search.length,0);
  assert.equal(app.records.resolve.length,0);
  assert.equal(app.records.model.length,1);
  assert.equal(app.reply().error,undefined);
  assert.equal(app.reply().status,'complete');
 }
});
await check('库内问答的追问携带来源类型，路由模型不接收私有文档原文',async()=>{
 const localEvidence={name:'内部实验笔记',text:'PRIVATE_KNOWLEDGE_TEXT',label:'知识库1'};
 const history=[
  {role:'user',text:'此前关于内部实验的题目',knowledgeHits:[localEvidence],knowledgeStatus:'matched'},
  {role:'assistant',text:'前一轮实验结果',knowledgeHits:[localEvidence],knowledgeStatus:'matched'}
 ];
 const app=setup({withModel:true,history,question:'那对照组呢？',routingOutput:'{"source":"local","localQuery":"对照组"}',evidence:{hits:[localEvidence],status:'matched'}});
 await app.send();
 const input=JSON.parse(app.records.route[0].messages.at(-1).content);
 assert.equal(input.previousSource,'local');
 assert.ok(!JSON.stringify(input).includes('PRIVATE_KNOWLEDGE_TEXT'));
 assert.equal(app.records.retrieve.length,1);
 assert.equal(app.records.search.length,0);
 assert.equal(app.reply().status,'complete');
});
await check('取消资料来源判断后不启动检索或回答',async()=>{
 const app=setup({withModel:true,question:'两种结论之间有什么联系？',holdRouter:true});
 const pending=app.send();await settle();
 assert.equal(app.records.route.length,1);
 assert.equal(app.progressNode.textContent,'正在准备回复…');
 app.abort();await pending;
 assert.equal(app.records.retrieve.length,0);
 assert.equal(app.records.search.length,0);
 assert.equal(app.records.model.length,0);
});
await check('自动选择的文献服务未返回记录时仍可回答原问题',async()=>{
 for(const status of ['error','no-results']){
  const app=setup({withModel:true,question:'这些观察对长期记忆意味着什么？',
   routingOutput:'{"source":"external","query":"long term memory","localQuery":""}',
   result:{status,query:'long term memory',provider:'arXiv',records:[],searchedAt:fixture.searchedAt,...(status==='error'?{error:'模拟超时'}:{})}});
  await app.send();
  assert.equal(app.records.search.length,1);
  assert.equal(app.records.model.length,1);
  assert.equal(app.reply().status,'complete');
  assert.equal(app.reply().literatureSearch.status,status);
  assert.ok(!app.records.model[0].messages.at(-1).content.includes('1706.03762v7'));
 }
});
await check('长综述不会把空库目录或仅有题录当作可写作的正文证据',async()=>{
 const overview={totalDocuments:0,fullTextDocuments:0,includedDocuments:0,sampledDocuments:0,truncated:false,catalog:[]};
 const local=setup({withModel:true,mode:'local',question:'根据知识库文献写一篇20-30页综述',evidence:{hits:[],status:'overview',overview}});
 await local.send();assert.equal(local.records.model.length,0);assert.equal(local.reply().status,'error');assert.match(local.reply().error,/正文或摘要证据/);
 const external=setup({withModel:true,question:'在外部检索文献并写一篇20-30页综述',result:{...fixture,records:fixture.records.map(record=>({...record,abstract:''}))}});
 await external.send();assert.equal(external.records.search.length,1);assert.equal(external.records.model.length,0);assert.equal(external.reply().status,'error');assert.match(external.reply().error,/仅有目录或题录/);
});
console.log(checks.length+' external search integration checks passed');
