import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleTeamKnowledge,cleanTeamStorage} from '../server/team-knowledge.mjs';

test('registration requires a valid academic identity and login cannot change it',async()=>{
 const f=fixture();
 for(const role of [undefined,'admin','teacher',null]){
  const response=await f.call('/api/account/register',{body:{username:'invalid_role',password:'testing-password-2026',academicRole:role}});
  assert.equal(response.status,400);assert.match((await response.json()).error,/导师或学生/);
 }
 assert.equal(f.env.DB.sql.prepare('SELECT COUNT(*) AS count FROM team_users').get().count,0);
 const student=await f.register('student');
 assert.equal((await f.call('/api/account/session',student).then(r=>r.json())).user.academicRole,'student');
 const login=await f.call('/api/account/login',{body:{username:student.username,password:'testing-password-2026',academicRole:'mentor'}});
 assert.equal((await login.json()).user.academicRole,'student');
 assert.equal((await f.call('/api/account/identity',{...student,body:{academicRole:'mentor'}})).status,409);
});

test('only mentor administrators may create invitations, including direct requests by student administrators',async()=>{
 const f=fixture(),student=await f.register('student'),studentTeam=await f.team(student);
 const forbidden=await f.call(`/api/teams/${studentTeam}/invites`,{...student,body:{academicRole:'mentor',role:'admin'}});
 assert.equal(forbidden.status,403);assert.match((await forbidden.json()).error,/只有导师/);
 assert.equal(f.env.DB.sql.prepare('SELECT COUNT(*) AS count FROM team_invites').get().count,0);
 const mentor=await f.register('mentor'),teamId=await f.team(mentor);
 const invite=await f.call(`/api/teams/${teamId}/invites`,{...mentor,body:{}});assert.equal(invite.status,201);
 const otherMentor=await f.register('mentor');
 assert.equal((await f.call(`/api/teams/${teamId}/invites`,{...otherMentor,body:{}})).status,403);
 await f.call('/api/account/join',{...otherMentor,body:{code:(await invite.json()).code}});
 assert.equal((await f.call(`/api/teams/${teamId}/invites`,{...otherMentor,body:{}})).status,403);
});

test('legacy accounts explicitly choose their identity once without losing group membership',async()=>{
 const f=await setup();f.env.DB.sql.prepare('UPDATE team_users SET academic_role=NULL WHERE id=?').run(f.owner.user);
 assert.equal((await f.call('/api/account/session',f.owner).then(r=>r.json())).user.academicRole,null);
 assert.equal((await f.api('/invites',{body:{}})).status,403);
 assert.equal((await f.call('/api/account/identity',{...f.owner,body:{academicRole:'mentor'},origin:'https://evil.invalid'})).status,403);
 assert.equal((await f.call('/api/account/identity',{...f.owner,body:{academicRole:'admin'}})).status,400);
 const result=await f.call('/api/account/identity',{...f.owner,body:{academicRole:'mentor'}});assert.equal(result.status,200);
 assert.equal((await result.json()).user.academicRole,'mentor');
 const session=await f.call('/api/account/session',f.owner).then(r=>r.json());assert.equal(session.teams[0].id,f.teamId);
 assert.equal((await f.api('/invites',{body:{}})).status,201);
 assert.equal((await f.call('/api/account/identity',{...f.owner,body:{academicRole:'student'}})).status,409);
});

test('invitation transaction rechecks academic identity after the initial session read',async()=>{
 const f=await setup(),batch=f.env.DB.batch;
 f.env.DB.batch=async statements=>{f.env.DB.sql.prepare('UPDATE team_users SET academic_role=? WHERE id=?').run('student',f.owner.user);return batch(statements);};
 assert.equal((await f.api('/invites',{body:{}})).status,409);
 assert.equal(f.env.DB.sql.prepare('SELECT COUNT(*) AS count FROM team_invites').get().count,0);
});

test('academic identity migration preserves existing records without treating admins as mentors',()=>{
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../drizzle/0001_team_knowledge.sql',import.meta.url),'utf8'));
 db.exec("INSERT INTO team_users VALUES('legacy','legacy','Legacy user','hash','salt','2026-11-01'); INSERT INTO research_teams VALUES('team','Existing team','2026-11-01'); INSERT INTO team_members VALUES('team','legacy','admin','2026-11-01');");
 db.exec(readFileSync(new URL('../drizzle/0002_team_academic_role.sql',import.meta.url),'utf8'));
 assert.equal(db.prepare('SELECT academic_role FROM team_users').get().academic_role,null);
 assert.equal(db.prepare('SELECT role FROM team_members').get().role,'admin');
 assert.throws(()=>db.prepare('UPDATE team_users SET academic_role=?').run('admin'),/CHECK constraint/);db.close();
});

test('editing shared notes preserves cards; changing text invalidates only its card and library summaries',async()=>{
 const f=await setup(),base=await f.api('/bases',{body:{name:'Shared analysis'}}).then(r=>r.json());
 const docs=[];
 for(const id of ['paper-a','paper-b'])docs.push(await f.api('/documents',{body:{id,baseId:base.id,type:'txt',name:id+'.txt',size:5,text:'text '+id,importing:true}}).then(r=>r.json()));
 for(const doc of docs)assert.equal((await f.api('/artifacts/card%3A'+doc.id,{method:'PUT',body:{baseId:base.id,documentId:doc.id,documentHash:doc.hash,summary:'Existing card'}})).status,200);
 await f.api('/artifacts/overview%3A'+base.id,{method:'PUT',body:{baseId:base.id,summary:'Existing overview'}});
 assert.equal((await f.api('/documents/paper-a',{method:'PATCH',body:{notes:'Shared notes edited by a member',revision:1}})).status,200);
 assert.equal((await f.api('/artifacts').then(r=>r.json())).length,3);
 // Simulate an existing R2 original so refresh follows the normal extraction path.
 f.env.DB.sql.prepare('UPDATE team_documents SET file_key=? WHERE id=?').run('fixture-original','paper-a');
 assert.equal((await f.api('/documents/paper-a/refresh',{body:{name:'paper-a.txt',type:'txt',size:5,text:'a new extraction',revision:2}})).status,200);
 const remaining=await f.api('/artifacts').then(r=>r.json());assert.deepEqual(remaining.map(a=>a.key),['card:paper-b']);
});

function database(){const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');sql.exec(readFileSync(new URL('../drizzle/0001_team_knowledge.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../drizzle/0002_team_academic_role.sql',import.meta.url),'utf8'));sql.exec(readFileSync(new URL('../drizzle/0003_auto_reading.sql',import.meta.url),'utf8'));const prepare=query=>{let args=[];const result={bind(...values){args=values;return result;},async first(){return sql.prepare(query).get(...args)||null;},async all(){return {results:sql.prepare(query).all(...args)};},async run(){return sql.prepare(query).run(...args);}};return result;};return {prepare,async batch(statements){sql.exec('BEGIN');try{const result=[];for(const stmt of statements)result.push(await stmt.run());sql.exec('COMMIT');return result;}catch(error){sql.exec('ROLLBACK');throw error;}},sql};}
function fixture(){const DB=database(),files=new Map(),env={DB,KNOWLEDGE_FILES:{async put(key,body){files.set(key,new Blob([await new Response(body).arrayBuffer()]));},async get(key){const value=files.get(key);return value?{body:value.stream(),size:value.size}:null;},async delete(key){files.delete(key);}}};let counter=0;const call=async(path,{body,method=body===undefined?'GET':'POST',cookie,user,origin='https://test.invalid',ip='test'}={})=>{const form=body instanceof FormData;return handleTeamKnowledge(new Request('https://test.invalid'+path,{method,headers:{Origin:origin,'CF-Connecting-IP':ip,...(cookie?{cookie}:{}),...(user?{'X-Yanji-User':user}:{}),...(body!==undefined&&!form?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:form?body:JSON.stringify(body)}:{})}),env);};const register=async(academicRole='mentor')=>{const username='tester'+(++counter);const response=await call('/api/account/register',{body:{username,displayName:username,password:'testing-password-2026',academicRole}});assert.equal(response.status,200,await response.clone().text());return {cookie:response.headers.get('set-cookie').split(';')[0],user:(await response.json()).user.id,username};};const team=async user=>{const response=await call('/api/account/teams',{...user,body:{name:'研究组'}});assert.equal(response.status,201);return(await response.json()).id;};return {env,files,call,register,team};}
async function setup(){const f=fixture(),owner=await f.register(),teamId=await f.team(owner);const api=(path,opts={})=>f.call(`/api/teams/${teamId}${path}`,{...owner,...opts});return {...f,owner,teamId,api};}

test('manual cards support metadata-only records, preserve generated cards and reject stale edits',async()=>{
 const f=await setup(),base=await f.api('/bases',{body:{name:'文献'}}).then(r=>r.json());
 const record=await f.api('/documents',{body:{id:'manual-paper',baseId:base.id,type:'record',title:'无全文题录'}}).then(r=>r.json());
 const manualCard={summary:'人工整理摘要',researchQuestion:'问题',methods:'',findings:'结论',limitations:'待验证',keywords:'关键词',sourceHash:record.hash,updatedAt:new Date().toISOString()};
 const saved=await f.api('/documents/manual-paper',{method:'PATCH',body:{revision:record.revision,manualCard}});
 assert.equal(saved.status,200);const result=await saved.json();assert.deepEqual(result.manualCard,manualCard);
 assert.equal(result.status,'待读');assert.equal(result.characters,0);
 assert.equal((await f.api('/documents/manual-paper',{method:'PATCH',body:{revision:record.revision,manualCard:{...manualCard,summary:'冲突写入'}}})).status,409);
 const reread=await f.api('/documents/manual-paper').then(r=>r.json());assert.equal(reread.manualCard.summary,'人工整理摘要');
 const {validateKnowledgeBackup}=await import('../public/knowledge-local-store.js');
 const backup=await validateKnowledgeBackup({version:2,bases:[base],documents:[reread]});
 assert.deepEqual(backup.documents[0].manualCard,manualCard);
 const imported=await f.api('/documents',{body:{...backup.documents[0],id:'restored-paper',baseId:base.id,importing:true}}).then(r=>r.json());
 assert.deepEqual(imported.manualCard,manualCard);
 const full=await f.api('/documents',{body:{id:'full-paper',baseId:base.id,type:'txt',name:'full.txt',size:5,text:'Original text',importing:true}}).then(r=>r.json());
 const fullManual={...manualCard,sourceHash:full.hash};
 const version=await f.api('/documents/full-paper',{method:'PATCH',body:{revision:full.revision,manualCard:fullManual}}).then(r=>r.json());
 assert.equal((await f.api('/artifacts/card%3Afull-paper',{method:'PUT',body:{baseId:base.id,documentId:full.id,documentHash:full.hash,summary:'独立自动卡'}})).status,200);
 assert.equal((await f.api('/documents/full-paper',{method:'PATCH',body:{revision:version.revision,manualCard:{...fullManual,summary:'修改后的人工摘要'}}})).status,200);
 assert.equal((await f.api('/artifacts/card%3Afull-paper').then(r=>r.json())).summary,'独立自动卡');
 f.env.DB.sql.prepare('UPDATE team_documents SET file_key=? WHERE id=?').run('fixture-original','full-paper');
 const changed=await f.api('/documents/full-paper/refresh',{body:{revision:version.revision+1,name:'full.txt',type:'txt',size:5,text:'Replacement text'}}).then(r=>r.json());
 assert.equal(changed.manualCard.summary,'修改后的人工摘要');assert.notEqual(changed.manualCard.sourceHash,changed.hash);
});

test('authenticated card index includes current complete cards, excludes checkpoints and isolates teams',async()=>{
 const f=await setup(),base=await f.api('/bases',{body:{name:'Card index'}}).then(r=>r.json());
 const doc=await f.api('/documents',{body:{id:'one',baseId:base.id,type:'txt',name:'paper.txt',text:'Actual paper text',size:18,importing:true}}).then(r=>r.json());
 const record={status:'complete',documentId:doc.id,documentHash:doc.hash,baseId:base.id,card:{summary:'研究对象',methods:'spectroscopy',evidence:[{quote:'HIDDEN QUOTE'}]},sources:['HIDDEN RAW TEXT']};
 const db=f.env.DB.sql;
 const insert=(key,parts)=>{db.prepare('INSERT INTO team_artifacts(team_id,key,base_id,document_id) VALUES(?,?,?,?)').run(f.teamId,key,base.id,doc.id);for(const [i,text] of parts.entries())db.prepare('INSERT INTO team_artifact_parts(team_id,key,part,text) VALUES(?,?,?,?)').run(f.teamId,key,i,text);};
 insert('checkpoint:one',[JSON.stringify(record)]);
 const json=JSON.stringify(record);
 insert('card:one',[json.slice(0,50),json.slice(50)]);
 const get=()=>f.api('/card-index').then(r=>r.json());
 const page=await get();assert.equal(page.next,null);assert.equal(page.items.length,1);assert.match(page.items[0].searchText,/spectroscopy/);assert.doesNotMatch(JSON.stringify(page),/HIDDEN/);
 const outsider=await f.register();assert.equal((await f.call('/api/teams/'+f.teamId+'/card-index',outsider)).status,403);
 const ownTeam=await f.team(outsider);assert.deepEqual((await f.call('/api/teams/'+ownTeam+'/card-index',outsider).then(r=>r.json())).items,[]);
 db.prepare('DELETE FROM team_artifact_parts WHERE team_id=? AND key=?').run(f.teamId,'card:one');
 const update=db.prepare('INSERT OR REPLACE INTO team_artifact_parts(team_id,key,part,text) VALUES(?,?,0,?)');
 for(const variant of [record,{...record,status:'partial'},{...record,documentHash:'old'}]){
   update.run(f.teamId,'card:one',JSON.stringify(variant));assert.equal((await get()).items.length,variant===record?1:0);
 }
});

test('historical completed cards update only untouched default statuses',async()=>{
 const f=await setup(),base=await f.api('/bases',{body:{name:'历史资料'}}).then(r=>r.json());
 const add=async id=>f.api('/documents',{body:{id,baseId:base.id,type:'txt',name:id+'.txt',text:id+' actual text',size:10,importing:true}}).then(r=>r.json());
 const docs={};for(const id of ['default','edited','reading','stale','pending'])docs[id]=await add(id);
 await f.api('/documents/edited',{method:'PATCH',body:{revision:1,status:'待读',notes:'用户原有笔记'}});
 await f.api('/documents/reading',{method:'PATCH',body:{revision:1,status:'阅读中'}});
 const db=f.env.DB.sql;
 for(const id of ['default','edited','reading','stale']){
  const d=docs[id],card={status:'complete',documentId:id,baseId:base.id,documentHash:id==='stale'?'wrong':d.hash,card:{summary:'真实摘要',evidence:[{sourceId:id+':s1',quote:id}]},coverage:{totalCharacters:d.characters,processedCharacters:d.characters,totalParts:1,processedParts:1}};
  db.prepare('INSERT INTO team_artifacts(team_id,key,base_id,document_id) VALUES(?,?,?,?)').run(f.teamId,'card:'+id,base.id,id);
  db.prepare('INSERT INTO team_artifact_parts(team_id,key,part,text) VALUES(?,?,0,?)').run(f.teamId,'card:'+id,JSON.stringify(card));
  db.prepare("UPDATE team_reading_jobs SET state='complete' WHERE team_id=? AND document_id=?").run(f.teamId,id);
 }
 db.exec(readFileSync(new URL('../drizzle/0005_completed_reading_status.sql',import.meta.url),'utf8'));
 const read=id=>db.prepare("SELECT metadata,revision FROM team_documents WHERE team_id=? AND id=?").get(f.teamId,id);
 assert.equal(JSON.parse(read('default').metadata).status,'已读');assert.equal(read('default').revision,2);
 assert.equal(JSON.parse(read('edited').metadata).status,'待读');assert.equal(JSON.parse(read('edited').metadata).notes,'用户原有笔记');
 assert.equal(JSON.parse(read('reading').metadata).status,'阅读中');
 assert.equal(JSON.parse(read('stale').metadata).status,'待读');
 assert.equal(JSON.parse(read('pending').metadata).status,'待读');
 const manual=await f.api('/documents/default',{method:'PATCH',body:{revision:2,status:'待读'}}).then(r=>r.json());
 assert.equal(manual.status,'待读');assert.equal((await f.api('/documents/default').then(r=>r.json())).status,'待读');
});

test('automatic reading prioritizes new full text, recovers leases and fences stale readers',async()=>{
 const f=await setup(),base=await f.api('/bases',{body:{name:'Reading'}}).then(r=>r.json());
 const add=(id,text)=>f.api('/documents',{body:{id,baseId:base.id,type:'txt',name:id+'.txt',text,size:5,importing:true}}).then(r=>r.json());
 await add('legacy','old paper text');
 f.env.DB.sql.prepare('DELETE FROM team_reading_jobs WHERE document_id=?').run('legacy');
 const fresh=await add('new','another paper');
 await f.api('/documents',{body:{id:'record',baseId:base.id,type:'record',title:'Title only'}});
 const claim=()=>f.api('/reading-jobs/claim',{body:{}}).then(r=>r.json()).then(r=>r.job);
 const submit=(route,job)=>f.api('/reading-jobs/'+route,{body:{documentId:job.documentId,lease:job.lease,sourceSignature:'fixture-signature'}});
 const job=await claim();
 assert.equal(job.documentId,'new');
 assert.equal(await claim(),null);
 assert.equal((await submit('renew',job)).status,200);
 assert.equal((await submit('finish',job)).status,409);
 const put=(lease,status='complete')=>f.api('/artifacts/card%3Anew',{method:'PUT',body:{readingLease:lease,baseId:base.id,documentId:'new',documentHash:fresh.hash,sourceSignature:'fixture-signature',status,card:{summary:'Current result',evidence:[{sourceId:'new:s1',quote:'another paper'}]},coverage:{totalCharacters:fresh.characters,processedCharacters:fresh.characters,totalParts:1,processedParts:1}}});
 assert.equal((await put('obsolete-lease')).status,409);
 assert.equal((await put(undefined)).status,409);
 assert.equal((await put(job.lease,'partial')).status,200);
 assert.equal((await submit('finish',job)).status,409);
 assert.equal((await put(job.lease)).status,200);
 assert.equal('readingLease' in await f.api('/artifacts/card%3Anew').then(r=>r.json()),false);
 f.env.DB.sql.prepare('UPDATE team_reading_jobs SET expires=0 WHERE document_id=?').run('new');
 const replacement=await claim();assert.notEqual(job.lease,replacement.lease);
 assert.equal((await submit('finish',job)).status,409);
 assert.equal((await f.api('/artifacts/card%3Anew',{method:'DELETE',body:{readingLease:job.lease}})).status,409);
 assert.equal((await submit('finish',replacement)).status,200);
  const completed=await f.api('/documents/new').then(r=>r.json());
  assert.equal(completed.status,'已读');
  assert.equal(completed.revision,2);
  assert.equal((await f.api('/documents/new',{method:'PATCH',body:{revision:1,status:'待读'}})).status,409);
  const manual=await f.api('/documents/new',{method:'PATCH',body:{revision:completed.revision,status:'待读',notes:'人工备注'}}).then(r=>r.json());
  assert.equal(manual.status,'待读');
  assert.equal((await f.api('/documents/new').then(r=>r.json())).status,'待读');
 const old=await claim();assert.equal(old.documentId,'legacy');
 // A second client sees the shared cooldown and cannot claim immediately.
 assert.equal((await f.api('/reading-jobs/release',{body:{documentId:old.documentId,lease:old.lease,retryAfterMs:60000}})).status,200);
 assert.equal(await claim(),null);
 assert.equal(f.env.DB.sql.prepare('SELECT attempts FROM team_reading_jobs WHERE document_id=?').get('legacy').attempts,0);
 f.env.DB.sql.prepare('UPDATE team_reading_jobs SET available_at=0 WHERE document_id=?').run('legacy');
 await submit('fail',await claim());
 assert.equal(await claim(),null);
 f.env.DB.sql.prepare('UPDATE team_reading_jobs SET available_at=0 WHERE document_id=?').run('legacy');
 await submit('fail',await claim());
 const jobs=await f.api('/reading-jobs').then(r=>r.json()).then(r=>r.jobs);
 assert.deepEqual(jobs.map(j=>[j.documentId,j.state]),[['legacy','failed'],['new','complete']]);
 await f.api('/reading-jobs/retry',{body:{documentId:'legacy'}});
 const retry=await claim();assert.equal(retry.documentId,'legacy');
 await f.api('/documents/legacy',{method:'DELETE',body:{revision:1}});
 assert.equal((await submit('finish',retry)).status,409);
 assert.equal(await claim(),null);
 f.env.DB.sql.prepare('UPDATE team_documents SET file_key=? WHERE id=?').run('fixture-original','new');
  await f.api('/documents/new/refresh',{body:{revision:manual.revision,name:'new.txt',type:'txt',size:5,text:'Replacement content'}});
 const changed=await claim();assert.equal(changed.documentId,'new');
 assert.equal((await submit('finish',replacement)).status,409);
 assert.equal(await f.api('/artifacts/card%3Anew').then(r=>r.json()),null);
 // Re-extraction can alter literal quotation boundaries while retaining the deduplication hash.
 const previousHash=(await f.api('/documents/new').then(r=>r.json())).hash;
  const refreshed=await f.api('/documents/new/refresh',{body:{revision:manual.revision+1,name:'new.txt',type:'txt',size:5,text:'Replacement\ncontent'}}).then(r=>r.json());
 assert.equal(refreshed.hash,previousHash);
 assert.equal((await submit('renew',changed)).status,409);
 assert.equal((await claim()).documentId,'new');
});
test('registration uses hashed passwords and HttpOnly sessions; login/logout and origin checks',async()=>{const f=fixture(),user=await f.register();const row=f.env.DB.sql.prepare('SELECT * FROM team_users').get();assert.notEqual(row.password_hash,'testing-password-2026');assert.equal(row.password_hash.length,64);let response=await f.call('/api/account/login',{body:{username:user.username,password:'testing-password-2026'}});assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);assert.match(response.headers.get('set-cookie'),/Secure/);assert.equal((await f.call('/api/account/teams',{...user,body:{name:'bad'},origin:'https://evil.invalid'})).status,403);await f.call('/api/account/logout',{...user,body:{}});assert.equal((await f.call('/api/account/session',user).then(r=>r.json())).user,null);});
test('invites are single use, members share records, outsiders cannot read guessed IDs',async()=>{const f=await setup(),member=await f.register(),outsider=await f.register();const invite=await f.api('/invites',{body:{}}).then(r=>r.json());assert.equal((await f.call('/api/account/join',{...member,body:{code:invite.code}})).status,200);assert.equal((await f.call('/api/account/join',{...outsider,body:{code:invite.code}})).status,400);const base=await f.api('/bases',{body:{name:'共同资料'}}).then(r=>r.json());const doc=await f.api('/documents',{body:{baseId:base.id,type:'record',title:'共享记录',notes:'成员可见'}}).then(r=>r.json());const path=`/api/teams/${f.teamId}/documents/${doc.id}`;assert.equal((await f.call(path,member).then(r=>r.json())).notes,'成员可见');assert.equal((await f.call(path,outsider)).status,403);const otherTeam=await f.team(outsider);assert.equal((await f.call(`/api/teams/${otherTeam}/documents/${doc.id}`,outsider)).status,404);assert.equal((await f.call(path,{...member,method:'DELETE',body:{revision:1}})).status,403);});
test('revoked/expired invite and removed members are rejected; changed cookies cannot mutate old account',async()=>{const f=await setup(),member=await f.register();const first=await f.api('/invites',{body:{}}).then(r=>r.json());await f.api('/invites/'+first.id,{method:'DELETE',body:{}});assert.equal((await f.call('/api/account/join',{...member,body:{code:first.code}})).status,400);const invite=await f.api('/invites',{body:{}}).then(r=>r.json());await f.call('/api/account/join',{...member,body:{code:invite.code}});await f.api('/members/'+member.user,{method:'DELETE',body:{}});assert.equal((await f.call(`/api/teams/${f.teamId}/bases`,member)).status,403);assert.equal((await f.api('/bases',{body:{name:'wrong user'},user:member.user})).status,409);});
test('concurrent edits conflict atomically and retain the first saved notes',async()=>{const f=await setup();const base=await f.api('/bases',{body:{name:'资料'}}).then(r=>r.json());const doc=await f.api('/documents',{body:{baseId:base.id,type:'record',title:'笔记'}}).then(r=>r.json());assert.equal((await f.api('/documents/'+doc.id,{method:'PATCH',body:{notes:'first',revision:1}})).status,200);assert.equal((await f.api('/documents/'+doc.id,{method:'PATCH',body:{notes:'stale',revision:1}})).status,409);assert.equal((await f.api('/documents/'+doc.id).then(r=>r.json())).notes,'first');assert.equal(f.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM team_assertions').get().n,0);});
test('original upload/download, chunked text, analysis artifacts and cascading delete survive independent requests',async()=>{const f=await setup(),base=await f.api('/bases',{body:{name:'文献'}}).then(r=>r.json());const text='研究材料与证据。'.repeat(20000),file=new Blob([text]);const form=new FormData();form.set('metadata',JSON.stringify({baseId:base.id,name:'paper.txt',type:'txt',text,size:file.size}));form.set('file',file,'paper.txt');const response=await f.api('/documents',{body:form});assert.equal(response.status,201,await response.clone().text());const doc=await response.json();assert.equal((await f.api('/documents/'+doc.id).then(r=>r.json())).text,text);assert.equal(await f.api('/documents/'+doc.id+'/original').then(r=>r.text()),text);assert.equal(f.files.size,1);const artifact={baseId:base.id,documentId:doc.id,documentHash:doc.hash,summary:'摘要'.repeat(100000)};assert.equal((await f.api('/artifacts/card%3A'+doc.id,{method:'PUT',body:artifact})).status,200);assert.deepEqual(await f.api('/artifacts/card%3A'+doc.id).then(r=>r.json()),artifact);assert.equal((await f.api('/bases/'+base.id,{method:'DELETE',body:{revision:1}})).status,200);assert.equal((await f.api('/documents/'+doc.id)).status,404);assert.deepEqual(await f.api('/artifacts').then(r=>r.json()),[]);await cleanTeamStorage(f.env);assert.equal(f.files.size,0);});
test('file storage failure does not create a document; repeated import does not duplicate',async()=>{const f=await setup(),base=await f.api('/bases',{body:{name:'迁移'}}).then(r=>r.json());f.env.KNOWLEDGE_FILES=undefined;const form=new FormData();form.set('metadata',JSON.stringify({baseId:base.id,name:'a.txt',type:'txt',text:'hello',size:5}));form.set('file',new Blob(['hello']),'a.txt');assert.equal((await f.api('/documents',{body:form})).status,503);assert.deepEqual(await f.api('/documents').then(r=>r.json()),[]);const input={id:'old-id',baseId:base.id,type:'txt',name:'a.txt',text:'hello',size:5,importing:true};assert.equal((await f.api('/documents',{body:input})).status,201);assert.equal((await f.api('/documents',{body:input}).then(r=>r.json())).skipped,true);assert.equal((await f.api('/documents').then(r=>r.json())).length,1);});
test('artifacts cannot refer to another team and incomplete originals are rejected',async()=>{const f=await setup(),other=await f.register(),otherId=await f.team(other);const base=await f.call(`/api/teams/${otherId}/bases`,{...other,body:{name:'private'}}).then(r=>r.json());assert.equal((await f.api('/artifacts/card%3Afake',{method:'PUT',body:{baseId:base.id,documentId:'fake'}})).status,404);const ownBase=await f.api('/bases',{body:{name:'own'}}).then(r=>r.json());const form=new FormData();form.set('metadata',JSON.stringify({baseId:ownBase.id,name:'a.txt',type:'txt',text:'hello',size:10}));form.set('file',new Blob(['hello']),'a.txt');assert.equal((await f.api('/documents',{body:form})).status,400);assert.equal(f.files.size,0);});
test('login attempts are limited and password changes invalidate older sessions',async()=>{const f=fixture(),user=await f.register();const login=await f.call('/api/account/login',{body:{username:user.username,password:'testing-password-2026'}});const oldCookie=login.headers.get('set-cookie').split(';')[0];assert.equal((await f.call('/api/account/password',{...user,body:{currentPassword:'testing-password-2026',password:'different-password-2026'}})).status,200);assert.equal((await f.call('/api/account/session',{cookie:oldCookie}).then(r=>r.json())).user,null);let last;for(let i=0;i<16;i++)last=await f.call('/api/account/login',{body:{username:user.username,password:'wrong-password-2026'}});assert.equal(last.status,429);});
test('migration can restore an original after a previous text-only import',async()=>{const f=await setup(),base=await f.api('/bases',{body:{name:'original recovery'}}).then(r=>r.json());const metadata={id:'restored-doc',baseId:base.id,name:'restored.txt',type:'txt',size:5,text:'hello',importing:true};await f.api('/documents',{body:metadata});const form=new FormData();form.set('metadata',JSON.stringify(metadata));form.set('file',new Blob(['hello']),'restored.txt');const response=await f.api('/documents',{body:form});assert.equal(response.status,201);const doc=await response.json();assert.equal(doc.restoredOriginal,true);assert.equal(await f.api('/documents/restored-doc/original').then(r=>r.text()),'hello');assert.equal((await f.api('/documents').then(r=>r.json())).length,1);});
