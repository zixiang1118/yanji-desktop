import {paperTaskActivity} from './desktop-activity.js';
import {academicQuickDraftRequirementMarkup, academicQuickDraftResultMarkup, quickDraftChapterHasGaps} from './academic-quick-draft-ui.js';
import {collectAcademicLiterature} from './academic-literature.js';
import {parseQuickDraftRequirements, quickDraftGenerationSections, quickDraftIsCurrent, quickDraftProject, quickDraftSections, runAcademicQuickDraft} from './academic-quick-draft.js';
import {parseAttachment} from './document-attachments.js';
import {readAcademicReferenceTemplate} from './academic-reference-template.js';
import {findJournalTemplate, JOURNAL_TEMPLATES} from './writing-journals.js';
import {usesProvidedMaterialsOnly} from './literature-search.js';
import {sourcePdfMapping, writingCitations} from './writing-citations.js';
import {ACADEMIC_REFERENCE_TEMPLATE_MAX_CHARS, academicIdeaBasis, createWritingProject, mergeWritingLiteratureSources, normalizeWritingSectionPlan, reviseWritingSection, setWritingSources, updateWritingProject, writingSections} from './writing-workflow.js';

const FORM_ID = 'academic-quick-draft-form';
const FIELDS = ['title','requirements','language','journalTemplateId','projectId','methods','results'];
const JOURNALS = JOURNAL_TEMPLATES.filter(({id}) => id !== 'custom');
const issue = error => error?.message || '操作未完成，请重试。';
const uploadId = () => 'S' + crypto.randomUUID();
const RECOVERY_STAGE = {
  'compact-plan':'正在缩短整理内容并自动重试…',
  'local-plan':'正在依据已读取的资料继续…',
};

function newSetup(values = {}) {
  return {open:false,paperId:'',step:1,values:{journalTemplateId:'generic',...values},selected:[],uploads:[],formatReference:null,
    libraryOpen:false,evidenceOpen:false,busy:false,error:''};
}

export function createAcademicQuickDraftController(options) {
  const {route,papers,current,byId,jobs,paint,persist,modelConnection,requireModel,openEditor,exportPaper,updateRecentProgress} = options;
  const generationRoute = paper => route + '/' + paper.id + '/generation';
  let setup = newSetup();

  function capture() {
    const form = document.getElementById(FORM_ID);
    if (!setup.open || !form) return;
    const values = new FormData(form);
    if (!setup.busy) {
      setup.values = Object.fromEntries(FIELDS.map(name => [name,String(values.get(name) || '')]));
      setup.selected = values.getAll('sourceId');
    }
    setup.libraryOpen = Boolean(form.querySelector('#academic-quick-draft-library')?.open);
    setup.evidenceOpen = Boolean(form.querySelector('#academic-quick-draft-evidence')?.open);
  }

  function focusSetup({title = false, error = false} = {}) {
    const form = document.getElementById(FORM_ID);
    const target = error ? form?.querySelector('[role="alert"]') : title ? form?.elements.title :
      form?.querySelector('[data-quick-step-panel]:not([hidden]) .academic-quick-step-title');
    target?.focus();
  }

  function showStep(step, error = '') {
    setup.step = step;
    setup.error = error;
    paint({captured:true});
    focusSetup({title:step === 1,error:!!error});
  }

  function validateTitle() {
    if (setup.values.title?.trim()) return true;
    if (setup.step !== 1) showStep(1);
    const title = document.getElementById(FORM_ID)?.elements.title;
    title?.setCustomValidity('请填写论文题目。');
    title?.reportValidity();
    return false;
  }

  function moveStep(direction) {
    if (!setup.open || setup.busy) return;
    capture();
    if (direction > 0 && setup.step === 1 && !validateTitle()) return;
    const next = setup.step + direction;
    if (next >= 1 && next <= 3) showStep(next);
  }

  function availableSources(projectId = '') {
    const documents = options.getSourceDocuments(projectId).map(document => ({
      id:'kb-' + document.id, title:document.title || document.name, kind:'literature', document,
    }));
    const records = projectId ? options.getExperiments().filter(record => record.project === projectId && !record.deleted).map(record => ({
      id:'exp-' + record.id, title:record.title, kind:'experiment', record,
    })) : [];
    return [...records,...documents];
  }

  function requirementsFor(values) {
    return parseQuickDraftRequirements(values.requirements || '',{language:values.language || undefined,
      template:findJournalTemplate(values.journalTemplateId) || findJournalTemplate('generic')});
  }

  function setupMarkupState() {
    const sources = new Set(setup.uploads.map(file => file.id));
    const librarySources = availableSources(setup.values.projectId).filter(({id}) => !sources.has(id)).map(({id,title,kind}) =>
      ({id,title,kind,selected:setup.selected.includes(id)}));
    return {...setup, revising:!!setup.paperId,
      sources:setup.uploads.map(({id,title,kind,pending,error}) => ({id,title,kind,pending,error})),
      requirements:requirementsFor(setup.values),
      librarySources, journals:JOURNALS, projects:options.getProjects(),
      modelLabel:options.modelLabel(), modelReady:!!modelConnection()};
  }

  function landing() {
    return setup.open && !setup.paperId ? setupMarkupState() : {open:false};
  }

  function updateRequirements(form) {
    if (form?.id !== FORM_ID || setup.busy) return;
    form.elements.title.setCustomValidity('');
    const target = form.querySelector('[data-quick-requirements]');
    if (target) target.innerHTML = academicQuickDraftRequirementMarkup(requirementsFor(Object.fromEntries(new FormData(form))));
  }

  function repaintResult(paper) {
    if (current() === paper) paint({captured:showResult(paper)});
    else if (options.getRoute() === route) updateRecentProgress(paper,progress(paper));
  }

  function showResult(paper) {
    return !!paper?.academic?.quickDraft && options.getRoute() === generationRoute(paper);
  }

  function progress(paper) {
    const draft = paper?.academic?.quickDraft;
    if (!draft) return null;
    const {checkpoint,lastIssue} = draft;
    const job = jobs.get(paper.id), running = job?.kind === 'quick-draft';
    const stale = !!checkpoint && !quickDraftIsCurrent(paper,checkpoint);
    const sections = quickDraftSections(checkpoint);
    const chapters = sections.map(({id}) => checkpoint?.chapters?.[id]).filter(Boolean);
    return {status:running ? 'running' : stale ? 'stale' : checkpoint?.complete ? 'ready' : lastIssue?.status || 'paused',
      stage:running ? job.stage : '',sectionId:running ? job.sectionId : '',error:running ? '' : lastIssue?.message || '',stale,
      processed:chapters.length,total:sections.length,missing:chapters.filter(quickDraftChapterHasGaps).length};
  }

  function resultMarkup(paper) {
    const state = progress(paper);
    return academicQuickDraftResultMarkup({paper,checkpoint:paper.academic.quickDraft.checkpoint,...state,
      canAdjust:state.status !== 'running',
      setup:setup.open && setup.paperId === paper.id ? setupMarkupState() : null});
  }

  async function upload(files, kind) {
    if (setup.busy || !files.length) return;
    capture();
    const owner = setup;
    const tasks = files.map(file => ({id:uploadId(),title:file.name,kind,file,pending:true}));
    owner.uploads.push(...tasks);
    owner.error = '';
    paint({captured:true});
    for (const task of tasks) {
      if (setup !== owner || !owner.uploads.includes(task)) continue;
      task.controller = new AbortController();
      try {
        const parsed = await parseAttachment(task.file,{signal:task.controller.signal});
        if (!parsed.text?.trim()) throw Error(parsed.warnings?.[0] || '这份文件没有可读取的正文。');
        if (parsed.text.length > 400_000) throw Error('单份资料最多 40 万字符，请上传相关摘录。');
        task.source = {id:task.id,title:task.title,text:parsed.text,kind,locator:task.title,...sourcePdfMapping(parsed)};
      } catch (error) {
        if (!task.controller.signal.aborted) task.error = issue(error);
      } finally {
        task.pending = false;
        delete task.file;
        delete task.controller;
        if (setup === owner && (options.getRoute() === route || current()?.id === owner.paperId)) paint();
      }
    }
  }

  async function readFormatReference(file) {
    if (!file || setup.busy) return;
    capture();
    const owner = setup;
    owner.formatReference?.controller?.abort();
    const controller = new AbortController();
    const task = {title:file.name,pending:true,controller};
    owner.formatReference = task;
    paint({captured:true});
    try {
      const parsed = await readAcademicReferenceTemplate(file,{signal:controller.signal});
      const text = parsed.text?.trim() || '';
      if (!text && !parsed.layout) throw Error(parsed.warnings?.[0] || '这份格式参考没有可读取的文字。');
      if (text.length > ACADEMIC_REFERENCE_TEMPLATE_MAX_CHARS) throw Error('格式参考最多保留 10 万字符，请选相关章节或缩减文件。');
      task.reference = {filename:file.name,text,...(parsed.layout && {layout:parsed.layout})};
    } catch (error) {
      if (!controller.signal.aborted) task.error = issue(error);
    } finally {
      task.pending = false;
      delete task.controller;
      if (setup === owner && owner.formatReference === task) paint();
    }
  }

  async function readSource(item) {
    if (item.record) {
      if (!item.record.body?.trim()) throw Error('所选实验记录没有正文。');
      return {id:item.id,title:item.title,kind:item.kind,text:item.record.body,locator:'实验记录 · ' + (item.record.date || '')};
    }
    const document = await options.readDocument(item.document.id);
    if (!document) throw Error(`找不到「${item.title}」，请刷新资料库后重试。`);
    return {id:item.id,title:document.title || item.title,kind:'literature',text:document.text || '',
      locator:document.filename || document.name || '资料库原文',url:document.url || '',...sourcePdfMapping(document)};
  }

  async function run(paper, connection, {restart = false,userIntent} = {}) {
    if (jobs.has(paper.id)) return;
    const draft = paper.academic.quickDraft;
    if (!draft || (draft.checkpoint?.complete && !restart)) return;
    if (draft.checkpoint && !restart && !quickDraftIsCurrent(paper,draft.checkpoint)) {
      throw Error('论文资料已更新，请按当前资料重新生成。');
    }
    const controller = new AbortController();
    const job = {kind:'quick-draft',controller,stage:'正在规划论文结构与整理资料…',sectionId:''};
    jobs.set(paper.id,job);
    repaintResult(paper);
    const save = (checkpoint, {phase,sectionId,detail} = {}) => {
      controller.signal.throwIfAborted();
      if (byId(paper.id) !== paper || jobs.get(paper.id) !== job) return;
      if (checkpoint) {
        updateWritingProject(paper,{academic:{quickDraft:{input:draft.input,checkpoint}}});
        if (!persist()) throw Error('浏览器空间不足，当前初稿还在页面中，请先导出。');
      }
      job.sectionId = sectionId || '';
      const section = quickDraftSections(checkpoint).find(({id}) => id === sectionId)?.label || '';
      const recovery = detail === 'section-continuation' ? `正在续写${section}…` :
        detail === 'compact-section' ? `正在精简要求并重试${section}…` : RECOVERY_STAGE[detail];
      job.stage = recovery || (phase === 'writing' && section ? `正在撰写${section}…` :
        phase === 'research' ? detail === 'downloading' ? '正在获取可用开放全文…' : '正在检索同类文献…' :
        phase === 'checking' ? '正在核对整稿…' : phase === 'complete' ? '初稿已生成' : '正在规划论文结构与整理资料…');
      repaintResult(paper);
    };
    try {
      const requirements = parseQuickDraftRequirements(draft.input.text,{language:draft.input.language || undefined,template:paper.academic.template});
      const checkpoint = await runAcademicQuickDraft(paper,{...connection,requirements,request:options.foregroundRequest?.(paper,connection.model,undefined,paperTaskActivity(paper,'quick',persist),userIntent),
        researchLiterature:usesProvidedMaterialsOnly(draft.input.text) ? undefined : collectAcademicLiterature,
        checkpoint:restart ? null : draft.checkpoint,signal:controller.signal,onProgress:save});
      if (!paper.academic.quickDraft.checkpoint?.complete) save(checkpoint,{phase:'complete'});
    } catch (error) {
      if (byId(paper.id) === paper && jobs.get(paper.id) === job) {
        const message = controller.signal.aborted ? '已暂停。已完成的章节已保留。' :
          issue(error).split(connection.apiKey).join('[密钥已隐藏]').slice(0,1_000);
        updateWritingProject(paper,{academic:{quickDraft:{...paper.academic.quickDraft,
          lastIssue:{status:controller.signal.aborted ? 'paused' : 'error',message}}}});
        persist();
      }
    } finally {
      if (jobs.get(paper.id) === job) jobs.delete(paper.id);
      if (options.viewingManuscript(paper)) {
        try { prepareManuscript(paper); }
        catch (error) { options.toast(issue(error)); }
      }
      repaintResult(paper);
    }
  }

  async function submit() {
    if (!setup.open || setup.busy) return;
    if (setup.step < 3) return moveStep(1);
    if (setup.uploads.some(file => file.pending) || setup.formatReference?.pending) return;
    capture();
    if (!validateTitle()) return;
    const owner = setup;
    const values = owner.values;
    if (owner.uploads.some(file => file.error)) return showStep(2,'请移除未读成功的研究材料，或上传可读取的文件。');
    if (owner.formatReference?.error) return showStep(3,'请移除未读成功的格式参考，或上传可读取的模板。');
    const connection = requireModel(null);
    if (!connection) return;
    const template = findJournalTemplate(values.journalTemplateId) || findJournalTemplate('generic');
    if (!template.requirements) throw Error('请选择有效的期刊模板。');
    const input = {text:values.requirements.trim(),language:values.language || ''};
    const requirements = requirementsFor(values);
    const selected = new Set(owner.selected);
    owner.busy = true;
    owner.error = '';
    paint({captured:true});
    try {
      const sources = owner.uploads.map(file => file.source).filter(Boolean);
      for (const item of availableSources(values.projectId).filter(item => selected.has(item.id))) sources.push(await readSource(item));
      for (const [field,kind,title] of [['methods','method','作者提供的实际方法'],['results','result','作者提供的实际结果']]) {
        const text = values[field]?.trim();
        if (text) sources.push({id:uploadId(),title,kind,text,locator:'一键生成表单'});
      }
      if (setup !== owner) return;
      const settings = {title:values.title.trim(),topic:values.title.trim(),projectId:values.projectId,
        language:requirements.language,journal:template.id === 'generic' ? '' : template.name,
        academic:{template,referenceTemplate:owner.formatReference?.reference || null,quickDraft:{input,checkpoint:null}}};
      const existing = owner.paperId && byId(owner.paperId);
      if (owner.paperId && (!existing || jobs.has(existing.id))) throw Error('此论文当前不可更新，请返回工作台后重试。');
      const paper = existing || createWritingProject(settings);
      const previous = existing && structuredClone(existing);
      // Validate both changes together before committing to an existing paper.
      if (existing) {
        const revised = structuredClone(existing);
        updateWritingProject(revised,settings);
        setWritingSources(revised,sources);
        Object.assign(paper,revised);
      } else {
        setWritingSources(paper,sources);
        papers().unshift(paper);
      }
      if (!persist()) {
        if (previous) Object.assign(paper,previous);
        else papers().splice(papers().indexOf(paper),1);
        throw Error('浏览器空间不足，未保存本次变更。请减少资料或备份后重试。');
      }
      setup = newSetup();
      options.go(generationRoute(paper));
      await run(paper,connection,{userIntent:values.requirements});
    } catch (error) {
      if (setup === owner) owner.error = issue(error);
    } finally {
      owner.busy = false;
      if (setup === owner && (options.getRoute() === route || current()?.id === owner.paperId)) paint({captured:true});
    }
  }

  function change(event) {
    const target = event.target;
    if (target.form?.id !== FORM_ID) return;
    if (['academic-quick-draft-files','academic-quick-draft-references'].includes(target.id)) {
      const files = Array.from(target.files);
      target.value = '';
      return upload(files,target.id === 'academic-quick-draft-files' ? 'experiment' : 'literature');
    }
    if (target.id === 'academic-quick-draft-template') {
      const [file] = target.files;
      target.value = '';
      return readFormatReference(file);
    }
    updateRequirements(target.form);
    if (target.name !== 'projectId') return;
    capture();
    const available = new Set(availableSources(setup.values.projectId).map(item => item.id));
    setup.selected = setup.selected.filter(id => available.has(id));
    paint({captured:true});
    document.querySelector(`#${FORM_ID} [name="projectId"]`)?.focus({preventScroll:true});
  }

  function prepareManuscript(paper) {
    const draft = paper.academic.quickDraft, checkpoint = draft?.checkpoint;
    if (jobs.has(paper.id) || !quickDraftIsCurrent(paper,checkpoint)) return;
    const sections = quickDraftGenerationSections(checkpoint);
    const hasWriting = section => Boolean(section.text || section.richDoc || section.revision || section.history.length || section.candidate);
    // Retain earlier author chapters and conversations when adopting an adaptive outline.
    const plannedIds = new Set(sections.map(({id}) => id));
    const retained = writingSections(paper).filter(({id}) => !plannedIds.has(id) &&
      (hasWriting(paper.sections[id]) || paper.academic.conversations[id]?.length));
    const outline = checkpoint.sections?.length && !paper.academic.sectionPlan?.length ?
      normalizeWritingSectionPlan([...checkpoint.sections,...retained]) : [];
    const chapters = sections.filter(({id}) => checkpoint.chapters[id]?.status === 'ready' &&
      (paper.sections[id] ? !hasWriting(paper.sections[id]) : outline.length));
    if (!outline.length && !chapters.length) return;
    const revised = structuredClone(paper);
    if (outline.length) updateWritingProject(revised,{academic:{sectionPlan:outline,paperType:checkpoint.paperType}});
    const cited = new Set(chapters.flatMap(({id}) => writingCitations(checkpoint.chapters[id].text).map(({sourceId}) => sourceId)));
    const selectedLiterature = checkpoint.supplementalSources?.filter(({id}) => cited.has(id)) || [];
    if (selectedLiterature.length) {
      const sources = mergeWritingLiteratureSources(revised,selectedLiterature);
      if (selectedLiterature.some(({id}) => !sources.some(source => source.id === id))) throw Error('论文已达资料容量上限，请整理资料后再采纳初稿。');
      setWritingSources(revised,sources);
      updateWritingProject(revised,{academic:{quickDraft:{...draft,checkpoint:{...checkpoint,basis:academicIdeaBasis(revised)}}}});
    }
    for (const {id} of chapters) reviseWritingSection(revised,id,checkpoint.chapters[id].text,{reason:'采纳一键生成初稿'});
    const previous = {...paper};
    Object.assign(paper,revised);
    let saved = false;
    try { saved = persist(); }
    finally { if (!saved) Object.assign(paper,previous); }
    if (!saved) {
      throw Error('浏览器空间不足，初稿未写入编辑器。请先导出初稿或释放存储空间。');
    }
  }

  async function action(name, element, seed = {}) {
    if (name === 'quick-next' || name === 'quick-prev') return moveStep(name === 'quick-next' ? 1 : -1);
    if (name === 'quick-open' || name === 'quick-close') {
      if (setup.busy) return;
      capture();
      if (name === 'quick-open' && setup.paperId) setup = newSetup();
      setup.open = name === 'quick-open';
      if (setup.open) {
        if (!Object.hasOwn(setup.values,'title')) setup.values.title = seed.title || '';
        if (!Object.hasOwn(setup.values,'projectId') && seed.projectId) setup.values.projectId = seed.projectId;
      }
      paint({captured:true});
      if (setup.open) focusSetup({title:setup.step === 1});
      else document.querySelector('#academic-quick-entry, [data-academic-action="quick-adjust"]')?.focus({preventScroll:true});
      return;
    }
    if (name === 'quick-model') return options.configureModel();
    if (name === 'quick-remove-template') {
      capture();
      setup.formatReference?.controller?.abort();
      setup.formatReference = null;
      paint({captured:true});
      return;
    }
    if (name === 'quick-remove-source') {
      capture();
      const file = setup.uploads.find(file => file.id === element.dataset.id);
      file?.controller?.abort();
      setup.uploads = setup.uploads.filter(item => item !== file);
      paint({captured:true});
      return;
    }
    const paper = current(), draft = paper?.academic?.quickDraft;
    if (!draft) return;
    if (name === 'quick-back') return options.go(route);
    if (name === 'quick-jump' && quickDraftSections(draft.checkpoint).some(({id}) => id === element.dataset.section)) {
      const chapter = document.querySelector(`[data-quick-chapter="${CSS.escape(element.dataset.section)}"]`);
      const target = chapter?.querySelector('[data-quick-gap]') || chapter;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'center'});
      return;
    }
    if (name === 'quick-review') return options.go(generationRoute(paper));
    if (name === 'quick-stop') return jobs.get(paper.id)?.controller.abort();
    if (jobs.has(paper.id)) return;
    if (name === 'quick-adjust') {
      if (setup.paperId === paper.id) capture();
      else {
        setup = newSetup({title:paper.title,requirements:draft.input.text,language:draft.input.language,
          journalTemplateId:paper.academic.template.id,projectId:paper.projectId});
        setup.paperId = paper.id;
        setup.step = 2;
        setup.evidenceOpen = true;
        const reference = paper.academic.referenceTemplate;
        if (reference) setup.formatReference = {title:reference.filename,reference};
        for (const source of paper.sources) {
          if (source.locator === '一键生成表单') setup.values[source.kind === 'method' ? 'methods' : 'results'] = source.text;
          else setup.uploads.push({id:source.id,title:source.title,kind:source.kind,source});
        }
      }
      setup.open = true;
      repaintResult(paper);
      focusSetup({title:setup.step === 1});
      return;
    }
    if (name === 'quick-resume' || name === 'quick-restart') {
      const connection = requireModel(paper);
      if (connection) await run(paper,connection,{restart:name === 'quick-restart'});
      return;
    }
    const checkpoint = draft.checkpoint;
    if (name === 'quick-open-editor') {
      prepareManuscript(paper);
      return openEditor(paper);
    }
    if (name === 'quick-export-word' || name === 'quick-export-pdf') {
      if (!checkpoint || !quickDraftIsCurrent(paper,checkpoint)) throw Error('论文资料已更新，请重新生成后再导出初稿。');
      element.disabled = true;
      try { await exportPaper(quickDraftProject(paper,checkpoint),name === 'quick-export-pdf' ? 'pdf' : 'docx'); }
      finally { if (element.isConnected) element.disabled = false; }
    }
  }

  return {capture,landing,showResult,progress,resultMarkup,prepareManuscript,change,submit,action,updateRequirements};
}
