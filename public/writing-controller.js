import {paperTaskActivity} from './desktop-activity.js';
import {writingWorkbenchMarkup, writingHistoryMarkup} from './writing-workbench.js';
import {
  WRITING_SECTIONS, createWritingProject, updateWritingProject, setWritingSources,
  reviseWritingSection, confirmWritingSection, restoreWritingSection,
  acceptWritingCandidate, runWritingSection, checkWritingProject, writingProjectText,
} from './writing-workflow.js';
import {parseAttachment} from './document-attachments.js';

// The workbench reuses the application's model, library, persistence and exports.
// Only paper-specific state and interactions live here.
export function createWritingController(options) {
  let activeId = options.getData().currentWritingProject || '', sectionId = options.getData().currentWritingSection || 'introduction', busy = null, stage = '', notice = '';
  if (!WRITING_SECTIONS.some(section=>section.id===sectionId)) sectionId='introduction';
  let checks = null, editTimer, persistTimer, instruction = '', selection = '';
  let formDraft = null, createDraft = null, scrollPosition = 0, sourceSelection = [], skipCapture = false, viewSnapshot = null, saveFailed = false;
  const data = () => options.getData();
  const papers = () => data().writingProjects || (data().writingProjects = []);
  const legacyPapers = () => papers().filter(paper => !paper.academic);
  const current = () => legacyPapers().find(paper => paper.id === activeId);
  const visible = () => options.getRoute() === (options.route || 'writing');
  const persist = () => { clearTimeout(persistTimer); persistTimer = null; const saved=options.save();saveFailed=saved===false;return saved; };
  const queuePersist = () => { if (!persistTimer) persistTimer = setTimeout(persist,400); };
  const paint = () => { if (visible()) options.render(); };
  const message = value => { notice = value; options.toast(value); };
  const readableError = error => error?.message || '操作未完成，已有正文已保留，请重试。';

  function flush() {
    clearTimeout(editTimer); editTimer = null;
    const paper = current(), editor = document.querySelector('#writing-editor');
    if (paper && editor && editor.dataset.paperId === paper.id && editor.dataset.section === sectionId) {
      const text = editor.value;
      if (paper.sections[sectionId].text !== text) {
        reviseWritingSection(paper, sectionId, text, {reason:'手动编辑'});
        checks = null; persist();
        const status = document.querySelector('#writing-status');
        if (status && !busy) status.textContent = saveFailed ? '保存失败，请立即导出备份' : '已保存到此浏览器';
        const confirm=document.querySelector('[data-writing-action="confirm"]');
        if(confirm){confirm.disabled=!!busy||!text.trim();confirm.textContent='确认本章';}
        const badge=document.querySelector('.writing-chapter-heading .writing-section-status');
        if(badge){badge.textContent=text.trim()?'草稿':'待起草';badge.classList.remove('is-confirmed','is-stale');}
        const history=document.querySelector('#writing-history');
        if(history){const opened=history.querySelector('details')?.open;history.innerHTML=writingHistoryMarkup(paper.sections[sectionId],!!busy);if(opened&&history.querySelector('details'))history.querySelector('details').open=true;}
        if(paper.sections[sectionId].candidateStale){
          const accept=document.querySelector('[data-writing-action="accept"]');if(accept)accept.disabled=true;
          const description=document.querySelector('.writing-candidate-heading p');if(description)description.textContent='资料或正文已变更，请重新生成。';
        }
      }
    }
  }
  function beforeRender() {
    if (skipCapture) { skipCapture = false; return; }
    flush();
    const focused=document.activeElement;
    viewSnapshot = {paperId:activeId, sectionId, focus:focused?.id?.startsWith('writing-')?focused.id:'',
      start:focused?.selectionStart,end:focused?.selectionEnd,
      details:[...document.querySelectorAll('.writing-workbench details')].map(node=>node.open)};
    const input = document.querySelector('#writing-instruction');
    if (input) instruction = input.value;
    const form = document.querySelector('#writing-settings-form');
    if (form) formDraft = {paperId:activeId, values:Object.fromEntries(new FormData(form))};
    const creation = document.querySelector('#writing-create-form');
    if (creation) createDraft = Object.fromEntries(new FormData(creation));
    sourceSelection = [...document.querySelectorAll('input[name="writing-source"]:checked')].map(el => el.value);
    scrollPosition = document.querySelector('.writing-workbench')?.scrollTop || 0;
  }
  function afterRender() {
    const paper = current(), editor = document.querySelector('#writing-editor');
    if (editor && paper) { editor.dataset.paperId = paper.id; editor.dataset.section = sectionId; }
    const input = document.querySelector('#writing-instruction');
    if (input) input.value = instruction;
    const form = document.querySelector('#writing-settings-form');
    if (form && formDraft?.paperId === activeId) for (const [name,value] of Object.entries(formDraft.values)) {
      const field=form.elements.namedItem?.(name) || (name!=='length'?form.elements[name]:null);
      if (field && typeof field === 'object') field.value = value;
    }
    const creation = document.querySelector('#writing-create-form');
    if (creation && createDraft) for (const [name,value] of Object.entries(createDraft)) {
      const field=creation.elements.namedItem?.(name) || creation.elements[name];
      if (field && typeof field === 'object') field.value = value;
    }
    for (const node of document.querySelectorAll('input[name="writing-source"]')) node.checked = sourceSelection.includes(node.value);
    const scroller = document.querySelector('.writing-workbench');
    if (scroller) scroller.scrollTop = scrollPosition;
    if(saveFailed){const status=document.querySelector('#writing-status');if(status)status.textContent='保存失败，请立即导出备份';}
    if(viewSnapshot?.paperId===activeId&&viewSnapshot.sectionId===sectionId){
      [...document.querySelectorAll('.writing-workbench details')].forEach((node,index)=>{if(viewSnapshot.details[index]!==undefined)node.open=viewSnapshot.details[index];});
      const focused=document.getElementById(viewSnapshot.focus);
      if(focused){focused.focus({preventScroll:true});if(typeof focused.setSelectionRange==='function'&&Number.isInteger(viewSnapshot.start))try{focused.setSelectionRange(viewSnapshot.start,viewSnapshot.end);}catch{}}
    }
  }
  function sourceOptions() {
    const paper = current(), projectId = paper?.projectId || '';
    const documents = options.getSourceDocuments(projectId).map(doc => ({id:'kb-'+doc.id,title:doc.title || doc.name,kind:'文献资料',document:doc}));
    const experiments = options.getExperiments().filter(record => !record.deleted && projectId && record.project === projectId)
      .map(record => ({id:'exp-'+record.id,title:record.title,kind:'实验记录',experiment:record}));
    const existing = new Set((paper?.sources || []).map(source => source.id));
    return [...documents, ...experiments].filter(source => !existing.has(source.id));
  }
  function markup() {
    return writingWorkbenchMarkup({papers:legacyPapers(),activePaperId:activeId,sectionId,projects:options.getProjects(),
      modelLabel:options.modelLabel(),busy:!!busy,stage,checks,notice,sourceOptions:sourceOptions(),selectedSourceIds:sourceSelection});
  }
  function resetView() { skipCapture = true; viewSnapshot=null; formDraft = null; instruction = ''; selection = ''; checks = null; notice = ''; sourceSelection = []; }
  function open(id) { flush(); resetView(); activeId = id; data().currentWritingProject = id; persist(); options.go(options.route || 'writing'); }
  async function attachSources(paper, ids) {
    const available = sourceOptions(), failures = [];
    let added = 0;
    for (const id of ids) {
      const source = available.find(item => item.id === id);
      if (!source) continue;
      try {
        let record;
        if (source.experiment) record = {id,title:source.title,text:source.experiment.body || '',locator:'实验记录 · '+(source.experiment.date || ''),kind:'experiment',url:''};
        else {
          const document = await options.readDocument(source.document.id);
          const text = typeof document.text === 'string' ? document.text : '';
          if (!text.trim()) throw Error('只有题录或没有可提取的正文，请先补充全文');
          record = {id,title:document.title || source.title,text,locator:document.filename || document.name || '资料库原文',url:document.url || '',kind:'literature'};
        }
        if (!record.text.trim()) throw Error('记录没有正文');
        setWritingSources(paper, [...paper.sources.filter(item => item.id !== id),record]);
        added++; persist();
      } catch (error) { failures.push(source.title+'：'+readableError(error)); }
    }
    sourceSelection = []; checks = null;
    notice = (added ? '已关联 '+added+' 份材料。' : '') + failures.join('；');
    if (notice) options.toast(notice); paint();
  }
  async function create(input) {
    flush();
    const paper = createWritingProject({...input,title:input.title || input.topic});
    papers().unshift(paper); activeId = paper.id; sectionId = 'introduction'; data().currentWritingSection=sectionId;
    resetView(); createDraft = null; data().currentWritingProject = paper.id; persist();
    options.go(options.route || 'writing');
    if (paper.projectId) await attachSources(paper,sourceOptions().map(source => source.id));
    paint();
  }
  async function openForProject(projectId) {
    const existing = legacyPapers().find(paper => paper.projectId === projectId);
    if (existing) return open(existing.id);
    const project = options.getProjects().find(item => item.id === projectId);
    await create({topic:project?.name || '研究论文',projectId,language:'中文'});
  }
  function updateProgress(paper, id) {
    queuePersist();
    if (!visible() || activeId !== paper.id || sectionId !== id) return;
    const status = document.querySelector('#writing-status');
    if (status) status.textContent = stage;
    const section = paper.sections[id], candidate = document.querySelector('#writing-candidate');
    if (candidate) candidate.value = section.candidate || '';
    const panel = document.querySelector('#writing-candidate-panel');
    if (panel) panel.hidden = false;
  }
  async function generate(mode = 'draft') {
    if (busy) return;
    flush();
    const paper = current(), id = sectionId;
    if (!paper) return;
    if (!options.modelReady()) { message('模型配置正在加载，请稍后再试。'); return; }
    const model = options.getModel(), apiKey = options.getKey(model?.id);
    if (!model || !apiKey) { options.configureModel(); return; }
    const input = document.querySelector('#writing-instruction');
    instruction = input?.value || instruction;
    const controller = new AbortController();
    busy = {paperId:paper.id,sectionId:id,controller};
    stage = '正在撰写'+(WRITING_SECTIONS.find(section => section.id === id)?.label || '当前章节')+'…';
    notice = ''; checks = null;
    const selected = selection;
    const requirement = instruction + (selected ? '\n仅针对下面选段落实修改要求，保留本章其他内容。返回修改后的完整章节，以便安全采纳：\n<selected_text>\n'+selected+'\n</selected_text>' : '');
    paint();
    try {
      await runWritingSection(paper,id,{model,apiKey,signal:controller.signal,mode,
        ...(requirement.trim() && {request:options.foregroundRequest?.(paper,model,undefined,paperTaskActivity(paper,'section:'+id,persist),input?.value)}),
        instruction:requirement,onUpdate:() => updateProgress(paper,id)});
      notice = '建议稿已生成，核对后采纳到正文。';
    } catch (error) {
      notice = error?.name === 'AbortError' ? '已暂停，已有正文和生成进度已保留。' : paper.sections[id].error || readableError(error);
    } finally {
      busy = null; stage = ''; selection = ''; persist(); paint();
    }
  }
  async function upload(files) {
    if (busy || !files.length) return;
    flush(); const paper = current(); if (!paper) return;
    const controller = new AbortController(); busy = {paperId:paper.id,controller};
    const failures = []; let added = 0;
    paint();
    try {
      for (const file of files) {
        controller.signal.throwIfAborted(); stage = '正在读取 '+file.name;
        const parsed = await parseAttachment(file,{signal:controller.signal,onProgress:value => {
          stage = file.name+' · '+(typeof value === 'string' ? value : value?.message || '正在读取');
          const status = visible() && document.querySelector('#writing-status'); if (status) status.textContent = stage;
        }}).catch(error => { if (error?.name === 'AbortError') throw error; failures.push(file.name+'：'+readableError(error)); return null; });
        if (!parsed) continue;
        if (!parsed.text?.trim()) { failures.push(file.name+'：没有可提取文字，请先完成 OCR。'); continue; }
        try {
          const id = 'S'+crypto.randomUUID().replaceAll('-','').slice(0,12);
          setWritingSources(paper,[...paper.sources,{id,title:file.name,text:parsed.text,locator:parsed.pages?file.name+' · '+parsed.pages+' 页':file.name,kind:'attachment',url:''}]);
          added++; persist();
          if (parsed.warnings?.length) failures.push(file.name+'：'+parsed.warnings.join('；'));
        } catch (error) { failures.push(file.name+'：'+readableError(error)); }
      }
    } catch (error) { failures.push(error?.name === 'AbortError' ? '已停止读取，其余文件可重新添加。' : readableError(error)); }
    finally {
      busy = null; stage = ''; checks = null;
      notice = '已添加 '+added+' 份材料。'+failures.join('；'); persist(); paint();
    }
  }
  async function exportPaper(format) {
    flush(); const paper = current(); if (!paper) return;
    const text = writingProjectText(paper);
    if (!WRITING_SECTIONS.some(section => paper.sections[section.id].text.trim())) { message('先采纳建议稿或填写正文，再导出论文。'); return; }
    const draft = WRITING_SECTIONS.some(section => paper.sections[section.id].status !== 'confirmed' || paper.sections[section.id].stale);
    const title = paper.title || paper.topic;
    const filename = ('研迹-'+title+(draft?'-草稿':'')).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,120);
    if (format === 'pdf') {
      const {downloadReplyPdf} = await import('./reply-pdf.js');
      await downloadReplyPdf({text,title,draft,filename:filename+'.pdf',onProgress:value => { const status=document.querySelector('#writing-status'); if(status)status.textContent=value; }});
    } else {
      const {downloadReviewDocx} = await import('./review-docx.js');
      downloadReviewDocx({text,title,draft,filename:filename+'.docx'});
    }
    message('已导出'+(draft?'当前草稿':'论文')+'。'); paint();
  }
  async function handleAction(action, element) {
    const paper = current();
    if (action === 'new') { flush(); resetView(); activeId = ''; data().currentWritingProject=''; persist(); createDraft = null; paint(); document.querySelector('#writing-create-form [name="topic"]')?.focus(); }
    else if (action === 'open') open(element.dataset.id);
    else if (action === 'back') { flush(); resetView(); activeId = ''; data().currentWritingProject=''; persist(); paint(); }
    else if (action === 'section') {
      flush(); const next = element.dataset.section || element.dataset.id;
      if (!WRITING_SECTIONS.some(section => section.id === next)) return;
      beforeRender(); sectionId = next; data().currentWritingSection=next; persist(); instruction = ''; selection = ''; skipCapture = true; paint();
    }
    else if (action === 'generate') await generate(paper?.sections[sectionId].text ? 'revise' : 'draft');
    else if (action === 'continue') await generate('continue');
    else if (action === 'stop') busy?.controller.abort();
    else if (action === 'accept' && paper) { beforeRender(); acceptWritingCandidate(paper,sectionId); skipCapture=true; checks=null; persist(); paint(); }
    else if (action === 'discard' && paper && !busy) { Object.assign(paper.sections[sectionId],{candidate:'',candidateComplete:false,candidateStale:false,error:''}); persist(); paint(); }
    else if (action === 'confirm' && paper) { flush(); confirmWritingSection(paper,sectionId); persist(); paint(); }
    else if (action === 'check' && paper) { flush(); checks=checkWritingProject(paper); paint(); document.querySelector('#writing-checks')?.scrollIntoView({block:'nearest',behavior:'smooth'}); }
    else if (action === 'restore' && paper && !busy) { beforeRender(); restoreWritingSection(paper,sectionId,element.dataset.id); skipCapture=true; checks=null; persist(); paint(); }
    else if (action === 'remove-source' && paper) { setWritingSources(paper,paper.sources.filter(source=>source.id!==element.dataset.id)); checks=null; persist(); paint(); }
    else if (action === 'add-sources' && paper) await attachSources(paper,[...document.querySelectorAll('input[name="writing-source"]:checked')].map(node=>node.value));
    else if (action === 'model-settings') options.configureModel();
    else if (action === 'export-word' || action === 'export-pdf') {
      if (element.disabled) return; element.disabled=true;
      try { await exportPaper(action === 'export-pdf' ? 'pdf' : 'docx'); } finally { if(element.isConnected)element.disabled=false; }
    }
    else if (action === 'settings') { const details=document.querySelector('#writing-settings-form')?.closest('details'); if(details)details.open=true; }
    else if (action === 'save-settings') document.querySelector('#writing-settings-form')?.requestSubmit();
  }
  document.addEventListener('click', event => {
    const element = event.target.closest('[data-writing-action]'); if(!element || element.disabled)return;
    event.preventDefault();
    void handleAction(element.dataset.writingAction,element).catch(error => { message(readableError(error)); paint(); });
  });
  document.addEventListener('submit',event => {
    if (!['writing-create-form','writing-settings-form'].includes(event.target.id)) return;
    event.preventDefault(); const form=event.target, values=Object.fromEntries(new FormData(form));
    if(form.id==='writing-create-form') { void create(values).catch(error=>{message(readableError(error));paint();}); return; }
    try {
      flush(); const paper=current(); if(!paper)return;
      const {question,methods,results,notes,...settings}=values;
      updateWritingProject(paper,{...settings,brief:{question,methods,results,notes}});
      formDraft=null; skipCapture=true; checks=null; persist(); message('论文资料已保存，受影响章节会提示待同步。'); paint();
    } catch(error) { message(readableError(error)); }
  });
  document.addEventListener('input',event=>{
    if(event.target.id==='writing-editor') { clearTimeout(editTimer); editTimer=setTimeout(flush,500); const status=document.querySelector('#writing-status');if(status&&!busy)status.textContent='正在保存…';const counter=document.querySelector('#writing-character-count');if(counter)counter.textContent=event.target.value.replace(/\s/g,'').length+' 字'; }
    if(event.target.id==='writing-instruction')instruction=event.target.value;
  });
  document.addEventListener('selectionchange',()=>{
    const editor=document.querySelector('#writing-editor');
    if(editor&&document.activeElement===editor)selection=editor.selectionEnd>editor.selectionStart?editor.value.slice(editor.selectionStart,editor.selectionEnd):'';
  });
  document.addEventListener('change',event=>{
    if(event.target.id!=='writing-file-input')return;
    const files=Array.from(event.target.files||[]);event.target.value='';void upload(files).catch(error=>{message(readableError(error));paint();});
  });
  window.addEventListener('pagehide',()=>{flush();persist();});
  return {markup,beforeRender,afterRender,flush,openForProject};
}
