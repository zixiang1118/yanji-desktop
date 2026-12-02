// Isolated paper-workbench acceptance test. Every account/model endpoint is mocked.
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {unzipSync,strFromU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';
import {getWritingSectionSkills} from '../public/writing-skills.js';
import {installThesisTestAccount} from './thesis-browser-qa-fixtures.mjs';

const publicRoot = path.resolve(fileURLToPath(new URL('../public/',import.meta.url)));
const output = process.env.WRITING_QA_OUTPUT || path.resolve(publicRoot,'../../../outputs/writing-workbench-20261115/qa');
const checks = [], errors = [], blocked = [], resources = [], requests = [], downloads = [], layouts = [];
const topic = '合成材料结构与性能关系的验证研究';
const fixtureText = '这份材料只用于软件验收，不代表真实研究。研究比较材料甲与材料乙。样本量为24，每组12份，在同一条件下完成测试。材料甲的响应指标比材料乙高15%。没有提供显著性检验或置信区间。所有结论仅适用于本批合成样本。资料末标记 WRITING_SOURCE_LAST_73。';
const ordinaryAnswer = '日常工作台合成回复：可以继续整理研究思路。';
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf','.json':'application/json'};
let activePdfBytes = null, phase = 'startup';
const json = (response,value,status=200) => {response.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});response.end(JSON.stringify(value));};
function modelResponse(input) {
  const system = String(input.messages[0]?.content || '');
  const id = system.match(/\[YANJI_WRITING_SECTION:([a-z]+)\]/)?.[1];
  const material = String(input.messages.find(message=>message.role === 'user')?.content || '');
  const source = material.match(/"编号":"([^"]+)"/)?.[1];
  const citation = source ? `[来源:${source}]` : '';
  const texts = {
    introduction:`材料结构与响应性能之间的关系需要通过可比实验加以分析。已有合成资料说明，同一条件下的结构差异值得进一步研究。${citation}\n\n本研究比较材料甲与材料乙，考察结构差异与响应指标的关系，并限定结论的适用范围。`,
    methods:`本研究采用同一批次24份合成样本，材料甲与材料乙各12份。在相同条件下记录响应指标，依据提供的实验记录进行组间描述性比较。${citation}\n\n本次材料未包含推断统计输出，因此不报告显著性检验或置信区间。`,
    results:`在本批合成样本中，材料甲的响应指标较材料乙高15%。样本量为24，每组12份。该结果为描述性比较，不代表已完成显著性检验。${citation}`,
    discussion:`本次比较观察到材料甲与材料乙的响应差异。该发现支持继续研究结构与性能的关系，但不能仅凭描述性比较确定因果机制。${citation}\n\n样本来自同一批次，缺乏跨批次重复与推断统计，是本次研究的主要局限。后续研究应进一步检验结果稳定性。`,
    conclusion:'本批合成样本提示材料结构与响应指标存在值得进一步研究的关系。结论限于已提供的比较结果，尚不能外推为普遍规律。',
    abstract:'本研究比较材料甲与材料乙的响应性能，以24份同批次合成样本开展描述性分析。材料甲的响应指标比材料乙高15%。结果提示结构与性能的关系值得进一步验证，结论限于本批样本。',
  };
  const kind = id ? 'chapter' : system.includes('skillIds') ? 'skill-router' : 'chat';
  requests.push({kind,sectionId:id || '',system,messages:input.messages,model:input.model});
  return {choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:kind === 'skill-router' ? '{"skillIds":[]}' : id ? texts[id] : ordinaryAnswer}}]};
}
const server = http.createServer(async(request,response)=>{
  try {
    const url = new URL(request.url,'http://127.0.0.1');response.setHeader('Cache-Control','no-store');
    if (url.pathname === '/__qa/v1/chat/completions') {let body='';for await (const chunk of request) body+=chunk;return json(response,modelResponse(JSON.parse(body)));}
    if (url.pathname === '/__qa/current.pdf' && activePdfBytes) {response.writeHead(200,{'Content-Type':'application/pdf'});response.end(activePdfBytes);return;}
    if (url.pathname.startsWith('/api/')) return json(response,{error:'Isolated writing QA blocks account and application writes'},404);
    const target = path.resolve(publicRoot,decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html');
    if (target !== publicRoot && !target.startsWith(publicRoot+path.sep)) return json(response,{error:'Forbidden'},403);
    const bytes = await readFile(target);response.writeHead(200,{'Content-Type':mime[path.extname(target)] || 'application/octet-stream'});response.end(bytes);
  } catch (error) {if (!response.destroyed) json(response,{error:error.message},404);}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureOrigin = 'http://127.0.0.1:'+server.address().port;
const origin = process.argv[2] ? new URL(process.argv[2]).origin : fixtureOrigin;
await mkdir(output,{recursive:true});
await writeFile(path.join(output,'synthetic-research-material.txt'),fixtureText);
const browser = await chromium.launch({channel:'msedge',headless:true});
const context = await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
await context.route('**/*',async route=>{
  const url = new URL(route.request().url());
  if (url.origin === origin) {
    if (url.pathname === '/__qa/v1/chat/completions') return route.fulfill({json:modelResponse(route.request().postDataJSON())});
    if (url.pathname === '/__qa/current.pdf' && activePdfBytes) return route.fulfill({contentType:'application/pdf',body:activePdfBytes});
    if (url.pathname.startsWith('/api/')) return route.fulfill({status:404,json:{error:'Isolated writing QA blocks account and application writes'}});
    return route.continue();
  }
  if (!['http:','https:'].includes(url.protocol)) return route.continue();
  blocked.push(url.origin+url.pathname);return route.abort();
});
await installThesisTestAccount(context);
await context.addInitScript(()=>{
  if (!localStorage.getItem('writing-workbench-qa-initialized')) {
    localStorage.setItem('yanji-knowledge-scope','off');
    localStorage.setItem('yanji-selected-figure-skills-v2','[]');
    localStorage.setItem('yanji-skill-selection-mode-v1','off');
    localStorage.setItem('writing-workbench-qa-initialized','1');
  }
});
const page = await context.newPage();page.setDefaultTimeout(20000);
page.on('pageerror',error=>errors.push(error.message));
page.on('response',response=>{if(response.status()>=400) resources.push({status:response.status(),url:response.url()});});
const check = name=>{checks.push(name);console.log('PASS '+name);};
const state = ()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1') || '{}'));
const paperState = async()=>{const value=await state();return value.writingProjects?.find(paper=>paper.id===value.currentWritingProject);};
async function selectSection(id) {
  if (id === 'conclusion') {
    if (!await page.locator('.writing-subsections').count()) await page.locator('.writing-section-nav [data-section="discussion"]').click();
    await page.locator('.writing-subsections [data-section="conclusion"]').click();
  } else await page.locator('.writing-section-nav [data-section="'+id+'"]').click();
  await page.waitForFunction(id=>document.querySelector('#writing-editor')?.dataset.section===id,id);
}
async function draftAndAccept(id) {
  await selectSection(id);
  const before = (await paperState()).sections[id].text, count = requests.length;
  await page.locator('[data-writing-action="generate"]').click();
  await page.waitForFunction(id=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1') || '{}');
    const paper=data.writingProjects?.find(item=>item.id===data.currentWritingProject),section=paper?.sections[id];
    return section?.candidateComplete && !section.generating && !document.querySelector('[data-writing-action="stop"]');
  },id,{timeout:60000});
  const generated = await paperState();
  assert.equal(generated.sections[id].text,before,'generation must keep existing prose until acceptance');
  const record = requests.slice(count).find(request=>request.sectionId===id);assert.ok(record,'chapter must use configured model request');
  assert.match(record.system,new RegExp('\\[YANJI_WRITING_SKILLS:'+id+'\\]'));
  for (const skill of getWritingSectionSkills(id)) assert.ok(record.system.includes(skill.id),'actual request must include '+skill.id);
  assert.ok(record.messages.some(message=>message.content.includes('WRITING_SOURCE_LAST_73')),'actual request must include uploaded evidence');
  await page.locator('[data-writing-action="accept"]').click();
  await page.waitForFunction(({id,text})=>document.querySelector('#writing-editor')?.value===text,{id,text:generated.sections[id].candidate});
  const accepted = await paperState();assert.equal(accepted.sections[id].text,generated.sections[id].candidate);assert.equal(accepted.sections[id].candidate,'');
  await page.locator('[data-writing-action="confirm"]').click();
  await page.waitForFunction(id=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');return data.writingProjects?.find(paper=>paper.id===data.currentWritingProject)?.sections[id]?.status==='confirmed';
  },id);
  check(id+': actual chapter-specific Skills and shared evidence reach the model; accepting keeps the completed text');
}
async function exportFile(action,name) {
  const menu=page.locator('.writing-export-menu');if (!await menu.evaluate(node=>node.open)) await menu.locator('summary').click();
  const wait=page.waitForEvent('download',{timeout:120000});await page.locator('[data-writing-action="'+action+'"]').click();
  const item=await wait, file=path.join(output,name);await item.saveAs(file);
  const bytes=await readFile(file);downloads.push({action,filename:item.suggestedFilename(),bytes:bytes.length,savedAs:name});return bytes;
}
function inspectDocx(bytes) {
  assert.equal(bytes.subarray(0,2).toString(),'PK');
  const entries=unzipSync(bytes),xml=strFromU8(entries['word/document.xml']);
  return [...xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(match=>match[1]).join('');
}
async function inspectPdf(bytes) {
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');activePdfBytes=bytes;
  const preview=await context.newPage();await preview.goto(origin,{waitUntil:'domcontentloaded'});
  const result=await preview.evaluate(async()=>{
    const pdfjs=await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc=location.origin+'/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
    const bytes=new Uint8Array(await(await fetch('/__qa/current.pdf')).arrayBuffer());
    const doc=await pdfjs.getDocument({data:bytes,isEvalSupported:false,verbosity:0,cMapUrl:location.origin+'/vendor/pdfjs-6.4.299/cmaps/',cMapPacked:true,standardFontDataUrl:location.origin+'/vendor/pdfjs-6.4.299/standard_fonts/'}).promise;
    const parts=[];for(let i=1;i<=doc.numPages;i++){const p=await doc.getPage(i),text=await p.getTextContent();parts.push(text.items.map(item=>item.str||'').join(''));}
    document.body.innerHTML='<main id="writing-pdf-qa" style="padding:16px;background:#ddd;min-height:100vh"></main>';document.body.style.margin='0';
    const first=await doc.getPage(1),viewport=first.getViewport({scale:1});
    const canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;canvas.id='writing-pdf-first';canvas.style.cssText='display:block;margin:auto';document.querySelector('#writing-pdf-qa').append(canvas);
    await first.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
    return {pages:doc.numPages,text:parts.join('\n\n')};
  });
  await preview.locator('#writing-pdf-first').screenshot({path:path.join(output,'writing-pdf-first.png')});
  await writeFile(path.join(output,'writing-pdf-extracted.txt'),result.text);await preview.close();activePdfBytes=null;return result;
}
try {
  phase='navigation';await page.goto(origin,{waitUntil:'domcontentloaded',timeout:60000});await page.locator('#question').waitFor();
  await page.evaluate(async base=>{const {saveConfiguredModel}=await import('/model-store.js');await saveConfiguredModel({id:'qa-writing',name:'Synthetic writing model',model:'qa-model',baseUrl:base+'/__qa/v1'},'synthetic-writing-key');},origin);
  const workspaceOptions=page.locator('#workspace-options');
  assert.equal(await workspaceOptions.isVisible(),false,'workbench choices start collapsed');
  assert.equal(await page.locator('.sidebar nav > [data-route="writing/academic"], .sidebar nav > [data-route="writing/thesis"]').count(),0);
  await page.locator('[data-action="workspace-menu"]').click();
  assert.deepEqual(await workspaceOptions.locator('button').allTextContents(),['学术论文工作台','本科毕设论文工作台','日常工作台']);
  await workspaceOptions.locator('[data-route="writing/thesis"]').click();
  await page.getByRole('heading',{name:'本科毕设论文工作台',exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,'#writing/thesis');
  assert.equal(await workspaceOptions.locator('[data-route="writing/thesis"]').getAttribute('aria-current'),'page');
  await workspaceOptions.locator('[data-route="writing/academic"]').click();
  await page.getByRole('heading',{name:'学术论文工作台',exact:true}).waitFor();
  await page.locator('#academic-new-paper-entry').click();
  await page.getByRole('heading',{name:'选择目标期刊',exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,'#writing/academic');
  assert.equal(await workspaceOptions.locator('[data-route="writing/academic"]').getAttribute('aria-current'),'page');
  check('workbench expands exactly three choices and opens the two writing workspaces directly');

  await page.goto(origin+'/#writing/documents',{waitUntil:'domcontentloaded'});
  await page.locator('#writing-create-form').waitFor();

  phase='create';await page.locator('#writing-create-form [name="topic"]').fill(topic);
  await page.locator('#writing-create-form button[type="submit"]').click();await page.locator('#writing-editor').waitFor();
  assert.equal((await paperState()).topic,topic);check('new paper creates a persisted independent manuscript');
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:path.join(output,'writing-first-view.png'),fullPage:true,animations:'disabled'});

  phase='upload';await page.locator('.writing-materials > summary').click();
  await page.locator('#writing-file-input').setInputFiles({name:'synthetic-research-material.txt',mimeType:'text/plain',buffer:Buffer.from(fixtureText)});
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}').writingProjects?.[0]?.sources?.length===1);
  assert.match((await paperState()).sources[0].text,/WRITING_SOURCE_LAST_73/);check('TXT upload reuses the existing parser and retains evidence through its last marker');

  phase='shared-brief';await page.locator('#writing-settings > summary').click();
  const settings=page.locator('#writing-settings-form');
  await settings.locator('[name="question"]').fill('材料结构差异是否对应响应性能差异？');
  await settings.locator('[name="methods"]').fill('同批次24份样本，每组12份，相同条件下进行响应指标测量与描述性比较。');
  await settings.locator('[name="results"]').fill('材料甲的响应指标较材料乙高15%；无推断统计输出。');
  await settings.locator('[name="notes"]').fill('合成测试记录；不作跨批次或因果推断。');
  await settings.locator('[data-writing-action="save-settings"]').click();
  assert.match((await paperState()).brief.methods,/24份/);check('shared research facts save once for all chapters');

  phase='six-chapters';for(const id of ['methods','results','introduction','discussion','conclusion','abstract']) await draftAndAccept(id);
  assert.equal(new Set(requests.filter(item=>item.kind==='chapter').map(item=>item.sectionId)).size,6);

  phase='stale';await selectSection('results');
  const resultText=(await paperState()).sections.results.text.replace('15%','12%')+'\n\nRESULT_EDIT_MARKER';
  await page.locator('#writing-editor').fill(resultText);
  await page.waitForFunction(text=>{
    const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');return data.writingProjects?.[0]?.sections.results.text===text;
  },resultText);
  let paper=await paperState();assert.equal(paper.sections.discussion.stale,true);assert.equal(paper.sections.abstract.stale,true);assert.equal(paper.sections.conclusion.stale,true);
  check('editing a result invalidates discussion, conclusion and abstract without replacing their text');

  phase='reload';await page.reload({waitUntil:'domcontentloaded'});await page.locator('#writing-editor').waitFor();
  assert.equal(await page.locator('#writing-editor').inputValue(),resultText);assert.equal(await page.locator('#writing-editor').getAttribute('data-section'),'results');
  check('refresh restores the selected chapter and autosaved manual edits');

  phase='version-restore';await selectSection('introduction');
  const original=(await paperState()).sections.introduction.text;
  await page.locator('#writing-editor').fill(original+'\n\nMANUAL_HISTORY_MARKER');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}').writingProjects?.[0]?.sections.introduction.text.includes('MANUAL_HISTORY_MARKER'));
  paper=await paperState();const version=paper.sections.introduction.history.findLast(item=>item.text===original);assert.ok(version);
  await page.locator('.writing-history > summary').click();
  await page.locator('[data-writing-action="restore"][data-id="'+version.id+'"]').click();
  assert.equal(await page.locator('#writing-editor').inputValue(),original);assert.equal((await paperState()).sections.introduction.text,original);
  check('chapter history restores an earlier version without stale editor text overwriting it');

  phase='check';await page.locator('[data-writing-action="check"]').click();
  assert.match(await page.locator('#writing-checks').innerText(),/待|改变|核对/);check('whole-paper checks expose downstream changes requiring review');

  phase='exports';const count=requests.length;
  const docx=await exportFile('export-word','writing-workbench-paper.docx'),docxText=inspectDocx(docx);
  for(const expected of [topic,'摘要','引言','方法','结果','讨论','结论','RESULT_EDIT_MARKER','12%']) assert.ok(docxText.includes(expected),'DOCX missing '+expected);
  assert.ok(!docxText.includes('MANUAL_HISTORY_MARKER'));assert.ok(!docxText.includes('[来源:'));
  const pdf=await exportFile('export-pdf','writing-workbench-paper.pdf'),parsed=await inspectPdf(pdf);
  for(const expected of [topic,'RESULT_EDIT_MARKER','12%']) assert.ok(parsed.text.includes(expected),'PDF missing '+expected);
  assert.equal(requests.length,count);check('real DOCX and searchable Chinese PDF export accepted current prose with unified citations and no model call');

  phase='layout';for(const [width,height,label] of [[1440,1000,'desktop'],[390,844,'mobile']]) {
    await page.setViewportSize({width,height});await page.evaluate(()=>{for(const detail of document.querySelectorAll('.writing-workbench details')) detail.open=false;window.scrollTo(0,0);});
    if (label === 'mobile') await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().right<=1);
    const actions=page.locator('.writing-section-nav button,[data-writing-action="generate"],[data-writing-action="check"]');
    for (let index=0;index<await actions.count();index++) {
      const button=actions.nth(index);await button.scrollIntoViewIfNeeded();
      const reachable=await button.evaluate(node=>{const box=node.getBoundingClientRect(),hit=document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2);return hit===node||node.contains(hit);});
      assert.equal(reachable,true,label+' action must not be obscured: '+await button.textContent());
    }
    await page.evaluate(()=>window.scrollTo(0,0));
    const layout=await page.evaluate(label=>({label,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,editorWidth:document.querySelector('#writing-editor').getBoundingClientRect().width,chapterButtons:[...document.querySelectorAll('.writing-section-nav button')].map(button=>({text:button.textContent,left:button.getBoundingClientRect().left,right:button.getBoundingClientRect().right}))}),label);
    assert.ok(layout.scrollWidth<=width+1,JSON.stringify(layout));assert.ok(layout.chapterButtons.every(button=>button.left>=0&&button.right<=width+1));layouts.push(layout);
    await page.locator('#toast.visible').waitFor({state:'hidden',timeout:5000}).catch(()=>{});
    await page.screenshot({path:path.join(output,'writing-'+label+'.png'),fullPage:true,animations:'disabled'});
  }
  check('desktop and 390px phone keep chapter controls within the viewport without horizontal overflow');

  phase='daily-chat';await page.setViewportSize({width:1440,height:1000});
  if (!await workspaceOptions.isVisible()) await page.locator('[data-action="workspace-menu"]').click();
  await workspaceOptions.locator('[data-route="home"]').click();await page.locator('#question').waitFor();
  assert.equal(new URL(page.url()).hash,'#home');
  assert.equal(await workspaceOptions.locator('[data-route="home"]').getAttribute('aria-current'),'page');
  const question='本轮不用 skill，请做一次日常工作台对话验收。';
  await page.locator('#question').fill(question);await page.locator('#send').click();
  await page.waitForFunction(expected=>{const d=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');const chat=d.chats?.find(item=>item.id===d.currentChat);return chat?.messages?.at(-1)?.status==='complete'&&chat.messages.at(-1).text===expected;},ordinaryAnswer,{timeout:60000});
  assert.equal((await state()).writingProjects.length,1);check('daily workbench conversation remains usable and retains the separate paper');

  assert.deepEqual(errors,[]);assert.deepEqual(resources,[]);assert.deepEqual(blocked,[]);check('no browser exceptions, missing assets, external requests, real provider calls or account writes');
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'passed',origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,layouts,errors,resources,blockedExternalRequests:blocked,downloads,pdf:{pages:parsed.pages,textCharacters:parsed.text.length},modelCalls:requests.map(({kind,sectionId,system,model})=>({kind,sectionId,model,skillMarker:system.match(/\[YANJI_WRITING_SKILLS:[a-z]+\]/)?.[0] || ''}))},null,2));
  console.log(JSON.stringify({status:'passed',checks:checks.length,output}));
} catch(error) {
  await page.screenshot({path:path.join(output,'failure.png'),fullPage:true,animations:'disabled'}).catch(()=>{});
  await writeFile(path.join(output,'browser-report.json'),JSON.stringify({status:'failed',phase,origin:origin===fixtureOrigin?'isolated-local-fixture':origin,checks,errors,resources,blockedExternalRequests:blocked,error:error.stack,state:await state().catch(()=>null),modelCalls:requests.map(({kind,sectionId,system,model})=>({kind,sectionId,model,system}))},null,2));
  console.error('FAILED PHASE '+phase);throw error;
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
