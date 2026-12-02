import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
const origin=process.argv[2]||'http://127.0.0.1:8793';
const output=new URL(process.argv[3]||'../../../outputs/team-registration-20261101/browser/',import.meta.url);await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const errors=[],checks=[],suffix=Date.now().toString(36);
const contexts=[],testUserIds=[];let testTeamId;
async function page(){const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin+'/#knowledge');await page.locator('[data-team-action=account]').waitFor();return page;}
async function alignment(page,kind){
 await page.locator('.modal').evaluate(async el=>{await Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished));});
 const boxes=await page.locator('[data-team-form='+kind+'] .form-field input, [data-team-form='+kind+'] > .primary-button').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right};}));
 assert.ok(boxes.length>=3);for(const box of boxes){assert.ok(Math.abs(box.left-boxes[0].left)<1);assert.ok(Math.abs(box.right-boxes[0].right)<1);}
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
}
async function register(page,name,academicRole=name==='qa_owner'?'mentor':'student'){
 await page.locator('[data-team-action=account]').click();
 if(name==='qa_owner'){await alignment(page,'login');await page.locator('.modal').screenshot({path:fileURLToPath(new URL('login-desktop.png',output)),animations:'disabled'});}
 await page.locator('[data-team-action=register]').click();
 await page.locator('#team-username').fill(name+'_'+suffix);await page.locator('#team-displayName').fill(name);await page.locator('#team-password').fill('qa-password-2026-'+suffix);
 assert.equal(await page.locator('[data-team-form=register]').evaluate(form=>form.checkValidity()),false);
 await page.locator('input[name=academicRole][value=student]').check();await page.locator('input[name=academicRole][value='+academicRole+']').check();
 assert.equal(await page.locator('[data-team-form=register]').evaluate(form=>form.checkValidity()),true);
 if(name==='qa_owner'){
  await alignment(page,'register');await page.locator('.modal').screenshot({path:fileURLToPath(new URL('registration-desktop.png',output)),animations:'disabled'});
  await page.setViewportSize({width:390,height:844});await alignment(page,'register');await page.screenshot({path:fileURLToPath(new URL('registration-mobile.png',output)),animations:'disabled'});
  await page.setViewportSize({width:1440,height:1000});checks.push('Login and registration fields/buttons align on desktop and 390px mobile; identity selection is required');
 }
 await page.locator('[data-team-form=register] [type=submit]').click();await page.getByRole('button',{name:'账号与课题组',exact:true}).waitFor();const user=(await state(page)).user;assert.equal(user.academicRole,academicRole);testUserIds.push(user.id);
}

async function state(page){return page.evaluate(async()=>{const m=await import('/team-client.js');await m.initTeam();return m.teamState;});}
async function request(page,path,body,method){return page.evaluate(async({path,body,method})=>{const m=await import('/team-client.js');return m.teamRequest(path,{body,method:method||(body?'POST':'GET')});},{path,body,method});}
try{
 const owner=await page();await register(owner,'qa_owner');
 if(process.argv.includes('--legacy')){
  assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(origin).port,'8793');const id=(await state(owner)).user.id;assert.match(id,/^[a-f0-9-]{36}$/);
  execFileSync(process.execPath,[path.resolve('node_modules/wrangler/bin/wrangler.js'),'d1','execute','DB','--local','--persist-to','.wrangler/team-registration-state','--command',"UPDATE team_users SET academic_role=NULL WHERE id='"+id+"'"],{stdio:'pipe'});
  await owner.reload();await owner.locator('[data-team-action=account]').click();await owner.locator('[data-team-form=identity]').waitFor();await owner.locator('input[name=academicRole][value=mentor]').check();await owner.locator('[data-team-form=identity] [type=submit]').click();await owner.locator('[data-team-form=identity]').waitFor({state:'detached'});await owner.getByRole('button',{name:'账号与课题组',exact:true}).waitFor();assert.equal((await state(owner)).user.academicRole,'mentor');checks.push('Legacy account chooses identity once through the real account UI');
 }

 await owner.locator('[data-team-action=account]').click();await owner.locator('[data-team-action=create]').click();await owner.locator('#team-name').fill('课题组共享验收 '+suffix);await owner.locator('[data-team-form=create] [type=submit]').click();await owner.locator('.team-panel strong').filter({hasText:'课题组共享验收'}).waitFor();
 await owner.locator('[data-team-action=account]').click();await owner.locator('[data-team-action=invite]').click();const code=await owner.locator('.team-invite-code').inputValue();assert.equal(code.length,64);await owner.keyboard.press('Escape');checks.push('UI registration, team creation and one-use invitation');
 const member=await page();await register(member,'qa_member');await member.locator('[data-team-action=account]').click();await member.locator('[data-team-action=join]').click();await member.locator('#team-code').fill(code);await member.locator('[data-team-form=join] [type=submit]').click();await member.locator('.team-panel strong').filter({hasText:'课题组共享验收'}).waitFor();
 await member.reload();assert.equal((await state(member)).user.academicRole,'student');await member.locator('[data-team-action=account]').click();assert.equal(await member.locator('[data-team-action=invite]').count(),0);await member.keyboard.press('Escape');
 const deniedInvite=await member.evaluate(async()=>{const {teamState}=await import('/team-client.js');return (await fetch('/api/teams/'+teamState.activeTeam.id+'/invites',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({academicRole:'mentor',role:'admin'})})).status;});assert.equal(deniedInvite,403);checks.push('Student identity survives reload; invitation button is absent and forged API creation is denied');
 await owner.locator('[data-action=kb-toggle-categories]').click();await owner.locator('[data-action=kb-new-base]').first().click();await owner.locator('#kb-name').fill('共享文献');await owner.locator('#kb-description').fill('跨设备验收');await owner.locator('#kb-base-form [type=submit]').click();await owner.locator('#kb-base-form').waitFor({state:'detached'});
 const text='跨设备共享全文：本研究讨论材料催化过程、实验条件及可重复的研究结论。';await owner.locator('#kb-files').setInputFiles({name:'shared-research.txt',mimeType:'text/plain',buffer:Buffer.from(text)});await owner.locator('.kb-document').filter({hasText:'shared-research.txt'}).waitFor();
 await member.reload();await member.locator('.kb-document').filter({hasText:'shared-research.txt'}).waitFor();const docs=await request(member,'/documents'),doc=docs.find(d=>d.name==='shared-research.txt');assert.ok(doc.hasOriginal);const full=await request(member,'/documents/'+doc.id);assert.equal(full.text,text);
 const bytes=await member.evaluate(async id=>{const {teamRequest}=await import('/team-client.js');return (await teamRequest('/documents/'+id+'/original',{raw:true})).text();},doc.id);assert.equal(bytes,text);checks.push('Independent browser session sees the uploaded original and full text after reload');
 await member.evaluate(async id=>{const store=await import('/knowledge-store.js');await store.getKnowledgeDocument(id);await store.updateKnowledgeDocument(id,{notes:'组成员补充的共同笔记'});},doc.id);await owner.reload();assert.equal((await request(owner,'/documents/'+doc.id)).notes,'组成员补充的共同笔记');checks.push('Shared notes persist across sessions');
 const card={baseId:doc.baseId,documentId:doc.id,documentHash:doc.hash,status:'complete',model:'qa-fixture',updatedAt:new Date().toISOString(),version:1,sourceSignature:'qa',sourceCoverage:full.coverage||{},card:{summary:'资料的共同摘要',keywords:[],evidence:[]},sources:[],coverage:{processedParts:1,totalParts:1,processedCharacters:text.length,totalCharacters:text.length,warnings:full.warnings||[]}};
 await request(owner,'/artifacts/card%3A'+doc.id,card,'PUT');const readCard=await member.evaluate(async id=>(await import('/knowledge-analysis-store.js')).getDocumentCard(id),doc.id);assert.equal(readCard.card.summary,'资料的共同摘要');checks.push('Validated literature card is visible in another session');
 const outsider=await page();await register(outsider,'qa_outside');const teamId=(await state(owner)).activeTeam.id;testTeamId=teamId;const rejected=await outsider.evaluate(async({teamId,id})=>(await fetch(`/api/teams/${teamId}/documents/${id}`)).status,{teamId,id:doc.id});assert.equal(rejected,403);checks.push('Outsider cannot access guessed team and document IDs');
 await member.evaluate(async()=>{const local=await import('/knowledge-local-store.js');const base=await local.createKnowledgeBase({name:'旧浏览器资料'});const file=new File(['本地历史原文'],'local-history.txt',{type:'text/plain'});await local.addKnowledgeDocument(base.id,{name:file.name,type:'txt',text:'本地历史原文',size:file.size},file);});
 await member.locator('[data-team-action=migrate]').click();await member.locator('[data-team-action=migrate-confirm]').click();await member.locator('[data-team-action=migrate-confirm]').waitFor({state:'detached',timeout:30000});assert.ok((await request(owner,'/documents')).some(d=>d.name==='local-history.txt'));const localStillExists=await member.evaluate(async()=>{const m=await import('/knowledge-local-store.js');return (await m.listKnowledgeDocuments()).some(d=>d.name==='local-history.txt');});assert.equal(localStillExists,true);const before=(await request(owner,'/documents')).length;await member.evaluate(async()=>(await import('/knowledge-remote-store.js')).migrateLocalKnowledge());assert.equal((await request(owner,'/documents')).length,before);checks.push('Explicit browser migration preserves originals and is retryable without duplicates');
 const hits=await member.evaluate(async id=>(await import('/knowledge-store.js')).searchKnowledge('材料催化',[id]),doc.baseId);assert.ok(hits.some(hit=>hit.documentId===doc.id));checks.push('Knowledge retrieval uses server text');
 const inventory=await member.evaluate(async()=>{const {knowledge}=await import('/knowledge-ui.js');return knowledge.retrieve('你可以看到课题组知识库吗');});assert.equal(inventory.status,'inventory');assert.equal(inventory.inventory.totalDocuments,(await request(owner,'/documents')).length);
 const overview=await member.evaluate(async()=>{const {knowledge}=await import('/knowledge-ui.js');return knowledge.retrieve('我的知识库有哪些论文');});assert.equal(overview.status,'overview');assert.ok(overview.overview.catalog.some(item=>!item.hasText));checks.push('Shared inventory and overview include metadata-only records without calling models');
 const isolation=await member.evaluate(async()=>{const local=await import('/knowledge-local-store.js');return (await local.listKnowledgeDocuments()).some(d=>d.name==='shared-research.txt');});assert.equal(isolation,false);checks.push('Cloud uploads are not written into the browser source database');
 const prior=await request(owner,'/documents/'+doc.id);await request(owner,'/documents/'+doc.id,{revision:prior.revision,notes:'Cloud edit'},'PATCH');let conflict=false;try{await request(member,'/documents/'+doc.id,{revision:prior.revision,notes:'Stale edit'},'PATCH');}catch{conflict=true;}assert.equal(conflict,true);assert.equal((await request(member,'/artifacts/card%3A'+doc.id)).card.summary,'资料的共同摘要');checks.push('Stale edits are rejected and note edits retain shared literature cards');
 await owner.reload();await owner.locator('.kb-document').filter({hasText:'shared-research.txt'}).waitFor();await owner.screenshot({path:fileURLToPath(new URL('desktop.png',output)),fullPage:true});await member.setViewportSize({width:390,height:844});await member.reload();await member.locator('.team-panel').waitFor();assert.equal(await member.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await member.screenshot({path:fileURLToPath(new URL('mobile.png',output)),fullPage:true});checks.push('Desktop and 390px mobile layouts have no horizontal overflow');
 const memberId=(await state(member)).user.id;await request(owner,'/members/'+memberId,{},'DELETE');let removed=false;try{await request(member,'/documents');}catch{removed=true;}assert.equal(removed,true);checks.push('Removed member loses access on the next request');
 await owner.locator('[data-team-action=account]').click();await owner.locator('[data-team-action=logout]').click();await owner.getByRole('button',{name:'登录 / 注册',exact:true}).waitFor();assert.equal((await owner.evaluate(async()=>fetch('/api/account/session').then(r=>r.json()))).user,null);checks.push('Logout clears the authenticated session');
 assert.deepEqual(errors,[]);await fs.writeFile(new URL('browser-report.json',output),JSON.stringify({checks,errors,origin,testTeamId,testUserIds},null,2));console.log(JSON.stringify({passed:checks.length,checks,errors},null,2));
}finally{await browser.close();}
