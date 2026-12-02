import {handleReadingJobs,readingLeaseCheck} from './team-reading-jobs.mjs';
import { baseFields,documentFields,researchFields,recordFields,contentHash,mergedResearchFields,validId,createdTime,KnowledgeError } from '../public/knowledge-local-store.js';
import { cardIndexPage } from './team-card-search.mjs';
import { TeamError,deny,uid,now,randomToken,digest,statement,first,rows,run,field,originCheck,jsonBody,reply,session,membership,guardedBatch,authRoute } from './team-auth.mjs';
const FILE_LIMIT=15*1024*1024;
const parts=value=>Array.from({length:Math.ceil(value.length/120000)},(_,i)=>value.slice(i*120000,(i+1)*120000));
const versionCheck=(table,teamId,id,revision,key='id')=>({sql:`EXISTS(SELECT 1 FROM ${table} WHERE team_id=? AND ${key}=? AND revision=?)`,args:[teamId,id,revision]});
const meta=row=>row?{...JSON.parse(row.metadata),revision:row.revision,...('file_key' in row?{hasOriginal:!!row.file_key}:{})}:null;
const revision=input=>{if(!Number.isSafeInteger(input)||input<1)deny('缺少资料版本，请刷新后重试。',409);return input;};
async function docRow(db,teamId,id){const row=await first(db,'SELECT * FROM team_documents WHERE team_id=? AND id=?',teamId,id);if(!row)deny('资料不存在或你没有访问权限。',404);return row;}
async function textOf(db,teamId,id){return(await rows(db,'SELECT text FROM team_document_text WHERE team_id=? AND document_id=? ORDER BY part',teamId,id)).map(p=>p.text).join('');}
async function getDoc(db,teamId,id){const row=await docRow(db,teamId,id);return {...meta(row),text:await textOf(db,teamId,id)};}
function textStatements(db,teamId,id,text){return [statement(db,'DELETE FROM team_document_text WHERE team_id=? AND document_id=?',teamId,id),...parts(text).map((part,i)=>statement(db,'INSERT INTO team_document_text(team_id,document_id,part,text) VALUES(?,?,?,?)',teamId,id,i,part))];}
function documentMetadata(record){const {text,originalFile,file_key,revision,...value}=record;return value;}
async function createDocument(db,env,user,teamId,input,file){const baseId=validId(input.baseId);const documentId=input.id?validId(input.id):uid();const fields=input.type==='record'?recordFields(input):{...documentFields(input),...researchFields(input)};
 if(file&&(!(file instanceof Blob)||file.size<1||file.size>FILE_LIMIT||file.size!==fields.size))deny('原文件大小无效或与提取记录不一致。');
 const hash=fields.type==='record'?`record:${documentId}`:await contentHash(fields.text);const existing=await first(db,'SELECT * FROM team_documents WHERE team_id=? AND (id=? OR (base_id=? AND hash=?))',teamId,documentId,baseId,hash);
 if(existing){
  if(input.importing&&existing.hash===hash){
   if(file&&!existing.file_key&&existing.id===documentId){
    const prior=meta(existing);if(prior.size!==file.size||prior.name!==fields.name)deny('已有文字记录与原文件信息不一致，请先核对。',409);
    if(!env.KNOWLEDGE_FILES)deny('服务端原文件存储尚未配置。',503);
    const key=`teams/${teamId}/${documentId}/${uid()}`;await env.KNOWLEDGE_FILES.put(key,file.stream());
    try{await guardedBatch(db,user,teamId,[statement(db,'UPDATE team_documents SET file_key=?,revision=revision+1 WHERE team_id=? AND id=?',key,teamId,documentId)],[versionCheck('team_documents',teamId,documentId,existing.revision)]);}catch(error){await run(db,'INSERT OR IGNORE INTO team_file_gc(key) VALUES(?)',key).catch(()=>{});throw error;}
    return {...meta(await docRow(db,teamId,documentId)),restoredOriginal:true};
   }
   return {...meta(existing),skipped:true};
  }
  deny('该分类已有相同内容或标识的资料。',409);
 }
 if(!await first(db,'SELECT id FROM team_bases WHERE team_id=? AND id=?',teamId,baseId))deny('资料分类不存在。',404);
 const record={id:documentId,baseId,...fields,hash,created:input.created?createdTime(input.created):now(),createdBy:user.id,updatedBy:user.id};
 let fileKey=null;if(file){if(!env.KNOWLEDGE_FILES)deny('服务端原文件存储尚未配置，请联系站点管理员。',503);fileKey=`teams/${teamId}/${documentId}/${uid()}`;await env.KNOWLEDGE_FILES.put(fileKey,file.stream(),{httpMetadata:{contentType:'application/octet-stream'}});}
 try{await guardedBatch(db,user,teamId,[statement(db,'INSERT INTO team_documents(team_id,id,base_id,metadata,hash,characters,file_key) VALUES(?,?,?,?,?,?,?)',teamId,documentId,baseId,JSON.stringify(documentMetadata(record)),hash,fields.characters,fileKey),...textStatements(db,teamId,documentId,fields.text)]);}catch(error){if(fileKey){await run(db,'INSERT OR IGNORE INTO team_file_gc(key) VALUES(?)',fileKey).catch(()=>{});}throw error;}
 return {...documentMetadata(record),hasOriginal:!!fileKey,revision:1};
}
async function updateDocument(db,user,teamId,row,record,extraChecks=[],extraStatements=[]){
 const fields=documentMetadata(record),previous=meta(row);
 const sourceChanged=record.hash!==row.hash || record.baseId!==row.base_id ||
   JSON.stringify(record.coverage)!==JSON.stringify(previous.coverage) ||
   JSON.stringify(record.warnings)!==JSON.stringify(previous.warnings);
 // Duplicate detection normalizes whitespace. Citations depend on exact text.
 const exactTextChanged=!sourceChanged && typeof record.text==='string' &&
   (record.text.length!==row.characters || record.text!==await textOf(db,teamId,row.id));
 const operations=[
   statement(db,'UPDATE team_documents SET base_id=?,metadata=?,hash=?,characters=?,file_key=?,revision=revision+1 WHERE team_id=? AND id=?',record.baseId,JSON.stringify({...fields,updated:now(),updatedBy:user.id}),record.hash,record.characters,record.file_key??row.file_key,teamId,row.id),
   ...('text' in record ? textStatements(db,teamId,row.id,record.text) : [])
 ];
 if(sourceChanged || exactTextChanged) operations.push(statement(db,'DELETE FROM team_artifacts WHERE team_id=? AND (document_id=? OR (document_id IS NULL AND base_id IN (?,?)))',teamId,row.id,row.base_id,record.baseId));
 if(exactTextChanged){
   operations.push(statement(db,'DELETE FROM team_reading_jobs WHERE team_id=? AND document_id=?',teamId,row.id));
   if(record.characters>0) operations.push(statement(db,'INSERT INTO team_reading_jobs(team_id,document_id) VALUES(?,?)',teamId,row.id));
 }
 await guardedBatch(db,user,teamId,[...operations,...extraStatements],[versionCheck('team_documents',teamId,row.id,record.revision),...extraChecks]);
 return meta(await docRow(db,teamId,row.id));
}
async function uploadBody(request){const declared=Number(request.headers.get('content-length')||0);if(declared>FILE_LIMIT+4*1024*1024)deny('上传文件过大。',413);const reader=request.body.getReader();let size=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>FILE_LIMIT+4*1024*1024){await reader.cancel();deny('上传文件过大。',413);}chunks.push(value);}let form;try{form=await new Response(new Blob(chunks),{headers:{'content-type':request.headers.get('content-type')}}).formData();}catch{deny('无法读取上传文件。');}let input;try{input=JSON.parse(form.get('metadata'));}catch{deny('文件资料格式错误。');}return {input,file:form.get('file')};}
async function teamRoute(request,env,user,teamId,path){const db=env.DB,method=request.method;const member=await membership(db,user,teamId);const admin=()=>membership(db,user,teamId,true);
 if(path==='/reading-jobs'||path.startsWith('/reading-jobs/'))return handleReadingJobs(request,db,user,teamId,path);
 if(path==='/members'&&method==='GET')return reply(await rows(db,'SELECT u.id,u.display_name AS displayName,u.username,u.academic_role AS academicRole,m.role,m.joined FROM team_members m JOIN team_users u ON u.id=m.user_id WHERE team_id=? ORDER BY m.joined',teamId));
 if(path.startsWith('/members/')&&method==='DELETE'){await admin();const target=decodeURIComponent(path.slice(9));if(target===user.id)deny('不能移除当前管理员账号。');await guardedBatch(db,user,teamId,[statement(db,"DELETE FROM team_members WHERE team_id=? AND user_id=? AND role='member'",teamId,target)],[],true);return reply({ok:true});}
 if(path==='/invites'&&method==='POST'){await admin();if(user.academic_role!=='mentor')deny(user.academic_role?'只有导师可以生成邀请码。':'请先在账号与课题组中补选导师或学生身份。',403);const token=randomToken(),id=uid(),expires=Date.now()+7*86400000;await guardedBatch(db,user,teamId,[statement(db,'INSERT INTO team_invites(id,token_hash,team_id,created_by,expires) VALUES(?,?,?,?,?)',id,await digest(token),teamId,user.id,expires)],[{sql:"EXISTS(SELECT 1 FROM team_users WHERE id=? AND academic_role='mentor')",args:[user.id]}],true);return reply({id,code:token,expires},201);}
 if(path==='/invites'&&method==='GET'){await admin();return reply(await rows(db,'SELECT id,expires,used_by AS usedBy,revoked FROM team_invites WHERE team_id=? ORDER BY expires DESC LIMIT 100',teamId));}
 if(path.startsWith('/invites/')&&method==='DELETE'){await admin();await guardedBatch(db,user,teamId,[statement(db,'UPDATE team_invites SET revoked=1 WHERE team_id=? AND id=?',teamId,decodeURIComponent(path.slice(9)))],[],true);return reply({ok:true});}
 if(path==='/bases'&&method==='GET')return reply((await rows(db,'SELECT * FROM team_bases WHERE team_id=? ORDER BY id',teamId)).map(meta));
 if(path==='/bases'&&method==='POST'){const input=await jsonBody(request,8192),id=input.id?validId(input.id):uid(),record={id,...baseFields(input),created:input.created?createdTime(input.created):now()};const existing=await first(db,'SELECT * FROM team_bases WHERE team_id=? AND id=?',teamId,id);if(existing&&input.importing)return reply({...meta(existing),skipped:true});await guardedBatch(db,user,teamId,[statement(db,'INSERT INTO team_bases(team_id,id,metadata) VALUES(?,?,?)',teamId,id,JSON.stringify(record))]);return reply({...record,revision:1},201);}
 const baseMatch=path.match(/^\/bases\/([^/]+)$/);
 if(path==='/card-index'&&method==='GET')return cardIndexPage(db,teamId,new URL(request.url).searchParams.get('after'));
 if(baseMatch){const id=decodeURIComponent(baseMatch[1]),row=await first(db,'SELECT * FROM team_bases WHERE team_id=? AND id=?',teamId,id);if(!row)deny('资料分类不存在。',404);const input=await jsonBody(request,8192),rev=revision(input.revision);
  if(method==='PATCH'){const record={...meta(row),...baseFields({...meta(row),...input})};delete record.revision;await guardedBatch(db,user,teamId,[statement(db,'UPDATE team_bases SET metadata=?,revision=revision+1 WHERE team_id=? AND id=?',JSON.stringify(record),teamId,id)],[versionCheck('team_bases',teamId,id,rev)]);return reply({...record,revision:row.revision+1});}
  if(method==='DELETE'){await admin();await guardedBatch(db,user,teamId,[statement(db,'DELETE FROM team_bases WHERE team_id=? AND id=?',teamId,id)],[versionCheck('team_bases',teamId,id,rev)],true);return reply({ok:true});}
 }
 if(path==='/documents'&&method==='GET'){const baseId=new URL(request.url).searchParams.get('baseId');return reply((await rows(db,'SELECT * FROM team_documents WHERE team_id=?'+(baseId?' AND base_id=?':'')+' ORDER BY id',...baseId?[teamId,baseId]:[teamId])).map(meta));}
 if(path==='/documents'&&method==='POST'){const {input,file}=request.headers.get('content-type')?.startsWith('multipart/form-data')?await uploadBody(request):{input:await jsonBody(request,4000000),file:null};if(!file&&!input.importing&&input.type!=='record')deny('请上传文献原文件。');return reply(await createDocument(db,env,user,teamId,input,file),201);}
 const docMatch=path.match(/^\/documents\/([^/]+)(?:\/(original|attach|refresh|merge))?$/);
 if(docMatch){const id=decodeURIComponent(docMatch[1]),action=docMatch[2],row=await docRow(db,teamId,id),current=meta(row);
  if(!action&&method==='GET')return reply(await getDoc(db,teamId,id));
  if(action==='original'&&method==='GET'){if(!row.file_key)deny('此资料没有云端原文件。',404);if(!env.KNOWLEDGE_FILES)deny('原文件存储尚未配置。',503);const object=await env.KNOWLEDGE_FILES.get(row.file_key);if(!object)deny('原文件暂时不可用，请联系管理员。',503);return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(current.name)}`,'Content-Length':String(object.size),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
  if(!action&&method==='DELETE'){await admin();const input=await jsonBody(request,8192);await guardedBatch(db,user,teamId,[statement(db,'DELETE FROM team_documents WHERE team_id=? AND id=?',teamId,id)],[versionCheck('team_documents',teamId,id,revision(input.revision))],true);return reply({ok:true});}
  if(!action&&method==='PATCH'){const input=await jsonBody(request,2000000),baseId=input.baseId===undefined?current.baseId:validId(input.baseId);return reply(await updateDocument(db,user,teamId,row,{...current,...researchFields({...input,legacyPaperIds:current.legacyPaperIds,demo:false},current),...(current.type==='record'?{name:input.title||current.title}:{}),baseId,revision:revision(input.revision)}));}
  if(action==='attach'&&method==='POST'){const {input,file}=await uploadBody(request),fields=documentFields(input);if(row.characters||row.file_key)deny('此资料已有全文，请使用重新提取。',409);if(!(file instanceof Blob)||file.size!==fields.size||file.size<1||file.size>FILE_LIMIT)deny('原文件大小不一致。');if(!env.KNOWLEDGE_FILES)deny('原文件存储尚未配置。',503);const key=`teams/${teamId}/${id}/${uid()}`;await env.KNOWLEDGE_FILES.put(key,file.stream());try{return reply(await updateDocument(db,user,teamId,row,{...current,...fields,hash:await contentHash(fields.text),file_key:key,revision:revision(input.revision)}));}catch(error){await run(db,'INSERT OR IGNORE INTO team_file_gc(key) VALUES(?)',key).catch(()=>{});throw error;}}
  if(action==='refresh'&&method==='POST'){const input=await jsonBody(request,4000000),fields=documentFields(input);if(!row.file_key||fields.name!==current.name||fields.type!==current.type||fields.size!==current.size)deny('提取结果与云端原文件不一致。');return reply(await updateDocument(db,user,teamId,row,{...current,...fields,hash:await contentHash(fields.text),revision:revision(input.revision)}));}
  if(action==='merge'&&method==='POST'){const input=await jsonBody(request,8192),targetRow=await docRow(db,teamId,validId(input.targetId)),target=meta(targetRow);if(current.type!=='record'||row.characters||row.file_key||!targetRow.characters)deny('只能把无全文题录合并到已有全文资料。');return reply(await updateDocument(db,user,teamId,targetRow,{...target,...mergedResearchFields(target,researchFields(current),current.title),revision:revision(input.targetRevision)},[versionCheck('team_documents',teamId,id,revision(input.revision))],[statement(db,'DELETE FROM team_documents WHERE team_id=? AND id=?',teamId,id)]));}
 }
 if(path==='/artifacts'&&method==='GET'){if(new URL(request.url).searchParams.has('keys'))return reply(await rows(db,'SELECT key FROM team_artifacts WHERE team_id=? ORDER BY key',teamId));const all=await rows(db,'SELECT a.key,p.text FROM team_artifacts a JOIN team_artifact_parts p ON p.team_id=a.team_id AND p.key=a.key WHERE a.team_id=? ORDER BY a.key,p.part',teamId);const grouped=new Map();for(const item of all)grouped.set(item.key,(grouped.get(item.key)||'')+item.text);return reply(Array.from(grouped,([key,value])=>({key,value:JSON.parse(value)})));}
 const artifactMatch=path.match(/^\/artifacts\/([^/]+)$/);
 if(artifactMatch){const key=field(decodeURIComponent(artifactMatch[1]),'文献分析标识',400);const old=await first(db,'SELECT * FROM team_artifacts WHERE team_id=? AND key=?',teamId,key);
  if(method==='GET'){if(!old)return reply(null);return reply(JSON.parse((await rows(db,'SELECT text FROM team_artifact_parts WHERE team_id=? AND key=? ORDER BY part',teamId,key)).map(p=>p.text).join('')));}
  const readingDocumentId=key.match(/^(?:card|checkpoint):(.+)$/)?.[1];
  if(method==='DELETE'){
   const body=readingDocumentId && request.body ? await jsonBody(request,2048) : {};
   const checks=readingDocumentId?[readingLeaseCheck(teamId,user,readingDocumentId,body.readingLease)]:[];
   await guardedBatch(db,user,teamId,[statement(db,'DELETE FROM team_artifacts WHERE team_id=? AND key=?',teamId,key)],checks);return reply({ok:true});
  }
  if(method==='PUT'){const {readingLease,...value}=await jsonBody(request,8000000);const baseId=validId(value.baseId),documentId=value.documentId?validId(value.documentId):null;if(!await first(db,'SELECT id FROM team_bases WHERE team_id=? AND id=?',teamId,baseId))deny('资料分类已删除。',404);if(readingDocumentId&&readingDocumentId!==documentId)deny('文献分析标识与文献不一致。',409);const checks=readingDocumentId?[readingLeaseCheck(teamId,user,readingDocumentId,readingLease)]:[];if(documentId){const doc=await docRow(db,teamId,documentId);if(doc.base_id!==baseId||value.documentHash&&value.documentHash!==doc.hash)deny('文献已变化，请重新分析。',409);checks.push(versionCheck('team_documents',teamId,documentId,doc.revision));}if(old&&(old.base_id!==baseId||old.document_id!==documentId))deny('分析归属不一致。',409);const serialized=JSON.stringify(value);await guardedBatch(db,user,teamId,[statement(db,'INSERT INTO team_artifacts(team_id,key,base_id,document_id) VALUES(?,?,?,?) ON CONFLICT(team_id,key) DO UPDATE SET revision=revision+1',teamId,key,baseId,documentId),statement(db,'DELETE FROM team_artifact_parts WHERE team_id=? AND key=?',teamId,key),...parts(serialized).map((part,i)=>statement(db,'INSERT INTO team_artifact_parts(team_id,key,part,text) VALUES(?,?,?,?)',teamId,key,i,part))],checks);return reply({ok:true});}
 }
 deny('接口不存在或请求方法不正确。',404);
}
export async function cleanTeamStorage(env){if(!env.DB)return;await run(env.DB,'DELETE FROM team_sessions WHERE expires<=?',Date.now());await run(env.DB,'DELETE FROM team_rate_limits WHERE expires<=?',Date.now());if(!env.KNOWLEDGE_FILES)return;for(const item of await rows(env.DB,'SELECT key FROM team_file_gc LIMIT 100')){await env.KNOWLEDGE_FILES.delete(item.key);await run(env.DB,'DELETE FROM team_file_gc WHERE key=?',item.key);}}
export async function handleTeamKnowledge(request,env){try{originCheck(request);if(!env.DB)deny('课题组数据库尚未配置。',503);const path=new URL(request.url).pathname;if(path.startsWith('/api/account/'))return await authRoute(request,env,path.slice(12));const match=path.match(/^\/api\/teams\/([^/]+)(\/.*)$/);if(!match)deny('接口不存在。',404);const user=await session(request,env.DB);return await teamRoute(request,env,user,decodeURIComponent(match[1]),match[2]);}catch(error){if(error instanceof TeamError)return reply({error:error.message},error.status);if(error instanceof KnowledgeError)return reply({error:error.message},400);const message=String(error?.message||'');if(/UNIQUE constraint/.test(message))return reply({error:'账号、资料或成员记录已存在，请刷新后检查。'},409);if(/CHECK constraint/.test(message))return reply({error:'资料或成员权限已变化，请刷新后重新操作。'},409);if(/FOREIGN KEY/.test(message))return reply({error:'关联资料已删除或不属于当前课题组。'},409);if(/team_.*_quota/.test(message))return reply({error:'课题组已达到资料容量上限（100 个分类、1000 份资料或 2000 万字符）。'},409);return reply({error:'课题组服务暂时不可用，未确认保存，请刷新后检查并重试。'},503);}}
