import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

const origin=new URL(process.argv[2]||'http://127.0.0.1:8803').origin;
assert.ok(['127.0.0.1','localhost'].includes(new URL(origin).hostname));
const browser=await chromium.launch({channel:'msedge',headless:true});
const owner=await browser.newContext(),member=await browser.newContext();
const suffix=randomUUID(), provider='https://status-qa.invalid', key='mock-'+suffix;
let releaseModel, arrived, failNextList=false, failedLists=0;
const modelGate=new Promise(resolve=>releaseModel=resolve),modelArrived=new Promise(resolve=>arrived=resolve);
const errors=[];
owner.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
member.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
await owner.route('**/*',async route=>{
 const req=route.request(),u=new URL(req.url());
 if(u.origin===provider){
   arrived();await modelGate;
   const prompt=req.postDataJSON().messages.at(-1).content;
   const candidates=JSON.parse(prompt.split('\n原文候选：')[1].split('\n')[0]);
   return route.fulfill({json:{choices:[{index:0,finish_reason:'stop',message:{content:JSON.stringify({summary:'模拟摘要',researchQuestion:'研究问题',methods:'实验',findings:'观察结果',limitations:'范围有限',keywords:['实验'],evidence:[{anchorId:candidates[0].anchorId}]})}}]}});
 }
 if(u.origin===origin && u.pathname.endsWith('/reading-jobs/finish')){
   const response=await route.fetch();failNextList=true;return route.fulfill({response});
 }
 if(u.origin===origin && /\/api\/teams\/[^/]+\/documents$/.test(u.pathname) && req.method()==='GET' && failNextList){
   failNextList=false;failedLists++;return route.fulfill({status:503,json:{error:'模拟暂时失败'}});
 }
 return route.continue();
});
async function post(context,path,data){const r=await context.request.post(origin+path,{headers:{Origin:origin},data});assert.ok(r.ok(),path+' '+r.status());return r.json();}
async function until(fn,label,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,150));}throw Error('Timed out: '+label);}
async function badge(page,id,status){await until(async()=>await page.locator(`[data-document-id="${id}"] .kb-badge`).textContent().catch(()=>null)===status,`badge ${status}`);}
try{
 await post(owner,'/api/account/register',{username:'status_owner_'+suffix.replaceAll('-','').slice(0,15),displayName:'测试',academicRole:'mentor',password:'qa-'+suffix});
 const team=await post(owner,'/api/account/teams',{name:'状态验收'}), path='/api/teams/'+team.id;
 const invite=await post(owner,path+'/invites',{}),base=await post(owner,path+'/bases',{name:'验收分类'});
 await post(member,'/api/account/register',{username:'status_member_'+suffix.replaceAll('-','').slice(0,15),displayName:'成员',academicRole:'student',password:'qa-'+suffix});
 await post(member,'/api/account/join',{code:invite.code});
 const text='本研究采用对照实验，观察到材料在恒温条件下保持稳定。';
 const doc=await post(owner,path+'/documents',{baseId:base.id,name:'状态验收.txt',type:'txt',text,size:new TextEncoder().encode(text).length,importing:true});
 const a=await owner.newPage(),b=await member.newPage();
 await Promise.all([a.goto(origin+'/#knowledge'),b.goto(origin+'/#knowledge')]);
 await badge(a,doc.id,'待读');await badge(b,doc.id,'待读');
 await a.evaluate(async({provider,key})=>{const m=await import('/model-store.js');await m.saveConfiguredModel({id:'qa-model',name:'验收模型',model:'qa-model',baseUrl:provider+'/v1'},key);(await import('/knowledge-auto-reader.js')).autoReader.credentialsChanged();},{provider,key});
 await modelArrived;releaseModel();
 await badge(a,doc.id,'已读');assert.equal(failedLists,1,'one document refresh failed then was retried');
 await a.locator('[data-action=kb-toggle-categories]').click();
 assert.equal(await a.locator('.kb-sidebar-stats > div:last-child strong').textContent(),'1');
 await a.locator('#kb-status-filter').selectOption({label:'已读'});assert.equal(await a.locator(`[data-document-id="${doc.id}"]`).count(),1);
 await a.locator('#kb-status-filter').selectOption({label:'待读'});assert.equal(await a.locator(`[data-document-id="${doc.id}"]`).count(),0);
 console.log('PASS completion updates badge, count and filters after a transient metadata error');
 await b.evaluate(async()=>(await import('/knowledge-auto-reader.js')).autoReader.wake());await badge(b,doc.id,'已读');
 console.log('PASS another member sees completion without reloading');
 await a.reload();await badge(a,doc.id,'已读');
 const current=await owner.request.get(origin+path+'/documents/'+doc.id).then(r=>r.json());
 const r=await owner.request.patch(origin+path+'/documents/'+doc.id,{headers:{Origin:origin},data:{revision:current.revision,status:'待读'}});assert.equal(r.status(),200);
 await a.reload();await badge(a,doc.id,'待读');
 await a.evaluate(async()=>(await import('/knowledge-auto-reader.js')).autoReader.wake());await new Promise(r=>setTimeout(r,1500));
 assert.equal((await owner.request.get(origin+path+'/documents/'+doc.id).then(r=>r.json())).status,'待读');
 await badge(a,doc.id,'待读');console.log('PASS refresh preserves manual status override');assert.deepEqual(errors,[]);
}finally{releaseModel();await browser.close();}
