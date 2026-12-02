// Isolated visual/export acceptance for the journal-inspired paper workbench.
// Optional argument: a deployed origin. Model and account APIs stay synthetic.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {unzipSync,strFromU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';

const root=path.resolve(fileURLToPath(new URL('../public/',import.meta.url)));
const output=process.env.JOURNAL_STYLE_QA_OUTPUT||path.resolve(root,'../../../outputs/journal-style-20261117/qa');
const skipExports=process.env.JOURNAL_STYLE_SKIP_EXPORTS==='1';
const fixtures={
  abstract:'针对科研资料分散、证据与论述难以对应的问题，本文提出一种面向论文写作的资料组织方法。该方法围绕研究问题构建证据索引，将文献来源、实验记录与章节论断建立可追溯的对应关系，并在写作过程中保留事实缺口与适用边界。本文给出资料整理、证据核对及章节修订的处理流程，为后续研究提供可复用的组织框架。\n\n**关键词：** 论文写作；证据追溯；资料组织；学术规范',
  methods:'本节说明资料处理与验证流程。研究材料采用人工构造的记录，仅用于检查论文段落、标题、公式和表格的排版，不用于报告实验结果或支持科研结论。\n\n## 1 资料组织与处理流程\n\n输入材料按来源、研究对象与记录时间进行归档。处理过程保留原始记录与引用位置，缺少字段保持为空，避免把未提供的信息补写为已知事实。\n\n### 1.1 字段定义与核对\n\n资料表包含记录标识、来源位置和核验状态。逐条核对正文论断与对应材料，并记录无法核实的信息，以便作者补充。英文术语 evidence traceability 与中文术语保持一致。\n\n#### 1.1.1 记录一致性\n\n当同一记录出现多个版本时，保留版本顺序和修改说明；对数值、单位、术语及引用标记分别核对，不合并存在冲突的记录。\n\n## 2 指标与展示约定\n\n设已核对记录数为 n，总记录数为 N，以 R = n / N 表示核对比例，其中 N > 0。该公式仅定义统计口径，本示例未提供任何实测数值。\n\n\\[ R = \\frac{n}{N},\\quad N > 0 \\]\n\n**表 1 资料记录字段及其含义**\n\n| 字段 | 数据类型 | 记录要求 |\n| :--- | :---: | :--- |\n| 记录标识 | 字符串 | 每条记录保持唯一 |\n| 来源位置 | 文本 | 对应原始文件或页码 |\n| 核验状态 | 枚举 | 区分已核对、待补充和存在冲突 |\n\n数据字典路径示例：[https://example.invalid/research/materials/traceability/versioned-records/field-definition-and-verification-protocol](https://example.invalid/research/materials/traceability/versioned-records/field-definition-and-verification-protocol)。该地址仅用于检查长链接折行，不发起外部访问。\n\n最终检查应保证正文、表格与引用位置能够对应。文内示例用于版式验收。',
};
const notes='这是一份隔离环境中的版式验收样例，内容并非真实科研结果。NOTE_MUST_NOT_EXPORT';
const names={abstract:'摘要',methods:'方法'},checks=[],records=[],errors=[],resources=[],blocked=[],downloads=[],layouts=[],pdfs=[];
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf','.json':'application/json','.md':'text/markdown','.wasm':'application/wasm'};
let pdfBytes;
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
function modelResponse(input){
  const system=String(input.messages[0]?.content||''),section=system.match(/\[YANJI_WRITING_SKILLS:([a-z]+)\]/)?.[1]||'';
  records.push({section,input});
  assert.ok(fixtures[section],`Unexpected synthetic request: ${section}`);
  return {choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:`[YANJI_PAPER_BODY:${section}]\n${fixtures[section]}\n[/YANJI_PAPER_BODY]\n[YANJI_PAPER_NOTES]\n${notes}\n[/YANJI_PAPER_NOTES]`}}]};
}
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/account/session')return json(res,{user:null,teams:[],filesReady:false});
    if(url.pathname==='/__qa/v1/chat/completions'){let raw='';for await(const chunk of req)raw+=chunk;return json(res,modelResponse(JSON.parse(raw)));}
    if(url.pathname==='/__qa/current.pdf'&&pdfBytes){res.writeHead(200,{'Content-Type':'application/pdf'});res.end(pdfBytes);return;}
    if(url.pathname.startsWith('/api/'))return json(res,{error:'Isolated fixture blocks application APIs'},404);
    const target=path.resolve(root,decodeURIComponent(url.pathname).replace(/^\/+/, '')||'index.html');
    if(target!==root&&!target.startsWith(root+path.sep))return json(res,{error:'Forbidden'},403);
    res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});res.end(await readFile(target));
  }catch(error){if(!res.destroyed)json(res,{error:error.message},404);}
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
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Isolated fixture blocks application APIs'}});
    return route.continue();
  }
  if(!['http:','https:'].includes(url.protocol))return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await context.addInitScript(()=>{localStorage.setItem('yanji-knowledge-scope','off');localStorage.setItem('yanji-selected-figure-skills-v2','[]');localStorage.setItem('yanji-skill-selection-mode-v1','auto');});
const page=await context.newPage();page.setDefaultTimeout(30000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400&&!response.url().includes('/__qa/'))resources.push({status:response.status(),url:response.url()});});
const check=name=>{checks.push(name);console.log('PASS '+name);};
const reply=index=>page.locator('.chat-message').filter({has:page.locator(`[data-reply-index="${index}"]`)});
async function ask(section){
  await page.locator(`[data-action="paper-mode"][data-section="${section}"]`).click();
  const question=`请根据合成材料整理${names[section]}，用于版式验收。`;
  await page.locator('#question').fill(question);await page.locator('#send').click();
  await page.waitForFunction(question=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'),chat=data.chats?.find(item=>item.id===data.currentChat);return chat?.messages.at(-2)?.text===question&&chat.messages.at(-1)?.status==='complete'&&!document.querySelector('[data-action="stop-generation"]');},question);
  return page.evaluate(()=>{const data=JSON.parse(localStorage.getItem('yanji-workspace-v1'));return data.chats.find(item=>item.id===data.currentChat).messages.length-1;});
}
async function download(index,section,format){
  const count=records.length,pending=page.waitForEvent('download',{timeout:120000});
  await page.locator(`[data-action="download-${format==='pdf'?'pdf':'word'}-reply"][data-index="${index}"]`).click();
  const item=await pending,file=path.join(output,`${section}-journal.${format}`);await item.saveAs(file);
  const bytes=await readFile(file);assert.equal(records.length,count,'Export must not call a model');downloads.push({file:path.basename(file),bytes:bytes.length});return bytes;
}
function assertContent(text,section){
  assert.ok(text.includes(section==='abstract'?'论文写作':'文内示例用于版式验收'));
  assert.ok(!text.includes('NOTE_MUST_NOT_EXPORT'));assert.ok(!text.includes('YANJI_PAPER'));assert.ok(!text.includes('说明与建议'));
}
async function inspectPdf(bytes,section){
  pdfBytes=bytes;const preview=await context.newPage();await preview.goto(origin,{waitUntil:'domcontentloaded'});
  const result=await preview.evaluate(async()=>{
    const pdfjs=await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc=location.origin+'/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
    const data=new Uint8Array(await(await fetch('/__qa/current.pdf')).arrayBuffer());
    const pdf=await pdfjs.getDocument({data,isEvalSupported:false,verbosity:0,cMapUrl:location.origin+'/vendor/pdfjs-6.4.299/cmaps/',cMapPacked:true,standardFontDataUrl:location.origin+'/vendor/pdfjs-6.4.299/standard_fonts/'}).promise;
    const pages=[];for(let n=1;n<=pdf.numPages;n++){const p=await pdf.getPage(n),content=await p.getTextContent();pages.push({page:n,text:content.items.map(item=>item.str||'').join(''),fontNames:Object.values(content.styles).map(style=>style.fontFamily)});}
    document.body.innerHTML='<main id="pdf-qa" style="width:max-content;margin:auto"></main>';document.body.style.cssText='margin:0;background:#ddd';
    for(const n of [...new Set([1,pdf.numPages])]){const p=await pdf.getPage(n),viewport=p.getViewport({scale:1.25}),canvas=document.createElement('canvas');canvas.id='pdf-page-'+n;canvas.width=viewport.width;canvas.height=viewport.height;canvas.style.display='block';document.querySelector('#pdf-qa').append(canvas);await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;}
    return {pages,text:pages.map(p=>p.text).join('\n')};
  });
  for(const n of [...new Set([1,result.pages.length])])await preview.locator('#pdf-page-'+n).screenshot({path:path.join(output,`${section}-pdf-page-${n}.png`)});
  await preview.close();pdfBytes=null;assertContent(result.text,section);pdfs.push({section,...result});return result;
}
try{
  await page.goto(origin+'/#writing',{waitUntil:'domcontentloaded'});await page.locator('#question').waitFor();
  await page.evaluate(async base=>{const {saveConfiguredModel}=await import('/model-store.js');await saveConfiguredModel({id:'journal-qa',name:'Synthetic journal model',model:'journal-qa',baseUrl:base+'/__qa/v1'},'synthetic-journal-key');},origin);
  assert.equal(await page.locator('[data-action="paper-example"]').count(),0);assert.equal(await page.locator('#question-form [data-action="paper-mode"]').count(),0);
  check('single writing entry and external mode selection remain intact');
  const indexes={};
  for(const section of ['abstract','methods']){
    const index=await ask(section);indexes[section]=index;const card=reply(index).locator('.paper-draft-card');await card.waitFor();
    assertContent(await card.locator('.paper-draft-body').innerText(),section);
    const detail=reply(index).locator('details.paper-reply-notes');assert.ok(await detail.count());assert.equal(await detail.getAttribute('open'),null);assert.ok((await detail.textContent()).includes('NOTE_MUST_NOT_EXPORT'));
    await detail.locator('summary').click();assert.ok(await detail.locator('.paper-notes-body').isVisible());await detail.locator('summary').click();
    if(!skipExports){
      const bytes=await download(index,section,'docx'),files=unzipSync(bytes),document=strFromU8(files['word/document.xml']),styles=strFromU8(files['word/styles.xml']);
      const text=[...document.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(m=>m[1]).join('');assertContent(text,section);
      await writeFile(path.join(output,section+'-word-styles.xml'),styles);await writeFile(path.join(output,section+'-word-document.xml'),document);
      await inspectPdf(await download(index,section,'pdf'),section);
    }
    check(`${section} body is prominent and notes start collapsed${skipExports?'':'; downloaded Word/PDF exclude model explanation'}`);
  }
  const methods=reply(indexes.methods).locator('.paper-draft-body');
  assert.ok(await methods.locator('h2,h3,h4').count()>=3);assert.equal(await methods.locator('table').count(),1);assert.ok(await methods.locator('.chat-math-source').count());assert.ok((await methods.innerText()).includes('R ='));
  check('subheadings, formula source, academic table and long link survive rendering');
  for(const [width,height,viewport] of [[1096,703,'desktop'],[390,844,'mobile']]){
    await page.setViewportSize({width,height});if(width<=960)await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().right<=1);
    for(const section of ['abstract','methods']){
      const card=reply(indexes[section]).locator('.paper-draft-card');await card.scrollIntoViewIfNeeded();await page.locator('#toast.visible').waitFor({state:'hidden',timeout:6000});
      const layout=await card.evaluate((node,{section,viewport})=>{
        const body=node.querySelector('.paper-draft-body'),markdown=body.querySelector('.chat-markdown'),cs=getComputedStyle(markdown||body),first=body.querySelector('p'),table=body.querySelector('table'),th=body.querySelector('th'),td=body.querySelector('td');
        const style=element=>{if(!element)return null;const s=getComputedStyle(element);return {font:s.fontFamily,fontSize:s.fontSize,lineHeight:s.lineHeight,color:s.color,background:s.backgroundColor,textIndent:s.textIndent,fontWeight:s.fontWeight,borderTop:s.borderTop,borderRight:s.borderRight,borderBottom:s.borderBottom,borderLeft:s.borderLeft};};
        const paper=node.querySelector('.paper-manuscript'),paperStyle=style(paper),rgb=value=>(value.match(/[\d.]+/g)||[]).slice(0,3).map(Number),lum=value=>rgb(value).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;}).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0),bg=lum(paperStyle?.background||'rgb(255,255,255)'),ink=lum(cs.color),contrast=(Math.max(bg,ink)+.05)/(Math.min(bg,ink)+.05);
        return {section,viewport,width:innerWidth,documentWidth:document.documentElement.scrollWidth,cardWidth:node.getBoundingClientRect().width,bodyWidth:body.getBoundingClientRect().width,paper:paperStyle,contrast,body:style(body),markdown:style(markdown),paragraph:style(first),headings:[...body.querySelectorAll('h2,h3,h4')].map(h=>({text:h.textContent,...style(h)})),table:style(table),th:style(th),td:style(td),horizontalScrollers:[...body.querySelectorAll('*')].filter(n=>n.scrollWidth>n.clientWidth+2&&getComputedStyle(n).overflowX==='auto').map(n=>n.className)};
      },{section,viewport});
      assert.ok(layout.documentWidth<=width+1,`${section} ${viewport}: page overflow ${layout.documentWidth}`);
      assert.ok(layout.cardWidth<=width);assert.ok(parseFloat(layout.markdown?.fontSize||layout.body.fontSize)>=14);
      assert.ok(layout.contrast>=7,`${section}: manuscript text must remain strongly legible`);
      assert.ok(/serif/i.test(layout.markdown.font));
      assert.equal(parseFloat(layout.paragraph.textIndent),section==='abstract'?0:2*parseFloat(layout.markdown.fontSize));
      if(section==='methods'){assert.equal(parseFloat(layout.th.borderRight),0);assert.equal(parseFloat(layout.td.borderRight),0);assert.equal(parseFloat(layout.td.borderLeft),0);}
      layouts.push(layout);
      // The chat scrolls inside a fixed shell. Keep a true viewport capture,
      // then increase only its height so a long manuscript is not clipped by
      // that shell in the full-card evidence; the measured width is unchanged.
      await card.evaluate(node=>node.scrollIntoView({block:'start'}));
      await page.screenshot({path:path.join(output,`${section}-${viewport}-workspace.png`),animations:'disabled'});
      const heightForCard=Math.ceil((await card.boundingBox()).height)+480;
      await page.setViewportSize({width,height:Math.max(height,heightForCard)});
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({path:path.join(output,`${section}-${viewport}-card.png`),animations:'disabled'});
      await page.setViewportSize({width,height});
    }
    check(`${viewport} manuscript stays inside the viewport, with readable type and no vertical table grid`);
  }
  assert.equal(records.length,2);assert.deepEqual(errors,[]);assert.deepEqual(resources,[]);assert.deepEqual(blocked,[]);check('only two isolated writing calls; exports and layout checks add no calls or browser errors');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',skipExports,origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,downloads,layouts,pdfs,errors,resources,blocked},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
}catch(error){await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',checks,downloads,layouts,pdfs,errors,resources,blocked,error:error.stack},null,2));throw error;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
