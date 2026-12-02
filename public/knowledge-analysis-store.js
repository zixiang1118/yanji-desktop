import {teamRequest,initTeam,teamState} from './team-client.js';
const shared=typeof window!=='undefined';
import { getKnowledgeDocument, listKnowledgeDocuments, listKnowledgeBases } from './knowledge-store.js';

const DATABASE = 'yanji-knowledge-analysis-v1';
let databasePromise;
const clone = value => structuredClone(value);
const text = (value, max = 16000) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').slice(0, max) : '';
const strings = (value, count = 80, max = 3000) => Array.isArray(value) ? value.slice(0, count).filter(x => typeof x === 'string').map(x => text(x, max)) : [];
const integer = (value, max = 10000000) => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, max) : 0;
const sources = value => Array.isArray(value) ? value.slice(0, 30000).filter(x => x && typeof x.sourceId === 'string' && typeof x.documentId === 'string' && typeof x.text === 'string').map(x => ({sourceId:text(x.sourceId,220),documentId:text(x.documentId,160),name:text(x.name,240),chunkIndex:integer(x.chunkIndex),...(Number.isSafeInteger(x.page)&&x.page>0?{page:x.page}:{}),text:text(x.text,16000)})) : [];
const evidence = value => Array.isArray(value) ? value.slice(0, 80).filter(x => x && typeof x.sourceId === 'string' && typeof x.quote === 'string').map(x => ({sourceId:text(x.sourceId,220),quote:text(x.quote,800)})) : [];
const sourceCoverage = value => value && typeof value==='object' ? Object.fromEntries(['profile','maxCharacters','truncated','extractedCharacters','sourceCharacters','totalPages','pagesRead','pagesWithText'].filter(key=>['string','number','boolean'].includes(typeof value[key])).map(key=>[key,value[key]])) : {};
function card(value={}) { return {summary:text(value.summary,6000),researchQuestion:text(value.researchQuestion,4000),methods:text(value.methods,6000),findings:text(value.findings,6000),limitations:text(value.limitations,4000),keywords:strings(value.keywords,30,160),evidence:evidence(value.evidence)}; }
function overview(value={}) { return {summary:text(value.summary,10000),themes:strings(value.themes),agreements:strings(value.agreements),disagreements:strings(value.disagreements),gaps:strings(value.gaps)}; }
export function sanitizeAnalysisRecord(value) {
  if (!value || typeof value !== 'object' || !['complete','partial','error'].includes(value.status)) throw Error('总结备份记录无效。');
  const shared={baseId:text(value.baseId,160),status:value.status,model:text(value.model,240),updatedAt:text(value.updatedAt,40),version:integer(value.version,100),sourceSignature:text(value.sourceSignature,128)};
  if (!shared.baseId || !Number.isFinite(Date.parse(shared.updatedAt))) throw Error('总结备份缺少知识库或时间信息。');
  if (typeof value.documentId === 'string') {
    const documentId=text(value.documentId,160), c=value.coverage||{};
    if (!documentId || !value.documentHash) throw Error('文献卡缺少文献或内容标识。');
    const result={...shared,documentId,documentHash:text(value.documentHash,128),sourceCoverage:sourceCoverage(value.sourceCoverage),card:card(value.card),sources:sources(value.sources),coverage:{processedParts:integer(c.processedParts),totalParts:integer(c.totalParts),processedCharacters:integer(c.processedCharacters),totalCharacters:integer(c.totalCharacters),sourceLimited:c.sourceLimited===true,warnings:strings(c.warnings,40,1000)},...(value.error?{error:text(value.error,1000)}:{})};
    if(result.status==='complete'&&(!result.card.summary.trim()||result.coverage.totalParts<1||result.coverage.processedParts!==result.coverage.totalParts||result.coverage.totalCharacters<1||result.coverage.processedCharacters!==result.coverage.totalCharacters))throw Error('已完成文献卡缺少摘要或完整的读取覆盖信息。');
    return result;
  }
  const result={...shared,overview:overview(value.overview),documents:Array.isArray(value.documents)?value.documents.slice(0,1000).filter(item=>item&&typeof item.label==='string'&&typeof item.documentId==='string').map(item=>({label:text(item.label,80),documentId:text(item.documentId,160),name:text(item.name,240),sourceLimited:item.sourceLimited===true})):[],documentIds:strings(value.documentIds,1000,160),cardSignatures:strings(value.cardSignatures,1000,200),sources:sources(value.sources),coveredDocuments:integer(value.coveredDocuments,1000),totalDocuments:integer(value.totalDocuments,1000)};
  if(result.status==='complete'&&(!result.overview.summary.trim()||result.coveredDocuments<1||result.totalDocuments<result.coveredDocuments))throw Error('已完成知识库总览缺少内容或有效的文献覆盖信息。');
  return result;
}
function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise=new Promise((resolve,reject)=>{
    if (!globalThis.indexedDB) return reject(Error('浏览器不支持保存文献总结。'));
    const request=indexedDB.open(DATABASE,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('artifacts'))request.result.createObjectStore('artifacts',{keyPath:'key'});};
    request.onerror=()=>reject(Error('无法打开文献总结存储。'));
    request.onblocked=()=>reject(Error('总结存储被其他标签页占用，请关闭其他标签页后重试。'));
    request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();databasePromise=undefined;};resolve(db);};
  }).catch(error=>{databasePromise=undefined;throw error;});
  return databasePromise;
}
async function transact(mode, action) {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('artifacts',mode),store=tx.objectStore('artifacts');let result;
    tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(Error('总结保存失败，可能是浏览器空间不足。'));tx.onerror=()=>{};
    const req=action(store);if(req){req.onsuccess=()=>{result=req.result};req.onerror=()=>{};}
  });
}
export async function getAnalysisArtifact(key) { if(shared){await initTeam();return teamState.activeTeam?teamRequest('/artifacts/'+encodeURIComponent(key)):null;} return (await transact('readonly',s=>s.get(key)))?.value||null; }
export async function saveAnalysisArtifact(key,value) { if(shared)return teamRequest('/artifacts/'+encodeURIComponent(key),{method:'PUT',body:value}); await transact('readwrite',s=>s.put({key,value:clone(value)})); }
export async function deleteAnalysisArtifact(key) { if(shared)return teamRequest('/artifacts/'+encodeURIComponent(key),{method:'DELETE',body:{}}); await transact('readwrite',s=>s.delete(key)); }
async function allArtifacts() { if(shared){await initTeam();if(!teamState.activeTeam)return [];const result=[];for(const item of await teamRequest('/artifacts?keys=1')){const value=await getAnalysisArtifact(item.key);if(value)result.push({key:item.key,value});}return result;} return await transact('readonly',s=>s.getAll())||[]; }
function matches(record,document) { return !!(document&&record&&record.documentId===document.id&&record.baseId===document.baseId&&(!document.hash||record.documentHash===document.hash)&&JSON.stringify(record.coverage?.warnings||[])===JSON.stringify(document.warnings||[])&&JSON.stringify(sourceCoverage(record.sourceCoverage))===JSON.stringify(sourceCoverage(document.coverage))); }
function containsSource(document,source){
  if(!document||source.documentId!==document.id||!source.text)return false;
  const body=String(document.text||'');if(!source.page)return body.includes(source.text);
  const marker=/^\s*\[第\s*(\d{1,4})\s*页\][ \t]*\n?/gm;let found;
  while((found=marker.exec(body))){const start=marker.lastIndex,next=marker.exec(body);marker.lastIndex=start;if(Number(found[1])===source.page)return body.slice(start,next?next.index:body.length).includes(source.text);}
  return false;
}
function verifiedRecord(record,document) {
  if(!matches(record,document))return null;
  let result;try{result=sanitizeAnalysisRecord(record);}catch{return null;}
  const body=String(document.text||'');
  if(result.coverage.totalCharacters!==body.length)return null;
  if(result.status==='complete'&&(result.coverage.processedCharacters!==body.length||result.coverage.processedParts!==result.coverage.totalParts))return null;
  const verified=result.sources.filter(source=>containsSource(document,source)).map(source=>({...source,name:document.name}));
  const byId=new Map(verified.map(source=>[source.sourceId,source]));
  const validEvidence=result.card.evidence.filter(item=>byId.get(item.sourceId)?.text.includes(item.quote));
  // Imported or edited quotations never inherit a verified-source appearance.
  if(validEvidence.length!==result.card.evidence.length||verified.length!==result.sources.length)return null;
  result.card.evidence=validEvidence;result.sources=verified;return result;
}
export async function getDocumentCard(documentId, {document,signal} = {}) {
  const record = shared ? await teamRequest('/artifacts/'+encodeURIComponent('card:'+documentId),{signal}) : await getAnalysisArtifact('card:'+documentId);
  return record ? verifiedRecord(record, document || await getKnowledgeDocument(documentId,{signal})) : null;
}

export async function readCardIndex(documents, signal) {
  if (!shared) {
    const items=[];
    for (const doc of documents) {
      signal?.throwIfAborted();
      const record=await getAnalysisArtifact('card:'+doc.id);
      if (record?.status!=='complete' || !matches(record,doc)) continue;
      const card=record.card;
      items.push({documentId:doc.id,baseId:doc.baseId,hash:doc.hash,searchText:[...(card.keywords||[]),card.researchQuestion,card.methods,card.findings,card.limitations,card.summary].join('\n')});
    }
    return items;
  }
  const items=[];
  let after='';
  do {
    const page=await teamRequest('/card-index'+(after?'?after='+encodeURIComponent(after):''),{signal});
    items.push(...page.items);
    if (page.next && page.next===after) throw Error('文献卡索引分页无效。');
    after=page.next;
  } while (after);
  return items;
}
export async function listDocumentCards(baseId) {
  const docs=await listKnowledgeDocuments(baseId),byId=new Map(docs.map(d=>[d.id,d]));
  const result=[];for(const item of await allArtifacts()){if(!item.key.startsWith('card:')||item.value.baseId!==baseId||!byId.has(item.value.documentId))continue;const doc=await getKnowledgeDocument(item.value.documentId),record=verifiedRecord(item.value,doc);if(record)result.push(record);}return result;
}
export async function getLibraryOverview(baseId) {
  const value=await getAnalysisArtifact('overview:'+baseId);if(!value)return null;
  let record;try{record=sanitizeAnalysisRecord(value);}catch{return null;}
  const docs=await listKnowledgeDocuments(baseId),cards=await listDocumentCards(baseId),complete=cards.filter(c=>c.status==='complete'),signatures=new Set(complete.map(c=>c.documentId+':'+c.sourceSignature+':'+c.updatedAt));
  if(docs.length!==record.totalDocuments||complete.length!==record.coveredDocuments||record.documentIds.length!==complete.length||record.cardSignatures.length!==complete.length||record.documentIds.some(id=>!complete.some(c=>c.documentId===id))||record.cardSignatures.some(sig=>!signatures.has(sig)))return null;
  if(record.documents.length!==complete.length||new Set(record.documents.map(d=>d.label)).size!==complete.length||record.documents.some(item=>!record.documentIds.includes(item.documentId)||!/^文献\d+$/.test(item.label)))return null;
  for(const item of record.documents){const doc=docs.find(d=>d.id===item.documentId);item.name=doc.name;}
  for(const source of record.sources){const doc=await getKnowledgeDocument(source.documentId);if(doc?.baseId!==baseId||!containsSource(doc,source))return null;source.name=doc.name;}return record;
}
export async function deleteDocumentAnalysis(documentId) { const items=await allArtifacts(),baseId=items.find(item=>item.value?.documentId===documentId)?.value.baseId;if(shared){for(const item of items)if(item.value?.documentId===documentId||(baseId&&item.value?.baseId===baseId&&/^(?:overview|overview-node):/.test(item.key)))await deleteAnalysisArtifact(item.key);}else await transact('readwrite',s=>{for(const item of items)if(item.value?.documentId===documentId||(baseId&&item.value?.baseId===baseId&&/^(?:overview|overview-node):/.test(item.key)))s.delete(item.key);}); }
export async function deleteLibraryAnalysis(baseId) { const items=await allArtifacts();if(shared){for(const item of items)if(item.value?.baseId===baseId)await deleteAnalysisArtifact(item.key);}else await transact('readwrite',s=>{for(const item of items)if(item.value?.baseId===baseId)s.delete(item.key);}); }
export async function exportAnalysisBackup() { return {version:1,records:(await allArtifacts()).filter(x=>/^(?:card|overview):/.test(x.key)).map(x=>sanitizeAnalysisRecord(x.value))}; }
export function validateAnalysisBackup(input) {
  if (!input||input.version!==1||!Array.isArray(input.records)||input.records.length>1100) throw Error('总结备份格式无效或记录过多。');
  if (JSON.stringify(input).length>50000000) throw Error('总结备份超过 5000 万字符。');
  return {version:1,records:input.records.map(sanitizeAnalysisRecord)};
}
export async function importAnalysisBackup(input) {
  const records=validateAnalysisBackup(input).records,bases=new Set((await listKnowledgeBases()).map(b=>b.id)),valid=[];
  for(const record of records){if(!bases.has(record.baseId))continue;if(record.documentId){const checked=verifiedRecord(record,await getKnowledgeDocument(record.documentId));if(!checked)continue;valid.push(checked);}else{let verified=true;for(const source of record.sources){const doc=await getKnowledgeDocument(source.documentId);if(doc?.baseId!==record.baseId||!containsSource(doc,source)){verified=false;break;}source.name=doc.name;}if(verified)valid.push(record);}}
  if(shared){for(const record of valid)await saveAnalysisArtifact(record.documentId?'card:'+record.documentId:'overview:'+record.baseId,record);}else await transact('readwrite',store=>{for(const record of valid)store.put({key:(record.documentId?'card:'+record.documentId:'overview:'+record.baseId),value:record});});
  return {imported:valid.length,skipped:records.length-valid.length};
}
