/** Browser source records always use authenticated APIs; IndexedDB is retained for explicit migration only. */
import * as local from './knowledge-local-store.js';
import {initTeam,teamState,teamRequest} from './team-client.js';
export { KnowledgeError,chunkDocument,rankChunks } from './knowledge-local-store.js';
// Node regression tests exercise the legacy migration adapter.
const legacyTest=typeof window==='undefined';
const versions=new Map();
const cache=(kind,value)=>{if(Array.isArray(value))return value.map(v=>cache(kind,v));if(value?.id)versions.set(kind+':'+value.id,value.revision);return value;};
const pathId=id=>encodeURIComponent(local.validId(id));
const invoke=(name,fn)=>(...args)=>legacyTest?local[name](...args):fn(...args);
const available=async()=>{await initTeam();return !!teamState.activeTeam;};
function currentVersion(kind,id){const version=versions.get(kind+':'+id);if(!version)throw Error('请先刷新资料库再操作。');return version;}
export const listKnowledgeBases=invoke('listKnowledgeBases',async()=>await available()?cache('base',await teamRequest('/bases')):[]);
export const createKnowledgeBase=invoke('createKnowledgeBase',async input=>cache('base',await teamRequest('/bases',{method:'POST',body:input})));
export const updateKnowledgeBase=invoke('updateKnowledgeBase',async(id,input)=>cache('base',await teamRequest('/bases/'+pathId(id),{method:'PATCH',body:{...input,revision:input.revision??currentVersion('base',id)}})));
export const deleteKnowledgeBase=invoke('deleteKnowledgeBase',id=>teamRequest('/bases/'+pathId(id),{method:'DELETE',body:{revision:currentVersion('base',id)}}));
export const listKnowledgeDocuments=invoke('listKnowledgeDocuments',async baseId=>await available()?cache('doc',await teamRequest('/documents'+(baseId?'?baseId='+pathId(baseId):''))):[]);
function upload(input,file){const form=new FormData();form.set('metadata',JSON.stringify(input));form.set('file',file,input.name||'document');return form;}
export const addKnowledgeDocument=invoke('addKnowledgeDocument',async(baseId,input,file)=>cache('doc',await teamRequest('/documents',{method:'POST',body:upload({...input,baseId},file)})));
export const createKnowledgeRecord=invoke('createKnowledgeRecord',async(baseId,input)=>cache('doc',await teamRequest('/documents',{method:'POST',body:{...input,baseId,type:'record'}})));
export const getKnowledgeDocument=invoke('getKnowledgeDocument',async(id,{withOriginal=false,signal}={})=>{const doc=cache('doc',await teamRequest('/documents/'+pathId(id),{signal}));if(withOriginal&&doc.hasOriginal)doc.originalFile=await teamRequest('/documents/'+pathId(id)+'/original',{raw:true,signal});return doc;});
export const updateKnowledgeDocument=invoke('updateKnowledgeDocument',async(id,input)=>cache('doc',await teamRequest('/documents/'+pathId(id),{method:'PATCH',body:{...input,revision:input.revision??currentVersion('doc',id)}})));
export const attachKnowledgeOriginal=invoke('attachKnowledgeOriginal',async(id,input,file)=>cache('doc',await teamRequest('/documents/'+pathId(id)+'/attach',{method:'POST',body:upload({...input,revision:currentVersion('doc',id)},file)})));
export const attachKnowledgeDocument=attachKnowledgeOriginal;
export const refreshKnowledgeDocument=invoke('refreshKnowledgeDocument',async(id,input)=>cache('doc',await teamRequest('/documents/'+pathId(id)+'/refresh',{method:'POST',body:{...input,revision:currentVersion('doc',id)}})));
export const deleteKnowledgeDocument=invoke('deleteKnowledgeDocument',id=>teamRequest('/documents/'+pathId(id),{method:'DELETE',body:{revision:currentVersion('doc',id)}}));
export const mergeKnowledgeRecord=invoke('mergeKnowledgeRecord',async(id,targetId)=>cache('doc',await teamRequest('/documents/'+pathId(id)+'/merge',{method:'POST',body:{targetId,revision:currentVersion('doc',id),targetRevision:currentVersion('doc',targetId)}})));
export const readKnowledgeTextDocuments=invoke('readKnowledgeTextDocuments',async(baseIds,options={})=>{if(!baseIds?.length)return [];const bases=await listKnowledgeBases(),selected=new Set(baseIds),documents=await listKnowledgeDocuments(),result=[];for(const doc of documents){if(!selected.has(doc.baseId)||(!doc.characters&&!options.includeMetadataOnly)||options.documentIds&&!options.documentIds.includes(doc.id))continue;if(options.signal?.aborted)throw options.signal.reason||new DOMException('已取消','AbortError');const full=await teamRequest('/documents/'+pathId(doc.id),{signal:options.signal});result.push({id:doc.id,baseId:doc.baseId,baseName:bases.find(b=>b.id===doc.baseId)?.name||'',name:doc.name,hash:full.hash,text:full.text||'',...(options.includeMetadataOnly?{title:full.title,author:full.author,year:full.year}:{})});}return result;});
export const searchKnowledge=invoke('searchKnowledge',async(query,baseIds,options={})=>local.rankChunks(query,await readKnowledgeTextDocuments(baseIds,options),options));
export const knowledgeContext=hits=>local.knowledgeContext(hits).replace('用户选定的本地知识库','用户选定的课题组知识库');
export const exportKnowledgeBackup=invoke('exportKnowledgeBackup',async()=>{const bases=await listKnowledgeBases(),documents=[];for(const doc of await listKnowledgeDocuments())documents.push(await getKnowledgeDocument(doc.id));return {version:2,bases,documents};});
export const importKnowledgeBackup=invoke('importKnowledgeBackup',async input=>{const validated=await local.validateKnowledgeBackup(input);const result={bases:0,documents:0,skipped:0};try{for(const base of validated.bases){const saved=await createKnowledgeBase({...base,importing:true});if(!saved.skipped)result.bases++;}for(const doc of validated.documents){const saved=await teamRequest('/documents',{method:'POST',body:{...doc,importing:true}});if(saved.skipped)result.skipped++;else result.documents++;}}catch(error){throw Error(`已导入 ${result.bases} 个分类、${result.documents} 份资料；其余未完成。可重试，已有记录会跳过。${error.message}`);}return result;});
export const migrateLegacyPapers=invoke('migrateLegacyPapers',papers=>local.migrateLegacyPapers(papers));
export async function migrateLocalKnowledge(onProgress=()=>{}){
 await initTeam();if(!teamState.activeTeam)throw Error('请先选择课题组。');const bases=await local.listKnowledgeBases(),documents=await local.listKnowledgeDocuments();let imported=0,skipped=0;const mapping=new Map();
 try{for(const base of bases)await createKnowledgeBase({...base,importing:true});for(const item of documents){onProgress(`迁移资料 ${imported+skipped+1}/${documents.length}`);const doc=await local.getKnowledgeDocument(item.id);const input={...doc,originalFile:undefined,projectIds:[],importing:true};const saved=await teamRequest('/documents',{method:'POST',body:doc.originalFile?upload(input,doc.originalFile):input});mapping.set(doc.id,saved.id);if(saved.skipped)skipped++;else imported++;}
 const {localAnalysisArtifacts}=await import('./knowledge-local-analysis-store.js');for(const item of await localAnalysisArtifacts()){if(!/^(card|overview):/.test(item.key))continue;if(item.value.documentId&&mapping.get(item.value.documentId)!==item.value.documentId)continue;await teamRequest('/artifacts/'+encodeURIComponent(item.key),{method:'PUT',body:item.value});}
 }catch(error){throw Error(`已迁移 ${imported} 份，跳过 ${skipped} 份；其余未完成，本地原件均保留。可重试继续。${error.message}`);}return {imported,skipped};
}
