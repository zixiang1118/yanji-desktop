// Local browser acceptance with a synthetic model and no external requests.
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {unzipSync, zipSync, strFromU8, strToU8} from '../public/vendor/fflate-0.8.2/esm/browser.js';
import {buildReviewDocx} from '../public/review-docx.js';

const preview = new URL(process.argv[2] || 'http://127.0.0.1:8794');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(preview.hostname), 'Quick draft QA requires a local preview');
const origin = preview.origin;
const output = path.resolve(process.argv[3] || '../../outputs/academic-quick-draft-qa');
async function readLegacyFile(source,name) {
  if(!source)return null;
  const content=await readFile(source);
  assert.equal(content.subarray(0,8).toString('hex'),'d0cf11e0a1b11ae1','The legacy fixture must be binary Word, not renamed DOCX');
  return {name,mimeType:'application/msword',content};
}

const legacyTemplate=await readLegacyFile(process.argv[4],'synthetic-legacy-paper-template.doc');
const privateTemplate=await readLegacyFile(process.argv[5],'local-layout-example.doc');
if(privateTemplate)assert.ok(legacyTemplate,'Private template verification requires the synthetic legacy regression first');
const sections = ['abstract','introduction','methods','results','discussion','conclusion'];
const headings = ['摘要','引言','方法','结果','讨论','结论'];
const generationOrder = ['methods','results','introduction','discussion','conclusion','abstract'];
const title = '同批合成材料结构与响应差异研究';
const titleOnly = '配方变化对合成材料响应的研究';
const referenceOnly = '仅以文献规划材料对照研究';
const resumeTitle = '合成材料性能记录的重现性研究';
const adaptiveTitle = '既有材料测量方法的主题综述';
const autoLiteratureTitle = 'Long-term Memory Retrieval Literature Review';
const ieeeTitle = 'A Synthetic Study of Measurement Conditions';
const ieeeParagraph = 'This test manuscript compares the same measurement conditions across repeated observations. Its methods preserve a clear record of each decision and the evidence supporting it.';
const autoArticleTitle = 'Long-term memory retrieval in historical records';
const openExcerpt = 'Long-term memory retrieval distinguishes current observations from superseded records to preserve their historical context.';
const adaptiveSections = [
  {id:'abstract',label:'摘要',role:'abstract'},
  {id:'foundations',label:'测量原理与适用前提',role:'other'},
  {id:'approaches',label:'代表方法与对照条件',role:'other'},
  {id:'evaluation',label:'可比性与评估局限',role:'discussion'},
];
const adaptiveProse = {
  abstract:'本文回顾材料测量中的对照条件及测量边界。',
  foundations:'比较测量需要可说明的适用前提。',
  approaches:'已有文献主张在相同条件下进行对照。',
  evaluation:'不同方法的可比性还须结合纳入资料核对。',
};
const instructions = '中文，清楚区分观察事实和解释，限定结论于本批样本。QUICK_REQUIREMENT_91';
const methodEvidence = '使用24份合成样本，材料甲和乙各12份，在同一条件下测量响应。';
const resultEvidence = '材料甲的响应较材料乙高15%。';
const literatureEvidence = '对照测量应在相同条件下进行，以便比较材料响应差异。';
const material = '合成验收资料。'+methodEvidence+resultEvidence+'仅做描述性比较。QUICK_EVIDENCE_73';
const reference = '用于界面验收的参考资料。'+literatureEvidence+'QUICK_REFERENCE_39';
const formatOrder = ['摘要','引言','结果','讨论','方法','结论'];
const formatReference = '# 格式参考稿 QUICK_FORMAT_52\n\n'+formatOrder.map(heading=>`## ${heading}\n\n格式示例段落。`).join('\n\n');
const formatLayout = {width:612,height:792,left:90,right:64,top:54,bottom:60,titleSize:23,headingSize:16,bodySize:12,bodyLeading:18,bodyAfter:7};
const subscriptTokens = ['x₁','x₂','x₃','x₄','x₅','xᵢ'];
const chapters = {
  abstract:'在24份同批合成样本中比较材料甲与材料乙的响应。材料甲响应较高，解释限于本批样本。QD_ABSTRACT',
  introduction:'材料结构与响应的关联可在相同测量条件下进行比较。本研究以合成样本检验材料差异与响应之间的关系。QD_INTRODUCTION',
  methods:`材料甲和材料乙各12份，共24份合成样本。在同一条件下测量响应，随后对两组做描述性比较。记录索引为${subscriptTokens.join('、')}。QD_METHODS\n\nQD_LAYOUT_NEXT 同一条件下的记录按组整理。`,
  results:'材料甲的响应较材料乙高15%，本次比较未包含推断统计。QD_RESULTS',
  discussion:'所观察的响应差异局限于本批合成样本，需要独立批次检验其稳定性。QD_DISCUSSION',
  conclusion:'合成材料结构差异与本批样本的响应差异同时出现。QD_CONCLUSION',
};
const checks = [], errors = [], expectedFailures = [], blocked = [], requests = [], downloads = [], officeConversions = [];
const landingLayouts = [];
let privateTemplatePages=[];
const literatureCalls = {searches:[],downloads:0};

function officePageSizes(document) {
  return Array.from(document.matchAll(/<w:pgSz\b[^>]*>/g),([tag])=>({
    width:Number(tag.match(/\bw:w="(\d+)"/)?.[1])/20,
    height:Number(tag.match(/\bw:h="(\d+)"/)?.[1])/20,
  })).filter(({width,height})=>width>0&&height>0);
}

function mockPlan(prompt) {
  const evidence = [];
  for (const [kind,quote] of [['methods',methodEvidence],['results',resultEvidence],['literature',literatureEvidence]]) {
    const source = prompt.sources.find(source=>[source.text,...(source.excerpts||[])].some(text=>text?.includes(quote)));
    if(source)evidence.push({kind,sourceId:source.id,quote});
  }
  const downloaded=prompt.sources.find(source=>source.text?.includes(openExcerpt));
  if(downloaded)evidence.push({kind:'literature',sourceId:downloaded.id,quote:openExcerpt});
  return {
    question:'在统一测量条件下，两组样本的响应是否有差异？',
    outline:Object.fromEntries(sections.map(id=>[id,'围绕现有合成样本开展有边界的描述性比较。'])),
    evidence,
    conflicts:[],
  };
}

function streamResponse(content,finishReason='stop') {
  const events = [
    {choices:[{index:0,delta:{content}}]},
    {choices:[{index:0,delta:{},finish_reason:finishReason}]},
  ];
  return events.map(event=>`data: ${JSON.stringify(event)}\n\n`).join('')+'data: [DONE]\n\n';
}

function readPayload(text) {
  const firstBrace=text.indexOf('{');
  const taskStart=text.indexOf('\n\n写作任务：',firstBrace);
  return JSON.parse(text.slice(firstBrace,taskStart<0?undefined:taskStart));
}

function makeFormatReferenceDocx() {
  const entries=unzipSync(buildReviewDocx({text:formatReference}));
  const read=filename=>strFromU8(entries[filename]);
  const write=(filename,xml)=>{entries[filename]=strToU8(xml);};
  const {width,height,left,right,top,bottom,titleSize,headingSize,bodySize,bodyLeading,bodyAfter}=formatLayout;
  const document=read('word/document.xml')
    .replace(/<w:pgSz\b[^>]*\/>/,`<w:pgSz w:w="${width*20}" w:h="${height*20}"/>`)
    .replace(/<w:pgMar\b[^>]*\/>/,`<w:pgMar w:top="${top*20}" w:right="${right*20}" w:bottom="${bottom*20}" w:left="${left*20}" w:header="480" w:footer="480" w:gutter="0"/>`);
  write('word/document.xml',document);
  let styles=read('word/styles.xml');
  for(const [id,font,size,alignment,level] of [
    ['Normal','Times New Roman',bodySize,'left'],['Title','Calibri',titleSize,'right'],
    ['Heading1','Calibri',headingSize,'left',0],['Heading2','Calibri',headingSize,'left',1],
  ]) {
    const pattern=new RegExp(`(<w:style\\b[^>]*w:styleId="${id}"[^>]*>)[\\s\\S]*?(</w:style>)`);
    assert.match(styles,pattern);
    const line=id==='Normal'?bodyLeading:19,after=id==='Normal'?bodyAfter:8;
    const paragraph=`<w:jc w:val="${alignment}"/><w:spacing w:before="0" w:after="${after*20}" w:line="${line*20}" w:lineRule="exact"/>${level===undefined?'':`<w:outlineLvl w:val="${level}"/>`}`;
    const run=`<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/><w:sz w:val="${size*2}"/><w:szCs w:val="${size*2}"/>`;
    styles=styles.replace(pattern,(_match,start,end)=>`${start}<w:name w:val="${id}"/><w:qFormat/><w:pPr>${paragraph}</w:pPr><w:rPr>${run}</w:rPr>${end}`);
  }
  write('word/styles.xml',styles);
  return zipSync(entries);
}

await mkdir(output,{recursive:true});
const browser = await chromium.launch({channel:'msedge',headless:true});
let releaseModel, releaseChapter, releaseIdea;
let closing=false;
try {
  const context = await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  let holdModel, holdChapter, holdIdea, downloadedPdf, failedResumeOnce=false;
  const hasResultEvidence=new Map();
  await context.route('**/*', async route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.origin!==origin) {
      if(!['http:','https:'].includes(url.protocol))return route.continue();
      blocked.push(url.origin+url.pathname);
      return route.abort();
    }
    if(url.pathname==='/api/account/session')return route.fulfill({json:{user:null,teams:[],filesReady:false}});
    if(url.pathname==='/api/literature/search') {
      const {query}=request.postDataJSON();
      literatureCalls.searches.push(query);
      const records=/memory/.test(query)&&/retrieval/.test(query) ? [{provider:'PubMed',id:'41323456',pmcid:'PMC1234567',
        title:autoArticleTitle,authors:['Synthetic Author'],year:2026,abstract:'An example report on long-term memory retrieval.'}] : [];
      return route.fulfill({json:{provider:'PubMed',status:records.length?'success':'no-results',searchedAt:'2026-11-25T07:00:00Z',query,records}});
    }
    if(url.pathname==='/api/literature/fulltext') {
      assert.equal(url.searchParams.get('id'),'PMC1234567');
      literatureCalls.downloads++;
      return route.fulfill({json:{text:openExcerpt}});
    }
    if(url.pathname==='/__qa/draft.pdf'&&downloadedPdf)return route.fulfill({contentType:'application/pdf',body:downloadedPdf});
    if(legacyTemplate&&url.pathname==='/api/documents/office-layout'&&request.method()==='POST') {
      const format=url.searchParams.get('format');
      const bytes=request.postDataBuffer();
      const privateInput=format==='docx'&&privateTemplate&&bytes.equals(privateTemplate.content);
      if(format==='docx')assert.ok(privateInput||bytes.equals(legacyTemplate.content),'The browser must send the unchanged local input bytes');
      else {
        assert.equal(format,'pdf');
        assert.equal(bytes.subarray(0,2).toString(),'PK','Native PDF conversion must receive a generated DOCX');
      }
      let response;
      try { response=await route.fetch({maxRedirects:0,timeout:135000}); }
      catch(error) { if(closing)return; throw error; }
      if(privateInput&&response.ok()) {
        const parts=unzipSync(await response.body());
        privateTemplatePages=officePageSizes(strFromU8(parts['word/document.xml']));
      }
      const error=response.ok()?'':(await response.text()).slice(0,240);
      officeConversions.push({format,status:response.status(),bytes:bytes.length,privateInput:!!privateInput,
        ...(error?{error}:{})});
      return route.fulfill({response});
    }
    if(url.pathname==='/__qa/v1/chat/completions') {
      const input=request.postDataJSON();
      const system=input.messages[0].content;
      const message=input.messages.find(({role})=>role==='user').content;
      if(system.includes('提炼成简短英文检索关键词'))return route.fulfill({contentType:'text/event-stream',
        body:streamResponse('{"query":"synthetic comparative materials"}')});
      const prompt=readPayload(message);
      const id=system.match(/\[YANJI_ACADEMIC_QUICK_SECTION:([a-z0-9_-]+)\]/)?.[1];
      if(system.includes('[YANJI_ACADEMIC_QUICK_PLAN]')) {
        const finishReason=prompt.title===referenceOnly&&prompt.mode!=='compact'?'length':'stop';
        requests.push({kind:'plan',title:prompt.title,prompt,message,system,mode:prompt.mode,finishReason});
        const plan=mockPlan(prompt);
        if([adaptiveTitle,autoLiteratureTitle].includes(prompt.title)) {
          plan.paperType='literature';
          plan.sections=adaptiveSections;
        }
        hasResultEvidence.set(prompt.title,plan.evidence.some(({kind,sourceId})=>kind==='results'&&
          prompt.sources.some(({id,kind:sourceKind})=>id===sourceId&&sourceKind!=='literature')));
        if(holdModel)await holdModel;
        return route.fulfill({contentType:'text/event-stream',body:streamResponse(JSON.stringify(plan),finishReason)});
      }
      if(system.includes('[YANJI_ACADEMIC_QUICK_AUDIT]')) {
        const paperTitle=requests.findLast(({kind})=>kind==='section')?.title;
        requests.push({kind:'audit',title:paperTitle,prompt,message,system});
        const issues=paperTitle===adaptiveTitle ? [{sectionId:'evaluation',quote:adaptiveProse.evaluation,reason:'核对所纳入资料的范围。'}] : [];
        return route.fulfill({contentType:'text/event-stream',body:streamResponse(JSON.stringify({issues}))});
      }
      if(system.includes('[YANJI_ACADEMIC_IDEA]')&&prompt.planOnly) {
        requests.push({kind:'idea-plan',title:prompt.paper?.title});
        if(holdIdea)await holdIdea;
        const plan={directions:'合成验收研究方向。',ideas:[{title:'材料对照',question:'组别是否影响响应？',evidence:'已有记录',method:'合成对照'}]};
        return route.fulfill({contentType:'text/event-stream',body:streamResponse(JSON.stringify(plan))}).catch(()=>{});
      }
      if(id) {
        const paperTitle=prompt.论文?.题目;
        requests.push({kind:'section',title:paperTitle,id,prompt,message,system});
        if(paperTitle===resumeTitle&&id==='results'&&!failedResumeOnce) {
          failedResumeOnce=true;
          return route.fulfill({status:503,json:{error:{message:'Synthetic chapter interruption'}}});
        }
        const blockingThisChapter=paperTitle===resumeTitle&&id==='results'&&holdChapter;
        if(blockingThisChapter)await blockingThisChapter;
        const autoDraft=paperTitle===autoLiteratureTitle;
        const quote=autoDraft?openExcerpt:literatureEvidence;
        const source=prompt.已提供资料?.find(item=>item.正文?.includes(quote));
        const citation=(autoDraft?id==='approaches':id==='introduction')&&source ? `[来源:${source.编号}｜${quote}]` : '';
        const prose=[titleOnly,referenceOnly].includes(paperTitle)&&!hasResultEvidence.get(paperTitle)
          ? (id==='results' ? '不应存在的模拟结果 QD_UNSUPPORTED' : '本研究关注对照测量的比较条件，实际结果仍需作者提供。')
          : autoDraft&&id==='approaches' ? '公开研究比较了当前记录与历史记录的检索方法。'
            : [adaptiveTitle,autoLiteratureTitle].includes(paperTitle) ? adaptiveProse[id]
              : paperTitle===ieeeTitle ? Array.from({length:id==='introduction'?14:1},()=>ieeeParagraph).join('\n\n') : chapters[id];
        const authored = paperTitle===adaptiveTitle&&id==='abstract'
          ? '<think>PRIVATE_REASONING_FIXTURE</think> I searched arXiv to write this abstract. '+prose+'\n\n[待补充：EXPORT_NOTE_FIXTURE]'
          : prose;
        const response=route.fulfill({contentType:'text/event-stream',body:streamResponse(authored+citation)});
        return blockingThisChapter ? response.catch(()=>{}) : response;
      }
      return route.fulfill({status:400,json:{error:{message:'Unexpected academic quick drafting model request'}}});
    }
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'Isolated academic QA blocks application writes'}});
    return route.continue();
  });

  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error=>errors.push(error.message));
  page.on('response', response=>{
    const endpoint=new URL(response.url()).pathname;
    if(endpoint==='/__qa/v1/chat/completions'&&response.status()===503)expectedFailures.push(response.status());
    else if(response.status()>=400&&!endpoint.startsWith('/api/'))errors.push(`${response.status()} ${response.url()}`);
  });
  const snapshot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}'));
  const findPaper=async title=>(await snapshot()).writingProjects?.find(item=>item.title===title);
  const markCheck=message=>{checks.push(message);console.log('PASS '+message);};
  const saveScreenshot=name=>page.screenshot({path:path.join(output,name),animations:'disabled'});
  const dismissGuestAuth=async()=>{
    await page.locator('.profile-account[data-session-status="ready"]').waitFor({state:'attached'});
    const close=page.locator('.team-auth-branded [data-action="close-modal"]');
    if (await close.isVisible()) await close.click();
  };
  const reload=async()=>{await page.reload();await dismissGuestAuth();};
  const landing=async()=>{
    await page.goto(origin+'/#writing/academic');
    await dismissGuestAuth();
    await page.getByRole('heading',{name:'学术论文工作台',exact:true}).waitFor();
  };
  const quickEntry=page.locator('#academic-quick-entry');
  const newPaperEntry=page.locator('#academic-new-paper-entry');
  const form=page.locator('#academic-quick-draft-form');
  const newPaperForm=page.locator('#academic-start-form');
  const result=page.locator('#academic-quick-draft-result');
  const action=name=>result.locator(`[data-academic-action="${name}"]`);
  const recentRow=id=>page.locator(`.academic-recent-paper[data-id="${id}"]`);
  const topbar=page.locator('.academic-project-header');
  const toolsMenu=topbar.locator('.academic-topbar-menu');
  const workspaceTab=tab=>topbar.locator(`[data-academic-action="workspace-tab"][data-tab="${tab}"]`);
  async function openTools() {
    if (!await toolsMenu.evaluate(menu=>menu.open)) await toolsMenu.locator(':scope > summary').click();
  }
  async function reviewRecent(row) {
    await row.click();
    await workspaceTab('collaboration').waitFor();
    assert.equal(await workspaceTab('collaboration').getAttribute('aria-current'),'page');
    await openTools();
    await toolsMenu.locator('[data-academic-action="quick-review"]').click();
    await result.waitFor();
  }
  const quickNext=form.locator('[data-academic-action="quick-next"]');
  const quickPrevious=form.locator('[data-academic-action="quick-prev"]');
  const stepHeading={1:'论文题目与写作目标',2:'研究材料',3:'写作及导出设置'};

  async function assertQuickStep(step) {
    await page.locator(`#academic-quick-draft-form[data-quick-step="${step}"]`).waitFor();
    await form.locator(`[data-quick-step-panel="${step}"]`).getByRole('heading',{name:stepHeading[step],exact:true}).waitFor();
    for(const expected of Object.keys(stepHeading).map(Number)){
      const panel=form.locator(`[data-quick-step-panel="${expected}"]`);
      assert.equal(await panel.isVisible(),expected===step);
      assert.equal(await panel.evaluate(element=>element.inert),expected!==step);
    }
    assert.equal(await form.locator('button[type="submit"]').isVisible(),step===3);
  }

  async function recentProgress(id,status,completed,total=6) {
    const row=recentRow(id);
    const meter=total ? `progress[value="${completed}"][max="${total}"]` : 'progress:not([value])';
    await row.locator(`.academic-recent-progress[data-quick-progress="${status}"] ${meter}`).waitFor();
    return row;
  }

  async function assertCollapsedCards(layout) {
    await quickEntry.waitFor();
    await newPaperEntry.waitFor();
    await quickEntry.getByText('一键生成论文初稿',{exact:true}).waitFor();
    await newPaperEntry.getByText('新建论文',{exact:true}).waitFor();
    assert.equal(await quickEntry.getAttribute('aria-expanded'),'false');
    assert.equal(await newPaperEntry.getAttribute('aria-expanded'),'false');
    assert.equal(await form.isVisible(),false);
    assert.equal(await newPaperForm.isVisible(),false);
    const viewport=page.viewportSize();
    const quick=await quickEntry.boundingBox(),newPaper=await newPaperEntry.boundingBox();
    assert.ok(quick&&newPaper);
    assert.ok(Math.abs(quick.x-newPaper.x)<=2&&Math.abs(quick.width-newPaper.width)<=2,'Landing cards should align');
    assert.ok(quick.y+quick.height<=newPaper.y,'Landing cards should not overlap');
    for(const box of [quick,newPaper]) {
      assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1);
      assert.ok(box.height<=108,'Collapsed card should not occupy a form-sized vertical region');
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    landingLayouts.push({layout,viewport,quick,newPaper});
  }

  async function waitForExport(paperTitle, expectResults=false) {
    const reached=await page.waitForFunction(({title,expectResults})=>{
      const failure=document.querySelector('#academic-quick-draft-result[data-quick-status="error"] [role="alert"]');
      if(failure)return {error:failure.textContent};
      const state=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');
      const checkpoint=state.writingProjects?.find(paper=>paper.title===title)?.academic?.quickDraft?.checkpoint;
      if(checkpoint?.complete&&(!expectResults||checkpoint.facts.hasResults))return {complete:true};
    },{title:paperTitle,expectResults},{timeout:60000});
    assert.deepEqual(await reached.jsonValue(),{complete:true});
    await action('quick-export-word').waitFor();
  }

  async function uploadFile(id,name,content,mimeType='text/plain') {
    await page.locator(`#${id}`).setInputFiles({name,mimeType,buffer:Buffer.from(content)});
    await page.locator('#academic-quick-draft-form[aria-busy="false"]').waitFor({timeout:mimeType==='application/msword'?95000:15000});
  }

  async function startQuickDraft(paperTitle, {withMaterials=false, withFormat=false, withReferencesOnly=false, formatUpload=null, journalId} = {}) {
    await landing();
    await quickEntry.click();
    await assertQuickStep(1);
    await form.locator('[name="title"]').fill(paperTitle);
    if(withMaterials || paperTitle===adaptiveTitle) await form.locator('[name="requirements"]').fill(
      paperTitle===adaptiveTitle ? '写一篇中文综述，参考同类文献并按主题组织。' : instructions);
    await quickNext.click();
    await assertQuickStep(2);
    if(withMaterials) {
      await uploadFile('academic-quick-draft-files','synthetic-experimental-record.txt',material);
      await uploadFile('academic-quick-draft-references','synthetic-reference.txt',reference);
    }
    if(withReferencesOnly) {
      await uploadFile('academic-quick-draft-references','synthetic-prior-literature.txt',reference+methodEvidence+resultEvidence+'均为文献中的既往资料。');
    }
    await quickNext.click();
    await assertQuickStep(3);
    assert.equal(await form.locator('[name="journalTemplateId"]').inputValue(),'generic');
    if(journalId) await form.locator('[name="journalTemplateId"]').selectOption(journalId);
    if(withFormat||formatUpload) {
      const referenceFile=formatUpload||{name:'synthetic-format-reference.docx',content:makeFormatReferenceDocx(),
        mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
      await uploadFile('academic-quick-draft-template',referenceFile.name,referenceFile.content,referenceFile.mimeType);
    }
    if(withMaterials)assert.equal(await form.locator('[name="requirements"]').inputValue(),instructions);
    assert.equal(await form.locator('[name="title"]').inputValue(),paperTitle,'Material reads must preserve the entered paper title');
    await form.locator('button[type="submit"]').click();
    const outcome=await page.waitForFunction(()=>{
      if(document.getElementById('academic-quick-draft-result'))return {result:true};
      const error=document.querySelector('#academic-quick-draft-form [role="alert"], #toast.visible')?.textContent;
      const modal=document.querySelector('#modal-root .modal h2')?.textContent;
      if(error||modal)return {error,modal};
    }).catch(async error=>{
      const state=await page.evaluate(()=>({path:location.hash,body:document.querySelector('#main')?.innerText.slice(0,1500),toast:document.getElementById('toast')?.textContent}));
      throw new Error(`Quick draft did not open: ${JSON.stringify({state,errors})}`,{cause:error});
    });
    assert.deepEqual(await outcome.jsonValue(),{result:true},'Quick draft should start after valid materials and model setup');
    assert.match(new URL(page.url()).hash,/^#writing\/academic\/[^/]+\/generation$/);
  }

  async function saveDownload(button, name) {
    const pending=page.waitForEvent('download',{timeout:legacyTemplate?140000:60000});
    await button.click();
    const download=await pending.catch(async cause=>{
      const details=await page.evaluate(()=>({notice:document.getElementById('toast')?.textContent,
        problem:document.querySelector('#academic-quick-draft-result [role="alert"]')?.textContent}));
      throw new Error(`Download ${name} did not start: ${JSON.stringify({details,errors,officeConversions})}`,{cause});
    });
    const file=path.join(output,name);
    await download.saveAs(file);
    const bytes=await readFile(file);
    downloads.push({filename:download.suggestedFilename(),file:name,bytes:bytes.length});
    return bytes;
  }

  async function extractPdf(bytes) {
    assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
    downloadedPdf=bytes;
    return page.evaluate(async()=>{
      const pdfjs=await import('/vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs';
      const data=new Uint8Array(await(await fetch('/__qa/draft.pdf')).arrayBuffer());
      const loadingTask=pdfjs.getDocument({data,verbosity:0});
      try{
        const pdf=await loadingTask.promise;
        const parts=[],items=[];
        let pageSize, firstPageImage;
        for(let i=1;i<=pdf.numPages;i++){
          const rendered=await pdf.getPage(i);
          if(i===1) {
            const {width,height}=rendered.getViewport({scale:1});
            pageSize={width,height};
            const viewport=rendered.getViewport({scale:1.2});
            const canvas=document.createElement('canvas');
            canvas.width=Math.ceil(viewport.width);
            canvas.height=Math.ceil(viewport.height);
            await rendered.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
            firstPageImage=canvas.toDataURL('image/png').split(',')[1];
          }
          const content=(await rendered.getTextContent()).items;
          parts.push(content.map(item=>item.str||'').join(''));
          for(const item of content)if(item.str&&item.transform) {
            const [a,b,,,x,y]=item.transform;
            items.push({text:item.str,x,y,width:item.width,size:Math.hypot(a,b),page:i});
          }
        }
        return {text:parts.join('\n'),pageSize,items,firstPageImage};
      }finally{await loadingTask.destroy();}
    });
  }

  function extractDocx(bytes) {
    assert.equal(bytes.subarray(0,2).toString(),'PK');
    const entries=unzipSync(bytes);
    assert.ok(entries['word/document.xml']);
    return {document:strFromU8(entries['word/document.xml']),styles:strFromU8(entries['word/styles.xml'])};
  }

  function assertExportLayout(word,pdf,paperTitle=title) {
    const {width,height,left,right,top,bottom,titleSize,headingSize,bodySize,bodyLeading,bodyAfter}=formatLayout;
    const pageSize=word.document.match(/<w:pgSz\b[^>]*>/)?.[0]||'';
    const margins=word.document.match(/<w:pgMar\b[^>]*>/)?.[0]||'';
    assert.ok(pageSize.includes(`w:w="${width*20}"`)&&pageSize.includes(`w:h="${height*20}"`));
    for(const [name,value] of Object.entries({left,right,top,bottom}))assert.ok(margins.includes(`w:${name}="${value*20}"`));

    const paragraphs=Array.from(word.document.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g),match=>match[0]);
    const paragraphProperties=text=>{
      const node=paragraphs.find(item=>item.includes(text))||'';
      const id=node.match(/<w:pStyle\s+w:val="([^"]+)"/)?.[1];
      const style=id?word.styles.match(new RegExp(`<w:style\\b[^>]*w:styleId="${id}"[^>]*>[\\s\\S]*?</w:style>`))?.[0]:'';
      return node+(style||'');
    };
    const wordTitle=paragraphProperties(paperTitle);
    assert.match(wordTitle,new RegExp(`<w:sz w:val="${titleSize*2}"`));
    assert.match(wordTitle,/<w:jc w:val="right"/);
    const wordHeading=paragraphProperties('>引言<');
    assert.match(wordHeading,new RegExp(`<w:sz w:val="${headingSize*2}"`));
    const wordBody=paragraphProperties('QD_METHODS');
    assert.match(wordBody,new RegExp(`<w:sz w:val="${bodySize*2}"`));
    assert.ok(wordBody.includes(`w:line="${bodyLeading*20}"`)&&wordBody.includes(`w:after="${bodyAfter*20}"`));

    const near=(actual,expected,range=1)=>assert.ok(Math.abs(actual-expected)<=range,`Expected ${actual} near ${expected}`);
    near(pdf.pageSize.width,width);
    near(pdf.pageSize.height,height);
    const titleBaseline=Math.max(...pdf.items.filter(item=>item.page===1).map(item=>item.y));
    const pdfTitle=pdf.items.filter(item=>item.page===1&&Math.abs(item.y-titleBaseline)<1).sort((a,b)=>a.x-b.x);
    const pdfHeading=pdf.items.find(item=>item.text.trim()==='引言');
    const pdfBody=pdf.items.find(item=>item.text.includes('QD_METHODS'));
    const nextParagraph=pdf.items.find(item=>item.text.includes('QD_LAYOUT_NEXT'));
    assert.equal(pdfTitle.map(item=>item.text).join('').trim(),paperTitle);
    assert.ok(pdfHeading&&pdfBody&&nextParagraph);
    for(const item of pdfTitle)near(item.size,titleSize);
    near(Math.max(...pdfTitle.map(item=>item.x+item.width)),width-right,3);
    near(pdfHeading.size,headingSize);
    near(pdfHeading.x,left);
    near(pdfBody.size,bodySize);
    assert.equal(pdfBody.page,nextParagraph.page);
    near(pdfBody.y-nextParagraph.y,bodyLeading+bodyAfter,1);

    const wordOrder=formatOrder.map(label=>paragraphs.findIndex(item=>item.includes(`>${label}<`)));
    const pdfOrder=formatOrder.map(label=>pdf.items.findIndex(item=>item.text.trim()===label));
    for(const sequence of [wordOrder,pdfOrder])assert.ok(sequence.every((value,index)=>value>=0&&(!index||value>sequence[index-1])),
      `Expected the template chapter order: ${sequence.join(', ')}`);
  }

  function assertLegacyLayout(paper) {
    const reference=paper.academic.referenceTemplate;
    assert.equal(reference?.filename,legacyTemplate.name);
    const actual=reference.layout;
    for(const key of ['width','height','left','right','top','bottom'])assert.equal(actual.page[key],formatLayout[key]);
    assert.deepEqual(actual.headings.map(({text})=>text),formatOrder);
    assert.equal(actual.styles.title.size,formatLayout.titleSize);
    assert.equal(actual.styles.title.align,'right');
    assert.equal(actual.styles.body.size,formatLayout.bodySize);
  }

  await landing();
  await assertCollapsedCards('desktop');
  await saveScreenshot('desktop-academic-landing-collapsed.png');
  const quickProbeTitle='试填一键起草题目', quickProbeRequirements='同一入口合起后保留写作要求。', newProbeTitle='试填新建论文题目';
  await quickEntry.click();
  await assertQuickStep(1);
  assert.equal(await quickEntry.getAttribute('aria-expanded'),'true');
  if(await quickNext.isEnabled())await quickNext.click();
  await assertQuickStep(1);
  await form.locator('[name="title"]').fill(quickProbeTitle);
  await form.locator('[name="requirements"]').fill(quickProbeRequirements);
  await saveScreenshot('desktop-quick-draft-wizard-goal.png');
  await quickNext.click();
  await assertQuickStep(2);
  const probeMaterial='wizard-draft-material.txt';
  await uploadFile('academic-quick-draft-files',probeMaterial,methodEvidence);
  await form.getByText(probeMaterial,{exact:true}).waitFor();
  await quickNext.click();
  await assertQuickStep(3);
  const options=form.locator('#academic-quick-draft-options');
  const language=options.locator('[name="language"]');
  const quickJournal=options.locator('[name="journalTemplateId"]');
  await language.selectOption('English');
  await quickJournal.selectOption('scientific-reports');
  await quickPrevious.click();
  await assertQuickStep(2);
  assert.equal(await language.isVisible(),false);
  await form.getByText(probeMaterial,{exact:true}).waitFor();
  await quickPrevious.click();
  await assertQuickStep(1);
  assert.equal(await form.locator('[name="title"]').inputValue(),quickProbeTitle);
  assert.equal(await form.locator('[name="requirements"]').inputValue(),quickProbeRequirements);
  await quickNext.click();
  await assertQuickStep(2);
  await form.getByText(probeMaterial,{exact:true}).waitFor();
  await quickNext.click();
  await assertQuickStep(3);
  assert.equal(await language.inputValue(),'English');
  assert.equal(await quickJournal.inputValue(),'scientific-reports');
  await saveScreenshot('desktop-quick-draft-wizard-settings.png');
  markCheck('The three quick-draft steps reveal only their own fields and retain the goal, uploads and export settings through Back and Next');
  await newPaperEntry.click();
  await newPaperForm.waitFor();
  assert.equal(await newPaperEntry.getAttribute('aria-expanded'),'true');
  assert.equal(await form.isVisible(),true);
  const probeJournal=newPaperForm.locator('#academic-optional-journal');
  if(!await probeJournal.evaluate(element=>element.open))await probeJournal.locator('summary').click();
  await newPaperForm.locator('#academic-start-title').fill(newProbeTitle);
  await probeJournal.locator('[data-journal-id="scientific-reports"] .writing-journal-card').click();

  await quickEntry.click();
  await form.waitFor({state:'hidden'});
  assert.equal(await quickEntry.getAttribute('aria-expanded'),'false');
  assert.equal(await newPaperForm.isVisible(),true);
  await quickEntry.click();
  await assertQuickStep(3);
  assert.equal(await form.locator('[name="title"]').inputValue(),quickProbeTitle);
  assert.equal(await form.locator('[name="requirements"]').inputValue(),quickProbeRequirements);
  assert.equal(await language.inputValue(),'English');
  assert.equal(await quickJournal.inputValue(),'scientific-reports');

  await newPaperEntry.click();
  await newPaperForm.waitFor({state:'hidden'});
  assert.equal(await newPaperEntry.getAttribute('aria-expanded'),'false');
  assert.equal(await form.isVisible(),true);
  await newPaperEntry.click();
  await newPaperForm.waitFor();
  assert.equal(await newPaperForm.locator('#academic-start-title').inputValue(),newProbeTitle);
  assert.match(await newPaperForm.locator('#academic-selected-journal').textContent(),/Scientific Reports/);
  assert.equal(await newPaperForm.locator('#academic-start-submit').isEnabled(),true);
  assert.equal(await findPaper(quickProbeTitle),undefined);
  assert.equal(await findPaper(newProbeTitle),undefined);
  assert.equal(requests.length,0);
  markCheck('Both landing cards start collapsed, reopen independently and retain unsaved input and journal selection');

  await page.setViewportSize({width:390,height:844});
  await reload();
  await assertCollapsedCards('mobile');
  await saveScreenshot('mobile-academic-landing-collapsed.png');
  await quickEntry.click();
  await assertQuickStep(1);
  await form.locator('[name="title"]').fill('移动端向导排版验收');
  for(const step of [2,3]){
    await quickNext.click();
    await assertQuickStep(step);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  await saveScreenshot('mobile-quick-draft-wizard-settings.png');
  await quickEntry.click();
  await form.waitFor({state:'hidden'});
  await newPaperEntry.click();
  await newPaperForm.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await newPaperEntry.click();
  await newPaperForm.waitFor({state:'hidden'});
  await page.setViewportSize({width:1440,height:900});
  markCheck('The collapsed cards align on mobile and both forms open and close without horizontal overflow');

  await reload();
  await page.evaluate(async base=>{
    const {saveConfiguredModel}=await import('/model-store.js');
    await saveConfiguredModel({id:'qa-quick-draft',name:'Synthetic quick-draft model',model:'qa-model',baseUrl:base+'/__qa/v1'},'synthetic-quick-draft-key');
  },origin);

  holdModel=new Promise(resolve=>{releaseModel=resolve;});
  await startQuickDraft(title,{withMaterials:true,withFormat:true});
  const draftUrl=page.url();
  const draftId=(await findPaper(title)).id;
  await action('quick-stop').waitFor();
  assert.equal(await result.locator('[data-quick-chapter]').count(),0);
  await result.getByRole('progressbar',{name:'论文目录规划中'}).waitFor();
  assert.equal(await action('quick-resume').isVisible(),false);
  await saveScreenshot('desktop-quick-draft-progress.png');
  await action('quick-back').click();
  const activeRow=await recentProgress(draftId,'running',0,0);
  await reviewRecent(activeRow);
  await action('quick-stop').waitFor();
  assert.equal(page.url(),draftUrl,'A running recent item should reopen the same paper');
  holdModel=null;releaseModel();releaseModel=undefined;
  await waitForExport(title);
  assert.equal(page.url(),draftUrl,'Generation and review should use the same manuscript route');
  await result.locator('[data-quick-review]').waitFor();
  assert.equal(await result.locator('[data-quick-chapter]').count(),6);
  await saveScreenshot('desktop-quick-draft-review.png');
  const fullCalls=requests.filter(request=>request.title===title);
  assert.deepEqual(fullCalls.map(({kind,id})=>id||kind),['plan',...generationOrder,'audit']);
  const savedDraft=await findPaper(title);
  assert.equal(savedDraft.academic.template.id,'generic');
  const uploadedLayout=savedDraft.academic.referenceTemplate.layout;
  for(const key of ['width','height','left','right','top','bottom'])assert.equal(uploadedLayout.page[key],formatLayout[key]);
  assert.deepEqual(uploadedLayout.headings.map(({text})=>text),formatOrder);
  assert.ok(fullCalls[0].message.includes('QUICK_REQUIREMENT_91'));
  assert.ok(fullCalls[0].message.includes('QUICK_EVIDENCE_73'));
  assert.ok(fullCalls[0].message.includes('QUICK_REFERENCE_39'));
  assert.ok(fullCalls[0].prompt.formatReference.text.includes('QUICK_FORMAT_52'));
  assert.ok(fullCalls[0].prompt.sources.every(source=>!source.text.includes('QUICK_FORMAT_52')));
  assert.ok(fullCalls.find(({id})=>id==='methods').prompt.论文格式参考.text.includes('QUICK_FORMAT_52'));
  assert.ok(fullCalls.find(({id})=>id==='results').message.includes(resultEvidence));
  markCheck('One click keeps progress and review on the manuscript route and sends six grounded chapter requests');

  await action('quick-back').click();
  await reviewRecent(await recentProgress(draftId,'ready',6));
  await result.waitFor();
  assert.equal(page.url(),draftUrl);
  markCheck('Recent papers show indeterminate planning until the section count is known and reopen the same manuscript');

  const wordBytes=await saveDownload(action('quick-export-word'),'synthetic-quick-draft.docx');
  const pdfBytes=await saveDownload(action('quick-export-pdf'),'synthetic-quick-draft.pdf');
  const word=extractDocx(wordBytes),pdf=await extractPdf(pdfBytes);
  const wordText=word.document,pdfText=pdf.text;
  for(const text of [wordText,pdfText]) {
    assert.ok(text.includes(title));
    for(const heading of headings)assert.ok(text.includes(heading));
    for(const id of sections)assert.ok(text.includes(`QD_${id.toUpperCase()}`),`Export must include ${id} prose`);
    assert.doesNotMatch(text,/QUICK_FORMAT_52|格式示例段落/);
    for(const token of subscriptTokens)assert.ok(text.includes(token),`Export must retain the exact glyph ${token}`);
  }
  assertExportLayout(word,pdf);
  markCheck('Word and PDF apply the uploaded DOCX page size, margins, typography and chapter order without copying template text');
  await writeFile(path.join(output,'synthetic-quick-draft-pdf-extracted.txt'),pdfText);
  await writeFile(path.join(output,'synthetic-quick-draft-pdf-first-page.png'),Buffer.from(pdf.firstPageImage,'base64'));
  await action('quick-open-editor').click();
  await workspaceTab('manuscript').waitFor();
  assert.equal(await workspaceTab('manuscript').getAttribute('aria-current'),'page');
  assert.equal(page.url(),draftUrl.replace(/\/generation$/,''));
  assert.ok(await findPaper(title),'The editable manuscript remains in the normal paper workspace');
  await openTools();
  assert.equal(await topbar.getByRole('button',{name:'生成初稿',exact:true}).count(),0);
  assert.equal(await topbar.locator('[data-academic-action="quick-review"]').count(),1);
  markCheck('Both actual downloads contain the six chapters and the manuscript opens in the existing editor');
  markCheck('Word and PDF preserve mixed subscript glyphs and the completed quick-draft editor omits the duplicate action');

  await startQuickDraft(adaptiveTitle,{withReferencesOnly:true});
  await waitForExport(adaptiveTitle);
  const adaptive=(await findPaper(adaptiveTitle));
  const adaptiveIds=adaptiveSections.map(({id})=>id);
  const adaptiveHeadings=adaptiveSections.map(({label})=>label);
  assert.deepEqual(adaptive.academic.quickDraft.checkpoint.sections.map(({id})=>id),adaptiveIds);
  assert.deepEqual(await result.locator('[data-quick-chapter] h2').allTextContents(),adaptiveHeadings);
  assert.doesNotMatch(await result.locator('[data-quick-review]').innerText(),/依赖的资料或章节已改变/);
  await result.locator(`progress[value="${adaptiveIds.length}"][max="${adaptiveIds.length}"]`).waitFor();
  assert.ok(requests.find(({kind,title})=>kind==='plan'&&title===adaptiveTitle).message.includes('synthetic-prior-literature.txt'));
  const auditWarning=result.locator('[data-quick-review] li').filter({hasText:'核对所纳入资料的范围。'});
  await auditWarning.locator('[data-academic-action="quick-jump"][data-section="evaluation"]').click();
  assert.equal(await page.evaluate(()=>document.activeElement?.closest('[data-quick-chapter]')?.dataset.quickChapter),'evaluation');
  await reload();
  assert.deepEqual(await result.locator('[data-quick-chapter] h2').allTextContents(),adaptiveHeadings);
  await saveScreenshot('desktop-adaptive-review.png');
  const adaptiveWord=extractDocx(await saveDownload(action('quick-export-word'),'synthetic-adaptive-review.docx')).document;
  const adaptivePdf=(await extractPdf(await saveDownload(action('quick-export-pdf'),'synthetic-adaptive-review.pdf'))).text;
  for (const text of [adaptiveWord,adaptivePdf]) {
    const positions=adaptiveHeadings.map(label=>text.indexOf(label));
    assert.ok(positions[0]>=0 && positions.every((position,index)=>!index||position>positions[index-1]));
    assert.doesNotMatch(text,/PRIVATE_REASONING_FIXTURE|I searched arXiv to write this abstract|EXPORT_NOTE_FIXTURE/);
  }
  assert.match(await result.locator('[data-quick-review]').innerText(),/EXPORT_NOTE_FIXTURE/);
  markCheck('Word and PDF exclude reasoning and drafting notes while the workbench retains unresolved notes');
  await action('quick-open-editor').click();
  await workspaceTab('collaboration').click();
  await page.locator('#academic-chat-form').waitFor();
  const adaptivePanel=page.locator('#academic-paper-panel');
  if (!await adaptivePanel.isVisible()) {
    await openTools();
    await page.locator('#academic-paper-panel-toggle').click();
  }
  const adaptiveTabs=adaptivePanel.locator('[data-academic-action="paper-panel-section"]');
  assert.deepEqual(await adaptiveTabs.evaluateAll(tabs=>tabs.map(tab=>tab.dataset.section)),adaptiveIds);
  await adaptiveTabs.filter({hasText:'可比性与评估局限'}).click();
  await adaptivePanel.locator('[data-academic-action="paper-panel-edit"]').click();
  await adaptivePanel.locator('#academic-section-text').fill('保留人工修订的主题章节。');
  await adaptivePanel.locator('[data-academic-action="paper-panel-edit"]').click();
  assert.equal((await findPaper(adaptiveTitle)).sections.evaluation.text,'保留人工修订的主题章节。');
  markCheck('The adaptive review outline is preserved across status, audit jump, reload, editable paper and both downloads');

  await startQuickDraft(autoLiteratureTitle);
  await waitForExport(autoLiteratureTitle);
  const searched=(await findPaper(autoLiteratureTitle)).academic.quickDraft.checkpoint;
  const [autoSource]=searched.supplementalSources;
  assert.equal(autoSource.title,autoArticleTitle);
  assert.match(autoSource.locator,/开放全文摘录/);
  assert.ok(literatureCalls.searches.some(query=>/memory.*retrieval/.test(query)));
  assert.equal(literatureCalls.downloads,1);
  assert.ok(searched.chapters.approaches.text.includes(autoSource.id));
  await reload();
  const autoCitation=result.locator('[data-quick-chapter="approaches"] [data-academic-action="citation"]');
  await autoCitation.click();
  const citationModal=page.getByRole('dialog',{name:'核对引用'});
  await citationModal.getByText(openExcerpt,{exact:true}).waitFor();
  await citationModal.locator('[data-action="close-modal"]').click();
  const autoWord=extractDocx(await saveDownload(action('quick-export-word'),'synthetic-autosearched-review.docx')).document;
  assert.ok(autoWord.includes(autoArticleTitle));
  await action('quick-open-editor').click();
  await workspaceTab('manuscript').waitFor();
  assert.equal(await workspaceTab('manuscript').getAttribute('aria-current'),'page');
  assert.ok((await findPaper(autoLiteratureTitle)).sources.some(({id})=>id===autoSource.id));
  markCheck('An automatic search acquires open full text, stores a verifiable citation on reload and carries it into editing and Word');

  await startQuickDraft(ieeeTitle,{journalId:'ieee-tai'});
  await waitForExport(ieeeTitle);
  assert.equal((await findPaper(ieeeTitle)).journal,'IEEE TAI');
  await action('export-template').click();
  await page.locator('#academic-export-template-source a').filter({hasText:'Engineering Trustworthy AI'}).waitFor();
  await page.getByRole('dialog',{name:'导出模板'}).getByRole('button',{name:'关闭',exact:true}).click();
  const ieeeWord=extractDocx(await saveDownload(action('quick-export-word'),'synthetic-ieee-draft.docx'));
  assert.match(ieeeWord.document,/<w:cols w:num="2"/);
  assert.match(ieeeWord.document,/<w:type w:val="continuous"/);
  assert.match(ieeeWord.document,/measurement conditions across repeated observations/);
  const ieeePdf=await extractPdf(await saveDownload(action('quick-export-pdf'),'synthetic-ieee-draft.pdf'));
  assert.deepEqual(ieeePdf.pageSize,{width:612,height:792});
  assert.match(ieeePdf.text,/I\.\s*Introduction/);
  assert.ok(ieeePdf.items.some(({x,page})=>page===1&&x>=311&&x<325),'The first PDF page should flow into its right body column');
  assert.ok(ieeePdf.items.some(({x,page})=>page===1&&x>=48&&x<62),'The first PDF page should start its left body column');
  await writeFile(path.join(output,'synthetic-ieee-draft-pdf.png'),Buffer.from(ieeePdf.firstPageImage,'base64'));
  markCheck('Selecting IEEE TAI automatically applies the referenced double-column profile to PDF and editable Word');

  await startQuickDraft(titleOnly);
  await waitForExport(titleOnly);
  await result.locator('[data-quick-review]').waitFor();
  const titleOnlyCalls=requests.filter(request=>request.title===titleOnly&&request.kind==='section');
  assert.deepEqual(titleOnlyCalls.map(({id})=>id),generationOrder.filter(id=>id!=='results'));
  const untested=(await findPaper(titleOnly)).academic.quickDraft.checkpoint.chapters;
  assert.equal(untested.results.status,'missing');
  assert.equal(untested.results.text,'');
  for(const id of ['abstract','discussion','conclusion'])assert.match(untested[id].text,/比较条件/);
  assert.doesNotMatch(await result.innerText(),/QD_UNSUPPORTED/);
  assert.match(await result.innerText(),/待补|缺少|未提供/);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.locator('#toast.visible').waitFor({state:'hidden'});
  await saveScreenshot('mobile-quick-draft-missing-results.png');
  await page.setViewportSize({width:1440,height:900});
  markCheck('Title-only generation leaves unsupported results pending while writing grounded context and limitations on desktop and mobile');

  const titleOnlyPaper=await findPaper(titleOnly), titleOnlyUrl=page.url();
  await action('quick-adjust').click();
  await assertQuickStep(2);
  const evidenceFields=form.locator('#academic-quick-draft-evidence');
  if(!await evidenceFields.evaluate(element=>element.open))await evidenceFields.locator('summary').click();
  await form.locator('[name="methods"]').fill(methodEvidence);
  await form.locator('[name="results"]').fill(resultEvidence);
  await quickNext.click();
  await assertQuickStep(3);
  await form.getByRole('button',{name:'保存材料并重新生成',exact:true}).click();
  await waitForExport(titleOnly,true);
  assert.equal(page.url(),titleOnlyUrl);
  const supplemented=await findPaper(titleOnly);
  assert.equal(supplemented.id,titleOnlyPaper.id);
  assert.equal(supplemented.academic.quickDraft.checkpoint.chapters.results.status,'ready');
  assert.match(supplemented.academic.quickDraft.checkpoint.chapters.results.text,/QD_RESULTS/);
  markCheck('Adding actual methods and results fills previously missing chapters in the same manuscript');

  await startQuickDraft(referenceOnly,{withReferencesOnly:true});
  await waitForExport(referenceOnly);
  const retryPlans=requests.filter(request=>request.title===referenceOnly&&request.kind==='plan');
  assert.deepEqual(retryPlans.map(({finishReason})=>finishReason),['length','stop']);
  assert.notEqual(retryPlans[0].mode,'compact');
  assert.equal(retryPlans[1].mode,'compact');
  assert.ok(retryPlans[1].prompt.sources.some(source=>source.kind==='literature'&&source.excerpts?.length>0));
  const referenceDraft=(await findPaper(referenceOnly)).academic.quickDraft.checkpoint;
  assert.equal(referenceDraft.facts.hasResults,false);
  assert.deepEqual(requests.filter(request=>request.title===referenceOnly&&request.kind==='section').map(({id})=>id),generationOrder.filter(id=>id!=='results'));
  assert.equal(referenceDraft.chapters.results.status,'missing');
  assert.equal(referenceDraft.chapters.results.text,'');
  assert.match(referenceDraft.chapters.discussion.text,/比较条件/);
  assert.doesNotMatch(referenceDraft.chapters.abstract.text,/较材料乙高15%|QD_UNSUPPORTED/);
  await saveScreenshot('desktop-quick-draft-reference-only.png');
  markCheck('A true length-limited plan retries in compact mode and leaves findings pending with reference literature alone');

  await startQuickDraft(resumeTitle,{withMaterials:true});
  await action('quick-resume').waitFor({timeout:60000});
  const interruptedUrl=page.url();
  const interruptedCalls=requests.filter(request=>request.title===resumeTitle);
  assert.deepEqual(interruptedCalls.map(({kind,id})=>id||kind),['plan','methods','results']);
  const savedMethods=(await findPaper(resumeTitle)).academic.quickDraft.checkpoint.chapters.methods.text;
  assert.match(savedMethods,/QD_METHODS/);
  const interruptedId=(await findPaper(resumeTitle)).id;
  await action('quick-back').click();
  await recentProgress(interruptedId,'error',1);
  await reload();
  await reviewRecent(await recentProgress(interruptedId,'error',1));
  assert.equal(page.url(),interruptedUrl);
  await action('quick-resume').waitFor();
  holdChapter=new Promise(resolve=>{releaseChapter=resolve;});
  const activeSection=page.waitForRequest(request=>request.url()===origin+'/__qa/v1/chat/completions'&&
    request.postDataJSON()?.messages?.[0]?.content.includes('[YANJI_ACADEMIC_QUICK_SECTION:results]'));
  await action('quick-resume').click();
  await activeSection;
  await action('quick-back').click();
  await reviewRecent(await recentProgress(interruptedId,'running',1));
  await action('quick-stop').click();
  await action('quick-resume').waitFor();
  holdChapter=null;releaseChapter();releaseChapter=undefined;
  await action('quick-back').click();
  await recentProgress(interruptedId,'paused',1);
  await saveScreenshot('desktop-academic-recent-progress.png');
  await reviewRecent(recentRow(interruptedId));
  assert.equal(page.url(),interruptedUrl);
  await action('quick-resume').click();
  await waitForExport(resumeTitle);
  assert.equal(page.url(),interruptedUrl);
  const resumedCalls=requests.filter(request=>request.title===resumeTitle);
  assert.deepEqual(resumedCalls.filter(({kind})=>kind==='section').map(({id})=>id),['methods','results','results',...generationOrder.slice(1)]);
  assert.equal(resumedCalls.filter(({kind})=>kind==='plan').length,1);
  assert.equal((await findPaper(resumeTitle)).academic.quickDraft.checkpoint.chapters.methods.text,savedMethods);
  markCheck('Recent papers retain error, running and paused progress and resume the same checkpoint without redoing methods');

  const advancedTitle='传统期刊入口回归';
  await landing();
  await newPaperEntry.click();
  await newPaperForm.waitFor();
  await page.locator('#academic-start-title').fill(advancedTitle);
  assert.equal(await page.locator('#academic-start-submit').isDisabled(),true);
  const journal=page.locator('#academic-optional-journal');
  if(!await journal.evaluate(element=>element.open))await journal.locator('summary').click();
  await journal.locator('[data-journal-id="scientific-reports"] .writing-journal-card').click();
  await page.locator('#academic-start-submit').click();
  await page.locator('#academic-chat-form').waitFor();
  assert.equal(await result.count(),0);
  assert.equal((await findPaper(advancedTitle)).journal,'Scientific Reports');
  await openTools();
  await topbar.getByRole('button',{name:'生成初稿',exact:true}).waitFor();
  markCheck('The journal workflow opens the collaboration tab with its generation tools');

  holdIdea=new Promise(resolve=>{releaseIdea=resolve;});
  const directionRequest=page.waitForRequest(request=>request.url()===origin+'/__qa/v1/chat/completions'&&
    request.postDataJSON()?.messages?.[0]?.content.includes('[YANJI_ACADEMIC_IDEA]'));
  await toolsMenu.locator('[data-academic-action="plan-idea"]').click();
  await directionRequest;
  const stopDirection=page.locator('#academic-idea-preview [data-academic-action="stop"]');
  await stopDirection.click();
  await stopDirection.waitFor({state:'hidden'});
  holdIdea=null;releaseIdea();releaseIdea=undefined;
  await openTools();
  await topbar.getByRole('button',{name:'生成初稿',exact:true}).waitFor();
  assert.equal(await page.getByText('已停止生成研究方向。',{exact:true}).count(),0);
  assert.equal((await findPaper(advancedTitle)).academic.ideaDraft??null,null);
  assert.equal(requests.filter(({kind,title})=>kind==='idea-plan'&&title===advancedTitle).length,1);
  markCheck('Stopping an in-flight research direction leaves no stop notice and restores the conventional editor action');

  await landing();
  const academicLanding=page.locator('.academic-landing');
  const recentToggle=academicLanding.locator('#academic-recent-toggle');
  const recentList=academicLanding.locator('#academic-recent-list');
  await recentToggle.getByText('最近的学术论文',{exact:true}).waitFor();
  assert.equal(await recentToggle.getAttribute('aria-controls'),'academic-recent-list');
  assert.equal(await recentToggle.getAttribute('aria-expanded'),'true');
  const savedIds=(await snapshot()).writingProjects.filter(paper=>paper.academic&&!paper.deleted).map(paper=>paper.id).sort();
  const recentIds=()=>recentList.locator('.academic-recent-paper:visible').evaluateAll(rows=>rows.map(row=>row.dataset.id).sort());
  assert.ok(savedIds.length>=4);
  assert.deepEqual(await recentIds(),savedIds);
  await recentToggle.click();
  await recentList.waitFor({state:'hidden'});
  assert.equal(await recentToggle.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await recentIds(),[]);
  await saveScreenshot('desktop-academic-recent-folded.png');
  await reload();
  await recentToggle.waitFor();
  assert.equal(await recentToggle.getAttribute('aria-expanded'),'false');
  assert.equal(await recentList.isVisible(),false);
  await recentToggle.click();
  await recentList.waitFor();
  assert.equal(await recentToggle.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await recentIds(),savedIds);
  await reviewRecent(await recentProgress(draftId,'ready',6));
  await result.waitFor();
  assert.equal(page.url(),draftUrl);
  markCheck('The complete recent papers list folds, remembers collapse on reload and reopens the same manuscript with its progress');

  await landing();
  assert.equal(await academicLanding.locator('[data-route="writing/documents"],[data-route="writing"]').count(),0);
  for(const label of ['已有文稿','历史论文对话'])assert.equal(await academicLanding.getByText(label,{exact:true}).count(),0);
  await page.goto(origin+'/#writing/documents');
  await page.locator('.writing-home').getByRole('heading',{name:'最近文稿',exact:true}).waitFor();
  await page.goto(origin+'/#writing');
  await page.locator('.paper-composer-area .paper-mode-options').waitFor();
  markCheck('The old shortcuts are absent from the academic landing while both legacy writing routes still render');

  if(legacyTemplate) {
    const legacyTitle='旧版 Word 模板起草与导出验收';
    await startQuickDraft(legacyTitle,{withMaterials:true,formatUpload:legacyTemplate});
    await waitForExport(legacyTitle,true);
    const legacyPaper=await findPaper(legacyTitle);
    assertLegacyLayout(legacyPaper);
    const legacyWord=extractDocx(await saveDownload(action('quick-export-word'),'synthetic-legacy-quick-draft.docx'));
    const legacyPdf=await extractPdf(await saveDownload(action('quick-export-pdf'),'synthetic-legacy-quick-draft.pdf'));
    await writeFile(path.join(output,'synthetic-legacy-quick-draft-pdf.png'),Buffer.from(legacyPdf.firstPageImage,'base64'));
    assertExportLayout(legacyWord,legacyPdf,legacyTitle);
    for(const text of [legacyWord.document,legacyPdf.text]) {
      assert.match(text,/QD_METHODS/);
      assert.doesNotMatch(text,/QUICK_FORMAT_52|格式示例段落/);
      for(const token of subscriptTokens)assert.ok(text.includes(token),`Expected searchable ${token} in the legacy-template export`);
    }
    markCheck('The binary DOC upload in quick draft preserves measured template styles in both real exports');

    const legacyEditorTitle='旧版 Word 模板传统新建验收';
    await landing();
    await newPaperEntry.click();
    await newPaperForm.waitFor();
    await newPaperForm.locator('#academic-start-title').fill(legacyEditorTitle);
    const journal=newPaperForm.locator('#academic-optional-journal');
    if(!await journal.evaluate(element=>element.open))await journal.locator('summary').click();
    await journal.locator('[data-journal-id="scientific-reports"] .writing-journal-card').click();
    await page.locator('#academic-reference-template-file').setInputFiles({name:legacyTemplate.name,
      mimeType:legacyTemplate.mimeType,buffer:legacyTemplate.content});
    await page.locator('#academic-reference-template [data-reference-template-action="remove"]').waitFor({timeout:90000});
    await newPaperForm.locator('#academic-start-submit').click();
    await page.locator('#academic-chat-form').waitFor();
    assertLegacyLayout(await findPaper(legacyEditorTitle));

    await openTools();
    await page.locator('#academic-paper-panel-toggle').click();
    const panel=page.locator('#academic-paper-panel');
    await panel.locator('[data-academic-action="paper-panel-section"][data-section="introduction"]').click();
    await panel.locator('[data-academic-action="paper-panel-edit"]').click();
    const body='实际编辑页面保留的合成段落。LEGACY_EDITOR_TEXT_52';
    await panel.locator('#academic-section-text').fill(body);
    await page.waitForFunction(({title,body})=>{
      const data=JSON.parse(localStorage.getItem('yanji-workspace-v1')||'{}');
      return data.writingProjects?.find(paper=>paper.title===title)?.sections.introduction.text===body;
    },{title:legacyEditorTitle,body});
    await openTools();
    const conventionalPdf=await extractPdf(await saveDownload(toolsMenu.locator('[data-academic-action="export-pdf"]'),'synthetic-legacy-editor-draft.pdf'));
    assert.deepEqual(conventionalPdf.pageSize,{width:formatLayout.width,height:formatLayout.height});
    assert.match(conventionalPdf.text,/LEGACY_EDITOR_TEXT_52/);
    assert.doesNotMatch(conventionalPdf.text,/QUICK_FORMAT_52|格式示例段落/);
    markCheck('The conventional new-paper upload saves the same binary DOC layout and its editor PDF keeps edited prose');

    if(privateTemplate) {
      await page.goto(origin+'/#writing/academic/'+legacyPaper.id+'/generation');
      await result.waitFor();
      const before=(await findPaper(legacyTitle)).academic.quickDraft.checkpoint;
      const requestsBefore=requests.length;
      await page.addInitScript(id=>{
        if(sessionStorage.getItem('yanji-qa-seeded-old-word-layout'))return;
        const workspace=JSON.parse(localStorage.getItem('yanji-workspace-v1'));
        const paper=workspace?.writingProjects?.find(item=>item.id===id);
        if(!paper)return;
        delete paper.academic.referenceTemplate.layout;
        localStorage.setItem('yanji-workspace-v1',JSON.stringify(workspace));
        sessionStorage.setItem('yanji-qa-seeded-old-word-layout','1');
      },legacyPaper.id);
      await reload();
      await result.waitFor();
      assert.equal((await findPaper(legacyTitle)).academic.referenceTemplate.layout,undefined);
      const conversionsBefore=officeConversions.length;
      let unexpectedDownloads=0;
      const unexpected=()=>unexpectedDownloads++;
      page.on('download',unexpected);
      try {
        await action('quick-export-pdf').click();
        await page.getByText(/旧 Word 模板是更新前上传的/).waitFor();
      } finally {
        page.off('download',unexpected);
      }
      assert.equal(officeConversions.length,conversionsBefore);
      assert.equal(unexpectedDownloads,0);
      await action('export-template').click();
      await page.locator('#academic-export-template-file').setInputFiles({name:privateTemplate.name,
        mimeType:privateTemplate.mimeType,buffer:privateTemplate.content});
      await page.locator('#academic-export-template-file').waitFor({state:'detached',timeout:90000});
      const restyled=await findPaper(legacyTitle);
      assert.equal(restyled.academic.exportTemplate.filename,privateTemplate.name);
      assert.equal(restyled.academic.exportTemplate.text||'','');
      assert.deepEqual(restyled.academic.quickDraft.checkpoint,before);
      const restyledWord=extractDocx(await saveDownload(action('quick-export-word'),'sample-restyled-synthetic-draft.docx'));
      const restyledPdf=await extractPdf(await saveDownload(action('quick-export-pdf'),'sample-restyled-synthetic-draft.pdf'));
      const generatedSize=officePageSizes(restyledWord.document)[0];
      assert.ok(privateTemplatePages.some(size=>size.width===generatedSize.width&&size.height===generatedSize.height));
      assert.ok(Math.abs(restyledPdf.pageSize.width-generatedSize.width)<=1&&Math.abs(restyledPdf.pageSize.height-generatedSize.height)<=1);
      assert.match(restyledPdf.text,/QD_METHODS/);
      assert.equal(requests.length,requestsBefore,'Reapplying an export template must not call the model');
      assert.ok((await readFile(process.argv[5])).equals(privateTemplate.content),'The input sample file must remain unchanged');
      await writeFile(path.join(output,'sample-restyled-synthetic-draft-pdf.png'),Buffer.from(restyledPdf.firstPageImage,'base64'));
      markCheck('The original local DOC restyles existing generated prose and both downloads without altering its checkpoint or invoking the model');
    }
    assert.ok(officeConversions.filter(({format,status})=>format==='docx'&&status===200).length>=2);
    assert.ok(officeConversions.filter(({format,status})=>format==='pdf'&&status===200).length>=2);
    assert.ok(officeConversions.every(({status,error})=>status===200||
      (status===503&&error?.includes('Your worker restarted mid-request'))));
  }

  assert.deepEqual(errors,[]);
  assert.deepEqual(expectedFailures,[503]);
  assert.deepEqual(blocked,[]);
  const report={origin,checks,landingLayouts,errors,expectedFailures,blocked,downloads,officeConversions,privateTemplatePages,
    requests:requests.map(({kind,title,id,mode,finishReason})=>({kind,title,id,mode,finishReason}))};
  await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {
  closing=true;
  releaseModel?.();
  releaseChapter?.();
  releaseIdea?.();
  await browser.close();
}
