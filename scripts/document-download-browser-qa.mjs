// Isolated document download acceptance test. No real accounts or models are used.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {unzipSync,strFromU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';

const root=fileURLToPath(new URL('../public/',import.meta.url));
const output=process.env.DOCUMENT_DOWNLOAD_QA_OUTPUT || path.resolve(root,'../../../outputs/document-download-20261115');
const checks=[],errors=[],blocked=[],resources=[],requests=[],layouts=[],downloads=[];
const fixtureText='# 文档下载验收论文\n\n## 摘要\n\n这是一份合成排版测试文稿，用于验证文件下载与中文分页，不代表真实研究结果。\n\n'
  +Array.from({length:6},(_,section)=>'## '+['研究问题','方法与证据','结果说明','局限与讨论','应用范围','结论'][section]+'\n\n'
    +Array.from({length:12},(_,paragraph)=>`第${section+1}节第${paragraph+1}段。本段仅为合成验收材料。文稿保留中文、标点和来源标记，明确区分已提供的信息、分析过程与尚待验证的推断。正文应能在 Word 与 PDF 中完整阅读，不应以截图替代可检索文字。[测试资料A，第2页]`).join('\n\n')+'\n\n').join('')
  +'## 对照表\n\n| 方案 | 输入材料 | 证据范围 |\n| --- | --- | --- |\n| 方法甲 | 合成样本 | 仅作排版测试 |\n| 方法乙 | 合成对照 | 不代表实验结果 |\n\n'
  +'- 保留研究问题与证据边界。\n- 保留中文与文末标记。\n\nDOCUMENT_DOWNLOAD_LAST_8Q\n';
let activePdfBytes=null,delayPdfFont=false;
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf','.json':'application/json'};
async function modelResponse(input){
  const system=String(input.messages[0]?.content||'');
  const planning=system.includes('skillIds');
  requests.push({kind:planning?'skill-router':'answer',system,last:input.messages.at(-1)?.content||'',model:input.model});
  return {choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:planning?'{"skillIds":["nature-writing"]}':fixtureText}}]};
}
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/account/session')return json(res,{user:null,teams:[],filesReady:false});
    if(url.pathname==='/__qa/v1/chat/completions'){
      let raw='';for await(const chunk of req)raw+=chunk;
      return json(res,await modelResponse(JSON.parse(raw)));
    }
    if(url.pathname==='/__qa/current.pdf'&&activePdfBytes){res.writeHead(200,{'Content-Type':'application/pdf'});res.end(activePdfBytes);return;}
    if(url.pathname.startsWith('/api/'))return json(res,{error:'Synthetic fixture blocks account and application writes'},404);
    const target=path.resolve(root,decodeURIComponent(url.pathname).replace(/^\/+/,'' )||'index.html');
    if(!target.startsWith(root))return json(res,{error:'Forbidden'},403);
    const bytes=await readFile(target);res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});res.end(bytes);
  }catch(error){if(!res.destroyed)json(res,{error:error.message},404);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin='http://127.0.0.1:'+server.address().port;
const origin=process.argv[2]?new URL(process.argv[2]).origin:fixtureOrigin;
await mkdir(output,{recursive:true});
await writeFile(path.join(output,'synthetic-paper.md'),fixtureText);
const browser=await chromium.launch({channel:'msedge',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin){
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
    if(url.pathname==='/__qa/v1/chat/completions')return route.fulfill({json:await modelResponse(route.request().postDataJSON())});
    if(url.pathname==='/__qa/current.pdf'&&activePdfBytes)return route.fulfill({contentType:'application/pdf',body:activePdfBytes});
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Synthetic QA blocks account and application writes'}});
    if(delayPdfFont&&/\.(?:ttf|otf)$/i.test(url.pathname))await new Promise(resolve=>setTimeout(resolve,600));
    return route.continue();
  }
  if(!['http:','https:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{
  if(!localStorage.getItem('document-download-qa-initialized')){
    localStorage.setItem('yanji-knowledge-scope','off');
    localStorage.setItem('yanji-selected-figure-skills-v2','[]');
    localStorage.setItem('document-download-qa-initialized','1');
  }
});
const page=await context.newPage();page.setDefaultTimeout(45000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400)resources.push({status:response.status(),url:response.url()});});
const check=name=>{checks.push(name);console.log('PASS '+name);};
const state=()=>page.evaluate(()=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');const chat=data.chats?.find(chat=>chat.id===data.currentChat);return {data,chat,last:chat?.messages?.at(-1)};});
async function ask(question){
  const start=requests.length;await page.locator('#question').fill(question);await page.locator('#send').click();
  await page.waitForFunction(q=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');const chat=data.chats?.find(chat=>chat.id===data.currentChat);return chat?.messages?.at(-2)?.text===q&&chat?.messages?.at(-1)?.role==='assistant'&&chat.messages.at(-1).status==='complete'&&!document.querySelector('[data-action="stop-generation"]');},question,{timeout:90000});
  return {...await state(),requests:requests.slice(start)};
}
async function downloadFile(action,name,{loading=false}={}){
  const button=page.locator('[data-action="'+action+'"]').last();await button.waitFor();
  const pending=page.waitForEvent('download',{timeout:120000});
  if(loading){delayPdfFont=true;await button.click();await page.waitForFunction(action=>document.querySelector('[data-action="'+action+'"]:disabled'),action,{timeout:1000});}
  else await button.click();
  const item=await pending;delayPdfFont=false;
  const file=path.join(output,name);await item.saveAs(file);const bytes=await readFile(file);
  const record={action,suggestedFilename:item.suggestedFilename(),savedAs:name,bytes:bytes.length};downloads.push(record);
  return {file,bytes,record};
}
function inspectDocx(bytes){
  assert.equal(bytes.subarray(0,2).toString(),'PK');
  const entries=unzipSync(bytes),xml=strFromU8(entries['word/document.xml']);
  return {xml,text:[...xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(match=>match[1].replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')).join('')};
}
async function inspectPdf(bytes){
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');activePdfBytes=bytes;
  const preview=await context.newPage();await preview.goto(origin,{waitUntil:'domcontentloaded'});
  const result=await preview.evaluate(async()=>{
    const pdfjs=await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc=location.origin+'/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
    const data=new Uint8Array(await (await fetch('/__qa/current.pdf')).arrayBuffer());
    const pdf=await pdfjs.getDocument({data,isEvalSupported:false,verbosity:0,cMapUrl:location.origin+'/vendor/pdfjs-6.4.299/cmaps/',cMapPacked:true,standardFontDataUrl:location.origin+'/vendor/pdfjs-6.4.299/standard_fonts/'}).promise;
    const texts=[];for(let index=1;index<=pdf.numPages;index++){const p=await pdf.getPage(index);const text=await p.getTextContent();texts.push(text.items.map(item=>item.str||'').join(''));}
    document.body.innerHTML='<main id="pdf-qa" style="margin:0 auto;width:max-content;background:#e5e5e5;padding:16px"></main>';document.body.style.cssText='margin:0;background:#e5e5e5';
    const rasterMetrics=[];
    for(const index of [...new Set([1,pdf.numPages])]){
      const p=await pdf.getPage(index),viewport=p.getViewport({scale:1});const canvas=document.createElement('canvas');canvas.id='pdf-page-'+index;canvas.width=viewport.width;canvas.height=viewport.height;canvas.style.cssText='display:block;margin:12px auto;';document.querySelector('#pdf-qa').append(canvas);const context=canvas.getContext('2d');await p.render({canvasContext:context,viewport}).promise;
      const crop={x:Math.round(viewport.width*.08),y:Math.round(viewport.height*.16),width:Math.round(viewport.width*.84),height:Math.round(viewport.height*.72)};
      const pixels=context.getImageData(crop.x,crop.y,crop.width,crop.height).data;let ink=0;
      for(let offset=0;offset<pixels.length;offset+=4)if(pixels[offset]<120&&pixels[offset+1]<120&&pixels[offset+2]<120&&pixels[offset+3]>120)ink++;
      rasterMetrics.push({page:index,bodyInkFraction:ink/(crop.width*crop.height)});
    }
    return {pages:pdf.numPages,text:texts.join('\n\n'),lastPage:pdf.numPages,rasterMetrics};
  });
  await preview.locator('#pdf-page-1').screenshot({path:path.join(output,'paper-pdf-first.png')});
  if(result.pages>1)await preview.locator('#pdf-page-'+result.lastPage).screenshot({path:path.join(output,'paper-pdf-last.png')});
  await preview.close();activePdfBytes=null;await writeFile(path.join(output,'paper-pdf-extracted.txt'),result.text);
  return result;
}

try{
  await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});await page.locator('#question').waitFor();
  assert.equal(await page.locator('.skill-combination-hint:visible,.skill-mode-trigger:visible').count(),0);
  await page.locator('#composer-tools').click();await page.locator('[data-picker-value="figure-skills"]').click();
  await page.locator('#skill-selection-mode').waitFor();assert.equal(await page.locator('#skill-selection-mode').inputValue(),'auto');
  await page.locator('[data-action="close-modal"]').first().click();check('Skills status is hidden while the plus menu still exposes automatic skill settings');
  let result=await ask('给我生成一个word内容是123');
  assert.equal(result.last.text.trim(),'123');assert.equal(result.requests.length,0);
  const literal=await downloadFile('download-word-reply','literal-123.docx');assert.equal(inspectDocx(literal.bytes).text,'123');
  check('literal Word request needs no configured model and downloads a real DOCX containing only 123');
  await page.evaluate(async base=>{const {saveConfiguredModel}=await import('/model-store.js');await saveConfiguredModel({id:'qa-download',name:'Synthetic document model',model:'qa-model',baseUrl:base+'/__qa/v1'},'synthetic-document-qa-key');},origin);
  result=await ask('请起草一篇用于排版验收的文章，完成后提供可以下载的 Word 和 PDF 文件。使用合成示例说明研究问题、证据和局限。');
  assert.equal(result.last.text,fixtureText);
  const answer=result.requests.find(request=>request.kind==='answer');assert.ok(answer);
  assert.match(answer.system,/docx|Word/i);assert.match(answer.system,/PDF/i);assert.match(answer.system,/正文|文稿/);
  assert.doesNotMatch(result.last.text,/我没有.*(?:创建|生成|工具)|无法创建.*文件/);
  check('normal file requests tell the model about actual document capabilities and preserve generated prose');
  const callsBeforeExport=requests.length;
  const word=await downloadFile('download-word-reply','paper-chinese.docx'),wordContent=inspectDocx(word.bytes);
  assert.match(wordContent.text,/文档下载验收论文/);assert.match(wordContent.text,/DOCUMENT_DOWNLOAD_LAST_8Q/);assert.match(wordContent.xml,/<w:tbl>/);
  assert.equal(requests.length,callsBeforeExport);check('Chinese multi-section prose and tables download as DOCX without another model request');
  const pdf=await downloadFile('download-pdf-reply','paper-chinese.pdf',{loading:true});
  const parsed=await inspectPdf(pdf.bytes);assert.ok(parsed.pages>=3);assert.ok(parsed.text.includes('文档下载验收'),'PDF must retain the Chinese title');assert.ok(parsed.text.includes('DOCUMENT_DOWNLOAD_LAST_8Q'),'PDF must retain exact ASCII source characters; extracted tail: '+parsed.text.slice(-120));assert.ok(parsed.text.includes('方法甲'),'PDF must retain Chinese table text');
  assert.ok(parsed.rasterMetrics[0].bodyInkFraction>.025,'dense synthetic Chinese page must render actual glyphs, not only retain an invisible text map');
  assert.equal(requests.length,callsBeforeExport);check('PDF download is an actual paginated searchable Chinese file and disables repeated export while preparing');
  const chatId=result.chat.id;await page.reload({waitUntil:'domcontentloaded'});await page.locator('#question').waitFor();
  assert.equal((await state()).chat.id,chatId);await page.locator('[data-action="download-pdf-reply"]').last().waitFor();
  const history=await downloadFile('download-word-reply','paper-from-history.docx');assert.match(inspectDocx(history.bytes).text,/DOCUMENT_DOWNLOAD_LAST_8Q/);
  check('completed prose remains downloadable after reloading history');
  await page.evaluate(()=>{const key='yanji-workspace-v1',data=JSON.parse(localStorage.getItem(key));data.chats.push({id:'qa-refused-literal',title:'旧回复123',created:'2026-11-15',messages:[{role:'user',text:'给我生成一个word内容是123'},{role:'assistant',text:'我没有创建并附加可下载文件的能力。',status:'complete',source:'历史模型'}]});data.currentChat='qa-refused-literal';localStorage.setItem(key,JSON.stringify(data));});
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#question').waitFor();
  const repaired=await downloadFile('download-word-reply','historical-literal-123.docx');assert.equal(inspectDocx(repaired.bytes).text,'123');
  check('a historical refusal of an explicit literal request exports the requested 123 instead of the refusal');
  await page.evaluate(id=>{const key='yanji-workspace-v1',data=JSON.parse(localStorage.getItem(key));data.currentChat=id;localStorage.setItem(key,JSON.stringify(data));},chatId);
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#question').waitFor();
  await page.locator('[data-action="download-pdf-reply"]').last().scrollIntoViewIfNeeded();
  for(const [width,height,label]of [[1440,1000,'desktop'],[390,844,'mobile']]){
    await page.setViewportSize({width,height});assert.equal(await page.locator('.skill-combination-hint:visible,.skill-mode-trigger:visible').count(),0);
    await page.locator('[data-action="download-pdf-reply"]').last().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>{
      const actions=[...document.querySelectorAll('.message-actions')].at(-1),composer=document.querySelector('#question-form').getBoundingClientRect();
      return [...actions.querySelectorAll('[data-action="download-word-reply"],[data-action="download-pdf-reply"]')].every(button=>{
        const b=button.getBoundingClientRect(),element=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
        return b.top>=0&&b.bottom<=composer.top+1&&(element===button||button.contains(element));
      });
    },null,{timeout:5000});
    const layout=await page.evaluate(label=>({label,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,composerTop:document.querySelector('#question-form').getBoundingClientRect().top,exportButtons:[...[...document.querySelectorAll('.message-actions')].at(-1).querySelectorAll('button')].map(button=>{const b=button.getBoundingClientRect(),element=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);return {text:button.textContent.trim(),left:b.left,top:b.top,right:b.right,bottom:b.bottom,clickable:element===button||button.contains(element)};})}),label);
    assert.ok(layout.scrollWidth<=width+1);layouts.push(layout);
    await page.locator('#toast.visible').waitFor({state:'hidden',timeout:5000}).catch(()=>{});
    await page.screenshot({path:path.join(output,'downloads-'+label+'.png'),fullPage:true,animations:'disabled'});
  }
  check('desktop and phone layouts keep download actions usable without the removed Skills status');
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(resources,[]);check('no runtime errors, missing assets, external requests, real model calls or account writes');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,layouts,errors,resources,blockedExternalRequests:blocked,downloads,pdf:{pages:parsed.pages,textCharacters:parsed.text.length,rasterMetrics:parsed.rasterMetrics},modelCalls:requests.map(({kind,system,last,model})=>({kind,model,hasDocxCapability:/docx|Word/i.test(system),hasPdfCapability:/PDF/i.test(system),last:last.slice(0,500)}))},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
}catch(error){
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',origin,checks,errors,resources,blockedExternalRequests:blocked,error:error.stack,modelCalls:requests.map(({kind,system,last,model})=>({kind,system,last:last.slice(0,500),model}))},null,2));throw error;
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
