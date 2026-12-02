import {paperTaskActivity,recordDesktopTool} from './desktop-activity.js';
import {desktopAvailable, desktopRequest, openDesktopFiles, insertManuscriptSelection} from './desktop-files.js';
import {openComposerPicker} from './composer-picker.js';
import {academicChatReplyMarkup, academicEditorMarkup, academicLandingMarkup, academicRecentProgressMarkup, academicSectionEvidenceMarkup, academicTopbarMarkup, ideaAdoptionReviewMarkup} from './academic-workbench.js';
import {academicChatContextSection, academicChatIntent} from './academic-chat-intent.js';
import {academicManuscriptMarkup, mountAcademicManuscript} from './academic-manuscript.js';
import {DEFAULT_ACADEMIC_PDF_LAYOUT} from './academic-export-format.js';
import {journalExportProfile} from './academic-journal-layouts.js';
import {collectAcademicLiterature} from './academic-literature.js';
import {createAcademicQuickDraftController} from './academic-quick-draft-controller.js';
import {academicPreviewLanguage, requestAcademicPreviewTranslation} from './academic-preview-translation.js';
import {buildContextUsage, contextMeterMarkup, updateContextMeter} from './context-meter.js';
import {findJournalTemplate, referenceTemplateMarkup, updateJournalPicker} from './writing-journals.js';
import {
  ACADEMIC_REFERENCE_TEMPLATE_MAX_CHARS,
  WRITING_SECTIONS, academicIdeaAdoptionOptions, academicIdeaIsCurrent, academicIdeaOptionsAreCurrent, acceptWritingCandidate, adoptAcademicIdeaDraft,
  academicDirectEditBasis, buildAcademicDirectEditMessages, buildAcademicWritingChatMessages, buildWritingSectionMessages,
  checkWritingProject, confirmWritingSection, createWritingProject,
  editAcademicIdeaOption, requestAcademicDirectEdit, requestAcademicIdeaDraft, requestAcademicWritingChat, restoreWritingSection, reviseWritingSection, runWritingSection,
  mergeWritingLiteratureSources, setWritingSources, stageWritingCandidate, updateWritingProject, writingOutputBudget, writingProjectText, writingSections,
} from './writing-workflow.js';
import {parseAttachment} from './document-attachments.js';
import {readAcademicReferenceTemplate} from './academic-reference-template.js';
import {downloadOfficeLayoutPdf,hasLocalOfficeLayout,isLegacyOfficeTemplate} from './academic-office-layout.js';
import {applyParagraphSupplement, paragraphSupplements, requestParagraphSupplement} from './academic-supplements.js';
import {installParagraphRequirementPreview} from './academic-paragraph-requirements.js';
import {academicCitationDetailMarkup} from './academic-citations.js';
import {locateCitationEvidence, sourcePdfMapping, writingCitations} from './writing-citations.js';

const ROUTE = 'writing/academic';
const hasExportLayout = layout => Boolean(Object.keys(layout?.page || {}).length || Object.keys(layout?.styles || {}).length);
const CONTEXT_METER_ID = 'academic-context-meter';
const RESULT_SECTIONS = ['results', 'conclusion', 'abstract'];
const RESULT_INSTRUCTION = '基于本次保存的实验数据更新当前章节。只写数据能支持的观察和结论，标明资料缺项。';
const ROW_FIELDS = ['group', 'metric', 'value', 'unit', 'notes'];
const MAX_ROWS = 100;
const WARNING_INPUT_ID = 'academic-warning-input';
const IDEA_EDIT_FORM_ID = 'academic-edit-idea-form';
const IDEA_ADOPT_FORM_ID = 'academic-idea-adopt-form';
const PAPER_PANEL_STORAGE = 'yanji-academic-paper-panel:';
const PAPER_PANEL_TABS = ['draft', 'changes', 'versions'];
const PAPER_EDIT_ACCESS_STORAGE = 'yanji-academic-edit-access:';
const ACADEMIC_RECENT_STORAGE = 'yanji-academic-recent-expanded-v1';
const ACADEMIC_JOURNAL_PICKER = '#academic-start-form, #writing-journal-form';
const PAPER_PANEL_DEFAULT_PERCENT = 50.5;
const PAPER_PANEL_MIN_WIDTH = 280;
const PAPER_CHAT_MIN_WIDTH = 300;
const PAPER_PANEL_HIDE_WIDTH = 190;
const emptyRow = () => Object.fromEntries(ROW_FIELDS.map(field => [field, '']));
const sectionFor = (paper, id) => writingSections(paper).find(section => section.id === id);
const hasSectionPlan = paper => Boolean(paper.academic.sectionPlan?.length);
const chapterName = (paper, id) => !hasSectionPlan(paper) && id === 'methods' && !paper.brief.methods.trim() ?
  '实验设计' : sectionFor(paper,id)?.label;
const defaultSection = paper => hasSectionPlan(paper) ? writingSections(paper)[0].id : 'methods';
const collaborationSection = paper => paper.academic.lastConversationSection ||
  writingSections(paper).find(({id}) => paper.academic.conversations[id]?.length)?.id || defaultSection(paper);
const initialPreviewSection = paper => writingSections(paper).find(({id}) => paper.sections[id]?.text.trim())?.id ||
  writingSections(paper)[0].id;
function resultSections(paper) {
  if (!hasSectionPlan(paper)) return RESULT_SECTIONS;
  const sections = writingSections(paper);
  if (!sections.some(({role}) => role === 'results')) return [];
  return RESULT_SECTIONS.flatMap(role => sections.filter(section => section.role === role).map(({id}) => id));
}
const valuesOf = form => Object.fromEntries(new FormData(form));
const messageText = error => error?.message || '操作未完成，请重试。';
const hasResults = paper => !!paper.brief.results.trim();
const complete = section => section.candidateComplete && !section.candidateStale;
const nearChatBottom = scroller => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 64;
const modelSignature = model => JSON.stringify([model?.id, model?.baseUrl, model?.model,
  model?.contextWindow, model?.reasoningEffort, model?.reasoningSupported, model?.reasoningLevels]);

function literatureHelpsWriting(instruction, editing) {
  const namesSource = /文献|参考资料|引用|引文|相关论文|\b(?:doi|arxiv|pubmed|crossref|literature|references?|citations?|publications?|papers?)\b/i;
  const asksForSource = /查找|查阅|检索|搜索|寻找|找找|找(?:一下|一些|几篇|到)|下载|补充|新增|加入|推荐|提供|补上|\b(?:find|search|fetch|download|add|include|cite|recommend|look up)\b/i;
  const enrichesText = /丰富|扩充|补写|补全|补充|填补|充实|扩写|完善|\b(?:expand|enrich|elaborate on|fill in|flesh out|supplement)\b/i;
  return (namesSource.test(instruction) && asksForSource.test(instruction)) || (editing && enrichesText.test(instruction));
}

function readRows(form) {
  const values = new FormData(form);
  const columns = ROW_FIELDS.map(field => values.getAll(field === 'notes' ? 'resultNotes' : field));
  return columns[0].map((_, index) =>
    Object.fromEntries(ROW_FIELDS.map((field, column) => [field, columns[column][index]?.trim() || ''])));
}

function initialPaperPanel(paper) {
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(PAPER_PANEL_STORAGE + paper.id)); }
  catch { /* The panel still works when browser storage is unavailable. */ }
  return {
    open:false,
    sectionId:sectionFor(paper,saved?.sectionId) ? saved.sectionId : initialPreviewSection(paper),
    tab:PAPER_PANEL_TABS.includes(saved?.tab) ? saved.tab : 'draft', editing:false, scroll:0,
    widthPercent:Number.isFinite(saved?.widthPercent) && saved.widthPercent > 0 && saved.widthPercent < 100 ? saved.widthPercent : PAPER_PANEL_DEFAULT_PERCENT,
  };
}

function savePaperPanel(paper, {open,sectionId,tab,widthPercent}) {
  try { sessionStorage.setItem(PAPER_PANEL_STORAGE + paper.id, JSON.stringify({open,sectionId,tab,widthPercent})); }
  catch { /* Keep the user's selection for the current page. */ }
}

function initialPaperEditAccess(paper) {
  try { return sessionStorage.getItem(PAPER_EDIT_ACCESS_STORAGE + paper.id) === 'allowed'; }
  catch { return false; }
}

function visiblePaperPanel(state) {
  return !state.ideaPreview && state.mode === 'chat' && state.paperPanel.open ? state.paperPanel : null;
}

function paperPanelGeometry(handle) {
  const layout = handle?.closest('[data-academic-layout]');
  const panel = layout?.querySelector('#academic-paper-panel');
  if (!panel || !handle.offsetWidth) return null;
  const total = layout.clientWidth, max = total - PAPER_CHAT_MIN_WIDTH - handle.offsetWidth;
  return max >= PAPER_PANEL_MIN_WIDTH ? {layout,total,max,width:panel.getBoundingClientRect().width} : null;
}

function describePaperPanelWidth(handle, {total,max}, width) {
  const percent = Math.round(width / total * 100);
  handle.setAttribute('aria-valuemin',String(Math.round(PAPER_PANEL_MIN_WIDTH / total * 100)));
  handle.setAttribute('aria-valuemax',String(Math.round(max / total * 100)));
  handle.setAttribute('aria-valuenow',String(percent));
  handle.setAttribute('aria-valuetext',`论文初稿宽度 ${percent}%`);
}

function previewPaperPanelWidth(handle, geometry, requested) {
  const width = Math.max(PAPER_PANEL_MIN_WIDTH,Math.min(geometry.max,requested));
  const percent = Math.round(width / geometry.total * 10_000) / 100;
  geometry.layout.style.setProperty('--academic-paper-panel-width',`${percent}%`);
  describePaperPanelWidth(handle,geometry,width);
  return percent;
}

function refreshPaperPanelSeparator() {
  const handle = document.querySelector('[data-academic-paper-resize]');
  const geometry = paperPanelGeometry(handle);
  if (geometry) describePaperPanelWidth(handle,geometry,geometry.width);
}

export function createAcademicController(options) {
  const views = new Map(), jobs = new Map();
  const requirementPreview = installParagraphRequirementPreview();
  let rendered = null, skipCapture = false, pendingProject = '', changingPaper = '', landingNotice = '';
  let ideaAdoption = null;
  let landingTitle = null, newPaperOpen = false, journalOpen = false, journalRevealTimer = null;
  let journalSelection = {}, journalQuery = '', resize = null, editTimer = null, metadataTimer = null, persistTimer = null, contextTimer = null;
  let paperResize = null;
  let manuscript = null;
  let paperPickerFocus = '';
  let referenceTemplateDraft = null;
  let recentOpen = true;
  try { recentOpen = localStorage.getItem(ACADEMIC_RECENT_STORAGE) !== 'false'; }
  catch { /* The list can still be toggled without storage. */ }
  const papers = () => options.getData().writingProjects;
  const visible = () => options.getRoute() === ROUTE || options.getRoute().startsWith(ROUTE + '/');
  const byId = id => papers().find(paper => paper.id === id && paper.academic && !paper.deleted);
  const current = () => {
    const match = /^writing\/academic\/([A-Za-z0-9_-]+)(?:\/generation)?$/.exec(options.getRoute());
    return match && byId(match[1]);
  };
  const activeBatch = paper => !!jobs.get(paper.id);
  const quickDraft = createAcademicQuickDraftController({...options,route:ROUTE,papers,current,byId,jobs,paint,persist,
    viewingManuscript:paper => current() === paper && !quickDraft.showResult(paper) && view(paper).workspaceTab === 'manuscript',
    modelConnection,requireModel,exportPaper,updateRecentProgress(paper,state) {
      const row = document.getElementById(`academic-recent-progress-${paper.id}`);
      if (!row || !state) return;
      row.dataset.quickProgress = state.status;
      row.innerHTML = academicRecentProgressMarkup(state);
    },openEditor(paper) {
      open(paper,'manuscript');
    }});

  function resetReferenceTemplate() {
    referenceTemplateDraft?.pending?.controller.abort();
    referenceTemplateDraft = null;
  }

  function referenceTemplateStateFor(paper) {
    const paperId = paper?.id || '';
    if (referenceTemplateDraft?.paperId !== paperId) {
      resetReferenceTemplate();
      referenceTemplateDraft = {paperId,template:paper?.academic.referenceTemplate ?? null,pending:null,error:'',note:''};
    }
    return referenceTemplateDraft;
  }

  function selectedReferenceTemplate(paper) {
    const control = document.getElementById('academic-reference-template');
    const state = referenceTemplateStateFor(paper);
    if (!control || control.hidden) return paper ? state.template : null;
    if (state.pending) throw Error('参考模板正在读取，请等待读取完成，或取消读取后继续。');
    return state.template;
  }

  function refreshReferenceTemplateControl(state, focusPicker = false) {
    const control = document.getElementById('academic-reference-template');
    if (!control || referenceTemplateDraft !== state) return;
    control.outerHTML = referenceTemplateMarkup(state,{visible:!control.hidden});
    if (focusPicker) document.getElementById('academic-reference-template-file')?.focus({preventScroll:true});
  }

  async function readReferenceTemplate(file) {
    const state = referenceTemplateStateFor(byId(changingPaper));
    state.pending?.controller.abort();
    const upload = {filename:file.name.slice(0,1000),controller:new AbortController(),progress:'正在读取文件…'};
    state.pending = upload;
    state.error = '';
    refreshReferenceTemplateControl(state);
    const currentUpload = () => referenceTemplateDraft === state && state.pending === upload;
    try {
      const parsed = await readAcademicReferenceTemplate(file,{signal:upload.controller.signal,onProgress:progress => {
        if (!currentUpload()) return;
        upload.progress = progress;
        const label = document.getElementById('academic-reference-template-progress');
        if (label) label.textContent = progress;
      }});
      upload.controller.signal.throwIfAborted();
      if (!currentUpload()) return;
      const text = parsed.text?.trim() || '';
      if (!text && !parsed.layout) throw Error(parsed.warnings?.find(warning => /OCR|扫描|没有可提取|未检测/.test(warning)) || '文件中没有可用的模板文字，请更换文件。');
      const limit = ACADEMIC_REFERENCE_TEMPLATE_MAX_CHARS;
      state.template = {filename:upload.filename,text:text.slice(0,limit).replace(/[\uD800-\uDBFF]$/u,''),...(parsed.layout && {layout:parsed.layout})};
      state.note = text.length > limit ? '文件较长，已保留前 '+limit.toLocaleString('zh-CN')+' 个字符作为参考。' : '';
    } catch (error) {
      if (currentUpload() && !upload.controller.signal.aborted) state.error = messageText(error);
    } finally {
      if (currentUpload()) {
        state.pending = null;
        refreshReferenceTemplateControl(state);
      }
    }
  }

  function view(paper) {
    if (!views.has(paper.id)) {
      const paperPanel = initialPaperPanel(paper);
      views.set(paper.id, {
        sectionId:collaborationSection(paper), workspaceTab:'collaboration',
        drawerOpen:false, drawerWidth:360, resultsOpen:false, mode:'chat',
        ideaPreview:false, ideaEdit:null, ideaScroll:0, paperPanel, directEditAllowed:initialPaperEditAccess(paper),
        paperTranslations:new Map(), manuscriptViews:new Map(),
        paperDraft:null, metadataSaveFailed:false, dataRows:null, sectionDrafts:new Map(), draftSelections:new Map(), scrollBySection:new Map(),
        sourceSelection:[], drawerScroll:0, disclosures:{}, scrollLatest:false, focus:'', focusRange:[], notice:'', checks:null,
        contextRequests:new Map(), reviews:new Map(), attachmentTasks:new Map(), paragraphReview:null, attempted:'', queued:false,
      });
    }
    const state = views.get(paper.id);
    if (hasSectionPlan(paper) && state.ideaPreview) Object.assign(state,{ideaPreview:false,mode:'chat'});
    if (!sectionFor(paper,state.sectionId)) state.sectionId = defaultSection(paper);
    if (!sectionFor(paper,state.paperPanel.sectionId)) {
      Object.assign(state.paperPanel,{sectionId:initialPreviewSection(paper),editing:false,scroll:0});
    }
    return state;
  }
  function reviewState(paper, id) {
    const state = view(paper), section = paper.sections[id];
    const previous = state.reviews.get(id);
    const revising = jobs.get(paper.id)?.warningRevision;
    if (revising?.id === id && previous) return previous;
    if (previous?.candidate === section.candidate && previous.basis === section.candidateBasis) return previous;
    const review = {
      candidate:section.candidate, basis:section.candidateBasis, activeWarningIndex:-1,
      ignoredWarningIndices:[], input:'', warningsOpen:previous?.warningsOpen ?? false, ignoredOpen:false,
    };
    state.reviews.set(id, review);
    return review;
  }
  function pendingChatAttachments(paper) {
    const pending = new Set(paper.academic.pendingChatAttachmentIds);
    return paper.sources.filter(source => source.kind === 'attachment' && pending.has(source.id))
      .map(({id,title}) => ({id,filename:title}));
  }
  function attachmentsFor(paper) {
    return [...pendingChatAttachments(paper),...view(paper).attachmentTasks.values()];
  }
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = null;
    return options.save() !== false;
  }

  function askDeletePaper(paper) {
    if (activeBatch(paper)) {
      options.toast('请先完成或停止此论文正在进行的操作。');
      return;
    }
    options.modal('删除学术论文', '删除后无法从回收站恢复。', 'trash',
      `<div class="form-info"><strong id="academic-delete-paper-title"></strong><br>正文、对话及版本记录将一并永久删除。</div>
       <div id="academic-delete-paper-error" class="form-error" role="alert"></div>`,
      `<div class="modal-footer"><button type="button" class="secondary-button" id="academic-delete-paper-cancel" data-action="close-modal">取消</button>
       <button type="button" class="primary-button danger-button" id="academic-delete-paper-confirm" data-academic-action="confirm-delete-paper">永久删除</button></div>`,
      false, {focusSelector:'#academic-delete-paper-cancel'});
    document.getElementById('academic-delete-paper-title').textContent = paper.title || paper.topic || '未命名论文';
    document.getElementById('academic-delete-paper-confirm').dataset.id = paper.id;
  }

  function deletePaper(paper) {
    if (activeBatch(paper)) {
      options.toast('请先完成或停止此论文正在进行的操作。');
      return;
    }
    const documents = papers(), index = documents.indexOf(paper);
    if (index < 0) return;
    documents.splice(index, 1);
    let saved = false;
    try { saved = persist(); }
    catch { /* Restore the paper if the storage write throws. */ }
    if (!saved) {
      documents.splice(index, 0, paper);
      const message = '浏览器保存失败，论文已保留。请重试。';
      document.getElementById('academic-delete-paper-error').textContent = message;
      options.toast(message);
      return;
    }
    views.delete(paper.id);
    try {
      sessionStorage.removeItem(PAPER_PANEL_STORAGE + paper.id);
      sessionStorage.removeItem(PAPER_EDIT_ACCESS_STORAGE + paper.id);
    } catch { /* The document has already been removed from storage. */ }
    options.closeModal();
    options.toast('已永久删除论文。');
    paint();
    (document.querySelector('#academic-recent-list:not([hidden]) .academic-recent-paper') ||
      document.getElementById('academic-recent-toggle') || document.getElementById('academic-new-paper-entry'))?.focus({preventScroll:true});
  }

  function queuePersist() {
    if (!persistTimer) persistTimer = setTimeout(persist, 450);
  }
  function notify(paper, text) {
    if (paper) view(paper).notice = text;
    else landingNotice = text;
    options.toast(text);
  }
  function paint({captured = false} = {}) {
    if (visible()) {
      skipCapture = captured;
      options.render();
    }
  }
  function flush() {
    manuscript?.flush();
    flushPaperMetadata();
    clearTimeout(editTimer);
    editTimer = null;
    const editor = document.querySelector('#academic-section-text');
    if (!editor || !rendered?.paperId) return;
    const paper = byId(rendered.paperId), id = editor.dataset.section || rendered.sectionId;
    if (!paper?.sections[id] || paper.sections[id].text === editor.value) return;
    reviseWritingSection(paper, id, editor.value, {reason:'手动编辑正文'});
    view(paper).checks = null;
    const evidencePreview = document.getElementById('academic-section-evidence');
    if (evidencePreview) {
      const open = evidencePreview.querySelector('details')?.open;
      evidencePreview.innerHTML = academicSectionEvidenceMarkup(paper.sections[id],id,paper.sources);
      if (open && evidencePreview.firstElementChild) evidencePreview.firstElementChild.open = true;
    }
    if (!persist()) view(paper).notice = '浏览器保存失败，请立即导出备份。';
    const accept = document.querySelector('[data-academic-action="accept"]');
    if (accept && paper.sections[rendered.sectionId]?.candidateStale) accept.disabled = true;
  }
  function captureLandingJournal(form) {
    const {journalTemplateId, customJournal, customGuide, customRequirements} = valuesOf(form);
    journalSelection = {selectedId:journalTemplateId, customJournal, customGuide, customRequirements};
    journalQuery = form.querySelector('#writing-journal-search').value;
  }
  function beforeRender(unmount = false) {
    if (unmount && manuscript) {
      manuscript.destroy();
      manuscript = null;
    }
    // The other landing card can redraw the page while this form is open.
    const startForm = document.getElementById('academic-start-form');
    if (startForm) {
      landingTitle = startForm.elements.title.value;
      journalOpen = startForm.querySelector('#academic-optional-journal').open;
      captureLandingJournal(startForm);
    }
    if (skipCapture) {
      skipCapture = false;
      return;
    }
    quickDraft.capture();
    flush();
    const paper = rendered?.paperId && byId(rendered.paperId);
    if (!paper) {
      const picker = document.getElementById('writing-journal-form');
      if (picker) captureLandingJournal(picker);
      return;
    }
    const state = view(paper), id = rendered.sectionId;
    const form = document.querySelector('#academic-paper-form');
    const results = document.querySelector('#academic-results-form');
    const details = document.querySelector('#academic-results');
    const input = document.querySelector('#academic-instruction');
    const scroller = document.querySelector('#academic-chat-scroll');
    const ideaContent = document.querySelector('.academic-idea-content');
    const paperContent = document.querySelector('.academic-paper-panel-body');
    const ideaForm = document.getElementById(IDEA_EDIT_FORM_ID);
    if (form) state.paperDraft = valuesOf(form);
    if (ideaContent) state.ideaScroll = ideaContent.scrollTop;
    if (paperContent) state.paperPanel.scroll = paperContent.scrollTop;
    if (ideaForm && state.ideaEdit && !ideaForm.elements.title.disabled) state.ideaEdit.values = valuesOf(ideaForm);
    if (results) state.dataRows = readRows(results);
    if (details) state.resultsOpen = details.open;
    if (input) {
      state.sectionDrafts.set(id, input.value);
      state.draftSelections.set(id, [input.selectionStart,input.selectionEnd]);
    }
    const paragraphForm = document.getElementById('academic-paragraph-supplement-form');
    if (paragraphForm && state.paragraphReview) {
      state.paragraphReview.input = paragraphForm.elements.supplement.value;
      state.paragraphReview.sourceId = paragraphForm.elements.sourceId.value;
    }
    const review = state.reviews.get(id);
    if (review) {
      const supplementalText = document.getElementById(WARNING_INPUT_ID);
      if (supplementalText && review.activeWarningIndex >= 0) review.input = supplementalText.value;
      const warnings = document.getElementById('academic-candidate-warnings');
      if (warnings) review.warningsOpen = warnings.open;
      const ignored = document.getElementById('academic-ignored-warnings');
      if (ignored) review.ignoredOpen = ignored.open;
    }
    if (scroller) state.scrollBySection.set(id, scroller.scrollTop);
    const drawer = document.querySelector('#academic-drawer-body');
    if (drawer && !drawer.hidden) state.drawerScroll = drawer.scrollTop;
    for (const disclosure of ['academic-extra-details','academic-sources','academic-section-evidence-preview','academic-topbar-paper-picker']) {
      const element = document.getElementById(disclosure);
      if (element) state.disclosures[disclosure] = element.open;
    }
    state.sourceSelection = [...document.querySelectorAll('input[name="academic-source"]:checked')].map(input => input.value);
    const focused = document.activeElement;
    state.focus = focused?.id?.startsWith('academic-') ? focused.id : '';
    state.focusRange = [focused?.selectionStart, focused?.selectionEnd];
  }
  function afterRender() {
    const previous = rendered, paper = current();
    rendered = paper ? {paperId:paper.id,sectionId:view(paper).sectionId} : null;
    if (ideaAdoption && !document.getElementById(IDEA_ADOPT_FORM_ID)) ideaAdoption = null;
    if (ideaAdoption && ideaAdoption.paperId !== paper?.id) closeIdeaAdoption();
    if (!visible()) return;
    if (!paper) {
      const form = document.querySelector(ACADEMIC_JOURNAL_PICKER);
      if (form) {
        form.querySelector('#writing-journal-search').value = journalQuery;
        updateJournalPicker(form);
        updateAcademicStart(form);
      }
      return;
    }
    const state = view(paper);
    if (quickDraft.showResult(paper)) return;
    const documentBody = document.querySelector('.academic-document-body');
    if (documentBody) {
      if (!state.manuscriptViews.has(state.manuscriptSection)) state.manuscriptViews.set(state.manuscriptSection,{});
      manuscript = mountAcademicManuscript({
        root:documentBody, paper, save:persist, toast:options.toast, view:state.manuscriptViews.get(state.manuscriptSection),
        onSectionChange(sectionId) {
          if (!sectionFor(paper,sectionId)) return;
          state.manuscriptSection = sectionId;
          paint();
        },
      });
    }
    refreshPaperPanelSeparator();
    const ideaContent = document.querySelector('.academic-idea-content');
    const paperContent = document.querySelector('.academic-paper-panel-body');
    if (ideaContent) ideaContent.scrollTop = state.ideaScroll;
    if (paperContent) paperContent.scrollTop = state.paperPanel.scroll;
    const selection = state.draftSelections.get(state.sectionId);
    if (selection) document.querySelector('#academic-instruction')?.setSelectionRange(...selection);
    for (const [id, open] of Object.entries(state.disclosures)) {
      const details = document.getElementById(id);
      if (details) details.open = open;
    }
    const drawer = document.querySelector('#academic-drawer-body');
    if (drawer && !drawer.hidden) drawer.scrollTop = state.drawerScroll;
    const scroller = document.querySelector('#academic-chat-scroll');
    if (scroller && state.mode === 'chat') {
      const savedScroll = state.scrollBySection.get(state.sectionId);
      if (!state.scrollLatest && savedScroll !== undefined) scroller.scrollTop = savedScroll;
      else {
        const bottom = scroller.scrollHeight - scroller.clientHeight;
        const reply = scroller.querySelector('.conversation-inner > .chat-message:last-child');
        const replyTop = reply ? reply.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : bottom;
        // Long paper drafts should open at the first paragraph in short windows.
        scroller.scrollTop = Math.min(bottom, Math.max(0, replyTop));
      }
      state.scrollLatest = false;
    }
    if (previous?.paperId === rendered.paperId && previous.sectionId === rendered.sectionId && state.focus) {
      const focused = document.getElementById(state.focus);
      focused?.focus({preventScroll:true});
      if (focused && Number.isInteger(state.focusRange[0])) focused.setSelectionRange?.(...state.focusRange);
    }
    if (paperPickerFocus === paper.id) {
      paperPickerFocus = '';
      document.getElementById('academic-paper-picker-trigger')?.focus({preventScroll:true});
    }
    schedulePending(paper);
  }
  function sourceOptions(paper) {
    const existing = new Set(paper.sources.map(source => source.id));
    const selected = view(paper).sourceSelection;
    const documents = options.getSourceDocuments(paper.projectId).map(document => ({
      id:'kb-'+document.id, title:document.title || document.name, kind:'文献资料', document,
    }));
    const experiments = options.getExperiments().filter(record =>
      paper.projectId && record.project === paper.projectId && !record.deleted).map(record => ({
      id:'exp-'+record.id, title:record.title, kind:'实验记录', experiment:record,
    }));
    return [...documents, ...experiments].filter(source => !existing.has(source.id))
      .map(source => ({...source, selected:selected.includes(source.id)}));
  }
  function currentContextUsage(paper, draft, selectedModel) {
    const state = view(paper), id = state.sectionId;
    const running = jobs.get(paper.id)?.current;
    const active = running?.id === id ? running : null;
    const model = active?.model || selectedModel;
    const cached = state.contextRequests.get(id);
    if ((active || !draft) && cached?.revision === paper.revision && cached.model === modelSignature(model)) {
      return cached.usage;
    }
    const visibleId = visiblePaperPanel(state)?.sectionId || id;
    const intent = academicChatIntent(draft,visibleId,paper.academic.sectionPlan);
    const contextId = academicChatContextSection(draft,visibleId,paper.academic.sectionPlan);
    const plan = {instruction:draft,conversation:conversation(paper,id),attachmentIds:paper.academic.pendingChatAttachmentIds,model};
    const messages = active?.messages || (active?.preview ? buildWritingSectionMessages(paper,id,{...active.preview,model}) :
      intent.kind === 'edit' ? buildAcademicDirectEditMessages(paper,intent.sectionId,plan) : buildAcademicWritingChatMessages(paper,contextId,plan));
    return buildContextUsage({model, messages, maxOutputTokens:model ? writingOutputBudget(model).maxOutputTokens : undefined});
  }
  function refreshContextMeter() {
    const meter = document.getElementById(CONTEXT_METER_ID), paper = current();
    if (!meter || !paper) return;
    const draft = document.querySelector('#academic-instruction')?.value.trim() || '';
    updateContextMeter(meter, currentContextUsage(paper, draft, options.getModel()));
  }
  function refreshComposer() {
    const reasoning = document.querySelector('#academic-reasoning-control'), paper = current();
    if (reasoning && paper) reasoning.innerHTML = options.renderReasoningControl?.(options.getModel(),activeBatch(paper)) || '';
    refreshContextMeter();
  }
  function recordContextRequest(paper, job, id, payload) {
    if (jobs.get(paper.id) !== job || job.current?.id !== id) return;
    const {model} = job.current;
    const usage = buildContextUsage({model,request:payload});
    view(paper).contextRequests.set(id, {usage, revision:paper.revision, model:modelSignature(model)});
    if (current() === paper && view(paper).sectionId === id) refreshContextMeter();
  }
  function retainContextRequests(paper, previousRevision) {
    // Recording a conversation turn or finishing a batch leaves the saved evidence unchanged.
    for (const cached of view(paper).contextRequests.values()) {
      if (cached.revision === previousRevision) cached.revision = paper.revision;
    }
  }
  function topbarMarkup() {
    const paper = current(), job = paper && jobs.get(paper.id);
    if (quickDraft.showResult(paper)) return '';
    const ideaGenerating = job?.kind === 'idea';
    const state = paper && view(paper);
    return academicTopbarMarkup({paper,papers:papers(),busy:!!job,ideaGenerating,
      workspaceTab:state?.workspaceTab,drawerOpen:state?.drawerOpen,panelOpen:!!(state && visiblePaperPanel(state)),sectionId:state?.sectionId,
      planning:ideaGenerating && !job.refreshIdeas ? job.planOnly : paper?.academic.ideaDraft?.planning});
  }
  function paperPreview(paper, sectionId) {
    const sourceText = paper.sections[sectionId].text;
    const sourceLanguage = academicPreviewLanguage(sourceText,paper.language);
    const saved = view(paper).paperTranslations.get(sectionId);
    const translation = saved?.sourceText === sourceText && saved.targetLanguage !== sourceLanguage ? saved : null;
    const job = jobs.get(paper.id);
    const translating = job?.kind === 'paper-translation' && job.sectionId === sectionId && job.sourceText === sourceText;
    return {sourceLanguage, translation, translating,
      language:translating ? job.targetLanguage : translation?.selected ? translation.targetLanguage : sourceLanguage};
  }
  function markup() {
    const paper = current();
    if (paper) {
      if (quickDraft.showResult(paper)) return quickDraft.resultMarkup(paper);
      const state = view(paper), job = jobs.get(paper.id), model = options.getModel();
      if (state.workspaceTab === 'manuscript') {
        if (!sectionFor(paper,state.manuscriptSection)) state.manuscriptSection = initialPreviewSection(paper);
        return academicEditorMarkup({
          paper, drawerOpen:state.drawerOpen, drawerWidth:state.drawerWidth, busy:!!job,
          sourceOptions:sourceOptions(paper), projects:options.getProjects(), paperDraft:state.paperDraft,
          dataRows:state.dataRows, resultsOpen:state.resultsOpen, checks:state.checks, notice:state.notice,
          manuscript:academicManuscriptMarkup({paper,sectionId:state.manuscriptSection,icon:options.icon,busy:!!job}),
        });
      }
      const input = state.sectionDrafts.get(state.sectionId) || '';
      const ideaGenerating = job?.kind === 'idea', drafting = ideaGenerating && job.writesDraft;
      const draft = drafting ? job.checkpoint : paper.academic.ideaDraft;
      const completed = new Set(draft?.completedChapterIds ?? draft?.chapters.map(({id}) => id));
      const progress = drafting || (!ideaGenerating && draft && !draft.planning) ? WRITING_SECTIONS.map(({id}) => ({id,
        status:completed.has(id) ? (draft.chapters.find(chapter => chapter.id === id)?.text ? 'ready' : 'missing') :
          job?.activeSection === id ? 'writing' : 'pending',
      })) : null;
      const ideaPreview = state.ideaPreview ? {
        draft, generating:ideaGenerating, planning:ideaGenerating && !job.refreshIdeas ? job.planOnly : draft?.planning,
        refreshing:ideaGenerating && job.refreshIdeas, editing:state.ideaEdit,
        current:!!draft && academicIdeaIsCurrent(paper,draft),
        optionsCurrent:academicIdeaOptionsAreCurrent(paper,draft),
        activeIdeaIndex:ideaGenerating && job.ideaIndex !== null ? job.ideaIndex : draft?.draftIdeaIndex,
        adoptionOptions:draft ? academicIdeaAdoptionOptions(paper) : [], progress,
        canResume:!job && !!draft?.incomplete && completed.size < WRITING_SECTIONS.length && academicIdeaIsCurrent(paper,draft),
      } : null;
      const pendingReview = state.paragraphReview;
      const paperPanel = visiblePaperPanel(state);
      const preview = paperPanel?.tab === 'draft' && !paperPanel.editing ? paperPreview(paper,paperPanel.sectionId) : null;
      const visibleTextSection = paperPanel?.sectionId || (state.mode === 'text' ? state.sectionId : null);
      const showParagraphReview = pendingReview && (ideaPreview ? pendingReview.scope === 'idea' :
        pendingReview.scope === 'section' && pendingReview.sectionId === visibleTextSection);
      const paragraphReview = showParagraphReview ? {...pendingReview,activityPaper:paper,stale:pendingReview.revision !== paper.revision,generating:job?.kind === 'paragraph'} : null;
      const availableSources = sourceOptions(paper);
      const chatJob = job?.kind === 'chat' || job?.kind === 'direct-edit';
      return academicEditorMarkup({
        paper, sectionId:state.sectionId, drawerOpen:state.drawerOpen, drawerWidth:state.drawerWidth,
        mode:state.mode, messages:paper.academic.conversations[state.sectionId] || [],
        input, busy:!!job, stage:chatJob ? '' : job?.stage || '',
        pendingReply:chatJob && job.current.id === state.sectionId ? {id:job.pendingId,text:job.replyText,stage:job.stage} : null,
        modelLabel:options.modelLabel(),
        contextMarkup:state.mode === 'chat' ? contextMeterMarkup(currentContextUsage(paper,input.trim(),model),{id:CONTEXT_METER_ID}) : '',
        reasoningMarkup:state.mode === 'chat' ? options.renderReasoningControl?.(model,!!job) : '',
        review:reviewState(paper,state.sectionId), attachments:attachmentsFor(paper),
        notice:state.notice, checks:state.checks, dataRows:state.dataRows, paperDraft:state.paperDraft,
        resultsOpen:state.resultsOpen, sourceOptions:availableSources, projects:options.getProjects(),
        ideaPreview, ideaGenerating, paperPanel:paperPanel && {...paperPanel,preview}, directEditAllowed:state.directEditAllowed,
        paragraphReview, paragraphSources:paragraphReview ? [...paper.sources,...availableSources] : [],
      });
    }
    const project = options.getProjects().find(item => item.id === pendingProject);
    const missing = options.getRoute() !== ROUTE;
    return academicLandingMarkup({
      papers:papers().filter(paper => paper.academic && !paper.deleted), journalSelection,
      notice:missing ? '未找到这篇论文，请从最近文稿打开或新建。' : landingNotice,
      changingPaper:byId(changingPaper), projectName:project?.name || '', landingTitle, newPaperOpen, journalOpen,
      referenceTemplate:referenceTemplateStateFor(byId(changingPaper)),quickDraft:quickDraft.landing(),quickProgress:quickDraft.progress,recentOpen,
    });
  }
  function open(paper, workspaceTab = 'collaboration') {
    resetReferenceTemplate();
    changingPaper = ''; pendingProject = ''; journalSelection = {}; journalQuery = ''; landingNotice = ''; newPaperOpen = false;
    const state = view(paper);
    Object.assign(state,{sectionId:collaborationSection(paper),workspaceTab,mode:'chat',ideaPreview:false,drawerOpen:false});
    Object.assign(state.paperPanel,{open:false,editing:false});
    options.go(ROUTE + '/' + paper.id);
  }
  function openForProject(id) {
    const paper = papers().filter(paper => paper.academic && paper.projectId === id && !paper.deleted)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (paper) open(paper);
    else {
      resetReferenceTemplate();
      changingPaper = ''; pendingProject = id; journalSelection = {}; journalQuery = ''; landingNotice = '';
      landingTitle = null; newPaperOpen = false; journalOpen = false;
      options.go(ROUTE);
    }
  }
  function createPaper(template, title, referenceTemplate) {
    const project = options.getProjects().find(item => item.id === pendingProject);
    const topic = title?.trim() || project?.name || '';
    const paper = createWritingProject({
      title:topic || '未命名论文', topic, projectId:project?.id || '',
      journal:template.id === 'generic' ? '' : template.name,
      language:template.language || '中文', academic:{template,referenceTemplate},
    });
    papers().unshift(paper);
    persist();
    open(paper);
  }
  function updateAcademicStart(form) {
    if (form?.id !== 'academic-start-form') return;
    const {title, journalTemplateId, customJournal, customRequirements} = valuesOf(form);
    const template = findJournalTemplate(journalTemplateId);
    const selected = !!template && template.id !== 'generic';
    const summary = form.querySelector('#academic-selected-journal');
    const submit = form.querySelector('#academic-start-submit');
    summary.textContent = selected ? (template.id === 'custom' ? customJournal?.trim() || template.name : template.name) : '';
    summary.hidden = !selected;
    const completeCustom = template?.id !== 'custom' || !!(customJournal?.trim() && customRequirements?.trim());
    submit.disabled = !title?.trim() || !selected || !completeCustom || !form.matches(':valid');
  }
  function scheduleJournalReveal(event) {
    const title = event.target;
    if (title.id !== 'academic-start-title') return;
    clearTimeout(journalRevealTimer);
    if (event.isComposing || !title.value.trim()) return;
    const picker = title.form?.querySelector('#academic-optional-journal');
    if (!picker || picker.open) return;
    journalRevealTimer = setTimeout(() => {
      if (options.getRoute() === ROUTE && title.isConnected && title.value.trim()) {
        picker.open = true;
        journalOpen = true;
      }
    }, 550);
  }
  function applyJournal(form) {
    const {title, journalTemplateId, customJournal, customGuide, customRequirements} = valuesOf(form);
    const existing = byId(changingPaper);
    if (!existing && !title?.trim()) throw Error('请先填写论文题目。');
    let template = findJournalTemplate(journalTemplateId);
    if (!template || (!existing && template.id === 'generic')) throw Error('请先选择目标期刊。');
    if (template.id === 'custom') {
      const name = customJournal?.trim(), requirements = customRequirements?.trim();
      if (!name || !requirements) throw Error('请填写目标期刊和已核对的投稿要求。');
      let guideUrl = customGuide?.trim() || '';
      if (guideUrl) {
        try {
          const parsed = new URL(guideUrl);
          if (!['http:','https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw Error();
          guideUrl = parsed.href;
        } catch {
          throw Error('请填写有效的 http 或 https 投稿指南地址。');
        }
      }
      template = {...template, name, guideUrl, requirements};
    }
    const referenceTemplate = selectedReferenceTemplate(existing);
    const journal = template.id === 'generic' ? '' : template.name;
    if (existing) {
      updateWritingProject(existing, {journal, academic:{template,referenceTemplate}});
      persist();
      open(existing);
      return;
    }
    createPaper(template,title,referenceTemplate);
  }
  function flushPaperMetadata() {
    if (!metadataTimer) return false;
    clearTimeout(metadataTimer);
    metadataTimer = null;
    const paper = rendered?.paperId && byId(rendered.paperId);
    const form = document.getElementById('academic-paper-form');
    if (!paper || !form) return false;
    const {title, authors, affiliation, team, question, plan, methods, notes, projectId, language} = valuesOf(form);
    const topic = title.trim();
    const revision = paper.revision;
    updateWritingProject(paper, {
      title:topic || '未命名论文', topic, ...(projectId !== undefined && {projectId}),
      ...(language !== undefined && {language}), brief:{question, methods, notes},
      academic:{authors, affiliation, team, design:plan},
    });
    const state = view(paper), changed = paper.revision !== revision;
    if (changed) state.checks = null;
    if (changed || state.metadataSaveFailed) state.metadataSaveFailed = !persist();
    return changed;
  }
  function schedulePaperMetadata(event) {
    if (event.target.form?.id !== 'academic-paper-form' || event.isComposing) return;
    clearTimeout(metadataTimer);
    metadataTimer = setTimeout(() => {
      try { if (flushPaperMetadata()) paint(); }
      catch (error) { fail(error); }
    }, 450);
  }
  function modelConnection() {
    const model = options.getModel(), apiKey = options.getKey(model?.id);
    return options.modelReady() && model && apiKey ? {model, apiKey} : null;
  }
  function requireModel(paper) {
    const connection = modelConnection();
    if (connection) return connection;
    if (options.modelReady()) options.configureModel();
    else notify(paper, '模型配置尚未加载，请稍后重试。');
    return null;
  }
  function conversation(paper, id) {
    return paper.academic.conversations[id] || [];
  }
  function appendMessage(paper, id, role, text, kind, attachments = [], desktopTools = []) {
    const messages = [...conversation(paper, id), {id:crypto.randomUUID(), role, text, ...(desktopTools.length && {desktopTools}), ...(kind && {kind}),
      ...(attachments.length && {attachments})}].slice(-30);
    while (messages.length > 1 && messages.reduce((total, message) => total + message.text.length, 0) > 230_000) messages.shift();
    const revision = paper.revision;
    const sent = new Set(attachments.map(file => file.id));
    updateWritingProject(paper, {academic:{conversations:{[id]:messages}, lastConversationSection:id, ...(sent.size && {
      pendingChatAttachmentIds:paper.academic.pendingChatAttachmentIds?.filter(fileId => !sent.has(fileId)) || [],
    })}});
    retainContextRequests(paper, revision);
  }
  async function write(paper, ids, connection, {instruction = '', resume = false, supplement = false, warningRevision = null} = {}) {
    if (activeBatch(paper)) return;
    beforeRender();
    const state = view(paper), controller = new AbortController();
    const job = {controller, stage:'', warningRevision};
    const outgoing = warningRevision?.message;
    const priorTurns = outgoing ? conversation(paper, ids[0]) : null;
    const priorTurn = priorTurns?.at(-1);
    const retryingWarning = !!warningRevision && priorTurn?.role === 'user' && priorTurn.text === outgoing;
    const chatHistory = retryingWarning ? priorTurns.slice(0,-1) : priorTurns;
    if (outgoing && !retryingWarning) appendMessage(paper, ids[0], 'user', outgoing);
    state.notice = '';
    state.checks = null;
    state.scrollLatest = true;
    jobs.set(paper.id, job);
    persist();
    let runningSection;
    try {
      for (const id of ids) {
        controller.signal.throwIfAborted();
        runningSection = id;
        job.stage = '正在撰写'+chapterName(paper, id)+'…';
        const section = paper.sections[id];
        const mode = resume ? 'continue' : warningRevision || section.text ? 'revise' : 'draft';
        const plan = {mode,instruction,conversation:chatHistory || conversation(paper, id)};
        if (warningRevision) plan.candidateToRevise = warningRevision.original.candidate;
        job.current = {id,model:connection.model,preview:resume ? {
          ...plan, instruction:section.candidateInstruction || plan.instruction, prefix:section.candidate,
        } : plan};
        state.contextRequests.delete(id);
        paint({captured:true});
        const text = await runWritingSection(paper,id,{
          ...connection, ...plan, ...(instruction && {request:options.foregroundRequest?.(paper,connection.model,undefined,paperTaskActivity(paper,'section:'+id,persist))}),signal:controller.signal,
          onRequest:payload => recordContextRequest(paper,job,id,payload),
          onUpdate:queuePersist,
        });
        appendMessage(paper, id, 'assistant', text);
        if (warningRevision) state.reviews.delete(id);
        persist();
        beforeRender();
      }
      if (supplement) {
        const revision = paper.revision;
        updateWritingProject(paper, {academic:{resultsPending:false}});
        retainContextRequests(paper, revision);
      }
      state.notice = supplement ? (hasSectionPlan(paper) ? '补写完成，可在对应章节查看建议稿。' : '补写完成，可在结果、结论和摘要查看建议稿。') :
        ids.length === 1 ? chapterName(paper, ids[0])+'建议稿已生成，核对后可采纳。' : '初稿已生成，可在对应章节查看并采纳。';
    } catch (error) {
      const detail = paper.sections[runningSection]?.error || messageText(error).split(connection.apiKey).join('[密钥已隐藏]');
      const restored = warningRevision && restoreWarningDraft(paper,warningRevision);
      state.notice = error?.name === 'AbortError' ?
        restored ? '已停止修订，原建议稿和补充文字已保留。' : '已暂停，生成进度已保留。' : detail;
    } finally {
      jobs.delete(paper.id);
      state.scrollLatest = true;
      persist();
      paint();
    }
  }
  function restoreWarningDraft(paper, revision) {
    const section = paper.sections[revision.id];
    if (byId(paper.id) !== paper || section.revision !== revision.sectionRevision ||
        section.candidateStale || section.candidateBasis !== revision.original.candidateBasis) return false;
    Object.assign(section, revision.original);
    return true;
  }
  async function reviseWarning(paper, form) {
    beforeRender();
    const {sectionId} = view(paper), section = paper.sections[sectionId];
    const review = reviewState(paper, sectionId);
    const values = valuesOf(form);
    const index = Number(values.warningIndex), text = String(values.supplement || '').trim();
    const warning = section.candidateWarnings?.[index];
    if (!complete(section) || !warning || index !== review.activeWarningIndex || review.ignoredWarningIndices.includes(index)) {
      throw Error('当前建议稿或提醒已变更，请重新选择要补充的提醒。');
    }
    if (!text) throw Error('请填写要补充的资料或段落。');
    if (text.length > 10_000) throw Error('补充文字最多 1 万字符。');
    const connection = requireModel(paper);
    if (!connection) return;
    const message = '补充「'+warning.slice(0,1_000)+'」\n'+text;
    const instruction = '请根据下列用户补充内容修订本章原建议稿，仅修改相关部分，返回完整章节。不要把待核实的资料写成已完成的实验或结论。\n'+message;
    const original = {};
    for (const key of ['candidate','candidateComplete','candidateStale','candidateBasis','candidateInstruction',
      'candidateWarnings','candidateSourceIds','error']) original[key] = section[key];
    await write(paper,[sectionId],connection,{
      instruction, warningRevision:{id:sectionId,sectionRevision:section.revision,original,message},
    });
  }
  function resultKey(paper) {
    return JSON.stringify([paper.brief.results, paper.academic.template]);
  }
  function supplement(paper, connection) {
    if (activeBatch(paper) || !hasResults(paper)) return;
    const left = resultSections(paper).filter(id => {
      const section = paper.sections[id];
      return !complete(section) && (!section.text.trim() || section.stale);
    });
    view(paper).attempted = resultKey(paper);
    return write(paper, left, connection, {instruction:RESULT_INSTRUCTION, supplement:true});
  }
  function schedulePending(paper) {
    const state = view(paper);
    // Wait for credentials without automatically repeating a failed request.
    if (!paper.academic.resultsPending || !hasResults(paper) || state.queued ||
        state.attempted === resultKey(paper) || activeBatch(paper) || !modelConnection()) return;
    state.queued = true;
    queueMicrotask(() => {
      state.queued = false;
      const connection = modelConnection();
      if (current() === paper && connection && paper.academic.resultsPending &&
          state.attempted !== resultKey(paper)) void supplement(paper, connection);
    });
  }
  function saveResults(paper, form) {
    const rows = readRows(form).filter(row => Object.values(row).some(Boolean));
    if (rows.length > MAX_ROWS) throw Error('最多保存 100 条实验结果。');
    if (rows.some(row => !row.metric || !row.value)) {
      throw Error('请填写每条实验结果的指标和数值或观察结果，或删除空缺行。');
    }
    const changed = JSON.stringify(rows) !== JSON.stringify(paper.academic.resultRows);
    if (!changed && !paper.academic.resultsPending) {
      notify(paper, '实验结果已保存，当前数据未变更。');
      return;
    }
    beforeRender();
    const state = view(paper);
    updateWritingProject(paper, {academic:{resultRows:rows, resultsPending:rows.length > 0}});
    state.checks = null;
    state.dataRows = null;
    if (!persist()) {
      state.attempted = resultKey(paper);
      notify(paper, '浏览器无法保存实验数据，请保留原始数据后重试。');
    } else {
      state.attempted = '';
      state.notice = !rows.length ? '已清空实验结果。相关章节需重新核对。' :
        modelConnection() ? '实验数据已保存，正在准备补写。' : '实验数据已保存，模型可用后将自动补写。';
    }
    paint({captured:true});
  }
  function saveConversationResponse(paper, chatId, text, {sectionId, apply, instruction, supplementalSources, desktopTools=[]}) {
    const previous = {sections:structuredClone(paper.sections),academic:structuredClone(paper.academic),
      sources:paper.sources,revision:paper.revision,updatedAt:paper.updatedAt};
    try {
      if (supplementalSources.length) {
        const sources = new Map(supplementalSources.map(source => [source.id,source]));
        const cited = new Set(writingCitations(text).filter(({sourceId,quote}) =>
          sources.has(sourceId) && locateCitationEvidence(sources.get(sourceId),quote).status === 'located').map(({sourceId}) => sourceId));
        if (cited.size) setWritingSources(paper,mergeWritingLiteratureSources(paper,supplementalSources.filter(({id}) => cited.has(id))));
      }
      if (!sectionId) appendMessage(paper,chatId,'assistant',text,'chat',[],desktopTools);
      else if (apply) {
        const chapter = chapterName(paper,sectionId);
        const restore = paper.sections[sectionId].text.trim() ? '可在「章节版本」恢复修改前的正文。' : '';
        reviseWritingSection(paper,sectionId,text,{reason:'AI 对话修改'});
        appendMessage(paper,chatId,'assistant',`已更新「${chapter}」正文。${restore}`,'edit',[],desktopTools);
      } else {
        stageWritingCandidate(paper,sectionId,text,{instruction});
        appendMessage(paper,chatId,'assistant',text,undefined,[],desktopTools);
      }
      if (!persist()) throw Error('浏览器无法保存这次 AI 回复，请释放存储空间后重试。');
    } catch (error) {
      Object.assign(paper,previous);
      throw error;
    }
  }
  async function send(paper, form) {
    const state = view(paper), composerId = state.sectionId;
    const instruction = String(new FormData(form).get('instruction') || '').trim();
    if (!instruction) return;
    if (instruction.length > 20_000) throw Error('单条写作要求最多 2 万字符。');
    const panel = visiblePaperPanel(state), visibleId = panel?.sectionId || composerId;
    const intent = academicChatIntent(instruction,visibleId,paper.academic.sectionPlan);
    const connection = intent.kind === 'clarify' ? null : requireModel(paper);
    if (intent.kind !== 'clarify' && !connection) return;
    beforeRender();
    const target = intent.kind === 'edit' ? intent.sectionId : null;
    const apply = Boolean(target && state.directEditAllowed);
    const chatId = target || (intent.kind === 'chat' ? academicChatContextSection(instruction,visibleId,paper.academic.sectionPlan) : composerId);
    const attachments = intent.kind === 'clarify' ? [] : pendingChatAttachments(paper);
    const plan = {instruction,conversation:conversation(paper,composerId),attachmentIds:attachments.map(file => file.id)};
    const basis = target ? academicDirectEditBasis(paper,target) : null;
    appendMessage(paper,chatId,'user',instruction,undefined,attachments);
    state.sectionDrafts.delete(composerId);
    state.draftSelections.delete(composerId);
    state.sectionId = chatId;
    if (panel && panel.sectionId !== chatId) {
      Object.assign(panel,{sectionId:chatId,tab:'draft',editing:false,scroll:0});
      savePaperPanel(paper,panel);
    }
    state.notice = '';
    state.scrollLatest = true;
    if (intent.kind === 'clarify') {
      appendMessage(paper,chatId,'assistant',hasSectionPlan(paper) ?
        `请明确要修改的一个章节，例如「把这段内容加到${chapterName(paper,chatId)}」。` :
        '请明确要修改的一个章节，例如「把这段内容加到摘要」。','chat');
      persist();
      paint({captured:true});
      return;
    }
    const controller = new AbortController();
    const stage = apply ? `正在修改${chapterName(paper,target)}…` : target ? `正在起草${chapterName(paper,target)}的修订建议…` : 'AI 正在回复…';
    const pendingId=crypto.randomUUID();
    const job = {controller,stage,kind:apply ? 'direct-edit' : 'chat',pendingId,replyText:'',current:{id:chatId,model:connection.model}};
    state.contextRequests.delete(chatId);
    jobs.set(paper.id,job);
    const replyScroller = () => current() === paper && state.sectionId === chatId ? document.getElementById('academic-chat-scroll') : null;
    let replyFrame;
    const showReplyText = text => {
      if (controller.signal.aborted || jobs.get(paper.id) !== job) return;
      job.replyText = text;
      if (replyFrame !== undefined || !text.trim()) return;
      replyFrame = requestAnimationFrame(() => {
        replyFrame = undefined;
        const scroller = replyScroller();
        const reply = scroller?.querySelector('#academic-live-reply');
        if (!reply || controller.signal.aborted) return;
        const follow = nearChatBottom(scroller);
        reply.innerHTML = academicChatReplyMarkup(job.replyText);
        if (follow) scroller.scrollTop = scroller.scrollHeight;
      });
    };
    let applied=false, replyId='', complete=false;
    const tools={desktopTools:[]};
    function trackTool(tool){
      if(byId(paper.id)!==paper)return;
      recordDesktopTool(tools,tool);
      const messages=conversation(paper,chatId);
      let message=messages.find(item=>item.id===(replyId||pendingId));
      if(!message&&!complete){
        message={id:pendingId,role:'assistant',kind:'chat',text:'',desktopTools:[]};
        messages.push(message);
      }
      if(!message)return;
      message.desktopTools=tools.desktopTools;
      persist();
      if(current()===paper){
        const scroller=replyScroller();
        const follow=scroller&&nearChatBottom(scroller);
        paint();
        const updatedScroller=follow&&replyScroller();
        if(updatedScroller)updatedScroller.scrollTop=updatedScroller.scrollHeight;
      }
    }
    function detachPending(){
      const messages=conversation(paper,chatId);
      const index=messages.findIndex(item=>item.id===pendingId);
      if(index>=0)messages.splice(index,1);
    }
    try {
      persist();
      paint({captured:true});
      const desktopTools=tools.desktopTools;
      const request={...connection,...plan,signal:controller.signal,
        request:desktopRequest({projectId:options.desktopScope?.(paper),model:connection.model,userIntent:instruction,conversationId:'academic:'+paper.id+':'+chatId,onTool:trackTool}),onRequest:payload=>recordContextRequest(paper,job,chatId,payload)};
      let modelPaper = paper;
      let supplementalSources = [];
      if (literatureHelpsWriting(instruction,Boolean(target))) {
        modelPaper = structuredClone(paper);
        try {
          const {sources} = await collectAcademicLiterature(modelPaper,{
            ...connection,signal:controller.signal,instruction,
            onProgress:phase => {
              if (controller.signal.aborted || jobs.get(paper.id) !== job) return;
              job.stage = phase === 'downloading' ? '正在读取可获取的文献…' : '正在查找相关文献…';
              if (current() === paper) paint({captured:true});
            },
          });
          const existing = new Set(modelPaper.sources.map(({id}) => id));
          modelPaper.sources = mergeWritingLiteratureSources(modelPaper,sources);
          supplementalSources = modelPaper.sources.filter(({id}) => !existing.has(id));
        } catch (error) {
          controller.signal.throwIfAborted();
          if (error?.name === 'AbortError') throw error;
          // A failed lookup should still permit writing from the paper and its existing sources.
        }
        controller.signal.throwIfAborted();
        if (byId(paper.id) !== paper) return;
        job.stage = stage;
      }
      const messagePlan = {...plan,model:connection.model};
      job.current.messages = target ? buildAcademicDirectEditMessages(modelPaper,target,messagePlan) :
        buildAcademicWritingChatMessages(modelPaper,chatId,messagePlan);
      if (current() === paper) paint({captured:true});
      if (target) {
        const result = await requestAcademicDirectEdit(modelPaper,target,request);
        controller.signal.throwIfAborted();
        if (byId(paper.id) !== paper) return;
        if (apply && !state.directEditAllowed) throw Error(globalThis.window?.yanjiDesktop?'直接编辑论文正文已关闭，本次正文未更新。':'完全访问已关闭，本次正文未更新。');
        if (current() === paper) beforeRender();
        if (academicDirectEditBasis(paper,target) !== basis) throw Error('生成期间正文或资料发生了变化，请根据最新内容重新发送修改指令。');
        detachPending();
        if (result.reason || result.text.trim() === paper.sections[target].text.trim()) {
          appendMessage(paper,chatId,'assistant',result.reason || `「${chapterName(paper,target)}」正文没有变化。`,'chat',[],desktopTools);
          persist();
        } else {
          saveConversationResponse(paper,chatId,result.text,{sectionId:target,apply,instruction,supplementalSources,desktopTools});
          state.checks = null;
          applied = apply;
        }
      } else {
        const reply = await requestAcademicWritingChat(modelPaper,chatId,{...request,onText:showReplyText});
        controller.signal.throwIfAborted();
        if (byId(paper.id) !== paper) return;
        detachPending();
        saveConversationResponse(paper,chatId,reply,{supplementalSources,desktopTools});
      }
      replyId=conversation(paper,chatId).at(-1)?.id||'';
      complete=true;
    } catch (error) {
      state.notice = controller.signal.aborted || error?.name === 'AbortError'
        ? target ? '已停止修改，现有正文已保留。' : '已停止回复。'
        : messageText(error).split(connection.apiKey).join('[密钥已隐藏]');
      if(tools.desktopTools.length && byId(paper.id)===paper){
        detachPending();
        appendMessage(paper,chatId,'assistant',state.notice,'chat',[],tools.desktopTools);
        replyId=conversation(paper,chatId).at(-1)?.id||'';
        complete=true;
        persist();
      }
    } finally {
      if (replyFrame !== undefined) cancelAnimationFrame(replyFrame);
      const scroller = !target && replyScroller();
      const followReply = scroller && nearChatBottom(scroller);
      jobs.delete(paper.id);
      state.scrollLatest = Boolean(target);
      if (applied) updatePaperPanel(paper,{open:true,sectionId:target,tab:'changes',editing:false,scroll:0});
      else if (current() === paper) {
        paint();
        const updatedScroller = followReply && replyScroller();
        if (updatedScroller) updatedScroller.scrollTop = updatedScroller.scrollHeight;
      }
    }
  }
  function showIdea(paper, {fromTopbar = false} = {}) {
    if (hasSectionPlan(paper)) return;
    const state = view(paper);
    state.workspaceTab = 'collaboration';
    if (fromTopbar && !state.ideaPreview) state.ideaScroll = 0;
    state.ideaPreview = true;
    state.mode = 'text';
    state.focus = '';
    if (document.querySelector('.academic-editor')?.clientWidth <= 690) state.drawerOpen = false;
    else if (fromTopbar) state.drawerOpen = true;
    paint({captured:true});
    document.getElementById('academic-idea-preview')?.focus({preventScroll:true});
  }

  function openIdeaEdit(paper, index) {
    const state = view(paper), draft = paper.academic.ideaDraft;
    const idea = draft?.ideas?.[index];
    if (state.ideaEdit || !Number.isSafeInteger(index) || !idea || !academicIdeaOptionsAreCurrent(paper)) return;
    state.ideaEdit = {index, original:JSON.stringify(idea), values:{...idea}, error:''};
    state.focus = '';
    paint({captured:true});
    document.getElementById('academic-edit-idea-title')?.focus();
  }

  function closeIdeaEdit(paper) {
    const state = view(paper), index = state.ideaEdit?.index;
    if (index === undefined) return;
    state.ideaEdit = null;
    state.focus = '';
    paint({captured:true});
    document.querySelector(`[data-academic-action="edit-idea"][data-idea-index="${index}"]`)?.focus();
  }

  function saveIdeaEdit(paper, form) {
    beforeRender();
    const state = view(paper), edit = state.ideaEdit;
    if (!edit || edit.index !== Number(form.dataset.ideaIndex)) return;
    try {
      if (JSON.stringify(paper.academic.ideaDraft?.ideas?.[edit.index]) !== edit.original) {
        throw Error('当前方向已更新，请关闭编辑后重新打开。');
      }
      editAcademicIdeaOption(paper,edit.index,edit.values);
    } catch (error) {
      edit.error = messageText(error);
      paint({captured:true});
      return;
    }
    notify(paper, persist() ? '研究方向已保存，可按修改后的方向起草。' : '方向已修改，浏览器保存失败，请及时导出备份。');
    closeIdeaEdit(paper);
  }

  async function generateIdea(paper, {ideaIndex = null, planOnly = false, refreshIdeas = false, resume = false} = {}) {
    if (hasSectionPlan(paper)) return;
    const state = view(paper);
    if (state.ideaEdit) {
      notify(paper, '请先保存或取消对研究方向的编辑。');
      showIdea(paper);
      document.getElementById('academic-edit-idea-title')?.focus();
      return;
    }
    if (!paper.topic.trim() || paper.title === '未命名论文') {
      state.drawerOpen = true;
      notify(paper, '请先填写论文题目。');
      paint({captured:true});
      document.getElementById('academic-paper-title')?.focus();
      return;
    }
    const connection = requireModel(paper);
    if (!connection) return;
    const controller = new AbortController();
    const stage = resume ? '正在继续生成剩余章节…' : refreshIdeas ? '正在构思新一批研究方向…' : planOnly ? '正在构思研究方向…' :
      ideaIndex === null ? '正在生成研究方向与初稿…' : '正在按所选方向起草…';
    const job = {controller,kind:'idea',stage,planOnly,refreshIdeas,ideaIndex,writesDraft:!planOnly && !refreshIdeas,
      checkpoint:resume ? paper.academic.ideaDraft : null, activeSection:null, saved:true};
    jobs.set(paper.id, job);
    state.notice = '';
    state.ideaScroll = 0;
    showIdea(paper);
    if (refreshIdeas) document.getElementById('academic-idea-refresh')?.focus({preventScroll:true});
    try {
      const draft = await requestAcademicIdeaDraft(paper, {...connection,request:options.foregroundRequest?.(paper,connection.model,undefined,paperTaskActivity(paper,'idea',persist)),ideaIndex,planOnly,refreshIdeas,resume,signal:controller.signal,
        ...(job.writesDraft && {researchLiterature:(project,settings) => collectAcademicLiterature(project,{
          ...connection,...settings,onProgress:phase => {
            if (controller.signal.aborted || jobs.get(paper.id) !== job) return;
            job.stage = phase === 'downloading' ? '正在读取可获取的文献…' : '正在查找相关文献…';
            if (current() === paper) paint();
          },
        })}),
        onProgress:({draft:checkpoint,activeSection}) => {
          if (controller.signal.aborted || jobs.get(paper.id) !== job || byId(paper.id) !== paper) return;
          if (checkpoint) {
            if (current() === paper) flushPaperMetadata();
            if (!academicIdeaIsCurrent(paper,checkpoint)) return;
            updateWritingProject(paper, {academic:{ideaDraft:checkpoint}});
            job.checkpoint = paper.academic.ideaDraft;
            job.saved = persist();
          }
          job.activeSection = activeSection;
          job.stage = activeSection ? '正在撰写'+chapterName(paper,activeSection)+'…' : job.checkpoint ? '正在接收初稿…' : stage;
          if (current() === paper) paint();
        }});
      controller.signal.throwIfAborted();
      if (byId(paper.id) !== paper) return;
      if (current() === paper) flushPaperMetadata();
      const isCurrent = refreshIdeas ? academicIdeaOptionsAreCurrent : academicIdeaIsCurrent;
      if (!isCurrent(paper, draft)) {
        state.notice = '生成期间论文资料已更新，请重新生成。';
        return;
      }
      updateWritingProject(paper, {academic:{ideaDraft:draft}});
      const success = refreshIdeas ? '已换一批研究方向，选定后可重新起草。' :
        planOnly ? '研究方向已生成，请选择一个方向起草。' : 'Idea 初稿已生成，请核对后采纳。';
      state.notice = persist() ? success : '浏览器保存失败，请及时导出备份。';
    } catch (error) {
      const stopped = controller.signal.aborted || error?.name === 'AbortError';
      state.notice = stopped ? (job.writesDraft ? '已停止生成 Idea 初稿。' : '') :
        messageText(error).split(connection.apiKey).join('[密钥已隐藏]');
      if (job.checkpoint) state.notice += job.saved ? '已保留完成的章节。' : '浏览器保存失败，请及时导出备份。';
    } finally {
      jobs.delete(paper.id);
      if (current() === paper) paint();
    }
  }

  function closeIdeaAdoption() {
    ideaAdoption = null;
    options.closeModal();
  }

  function updatePaperPanel(paper, change, focusSelector) {
    const state = view(paper);
    Object.assign(state.paperPanel, change);
    if (change.open) {
      state.ideaPreview = false;
      state.mode = 'chat';
      state.drawerOpen = false;
    }
    if ((change.open || change.sectionId) && visiblePaperPanel(state)) state.sectionId = state.paperPanel.sectionId;
    state.focus = '';
    savePaperPanel(paper, state.paperPanel);
    if (current() !== paper) return;
    paint({captured:true});
    if (focusSelector) document.querySelector(focusSelector)?.focus({preventScroll:true});
  }

  async function selectPaperPreviewLanguage(paper, sectionId, targetLanguage) {
    if (targetLanguage !== '中文' && targetLanguage !== 'English') return;
    const state = view(paper), sourceText = paper.sections[sectionId].text;
    if (!sourceText.trim()) return;
    const {sourceLanguage,translation,translating} = paperPreview(paper,sectionId);
    if (targetLanguage === sourceLanguage) {
      if (translating) jobs.get(paper.id).controller.abort();
      else if (translation?.selected || translation?.error) {
        translation.selected = false;
        translation.error = '';
        paint({captured:true});
      }
      return;
    }
    if (translation?.text) {
      if (!translation.selected) {
        translation.selected = true;
        paint({captured:true});
      }
      return;
    }
    if (activeBatch(paper)) return;
    const connection = requireModel(paper);
    if (!connection) return;
    const controller = new AbortController();
    const job = {controller,kind:'paper-translation',sectionId,sourceText,targetLanguage};
    const result = {sourceText,targetLanguage,text:'',selected:false,error:''};
    state.paperTranslations.set(sectionId,result);
    jobs.set(paper.id,job);
    paint({captured:true});
    try {
      const text = await requestAcademicPreviewTranslation({
        text:sourceText,targetLanguage,...connection,signal:controller.signal,
      });
      controller.signal.throwIfAborted();
      if (byId(paper.id) === paper && paper.sections[sectionId].text === sourceText) {
        result.text = text;
        result.selected = true;
      }
    } catch (error) {
      if (!controller.signal.aborted) result.error = messageText(error).split(connection.apiKey).join('[密钥已隐藏]');
    } finally {
      jobs.delete(paper.id);
      if (current() === paper) paint();
    }
  }

  function adoptIdea(paper, selectedIds) {
    const state = view(paper);
    const adopted = adoptAcademicIdeaDraft(paper, {selectedIds});
    if (!adopted.length) throw Error('当前没有可采纳的新正文。');
    if (ideaAdoption) closeIdeaAdoption();
    if (state.paragraphReview?.scope === 'idea' && adopted.includes(state.paragraphReview.sectionId)) state.paragraphReview = null;
    state.checks = null;
    if (persist()) {
      state.notice = '';
      options.toast('已采纳 '+adopted.length+' 个章节。');
    } else notify(paper, '已采纳初稿，但浏览器保存失败，请立即导出备份。');
    const sectionId = adopted.includes('abstract') ? 'abstract' : adopted[0];
    updatePaperPanel(paper,{open:true,sectionId,tab:'draft',editing:false,scroll:0},'#academic-paper-panel-draft-tab');
  }

  function beginIdeaAdoption(paper) {
    if (view(paper).ideaEdit) return;
    const chapters = academicIdeaAdoptionOptions(paper);
    if (!chapters.length) return;
    if (!chapters.some(({currentText}) => currentText.trim())) return adoptIdea(paper, chapters.map(({id}) => id));
    ideaAdoption = {paperId:paper.id, revision:paper.revision, draft:paper.academic.ideaDraft};
    options.modal('选择要采纳的章节','勾选已有正文的章节会用新初稿替换，原文可在「章节版本」中恢复。',
      'document',ideaAdoptionReviewMarkup(paper,chapters),'',true,{preventFocusScroll:true});
  }

  function confirmIdeaAdoption(paper, form) {
    beforeRender();
    if (!ideaAdoption || ideaAdoption.paperId !== paper.id || ideaAdoption.revision !== paper.revision ||
        ideaAdoption.draft !== paper.academic.ideaDraft) {
      closeIdeaAdoption();
      throw Error('正文或初稿已更新，请重新打开对照后再采纳。');
    }
    const selectedIds = new FormData(form).getAll('sectionId');
    if (selectedIds.length) adoptIdea(paper, selectedIds);
  }

  function paragraphReviewChapter(paper, scope, sectionId) {
    const draft = paper.academic.ideaDraft;
    if (scope === 'idea') return draft && !draft.adopted && !draft.adoptedSectionIds?.includes(sectionId) && academicIdeaIsCurrent(paper) ?
      draft.chapters.find(chapter => chapter.id === sectionId) : null;
    return scope === 'section' ? paper.sections[sectionId] : null;
  }

  function showParagraphReview(paper) {
    if (current() !== paper) return;
    paint({captured:true});
    const panel = document.getElementById('academic-paragraph-review');
    panel?.scrollIntoView({block:'nearest'});
    panel?.focus({preventScroll:true});
  }

  function openParagraphReview(paper, element) {
    const {scope, section:sectionId, offset, revision} = element.dataset;
    const chapter = paragraphReviewChapter(paper,scope,sectionId);
    if (scope === 'section' && chapter?.revision !== Number(revision)) throw Error('当前段落已更新，请从正文重新选择缺项。');
    const task = chapter && paragraphSupplements(chapter.text).find(item => item.offset === Number(offset));
    if (!task) throw Error('这个缺项已更新，请从当前正文重新选择。');
    const state = view(paper);
    state.paragraphReview = {scope,sectionId,task,base:chapter.text,revision:paper.revision,input:'',sourceId:'',file:null,proposal:null,error:''};
    showParagraphReview(paper);
    if (scope === 'section') document.getElementById('academic-section-text')?.setSelectionRange(task.offset,task.offset + task.marker.length);
  }

  async function copyParagraphRequirement(element) {
    requirementPreview.open(element,{pinned:true});
    try {
      await navigator.clipboard.writeText(element.dataset.requirement);
      options.toast('已复制缺项说明。');
    } catch {
      const text = document.getElementById('academic-paragraph-requirement-text');
      const selection = document.getSelection();
      if (requirementPreview.trigger() !== element || !text || !selection) {
        options.toast('无法复制，请重试。');
        return;
      }
      const range = document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
      options.toast('已选中缺项说明，可手动复制。');
    }
  }

  async function paragraphSupplementSource(paper, review, signal) {
    if (review.file && review.sourceId) throw Error('请只选择一份来源：已有材料或上传文件。');
    if (review.file) {
      const parsed = await parseAttachment(review.file,{signal});
      if (!parsed.text?.trim()) throw Error(parsed.warnings?.[0] || '文件中没有可核对的正文。');
      return {id:'S'+crypto.randomUUID(),title:review.file.name,text:parsed.text,locator:review.file.name,
        kind:'attachment',url:'',...sourcePdfMapping(parsed)};
    }
    if (!review.sourceId) return null;
    const linked = paper.sources.find(source => source.id === review.sourceId);
    if (linked?.text?.trim()) return linked;
    if (linked) throw Error('这份材料仅有题录，请上传或选择包含正文的材料。');
    const option = sourceOptions(paper).find(source => source.id === review.sourceId);
    if (!option) throw Error('所选材料已不可用，请重新选择。');
    if (option.experiment) {
      const record = option.experiment;
      if (!record.body?.trim()) throw Error('所选实验记录没有可核对的正文。');
      return {id:option.id,title:option.title,text:record.body,kind:'experiment',locator:'实验记录 · '+(record.date || ''),url:''};
    }
    const document = await options.readDocument(option.document.id);
    signal.throwIfAborted();
    if (!document?.text?.trim()) throw Error('所选文献没有可核对的正文，请补充全文。');
    return {id:option.id,title:document.title || option.title,text:document.text,kind:'literature',
      locator:document.filename || document.name || '资料库原文',url:document.url || '',...sourcePdfMapping(document)};
  }

  async function generateParagraphReview(paper) {
    beforeRender();
    const state = view(paper), review = state.paragraphReview;
    const chapter = review && paragraphReviewChapter(paper,review.scope,review.sectionId);
    if (!chapter || chapter.text !== review.base) throw Error('这个段落已更新，请重新选择缺项。');
    const input = review.input.trim();
    if (!input && !review.sourceId && !review.file) throw Error('请填写补充说明、选择已有材料或上传文件。');
    const connection = requireModel(paper);
    if (!connection) return;
    review.proposal = null;
    review.error = '';
    review.revision = paper.revision;
    const controller = new AbortController();
    jobs.set(paper.id,{controller,kind:'paragraph',stage:'正在准备段落修订…'});
    showParagraphReview(paper);
    try {
      const source = await paragraphSupplementSource(paper,review,controller.signal);
      controller.signal.throwIfAborted();
      const proposal = await requestParagraphSupplement({task:review.task,title:paper.title,language:paper.language,
        chapter:chapterName(paper,review.sectionId),input,source,...connection,request:options.foregroundRequest?.(paper,connection.model,undefined,paperTaskActivity(paper,'paragraph:'+review.sectionId,persist),input),signal:controller.signal});
      if (byId(paper.id) !== paper || state.paragraphReview !== review || paper.revision !== review.revision) {
        throw Error('正文或材料已更新，请核对后重新生成修订。');
      }
      review.proposal = proposal;
      review.submitted = {input:review.input,sourceId:review.sourceId,file:review.file};
    } catch (error) {
      review.error = controller.signal.aborted ? '已停止补写。' : messageText(error).split(connection.apiKey).join('[密钥已隐藏]');
    } finally {
      jobs.delete(paper.id);
      showParagraphReview(paper);
    }
  }

  function confirmParagraphReview(paper) {
    const state = view(paper), review = state.paragraphReview;
    if (!review?.proposal) return;
    if (review.input !== review.submitted.input || review.sourceId !== review.submitted.sourceId || review.file !== review.submitted.file) {
      throw Error('补充材料已更改，请重新生成对照后确认。');
    }
    applyParagraphSupplement(paper,review);
    state.paragraphReview = null;
    state.checks = null;
    state.focus = '';
    notify(paper,persist() ? '已写回选中的段落。' : '段落已修改，但浏览器保存失败，请立即导出备份。');
    paint({captured:true});
    if (review.scope === 'section') {
      const editor = document.getElementById('academic-section-text');
      if (editor) {
        editor.focus({preventScroll:true});
        editor.setSelectionRange(review.task.start,review.task.start + review.proposal.paragraph.length);
      } else document.getElementById('academic-paper-panel-draft-tab')?.focus({preventScroll:true});
    }
  }

  async function attachSources(paper, files = []) {
    if (activeBatch(paper)) return;
    beforeRender();
    const state = view(paper);
    const selected = files.length ? [] : sourceOptions(paper).filter(source => source.selected);
    const fileTasks = files.map(file => ({file,id:'S'+crypto.randomUUID()}));
    for (const {file,id} of fileTasks) state.attachmentTasks.set(id, {id,filename:file.name,status:'parsing'});
    const controller = new AbortController();
    jobs.set(paper.id,{controller, stage:'正在读取材料…'});
    paint({captured:true});
    const failures = [];
    let added = 0;
    async function add(title, read, attachmentId) {
      controller.signal.throwIfAborted();
      try {
        const source = await read();
        controller.signal.throwIfAborted();
        if (!source.text?.trim() && source.kind !== 'literature') throw Error('没有可提取的正文，请先补充全文。');
        setWritingSources(paper, [...paper.sources.filter(item => item.id !== source.id), source]);
        if (attachmentId) {
          updateWritingProject(paper, {academic:{
            pendingChatAttachmentIds:[...(paper.academic.pendingChatAttachmentIds || []),attachmentId],
          }});
          state.attachmentTasks.delete(attachmentId);
        }
        added++;
        persist();
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        const detail = messageText(error);
        failures.push(title+'：'+detail);
        const task = state.attachmentTasks.get(attachmentId);
        if (task) Object.assign(task,{status:'error',error:detail});
      }
      if (attachmentId && current() === paper) paint();
    }
    try {
      for (const {file,id} of fileTasks) await add(file.name,async () => {
        const parsed = await parseAttachment(file,{signal:controller.signal});
        if (!parsed.text?.trim()) {
          const warning = parsed.warnings?.find(item => /OCR|扫描|无可读|未检测到可提取文字/.test(item));
          const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
          throw Error(warning || (pdf ? 'PDF 中没有可读取的文字。扫描件请先 OCR 后重试。' : '文件中没有可读取的正文。'));
        }
        return {id, title:file.name, text:parsed.text, locator:file.name, kind:'attachment', url:'', ...sourcePdfMapping(parsed)};
      },id);
      for (const source of selected) await add(source.title,async () => {
        if (source.experiment) return {
          id:source.id, title:source.title, text:source.experiment.body || '',
          locator:'实验记录 · '+(source.experiment.date || ''), kind:'experiment', url:'',
        };
        const document = await options.readDocument(source.document.id);
        if (!document) throw Error('找不到这份资料，请刷新资料库后重试。');
        return {id:source.id, title:document.title || source.title, text:document.text || '',
          locator:document.filename || document.name || '资料库原文', kind:'literature', url:document.url || '', ...sourcePdfMapping(document)};
      });
    } catch (error) {
      if (error?.name !== 'AbortError') throw error;
      failures.push('已停止读取未完成的文件。');
    } finally {
      for (const {id} of fileTasks) {
        const task = state.attachmentTasks.get(id);
        if (task?.status === 'parsing') Object.assign(task,{status:'error',error:'读取未完成，可重新添加文件。'});
      }
      jobs.delete(paper.id);
      const detail = '已添加 '+added+' 份材料。'+failures.join('；');
      state.checks = null;
      state.notice = detail;
      if (current() === paper) {
        options.toast(detail);
        paint();
      }
    }
  }
  async function exportPaper(paper, format) {
    flush();
    const referenceTemplate = paper.academic.exportTemplate || paper.academic.referenceTemplate;
    const localLegacy = hasLocalOfficeLayout() && isLegacyOfficeTemplate(referenceTemplate?.filename);
    if (localLegacy && !referenceTemplate.layout) {
      throw Error('这份旧 Word 模板是更新前上传的。请点「导出模板」重新选原文件，再导出。');
    }
    const omitted = new Set();
    const paragraphFormats = new Map();
    const text = writingProjectText(paper,{referenceTemplate,clean:true,paragraphFormats,onEditorialNote:(_note,sectionId) => omitted.add(sectionId)});
    if (!text) throw Error(omitted.size ? '当前稿件只有写作备注或待核对的残句，请先补写正文。' : '请先采纳建议或填写正文。');
    const title = paper.title;
    const draft = omitted.size > 0 || writingSections(paper).some(({id}) => paper.sections[id].status !== 'confirmed' || paper.sections[id].stale);
    const filename = ('研迹-'+title+(draft ? '-草稿' : '')).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,120);
    const {template} = paper.academic;
    const preset = journalExportProfile(template.id,paper.journal || template.name);
    const automatic = !hasExportLayout(referenceTemplate?.layout);
    const journalName = template.id === 'custom' ? template.name : paper.journal;
    const lookup = automatic && !preset && Boolean(journalName?.trim());
    let profile = preset;
    if (lookup) {
      options.toast('正在查找同刊公开论文的版式…');
      const {findJournalSampleLayout} = await import('./academic-journal-sample.js');
      profile = await findJournalSampleLayout(journalName);
      view(paper).journalExportSample = {journalName,source:profile?.source};
    }
    const templateLayout = automatic ? profile?.layout || DEFAULT_ACADEMIC_PDF_LAYOUT : referenceTemplate.layout;
    const wordLayout = hasLocalOfficeLayout() && /\.docx?$/i.test(referenceTemplate?.filename || '') &&
      (localLegacy || templateLayout?.styles?.abstract || templateLayout?.styles?.abstractEnglish ||
        templateLayout?.numberHeadings || templateLayout?.threeLineTable || templateLayout?.superscriptCitations);
    const fields = {text,title,draft,templateLayout,paragraphFormats,includePageNumbers:referenceTemplate?.layout?.pageNumbers ?? templateLayout?.pageNumbers};
    if (automatic) Object.assign(fields,{
      documentStyle:'academic',
      academicFrontMatter:['authors','affiliation','team'].filter(role => Boolean(paper.academic[role])),
      academicHeadingLevel:referenceTemplate?.layout ? 1 : 2,
      academicAbstractHeading:paper.academic.sectionPlan?.find(section => section.role === 'abstract')?.label,
      academicHeaderRule:profile ? profile.headerRule === true : true,
      academicHeadingNumberStyle:profile?.headingNumberStyle,
      academicAbstractSpansColumns:profile?.abstractSpansColumns,
      academicFirstPageTop:profile?.firstPageTop,
    });
    if (format === 'pdf') {
      if (!automatic && wordLayout) {
        const {buildReviewDocx} = await import('./review-docx.js');
        await downloadOfficeLayoutPdf(buildReviewDocx(fields),filename+'.pdf');
      } else {
        const {downloadReplyPdf} = await import('./reply-pdf.js');
        await downloadReplyPdf({...fields,filename:filename+'.pdf'});
      }
    } else {
      const {downloadReviewDocx} = await import('./review-docx.js');
      downloadReviewDocx({...fields,filename:filename+'.docx'});
    }
    const documentName = draft ? '草稿' : '论文';
    const message = automatic && profile ? `已按 ${template.name} 的参考版式导出${documentName}。` :
      lookup ? `暂未找到可用的同刊公开样刊，已按通用学术版式导出${documentName}。` : `已导出当前${documentName}。`;
    notify(paper,message + (omitted.size ? `写作备注和未补齐的句子可在工作台核对，涉及 ${omitted.size} 个板块。` : ''));
  }
  function showExportTemplate(paper) {
    const academic = paper.academic;
    const applied = academic.exportTemplate || academic.referenceTemplate;
    options.modal('导出模板','Word 和 PDF 会优先使用在此上传的版式。','document',
      `<div id="academic-export-template-dialog" class="form-field">
        <p id="academic-export-template-current"></p>
        <p id="academic-export-template-source" hidden><a target="_blank" rel="noopener noreferrer"></a></p>
        <label for="academic-export-template-file">选择模板文件</label>
        <input id="academic-export-template-file" type="file" accept=".doc,.docx,.pdf,.md,.txt">
        <p id="academic-export-template-status" role="status"></p>
        <p id="academic-export-template-error" class="form-error" role="alert"></p>
      </div>`,
      `<div class="modal-footer">${academic.exportTemplate ? '<button type="button" id="academic-export-template-reset" class="secondary-button">移除导出模板</button>' : ''}
        <button type="button" class="secondary-button" data-action="close-modal">关闭</button></div>`);
    const panel = document.getElementById('academic-export-template-dialog');
    const input = panel.querySelector('input');
    const reset = document.getElementById('academic-export-template-reset');
    const status = panel.querySelector('[role="status"]');
    const error = panel.querySelector('[role="alert"]');
    const preset = journalExportProfile(academic.template.id,paper.journal || academic.template.name);
    const sample = view(paper).journalExportSample;
    const journalName = academic.template.id === 'custom' ? academic.template.name : paper.journal;
    const sourceInfo = preset?.source || (sample?.journalName === journalName ? sample?.source : null);
    const hasManualLayout = hasExportLayout(applied?.layout);
    panel.querySelector('#academic-export-template-current').textContent = hasManualLayout ? `当前版式来自 ${applied.filename}。` :
      sourceInfo ? `当前按 ${academic.template.name} 的示例排版。` : journalName ? '导出时将查找同刊公开论文的版式。' : '当前使用通用学术版式。';
    if (!hasManualLayout && sourceInfo) {
      const source = panel.querySelector('#academic-export-template-source');
      const link = source.querySelector('a');
      link.href = sourceInfo.url;
      link.textContent = sourceInfo.title;
      source.hidden = false;
    }
    const apply = template => {
      if (!panel.isConnected || current() !== paper) return;
      flush();
      const original = structuredClone(paper);
      updateWritingProject(paper,{academic:{exportTemplate:template}});
      if (!persist()) {
        Object.assign(paper,original);
        throw Error('模板保存失败，请释放浏览器空间后重试。');
      }
      options.closeModal();
      options.toast(template ? '已应用导出模板，可以重新下载 Word 和 PDF。' : '已移除导出模板。');
      paint({captured:true});
    };
    reset?.addEventListener('click',() => { try { apply(null); } catch (failure) { error.textContent = messageText(failure); } });
    input.addEventListener('change',async () => {
      const [file] = input.files;
      if (!file) return;
      input.disabled = true;
      if (reset) reset.disabled = true;
      error.textContent = '';
      status.textContent = '正在读取模板版式…';
      try {
        const parsed = await readAcademicReferenceTemplate(file,{onProgress:value => { status.textContent = value; }});
        const text = (parsed.text || '').trim();
        if (!parsed.layout && !text) throw Error('模板没有可用的版式或文字。');
        apply({filename:file.name,text:parsed.layout ? '' : text.slice(0,ACADEMIC_REFERENCE_TEMPLATE_MAX_CHARS).replace(/[\uD800-\uDBFF]$/u,''),layout:parsed.layout});
      } catch (failure) {
        error.textContent = messageText(failure);
      } finally {
        status.textContent = '';
        input.value = '';
        input.disabled = false;
        if (reset) reset.disabled = false;
      }
    });
  }
  function accept(paper, id) {
    // Acceptance can change a downstream draft's basis, even when the saved results are unchanged.
    const resultIds = resultSections(paper);
    const next = resultIds.slice(resultIds.indexOf(id) + 1).filter(key =>
      complete(paper.sections[key]) && paper.sections[key].candidateInstruction === RESULT_INSTRUCTION);
    acceptWritingCandidate(paper, id);
    if (hasResults(paper) && next.some(key => paper.sections[key].candidateStale)) {
      updateWritingProject(paper, {academic:{resultsPending:true}});
      view(paper).attempted = '';
    }
    notify(paper, '已采纳到'+chapterName(paper, id)+'正文。');
  }
  function handleWarningAction(paper, id, action, element) {
    const section = paper.sections[id], review = reviewState(paper, id);
    if (action === 'cancel-supplement') {
      review.activeWarningIndex = -1;
      review.input = '';
      return;
    }
    const index = Number(element.dataset.index);
    if (!complete(section) || !Number.isInteger(index) || !section.candidateWarnings?.[index]) return;
    review.warningsOpen = true;
    if (action === 'supplement-warning' && !review.ignoredWarningIndices.includes(index)) {
      if (review.activeWarningIndex !== index) review.input = '';
      review.activeWarningIndex = index;
    } else if (action === 'ignore-warning') {
      if (!review.ignoredWarningIndices.includes(index)) review.ignoredWarningIndices.push(index);
      if (review.activeWarningIndex === index) {
        review.activeWarningIndex = -1;
        review.input = '';
      }
    } else if (action === 'restore-warning') {
      review.ignoredWarningIndices = review.ignoredWarningIndices.filter(item => item !== index);
    }
  }
  async function handleAction(action, element) {
    const paper = current();
    if (action === 'toggle-recent') {
      const list = document.getElementById('academic-recent-list');
      if (!list) return;
      recentOpen = !recentOpen;
      element.setAttribute('aria-expanded',String(recentOpen));
      list.hidden = !recentOpen;
      try { localStorage.setItem(ACADEMIC_RECENT_STORAGE,String(recentOpen)); }
      catch { /* Keep the choice for this page session. */ }
      return;
    }
    if (action === 'export-template' && paper && !activeBatch(paper)) return showExportTemplate(paper);
    if (action === 'toggle-new-paper') {
      beforeRender();
      newPaperOpen = !newPaperOpen;
      if (!newPaperOpen) clearTimeout(journalRevealTimer);
      paint({captured:true});
      document.getElementById(newPaperOpen ? 'academic-start-title' : 'academic-new-paper-entry')?.focus({preventScroll:true});
      return;
    }
    if (action.startsWith('quick-')) return quickDraft.action(action,element,{
      title:document.getElementById('academic-start-title')?.value || landingTitle,projectId:pendingProject,
    });
    if (action === 'open') {
      const target = byId(element.dataset.id);
      const picker = element.closest('.academic-topbar-paper-picker');
      if (picker) {
        picker.open = false;
        if (!target || target === paper) {
          picker.querySelector('summary')?.focus({preventScroll:true});
          return;
        }
        paperPickerFocus = target.id;
      }
      if (target) open(target);
      return;
    }
    if (action === 'delete-paper' || action === 'confirm-delete-paper') {
      const target = !paper && byId(element.dataset.id);
      if (target) {
        if (action === 'delete-paper') askDeletePaper(target);
        else deletePaper(target);
      }
      return;
    }
    if (action === 'cancel-journal') {
      const target = byId(changingPaper);
      if (target) open(target);
      return;
    }
    if (action === 'model-settings') {
      options.configureModel();
      return;
    }
    if (!paper) return;
    const state = view(paper), id = state.sectionId;
    if (action === 'citation') {
      const {sourceId,citationQuote:quote,citationClaim:claim} = element.dataset;
      const source = paper.sources.find(item => item.id === sourceId) ||
        paper.academic.quickDraft?.checkpoint?.supplementalSources?.find(item => item.id === sourceId) ||
        paper.academic.ideaDraft?.supplementalSources?.find(item => item.id === sourceId);
      state.citation = {sourceId,quote};
      options.modal('核对引用', '查看论断与引用证据', 'document',
        academicCitationDetailMarkup(source,locateCitationEvidence(source,quote),{sourceId,claim}));
      return;
    }
    if (action === 'citation-original') {
      const citation = state.citation;
      const source = paper.sources.find(item => item.id === citation?.sourceId);
      if (source?.kind !== 'literature' || !source.id.startsWith('kb-')) return;
      const evidence = locateCitationEvidence(source,citation.quote);
      await options.previewDocument(source.id.slice(3), evidence.excerpt || '',
        {page:evidence.page,name:source.title,allowOriginalPage:true});
      return;
    }
    if (action === 'stop') {
      jobs.get(paper.id)?.controller.abort();
      return;
    }
    if (action === 'cancel-idea-adopt') return closeIdeaAdoption();
    if (action === 'cancel-paragraph-supplement') {
      const job = jobs.get(paper.id);
      if (job?.kind === 'paragraph') job.controller.abort();
      else {
        state.paragraphReview = null;
        paint();
      }
      return;
    }
    if (action === 'back') {
      resetReferenceTemplate();
      changingPaper = ''; pendingProject = ''; journalSelection = {}; journalQuery = ''; landingNotice = '';
      landingTitle = null; newPaperOpen = false; journalOpen = false;
      options.go(ROUTE);
      return;
    }
    if (action === 'copy-paragraph-requirement') return copyParagraphRequirement(element);
    if (action === 'workspace-tab' && element.dataset.tab === state.workspaceTab &&
        (state.workspaceTab === 'manuscript' || !state.ideaPreview && state.mode === 'chat')) return;
    beforeRender();
    const paperPanel = visiblePaperPanel(state);
    if (action === 'workspace-tab') {
      const tab = element.dataset.tab;
      if (tab !== 'collaboration' && tab !== 'manuscript') return;
      if (tab === 'manuscript') quickDraft.prepareManuscript(paper);
      state.workspaceTab = tab;
      state.mode = 'chat';
      state.ideaPreview = false;
      state.focus = '';
      paint({captured:true});
      document.querySelector(`[data-academic-action="workspace-tab"][data-tab="${tab}"]`)?.focus({preventScroll:true});
      return;
    }
    if (action === 'review-paragraph-requirement') {
      const trigger = requirementPreview.trigger();
      if (!trigger || trigger.dataset.readonly === 'true' || activeBatch(paper)) return;
      requirementPreview.close();
      return openParagraphReview(paper,trigger);
    }
    if (action === 'toggle-paper-panel') {
      return updatePaperPanel(paper,{open:!paperPanel,editing:false},'#academic-paper-panel-toggle');
    }
    if (action === 'toggle-direct-edit') {
      state.directEditAllowed = !state.directEditAllowed;
      try {
        const key = PAPER_EDIT_ACCESS_STORAGE + paper.id;
        if (state.directEditAllowed) sessionStorage.setItem(key,'allowed');
        else sessionStorage.removeItem(key);
      } catch { /* The active workbench can still use the selected mode. */ }
      const job = jobs.get(paper.id);
      if (!state.directEditAllowed && job?.kind === 'direct-edit') job.controller.abort();
      paint({captured:true});
      return;
    }
    if (action === 'paper-panel-tab' && paperPanel) {
      const tab = element.dataset.tab;
      if (tab !== paperPanel.tab && PAPER_PANEL_TABS.includes(tab)) {
        updatePaperPanel(paper,{tab,editing:false,scroll:0},`#academic-paper-panel-${tab}-tab`);
      }
      return;
    }
    if (action === 'paper-panel-section' && paperPanel) {
      const sectionId = element.dataset.section;
      if (sectionId !== paperPanel.sectionId && sectionFor(paper,sectionId)) {
        updatePaperPanel(paper,{sectionId,editing:false,scroll:0},`[data-academic-action="paper-panel-section"][data-section="${sectionId}"]`);
      }
      return;
    }
    if (action === 'paper-preview-language' && paperPanel?.tab === 'draft' && !paperPanel.editing) {
      return selectPaperPreviewLanguage(paper,paperPanel.sectionId,element.dataset.language);
    }
    if (action === 'paper-panel-edit' && paperPanel) {
      const editing = !paperPanel.editing;
      if (editing && activeBatch(paper)) return;
      return updatePaperPanel(paper,{editing,scroll:0},editing ? '#academic-section-text' : '[data-academic-action="paper-panel-edit"]');
    }
    if (action === 'toggle-drawer') {
      state.drawerOpen = !state.drawerOpen;
      paint({captured:true});
      document.querySelector('[data-academic-action="toggle-drawer"]')?.focus({preventScroll:true});
      return;
    }
    if (action === 'mode' && element.dataset.mode === 'chat') {
      if (paperPanel) state.sectionId = paperPanel.sectionId;
      state.mode = 'chat';
      state.ideaPreview = false;
      state.focus = '';
      paint({captured:true});
      document.querySelector('[data-academic-action="mode"][data-mode="chat"]')?.focus({preventScroll:true});
      return;
    }
    if (action === 'show-idea') return showIdea(paper,{fromTopbar:!!element.closest('.academic-project-header')});
    if (action === 'close-idea') {
      state.ideaPreview = false;
      state.mode = 'chat';
      state.focus = '';
      paint({captured:true});
      (document.querySelector('.academic-drawer:not([hidden]) [data-academic-action="show-idea"]') ||
        document.querySelector('.academic-topbar-generate[data-academic-action="show-idea"]') ||
        document.getElementById('academic-paper-panel-toggle'))?.focus({preventScroll:true});
      return;
    }
    if (activeBatch(paper)) return;
    if (action === 'open-paragraph-supplement') return openParagraphReview(paper,element);
    if (action === 'apply-paragraph-supplement') return confirmParagraphReview(paper);
    if (action === 'clear-paragraph-file' && state.paragraphReview) {
      state.paragraphReview.file = null;
      showParagraphReview(paper);
      return;
    }
    if (action === 'attach') {
      if (desktopAvailable()) {
        openComposerPicker({anchor:element,items:[
          {value:'attach',label:'添加论文资料',action:true},
          {value:'files',label:'本地文件',action:true},
          {value:'selection',label:'引用文稿选段',action:true}
        ],onSelect(value){
          if(value==='attach')document.querySelector('#academic-file-input')?.click();
          if(value==='files')void openDesktopFiles(options.desktopScope(paper),options.getModel());
          if(value==='selection')insertManuscriptSelection();
        }});
        return;
      }
      document.querySelector('#academic-file-input')?.click();
      return;
    }
    if (action === 'change-journal') {
      resetReferenceTemplate();
      const template = paper.academic.template;
      changingPaper = paper.id;
      journalQuery = '';
      journalSelection = {selectedId:template.id,customJournal:template.name,
        customGuide:template.guideUrl,customRequirements:template.requirements};
      options.go(ROUTE);
      return;
    }
    if (action === 'generate' || action === 'generate-idea') return generateIdea(paper);
    if (action === 'resume-idea') return generateIdea(paper, {resume:true});
    if (action === 'plan-idea') return generateIdea(paper, {planOnly:true});
    if (action === 'refresh-ideas') return generateIdea(paper, {refreshIdeas:true});
    if (action === 'generate-idea-direction') return generateIdea(paper, {ideaIndex:Number(element.dataset.ideaIndex)});
    if (action === 'edit-idea') return openIdeaEdit(paper,Number(element.dataset.ideaIndex));
    if (action === 'cancel-idea-edit') return closeIdeaEdit(paper);
    if (action === 'adopt-idea') return beginIdeaAdoption(paper);
    if (action === 'retry-results') {
      const connection = requireModel(paper);
      if (connection) return supplement(paper, connection);
      return;
    }
    if (action === 'continue') {
      const connection = requireModel(paper);
      if (connection) await write(paper, [id], connection, {resume:true});
      return;
    }
    if (action === 'export-word' || action === 'export-pdf') {
      element.disabled = true;
      try { await exportPaper(paper, action === 'export-pdf' ? 'pdf' : 'docx'); }
      finally { if (element.isConnected) element.disabled = false; }
      return;
    }
    if (action === 'add-sources') return attachSources(paper);
    if (['supplement-warning','ignore-warning','restore-warning','cancel-supplement'].includes(action)) {
      handleWarningAction(paper,id,action,element);
      paint({captured:true});
      if (action === 'supplement-warning') {
        document.getElementById('academic-warning-form')?.scrollIntoView({block:'nearest'});
        document.getElementById(WARNING_INPUT_ID)?.focus({preventScroll:true});
      }
      return;
    }
    if (action === 'add-result' || action === 'remove-result') {
      state.dataRows ||= [...paper.academic.resultRows];
      if (action === 'add-result' && state.dataRows.length < MAX_ROWS) state.dataRows.push(emptyRow());
      else if (action === 'remove-result') state.dataRows.splice(Number(element.dataset.index),1);
      state.resultsOpen = true;
    } else if (action === 'prompt') {
      const prompt = element.dataset.prompt;
      if (!prompt) return;
      state.sectionDrafts.set(id,prompt);
      state.focus = 'academic-instruction';
      state.focusRange = [prompt.length,prompt.length];
    } else if (action === 'check') {
      state.checks = checkWritingProject(paper);
    } else {
      if (action === 'accept') accept(paper, id);
      else if (action === 'confirm') {
        const sectionId = element.dataset.section || id;
        confirmWritingSection(paper, sectionId);
        notify(paper, '已确认'+chapterName(paper, sectionId)+'正文。');
      } else if (action === 'restore') {
        const sectionId = element.dataset.section || id;
        restoreWritingSection(paper, sectionId, element.dataset.id);
        notify(paper, '已恢复历史版本，请核对正文。');
        if (paperPanel && element.closest('#academic-paper-panel')) {
          persist();
          state.checks = null;
          return updatePaperPanel(paper,{tab:'draft',editing:false,scroll:0},'#academic-paper-panel-draft-tab');
        }
      } else if (action === 'remove-source') {
        setWritingSources(paper, paper.sources.filter(source => source.id !== element.dataset.id));
      } else if (action === 'remove-attachment') {
        if (!state.attachmentTasks.delete(element.dataset.id)) {
          setWritingSources(paper, paper.sources.filter(source => source.id !== element.dataset.id || source.kind !== 'attachment'));
        }
      } else return;
      persist();
      state.checks = null;
    }
    paint({captured:true});
  }
  function fail(error) {
    notify(current(), messageText(error));
    paint();
  }
  function addFiles(paper, files) {
    if (!paper || !files.length) return;
    if (activeBatch(paper)) {
      options.toast('请等待当前操作完成后添加文件。');
      return;
    }
    void attachSources(paper, files).catch(fail);
  }
  function changeWidth(handle, value) {
    const paper = current(), layout = handle.closest('[data-academic-layout]');
    if (!paper || !layout) return;
    const max = Math.max(260, Math.min(600,layout.clientWidth-355));
    const width = Math.max(260, Math.min(max,Math.round(value)));
    view(paper).drawerWidth = width;
    handle.setAttribute('aria-valuemax',String(max));
    handle.setAttribute('aria-valuenow',String(width));
    layout.style.setProperty('--academic-drawer-width',width+'px');
  }

  document.addEventListener('click', event => {
    if (event.target.closest('#academic-optional-journal > summary')) clearTimeout(journalRevealTimer);
    const picker = document.querySelector('.academic-topbar-paper-picker[open]');
    if (picker && !picker.contains(event.target)) picker.open = false;
    if (event.target.closest('#academic-paper-picker-trigger')) {
      const tools = document.querySelector('.academic-topbar-menu[open]');
      if (tools) tools.open = false;
    }
    const element = event.target.closest('[data-academic-action]');
    const menu = document.querySelector('.academic-topbar-menu[open]');
    if (menu && (element || !menu.contains(event.target))) menu.open = false;
    if (!visible() || !element || element.disabled) return;
    event.preventDefault();
    void handleAction(element.dataset.academicAction, element).catch(fail);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const picker = document.querySelector('.academic-topbar-paper-picker[open], .academic-topbar-menu[open]');
    if (!picker) return;
    picker.open = false;
    picker.querySelector('summary')?.focus({preventScroll:true});
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener('submit', event => {
    const form = event.target, id = form.id;
    if (visible() && id === 'academic-quick-draft-form') {
      event.preventDefault();
      void quickDraft.submit().catch(fail);
      return;
    }
    if (!visible() || !['academic-start-form','writing-journal-form','academic-paper-form','academic-results-form','academic-chat-form','academic-warning-form','academic-paragraph-supplement-form',IDEA_EDIT_FORM_ID,IDEA_ADOPT_FORM_ID].includes(id)) return;
    event.preventDefault();
    if (id === 'academic-paper-form') return;
    const paper = current();
    try {
      if (id === 'academic-start-form' || id === 'writing-journal-form') applyJournal(form);
      else if (paper && !activeBatch(paper)) {
        if (id === IDEA_ADOPT_FORM_ID) confirmIdeaAdoption(paper, form);
        else if (id === IDEA_EDIT_FORM_ID) saveIdeaEdit(paper, form);
        else if (id === 'academic-results-form') saveResults(paper, form);
        else if (id === 'academic-warning-form') void reviseWarning(paper, form).catch(fail);
        else if (id === 'academic-paragraph-supplement-form') void generateParagraphReview(paper).catch(fail);
        else void send(paper, form).catch(fail);
      }
    } catch (error) { fail(error); }
  });
  document.addEventListener('input', event => {
    if (event.target.form?.id === 'academic-quick-draft-form') {
      quickDraft.updateRequirements(event.target.form);
      return;
    }
    scheduleJournalReveal(event);
    schedulePaperMetadata(event);
    if (event.target.id === 'writing-journal-search') updateJournalPicker(event.target.form);
    updateAcademicStart(event.target.form);
    if (event.target.id === 'academic-section-text') {
      clearTimeout(editTimer);
      editTimer = setTimeout(() => { try { flush(); } catch (error) { fail(error); } }, 450);
    }
    if (event.target.id === 'academic-instruction') {
      const sendButton = document.querySelector('#academic-send');
      if (sendButton) sendButton.disabled = !event.target.value.trim();
      clearTimeout(contextTimer);
      contextTimer = setTimeout(refreshContextMeter, 110);
    }
  });
  document.addEventListener('compositionstart', event => {
    if (event.target.form?.id === 'academic-paper-form') clearTimeout(metadataTimer);
    if (event.target.id === 'academic-start-title') clearTimeout(journalRevealTimer);
  });
  document.addEventListener('compositionend', schedulePaperMetadata);
  document.addEventListener('compositionend', scheduleJournalReveal);
  document.addEventListener('change', event => {
    if (!visible() || event.target.id !== 'academic-reference-template-file') return;
    const [file] = event.target.files;
    event.target.value = '';
    if (file) void readReferenceTemplate(file);
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('#academic-reference-template [data-reference-template-action]');
    if (!visible() || !button) return;
    const state = referenceTemplateStateFor(byId(changingPaper));
    if (button.dataset.referenceTemplateAction === 'cancel') {
      state.pending?.controller.abort();
      state.pending = null;
    } else {
      state.template = null;
      state.note = '';
    }
    state.error = '';
    refreshReferenceTemplateControl(state,true);
  });
  document.addEventListener('change', event => {
    const form = event.target.form;
    if (event.target.id === 'academic-chat-section') {
      const paper = current(), sectionId = event.target.value;
      if (!paper || activeBatch(paper) || !sectionFor(paper,sectionId)) return;
      beforeRender();
      const state = view(paper);
      Object.assign(state,{sectionId,mode:'chat',ideaPreview:false,focus:''});
      if (state.paperPanel.open) Object.assign(state.paperPanel,{sectionId,editing:false,scroll:0});
      paint({captured:true});
      document.getElementById('academic-instruction')?.focus({preventScroll:true});
      return;
    }
    if (visible() && form?.id === 'academic-quick-draft-form') {
      void Promise.resolve(quickDraft.change(event)).catch(fail);
      return;
    }
    if (form?.id === IDEA_ADOPT_FORM_ID) {
      form.querySelector('button[type="submit"]').disabled = !form.querySelector('input[name="sectionId"]:checked');
      return;
    }
    schedulePaperMetadata(event);
    if (event.target.name === 'journalTemplateId') {
      updateJournalPicker(form);
      updateAcademicStart(form);
    }
    if (event.target.id === 'academic-paragraph-file') {
      const paper = current(), review = paper && view(paper).paragraphReview;
      if (review) review.file = event.target.files[0] || null;
      return;
    }
    if (event.target.id !== 'academic-file-input') return;
    const files = [...event.target.files];
    event.target.value = '';
    addFiles(current(), files);
  });
  document.addEventListener('dragover', event => {
    const composer = event.target.closest?.('#academic-chat-form'), paper = current();
    if (!composer || !paper || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
    event.preventDefault();
    const busy = activeBatch(paper);
    event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    composer.classList.toggle('composer-drop-active', !busy);
  });
  document.addEventListener('dragleave', event => {
    const composer = event.target.closest?.('#academic-chat-form');
    if (composer && !composer.contains(event.relatedTarget)) composer.classList.remove('composer-drop-active');
  });
  document.addEventListener('drop', event => {
    const composer = event.target.closest?.('#academic-chat-form');
    if (!composer) return;
    composer.classList.remove('composer-drop-active');
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;
    event.preventDefault();
    addFiles(current(), files);
  });
  document.addEventListener('paste', event => {
    if (!event.target.closest?.('#academic-chat-form')) return;
    const files = Array.from(event.clipboardData?.files || []);
    if (!files.length) return;
    event.preventDefault();
    addFiles(current(), files);
  });
  document.addEventListener('pointerdown', event => {
    const paper = current();
    if (!paper || event.button !== 0) return;
    const paperDivider = event.target.closest('[data-academic-paper-resize]');
    const geometry = paperPanelGeometry(paperDivider);
    if (geometry) {
      event.preventDefault();
      paperResize = {pointer:event.pointerId,handle:paperDivider,paper,geometry,start:event.clientX};
      geometry.layout.classList.add('is-paper-resizing');
      paperDivider.setPointerCapture(event.pointerId);
      return;
    }
    const handle = event.target.closest('[data-academic-resize]');
    if (!handle) return;
    event.preventDefault();
    const width = handle.previousElementSibling?.getBoundingClientRect().width || view(paper).drawerWidth;
    resize = {pointer:event.pointerId, handle, start:event.clientX, width};
    handle.setPointerCapture(event.pointerId);
  });
  document.addEventListener('pointermove', event => {
    if (paperResize?.pointer === event.pointerId && paperResize.handle.isConnected) {
      const {handle,geometry,start} = paperResize;
      const proposed = geometry.width + start - event.clientX;
      geometry.layout.classList.toggle('is-paper-collapsing',proposed <= PAPER_PANEL_HIDE_WIDTH);
      previewPaperPanelWidth(handle,geometry,proposed);
    }
    if (resize?.pointer === event.pointerId) changeWidth(resize.handle,resize.width+event.clientX-resize.start);
  });
  for (const eventName of ['lostpointercapture','pointerup','pointercancel']) document.addEventListener(eventName, event => {
    if (resize?.pointer === event.pointerId) resize = null;
    if (paperResize?.pointer !== event.pointerId) return;
    const {handle,paper,geometry,start} = paperResize;
    paperResize = null;
    geometry.layout.classList.remove('is-paper-resizing','is-paper-collapsing');
    if (!handle.isConnected || current() !== paper) return;
    const panel = view(paper).paperPanel;
    const delta = start - event.clientX;
    if (event.type !== 'pointerup' || Math.abs(delta) < 2) {
      geometry.layout.style.setProperty('--academic-paper-panel-width',`${panel.widthPercent}%`);
      refreshPaperPanelSeparator();
      return;
    }
    const proposed = geometry.width + delta;
    if (proposed <= PAPER_PANEL_HIDE_WIDTH) {
      beforeRender();
      updatePaperPanel(paper,{open:false,editing:false},'#academic-paper-panel-toggle');
      return;
    }
    panel.widthPercent = previewPaperPanelWidth(handle,geometry,proposed);
    savePaperPanel(paper,panel);
  });
  document.addEventListener('keydown', event => {
    const paper = current();
    if (!paper) return;
    const paperDivider = event.target.closest('[data-academic-paper-resize]');
    if (paperDivider && ['ArrowLeft','ArrowRight','Home','End','Enter'].includes(event.key)) {
      const geometry = paperPanelGeometry(paperDivider);
      if (!geometry) return;
      event.preventDefault();
      if (event.key === 'Enter') {
        beforeRender();
        updatePaperPanel(paper,{open:false,editing:false},'#academic-paper-panel-toggle');
        return;
      }
      const requested = event.key === 'Home' ? PAPER_PANEL_MIN_WIDTH : event.key === 'End' ? geometry.max :
        geometry.width + (event.key === 'ArrowLeft' ? 24 : -24);
      const panel = view(paper).paperPanel;
      panel.widthPercent = previewPaperPanelWidth(paperDivider,geometry,requested);
      savePaperPanel(paper,panel);
      return;
    }
    const panelTab = event.target.closest('[data-academic-action="paper-panel-tab"]');
    if (panelTab && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      event.preventDefault();
      const currentTab = PAPER_PANEL_TABS.indexOf(panelTab.dataset.tab);
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const nextTab = event.key === 'Home' ? 0 : event.key === 'End' ? PAPER_PANEL_TABS.length - 1 :
        (currentTab + step + PAPER_PANEL_TABS.length) % PAPER_PANEL_TABS.length;
      const tab = PAPER_PANEL_TABS[nextTab];
      document.getElementById(`academic-paper-panel-${tab}-tab`)?.click();
      return;
    }
    if (event.target.id === 'academic-instruction' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!activeBatch(paper) && event.target.value.trim()) event.target.form.requestSubmit();
    }
    const handle = event.target.closest('[data-academic-resize]');
    if (handle && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      event.preventDefault();
      const width = handle.previousElementSibling?.getBoundingClientRect().width || view(paper).drawerWidth;
      changeWidth(handle, event.key === 'Home' ? 260 : event.key === 'End' ? 600 : width + (event.key === 'ArrowRight' ? 16 : -16));
    }
  });
  window.addEventListener('resize', refreshPaperPanelSeparator);
  window.addEventListener('pagehide', () => {
    flush();
    if (persistTimer) persist();
  });
  function isPaperWorkspace() {
    const paper = current();
    return Boolean(paper && !quickDraft.showResult(paper));
  }
  return {markup, topbarMarkup, refreshComposer, beforeRender, afterRender, flush, openForProject, isPaperWorkspace};
}
