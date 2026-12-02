// Isolated paper deliverable acceptance checks. The optional URL targets the
// deployed static assets; account/model endpoints remain synthetic throughout.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {unzipSync,strFromU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';

const root=path.resolve(fileURLToPath(new URL('../public/',import.meta.url)));
const output=process.env.PAPER_DELIVERABLE_QA_OUTPUT||path.resolve(root,'../../../outputs/paper-deliverables-20261117/qa');
const sections=['abstract','introduction','methods','results','discussion','conclusion'];
const names={abstract:'摘要',introduction:'引言',methods:'方法',results:'结果',discussion:'讨论',conclusion:'结论'};
const checks=[],records=[],errors=[],resources=[],blocked=[],downloads=[],layouts=[];
const bodyFor=section=>`${names[section]}正文：本研究采用24份合成验收样本，每组12份。描述性差异为15%，没有提供推断统计，不作因果推断。\n\n本段仅用于检验正文与说明的分离，不代表真实科研结论。BODY_${section}_TAIL`;
const textFor=section=>`为您整理如下。PREAMBLE_${section}\n\n[YANJI_PAPER_BODY:${section}]\n${bodyFor(section)}\n[/YANJI_PAPER_BODY]\n\n[YANJI_PAPER_NOTES]\n修改说明：保留已有数字；请补充真实文献。NOTE_${section}_MUST_NOT_EXPORT\n[/YANJI_PAPER_NOTES]`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf','.json':'application/json','.md':'text/markdown'};
let pdfBytes;
const json=(response,value,status=200)=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});response.end(JSON.stringify(value));};
function modelResponse(input){
  const system=String(input.messages[0]?.content||''),last=String(input.messages.findLast(message=>message.role==='user')?.content||'');
  const section=system.match(/\[YANJI_WRITING_SKILLS:([a-z]+)\]/)?.[1]||'';
  const kind=section?'paper':system.includes('skillIds')?'classifier':'chat';
  records.push({kind,section,input});
  const content=kind==='classifier'?'{"skillIds":[]}':last.includes('QA_NOTES_ONLY')?'[YANJI_PAPER_NOTES]\n目前只提供了选题方向，请补充研究对象、方法和主要结果。NOTES_ONLY_NO_DRAFT\n[/YANJI_PAPER_NOTES]':last.includes('QA_MALFORMED')?'[YANJI_PAPER_BODY:discussion]\nWRONG_SECTION_MUST_NOT_EXPORT\n[/YANJI_PAPER_BODY]':section?textFor(section):'日常说明与正文保持完整。DAILY_COMPLETE_482';
  return {choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]};
}
const server=http.createServer(async(request,response)=>{
  try{
    const url=new URL(request.url,'http://127.0.0.1');response.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/account/session')return json(response,{user:null,teams:[],filesReady:false});
    if(url.pathname==='/__qa/v1/chat/completions'){let raw='';for await(const chunk of request)raw+=chunk;return json(response,modelResponse(JSON.parse(raw)));}
    if(url.pathname==='/__qa/current.pdf'&&pdfBytes){response.writeHead(200,{'Content-Type':'application/pdf'});response.end(pdfBytes);return;}
    if(url.pathname.startsWith('/api/'))return json(response,{error:'Synthetic fixture blocks account and application APIs'},404);
    const target=path.resolve(root,decodeURIComponent(url.pathname).replace(/^\/+/, '')||'index.html');
    if(target!==root&&!target.startsWith(root+path.sep))return json(response,{error:'Forbidden'},403);
    const bytes=await readFile(target);response.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});response.end(bytes);
  }catch(error){if(!response.destroyed)json(response,{error:error.message},404);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin='http://127.0.0.1:'+server.address().port;
const origin=process.argv[2]?new URL(process.argv[2]).origin:fixtureOrigin;
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1096,height:703},acceptDownloads:true});
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin){
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
    if(url.pathname==='/__qa/v1/chat/completions')return route.fulfill({json:modelResponse(route.request().postDataJSON())});
    if(url.pathname==='/__qa/current.pdf'&&pdfBytes)return route.fulfill({contentType:'application/pdf',body:pdfBytes});
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Isolated QA blocks application APIs'}});
    return route.continue();
  }
  if(!['http:','https:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{
  if(!localStorage.getItem('paper-deliverable-qa-initialized')){
    localStorage.setItem('yanji-knowledge-scope','off');localStorage.setItem('yanji-selected-figure-skills-v2','[]');
    localStorage.setItem('yanji-skill-selection-mode-v1','auto');localStorage.setItem('paper-deliverable-qa-initialized','1');
  }
});
const page=await context.newPage();page.setDefaultTimeout(30000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400&&!response.url().includes('/__qa/'))resources.push({status:response.status(),url:response.url()});});
const check=name=>{checks.push(name);console.log('PASS '+name);};
const state=()=>page.evaluate(()=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat);return {data,chat,last:chat?.messages?.at(-1)};});
const reply=index=>page.locator('.chat-message').filter({has:page.locator(`[data-reply-index="${index}"]`)});
async function complete(question){await page.waitForFunction(question=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat);return chat?.messages.at(-2)?.text===question&&chat.messages.at(-1)?.status==='complete'&&!document.querySelector('[data-action="stop-generation"]');},question);}
async function ask(question){const start=records.length;await page.locator('#question').fill(question);await page.locator('#send').click();await complete(question);const result=await state();return {...result,index:result.chat.messages.length-1,requests:records.slice(start)};}
async function choose(section){await page.locator(`[data-action="paper-mode"][data-section="${section}"]`).click();await page.waitForFunction(section=>document.querySelector(`[data-action="paper-mode"][data-section="${section}"]`)?.getAttribute('aria-pressed')==='true',section);}
async function openChat(id){await page.locator(`[data-action="open-chat"][data-id="${id}"]`).first().click();await page.waitForFunction(id=>JSON.parse(localStorage.getItem('yanji-workspace-v1')).currentChat===id,id);}
async function importBackup(backup){
  await page.locator('[data-action="settings"]:visible').first().click();await page.locator('#backup-file').waitFor({state:'attached'});
  await page.locator('#backup-file').setInputFiles({name:'paper-drafts-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.waitForFunction(()=>!document.querySelector('#backup-file')||!document.querySelector('#backup-file').value);
  assert.equal(await page.locator('#import-error').count()?await page.locator('#import-error').textContent():'','');
  if(await page.locator('#modal-root [data-action="close-modal"]:visible').count())await page.locator('#modal-root [data-action="close-modal"]:visible').last().click();
}
async function download(index,format,name){
  const count=records.length,action=format==='pdf'?'download-pdf-reply':'download-word-reply';
  const pending=page.waitForEvent('download',{timeout:120000});await page.locator(`[data-action="${action}"][data-index="${index}"]`).click();
  const item=await pending,file=path.join(output,name);await item.saveAs(file);const bytes=await readFile(file);
  assert.equal(records.length,count,'packaging an existing draft must not call a model');
  downloads.push({file:name,suggestedFilename:item.suggestedFilename(),bytes:bytes.length});return bytes;
}
function docxText(bytes){assert.equal(bytes.subarray(0,2).toString(),'PK');const files=unzipSync(bytes),xml=strFromU8(files['word/document.xml']);return [...xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(match=>match[1].replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')).join('');}
async function inspectPdf(bytes){
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');pdfBytes=bytes;
  const preview=await context.newPage();await preview.goto(origin,{waitUntil:'domcontentloaded'});
  const result=await preview.evaluate(async()=>{
    const pdfjs=await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc=location.origin+'/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
    const data=new Uint8Array(await (await fetch('/__qa/current.pdf')).arrayBuffer());
    const pdf=await pdfjs.getDocument({data,isEvalSupported:false,verbosity:0,cMapUrl:location.origin+'/vendor/pdfjs-6.4.299/cmaps/',cMapPacked:true,standardFontDataUrl:location.origin+'/vendor/pdfjs-6.4.299/standard_fonts/'}).promise;
    const texts=[];for(let n=1;n<=pdf.numPages;n++){const p=await pdf.getPage(n),content=await p.getTextContent();texts.push(content.items.map(item=>item.str||'').join(''));}
    document.body.innerHTML='<main style="width:max-content;margin:auto" id="pdf-qa"></main>';document.body.style.cssText='margin:0;background:#ddd';
    const p=await pdf.getPage(1),viewport=p.getViewport({scale:1.25}),canvas=document.createElement('canvas');canvas.id='pdf-first';canvas.width=viewport.width;canvas.height=viewport.height;
    document.querySelector('#pdf-qa').append(canvas);await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
    return {pages:pdf.numPages,text:texts.join('\n')};
  });
  await preview.locator('#pdf-first').screenshot({path:path.join(output,'abstract-pdf-render.png')});await preview.close();pdfBytes=null;
  await writeFile(path.join(output,'abstract-pdf-text.txt'),result.text);return result;
}
function assertOnlyBody(text,section){assert.ok(text.includes(`BODY_${section}_TAIL`));assert.ok(!text.includes('MUST_NOT_EXPORT'));assert.ok(!text.includes('PREAMBLE_'));assert.ok(!text.includes('YANJI_PAPER'));}

try{
  await page.goto(origin+'/#writing',{waitUntil:'domcontentloaded'});await page.locator('#question').waitFor();
  await page.evaluate(async base=>{const {saveConfiguredModel}=await import('/model-store.js');await saveConfiguredModel({id:'paper-export-qa',name:'Synthetic paper model',model:'paper-export-qa',baseUrl:base+'/__qa/v1'},'synthetic-paper-export-key');},origin);
  assert.equal(await page.locator('[data-action="paper-example"]').count(),0);
  assert.equal(await page.locator('[data-action="paper-mode"]').count(),6);assert.equal(await page.locator('#question-form [data-action="paper-mode"]').count(),0);
  check('duplicate writing example entry is removed and modes remain below the composer');
  let paperChatId;const indexes={};
  for(const section of sections){
    await choose(section);const result=await ask(`根据合成材料起草${names[section]}。QA_DRAFT_${section}`);paperChatId=result.chat.id;indexes[section]=result.index;
    const card=reply(result.index).locator('.paper-draft-card');await card.waitFor();const body=await card.locator('.paper-draft-body').innerText();assertOnlyBody(body,section);
    const notes=reply(result.index).locator('.paper-reply-notes');assert.ok(await notes.count());assert.ok((await notes.textContent()).includes(`NOTE_${section}_MUST_NOT_EXPORT`));
    const outputRequest=result.requests.find(item=>item.kind==='paper');assert.ok(outputRequest.input.messages[0].content.includes(`[YANJI_PAPER_BODY:${section}]`));
    const bytes=await download(result.index,'docx',section+'-body-only.docx');assertOnlyBody(docxText(bytes),section);
    check(`${section} has a separate draft card and its actual Word file excludes all model notes and protocol markers`);
  }
  await choose('discussion');const oldAbstract=await download(indexes.abstract,'docx','abstract-after-mode-switch.docx');assertOnlyBody(docxText(oldAbstract),'abstract');
  const pdf=await inspectPdf(await download(indexes.abstract,'pdf','abstract-body-only.pdf'));assertOnlyBody(pdf.text,'abstract');assert.ok(pdf.text.includes('24'));
  check('old abstract export keeps its own section after mode switching and PDF contains only its searchable body');
  await choose('abstract');const notesOnly=await ask('QA_NOTES_ONLY 请说明起草还缺什么材料。');
  assert.equal(await reply(notesOnly.index).locator('[data-action="download-word-reply"],[data-action="download-pdf-reply"]').count(),0);
  assert.equal(await reply(notesOnly.index).locator('.paper-draft-card').count(),0);assert.ok((await reply(notesOnly.index).textContent()).includes('NOTES_ONLY_NO_DRAFT'));
  check('a clarification-only answer has no misleading draft or download action');
  const malformed=await ask('QA_MALFORMED 请起草摘要。');assert.equal(await reply(malformed.index).locator('[data-action="download-word-reply"],[data-action="download-pdf-reply"]').count(),0);
  check('a mismatched section marker cannot silently become an exportable abstract');

  await page.evaluate(()=>{
    const original=window.fetch;window.__paperQaOriginalFetch=original;
    window.fetch=async function(input,init){
      const url=typeof input==='string'?input:input?.url||String(input);
      if(url.includes('/__qa/v1/chat/completions')&&String(init?.body).includes('QA_STREAM_BODY')){
        const encoder=new TextEncoder();let controller;
        const push=value=>controller.enqueue(encoder.encode('data: '+JSON.stringify({choices:[{index:0,delta:{content:value},finish_reason:null}]})+'\n\n'));
        const stream=new ReadableStream({start(c){controller=c;push('[YANJI_PAPER_BODY:abstract]\n流式摘要正文。STREAM_BODY_PART');},cancel(){window.__paperQaFinishStream=null;}});
        window.__paperQaFinishStream=()=>{push('_TAIL\n[/YANJI_PAPER_BODY]\n[YANJI_PAPER_NOTES]\nSTREAM_NOTE_MUST_NOT_EXPORT\n[/YANJI_PAPER_NOTES]');controller.enqueue(encoder.encode('data: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n'));controller.close();window.__paperQaFinishStream=null;};
        return new Response(stream,{headers:{'Content-Type':'text/event-stream'}});
      }
      return original.call(this,input,init);
    };
  });
  const streamingQuestion='QA_STREAM_BODY 根据既有材料撰写摘要。';await page.locator('#question').fill(streamingQuestion);await page.locator('#send').click();
  await page.waitForFunction(()=>!!window.__paperQaFinishStream&&document.querySelector('.paper-draft-body')?.textContent!==undefined&&[...document.querySelectorAll('.paper-draft-body')].some(n=>n.textContent.includes('STREAM_BODY_PART')));
  const streamIndex=(await state()).chat.messages.length-1;assert.equal(await reply(streamIndex).locator('[data-action="download-word-reply"],[data-action="download-pdf-reply"]').count(),0);
  assert.ok(!(await reply(streamIndex).innerText()).includes('YANJI_PAPER'));
  await page.evaluate(()=>window.__paperQaFinishStream());await complete(streamingQuestion);
  assert.ok((await reply(streamIndex).locator('.paper-draft-body').innerText()).includes('STREAM_BODY_PART_TAIL'));
  const streamDoc=docxText(await download(streamIndex,'docx','stream-completed-body.docx'));assert.ok(streamDoc.includes('STREAM_BODY_PART_TAIL'));assert.ok(!streamDoc.includes('STREAM_NOTE'));
  await page.evaluate(()=>{window.fetch=window.__paperQaOriginalFetch;delete window.__paperQaOriginalFetch;});
  check('streamed prose is prominent without visible delimiters and becomes downloadable only after completion');

  const legacyText='下面为您提供一段摘要，供修改参考。\n\nLEGACY_PLAIN_BODY：本研究依据24份合成材料。\n\n写作建议：请补充研究设计。LEGACY_PLAIN_NOTE_MUST_NOT_EXPORT';
  const backup={version:1,projects:[],papers:[],experiments:[],tasks:[],chats:[
    {id:'qa-legacy-unmarked',title:'需要确认的旧摘要',project:'',created:'2026-11-17',workspace:'paper',paperSection:'abstract',messages:[{role:'user',text:'请写摘要。',workspace:'paper',paperSection:'abstract'},{role:'assistant',text:legacyText,workspace:'paper',paperSection:'abstract',status:'complete'}]},
    {id:'qa-legacy-heading',title:'有标题的旧摘要',project:'',created:'2026-11-17',workspace:'paper',paperSection:'abstract',messages:[{role:'user',text:'请写摘要。',workspace:'paper',paperSection:'abstract'},{role:'assistant',text:'## 摘要\n\nLEGACY_HEADING_BODY：本研究包含24份合成样本。\n\n## 修改说明\n\nLEGACY_HEADING_NOTE_MUST_NOT_EXPORT',workspace:'paper',paperSection:'abstract',status:'complete'}]},
    {id:'qa-confirmed-import',title:'已整理的引言',project:'',created:'2026-11-17',workspace:'paper',paperSection:'introduction',messages:[{role:'user',text:'请写引言。',workspace:'paper',paperSection:'introduction'},{role:'assistant',text:'原模型回复必须保留。ORIGINAL_IMPORT_NOTE',workspace:'paper',paperSection:'introduction',status:'complete',paperDraft:{sectionId:'introduction',text:'CONFIRMED_IMPORTED_BODY：这是作者整理的引言。',confirmed:true,apiKey:'must-not-import'}}]},
    {id:'qa-invalid-draft-import',title:'非法正文元数据',project:'',created:'2026-11-17',workspace:'paper',paperSection:'abstract',messages:[{role:'user',text:'请写摘要。',workspace:'paper',paperSection:'abstract'},{role:'assistant',text:'MODEL_TEXT_MUST_REMAIN',workspace:'paper',paperSection:'abstract',status:'complete',paperDraft:{sectionId:'discussion',text:'WRONG_IMPORTED_BODY',confirmed:true}}]},
  ]};
  const before=await state();await importBackup(backup);const imported=await state();assert.deepEqual(imported.data.chats.find(chat=>chat.id===paperChatId),before.data.chats.find(chat=>chat.id===paperChatId));
  const confirmed=imported.data.chats.find(chat=>chat.id==='qa-confirmed-import').messages[1],invalid=imported.data.chats.find(chat=>chat.id==='qa-invalid-draft-import').messages[1];
  assert.deepEqual(confirmed.paperDraft,{sectionId:'introduction',text:'CONFIRMED_IMPORTED_BODY：这是作者整理的引言。',confirmed:true});assert.ok(!invalid.paperDraft);assert.equal(invalid.text,'MODEL_TEXT_MUST_REMAIN');
  await openChat('qa-confirmed-import');const importedWord=docxText(await download(1,'docx','confirmed-import.docx'));assert.ok(importedWord.includes('CONFIRMED_IMPORTED_BODY'));assert.ok(!importedWord.includes('ORIGINAL_IMPORT_NOTE'));
  check('backup imports confirmed drafts only for the matching section and retains existing conversations unchanged');
  await openChat('qa-legacy-heading');await reply(1).locator('.paper-draft-body').waitFor();assert.equal(await reply(1).locator('[data-action="download-word-reply"],[data-action="download-pdf-reply"]').count(),0);
  await page.locator('[data-action="edit-paper-draft"][data-index="1"]').click();await page.locator('#paper-draft-editor').fill('LEGACY_HEADING_BODY：本研究包含24份合成样本。');await page.locator('[data-action="save-paper-draft"][data-index="1"]').click();
  const headingWord=docxText(await download(1,'docx','legacy-heading-body.docx'));assert.ok(headingWord.includes('LEGACY_HEADING_BODY'));assert.ok(!headingWord.includes('LEGACY_HEADING_NOTE'));
  check('a headed historical abstract shows a candidate and requires confirmation before exporting without modification notes');
  await openChat('qa-legacy-unmarked');assert.equal(await reply(1).locator('[data-action="download-word-reply"],[data-action="download-pdf-reply"]').count(),0);
  await page.locator('[data-action="edit-paper-draft"][data-index="1"]').click();await page.locator('#paper-draft-editor').fill('作者整理后的摘要正文。CONFIRMED_EDIT_BODY_ONLY');
  await page.locator('[data-action="save-paper-draft"][data-index="1"]').click();await reply(1).locator('.paper-draft-body').waitFor();
  let edited=await state();assert.equal(edited.last.text,legacyText);assert.deepEqual(edited.last.paperDraft,{sectionId:'abstract',text:'作者整理后的摘要正文。CONFIRMED_EDIT_BODY_ONLY',confirmed:true});
  await page.reload({waitUntil:'domcontentloaded'});await reply(1).locator('.paper-draft-body').waitFor();edited=await state();assert.equal(edited.last.paperDraft.text,'作者整理后的摘要正文。CONFIRMED_EDIT_BODY_ONLY');assert.equal(edited.last.text,legacyText);
  const editedWord=docxText(await download(1,'docx','confirmed-legacy-abstract.docx'));assert.ok(editedWord.includes('CONFIRMED_EDIT_BODY_ONLY'));assert.ok(!editedWord.includes('LEGACY_PLAIN_NOTE'));assert.ok(!editedWord.includes('供修改参考'));
  check('ambiguous legacy replies require author confirmation; edited body survives refresh and exports without altering original model text');
  const reused=await ask('把上面的回复导出为Word');assert.equal(reused.requests.length,0);
  const reusedWord=docxText(await download(reused.index,'docx','reused-confirmed-body.docx'));assert.ok(reusedWord.includes('CONFIRMED_EDIT_BODY_ONLY'));assert.ok(!reusedWord.includes('LEGACY_PLAIN_NOTE'));assert.ok(!reusedWord.includes('供修改参考'));
  check('a conversational export request reuses only the confirmed draft without a model call or reintroducing notes');
  await page.evaluate(()=>{location.hash='home';});await page.waitForFunction(()=>location.hash==='#home'&&!document.querySelector('[data-action="paper-mode"]'));
  const daily=await ask('日常工作台请解释如何整理今日任务。');const dailyWord=docxText(await download(daily.index,'docx','daily-complete-reply.docx'));assert.ok(dailyWord.includes('DAILY_COMPLETE_482'));assert.equal(await reply(daily.index).locator('.paper-draft-card').count(),0);
  check('ordinary daily conversation exports keep the complete reply and are not treated as paper deliverables');

  await openChat(paperChatId);await page.locator(`[data-reply-index="${indexes.abstract}"]`).scrollIntoViewIfNeeded();
  for(const [width,height,label] of [[1096,703,'desktop'],[390,844,'mobile']]){
    await page.setViewportSize({width,height});if(width<=960)await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().right<=1);
    await page.locator(`[data-reply-index="${indexes.abstract}"]`).scrollIntoViewIfNeeded();await page.locator('#toast.visible').waitFor({state:'hidden',timeout:5000});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    layouts.push(await reply(indexes.abstract).locator('.paper-draft-card').evaluate((node,label)=>({label,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cardWidth:node.getBoundingClientRect().width,bodyFont:getComputedStyle(node.querySelector('.paper-draft-body')).fontSize}),label));
    await page.screenshot({path:path.join(output,'paper-deliverable-'+label+'.png'),fullPage:true,animations:'disabled'});
  }
  check('draft cards and secondary notes remain readable without horizontal overflow at the annotated desktop and mobile sizes');
  assert.deepEqual(errors,[]);assert.deepEqual(resources,[]);assert.deepEqual(blocked,[]);check('no browser exceptions, missing resources or unexpected external requests');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,downloads,layouts,pdf,errors,resources,blockedExternalRequests:blocked,modelCalls:records.map(({kind,section})=>({kind,section}))},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
}catch(error){
  await page.evaluate(()=>{window.__paperQaFinishStream?.();if(window.__paperQaOriginalFetch)window.fetch=window.__paperQaOriginalFetch;}).catch(()=>{});
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',checks,errors,resources,blocked,error:error.stack,records},null,2));throw error;
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
