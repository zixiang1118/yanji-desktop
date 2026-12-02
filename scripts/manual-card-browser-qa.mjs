import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
const origin='http://127.0.0.1:8803', browser=await chromium.launch({channel:'msedge',headless:true}),ctx=await browser.newContext({viewport:{width:390,height:844}}),page=await ctx.newPage(),errors=[];
page.on('pageerror',e=>errors.push(e.message));
async function post(path,data,method='POST'){const r=await ctx.request.fetch(origin+path,{method,headers:{Origin:origin},data});assert.ok(r.ok(),path+' '+r.status()+' '+await r.text());return r.json();}
try {
 await post('/api/account/register',{username:'manual_'+Date.now().toString(36),displayName:'测试',academicRole:'mentor',password:randomUUID()});
 const team=await post('/api/account/teams',{name:'人工卡测试'}), path='/api/teams/'+team.id,base=await post(path+'/bases',{name:'示例分类'});
 const rec=await post(path+'/documents',{id:'manual-record',title:'仅题录测试',type:'record',baseId:base.id});
 const doc=await post(path+'/documents',{id:'manual-full',name:'全文测试.txt',type:'txt',text:'原文中具有可验证的真实证据。',baseId:base.id,importing:true});
 const auto={status:'complete',documentId:doc.id,documentHash:doc.hash,baseId:base.id,sourceSignature:'fixture',model:'test',updatedAt:new Date().toISOString(),version:1,sourceCoverage:{},card:{summary:'自动卡原摘要',researchQuestion:'问题',methods:'方法',findings:'发现',limitations:'局限',keywords:['关键字'],evidence:[{sourceId:doc.id+':s1',quote:'真实证据'}]},sources:[{sourceId:doc.id+':s1',documentId:doc.id,name:doc.name,chunkIndex:0,text:'原文中具有可验证的真实证据。'}],coverage:{processedParts:1,totalParts:1,processedCharacters:doc.characters,totalCharacters:doc.characters,sourceLimited:false,warnings:[]}};
 await post(path+'/artifacts/'+encodeURIComponent('card:'+doc.id),auto,'PUT');
 await page.goto(origin+'/#knowledge');await page.locator('[data-document-id="manual-record"]').waitFor();
 await page.locator('[data-document-id="manual-record"] [data-action=ka-document]').click();
 await page.locator('#ka-manual-summary').fill('仅题录人工摘要');await page.locator('#ka-manual-findings').fill('人工结论');await page.locator('#ka-manual-form [type=submit]').click();
 await page.getByText('人工整理',{exact:true}).waitFor();assert.ok(await page.getByText('仅题录人工摘要').isVisible());
 await page.screenshot({path:'D:/科研agent/outputs/manual-card-mobile-viewport.png',animations:'disabled'});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'D:/科研agent/outputs/manual-card-desktop-viewport.png',animations:'disabled'});await page.setViewportSize({width:390,height:844});
 await page.reload();await page.locator('[data-document-id="manual-record"]').waitFor();
 let prior=await ctx.request.get(origin+path+'/documents/manual-record').then(r=>r.json());
 await post(path+'/documents/manual-record',{revision:prior.revision,notes:'他人较新的笔记'},'PATCH');
 await page.locator('[data-document-id="manual-record"] [data-action=kb-view-document]').first().click();
 assert.equal(await page.locator('#kb-record-notes').inputValue(),'他人较新的笔记');
 await page.locator('[data-action=kb-record-card]').click();await page.getByText('仅题录人工摘要').waitFor();
 const untouched=await ctx.request.get(origin+path+'/documents/manual-record').then(r=>r.json());assert.equal(untouched.revision,prior.revision+1);
 await page.locator('[data-action=ka-edit-manual]').click();await page.locator('#ka-manual-summary').fill('应保留的草稿');
 let live=await ctx.request.get(origin+path+'/documents/manual-record').then(r=>r.json());
 await post(path+'/documents/manual-record',{revision:live.revision,notes:'另一位成员并发编辑'},'PATCH');
 await page.locator('#ka-manual-form [type=submit]').click();await page.locator('#ka-manual-error').filter({hasText:/刷新|版本|变化/}).waitFor();assert.equal(await page.locator('#ka-manual-summary').inputValue(),'应保留的草稿');
 await page.locator('[data-action=ka-cancel-manual]').click();await page.locator('[data-action=close-modal]').last().click();
 await page.locator('[data-document-id="manual-full"] [data-action=ka-document]').click();await page.getByText('自动卡原摘要').waitFor();
 await page.locator('[data-action=ka-edit-manual]').click();assert.equal(await page.locator('#ka-manual-summary').inputValue(),'自动卡原摘要');await page.locator('#ka-manual-summary').fill('已编辑摘要');await page.locator('#ka-manual-form [type=submit]').click();await page.getByText('人工整理',{exact:true}).waitFor();await page.locator('[data-action=ka-view-generated]').click();await page.getByText('自动卡原摘要').waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);assert.deepEqual(errors,[]);
 console.log('PASS 仅题录手动输入、刷新、并发冲突草稿、自动卡独立保留、手机布局');
} finally {await browser.close();}

