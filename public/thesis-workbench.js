import { THESIS_ROUTE, THESIS_TASK_PRIORITIES, ThesisModelOutputError, addThesisSection, createThesis, blockId, escapeThesis as esc, isThesisAuthorTask, moveThesisChapter, readThesisRoute, recordThesisVersion, referenceRecord, stableThesisDocument, thesisAuthorTasks, thesisBodyEnd, thesisDocumentIndex, thesisHeading, thesisId, thesisModelText, thesisNodeText, thesisParagraph, thesisSectionEnd, thesisTable, thesisTableData, thesisTaskGroups, thesisVersionLabel, thesisWordCount, updateThesisDocument } from './thesis-document.js';
import { reviewThesisDraftIndependently } from './thesis-draft-review.js';
import { formatManuscriptKeywords } from './manuscript-keywords.js';
import { thesisResearchFacts } from './thesis-facts.js';
import { openThesisStore } from './thesis-store.js';
import { importThesisText, importThesisWord } from './thesis-import.js';
import { parseAttachment } from './document-attachments.js';
import { previewThesisCloseout } from './thesis-closeout.js';
import { pendingVisualKinds, pendingVisualSourceHint } from './thesis-pending-visual.js';
import { compactThesisEvidenceArtifacts, verifyThesisFigureChanges } from './thesis-visuals.js';
import { prepareThesisMaterial, thesisFigureMedia } from './thesis-materials.js';
import { scopedThesisSkillIds } from './thesis-nature-skills.js';
import { THESIS_DIRECTION_LIMITS, adjustThesisLength, applyThesisEdits, defaultThesisDirection, draftThesisSection, failedThesisRequest, illustrateThesisDraft, pendingThesisDirections, planThesisDialogue, planThesisDirections, planThesisDraft, planThesisExperimentPlacement, prioritizeThesisMaterials, repairThesisContinuationPlan, selectThesisExperimentDataset, reviseWithThesisDialogue, thesisBodyChapters, thesisContinuationPlan, thesisDialogueSearchRequested, thesisRequester } from './thesis-generation.js';
import { THESIS_ZOOM, thesisViews } from './thesis-view.js';
import { THESIS_TEXT_ATTRIBUTES } from './thesis-editor-format.js';
import { mergeThesisResearchMaterials, readThesisDatasetTable, readThesisOpenDocuments, retrieveThesisResearch, storeThesisResearch, thesisResearchEnabled, thesisSourceUrl } from './thesis-research.js';
import { THESIS_LENGTH_PART, thesisDraftWordTarget, thesisLengthGap, thesisLengthLabel, verifyThesisLength } from './thesis-length.js';
import { thesisFormat, thesisReferenceText } from './thesis-format.js';
import { isOfficialDeepSeekEndpoint } from './model-identity.js';
import { queryModelBalance } from './model-credentials.js';
import { addThesisUsage, thesisRequestContext, thesisRequestUsage } from './thesis-usage.js';
import { captureThesisExcerpt, layoutThesisFloat, mountSelectionRequest, mountThesisFloat, prepareThesisFloatCollapse, resolveThesisExcerpt } from './thesis-floating-chat.js';
import { protectThesisExcerptEdits } from './thesis-editing.js';
import { applyThesisAgentFormat } from './thesis-agent-format.js';
import { generateThesisVisual } from './thesis-visual-generation.js';
import { locateThesisVisual, placeThesisVisual } from './thesis-visual-placement.js';
import { runThesisDesktop, thesisDesktopIntent } from './thesis-desktop.js';
import { auditThesisExperiment, thesisAuditEvidenceAvailable, thesisExperimentAuditBasis } from './thesis-experiment-audit.js';
import { insertThesisExperimentObjects, prepareThesisExperimentArtifacts, readStoredThesisExperiment, thesisExperimentFallbackArtifacts } from './thesis-experiments.js';


const routeFor = (id, page = 'dialogue') => id ? `${THESIS_ROUTE}/${id}/${page}` : THESIS_ROUTE;
const dateTime = () => new Date().toISOString();
const isThesisSimulation = question => /仿真|模拟实验|合成数据|\bsimulation\b/iu.test(question) &&
  !/(?:无需|不用|禁用|不要|排除)[^。！？\n]{0,8}(?:仿真|模拟|合成)/u.test(question);
const usesPublicExperimentData = question =>
  /(?:上网|联网|网上|在线|搜索|检索|搜集|查找|找)[^。！？\n]{0,16}数据|(?:公开|开放)(?:的|可下载的)?数据|\bpublic\s+dataset\b/iu.test(question) &&
  !/(?:不要|不用|不使用|禁止|排除|别用)\s*(?:公开|开放)数据/u.test(question);
const isExperimentInput = item => item.kind === 'related' && !item.experiment && /\.(?:csv|tsv)$/iu.test(item.name);
const failMessage = error => error?.message || '操作未完成，请重试。';
const resolvedIssueCount = (before, after) => {
  const remaining = new Set(thesisTaskGroups(after).map(group => group.key));
  return thesisTaskGroups(before).filter(group => !remaining.has(group.key)).length;
};
function authorTaskProgress(before, after) {
  const previous = new Map(thesisAuthorTasks(before).map(group => [group.key,group]));
  const current = thesisAuthorTasks(after);
  const open = new Set(current.map(group => group.key));
  return {
    completed:[...previous.values()].filter(group => !open.has(group.key)).map(group => group.item.label),
    partial:current.filter(group => group.item.remaining && previous.has(group.key) &&
      group.item.remaining !== previous.get(group.key).item.remaining).map(group => group.item),
    open:current.length
  };
}
function describeTaskProgress({ completed, partial, open }, chapters, showRemaining) {
  const names = completed.slice(0,3).map(title => `「${title}」`).join('、');
  return [
    chapters.length && completed.length ? `已更新${chapters.map(title => `「${title}」`).join('、')}。` : '',
    completed.length ? `已关闭待办${names}${completed.length > 3 ? `等 ${completed.length} 项` : ''}。` : '',
    ...partial.map(item => `「${item.label}」已收到部分信息。${item.remaining}`),
    showRemaining ? open ? `还有 ${open} 项需要你补充或确认。` : '当前没有待补事项。' : ''
  ].filter(Boolean).join('\n');
}
const directionBasis = ({ info, materials }) => JSON.stringify([
  info.title, info.department, info.requirements, info.projectId,
  materials.filter(item => !item.searchKind).map(item => item.id).sort()
]);
const draftBasis = paper => JSON.stringify([paper.revision, paper.info, directionBasis({
  info:paper.info, materials:paper.materials.filter(item => !item.experiment)
})]);
const experimentStatusLabels = {supported:'已取得依据',compute:'需要执行',missing:'缺少原始资料',human:'待真人评价'};
function matchesDraftBasis(paper, saved) {
  const current = draftBasis(paper);
  if (saved === current) return true;
  // Older checkpoints included generated files alongside the author's inputs.
  // Remove only IDs still identifiable as outputs, retaining every other change.
  try {
    const [revision,info,directions] = JSON.parse(saved);
    const fields = JSON.parse(directions);
    const outputs = new Set(paper.materials.filter(item => item.experiment).map(item => item.id));
    fields[4] = fields[4].filter(id => !outputs.has(id));
    return JSON.stringify([revision,info,JSON.stringify(fields)]) === current;
  } catch { return false; }
}
const hasSavedVersion = paper => {
  const current = JSON.stringify(paper.doc);
  return paper.versions.some(version => JSON.stringify(version.doc) === current);
};

export function createThesisWorkbench(options) {
  const views = thesisViews(options.icon);
  const papers = new Map(), versions = new Map(), timers = new Map(), queued = new Map();
  const drafts = new Map(), runs = new Map(), scrollPositions = new Map(), failedSaves = new Set();
  const pendingFiles = new Map();
  let store, loading, loadError = '', mounted = null, editor, editorTools, dialog, formState, focusTarget, activityClock;
  const floating = { fullscreenFor:'', stage:'launcher', position:null, log:null };
  const closedChatSidebars = new Set();
  let unmountFloat, unmountSelection, restoreChatFocus, restoreEditorSelection;
  const pendingDirectionForms = new WeakMap();
  const sidebarPages = new Set();
  let outlineCollapsed = false, balanceRequest;
  let manuscriptZoom = THESIS_ZOOM.normal;
  let ribbonTab = 'home';

  const route = () => readThesisRoute(options.getRoute());
  const activePaper = () => papers.get(route()?.id);
  const activeRun = () => runs.get(route()?.id);
  const roleModel = role => options.getThesisRoleModel ? options.getThesisRoleModel(role) : options.getModel();
  const configureRoles = () => (options.configureThesisModels || options.configure)();
  const canModel = (model = roleModel('writer')) => Boolean(model?.id && options.getKey(model.id));
  const readFile = async id => pendingFiles.get(id)?.blob || store?.file(id);
  const chatDraft = id => {
    if (!drafts.has(id)) drafts.set(id, { text: '', uploads: [], parsing: false });
    return drafts.get(id);
  };

  function paint() { if (route()) options.render(); }

  function chatControls(model, run) {
    const busy = Boolean(run);
    return { modelPicker:options.modelPickerMarkup(model, busy), reasoning:options.reasoningControl(model, busy) };
  }

  function manuscriptChatState(paper) {
    const fullscreen = floating.fullscreenFor === paper.id;
    return { fullscreen, stage:floating.stage, open:fullscreen ? floating.stage !== 'launcher' : !closedChatSidebars.has(paper.id),
      requestMode:chatDraft(paper.id).requestMode || 'question' };
  }

  function floatingMarkup(paper) {
    const run = runs.get(paper.id);
    return views.floatingChat(paper, run, chatDraft(paper.id), {
      ...chatControls(roleModel('writer'), run),
      ...manuscriptChatState(paper)
    });
  }

  function chatScroller() {
    return mounted?.root.querySelector('.thesis-chat-scroll, [data-thesis-float-log]:not([hidden])');
  }

  function rememberFloatingLog() {
    const log = mounted?.root.querySelector('[data-thesis-float-log]:not([hidden])');
    if (log) floating.log = { top:log.scrollTop, follow:log.scrollHeight - log.scrollTop - log.clientHeight < 32 };
  }

  function restoreFloatingLog() {
    const log = mounted?.root.querySelector('[data-thesis-float-log]:not([hidden])');
    if (!log) return;
    const form = log.querySelector('[data-thesis-form="directions"]');
    const planning = form && pendingThesisDirections(mounted.paper)?.planning;
    if (planning) {
      const saved = pendingDirectionForms.get(planning);
      if (saved && saved !== form) form.replaceWith(saved);
      else pendingDirectionForms.set(planning, form);
    }
    log.scrollTop = !floating.log || floating.log.follow ? log.scrollHeight : floating.log.top;
  }

  function watchActivityClock() {
    clearInterval(activityClock);
    const root = mounted?.root;
    if (root?.querySelector('[data-thesis-clock]')) activityClock = setInterval(() => views.tickActivity(root), 1000);
  }

  function syncSelectionRequest(paper, workspace) {
    unmountSelection?.();
    unmountSelection = undefined;
    if (chatDraft(paper.id).requestMode === 'revision' && !runs.has(paper.id) && !pendingThesisDirections(paper)) {
      unmountSelection = mountSelectionRequest(workspace);
    }
  }

  function updateFloatingChat(paper, focusSelector) {
    const layer = mounted?.root.querySelector('[data-thesis-float]');
    if (!layer) return;
    rememberFloatingLog();
    const { fullscreen, open, stage } = manuscriptChatState(paper);
    const minimizing = fullscreen && stage === 'launcher' && layer.parentElement.dataset.thesisChatLayout === 'floating';
    const finishCollapse = minimizing ? prepareThesisFloatCollapse(layer) : null;
    layer.parentElement.dataset.thesisChatLayout = fullscreen ? 'floating' : 'sidebar';
    if (fullscreen) layer.dataset.chatStage = stage;
    else delete layer.dataset.chatStage;
    const fullButton = mounted.root.querySelector('[data-thesis-manuscript-fullscreen]');
    const label = fullscreen ? '退出文稿全屏' : '文稿全屏';
    fullButton.setAttribute('aria-pressed', String(fullscreen));
    fullButton.setAttribute('aria-label', label);
    fullButton.title = label;
    const sidebarToggle = mounted.root.querySelector('[data-thesis-sidebar-chat-toggle]');
    sidebarToggle.setAttribute('aria-expanded', String(open));
    if (open) sidebarToggle.setAttribute('aria-controls', 'thesis-float-panel');
    else sidebarToggle.removeAttribute('aria-controls');
    layer.innerHTML = floatingMarkup(paper);
    syncSelectionRequest(paper, layer.parentElement);
    layoutThesisFloat(layer, floating);
    finishCollapse?.();
    restoreFloatingLog();
    watchActivityClock();
    const focus = mounted.root.querySelector(focusSelector);
    (focus && !focus.disabled ? focus : layer.querySelector('[data-thesis-action="show-chat-history"], [data-thesis-float-log]:not([hidden])'))?.focus({ preventScroll:true });
  }

  function showFloatingHistory(paper) {
    const layer = mounted?.root.querySelector('[data-thesis-float][data-chat-stage="composer"]');
    if (!layer || floating.fullscreenFor !== paper?.id) return;
    const log = layer.querySelector('[data-thesis-float-log]');
    const titleButton = layer.querySelector('#thesis-float-title button');
    const moveFocus = document.activeElement?.dataset.thesisAction === 'show-chat-history';
    floating.stage = layer.dataset.chatStage = 'history';
    log.innerHTML = views.floatingLog(paper, runs.get(paper.id));
    log.hidden = false;
    titleButton.replaceWith(titleButton.textContent);
    layer.querySelector('[data-thesis-show-directions]')?.remove();
    layoutThesisFloat(layer, floating);
    restoreFloatingLog();
    watchActivityClock();
    if (moveFocus) log.focus({ preventScroll:true });
  }

  function setManuscriptFullscreen(paper, fullscreen) {
    if (mounted?.page !== 'manuscript' || !paper || manuscriptChatState(paper).fullscreen === fullscreen) return;
    floating.fullscreenFor = fullscreen ? paper.id : '';
    floating.stage = 'launcher';
    updateFloatingChat(paper, '[data-thesis-manuscript-fullscreen]');
  }

  function handleFloatingAction(paper, action) {
    if (!paper || !mounted) return;
    const draft = chatDraft(paper.id);
    if (action === 'clear-excerpt') {
      delete draft.selectedExcerpt;
      if (mounted.page === 'manuscript') updateFloatingChat(paper, '#thesis-question');
      else {
        mounted.root.querySelector('[data-thesis-float-quote]')?.remove();
        mounted.root.querySelector('#thesis-question')?.focus({ preventScroll:true });
      }
      return;
    }
    if (action === 'cancel-request') {
      delete draft.requestMode;
      delete draft.selectedExcerpt;
      if (mounted.page === 'manuscript') updateFloatingChat(paper, '#thesis-question');
      else {
        rerenderPaper(paper);
        mounted?.root.querySelector('#thesis-question')?.focus({ preventScroll:true });
      }
      syncSend();
      return;
    }
    if (mounted.page !== 'manuscript') return;
    const { fullscreen, open } = manuscriptChatState(paper);
    const close = action === 'close-float' || action === 'toggle-float' && open;
    if (close) {
      if (fullscreen) floating.stage = 'launcher';
      else closedChatSidebars.add(paper.id);
      updateFloatingChat(paper, fullscreen ? '[data-thesis-float-launcher]' : '[data-thesis-sidebar-chat-toggle]');
      return;
    }
    if (action === 'start-request') {
      if (runs.has(paper.id) || pendingThesisDirections(paper)) return;
      draft.requestMode = 'revision';
      delete draft.selectedExcerpt;
      if (editor) editor.commands.setTextSelection(editor.state.selection.head);
    } else if (action === 'selection-request') {
      if (draft.requestMode !== 'revision' || runs.has(paper.id)) return;
      const excerpt = captureThesisExcerpt(editor, paper);
      if (!excerpt) { options.toast('请先在文稿中选中要引用的文字。'); return; }
      draft.selectedExcerpt = excerpt;
    }
    if (fullscreen && floating.stage === 'launcher') floating.stage = 'composer';
    if (!fullscreen) closedChatSidebars.delete(paper.id);
    updateFloatingChat(paper, action === 'start-request' ? '[data-thesis-editor] [contenteditable="true"]' : '#thesis-question');
    if (action === 'start-request' && editor) {
      editor.view.focus();
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed && editor.view.dom.contains(selection.focusNode)) selection.collapseToEnd();
    }
  }

  function load() {
    if (store || loading) return;
    loadError = '';
    loading = options.owner().then(openThesisStore).then(async adapter => {
      const records = await adapter.list();
      for (const { paper, version } of records) {
        if (paper.doc?.content?.some(node => node.type === 'table')) paper.doc = stableThesisDocument(paper.doc);
        papers.set(paper.id, paper);
        versions.set(paper.id, version);
      }
      store = adapter;
    }).catch(error => { loadError = failMessage(error); }).finally(() => { loading = null; paint(); });
  }

  function setSaveFailed(id, failed) {
    if (failed) failedSaves.add(id);
    else failedSaves.delete(id);
    if (route()?.id === id) {
      const notice = mounted?.root.querySelector('[data-thesis-save-error]');
      if (notice) notice.hidden = !failed;
    }
  }

  function persist(paper, uploads = []) {
    clearTimeout(timers.get(paper.id));
    timers.delete(paper.id);
    const copy = structuredClone(paper);
    // Commit images and downloaded sources with the document that references them.
    // A later autosave can retry the same files if this transaction fails.
    const files = [...pendingFiles.values()].filter(file => file.paperId === paper.id);
    const previous = queued.get(paper.id) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const version = await store.save(copy, versions.get(paper.id) || 0, [...uploads, ...files]);
      versions.set(paper.id, version);
      for (const file of files) if (pendingFiles.get(file.id) === file) pendingFiles.delete(file.id);
      if (queued.get(paper.id) === next && !timers.has(paper.id)) setSaveFailed(paper.id, false);
      return version;
    }).catch(error => {
      if (queued.get(paper.id) === next) setSaveFailed(paper.id, true);
      options.toast(failMessage(error));
      throw error;
    }).finally(() => { if (queued.get(paper.id) === next) queued.delete(paper.id); });
    queued.set(paper.id, next);
    return next;
  }

  const persistQuietly = (paper, uploads) => persist(paper, uploads).catch(() => {});
  function scheduleSave(paper) {
    clearTimeout(timers.get(paper.id));
    timers.set(paper.id, setTimeout(() => persistQuietly(paper), 420));
  }

  function refreshEditor(paper) {
    if (!mounted || mounted.paper !== paper || !editor) return;
    const index = thesisDocumentIndex(paper.doc, paper.materials);
    const citationStyle = thesisFormat(paper).style.citationStyle;
    editorTools.labelThesisEditor(editor, index, citationStyle);
    const outline = mounted.root.querySelector('[data-thesis-outline]');
    const bibliography = mounted.root.querySelector('[data-thesis-bibliography]');
    if (outline) outline.innerHTML = views.outline(index);
    if (bibliography) bibliography.innerHTML = views.bibliography(index, citationStyle);
    const objectButton = mounted.root.querySelector('[data-thesis-missing]');
    if (objectButton) objectButton.dataset.thesisMissing = thesisAuthorTasks(index.missing).length;
    const words = mounted.root.querySelector('[data-thesis-word-count]');
    if (words) words.textContent = thesisWordCount(paper.doc).toLocaleString('zh-CN');
  }

  function syncManuscript(paper) {
    if (mounted?.paper !== paper || !editor) return;
    editor.commands.setContent(formatManuscriptKeywords(paper.doc), { emitUpdate: false });
    mounted.manuscriptDocument = paper.doc;
    refreshEditor(paper);
  }

  function manuscriptRevision(paper, doc, previousLabel) {
    const next = { doc:paper.doc, revision:paper.revision, updatedAt:paper.updatedAt, versions:[...paper.versions], cancelledTasks:paper.cancelledTasks };
    if (!updateThesisDocument(next, doc)) return null;
    if (previousLabel) recordThesisVersion({ ...next, doc:paper.doc }, previousLabel);
    return next;
  }

  async function commitManuscriptRevision(paper, next) {
    const previous = Object.fromEntries(Object.keys(next).map(key => [key, paper[key]]));
    Object.assign(paper, next);
    syncManuscript(paper);
    try { await persist(paper); }
    catch (error) {
      // The editor can still receive changes while IndexedDB commits.
      if (paper.revision === next.revision) {
        for (const key of Object.keys(next)) if (paper[key] === next[key]) paper[key] = previous[key];
        syncManuscript(paper);
      }
      throw error;
    }
  }

  function mountEditor(current) {
    if (!current.paper || current.page !== 'manuscript') return;
    const element = current.root.querySelector('[data-thesis-editor]');
    (editorTools ? Promise.resolve(editorTools) : import('./thesis-editor.js')).then(tools => {
      if (mounted !== current || !element.isConnected) return;
      editorTools = tools;
      const paper = current.paper;
      current.manuscriptDocument = paper.doc;
      let manualSnapshot = null;
      editor = tools.createThesisEditor({
        element, paper, readFile, notify: options.toast,
        onUpdate({ editor: instance }) {
          const before = paper.doc;
          if (!updateThesisDocument(paper, instance.getJSON())) return;
          current.manuscriptDocument = paper.doc;
          if (!manualSnapshot || Date.now() - manualSnapshot > 10000) {
            recordThesisVersion({ ...paper, doc: before }, '编辑修改');
            manualSnapshot = Date.now();
          }
          scheduleSave(paper);
          refreshEditor(paper);
        },
        onTransaction({ editor: instance, transaction }) {
          if (mounted === current && current.root.isConnected && !current.headingEditors?.active
              && (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet)) {
            editorTools.syncEditorControls(current.root, instance);
          }
        }
      });
      current.headingEditors = tools.mountManuscriptHeadings(current.root,editor,tools,thesisFormat(paper).style,[{
        element:current.root.querySelector('.thesis-paper-title'),text:paper.info.title,level:1,format:paper.titleFormat,
        onUpdate(paragraph) {
          paper.titleFormat = paragraph;
          paper.updatedAt = new Date().toISOString();
          scheduleSave(paper);
        },
      }]);
      // A chat or toolbar refresh can remount the same manuscript while the user is editing.
      const saved = restoreEditorSelection;
      restoreEditorSelection = undefined;
      if (saved?.paperId === paper.id && saved.doc === paper.doc) {
        const { state, view } = editor;
        const tr = state.tr.setSelection(saved.bookmark.resolve(state.doc));
        if (saved.marks) tr.setStoredMarks(saved.marks.map(mark => state.schema.markFromJSON(mark)));
        view.dispatch(tr);
        if (saved.focused) view.focus();
      }
      element.removeAttribute('aria-busy');
      editorTools.syncEditorControls(current.root, editor);
      refreshEditor(paper);
      if (manuscriptChatState(paper).fullscreen) {
        element.addEventListener('thesis-pagination-layout', () => restoreScroll(current), { once: true });
      } else restoreScroll(current);
    }).catch(error => { if (mounted === current) element.textContent = `编辑器加载失败。${failMessage(error)}`; });
  }

  function scrollKey(value) { return `${value.paper?.id || ''}:${value.page}`; }
  function restoreScroll(current) {
    const area = current.root.querySelector('[data-thesis-scroll]');
    const position = scrollPositions.get(scrollKey(current));
    if (area && position) {
      const ratio = current.page === 'manuscript' ? manuscriptZoom / position.zoom : 1;
      area.scrollTop = position.top * ratio;
      area.scrollLeft = position.left * ratio;
    } else if (area && current.page === 'dialogue') area.scrollTop = area.scrollHeight;
    if (current.page === 'manuscript' && focusTarget) {
      const id = focusTarget;
      focusTarget = '';
      requestAnimationFrame(() => jump(id));
    }
  }

  function zoomManuscript(value) {
    const root = mounted?.root;
    const area = root?.querySelector('.thesis-paper-scroll');
    const next = Math.max(THESIS_ZOOM.min, Math.min(THESIS_ZOOM.max, value));
    if (!area || next === manuscriptZoom) return;
    const ratio = next / manuscriptZoom;
    const { scrollTop, scrollLeft } = area;
    manuscriptZoom = next;
    area.style.setProperty('--thesis-paper-zoom', next / THESIS_ZOOM.normal);
    area.scrollTop = scrollTop * ratio;
    area.scrollLeft = scrollLeft * ratio;
    root.querySelector('[data-thesis-zoom-value]').textContent = `${next}%`;
    root.querySelector('[data-thesis-action="zoom-out"]').disabled = next === THESIS_ZOOM.min;
    root.querySelector('[data-thesis-action="zoom-in"]').disabled = next === THESIS_ZOOM.max;
  }

  function jump(id) {
    const target = Array.from(mounted?.root.querySelectorAll('[data-thesis-anchor]') || []).find(element => element.dataset.thesisAnchor === id)
      || Array.from(mounted?.root.querySelectorAll('[data-thesis-thesisid]') || []).find(element => element.getAttribute('data-thesis-thesisid') === JSON.stringify(id));
    if (!target) { options.toast('该位置已变更，请在文稿中重新定位。'); return; }
    target.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    // A class mutation inside ProseMirror causes the editor to replace this DOM node.
    target.animate([{ backgroundColor:'var(--tw-soft)' }, { backgroundColor:'var(--tw-soft)' }],
      { duration:1100, id:'thesis-jump-target' });
  }

  function showDialog(title, body, { wide = false, drawer = false, onClose } = {}) {
    dialog?.close();
    const node = document.createElement('dialog');
    const id = `thesis-dialog-${thesisId()}`;
    node.className = `thesis-dialog${wide ? ' is-wide' : ''}${drawer ? ' is-drawer' : ''}`;
    node.setAttribute('aria-labelledby', id);
    node.innerHTML = `<header class="thesis-dialog-header"><h2 id="${id}">${esc(title)}</h2><button type="button" class="thesis-close" data-thesis-action="close" aria-label="关闭">×</button></header><div class="thesis-dialog-content">${body}</div>`;
    document.body.append(node);
    node.addEventListener('close', () => { if (dialog === node) dialog = null; onClose?.(); node.remove(); }, { once: true });
    node.addEventListener('cancel', event => { if (node.dataset.saving) event.preventDefault(); });
    node.addEventListener('click', onClick);
    node.addEventListener('submit', onSubmit);
    node.addEventListener('change', onChange);
    node.addEventListener('input', onInput);
    dialog = node;
    node.showModal();
    return node;
  }

  function papersDialog(query = '') {
    const create = views.button('new', '新建毕设', 'plus', { kind: 'thesis-primary' });
    const importDraft = views.button('import', '从已有稿开始', 'document');
    showDialog('我的毕设', `<div class="thesis-list-tools"><input type="search" data-thesis-search aria-label="搜索论文题目" placeholder="搜索论文题目" value="${esc(query)}"><div class="thesis-list-actions">${create}${importDraft}</div></div><div class="thesis-paper-list" data-thesis-paper-list>${views.paperList([...papers.values()], route()?.id, query, runs)}</div>`, { drawer: true });
  }

  function refreshOpenPaperList() {
    const list = dialog?.querySelector('[data-thesis-paper-list]');
    if (!dialog?.open || !list) return;
    const query = dialog.querySelector('[data-thesis-search]').value;
    list.innerHTML = views.paperList([...papers.values()], route()?.id, query, runs);
  }

  function deletePaperDialog(id) {
    const paper = papers.get(id);
    if (!paper) return;
    if (runs.has(id)) { options.toast('请先停止这篇毕设正在进行的写作任务。'); return; }
    const listSearch = dialog?.querySelector('[data-thesis-search]');
    const query = listSearch?.value || '';
    showDialog('删除毕设', `<form data-thesis-form="delete-paper" data-id="${esc(id)}" data-query="${esc(query)}" ${listSearch ? 'data-from-paper-list' : ''}>
      <p class="thesis-delete-title">删除「${esc(paper.info.title)}」？</p>
      <p class="thesis-muted">这份毕设的正文、对话、版本记录和附件将一并删除。</p>
      <p class="thesis-form-error" data-thesis-form-status role="status"></p>
      <div class="thesis-dialog-footer">${views.button('cancel-delete-paper', '取消', '')}<button type="submit" class="thesis-button thesis-danger-solid">删除毕设</button></div>
    </form>`);
  }

  async function deletePaper(form) {
    const { id, query } = form.dataset;
    const paper = papers.get(id), modal = form.closest('dialog');
    if (!paper || !modal || modal.dataset.saving) return;
    if (runs.has(id)) { formStatus(form, '请先停止这篇毕设正在进行的写作任务。', true); return; }
    modal.dataset.saving = 'true';
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    formStatus(form, '正在删除…');
    const pendingSave = timers.has(id);
    clearTimeout(timers.get(id));
    timers.delete(id);
    try {
      await queued.get(id)?.catch(() => {});
      await store.remove(id, versions.get(id));
    } catch (error) {
      if (pendingSave) scheduleSave(paper);
      formStatus(form, failMessage(error), true);
      return;
    } finally {
      delete modal.dataset.saving;
      submit.disabled = false;
    }
    papers.delete(id);
    versions.delete(id);
    drafts.delete(id);
    for (const file of pendingFiles.values()) if (file.paperId === id) pendingFiles.delete(file.id);
    failedSaves.delete(id);
    if (route()?.id === id) options.go(routeFor());
    else if (!activePaper()) paint();
    for (const page of ['dialogue', 'manuscript']) scrollPositions.delete(scrollKey({ paper, page }));
    if (modal.open) {
      if (form.hasAttribute('data-from-paper-list')) papersDialog(query);
      else modal.close();
    }
    options.toast('已删除这份毕设。');
  }

  function openInfo(editing) {
    if (!store) { options.toast(loadError || '正在打开毕设工作区，请稍候。'); return; }
    const paper = editing ? activePaper() : null;
    const state = { paper, fields: { ...paper?.info }, materials: [...(paper?.materials || [])], uploads: [], processing: false, abort: new AbortController() };
    formState = state;
    const formMarkup = () => views.infoForm({ ...state, editing, projects: options.projects() });
    state.dialog = showDialog(editing ? '论文信息' : '新建毕设', formMarkup(), { wide: true, onClose: () => { state.abort.abort(); if (formState === state) formState = null; } });
  }

  function openImport() {
    if (!store) { options.toast(loadError || '正在打开毕设工作区，请稍候。'); return; }
    const abort = new AbortController();
    const node = showDialog('从已有稿开始', views.importForm(), {
      wide: true, onClose: () => abort.abort()
    });
    const form = node.querySelector('.thesis-import-form');
    const fields = form.querySelector('[data-thesis-import-fields]');
    const preview = form.querySelector('[data-thesis-import-preview]');
    const previewButton = form.querySelector('[value="preview"]');
    const importButton = form.querySelector('[value="import"]');
    let draft, busy = false, suggestedTitle = '';

    const renderPreview = () => {
      preview.innerHTML = views.importPreview(draft);
      previewButton.classList.toggle('thesis-primary', !draft);
      importButton.hidden = !draft;
    };
    const invalidate = () => {
      if (draft) { draft = null; renderPreview(); }
      formStatus(form, '');
    };
    form.addEventListener('change', ({ target }) => {
      if (target.name === 'source') {
        for (const panel of form.querySelectorAll('[data-thesis-import-source]')) {
          panel.hidden = panel.dataset.thesisImportSource !== target.value;
          panel.querySelector('input, textarea').disabled = panel.hidden;
        }
        invalidate();
      } else if (target.name === 'word') invalidate();
    });
    form.addEventListener('input', ({ target }) => {
      if (target.name === 'manuscript') invalidate();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const saving = event.submitter === importButton;
      const values = Object.fromEntries(new FormData(form));
      const file = form.elements.word.files[0];
      if (saving && (!draft || !values.title.trim())) {
        formStatus(form, '请确认章节预览并填写论文题目。', true);
        form.elements.title.focus();
        return;
      }
      if (!saving && values.source === 'word' && !file) {
        formStatus(form, '请先选择要导入的 .docx 文件。', true);
        form.elements.word.focus();
        return;
      }
      busy = fields.disabled = previewButton.disabled = importButton.disabled = true;
      form.setAttribute('aria-busy', 'true');
      if (saving) node.dataset.saving = 'true';
      formStatus(form, saving ? '正在保存文稿…' : '正在识别原稿章节…');
      try {
        if (saving) {
          const paper = createThesis(values);
          updateThesisDocument(paper, draft.doc);
          const { chapters } = thesisDocumentIndex(paper.doc);
          paper.outline = chapters;
          paper.drafted = chapters.map(chapter => chapter.id);
          paper.stage = 'generated';
          recordThesisVersion(paper, '初稿');
          paper.messages.push({ role:'assistant', text:'原稿已导入。你可以直接在文稿里编辑，或告诉我想从哪一节继续写。' });
          await persist(paper);
          papers.set(paper.id, paper);
          node.close();
          options.go(routeFor(paper.id, 'manuscript'));
          return;
        }
        const parsed = values.source === 'text' ? importThesisText(values.manuscript)
          : importThesisWord(await parseAttachment(file, {
            profile:'manuscript', signal:abort.signal,
            onProgress: message => formStatus(form, message)
          }));
        if (!node.open) return;
        draft = parsed;
        const title = form.elements.title;
        if (!title.value.trim() || title.value === suggestedTitle) title.value = draft.title;
        suggestedTitle = draft.title;
        renderPreview();
        formStatus(form, '');
      } catch (error) {
        if (node.open) formStatus(form, failMessage(error), true);
      } finally {
        busy = fields.disabled = previewButton.disabled = importButton.disabled = false;
        form.removeAttribute('aria-busy');
        delete node.dataset.saving;
      }
    });
  }

  function formStatus(node, message, error = false) {
    const status = node?.querySelector('[data-thesis-form-status]');
    if (status) { status.textContent = message; status.classList.toggle('is-error', error); }
  }

  function refreshInfo(state) {
    if (!state.dialog.open) return;
    state.dialog.querySelector('.thesis-dialog-content').innerHTML = views.infoForm({ ...state, editing: Boolean(state.paper), projects: options.projects() });
  }

  async function attachFormFiles(input) {
    const state = formState;
    if (!state || state.processing || !input.files.length) return;
    state.fields = Object.fromEntries(new FormData(input.form));
    const files = Array.from(input.files);
    const kind = input.dataset.thesisFiles;
    state.processing = true;
    refreshInfo(state);
    formStatus(state.dialog, `正在读取 ${files.length} 个文件…`);
    const errors = [];
    for (const file of files) {
      try {
        const { material, upload } = await prepareThesisMaterial(file, kind, { signal: state.abort.signal });
        if (state.abort.signal.aborted) return;
        if (kind === 'template') state.materials = state.materials.filter(item => item.kind !== 'template');
        state.materials.push(material);
        state.uploads.push(upload);
      } catch (error) { if (!state.abort.signal.aborted) errors.push(`${file.name} · ${failMessage(error)}`); }
    }
    state.processing = false;
    refreshInfo(state);
    formStatus(state.dialog, errors.join('\n'), Boolean(errors.length));
  }

  async function submitInfo(form, intent) {
    const state = formState;
    if (!state || state.processing) return;
    const fields = Object.fromEntries(new FormData(form));
    if (!String(fields.title).trim() || !String(fields.student).trim()) { formStatus(state.dialog, '请填写论文题目和学生姓名。', true); return; }
    state.fields = fields;
    state.processing = true;
    refreshInfo(state);
    formStatus(state.dialog, '正在保存论文信息…');
    try {
      const materialIds = new Set(state.materials.map(item => item.id));
      const paper = state.paper || createThesis(fields, state.materials);
      const before = { info: paper.info, materials: paper.materials, updatedAt: paper.updatedAt, directions:paper.directions, draftActivity:paper.draftActivity };
      if (state.paper) {
        paper.info = createThesis(fields).info;
        paper.materials = [...state.materials, ...paper.materials.filter(item => item.searchKind && !materialIds.has(item.id))];
        paper.updatedAt = dateTime();
        if (paper.stage === 'setup' && paper.directions && directionBasis(before) !== directionBasis(paper)) {
          delete paper.directions;
          delete paper.draftActivity;
        }
      }
      try { await persist(paper, state.uploads.filter(item => materialIds.has(item.id))); }
      catch (error) { Object.assign(paper, before); throw error; }
      papers.set(paper.id, paper);
      state.dialog.close();
      const page = state.paper ? route()?.page || 'dialogue' : 'dialogue';
      options.go(routeFor(paper.id, page));
      if (intent === 'generate') void generate(paper);
      else if (state.paper && paper.stage === 'generated') {
        const oldIds = new Set(before.materials.map(item => item.id));
        const submittedIds = paper.materials.filter(item => item.kind !== 'template' && !oldIds.has(item.id)).map(item => item.id);
        if (submittedIds.length) void sendChat(undefined,undefined,false,submittedIds);
      }
    } catch (error) {
      state.processing = false;
      refreshInfo(state);
      formStatus(state.dialog, failMessage(error), true);
    }
  }

  function finishStep(trace, state = 'completed', detail) {
    const step = trace?.steps.findLast(item => !item.endedAt);
    if (!step) return;
    step.state = state;
    step.endedAt = Date.now();
    if (detail) step.detail = detail;
    else if (step.recoveryNote) step.detail = [step.detail, step.recoveryNote].filter(Boolean).join('\n');
    delete step.progressNote;
    delete step.recoveryNote;
  }

  function refreshActivity(run) {
    if (activeRun() !== run) return;
    const slot = mounted?.root.querySelector('[data-thesis-activity-slot]');
    if (!slot) return;
    const scroller = chatScroller();
    const atEnd = scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 100;
    slot.innerHTML = views.activity(run.trace, { open:slot.firstElementChild?.open ?? true, live:true });
    if (atEnd) scroller.scrollTop = scroller.scrollHeight;
  }

  function startStep(run, label, state = 'running', detail = '') {
    run.trace.state = state;
    run.trace.steps.push({ label, state, detail, startedAt:Date.now() });
    refreshActivity(run);
  }

  function setProgress(run, label, state, detail) {
    finishStep(run.trace);
    startStep(run, label, state, detail);
  }

  function resultTrace(run, state = 'completed', detail, lastStepState = state) {
    const trace = structuredClone(run.trace);
    finishStep(trace, lastStepState, detail);
    trace.state = state;
    trace.endedAt = Date.now();
    return trace;
  }

  function activityNote(run, detail, recoveryNote) {
    const step = run.trace.steps.findLast(item => !item.endedAt);
    if (!step) return;
    step.progressNote = detail;
    if (recoveryNote) step.recoveryNote = recoveryNote;
    refreshActivity(run);
  }

  function showContentRepair(run, detail) {
    activityNote(run, `正在请模型校正返回的数据。${detail}`, `已请求模型校正返回的数据。${detail}`);
  }

  async function saveReply(paper, message) {
    paper.messages.push(message);
    try { await persist(paper); }
    catch (error) {
      if (paper.messages.at(-1) === message) paper.messages.pop();
      throw error;
    }
  }

  function rerenderPaper(paper, scrollToEnd = false) {
    refreshOpenPaperList();
    if (route()?.id !== paper.id) {
      if (!activePaper()) paint();
      return;
    }
    if (scrollToEnd) chatScroller()?.scrollTo({ top: 1000000 });
    paint();
    if (scrollToEnd) {
      const scroller = chatScroller();
      const directions = scroller?.querySelector('[data-thesis-form="directions"]');
      if (directions) scroller.scrollTop += directions.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12;
      else scroller?.scrollTo({ top: 1000000 });
    }
  }

  function balanceFor(model) {
    if (!model) return { status:'no-model' };
    if (!isOfficialDeepSeekEndpoint(model.baseUrl)) return { status:'unsupported' };
    const key = options.getKey(model.id);
    if (!key) return { status:'no-key' };
    return balanceRequest?.id === model.id && balanceRequest.baseUrl === model.baseUrl && balanceRequest.key === key
      ? balanceRequest.result : { status:'idle' };
  }

  function usageDetails(paper, run, model) {
    return {
      current: run ? run.usage : paper.usage?.latest,
      total: paper.usage?.total,
      context: run?.context || paper.usage?.context,
      running: Boolean(run),
      balance: balanceFor(model),
      modelLabel: options.modelLabel(model)
    };
  }

  function refreshUsage(paper = activePaper()) {
    if (!sidebarPages.has('dialogue') || !paper || mounted?.paper !== paper || mounted.page !== 'dialogue') return;
    const target = mounted.root.querySelector('[data-thesis-usage-details]');
    if (!target) return;
    const balanceWasFocused = document.activeElement?.dataset.thesisAction === 'refresh-balance' && target.contains(document.activeElement);
    target.innerHTML = views.usageDetails(usageDetails(paper, activeRun(), roleModel('writer')));
    if (balanceWasFocused) target.querySelector('[data-thesis-action="refresh-balance"]:enabled')?.focus({ preventScroll:true });
  }

  async function refreshBalance() {
    const model = roleModel('writer');
    const state = balanceFor(model);
    if (!['idle','ready','error'].includes(state.status)) return;
    const request = { id:model.id, baseUrl:model.baseUrl, key:options.getKey(model.id), result:{ status:'loading' } };
    balanceRequest = request;
    refreshUsage();
    try {
      const result = await queryModelBalance(model, request.key, { signal:AbortSignal.timeout(12000) });
      request.result = { ...result, status:'ready', checkedAt:dateTime() };
    } catch {
      request.result = { status:'error', ...(state.balances ? { balances:state.balances, checkedAt:state.checkedAt, available:state.available } : {}) };
    }
    if (balanceRequest === request) refreshUsage();
  }

  function togglePaperSidebar() {
    const root = mounted?.root;
    const frame = root?.querySelector('[data-thesis-sidebar-layout]');
    if (!frame) return;
    const { page } = mounted;
    const open = !sidebarPages.has(page);
    if (open) sidebarPages.add(page);
    else sidebarPages.delete(page);
    frame.toggleAttribute('data-sidebar-open', open);
    const sidebar = frame.querySelector('#thesis-paper-sidebar');
    sidebar.hidden = !open;
    const trigger = root.querySelector('[data-thesis-sidebar-toggle]');
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      sidebar.querySelector('[data-thesis-action="info"]').focus({ preventScroll:true });
      if (page === 'dialogue') {
        refreshUsage();
        if (balanceFor(roleModel('writer')).status === 'idle') void refreshBalance();
      }
    } else trigger.focus({ preventScroll:true });
  }

  function startRun(paper, label, resume, { reviewOnly = false, draftGeneration = false } = {}) {
    if (runs.has(paper.id)) return null;
    const model = roleModel('writer');
    if (!reviewOnly && !canModel(model)) { options.toast('请先配置可用的写作模型。'); configureRoles(); return null; }
    const trace = resume ? structuredClone(resume) : { startedAt:Date.now(), steps:[] };
    trace.modelLabel = reviewOnly ? (canModel(roleModel('reviewer')) ? options.modelLabel(roleModel('reviewer')) : '本地规则') : options.modelLabel(model);
    const run = { model, controller:new AbortController(), trace, attemptedDownloads:new Set(), draftGeneration };
    function requester(role, label) {
      const assigned = role === 'writer' ? model : roleModel(role);
      if (!canModel(assigned)) return async () => { throw Error(`请在模型设置中配置可用的${label}模型。`); };
      const ask = thesisRequester(assigned, options.getKey(assigned.id), {
        signal: run.controller.signal,
        onRetry(kind, detail) {
          const step = run.trace.steps.findLast(item => !item.endedAt);
          if (!step) return;
          const reason = detail || (kind === 'service' ? '模型服务暂时不可用。' : '模型返回的文稿数据不完整。');
          if (step.modelRetry?.state === 'running') {
            if (!step.modelRetry.reason.includes(reason)) step.modelRetry.reason += reason;
          } else step.modelRetry = { reason, state:'running' };
          delete step.progressNote;
          refreshActivity(run);
        },
        onRequest(payload) {
          run.context = thesisRequestContext(payload, assigned);
          refreshUsage(paper);
          return options.onRequest?.(payload, assigned);
        },
        onUsage({ payload, usage, text }) {
          run.context = thesisRequestContext(payload, assigned, usage);
          const measured = thesisRequestUsage(run.context, usage, text);
          run.usage = addThesisUsage(run.usage, measured);
          paper.usage = { latest:run.usage, context:run.context, total:addThesisUsage(paper.usage?.total, measured) };
          scheduleSave(paper);
          refreshUsage(paper);
        }
      });
      return async (...args) => {
        const step = run.trace.steps.findLast(item => !item.endedAt);
        const previous = step?.modelRetry;
        let received = false;
        try {
          const result = await ask(...args);
          received = true;
          return result;
        } finally {
          if (step?.modelRetry && step.modelRetry !== previous) {
            if (run.controller.signal.aborted) step.modelRetry.state = run.stopRequested ? 'stoppedByUser' : 'stopped';
            else step.modelRetry.state = received ? 'received' : 'failed';
            refreshActivity(run);
          }
        }
      };
    }
    run.ask = !reviewOnly || canModel(model) ? requester('writer','主笔') : undefined;
    run.reviewAsk = canModel(roleModel('reviewer')) ? requester('reviewer','审校') : undefined;
    run.drawingAsk = requester('drawing','SVG 绘图');
    run.roleLabels = Object.fromEntries(['writer','reviewer','drawing'].map(role => [role, options.modelLabel(roleModel(role))]));
    if (label) setProgress(run, label);
    runs.set(paper.id, run);
    rerenderPaper(paper, true);
    return run;
  }

  async function collectResearch(paper, terms, run, { initial = false, request = '', supplemental = false } = {}) {
    if (!supplemental) finishStep(run.trace);
    else {
      const parent = run.trace.steps.findLast(step => !step.endedAt);
      if (parent) delete parent.progressNote;
    }
    startStep(run, '正在检查已有来源和本轮检索需求…');
    try {
      return await readResearch(paper, terms, run, initial, request);
    } catch (error) {
      const stopped = run.controller.signal.aborted;
      finishStep(run.trace, stopped ? 'stopped' : 'failed', stopped ? '已停止本次检索。' : failMessage(error));
      refreshActivity(run);
      throw error;
    }
  }

  async function readResearch(paper, terms, run, initial, request) {
    const signal = run.controller.signal;
    const evidence = await retrieveThesisResearch(paper, terms, { signal, request, plannedOnly:true });
    signal.throwIfAborted();
    const records = storeThesisResearch(paper, evidence, { initial, time:dateTime() });
    const summary = evidence.searches.flatMap(search => search.sources.map(source => {
      const outcome = source.status === 'success' ? `${source.count ?? 0} 条候选` : source.status === 'no-results' ? '无匹配' : '检索未成功';
      return `${source.provider} ${search.reused ? '复用已有记录 · ' : ''}${outcome}`;
    })).join(' · ');
    const searchFailed = evidence.sources.length && evidence.sources.every(source => source.status === 'error');
    const candidates = records.filter(record => record.openDocument && !record.fullTextCoverage && !run.attemptedDownloads.has(record.id));
    let state = searchFailed ? 'skipped' : 'completed';
    let detail = searchFailed ? `${summary}。已跳过本次检索，继续使用已有资料。` : summary;
    const cached = records.filter(record => record.fullTextCoverage).length;
    const metadataOnly = records.filter(record => record.searchKind === 'academic' && !record.openDocument && !record.fullTextCoverage).length;
    if (cached) detail += `。已复用 ${cached} 篇的正文`;
    if (metadataOnly) detail += `。${metadataOnly} 篇仅取得摘要或题录，来源未提供可用的开放全文入口`;
    if (candidates.length) {
      finishStep(run.trace, state, detail);
      startStep(run, '正在下载并阅读开放全文…');
      candidates.forEach(record => run.attemptedDownloads.add(record.id));
      const {read,unread,filesOnly} = await readThesisOpenDocuments(candidates,{signal,readFile,
        saveFile:(id,blob) => pendingFiles.set(id,{id,blob,paperId:paper.id}),
        onProgress:(finished,total) => {
          const step = run.trace.steps.findLast(step => !step.endedAt);
          if (step) step.progressNote = `已处理 ${finished}/${total} 篇。`;
          refreshActivity(run);
        }});
      signal.throwIfAborted();
      state = !unread ? 'completed' : read ? 'partial' : 'skipped';
      detail = [read && `已读取 ${read} 篇开放全文，写作时可按章节查阅正文。`,
        filesOnly && `${filesOnly} 篇已保存原件，正文尚未提取。`,
        unread - filesOnly > 0 && `${unread - filesOnly} 篇未取得开放原文。`,
        unread && '未读取正文的文献仍使用已有摘要或题录。'].filter(Boolean).join('');
    }
    await persist(paper);
    finishStep(run.trace, state, detail);
    refreshActivity(run);
    return { ...evidence, records };
  }

  async function writeDraftSections(paper, run, { request = '', observations, onChapter, existingSkills = [], researchPaper = paper } = {}) {
    const used = new Map(existingSkills.map(skill => [skill.id, skill]));
    // Draft the abstracts last so they can use the body without changing their position.
    const ordered = [...paper.outline.filter(section => section.role !== 'abstract'), ...paper.outline.filter(section => section.role === 'abstract')];
    const goal = paper.draftLengthGoal;
    const parentIds = new Set(paper.outline.filter((section, index) => paper.outline[index + 1]?.level > section.level).map(section => section.id));
    const weighted = ordered.map((section, index) => ({ section, number:index + 1, weight:parentIds.has(section.id) ? 0.35 : section.role === 'abstract' ? 0.45 : 1 }));
    const outlineWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
    const unfinished = weighted.filter(({ section }) => !paper.drafted.includes(section.id));
    async function writeSection(item, recoveryReason) {
      const { section, number, weight } = item;
      run.controller.signal.throwIfAborted();
      const { doc, info, outline, materials, directions, messages, research, cancelledTasks, draftExperiment, experimentAudit } = paper;
      const evidenceIds = (experimentAudit?.metrics || []).flatMap(metric => metric.materialIds);
      const evidence = prioritizeThesisMaterials(materials,[...evidenceIds,...(draftExperiment?.materialIds || []),...(draftExperiment?.sourceIds || [])]);
      const context = structuredClone({ doc, info, outline, materials:evidence, directions, research, cancelledTasks, draftExperiment, experimentAudit, messages:request ? messages?.slice(-8) : undefined });
      const position = doc.content.findIndex(node => blockId(node) === section.id);
      if (position < 0) throw Error(`「${section.title}」的位置已变化。请先恢复该章节，再继续生成。`);
      let counted = goal ? thesisWordCount(doc) : 0;
      const remaining = [weight, ...unfinished.filter(other => other !== item && !paper.drafted.includes(other.section.id)).map(other => other.weight)];
      const estimate = goal ? thesisDraftWordTarget(goal,counted,remaining,outlineWeight) : 0;
      const parts = section.role === 'abstract' ? 1 : Math.max(1, Math.ceil(estimate / THESIS_LENGTH_PART));
      const partWeights = Array.from({ length:parts }, () => remaining[0] / parts);
      const blocks = [];
      for (let part = 0; part < parts; part++) {
        run.controller.signal.throwIfAborted();
        const plannedWeight = [...partWeights.slice(part),...remaining.slice(1)];
        const budget = goal && section.role !== 'abstract' ? { target:Math.min(THESIS_LENGTH_PART,thesisDraftWordTarget(goal,counted,plannedWeight,outlineWeight)) } : undefined;
        const action = recoveryReason ? '正在自动补写' : request ? '正在重新生成' : '正在写作';
        const progress = `${action} ${number}/${paper.outline.length} · ${section.title}`;
        setProgress(run, parts > 1 ? `${progress}（${part + 1}/${parts}）` : progress);
        const result = await draftThesisSection(context, section, run.ask, {
          recoveryReason, recoverySources:recoveryReason ? item.researchRecords : undefined,
          search:recoveryReason ? undefined : async terms => {
            const evidence = await collectResearch(researchPaper, terms, run, { request, supplemental:true });
            item.researchRecords = evidence.records;
            if (researchPaper !== paper) {
              paper.materials = prioritizeThesisMaterials(researchPaper.materials, paper.materials.map(item => item.id));
              paper.research = researchPaper.research;
            }
            return evidence;
          },
          request, observations, deferFigures:true, readFile, signal:run.controller.signal, lengthBudget:budget, draftPart:parts > 1 ? { index:part + 1, total:parts, previousPart:blocks.map(thesisModelText).filter(Boolean).join('\n').slice(-1800) } : undefined,
          onRepair:detail => showContentRepair(run, detail)
        });
        run.controller.signal.throwIfAborted();
        context.doc.content.splice(position + 1 + blocks.length, 0, ...result.blocks);
        blocks.push(...result.blocks);
        if (goal) counted += thesisWordCount({ content:result.blocks });
        for (const skill of result.skills) used.set(skill.id, skill);
      }
      run.controller.signal.throwIfAborted();
      const index = paper.doc.content.findIndex(node => blockId(node) === section.id);
      if (index < 0) throw Error(`「${section.title}」的位置已变化。请先恢复该章节，再继续生成。`);
      const content = [...paper.doc.content];
      content.splice(index + 1, 0, ...blocks);
      updateThesisDocument(paper, { type:'doc', content });
      paper.drafted.push(section.id);
      if (onChapter) await onChapter([...used.values()]);
    }
    const failures = new Map();
    async function attempt(item, recoveryReason) {
      try {
        await writeSection(item, recoveryReason);
        failures.delete(item);
      } catch (error) {
        run.controller.signal.throwIfAborted();
        if (!(error instanceof ThesisModelOutputError)) throw error;
        const reason = error.detail || error.message;
        failures.set(item, reason);
        finishStep(run.trace, recoveryReason ? 'failed' : 'skipped', reason + (recoveryReason ? '本节保留待补。' : '暂时跳过本节，稍后自动补写。'));
        refreshActivity(run);
      }
    }
    async function writeGroup(items) {
      for (const item of items) await attempt(item);
      for (const [item, reason] of [...failures]) await attempt(item, reason);
    }
    const abstracts = unfinished.filter(item => item.section.role === 'abstract');
    await writeGroup(unfinished.filter(item => item.section.role !== 'abstract'));
    let deferred = '';
    if (!failures.size) await writeGroup(abstracts);
    else if (abstracts.length) deferred = `另有 ${abstracts.length} 节摘要将在正文齐全后生成。`;
    let pendingNote = '';
    if (failures.size) {
      const details = [...failures].slice(0, 3).map(([item, reason]) => `「${item.section.title}」${reason}`).join('\n');
      pendingNote = `已保存 ${paper.drafted.length}/${paper.outline.length} 个章节。${failures.size} 节经自动补写仍未完成。\n${details}${failures.size > 3 ? '\n其余原因见执行过程。' : ''}${deferred}\n`;
    }
    return { skills:[...used.values()], pendingNote };
  }

  async function finishDraftFigures(paper, run, skills, request, checkpoint, only) {
    setProgress(run, only ? '正在重试选中的图表…' : '正在规划整篇初稿的图表…');
    const base = structuredClone(paper);
    const restored = !only && paper.visualQueue && matchesDraftBasis(paper,paper.visualQueue.basis) ? paper.visualQueue : null;
    const tails = new Map(restored?.tails || []);
    const expectedAnchors = new Map();
    const failureKey = plan => JSON.stringify([plan.after,plan.kind,plan.caption,plan.datasetId,plan.tableId,plan.x,plan.y,plan.columns]);
    const failures = new Map((paper.visualFailures || []).map(item => [failureKey(item.plan),item]));
    if (only) for (const plan of only) {
      const predecessor = failures.get(failureKey(plan))?.previousId;
      const anchorIndex = paper.doc.content.findIndex(node => blockId(node) === plan.after);
      const predecessorIndex = paper.doc.content.findIndex(node => blockId(node) === predecessor);
      if (anchorIndex >= 0 && predecessorIndex > anchorIndex &&
          paper.doc.content.slice(anchorIndex + 1,predecessorIndex + 1).every(node => ['thesisTable','thesisFigure'].includes(node.type))) {
        tails.set(plan.after,predecessor);
      }
    }
    const initialTails = new Map(tails);
    const placed = new Map();
    let planned = [];
    const completePlan = plan => {
      if (!only && paper.visualQueue) {
        paper.visualQueue.remaining = paper.visualQueue.remaining.filter(item => failureKey(item) !== failureKey(plan));
        paper.visualQueue.basis = draftBasis(paper);
        paper.visualQueue.tails = [...tails];
      }
    };
    try {
      const result = await illustrateThesisDraft(base, run.ask, {
        request, only:only || restored?.remaining, drawingAsk:run.drawingAsk, readFile, signal:run.controller.signal,
        onFigure:caption => setProgress(run, `SVG 绘图 · ${run.roleLabels.drawing} · ${caption}`),
        onRepair:detail => showContentRepair(run, detail),
        async onPlan(plans) {
          planned = plans;
          if (only) return;
          if (draftBasis(base) !== draftBasis(paper)) throw Error('规划图表期间正文或材料已更新，请按最新文稿重试。');
          paper.visualQueue = { remaining:plans.slice(),basis:draftBasis(paper),tails:[...tails] };
          await checkpoint();
        },
        async onArtifact({ after, node, plan, upload }) {
          run.controller.signal.throwIfAborted();
          const target = tails.get(after) || after;
          const before = expectedAnchors.get(after) || base.doc.content.find(item => blockId(item) === after);
          const anchor = paper.doc.content.find(item => blockId(item) === after);
          const index = paper.doc.content.findIndex(item => blockId(item) === target);
          if (!anchor || !before || index < 0 || JSON.stringify(anchor) !== JSON.stringify(before) ||
            directionBasis(paper) !== directionBasis(base)) {
            throw Error('图表所依赖的材料或正文位置已变更，请根据最新文稿重试。');
          }
          const content = [...paper.doc.content];
          if (anchor.type === 'paragraph' && !node.attrs?.missing && !node.attrs?.placeholder) {
            const parts = [...(anchor.content || [])];
            const last = parts.at(-1);
            const punct = last?.type === 'text' ? last.text.match(/[。！？.]$/u)?.[0] || '' : '';
            if (punct) {
              if (last.text.length === punct.length) parts.pop();
              else parts[parts.length-1] = { ...last,text:last.text.slice(0,-1) };
            }
            const priorRef = parts.at(-1)?.type === 'text' && parts.at(-1).text === '）';
            if (priorRef && parts.at(-2)?.type === 'thesisCrossref') {
              parts.pop();
              parts.push({ type:'text',text:'、' });
            } else parts.push({ type:'text',text:'（见' });
            parts.push({ type:'thesisCrossref',attrs:{ targetId:blockId(node) } },{ type:'text',text:'）' + punct });
            const nextAnchor = { ...anchor,content:parts };
            content[content.indexOf(anchor)] = nextAnchor;
            expectedAnchors.set(after,nextAnchor);
          }
          content.splice(index + 1, 0, node);
          if (upload) pendingFiles.set(upload.id,{...upload,paperId:paper.id});
          updateThesisDocument(paper,{ type:'doc',content });
          placed.set(failureKey(plan),blockId(node));
          tails.set(after,blockId(node));
          completePlan(plan);
          await checkpoint();
        }
      });
      run.controller.signal.throwIfAborted();
      if (!only) {
        delete paper.visualQueue;
        delete paper.visualPlanningError;
      }
      if (only) for (const plan of only) failures.delete(failureKey(plan));
      else failures.clear();
      const interrupted = new Map((result.failures || []).map(item => [failureKey(item.plan),item]));
      for (const plan of planned) {
        const key = failureKey(plan);
        if (placed.has(key)) initialTails.set(plan.after,placed.get(key));
        if (interrupted.has(key)) failures.set(key,{ ...interrupted.get(key),previousId:initialTails.get(plan.after) });
      }
      paper.visualFailures = [...failures.values()];
      await checkpoint();
      finishStep(run.trace, result.skipped && !result.count ? 'failed' : 'completed',
        `已插入 ${result.tableCount || 0} 张表和 ${result.figureCount} 幅图。` +
        (result.placeholderCount ? `另有 ${result.placeholderCount} 个图位待补资料。` : '') +
        (result.skipped ? `还有 ${result.skipped} 项未完成，可在「图表与待补」重试。` : ''));
      refreshActivity(run);
      return [...new Map([...skills,...(result.skills || [])].map(skill => [skill.id,skill])).values()];
    } catch (error) {
      run.controller.signal.throwIfAborted();
      if (error.name === 'DraftBasisChangedError') throw error;
      if (!only) paper.visualPlanningError = failMessage(error);
      await checkpoint();
      finishStep(run.trace, 'failed', failMessage(error));
      refreshActivity(run);
      return skills;
    }
  }

  async function independentlyReview(paper, run, checkpoint) {
    const base = structuredClone(paper);
    setProgress(run,run.reviewAsk ? `独立审校 · ${run.roleLabels.reviewer}` : '正在用本地规则核对跨章原句…');
    const result = await reviewThesisDraftIndependently(base,{
      reviewAsk:run.reviewAsk,writeAsk:run.ask,readFile,signal:run.controller.signal,
      onStage:detail => activityNote(run,detail)
    });
    run.controller.signal.throwIfAborted();
    const before = new Map(base.doc.content.map(node => [blockId(node),node]));
    const current = new Map(paper.doc.content.map(node => [blockId(node),node]));
    const conflicted = new Set();
    for (const finding of result.findings.filter(item => item.status === 'applied' || item.status === 'partial')) {
      const changedPassage = finding.relatedPassages?.some(({targetId}) =>
        JSON.stringify(before.get(targetId)) !== JSON.stringify(current.get(targetId)));
      const changedSource = finding.sourceRefs?.some(({id}) =>
        JSON.stringify(base.materials.find(item => item.id === id)) !== JSON.stringify(paper.materials.find(item => item.id === id)));
      if (changedPassage || changedSource) conflicted.add(finding.targetId);
    }
    const edits = result.doc.content.filter(node => !conflicted.has(blockId(node)) && before.get(blockId(node)) !== node)
      .map(node => ({ target:blockId(node),op:'replace',blocks:[node] }));
    const edit = applyThesisEdits(paper.doc,base.doc,edits);
    if (edit.applied.length) {
      if (paper.stage === 'generated' && !hasSavedVersion(paper)) recordThesisVersion(paper,'独立审校前');
      updateThesisDocument(paper,edit.doc);
    }
    for (const item of edit.conflicts) conflicted.add(item.target);
    const summary = conflicted.size
      ? `独立审校发现 ${result.findings.length} 项，已写入 ${edit.applied.length} 处修订。${conflicted.size} 处因正文或依据已改动，保留待核对。`
      : result.summary;
    paper.independentReview = { summary, at:dateTime(), status:result.status, reviewer:run.reviewAsk ? run.roleLabels.reviewer : '本地规则',
      findings:result.findings.map(item => conflicted.has(item.targetId) ? { ...item,status:'pending' } : item) };
    await checkpoint();
    finishStep(run.trace,result.status === 'unavailable' ? 'failed' : 'completed',summary);
  }

  async function reviewDraft(paper, run, skills, chapterIds) {
    const before = thesisDocumentIndex(paper.doc, paper.materials).missing;
    const hasLocalMaterials = paper.materials.some(item => item.kind === 'related');
    const ids = before.filter(item => item.chapterId && (chapterIds
      ? chapterIds.has(item.chapterId) && !isThesisAuthorTask(item)
      : !isThesisAuthorTask(item) || item.category === 'material' && hasLocalMaterials)).map(item => item.id);
    if (!ids.length) return { skills, resolved:0, edits:[] };
    const snapshot = structuredClone(paper);
    const plan = { action:'review', destination:'manuscript', review:{ ids, ...(chapterIds ? { systemOnly:true } : {}) } };
    try {
      const result = await reviseWithThesisDialogue(snapshot, '根据已读的正文和资料，直接修正能核实的术语、行文、结构和引用。完成后删除对应的内部核对记录。证据不足时按可证实的范围表达。', [], run.ask, {
        plan,
        onEdit:section => setProgress(run, `正在修订文稿 · ${section.title}`),
        onRepair:detail => showContentRepair(run, detail),
        onEditFailed:detail => { finishStep(run.trace, 'failed', detail); refreshActivity(run); }
      });
      run.controller.signal.throwIfAborted();
      const edit = applyThesisEdits(paper.doc, snapshot.doc, result.edits);
      if (edit.applied.length) updateThesisDocument(paper, edit.doc);
      const resolved = resolvedIssueCount(before,thesisDocumentIndex(paper.doc,paper.materials).missing);
      return { resolved, edits:result.edits, skills:[...new Map([...skills, ...result.skills].map(skill => [skill.id, skill])).values()] };
    } catch (error) {
      run.controller.signal.throwIfAborted();
      finishStep(run.trace, 'failed', failMessage(error));
      refreshActivity(run);
      return { skills, resolved:0, edits:[] };
    }
  }

  async function finishDraft(paper, run, draftedSkills, request = '', checkpoint = async () => { await persist(paper); syncManuscript(paper); }) {
    if (paper.visualQueue && matchesDraftBasis(paper,paper.visualQueue.basis)) {
      const skills = await finishDraftFigures(paper,run,draftedSkills,request,checkpoint);
      const wordCount = thesisWordCount(paper.doc);
      return { wordCount, skills, resolved:0, lengthNote:'' };
    }
    const reviewed = await reviewDraft(paper,run,draftedSkills);
    let skills = reviewed.skills;
    const goal = paper.draftLengthGoal;
    let wordCount = thesisWordCount(paper.doc);
    let gap = thesisLengthGap(goal,wordCount);
    if (gap) {
      const base = { ...paper };
      const question = [request,'按原定全文篇幅调整完整初稿。优先整理有空间的章节，保留有效证据和研究结论的适用范围。'].filter(Boolean).join('\n');
      setProgress(run,'正在按全文实测字数调整篇幅…','running',`实测 ${wordCount.toLocaleString('zh-CN')} 字，目标 ${thesisLengthLabel(goal)}。`);
      try {
        const adjusted = await adjustThesisLength(base,question,{ action:'revise',documentLength:goal },run.ask,{
          draft:true, signal:run.controller.signal,
          onEdit:section => setProgress(run,`正在调整「${section.title}」的篇幅…`),
          onRepair:detail => showContentRepair(run,detail)
        });
        run.controller.signal.throwIfAborted();
        const edit = applyThesisEdits(paper.doc,base.doc,adjusted.edits);
        if (edit.conflicts.length) throw Error('调整期间文稿已更新，当前内容已保留。');
        wordCount = thesisWordCount(paper.doc);
        gap = thesisLengthGap(goal,wordCount);
        const newCount = thesisWordCount(edit.doc);
        const newGap = thesisLengthGap(goal,newCount);
        if (newGap < gap) {
          updateThesisDocument(paper,edit.doc);
          wordCount = newCount;
          gap = newGap;
          skills = [...new Map([...skills,...adjusted.skills].map(skill => [skill.id,skill])).values()];
        }
        finishStep(run.trace,'completed',`实测全文 ${wordCount.toLocaleString('zh-CN')} 字。`);
      } catch (error) {
        run.controller.signal.throwIfAborted();
        wordCount = thesisWordCount(paper.doc);
        gap = thesisLengthGap(goal,wordCount);
        finishStep(run.trace,'failed',failMessage(error));
      }
      refreshActivity(run);
    }
    await independentlyReview(paper,run,checkpoint);
    if (paper.draftExperiment?.status === 'ready' && !paper.draftExperiment.illustrated) {
      await placeInitialExperiment(paper,run,checkpoint,{ workingCopy:Boolean(request), request });
    }
    skills = await finishDraftFigures(paper,run,skills,request,checkpoint);
    wordCount = thesisWordCount(paper.doc);
    gap = thesisLengthGap(goal,wordCount);
    const lengthNote = gap ? `篇幅目标为 ${thesisLengthLabel(goal)}，当前${wordCount < goal.min ? '还差' : '超出'} ${gap.toLocaleString('zh-CN')} 字。` : '';
    return { wordCount, skills, resolved:reviewed.resolved, lengthNote };
  }

  async function saveDirectionReview(paper, planning, trace, checkpoint) {
    if (checkpoint) {
      await saveCheckpoint(paper, 'pendingRegeneration', { ...checkpoint, directions:planning, activity:trace });
      return;
    }
    const previous = { directions:paper.directions, draftActivity:paper.draftActivity };
    paper.directions = planning;
    paper.draftActivity = trace;
    try { await persist(paper); }
    catch (error) { Object.assign(paper, previous); throw error; }
  }

  async function reviewDraftDirections(paper, run, checkpoint) {
    const current = (checkpoint ? checkpoint.directions : paper.directions) || { rounds:0, answers:[] };
    if (current.complete && current.rounds > 0) return true;
    setProgress(run, '正在用 Grill Me 整理方向确认问题…');
    const basis = directionBasis(paper);
    const limit = Math.min(THESIS_DIRECTION_LIMITS.perRound, THESIS_DIRECTION_LIMITS.total - current.answers.length);
    let questions;
    try {
      questions = await planThesisDirections({ ...paper, directions:current }, run.ask, limit, {
        request:checkpoint?.question, previousAnswers:paper.directions?.answers
      });
    }
    catch {
      run.controller.signal.throwIfAborted();
      questions = [];
    }
    run.controller.signal.throwIfAborted();
    if (directionBasis(paper) !== basis) throw Error('论文信息已更新。可以根据更新后的信息继续生成初稿。');
    if (!questions.length && !current.rounds) questions = [defaultThesisDirection(Boolean(checkpoint))];
    const waiting = questions.length > 0;
    finishStep(run.trace, 'completed', waiting ? `已准备 ${questions.length} 个需要你决定的问题。` : '已按本轮选择确认写作方向。');
    if (waiting) setProgress(run, '等待你确认写作方向', 'waiting');
    await saveDirectionReview(paper, { ...current, questions, complete:!waiting }, structuredClone(run.trace), checkpoint);
    return !waiting;
  }

  async function submitDirections(form, intent) {
    const paper = activePaper(), review = pendingThesisDirections(paper);
    if (!review || runs.has(paper.id) || form.dataset.saving) return;
    const { planning, checkpoint } = review;
    const skip = intent === 'skip';
    const stale = checkpoint && !matchesDraftBasis(paper,checkpoint.basis);
    const cancel = checkpoint && (intent === 'cancel' || stale);
    if (!cancel && !canModel()) {
      formStatus(form, '配置写作模型后即可确认方向并继续。', true);
      configureRoles();
      return;
    }
    const input = new FormData(form);
    const selections = [];
    if (!skip && !cancel) for (const question of planning.questions) {
      const choice = input.get(`answer-${question.id}`);
      const value = choice === 'custom' ? String(input.get(`custom-${question.id}`) || '').trim().slice(0, 280)
        : /^\d$/.test(choice || '') ? question.options[Number(choice)]?.label : '';
      if (!value) { formStatus(form, `请确认「${question.title}」。`, true); return; }
      selections.push({ key:question.key, title:question.title, value });
    }
    form.dataset.saving = 'true';
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    const answers = [...planning.answers, ...selections], rounds = planning.rounds + 1;
    const next = { answers, rounds, questions:[], complete:skip || rounds >= THESIS_DIRECTION_LIMITS.rounds || answers.length >= THESIS_DIRECTION_LIMITS.total };
    const trace = review.trace ? structuredClone(review.trace) : undefined;
    finishStep(trace, skip ? 'skipped' : 'completed', skip ? '按当前已提供的信息继续。' : selections.map(({ title, value }) => `${title} · ${value}`).join('\n'));
    try {
      if (cancel) await saveCheckpoint(paper, 'pendingRegeneration', null);
      else await saveDirectionReview(paper, next, trace, checkpoint);
    }
    catch (error) {
      formStatus(form, failMessage(error), true);
      return;
    } finally {
      delete form.dataset.saving;
      for (const button of form.querySelectorAll('button')) button.disabled = false;
    }
    rerenderPaper(paper);
    if (cancel) {
      options.toast(stale ? '论文信息或正文已更新。可以按最新内容重新生成初稿。' : '已取消本轮重新生成，当前文稿已保留。');
    } else if (checkpoint) await sendChat(null, paper.pendingRegeneration);
    else await generate(paper);
  }

  async function runInitialExperiment(paper,run,{ request = '', directions, metrics, instruction }) {
    const signal = run.controller.signal;
    const requirements = [paper.info.requirements,request].filter(Boolean).join('\n');
    const simulation = isThesisSimulation(requirements);
    const selectedIds = new Set(metrics.filter(metric => metric.status === 'compute').flatMap(metric => metric.materialIds));
    const rawInputs = paper.materials.filter(isExperimentInput);
    const selectedInputs = paper.materials.filter(item => selectedIds.has(item.id) && item.kind === 'related' && /\.(csv|tsv)$/iu.test(item.name));
    const uploads = selectedInputs.length ? selectedInputs : rawInputs;
    const requirePublic = usesPublicExperimentData(requirements);
    const previous = { experiment:paper.draftExperiment, materials:paper.materials };
    let prepared, dataset, reason;
    setProgress(run,'正在准备初稿的计算实验…');
    try {
      if (!options.desktopAvailable?.()) throw Error('计算实验需要研迹桌面版。');
      if (thesisResearchEnabled(paper) && (requirePublic || !uploads.length && !simulation)) {
        const datasetCandidate = item => item.searchKind === 'dataset' && item.bibliography?.doi;
        if (requirePublic && !paper.materials.some(datasetCandidate) && !paper.research?.terms?.dataset) {
          await collectResearch(paper,{ dataset:paper.research?.terms?.academic || paper.info.title },run,{request});
        }
        const candidates = paper.materials.filter(datasetCandidate);
        if (candidates.length) {
          setProgress(run,'正在下载公开数据集的原始表格…');
          const tables = await Promise.all(candidates.slice(0,4).map(source =>
            readThesisDatasetTable(source,{ signal }).catch(() => null)));
          signal.throwIfAborted();
          dataset = await selectThesisExperimentDataset(paper,tables.filter(Boolean),run.ask);
        }
      }
      const inputs = await experimentInputFiles(uploads,signal);
      if (dataset) inputs.push({ name:dataset.name, bytes:dataset.bytes });
      const context = {
        title:paper.info.title, simulation,
        directions:(directions?.answers || []).map(({ title,value }) => ({title,value})),
        metrics, instruction,
        previousOutputs:paper.materials.filter(item => item.experiment).map(item => item.name),
        ...(dataset ? { publicDataset:{ name:dataset.name, title:dataset.source.name, doi:dataset.source.bibliography.doi,
          url:dataset.url, columns:dataset.columns, license:dataset.license } } : {})
      };
      if (requirePublic && !dataset) {
        reason = thesisResearchEnabled(paper) ? '没有找到与任务相符且可下载的公开 CSV 或 TSV 数据。' : '当前论文设置关闭了联网检索。';
      } else {
        ({ prepared, reason } = await executeThesisExperiment(paper,requirements,run,inputs,{ experimentContext:context }));
      }
    } catch (error) {
      signal.throwIfAborted();
      reason = failMessage(error);
    }
    const existing = paper.materials.filter(item => item.experiment?.sha256);
    const outputs = (prepared?.attachments || []).map(({ material,upload }) => {
      const same = existing.find(item => item.name === material.name && item.experiment.sha256 === material.experiment.sha256);
      return same ? { material:{ ...material,id:same.id }, upload:{ ...upload,id:same.id } } : { material, upload };
    });
    const previousRun = previous.experiment?.status === 'ready' ? previous.experiment : null;
    if (outputs.length) {
      paper.draftExperiment = {
        status:'ready', materialIds:[...new Set([...(previousRun?.materialIds || []),...outputs.map(item => item.material.id)])],
        sourceIds:[...new Set([...(previousRun?.sourceIds || []),...(dataset ? [dataset.source.id] : [])])],
        inputMaterialIds:[...new Set([...(previousRun?.inputMaterialIds || []),...uploads.map(item => item.id)])],
        simulation, provenance:[...(previousRun?.provenance || []),...prepared.provenance]
      };
    } else {
      paper.draftExperiment = previousRun ? { ...previousRun, reason } : { status:'unavailable', materialIds:[], sourceIds:[], simulation, reason };
    }
    const files = outputs.map(item => item.upload);
    if (outputs.length) {
      const byId = new Map(paper.materials.map(item => [item.id,item]));
      for (const {material} of outputs) byId.set(material.id,material);
      paper.materials = [...byId.values()];
      if (dataset) {
        paper.materials = paper.materials.map(item => item.id === dataset.source.id ? {
          ...item, dataUrl:dataset.url, datasetFileName:dataset.name, datasetLicense:dataset.license, evidence:'已读取公开数据原件'
        } : item);
        files.push({ id:dataset.source.id, blob:new File([dataset.bytes],dataset.name,{type:'text/plain'}) });
      }
    }
    try { await persist(paper,files); }
    catch (error) {
      paper.draftExperiment = previous.experiment;
      paper.materials = previous.materials;
      throw error;
    }
    finishStep(run.trace,outputs.length ? 'completed' : 'skipped', outputs.length
      ? `已读取并核验 ${outputs.length} 份产物：${outputs.map(item => item.material.name).join('、')}。` : reason);
    refreshActivity(run);
    return { outputs, reason };
  }

  async function ensureExperimentEvidence(paper,run,{ request = '', outline = paper.outline, directions = paper.directions } = {}) {
    const signal = run.controller.signal;
    if (!options.desktopAvailable?.() && !paper.experimentAudit) {
      // Web-only writers retain the explicit experiment status and can use uploaded evidence.
      if (thesisDesktopIntent([paper.info.requirements,request].join('\n')) === 'experiment' && !paper.draftExperiment) {
        await runInitialExperiment(paper,run,{request,directions,metrics:[],instruction:''});
      }
      return;
    }
    const scope = () => ({ ...paper, outline, directions });
    let basis = thesisExperimentAuditBasis(scope(),request);
    let plan = paper.experimentAudit;
    if (plan?.basis === basis && plan.action === 'none' && await thesisAuditEvidenceAvailable(paper,plan,{readFile,signal})) return;
    const knownOutputs = new Set(paper.materials.filter(item => item.experiment?.sha256).map(item => item.name + '/' + item.experiment.sha256));
    let roundLimit, unchangedRuns = 0;
    for (let attempt = 0; ; attempt++) {
      setProgress(run,attempt ? '正在读回实验产物，复核各项指标…' : '正在核对写作要求、指标与原始数据…');
      const verifyPrevious = attempt > 0 || plan?.basis === basis && plan.action === 'run';
      plan = await auditThesisExperiment(scope(),run.ask,{request,previous:plan,verifyPrevious,readFile,signal});
      signal.throwIfAborted();
      if (basis !== thesisExperimentAuditBasis(scope(),request)) throw Error('实验核查期间论文要求或资料已更新，请按最新资料继续。');
      await saveCheckpoint(paper,'experimentAudit',{ ...plan, basis });
      const detail = plan.metrics.map(metric => `${metric.name} · ${experimentStatusLabels[metric.status]}：${metric.detail}`).join('\n');
      finishStep(run.trace,'completed',detail || '当前写作任务无需新增实验数据。');
      refreshActivity(run);
      if (plan.action !== 'run') return;
      const remaining = plan.metrics.filter(item => item.status === 'compute');
      roundLimit ??= Math.min(12,Math.max(2,remaining.length + 1));
      if (attempt >= roundLimit || unchangedRuns >= 2) throw Error('已保留核验过的产物。仍缺少以下结果：' + remaining.map(item => item.name).join('、') + '。可以继续补做剩余项。');
      const { outputs, reason } = await runInitialExperiment(paper,run,{request,directions,...plan});
      if (!outputs.length) throw Error(reason || '本轮没有生成新的可验证产物，已有文稿和实验记录已保存。');
      const previousCount = knownOutputs.size;
      for (const {material} of outputs) knownOutputs.add(material.name + '/' + material.experiment.sha256);
      unchangedRuns = knownOutputs.size === previousCount ? unchangedRuns + 1 : 0;
      basis = thesisExperimentAuditBasis(scope(),request);
    }
  }

  async function placeInitialExperiment(paper,run,checkpoint,{ workingCopy = false, request = '' } = {}) {
    const signal = run.controller.signal;
    const experiment = paper.draftExperiment;
    const basis = draftBasis(paper);
    let note, doc = paper.doc;
    setProgress(run,'正在将已核验的计算实验图表插入初稿…');
    try {
      const prepared = await readStoredThesisExperiment(paper,experiment,{readFile,signal});
      const { tables, charts, images } = await thesisExperimentFallbackArtifacts(prepared,{signal});
      const objects = [...tables,...images,...charts];
      if (objects.length) {
        const requirements = [paper.info.requirements,request].filter(Boolean).join('\n');
        let placement = await planThesisExperimentPlacement(paper,requirements,prepared.grounding,run.ask,{
          onRepair:detail => showContentRepair(run,detail)
        });
        if (!placement && !/(?:第\s*[一二三四五六七八九十\d]+\s*[章节]|(?:放|插|写|加)[^。！？\n]{0,10}[「“《])/u.test(requirements)) {
          const resultSections = thesisBodyChapters(paper).filter(chapter => chapter.role === 'results');
          if (resultSections.length === 1) {
            const [section] = resultSections;
            const index = doc.content.findIndex(node => blockId(node) === section.id);
            const end = thesisSectionEnd(doc.content,index,section.level);
            const last = doc.content.slice(index,end).findLast(node => node.type === 'paragraph' && thesisNodeText(node).trim());
            placement = { after:blockId(last) || section.id, chapter:section.title };
          }
        }
        ensureDraftCurrent(paper,basis,run);
        if (placement) {
          doc = insertThesisExperimentObjects(paper.doc,placement.after,objects,{
            simulation:experiment.simulation, sourceIds:experiment.sourceIds
          });
          await verifyThesisFigureChanges(paper,doc,readFile);
          note = `已将计算实验结果插入「${placement.chapter}」。`;
        }
      }
      if (!note) note = '计算实验产物已保存为论文资料，未找到合适的插入位置或图表。';
    } catch (error) {
      signal.throwIfAborted();
      doc = paper.doc;
      note = '计算实验产物已保存为论文资料。' + failMessage(error);
    }
    ensureDraftCurrent(paper,basis,run);
    const next = manuscriptRevision(paper,doc);
    if (next) {
      next.draftExperiment = { ...experiment, illustrated:true, note };
      if (workingCopy) {
        Object.assign(paper,next);
        await checkpoint();
      } else await commitManuscriptRevision(paper,next);
    } else {
      paper.draftExperiment = { ...experiment, illustrated:true, note };
      try { await checkpoint(); }
      catch (error) { paper.draftExperiment = experiment; throw error; }
    }
    finishStep(run.trace,next ? 'completed' : 'partial',note);
    refreshActivity(run);
  }

  async function generate(paper) {
    if (!paper || paper.stage === 'generated' || paper.directions?.questions?.length || runs.has(paper.id)) return;
    const run = startRun(paper, paper.draftActivity ? '' : '正在整理论文信息与已有资料…', paper.draftActivity, { draftGeneration:true });
    if (!run) return;
    const experiment = thesisDesktopIntent(paper.info.requirements) === 'experiment';
    try {
      if (!paper.outline.length) {
        if (!paper.directions && paper.info.projectId) {
          const projectSources = await options.projectSources(paper.info.projectId);
          for (const source of projectSources) if (!paper.materials.some(item => item.id === source.id)) paper.materials.push(source);
        }
        run.controller.signal.throwIfAborted();
        if (!await reviewDraftDirections(paper, run)) return;
        setProgress(run, '正在规划论文目录…');
        let lengthGoal;
        const outline = await planThesisDraft(paper, run.ask, {
          deferFigures:true, experiment, onRepair:detail => showContentRepair(run, detail),
          onLengthGoal(goal) { lengthGoal = goal; },
          onSearchTerms(terms) { paper.research = { ...paper.research, terms }; }
        });
        run.controller.signal.throwIfAborted();
        paper.outline = outline;
        paper.draftLengthGoal = lengthGoal;
        paper.stage = 'drafting';
        const previous = paper.doc.content.filter(node => node.type !== 'paragraph' || thesisNodeText(node).trim());
        updateThesisDocument(paper, { type: 'doc', content: [...previous, ...outline.map(thesisHeading)] });
        await persist(paper);
        rerenderPaper(paper);
      }
      if (experiment && !paper.research?.initial && !paper.research?.terms?.dataset && thesisResearchEnabled(paper) &&
          (usesPublicExperimentData(paper.info.requirements) || !paper.materials.some(isExperimentInput) && !isThesisSimulation(paper.info.requirements))) {
        paper.research = { ...paper.research, terms:{ ...paper.research?.terms, dataset:paper.research?.terms?.academic || paper.info.title } };
      }
      const needsFullText = paper.materials.some(item => item.openDocument && !item.fullTextCoverage);
      if ((!paper.research?.initial || needsFullText) && thesisResearchEnabled(paper) && (paper.research?.terms?.academic || paper.research?.terms?.web || paper.research?.terms?.dataset)) {
        await collectResearch(paper, paper.research.terms, run, { initial:true });
      }
      await ensureExperimentEvidence(paper,run);
      const { skills:draftedSkills, pendingNote } = await writeDraftSections(paper, run, { onChapter: async () => {
        await persist(paper);
        syncManuscript(paper);
      } });
      if (pendingNote) {
        delete paper.draftActivity;
        await saveReply(paper, { role:'assistant', text:pendingNote + '点击“继续生成初稿”可补写剩余章节。', error:!paper.drafted.length,
          trace:resultTrace(run, paper.drafted.length ? 'partial' : 'failed') });
        return;
      }
      const { wordCount, skills, resolved, lengthNote } = await finishDraft(paper,run,draftedSkills);
      setProgress(run, '正在保存完整初稿…');
      const before = { stage:paper.stage, versions:paper.versions, draftActivity:paper.draftActivity };
      paper.stage = 'generated';
      paper.versions = [...paper.versions];
      delete paper.draftActivity;
      recordThesisVersion(paper, '初稿');
      const index = thesisDocumentIndex(paper.doc, paper.materials);
      try {
        const pending = thesisAuthorTasks(index.missing).length;
        const followUp = pending ? `还有 ${pending} 项需要你补充或确认，可在「图表与待补」查看。`
          : '可以打开文稿编辑，或在这里提出修改要求。';
        const experimentNote = paper.draftExperiment?.status === 'unavailable' ? `计算实验没有取得经核验的结果。${paper.draftExperiment.reason || ''}` : paper.draftExperiment?.note || '';
        await saveReply(paper, { role:'assistant', text:`初稿已生成，共 ${index.chapters.length} 个章节，${wordCount.toLocaleString('zh-CN')} 字。${experimentNote}${lengthNote}${resolved ? `已自行处理 ${resolved} 项。` : ''}${paper.independentReview?.summary || ''}${paper.visualPlanningError || paper.visualFailures?.length ? '部分图表需要在「图表与待补」重试。' : ''}${followUp}`, updatedIds:[index.chapters[0]?.id].filter(Boolean), skills, trace:resultTrace(run) });
      } catch (error) { Object.assign(paper, before); throw error; }
    } catch (error) {
      const stopped = run.controller.signal.aborted;
      delete paper.draftActivity;
      paper.messages.push({ role:'assistant', text:stopped ? '已停止生成。已经写好的章节已保留。' : failMessage(error), error:!stopped,
        trace:resultTrace(run, stopped ? 'stopped' : 'failed', error instanceof ThesisModelOutputError ? error.detail : undefined) });
      await persistQuietly(paper);
    } finally { runs.delete(paper.id); rerenderPaper(paper, true); }
  }

  async function saveCheckpoint(paper, key, next) {
    const previous = paper[key];
    paper[key] = next;
    try { await persist(paper); }
    catch (error) {
      paper[key] = previous;
      throw error;
    }
  }

  function ensureDraftCurrent(paper, basis, run) {
    run.controller.signal.throwIfAborted();
    if (!matchesDraftBasis(paper,basis)) {
      throw Object.assign(Error('生成期间论文信息或正文已更新。已保留你当前的文稿。'), { name:'DraftBasisChangedError' });
    }
  }

  async function regenerateDraft(paper, snapshot, question, run, { resume, search, sourceIds, observations, lengthGoal }) {
    let checkpoint = resume && paper.pendingRegeneration?.question === question ? paper.pendingRegeneration : null;
    if (!checkpoint) {
      checkpoint = {
        question, basis:draftBasis(snapshot), drafted:[], skills:[], sourceIds, observations,
        terms:thesisDialogueSearchRequested({ action:'regenerate', search }) ? search : null, lengthGoal,
        directions:{ rounds:0, answers:[] }
      };
      await saveCheckpoint(paper, 'pendingRegeneration', checkpoint);
    }
    const ensureCurrent = () => ensureDraftCurrent(paper, checkpoint.basis, run);
    ensureCurrent();

    if (checkpoint.directions && !checkpoint.directions.complete) {
      if (!await reviewDraftDirections(paper, run, checkpoint)) return;
      checkpoint = paper.pendingRegeneration;
      ensureCurrent();
    }
    const selection = checkpoint.directions?.answers || [];
    const directions = selection.length ? {
      ...checkpoint.directions,
      answers:[...new Map([...(snapshot.directions?.answers || []), ...selection].map(answer => [answer.key, answer])).values()]
    } : snapshot.directions;
    if (!checkpoint.outline) {
      let terms = checkpoint.terms, goal = checkpoint.lengthGoal;
      setProgress(run, '正在重新规划论文目录…');
      const outline = await planThesisDraft({ ...snapshot, directions }, run.ask, {
        request:question, deferFigures:true, onRepair:detail => showContentRepair(run, detail),
        onLengthGoal(value) { goal ??= value; },
        ...(terms === undefined ? { onSearchTerms(value) { terms = value; } } : {})
      });
      ensureCurrent();
      checkpoint = { ...checkpoint, outline, terms, lengthGoal:goal, doc:{ type:'doc', content:outline.map(thesisHeading) } };
      await saveCheckpoint(paper, 'pendingRegeneration', checkpoint);
    }
    if (!checkpoint.researched && (checkpoint.terms?.academic || checkpoint.terms?.web || checkpoint.terms?.dataset) && thesisResearchEnabled(snapshot, question)) {
      await collectResearch(paper, checkpoint.terms, run, {request:question});
      ensureCurrent();
      checkpoint = { ...checkpoint, researched:true };
      await saveCheckpoint(paper, 'pendingRegeneration', checkpoint);
    }
    const { outline, doc } = checkpoint;
    await ensureExperimentEvidence(paper,run,{request:question,outline,directions});
    ensureCurrent();
    if (checkpoint.drafted.length) {
      setProgress(run, '正在读取续写进度…');
      finishStep(run.trace, 'completed', `已保留 ${checkpoint.drafted.length}/${outline.length} 个章节。`);
    }
    const draft = {
      id:paper.id, info:snapshot.info, directions, materials:structuredClone(prioritizeThesisMaterials(paper.materials, sourceIds)), messages:snapshot.messages,
      research:paper.research, outline, doc, versions:[], experimentAudit:paper.experimentAudit,
      draftExperiment:paper.draftExperiment ? { ...paper.draftExperiment, illustrated:checkpoint.experimentIllustrated === true } : undefined,
      independentReview:checkpoint.independentReview, visualFailures:checkpoint.visualFailures, visualQueue:checkpoint.visualQueue, drafted:[...checkpoint.drafted], draftLengthGoal:checkpoint.lengthGoal, cancelledTasks:snapshot.cancelledTasks, revision:checkpoint.draftRevision || 0
    };
    const { skills:draftedSkills, pendingNote } = await writeDraftSections(draft, run, { request:question, researchPaper:paper, observations:checkpoint.observations, existingSkills:checkpoint.skills, onChapter:async used => {
      ensureCurrent();
      checkpoint = { ...checkpoint, doc:draft.doc, drafted:[...draft.drafted], skills:used };
      await saveCheckpoint(paper, 'pendingRegeneration', checkpoint);
    } });
    if (pendingNote) {
      ensureCurrent();
      await saveReply(paper, { role:'assistant', text:pendingNote + '当前文稿已保留，继续本次任务时只补写剩余章节。',
        error:!draft.drafted.length, retry:{ question, regenerating:true, sourceIds },
        trace:resultTrace(run, draft.drafted.length ? 'partial' : 'failed') });
      return;
    }
    const { wordCount, skills, resolved, lengthNote } = await finishDraft(draft,run,draftedSkills,question,async () => {
      ensureCurrent();
      checkpoint = { ...checkpoint, doc:draft.doc, draftRevision:draft.revision, experimentIllustrated:draft.draftExperiment?.illustrated, visualQueue:draft.visualQueue, independentReview:draft.independentReview, visualFailures:draft.visualFailures };
      await saveCheckpoint(paper,'pendingRegeneration',checkpoint);
    });
    setProgress(run, '正在核对当前文稿版本…');
    ensureCurrent();
    const next = manuscriptRevision(paper, draft.doc, hasSavedVersion(paper) ? '' : '编辑修改');
    if (!next) {
      setProgress(run, '正在保存回复…');
      const previousDirections = paper.directions;
      const previousReview = paper.independentReview;
      paper.independentReview = draft.independentReview;
      paper.pendingRegeneration = null;
      paper.directions = directions;
      try { await saveReply(paper, { role:'assistant', text:`重新生成的正文与当前文稿相同。${lengthNote}`, skills, trace:resultTrace(run) }); }
      catch (error) { paper.pendingRegeneration = checkpoint; paper.directions = previousDirections; paper.independentReview = previousReview; throw error; }
      return;
    }
    const index = thesisDocumentIndex(next.doc, paper.materials);
    next.independentReview = draft.independentReview;
    next.visualFailures = draft.visualFailures;
    next.visualPlanningError = draft.visualPlanningError;
    next.visualQueue = draft.visualQueue;
    next.outline = outline;
    next.drafted = draft.drafted;
    next.draftLengthGoal = draft.draftLengthGoal;
    next.draftExperiment = draft.draftExperiment;
    next.directions = directions;
    next.pendingRegeneration = null;
    recordThesisVersion(next, '初稿');
    setProgress(run, '正在保存重新生成的初稿…');
    next.messages = [...paper.messages, { role:'assistant', text:`初稿已重新生成并保存，共 ${index.chapters.length} 个章节，${wordCount.toLocaleString('zh-CN')} 字。${lengthNote}${resolved ? `已自行处理 ${resolved} 项待办。` : ''}${draft.independentReview?.summary || ''}${draft.visualPlanningError || draft.visualFailures?.length ? '部分图表需要在「图表与待补」重试。' : ''}`, updatedIds:[index.chapters[0]?.id].filter(Boolean), skills, trace:resultTrace(run) }];
    await commitManuscriptRevision(paper, next);
  }

  async function continueDraft(paper, snapshot, question, run, { plan, sourceIds, checkpoint }) {
    if (checkpoint) ensureDraftCurrent(paper, checkpoint.basis, run);
    if (!checkpoint?.placementValidated) {
      const completed = checkpoint?.sections.slice(0, checkpoint.completed) || [];
      const bodyIds = new Set(thesisBodyChapters(snapshot).map(chapter => chapter.id));
      if (completed.some(section => !bodyIds.has(section.id))) {
        throw Object.assign(Error('上次续写已经写到了参考文献等文末附属部分。请先从版本记录恢复续写前的正文。'), { name:'DraftBasisChangedError' });
      }
      const proposed = checkpoint ? {
        after:checkpoint.after,
        sections:checkpoint.sections.slice(checkpoint.completed).map(section =>
          section.existing ? { existingId:section.id, brief:section.brief, skillIds:section.skillIds } : section)
      } : plan.continuation;
      setProgress(run, '正在核对续写位置…');
      let continuation = thesisContinuationPlan(snapshot, proposed);
      if (!continuation) {
        continuation = await repairThesisContinuationPlan(snapshot, question, proposed, run.ask);
        run.controller.signal.throwIfAborted();
      }
      if (!continuation) {
        await saveReply(paper, { role:'assistant', text:'请告诉我从正文的哪一节接着写，或指出要补写的已有章节。', trace:resultTrace(run) });
        return;
      }
      const firstAttempt = {
        question, basis:draftBasis(snapshot), completed:0, skills:[], observations:plan?.observations,
        searched:!(thesisResearchEnabled(snapshot) && thesisDialogueSearchRequested(plan)), terms:plan?.search
      };
      checkpoint = {
        ...(checkpoint || firstAttempt), after:continuation.after,
        sections:[...completed, ...continuation.sections.map(section => ({
          ...section, skillIds:[...new Set([...(section.skillIds || []), ...scopedThesisSkillIds(plan, section.id, completed.length + continuation.sections.length > 1)])]
        }))], placementValidated:true
      };
      ensureDraftCurrent(paper, checkpoint.basis, run);
      await saveCheckpoint(paper, 'pendingContinuation', checkpoint);
    }
    ensureDraftCurrent(paper, checkpoint.basis, run);
    if (!checkpoint.searched) {
      await collectResearch(paper, checkpoint.terms, run, {request:question});
      ensureDraftCurrent(paper, checkpoint.basis, run);
      checkpoint = { ...checkpoint, searched:true };
      await saveCheckpoint(paper, 'pendingContinuation', checkpoint);
    }

    const { sections } = checkpoint;
    const added = sections.filter(section => !section.existing);
    const addedIds = new Set(added.map(section => section.id));
    const outline = [...thesisBodyChapters(snapshot).filter(section => !addedIds.has(section.id)),...added];
    await ensureExperimentEvidence(paper,run,{request:question,outline});
    ensureDraftCurrent(paper, checkpoint.basis, run);
    for (let index = checkpoint.completed; index < sections.length; index++) {
      ensureDraftCurrent(paper, checkpoint.basis, run);
      const section = sections[index];
      const anchorId = section.existing ? section.id : checkpoint.after;
      const content = paper.doc.content;
      const endOfBody = thesisBodyEnd(paper.doc);
      const anchorIndex = anchorId ? content.findIndex(node => blockId(node) === anchorId && node.type === 'heading') : -1;
      if (anchorId && (anchorIndex < 0 || anchorIndex >= endOfBody)) throw Error('续写位置不在正文。请根据当前正文目录重新指定位置。');
      const anchor = content[anchorIndex];
      // New sibling sections follow the anchor's subtree. A new higher-level section
      // must also follow the rest of the anchor's parent chapter.
      const boundary = section.existing ? 3 : Math.min(anchor?.attrs.level || 1, section.level);
      const position = anchor ? Math.min(endOfBody, thesisSectionEnd(content, anchorIndex, boundary)) : endOfBody;
      setProgress(run, `正在续写 ${index + 1}/${sections.length} · ${section.title}`);
      const result = await draftThesisSection({
        ...paper,
        messages:snapshot.messages,
        outline:thesisBodyChapters(paper),
        materials:prioritizeThesisMaterials(paper.materials, sourceIds)
      }, section, run.ask, {
        search:terms => collectResearch(paper, terms, run, {request:question, supplemental:true}),
        request:question, observations:checkpoint.observations, onRepair:detail => showContentRepair(run, detail),
        continuation:{ after:anchor ? thesisNodeText(anchor) : '', preceding:content.slice(0, position).map(thesisNodeText).filter(Boolean).join('\n').slice(-3800) }
      });
      ensureDraftCurrent(paper, checkpoint.basis, run);
      const inserted = section.existing ? result.blocks : [thesisHeading(section), ...result.blocks];
      const candidate = { ...paper, doc:{ type:'doc',content:[...content.slice(0, position), ...inserted, ...content.slice(position)] } };
      const checked = await reviewDraft(candidate,run,result.skills,new Set([section.id]));
      const finished = index + 1 === sections.length;
      if (finished && candidate.draftExperiment?.status === 'ready' && !candidate.draftExperiment.illustrated) {
        await placeInitialExperiment(candidate,run,async () => {},{ workingCopy:true,request:question });
      }
      ensureDraftCurrent(paper, checkpoint.basis, run);
      const next = manuscriptRevision(paper, candidate.doc,index === 0 && !hasSavedVersion(paper) ? '编辑修改' : '');
      const skills = [...new Map([...checkpoint.skills, ...checked.skills].map(skill => [skill.id, skill])).values()];
      if (finished && candidate.draftExperiment) next.draftExperiment = candidate.draftExperiment;
      checkpoint = { ...checkpoint, after:section.id, completed:index + 1, skills, basis:draftBasis({ ...paper, ...next }) };
      next.pendingContinuation = finished ? null : checkpoint;
      if (finished) {
        recordThesisVersion(next, '对话修改');
        next.messages = [...paper.messages, {
          role:'assistant', text:`已续写并保存 ${sections.length} 个小节（${sections.map(item => item.title).join('、')}）。`,
          updatedIds:[sections[0].id], skills, trace:resultTrace(run)
        }];
      }
      await commitManuscriptRevision(paper, next);
    }
  }

  async function attachChatFiles(input) {
    const paper = activePaper();
    if (!paper || !input.files.length || runs.has(paper.id)) return;
    const draft = chatDraft(paper.id);
    const files = [...input.files];
    draft.parsing = true;
    input.disabled = true;
    input.form.querySelector('[data-thesis-action="attach-chat"]').disabled = true;
    syncSend();
    for (const file of files) {
      try { draft.uploads.push(await prepareThesisMaterial(file, 'related')); }
      catch (error) { options.toast(`${file.name} · ${failMessage(error)}`); }
    }
    draft.parsing = false;
    rerenderPaper(paper);
  }

  function syncSend() {
    const paper = activePaper();
    const send = mounted?.root.querySelector('[data-thesis-form="chat"] button[type="submit"]');
    if (!paper || !send) return;
    const draft = chatDraft(paper.id);
    send.disabled = draft.parsing || !(draft.text.trim() || draft.requestMode !== 'revision' && draft.uploads.length);
  }

  async function experimentInputFiles(sources,signal) {
    if (sources.length > 8) throw Error('每轮实验最多使用 8 份上传数据表。');
    const experimentInputs = [];
    let inputBytes = 0;
    for (const source of sources) {
      const blob = await readFile(source.id);
      if (!blob) throw Error(`无法读取实验输入「${source.name}」。请重新上传该文件。`);
      inputBytes += blob.size;
      if (inputBytes > 16 * 1024 * 1024) throw Error('每轮实验的上传数据表合计不能超过 16 MiB。');
      signal.throwIfAborted();
      experimentInputs.push({ name:source.name, bytes:new Uint8Array(await blob.arrayBuffer()) });
    }
    return experimentInputs;
  }

  async function executeThesisExperiment(paper,question,run,experimentInputs,{ excerpt, experimentContext } = {}) {
    const signal = run.controller.signal;
    signal.throwIfAborted();
    const desktop = window.yanjiDesktop;
    const { experimentRuns, answer } = await runThesisDesktop({
      paper, owner:await options.owner(), question, model:run.model, apiKey:options.getKey(run.model.id), signal,
      stage:label => setProgress(run,label), excerpt, experimentInputs, experimentContext
    });
    signal.throwIfAborted();
    setProgress(run, '正在核验实验结果文件…');
    const prepared = await prepareThesisExperimentArtifacts(experimentRuns, {
      readArtifact:artifact => desktop.readThesisExperimentArtifact(artifact), signal
    });
    if (prepared.attachments.length) return { prepared };
    const failed = experimentRuns.findLast(item => Number.isInteger(item.exitCode) && item.exitCode !== 0);
    const reason = failed ? `实验命令退出码为 ${failed.exitCode}。`
      : experimentRuns.length ? (prepared.failures.map(item => `${item.name}：${item.reason}`).join('；') || '没有收到本次成功运行生成且可核验的数据、图像或演示文件。')
      : (answer === '请选择保存和运行实验的课题文件夹。' || answer?.startsWith('实验受阻：') ? answer : '本轮未收到本机命令执行回执。请确认命令授权、实验输入和脚本环境。');
    return { prepared, reason };
  }

  async function runManuscriptExperiment(paper, snapshot, question, run, { selectedExcerpt, attachmentIds }) {
    if (!options.desktopAvailable?.()) throw Error('运行脚本需要研迹桌面版。');
    const signal = run.controller.signal;
    const selected = new Set(attachmentIds);
    const datasets = snapshot.materials.filter(item => item.kind === 'related' && /\.(?:csv|tsv)$/iu.test(item.name));
    const quotedData = datasets.filter(item => selected.has(item.id) || question.toLowerCase().includes(item.name.toLowerCase()));
    if (!quotedData.length && datasets.length === 1 && /附件|已上传|已添加|文稿里的数据/u.test(question)) quotedData.push(datasets[0]);
    const inputs = await experimentInputFiles(quotedData,signal);
    const { prepared, reason } = await executeThesisExperiment(paper,question,run,inputs,{ excerpt:selectedExcerpt?.text });
    if (reason) {
      await saveReply(paper, { role:'assistant', text:reason + ' 文稿未写入实验结果。', error:true, trace:resultTrace(run,'failed',reason) });
      return;
    }

    const attachmentOnly = /(?:不要|先别|暂不|无需|禁止|只保存)[^。！？\n]{0,18}(?:写入|插入|修改|改动|更新|放入)[^。！？\n]{0,12}(?:文稿|论文|正文)|(?:只|仅)(?:跑|运行|执行|做)实验|先跑(?:一遍|一下)看看/u.test(question);
    const artifacts = await thesisExperimentFallbackArtifacts(prepared, { signal });
    const figures = [...artifacts.images, ...artifacts.charts];
    const objects = [...artifacts.tables, ...figures];
    const simulation = isThesisSimulation(question);
    const materials = [...paper.materials, ...prepared.attachments.map(item => item.material)];
    const counts = '已保存 ' + [
      [prepared.data,'份经核验的实验数据'],[prepared.images,'张图片'],[prepared.demos,'个界面演示'],
      [prepared.sources,'份分析源码'],[prepared.logs,'份运行记录']
    ].filter(([items]) => items?.length).map(([items,label]) => items.length + ' ' + label).join('、') + '。';
    const skipped = [...prepared.failures, ...artifacts.failures].length;
    const resultNote = skipped ? `有 ${skipped} 项产物未能导入或制成图表，请核对实验输出文件。` : '';
    let next, placement, placementIssue;
    const basis = draftBasis(snapshot);
    try {
      ensureDraftCurrent(paper, basis, run);
      if (objects.length && !attachmentOnly) {
        setProgress(run, '正在定位实验结果对应的章节…');
        placement = await planThesisExperimentPlacement(snapshot, question, prepared.grounding, run.ask, {
          selectedExcerpt, onRepair:detail => showContentRepair(run, detail)
        });
      }
      ensureDraftCurrent(paper, basis, run);
      if (placement) {
        const doc = insertThesisExperimentObjects(paper.doc,placement.after,objects,{simulation});
        const files = new Map(prepared.attachments.map(({ upload }) => [upload.id, upload.blob]));
        await verifyThesisFigureChanges({ ...snapshot, materials }, doc, id => files.get(id) || readFile(id));
        ensureDraftCurrent(paper, basis, run);
        next = manuscriptRevision(paper, doc, hasSavedVersion(paper) ? '' : '编辑修改');
      }
    } catch (error) {
      signal.throwIfAborted();
      placementIssue = failMessage(error);
    }
    const written = Boolean(next);
    if (written) recordThesisVersion(next, '插入实验结果');
    const status = written ? `已在「${placement.chapter}」插入 ${artifacts.tables.length} 张结果表和 ${figures.length} 幅图。`
      : attachmentOnly ? '已将本次产物保存为论文资料。'
      : placementIssue || (objects.length ? '未能定位正文中的插入位置。可以指定章节后用已保存的资料插入。' : '输出未能制成可用的图表。');
    if (!written) next = { revision:paper.revision };
    next.materials = [...paper.materials, ...prepared.attachments.map(item => item.material)];
    const partial = skipped || (!attachmentOnly && (!written || !figures.length));
    const text = counts + status + (written && !figures.length ? '当前数据没有生成可用的图。' : '') + resultNote;
    setProgress(run, written ? '正在保存实验结果与文稿…' : '正在保存实验结果资料…');
    next.messages = [...paper.messages, { role:'assistant', text, updatedIds:written ? objects.map(blockId) : [],
      trace:resultTrace(run, partial ? 'partial' : 'completed') }];
    for (const { upload } of prepared.attachments) pendingFiles.set(upload.id,{ ...upload,paperId:paper.id });
    try { await commitManuscriptRevision(paper,next); }
    catch (error) {
      for (const { upload } of prepared.attachments) pendingFiles.delete(upload.id);
      throw error;
    }
  }

  async function writeRequestedVisual(paper, snapshot, run, request, location, sourceIds) {
    const { kind } = request;
    const figure = kind === 'figure', objectName = figure ? '插图' : '表格';
    setProgress(run, figure ? `正在依据原文绘图 · ${run.roleLabels.drawing}` : '正在依据原文生成可编辑表格…');
    const node = await generateThesisVisual(snapshot, { ...location, kind, request:request.question, sourceIds },
      figure ? run.drawingAsk : run.ask, { signal:run.controller.signal, onRepair:detail => showContentRepair(run, detail) });
    if (figure && !await thesisFigureMedia(node.attrs,snapshot,readFile)) throw Error('生成的插图无法显示，请重试。');
    run.controller.signal.throwIfAborted();
    const { doc, id } = placeThesisVisual(paper,request,location,node);
    const next = manuscriptRevision(paper,doc,hasSavedVersion(paper) ? '' : '编辑修改');
    if (!next) throw Error('目标位置没有产生可保存的修改。');
    const here = location.op === 'replace' ? '指定的待补位置' : (location.op === 'before' ? '所指段落前' : '所指段落后');
    setProgress(run, '正在保存图表与文稿…');
    recordThesisVersion(next,'对话修改');
    next.messages = [...paper.messages, { role:'assistant', text:`已在${location.section ? '「' + location.section + '」的' : ''}${here}插入${objectName}《${node.attrs.caption}》。`,
      updatedIds:[id], trace:resultTrace(run) }];
    await commitManuscriptRevision(paper,next);
  }

  async function sendChat(form, confirmedReview, requestedReview, submittedIds = [], submittedVisual = null) {
    const paper = activePaper();
    if (!paper || (paper.stage !== 'generated' && mounted?.page !== 'manuscript') || runs.has(paper.id) || pendingThesisDirections(paper)) return;
    if (confirmedReview && confirmedReview !== paper.pendingRegeneration) return;
    const draft = chatDraft(paper.id);
    const pending = form ? [...draft.uploads] : [];
    const text = form ? String(new FormData(form).get('question') || '').trim()
      : submittedVisual ? submittedVisual.question : submittedIds.length ? '请核对刚提交的资料，并同步更新受影响的正文、表格和插图。'
      : requestedReview ? '请先用现有材料和可查的公开文献，核对文稿里能自动处理的待办。' : '重试';
    if (draft.parsing || !text && (!pending.length || draft.requestMode === 'revision')) return;
    const failedTask = failedThesisRequest(paper);
    let retry = confirmedReview ? { question:confirmedReview.question, regenerating:true, sourceIds:confirmedReview.sourceIds } : form || submittedVisual || requestedReview || submittedIds.length ? null : failedTask;
    if (!form && !retry && !requestedReview && !submittedIds.length && !submittedVisual) return;
    let selectedExcerpt = form ? resolveThesisExcerpt(paper, draft.selectedExcerpt) : retry?.selectedExcerpt;
    let requestMode = form ? draft.requestMode : retry?.requestMode;
    let selectionRanges = form ? draft.selectedExcerpt?.ranges : retry?.selectionRanges;
    if (form && requestMode === 'revision' && draft.selectedExcerpt && (!selectedExcerpt?.blockIds.length
        || selectedExcerpt.blockIds.length !== draft.selectedExcerpt.blocks.length || draft.selectedExcerpt.truncated)) {
      options.toast(draft.selectedExcerpt.truncated ? '本次选段较长，请分段提出修改要求。' : '引用的原文已变动，请重新选择要修改的文字。');
      return;
    }
    let question = retry?.question || text || '请核对刚提交的资料，并同步更新受影响的正文、表格和插图。';
    const attachmentIds = [...submittedIds,...pending.map(item => item.material.id)];
    let sourceIds = [...new Set([...(retry?.sourceIds || []), ...attachmentIds])];
    let visualSlot = submittedVisual || retry?.visualSlot, visualLocation = retry?.visualLocation;
    let regenerating = false, continuing = false, plan = submittedVisual
      ? { action:'insertVisual', kind:submittedVisual.kind, destination:'manuscript' } : retry?.revision;
    const run = startRun(paper, confirmedReview ? '' : '正在整理本轮消息与附件…', confirmedReview?.activity);
    if (!run) return;
    if (form) showFloatingHistory(paper);
    let saved = Boolean(confirmedReview), experiment = false;
    try {
      if (!confirmedReview) {
        paper.materials.push(...pending.map(item => item.material));
        paper.messages.push({ role:'user', text:retry ? text : question, sourceNames:paper.materials.filter(item => attachmentIds.includes(item.id)).map(item => item.name),
          ...(requestMode ? { requestMode } : {}), ...(selectedExcerpt ? { selectedExcerpt } : {}) });
        await persist(paper, pending.map(item => item.upload));
        saved = true;
        if (form) drafts.set(paper.id, { text:'', uploads:[], parsing:false });
        rerenderPaper(paper, true);
      }
      const snapshot = structuredClone(paper);
      const desktopIntent = !visualSlot && !requestedReview && !confirmedReview && !submittedIds.length ? thesisDesktopIntent(question) : '';
      if (desktopIntent === 'experiment') {
        experiment = true;
        await runManuscriptExperiment(paper,snapshot,question,run,{selectedExcerpt,attachmentIds});
        return;
      }
      if (options.desktopAvailable?.() && desktopIntent) {
        setProgress(run, '正在处理本轮电脑操作…');
        const visited = new Map();
        const answer = await runThesisDesktop({
          paper, owner:await options.owner(), question, model:run.model, apiKey:options.getKey(run.model.id),
          signal:run.controller.signal, excerpt:selectedExcerpt?.text,
          stage:label => setProgress(run, label),
          onSource(source) {
            const url = thesisSourceUrl(source.url);
            if (url) visited.set(url, {
              id:thesisId(), kind:'reference', type:'external', searchKind:'web', sourceKey:'url:' + url,
              searchProvider:'研迹浏览器', name:source.title, url, searchedAt:source.accessedAt, evidence:'网页题录',
              bibliography:{ title:source.title, type:'web' }
            });
          }
        });
        run.controller.signal.throwIfAborted();
        mergeThesisResearchMaterials(paper, [...visited.values()]);
        await saveReply(paper, { role:'assistant', text:answer, trace:resultTrace(run) });
        return;
      }
      const planOptions = { search:true, readFile, signal:run.controller.signal, onInspect:({ blocks, sources }) => {
        const found = sources.filter(source => source.status === 'available').length;
        setProgress(run, '正在根据原文和资料确定写作位置…', 'running', `读到 ${blocks.length} 个文稿块和 ${found} 项指定资料。`);
      } };
      if (!retry && !submittedVisual) {
        setProgress(run, '正在分析本轮请求…');
        plan = await planThesisDialogue(snapshot, question, sourceIds, run.ask, { ...planOptions, failedTask, selectedExcerpt, requestMode });
        run.controller.signal.throwIfAborted();
        if (requestedReview) plan = { ...plan, action:'review', destination:'manuscript', review:{ ids:plan.review?.ids } };
        if (plan.action === 'retry' && failedTask) {
          retry = failedTask;
          question = retry.question;
          selectedExcerpt = retry.selectedExcerpt;
          requestMode = retry.requestMode;
          selectionRanges = retry.selectionRanges;
          visualSlot = retry.visualSlot;
          visualLocation = retry.visualLocation;
          sourceIds = [...new Set([...(retry.sourceIds || []), ...attachmentIds])];
          plan = retry.revision;
        }
      }
      if (retry && !confirmedReview) snapshot.messages.pop();
      const resumeContinuation = retry?.continuing && paper.pendingContinuation?.question === question ? paper.pendingContinuation : null;
      if (!plan && !retry?.regenerating && !resumeContinuation) {
        setProgress(run, '正在理解上次未完成的请求…');
        plan = await planThesisDialogue(snapshot, question, sourceIds, run.ask, { ...planOptions, selectedExcerpt, requestMode });
        run.controller.signal.throwIfAborted();
      }
      if (plan?.action === 'retry') {
        await saveReply(paper, { role:'assistant', text:'我没有找到可接着处理的任务。请告诉我你想从哪一步开始。', trace:resultTrace(run) });
        return;
      }
      if (plan?.action === 'insertVisual') {
        const request = { kind:plan.kind, before:plan.before, question, pending:visualSlot, selectedExcerpt, selectionRanges };
        const location = locateThesisVisual(snapshot,request);
        if (visualLocation && JSON.stringify(visualLocation) !== JSON.stringify(location)) {
          throw Object.assign(Error('上次请求的位置已经变化。请重新选择段落或待补项。'), { name:'ThesisVisualLocationError' });
        }
        visualLocation = location;
        await writeRequestedVisual(paper,snapshot,run,request,location,sourceIds);
        return;
      }
      if (plan?.action === 'format') {
        setProgress(run, '正在把排版修改写入文稿…');
        ensureDraftCurrent(paper, draftBasis(snapshot), run);
        const formatted = applyThesisAgentFormat(paper.doc, plan, {selectedExcerpt, selectionRanges});
        const next = manuscriptRevision(paper, formatted.doc, hasSavedVersion(paper) ? '' : '编辑修改');
        const message = { role:'assistant', text:formatted.reply, updatedIds:formatted.updatedIds, trace:resultTrace(run) };
        if (next) {
          recordThesisVersion(next, '对话排版');
          next.messages = [...paper.messages, message];
          await commitManuscriptRevision(paper, next);
        } else await saveReply(paper, message);
        return;
      }
      regenerating = Boolean(retry?.regenerating) || plan?.action === 'regenerate' && plan.destination === 'manuscript';
      continuing = Boolean(resumeContinuation) || plan?.action === 'continue' && plan.destination === 'manuscript';
      const scopedRevision = requestMode === 'revision' && Boolean(selectedExcerpt);
      if (scopedRevision && (regenerating || continuing || plan?.chapterMoves?.length || plan?.documentLength)) {
        throw Error('这次修改超出了选段范围，请重新选择原文并说明修改要求。');
      }
      if (regenerating) {
        run.draftGeneration = true;
        rerenderPaper(paper);
        await regenerateDraft(paper, snapshot, question, run, {
          resume:Boolean(retry && paper.pendingRegeneration?.question === question), search:plan?.search ?? retry?.search, sourceIds, observations:plan?.observations, lengthGoal:plan?.documentLength ?? retry?.lengthGoal
        });
        return;
      }
      if (continuing) {
        await continueDraft(paper, snapshot, question, run, { plan, sourceIds, checkpoint:resumeContinuation });
        return;
      }
      const pendingBefore = thesisDocumentIndex(snapshot.doc, snapshot.materials).missing;
      const result = await reviseWithThesisDialogue(snapshot, question, sourceIds, (...args) => {
        if (args[0].includes('[YANJI_THESIS_RESEARCH_ANSWER]')) setProgress(run, '正在整理检索结果与回复…');
        if (args[0].includes('[YANJI_THESIS_EXCERPT]')) setProgress(run, '正在按原文写作…');
        return run.ask(...args);
      }, {
        plan, selectedExcerpt, requestMode, selectionRanges, resume:Boolean(retry?.revision), readFile, signal:run.controller.signal, onInspect:planOptions.onInspect,
        onLocate:() => setProgress(run, '正在按当前文稿重新定位修改范围…'),
        search:terms => collectResearch(paper, terms, run, {request:question, supplemental:true}),
        onLengthPlan:sections => {
          if (!sections) {
            setProgress(run, '正在分析全文并拟定改稿方案…');
            return;
          }
          const highlights = sections.slice(0,4).map(({ title, targetWords, instruction }) =>
            `「${title}」正文约 ${targetWords.toLocaleString('zh-CN')} 字 · ${instruction}`);
          finishStep(run.trace,'completed',`选定 ${sections.length} 节。${highlights.join(' / ')}`);
          refreshActivity(run);
        },
        onEdit:(section, index, total) => setProgress(run, `正在修改 ${index}/${total} · ${section.title}`),
        onRepair:detail => showContentRepair(run, detail),
        onEditFailed:detail => {
          finishStep(run.trace, 'failed', detail);
          refreshActivity(run);
        }
      });
      run.controller.signal.throwIfAborted();
      if (scopedRevision && result.edits.length) result.edits = protectThesisExcerptEdits(snapshot.doc, result.edits, selectionRanges);
      const materialUpdate = sourceIds.length && plan?.destination === 'manuscript' && ['review','revise'].includes(plan.action);
      if (materialUpdate && result.retryPlan) {
        throw Error('还有内容未能同步更新。资料已保存，可以继续处理本次改稿。');
      }
      if (materialUpdate) ensureDraftCurrent(paper, draftBasis(snapshot), run);
      const moved = result.reordered;
      if (moved) {
        setProgress(run, '正在核对章节移动和引用…');
        ensureDraftCurrent(paper, draftBasis(snapshot), run);
      }
      const applyWriting = () => applyThesisEdits(moved?.doc || paper.doc, moved?.doc || snapshot.doc, result.edits);
      if (result.lengthGoal) ensureDraftCurrent(paper, draftBasis(snapshot), run);
      let edit = applyWriting();
      if (result.lengthGoal) {
        if (edit.conflicts.length) throw Error('修改位置在生成期间发生变化，当前文稿已保留。');
        verifyThesisLength(result.lengthGoal, thesisWordCount(edit.doc));
      }
      let replySkills = result.skills;
      const changedChapters = new Set((result.updated || []).filter(section => section.targets.some(id => edit.applied.includes(id))).map(section => section.id));
      const excerptOnly = selectedExcerpt?.blockIds?.length && result.edits.every(change => selectedExcerpt.blockIds.includes(change.target));
      if (!scopedRevision && !excerptOnly && !materialUpdate && !result.lengthGoal && plan?.action !== 'review' && !result.retryPlan && changedChapters.size) {
        const stagedDoc = edit.doc;
        const reviewed = await reviewDraft({ ...paper, doc:stagedDoc },run,result.skills,changedChapters);
        run.controller.signal.throwIfAborted();
        if (moved) ensureDraftCurrent(paper,draftBasis(snapshot),run);
        // Reapply on the live draft after the review, preserving simultaneous editor changes.
        edit = applyWriting();
        if (reviewed.edits.length) {
          const corrections = applyThesisEdits(edit.doc,stagedDoc,reviewed.edits);
          edit = { doc:corrections.doc, applied:[...edit.applied,...corrections.applied], conflicts:[...edit.conflicts,...corrections.conflicts] };
          if (corrections.applied.length) replySkills = reviewed.skills;
        }
      }
      const reconcileEvidence = !scopedRevision && result.evidenceScope?.length && !edit.conflicts.length && draftBasis(paper) === draftBasis(snapshot);
      if (reconcileEvidence) {
        const compacted = compactThesisEvidenceArtifacts(edit.doc,snapshot.doc,result.evidenceScope);
        edit.doc = compacted.doc;
        edit.applied.push(...compacted.changedIds);
      }
      if (materialUpdate || reconcileEvidence) {
        if (edit.conflicts.length) throw Error('文稿位置发生变化，请按当前版本重新处理资料。');
        await verifyThesisFigureChanges(snapshot,edit.doc,readFile);
        ensureDraftCurrent(paper, draftBasis(snapshot), run);
      }
      const touched = [...new Set([...(moved?.movedIds || []), ...edit.applied])];
      const next = touched.length ? manuscriptRevision(paper, edit.doc, hasSavedVersion(paper) ? '' : '编辑修改') : null;
      if (next) recordThesisVersion(next, '对话修改');
      const remaining = edit.conflicts.length ? `\n其中 ${edit.conflicts.length} 处在生成期间已被修改，保留了当前文稿。可根据需要重新提出该处修改。` : '';
      const updatedIds = next ? touched.filter(id => next.doc.content.some(node => blockId(node) === id && node.type !== 'thesisPending')) : [];
      let reply = !next && result.attemptedEdit ? '这次没有产生可应用的正文修改。' : result.reply;
      let retryTask;
      if (result.retryPlan) {
        const savedTitles = next ? result.updated.filter(section => section.targets.some(id => edit.applied.includes(id))).map(section => `「${section.title}」`) : [];
        const unfinished = result.unfinished.map(section => `「${section.title}」`).join('、');
        reply = `${savedTitles.length ? `已保存${savedTitles.join('、')}的修改。` : ''}${unfinished}仍有内容未能写入，已保留这些章节的原文。`;
        if (result.interruption) reply += result.interruption;
        retryTask = { question, sourceIds, revision:result.retryPlan, ...(requestMode ? { requestMode } : {}),
          ...(selectedExcerpt ? { selectedExcerpt, selectionRanges } : {}) };
      }
      const pendingAfter = thesisDocumentIndex(next?.doc || paper.doc, paper.materials).missing;
      const progress = authorTaskProgress(pendingBefore,pendingAfter);
      const written = new Set(result.edits.filter(change => change.op !== 'remove' && change.blocks.some(node =>
        node.type !== 'thesisPending' && !change.taskProgress) && edit.applied.includes(change.target)).map(change => change.target));
      const updatedChapters = [...new Set((result.updated || []).filter(section => section.targets.some(id => written.has(id))).map(section => section.title))];
      const reviewing = plan?.action === 'review' && result.attemptedEdit && !retryTask;
      const feedback = describeTaskProgress(progress,updatedChapters,reviewing || progress.completed.length > 0 || progress.partial.length > 0);
      if (reviewing && next) reply = '已保存文稿的核对结果。';
      if (feedback) reply = [reply,feedback].filter(Boolean).join('\n');
      setProgress(run, next ? '正在保存文稿修改…' : '正在保存回复…');
      const message = { role:'assistant', text:reply + remaining, updatedIds, skills:replySkills,
        ...(retryTask ? { retry:retryTask, error:!next } : {}), trace:resultTrace(run, retryTask ? (next ? 'partial' : 'failed') : 'completed', undefined, 'completed') };
      if (next) {
        next.messages = [...paper.messages, message];
        await commitManuscriptRevision(paper, next);
      } else {
        await saveReply(paper, message);
      }
    } catch (error) {
      if (!saved) {
        const addedIds = new Set(pending.map(item => item.material.id));
        paper.materials = paper.materials.filter(item => !addedIds.has(item.id));
        paper.messages.pop();
      } else {
        const stopped = regenerating ? '已停止重新生成，当前文稿已保留。' : continuing ? '已停止续写。' : '已停止本次任务。';
        const canceled = run.controller.signal.aborted;
        const choosePosition = error?.name === 'ThesisVisualLocationError';
        const retryTask = experiment || choosePosition || error?.name === 'DraftBasisChangedError' ? false : {
          question, regenerating, continuing, sourceIds, search:plan?.search ?? retry?.search, lengthGoal:plan?.documentLength ?? retry?.lengthGoal,
          ...(plan?.action === 'insertVisual' ? { revision:plan, visualSlot, visualLocation } : retry?.revision ? { revision:retry.revision } : {}), ...(requestMode ? { requestMode } : {}),
          ...(selectedExcerpt ? { selectedExcerpt, selectionRanges } : {})
        };
        const checkpoint = paper.pendingRegeneration;
        const resumable = retryTask && regenerating && checkpoint?.question === question && checkpoint.drafted.length;
        const continuation = paper.pendingContinuation;
        const partial = continuing && continuation?.question === question && continuation.completed;
        const progress = resumable ? `已保存本次重新生成的 ${checkpoint.drafted.length}/${checkpoint.outline.length} 个章节，重试时会接着处理。`
          : partial ? `已写入 ${continuation.completed}/${continuation.sections.length} 个小节。${retryTask ? '重试时从下一节继续。' : ''}` : '';
        paper.messages.push({
          role:'assistant', text:(canceled ? stopped : failMessage(error)) + progress, error:!canceled && !choosePosition, retry:retryTask,
          trace:resultTrace(run, canceled ? 'stopped' : choosePosition ? 'partial' : 'failed', error instanceof ThesisModelOutputError ? error.detail : undefined)
        });
        await persistQuietly(paper);
      }
    } finally { runs.delete(paper.id); rerenderPaper(paper, true); }
  }

  function currentIndex() {
    const paper = activePaper();
    return paper ? thesisDocumentIndex(paper.doc, paper.materials) : null;
  }

  function sectionsDialog(manage = false) {
    const paper = activePaper();
    const index = currentIndex();
    if (!index || !paper) return;
    if (!manage) {
      showDialog('章节目录', `<div class="thesis-dialog-list">${views.outline(index)}</div>`, { drawer:true });
      return;
    }
    const chapters = index.chapters.filter(chapter => !index.bibliographyBlocks.has(chapter.id));
    const titleOf = chapter => [chapter.number, chapter.title].filter(Boolean).join(' ');
    const list = chapters.map((chapter, position) => {
      const before = chapters.slice(0, position).findLast(item => item.level <= chapter.level);
      const after = chapters.slice(position + 1).find(item => item.level <= chapter.level);
      const attrs = `data-id="${esc(chapter.id)}"`;
      const title = esc(titleOf(chapter));
      return `<div class="thesis-chapter-manager" style="--level:${chapter.level - 1}">
        ${views.button('jump', titleOf(chapter), '', { kind:'thesis-chapter-title', attrs })}
        <div class="thesis-chapter-manager-actions">
          ${views.button('chapter-up', '上移', '', { attrs:`${attrs} aria-label="上移 ${title}" ${before?.level === chapter.level ? '' : 'disabled'}` })}
          ${views.button('chapter-down', '下移', '', { attrs:`${attrs} aria-label="下移 ${title}" ${after?.level === chapter.level ? '' : 'disabled'}` })}
          ${views.button('rename-chapter', '改名', '', { attrs:`${attrs} aria-label="改名 ${title}"` })}
        </div>
      </div>`;
    }).join('');
    const body = new Set(paper.doc.content.slice(0, thesisBodyEnd(paper.doc)).map(blockId));
    const parents = chapters.filter(chapter => body.has(chapter.id) && chapter.level < 3 && chapter.role !== 'abstract')
      .map(chapter => `<option value="${esc(chapter.id)}">${esc(titleOf(chapter))}（${chapter.level + 1} 级）</option>`).join('');
    showDialog('章节管理', `<div class="thesis-dialog-list">${list || '<p class="thesis-muted">目前还没有章节。</p>'}</div>
      <form class="thesis-new-chapter" data-thesis-form="chapter">
        <label class="thesis-field"><span>上级章节</span><select name="parent"><option value="">正文末尾（一级）</option>${parents}</select></label>
        ${textField('title','章节标题','','required maxlength="100" placeholder="输入标题，编号自动生成"')}
        <p class="thesis-form-error" data-thesis-form-status role="status"></p>
        <button type="submit" class="thesis-button thesis-primary">添加章节</button>
      </form>`, { drawer:true });
  }

  function renameChapterDialog(id) {
    const chapter = currentIndex()?.chapters.find(item => item.id === id);
    if (!chapter) return;
    showDialog('重命名章节', `<form class="thesis-object-form" data-thesis-form="rename-chapter" data-id="${esc(id)}">
      ${textField('title','章节标题',chapter.title,'required maxlength="100" autofocus')}
      <p class="thesis-form-error" data-thesis-form-status role="status"></p>
      <div class="thesis-dialog-footer">${views.button('chapters','返回章节管理','')}<button type="submit" class="thesis-button thesis-primary">保存标题</button></div>
    </form>`, { drawer:true });
  }

  async function moveChapter(id, direction) {
    const paper = activePaper();
    if (!paper || !editor) return;
    const content = paper.doc.content;
    const start = content.findIndex(node => blockId(node) === id && node.type === 'heading');
    if (start < 0) return;
    const level = content[start].attrs.level;
    const end = thesisSectionEnd(content, start, level);
    let neighbour = end;
    if (direction < 0) {
      neighbour = start - 1;
      while (neighbour >= 0 && !(content[neighbour].type === 'heading' && content[neighbour].attrs.level <= level)) neighbour--;
    }
    if (neighbour < 0 || content[neighbour]?.type !== 'heading' || content[neighbour].attrs.level !== level) { options.toast('这个方向已没有同级章节。'); return; }
    const doc = moveThesisChapter(paper.doc, { chapterId:id, anchorId:blockId(content[neighbour]), position:direction < 0 ? 'before' : 'after' });
    recordThesisVersion(paper, '移动章节前');
    editor.commands.setContent(formatManuscriptKeywords(stableThesisDocument(doc)));
    await persist(paper);
    sectionsDialog(true);
  }

  function researchFactsDialog() {
    const paper = activePaper();
    if (!paper) return;
    const { facts, omitted } = thesisResearchFacts(paper,{ budget:60000 });
    const scopeLabels = { project:'项目材料', literature:'外部资料', author:'作者说明' };
    const statusLabels = { planned:'拟定', designed:'已设计', implemented:'实现记录', measured:'实测记录', unverified:'待核对' };
    const sources = new Map(paper.materials.map(item => [item.id,item.name]));
    const rows = facts.map(({ scope,status,quote,sourceId,location }) => {
      const source = sources.get(sourceId) || (sourceId === '@requirements' ? '写作要求' : '作者确认的方向');
      const position = location.row ? `第 ${location.row} 行 · ${location.column}` : location.page ? `第 ${location.page} 页` : `第 ${location.offset + 1} 字符`;
      return `<tr><td>${esc(scopeLabels[scope])}<br>${esc(statusLabels[status])}</td><td>${esc(quote)}</td><td>${esc(source)}<br>${esc(position)}</td></tr>`;
    }).join('');
    showDialog('研究事实表', rows
      ? `<div class="thesis-facts-scroll"><table class="thesis-facts-table"><thead><tr><th scope="col">依据与状态</th><th scope="col">原文或数据值</th><th scope="col">来源位置</th></tr></thead><tbody>${rows}</tbody></table></div>${omitted ? `<p class="thesis-muted">已显示 ${facts.length} 条，另有 ${omitted} 条。写作时按章节选取相关记录。</p>` : ''}`
      : '<p class="thesis-muted">现有材料中尚未识别到研究状态、指标或参数的依据。可在「论文信息」补充项目材料。</p>',{wide:true});
  }

  function pendingVisualDialog(id, groupKey) {
    const paper = activePaper(), index = currentIndex();
    if (!paper || !index || activeRun()) return;
    const issues = groupKey ? thesisTaskGroups(index.missing).find(group => group.key === groupKey)?.locations || []
      : index.missing.filter(issue => issue.id === id);
    const targets = new Map();
    for (const issue of issues) {
      const at = paper.doc.content.findIndex(node => blockId(node) === issue.id);
      const kinds = pendingVisualKinds(issue, paper.doc.content[at]);
      if (!kinds.length) continue;
      const previous = paper.doc.content[at - 1];
      const before = previous && (thesisNodeText(previous) || previous.attrs?.caption || previous.attrs?.label);
      targets.set(issue.id, { issue, kinds, before:before?.trim().slice(-100) || '',
        original:JSON.stringify(paper.doc.content[at]) });
    }
    if (!targets.size) { options.toast('该待补位置已更新，请重新选择。'); return; }
    const single = targets.size === 1;
    const locations = [...targets].map(([id, { issue, before }], i) => {
      const label = [single ? '' : `第 ${i + 1} 处`, issue.chapter, issue.label, !single && before ? '接在“' + before.slice(-24) + '”后' : ''].filter(Boolean).join(' · ');
      return `<option value="${esc(id)}">${esc(label)}</option>`;
    }).join('');
    const modal = showDialog('在待补位置生成图表', `<form class="thesis-object-form" data-thesis-form="generate-at-pending">
      <label class="thesis-field"><span>待补位置</span><select name="target" required>${single ? '' : '<option value="">选择一处待补位置</option>'}${locations}</select></label>
      <p class="thesis-task-request" data-visual-context hidden></p>
      <label class="thesis-field"><span>生成内容</span><select name="kind" required></select></label>
      <label class="thesis-field"><span>生成要求（选填）</span><textarea name="question" rows="3" maxlength="3000" placeholder="例如：依据前文画出处理流程，或把已给出的指标整理成对比表。"></textarea></label>
      <p class="thesis-form-error" data-thesis-form-status role="status"></p>
      <div class="thesis-dialog-footer">${views.button('objects','返回待补','')}<button class="thesis-button thesis-primary" type="submit">生成并填入此处</button></div>
    </form>`);
    const form = modal.querySelector('form');
    form.visualTargets = targets;
    form.visualPaper = paper;
    function showTarget() {
      const target = targets.get(form.elements.target.value);
      const kinds = target?.kinds || [];
      const kind = form.elements.kind;
      kind.innerHTML = kinds.map(value => `<option value="${value}">${value === 'figure' ? '插图' : '表格'}</option>`).join('');
      kind.disabled = !target;
      const context = form.querySelector('[data-visual-context]');
      context.textContent = [target?.before && '前文：' + target.before, target?.issue.remaining || target?.issue.detail].filter(Boolean).join('\n');
      context.hidden = !context.textContent;
      form.querySelector('[type="submit"]').disabled = !target;
    }
    form.elements.target.addEventListener('change',showTarget);
    showTarget();
  }

  async function submitPendingVisual(form) {
    const paper = activePaper(), fields = new FormData(form);
    const id = fields.get('target'), kind = fields.get('kind');
    const target = form.visualTargets?.get(id);
    if (!target || !target.kinds.includes(kind)) { formStatus(form,'请选择待补位置和生成内容。',true); return; }
    const current = paper?.doc.content.find(node => blockId(node) === id);
    if (paper !== form.visualPaper || JSON.stringify(current) !== target.original) {
      formStatus(form,'所选位置已变动，请返回待补列表重新选择。',true);
      return;
    }
    if (activeRun() || pendingThesisDirections(paper)) { formStatus(form,'请先完成当前论文协作任务。',true); return; }
    const question = String(fields.get('question') || '').trim() ||
      `请依据此处正文和已有资料生成${kind === 'figure' ? '插图' : '表格'}，填入「${target.issue.label}」。`;
    form.closest('dialog').close();
    options.go(routeFor(paper.id));
    await sendChat(null, null, false, [], { id, kind, question, original:target.original, chapterId:target.issue.chapterId || '' });
  }

  function objectListDialog() {
    const index = currentIndex();
    if (!index) return;
    const objectById = new Map(index.objects.map(item => [item.id,item]));
    const missingObjects = new Map(index.missing.filter(issue => issue.code === 'object').map(issue => [issue.id,issue]));
    const blocks = new Map(activePaper().doc.content.map(node => [blockId(node),node]));
    const tasks = thesisAuthorTasks(index.missing);
    const busy = activeRun() || activePaper()?.stage !== 'generated' || pendingThesisDirections(activePaper());
    const generateButton = (item, key = '') => views.button('generate-at-pending','原位生成图表','',{
      attrs:`data-id="${esc(item.id)}"${key ? ` data-group="${esc(key)}"` : ''} ${busy ? 'disabled' : ''}`
    });
    const generationActions = ({ item, key, locations }) => {
      if (locations.some(issue => pendingVisualKinds(issue,blocks.get(issue.id)).length)) return generateButton(item,key);
      const hint = locations.map(issue => pendingVisualSourceHint(issue,blocks.get(issue.id))).find(Boolean);
      return hint ? `<small>${esc(hint)}</small>` : '';
    };
    const taskRow = ({ key, item, locations, priority }) => {
      const chapterNames = [...new Set(locations.map(location => location.chapter).filter(Boolean))];
      const linked = chapterNames.slice(0,3).join('、') + (chapterNames.length > 3 ? ` 等 ${chapterNames.length} 节` : '');
      const anchor = locations.find(location => location.anchorId && !index.bibliographyBlocks.has(location.anchorId))?.anchorId;
      const action = item.category === 'confirmation' ? '去对话确认' : '去对话补充';
      const attrs = `data-id="${esc(item.id)}" data-code="${esc(item.code)}"`;
      const request = item.remaining || item.detail || (item.category === 'confirmation'
        ? `请确认「${item.label}」。` : `请上传「${item.label}」对应的原始材料，或粘贴相关记录。`);
      return `<li class="thesis-review-item" data-thesis-priority="${priority}">
        <div class="thesis-task-title"><span class="thesis-task-priority">${THESIS_TASK_PRIORITIES[priority]}</span><strong>${esc(item.label)}</strong></div>
        <p class="thesis-task-request">${item.remaining ? '<b>还缺 </b>' : ''}${esc(request)}</p>
        ${item.impact || linked ? `<small>${item.impact ? esc(item.impact) : `对应 ${esc(linked)}`}</small>` : ''}
        <div class="thesis-review-actions">
          ${views.button('supplement-pending',action,'',{attrs})}
          ${generationActions({ item, key, locations })}
          ${anchor ? views.button('jump','定位正文','',{attrs:`data-id="${esc(anchor)}"`}) : ''}
          ${objectById.has(item.id) ? views.button('edit-object','编辑对象','',{attrs}) : ''}
        </div>
      </li>`;
    };
    const priorityOrder = Object.keys(THESIS_TASK_PRIORITIES);
    const categories = [['material','补充材料'],['confirmation','确认事项']]
      .map(([category,label]) => ({ category, label, items:tasks.filter(task => task.item.category === category) }))
      .filter(group => group.items.length)
      .sort((left,right) => priorityOrder.indexOf(left.items[0].priority) - priorityOrder.indexOf(right.items[0].priority));
    const taskGroups = categories.map(({ category, label, items },index) => {
      const required = items.filter(task => task.priority === 'required').length;
      return `<details class="thesis-task-group" data-thesis-task-group="${category}" ${index === 0 ? 'open' : ''}>
        <summary><span>${label}</span><span class="thesis-task-group-count">${required ? `${required} 项必需 · ` : ''}${items.length} 项</span></summary>
        <ul class="thesis-task-list">${items.map(taskRow).join('')}</ul>
      </details>`;
    }).join('');
    const contentSlots = thesisTaskGroups(index.missing.filter(issue => issue.category === 'content' && issue.code === 'placeholder'));
    const additionalSlots = contentSlots.length ? `<details class="thesis-task-group"><summary>正文待补位置（${contentSlots.length}）</summary>
      <ul class="thesis-task-list">${contentSlots.map(group => `<li class="thesis-review-item"><strong>${esc(group.item.label)}</strong>
        <p class="thesis-task-request">${esc(group.item.detail)}</p><div class="thesis-review-actions">
          ${views.button('supplement-pending','去对话补充','',{attrs:`data-id="${esc(group.item.id)}" data-code="placeholder"`})}
          ${generationActions(group)}</div></li>`).join('')}</ul></details>` : '';
    const review = index.missing.length ? views.button('review-pending','自动核对','sparkle',{
      attrs:activeRun() || activePaper()?.stage !== 'generated' ? 'disabled' : ''
    }) : '';
    const objectRows = index.objects.map(item => {
      const title = [item.label,item.caption].filter(Boolean).join(' ');
      const action = item.anchorId ? 'jump' : 'edit-object';
      return `<div class="thesis-index-entry">
        <button type="button" class="thesis-result-row" data-thesis-action="${action}" data-id="${esc(item.anchorId || item.id)}">
          <span><strong>${esc(title)}</strong>${item.chapter ? `<small>${esc(item.chapter)}</small>` : ''}</span>
          ${item.pending ? '<span class="thesis-index-pending">待补</span>' : ''}
        </button>
        ${pendingVisualKinds(missingObjects.get(item.id),blocks.get(item.id)).length ? generateButton(item) : ''}
        ${item.pending && item.anchorId ? views.button('edit-object','编辑','edit',{attrs:`data-id="${esc(item.id)}" aria-label="编辑 ${esc(title)}"`}) : ''}
      </div>`;
    }).join('');
    const closeout = tasks.length ? views.button('view-closeout','查看收尾方案','',{
      attrs:busy ? 'disabled' : '', kind:'thesis-closeout-entry'
    }) : '';
    const suggestions = thesisTaskGroups(index.suggestions);
    const optional = suggestions.length ? `<details class="thesis-task-group"><summary>可选补充（${suggestions.length}）</summary>
      <ul class="thesis-task-list">${suggestions.map(({ item }) => `<li class="thesis-review-item"><strong>${esc(item.label)}</strong>
        <p class="thesis-task-request">${esc(item.detail)}</p>
        ${views.button('choose-suggestion','加入待补','',{ attrs:`data-id="${esc(item.id)}" ${busy ? 'disabled' : ''}` })}
      </li>`).join('')}</ul></details>` : '';
    const cancelled = activePaper()?.cancelledTasks || [];
    const history = cancelled.length ? `<details class="thesis-task-group"><summary>已取消（${cancelled.length}）</summary>
      <ul class="thesis-task-list">${cancelled.map(item => `<li class="thesis-review-item"><strong>${esc(item.label)}</strong>
        ${item.chapter ? `<small>${esc(item.chapter)}</small>` : ''}</li>`).join('')}</ul></details>` : '';
    const paper = activePaper();
    const assessment = paper.independentReview;
    const metrics = paper.experimentAudit?.metrics || [];
    const sourceNames = new Map(paper.materials.map(material => [material.id,material.name]));
    const metricRows = metrics.map(metric => {
      const names = (metric.materialIds || []).map(id => sourceNames.get(id)).filter(Boolean);
      return `<li class="thesis-review-item"><strong>${esc(metric.name)}</strong> · ${esc(experimentStatusLabels[metric.status] || '')}
        <p>${esc(metric.detail)}</p>${names.length ? '<small>' + esc(names.join('、')) + '</small>' : ''}</li>`;
    }).join('');
    const experimentReview = metricRows ? `<section class="thesis-drawer-section"><details class="thesis-task-group">
      <summary>最近一次实验指标核查（${metrics.length}）</summary><ul class="thesis-task-list">${metricRows}</ul></details></section>` : '';
    const audit = assessment ? `<section class="thesis-drawer-section"><div class="thesis-review-header"><h3>最近一次独立审校</h3>${views.button('independent-review','重新审校','',{attrs:busy ? 'disabled' : ''})}</div>
      <p>${esc(assessment.summary)}</p><small>${esc(assessment.reviewer || '')}</small>
      <ul class="thesis-task-list">${assessment.findings.map(item => `<li><strong>${esc(item.issue)}</strong>
        <p>${esc(item.recommendation)}</p>${item.relatedPassages?.length ? `<ul class="thesis-related-passages">${[{targetId:item.targetId,chapterId:item.chapterId,quote:item.quote},...item.relatedPassages].map(passage => {
          const chapter = index.chapters.find(ch => ch.id === passage.chapterId);
          const label = chapter ? [chapter.number,chapter.title].filter(Boolean).join(' ') : '相关原文';
          return `<li>${views.button('jump',label,'',{attrs:`data-id="${esc(passage.targetId)}"`})}<p>${esc(passage.quote)}</p></li>`;
        }).join('')}</ul>` : ''}${item.sourceRefs?.length ? `<ul>${item.sourceRefs.map(ref => {
          const name = paper.materials.find(source => source.id === ref.id)?.name || '原始材料';
          const position = ref.unit === 'caption' ? `${ref.label} 图注` : ref.unit === 'row' ? `第 ${ref.start} 行 · ${ref.column}` : ref.unit === 'page' ? `第 ${ref.start} 页` : `第 ${ref.start} 段资料`;
          return `<li>${esc(name)} · ${esc(position)} · ${esc(ref.quote)}</li>`;
        }).join('')}</ul>` : ''}<small>${esc(item.status === 'applied' ? '已修订' : item.status === 'partial' ? item.remaining || '单元格已修订，请核对同一行的其他列' : '需核对')}</small>
        ${!item.relatedPassages?.length && (index.labels.has(item.targetId) || paper.doc.content.some(node => blockId(node) === item.targetId)) ? views.button('jump','定位正文','',{attrs:`data-id="${esc(item.targetId)}"`}) : ''}</li>`).join('')}</ul></section>`
      : `<section class="thesis-drawer-section"><div class="thesis-review-header"><h3>跨章节审校</h3>${views.button('independent-review','开始审校','',{attrs:busy ? 'disabled' : ''})}</div></section>`;
    const failed = (paper.visualFailures || []).map(({plan,reason},i) => `<li><strong>${esc(plan.caption)}</strong><p>${esc(reason)}</p>
      ${views.button('retry-visual','重试此项','',{attrs:`data-id="${i}" ${busy ? 'disabled' : ''}`})}</li>`).join('');
    const planningError = paper.visualPlanningError ? `<p>${esc(paper.visualPlanningError)}</p>
      ${views.button('retry-visual-plan','继续生成图表','',{attrs:busy ? 'disabled' : ''})}` : '';
    const retries = failed || planningError ? `<section class="thesis-drawer-section"><h3>图表生成失败</h3>${planningError}<ul class="thesis-task-list">${failed}</ul></section>` : '';
    showDialog('图表与待补', `<section class="thesis-drawer-section">
      <div class="thesis-review-header"><h3>需要你补充或确认 <span>${tasks.length}</span></h3>${review}</div>
      ${closeout}
      ${taskGroups || (metrics.some(metric => ['human','missing'].includes(metric.status)) ? '<p class="thesis-muted">所缺实验资料见下方指标核查。</p>' : '<p class="thesis-muted">当前没有待补事项。</p>')}
      ${additionalSlots}${optional}${history}${views.button('research-facts','研究事实表','list')}
    </section>${experimentReview}${retries}${audit}<section class="thesis-drawer-section"><h3>图表与公式 <span>${index.objects.length}</span></h3>
      ${objectRows || '<p class="thesis-muted">当前没有图、表或独立公式。</p>'}</section>`,{drawer:true});
  }

  async function chooseSuggestion(id) {
    const paper = activePaper();
    if (!paper || activeRun()) return;
    const item = currentIndex().suggestions.find(suggestion => suggestion.id === id);
    if (!item) return;
    const group = thesisTaskGroups(currentIndex().suggestions).find(group => group.locations.some(location => location.id === id));
    const ids = new Set(group.locations.map(location => location.id));
    const content = paper.doc.content.map(node => ids.has(blockId(node))
      ? { ...node, attrs:{ ...node.attrs, suggested:false } } : node);
    const next = manuscriptRevision(paper,{ type:'doc', content },hasSavedVersion(paper) ? '' : '编辑修改');
    if (!next) return;
    recordThesisVersion(next,'编辑修改');
    await commitManuscriptRevision(paper,next);
    objectListDialog();
  }

  function viewCloseout() {
    const paper = activePaper();
    if (!paper || activeRun()) return;
    const tasks = thesisAuthorTasks(currentIndex().missing);
    if (!tasks.length) return;
    const options = tasks.map(({ key,item,locations }) => {
      const chapters = [...new Set(locations.map(location => location.chapter).filter(Boolean))];
      return `<label class="thesis-closeout-choice"><input type="checkbox" name="cancelTask" value="${esc(key)}">
        <span><strong>${esc(item.label)}</strong>${item.detail ? `<small>${esc(item.detail)}</small>` : ''}
        ${chapters.length ? `<small>${esc(chapters.join('、'))}</small>` : ''}</span></label>`;
    }).join('');
    const node = showDialog('按已有材料收尾', `<form class="thesis-closeout-form" data-thesis-form="closeout">
      <fieldset class="thesis-closeout-choices"><legend>选择决定取消的事项</legend>${options}</fieldset>
      <div data-thesis-closeout-preview hidden></div>
      <p class="thesis-form-error" data-thesis-form-status role="status"></p>
      <div class="thesis-dialog-footer">${views.button('objects','返回待补','')}
        <button class="thesis-button" type="submit" value="preview">预览改动</button>
        <button class="thesis-button thesis-primary" type="submit" value="apply" hidden>应用收尾方案</button>
      </div>
    </form>`, { drawer:true, onClose:() => node.closeout?.run?.controller.abort() });
    node.closeout = { paper, preview:null, run:null, basis:null };
    node.addEventListener('change', event => {
      if (event.target.name !== 'cancelTask') return;
      const form = event.target.form;
      node.closeout.preview = null;
      form.querySelector('[data-thesis-closeout-preview]').hidden = true;
      form.querySelector('[value="apply"]').hidden = true;
      formStatus(form,'');
    });
  }

  async function submitCloseout(form, action) {
    const node = form.closest('dialog'), state = node?.closeout, paper = activePaper();
    if (!state || state.paper !== paper || !paper || activeRun() || node.dataset.saving) return;
    const report = form.querySelector('[data-thesis-closeout-preview]');
    const apply = form.querySelector('[value="apply"]');
    if (action === 'apply') {
      const proposal = state.preview;
      if (!proposal || state.basis !== draftBasis(paper)) {
        apply.hidden = true;
        report.hidden = true;
        formStatus(form,'文稿或资料已更新，请重新预览改动。',true);
        return;
      }
      const next = manuscriptRevision(paper,proposal.doc,hasSavedVersion(paper) ? '' : '编辑修改');
      if (!next) return;
      next.cancelledTasks = [...(paper.cancelledTasks || []),...proposal.cancelled];
      recordThesisVersion(next,'对话修改');
      next.messages = [...paper.messages,{ role:'assistant',
        text:`已按已有材料收尾，已保存 ${proposal.sections.length} 节的调整，取消 ${proposal.cancelled.length} 项。`,
        skills:proposal.skills, trace:state.trace }];
      node.dataset.saving = 'true';
      apply.disabled = true;
      try {
        await commitManuscriptRevision(paper,next);
        objectListDialog();
        options.toast('已保存收尾修改，可在版本记录恢复。');
      } catch (error) { formStatus(form,failMessage(error),true); }
      finally { delete node.dataset.saving; apply.disabled = false; }
      return;
    }

    const keys = new FormData(form).getAll('cancelTask');
    if (!keys.length) { formStatus(form,'请选择决定取消的事项。',true); return; }
    const basis = draftBasis(paper), snapshot = structuredClone(paper);
    const run = startRun(paper,'正在分析所选事项对整篇文稿的影响…');
    if (!run) return;
    state.run = run;
    state.preview = null;
    report.hidden = true;
    apply.hidden = true;
    const inputs = form.querySelectorAll('input, button[type="submit"]');
    for (const input of inputs) input.disabled = true;
    formStatus(form,'正在拟定收尾方案…');
    try {
      const proposal = await previewThesisCloseout(snapshot,keys,run.ask,{
        readFile, signal:run.controller.signal,
        onInspect:() => setProgress(run,'正在查找相关原文和证据…'),
        onEdit:section => { setProgress(run,`正在准备「${section.title}」的改动…`); formStatus(form,`正在准备「${section.title}」的改动…`); },
        onRepair:detail => showContentRepair(run,detail)
      });
      ensureDraftCurrent(paper,basis,run);
      if (!node.open) return;
      state.preview = proposal;
      state.basis = basis;
      state.trace = resultTrace(run);
      const sectionNames = proposal.sections.map(title => `「${title}」`).join('、');
      const comparison = proposal.proseChanges.map(({ before,after }) => `<li>
        ${before ? `<p><b>改前</b> ${esc(before)}</p>` : ''}
        <p><b>改后</b> ${after ? esc(after) : '移除这段内容'}</p>
      </li>`).join('');
      report.innerHTML = `<section class="thesis-closeout-summary">
        <h3>收尾改动</h3>
        ${proposal.impact ? `<p>${esc(proposal.impact)}</p>` : ''}
        <p>涉及${esc(sectionNames || '所选事项的原位置')}。</p>
        ${proposal.changedObjects.length ? `<ul>${proposal.changedObjects.map(item => `<li>${item.removed ? '撤去' : '调整'}「${esc(item.label)}」</li>`).join('')}</ul>` : ''}
        ${proposal.requirementImpact ? `<p class="thesis-check-pending">${esc(proposal.requirementImpact)}</p>` : ''}
        ${comparison ? `<details class="thesis-closeout-comparison"><summary>查看正文改动（${proposal.proseChanges.length} 处）</summary><ul>${comparison}</ul></details>` : ''}
      </section>`;
      report.hidden = false;
      apply.hidden = false;
      formStatus(form,'');
    } catch (error) {
      if (node.open) formStatus(form,failMessage(error),true);
    } finally {
      state.run = null;
      runs.delete(paper.id);
      for (const input of inputs) input.disabled = false;
      rerenderPaper(paper);
    }
  }

  function versionsDialog() {
    const paper = activePaper();
    const current = JSON.stringify(paper?.doc);
    const grouped = new Map();
    const named = version => thesisVersionLabel(version.label) === '初稿';
    for (const version of paper?.versions || []) {
      const content = JSON.stringify(version.doc), previous = grouped.get(content);
      if (!previous || named(version) && !named(previous)) grouped.set(content, version);
    }
    const history = [...grouped].sort(([, a], [, b]) => b.time.localeCompare(a.time));
    if (history.length && !grouped.has(current)) history.unshift([current, { label:'编辑修改', time:paper.updatedAt }]);
    const list = history.map(([content, version]) => {
      const action = content === current ? '<span class="thesis-version-current">当前文稿</span>'
        : views.button('restore', '恢复', 'restore', { attrs: `data-id="${esc(version.id)}"` });
      return `<div class="thesis-version-row"><div><strong>${esc(thesisVersionLabel(version.label))}</strong><time datetime="${esc(version.time)}">${esc(new Date(version.time).toLocaleString('zh-CN', { hour12: false }))}</time></div>${action}</div>`;
    }).join('');
    showDialog('版本记录', `<div class="thesis-dialog-list">${list || '<p class="thesis-muted">手动编辑和对话修改后会保留最近的版本。</p>'}</div>`, { drawer: true });
  }

  async function restore(id, modal) {
    const paper = activePaper();
    const version = paper?.versions.find(item => item.id === id);
    if (!version || !modal || modal.dataset.saving) return;
    const next = manuscriptRevision(paper, version.doc, hasSavedVersion(paper) ? '' : '编辑修改');
    if (!next) return;
    next.cancelledTasks = structuredClone(version.cancelledTasks || []);
    modal.dataset.saving = 'true';
    try {
      await commitManuscriptRevision(paper, next);
      modal.close();
      options.toast('已恢复所选版本。');
    } finally { delete modal.dataset.saving; }
  }

  const textField = (name, label, value, extra = '') => `<label class="thesis-field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${extra}></label>`;
  const choice = (name, value, label, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
  const objectFooter = (id = '') => `<p data-thesis-form-status role="status" class="thesis-form-error"></p><div class="thesis-dialog-footer">${id ? views.button('remove-object', '删除', '', { attrs: `data-id="${esc(id)}"`, kind: 'thesis-danger' }) : views.button('close', '取消', '')}<button type="submit" class="thesis-button thesis-primary">${id ? '保存修改' : '插入文稿'}</button></div>`;

  async function insertLocalImage(input) {
    const instance = editor, paper = activePaper(), file = input.files?.[0];
    input.value = '';
    if (!file || !instance || !paper) return;
    if (!/\.(png|jpe?g|webp)$/iu.test(file.name)) throw Error('请选择 PNG、JPEG 或 WebP 图片。');
    let bookmark = instance.state.selection.getBookmark();
    const mapSelection = ({ transaction }) => { bookmark = bookmark.map(transaction.mapping); };
    instance.on('transaction', mapSelection);
    try {
      const { material, upload } = await prepareThesisMaterial(file, 'related');
      if (activePaper() !== paper || editor !== instance || instance.isDestroyed) return;
      const { $to } = bookmark.resolve(instance.state.doc);
      // Figures are numbered top-level blocks. Place them after the enclosing list or table.
      const position = $to.depth > 1 ? $to.after(1) : $to.pos;
      const caption = Array.from(file.name.replace(/\.[^.]+$/u, '')).slice(0, 160).join('') || '插图';
      const figure = { type:'thesisFigure', attrs:{ thesisId:thesisId(), kind:'image', assetId:material.id, caption, width:100 } };
      pendingFiles.set(upload.id, { ...upload, paperId:paper.id });
      paper.materials.push(material);
      try {
        if (!instance.commands.insertContentAt(position, figure)) throw Error('请将光标放在正文中，再插入图片。');
      } catch (error) {
        pendingFiles.delete(upload.id);
        paper.materials = paper.materials.filter(item => item.id !== material.id);
        throw error;
      }
      instance.view.focus();
      await persistQuietly(paper);
    } finally {
      instance.off('transaction', mapSelection);
    }
  }

  function objectDialog(type, id = '', position) {
    if (!editor) return;
    const paper = activePaper();
    const node = id ? paper.doc.content.find(item => blockId(item) === id) : Number.isInteger(position) ? editor.state.doc.nodeAt(position)?.toJSON() : null;
    const attrs = node?.attrs || {};
    const form = (content, footer = objectFooter(id)) => `<form class="thesis-object-form" data-thesis-form="object" data-type="${type}" data-id="${esc(id)}" data-pos="${Number.isInteger(position) ? position : ''}">${content}${footer}</form>`;
    if (type === 'math' || type === 'inline-math') {
      const inline = type === 'inline-math';
      const preview = `<div class="thesis-formula-preview" data-thesis-math-preview aria-live="polite"></div>`;
      const label = `<label class="thesis-field"><span>LaTeX 公式</span><textarea name="latex" rows="3" required spellcheck="false" maxlength="1800" placeholder="例如 \\frac{a}{b}">${esc(attrs.latex || '')}</textarea></label>`;
      const styles = !id && !inline ? '<label class="thesis-field"><span>公式位置</span><select name="display"><option value="block">独立公式</option><option value="inline">行内公式</option></select></label>' : '';
      const handle = showDialog(inline ? '编辑行内公式' : id ? '编辑公式' : '插入公式', form(`${styles}${label}${preview}${inline ? '' : textField('caption', '公式说明（选填）', attrs.caption, 'maxlength="160"')}`));
      previewFormula(handle.querySelector('form'));
    } else if (type === 'table') {
      const dataset = paper.materials.filter(item => item.type === 'csv');
      const sizes = id ? '<p class="thesis-muted">在正文里可直接编辑单元格，并用工具栏增删行列。</p>' : `<div class="thesis-info-grid thesis-info-pair">${textField('rows', '数据行数', 3, 'type="number" min="1" max="40" required')}${textField('cols', '列数', 3, 'type="number" min="1" max="10" required')}</div>${dataset.length ? `<label class="thesis-field"><span>从 CSV 填入（选填）</span><select name="datasetId"><option value="">手动输入</option>${dataset.map(item => choice('datasetId', item.id, item.name)).join('')}</select></label>` : ''}`;
      showDialog(id ? '编辑表格' : '插入表格', form(`${textField('caption', '表题', attrs.caption, 'maxlength="160" required')}${sizes}${textField('missing', '待补信息（选填）', attrs.missing, 'maxlength="300"')}`));
    } else if (type === 'pending') {
      showDialog('编辑待补事项', form(`${textField('label', '事项', attrs.label, 'required maxlength="160"')}${textField('detail', '需要补充的资料', attrs.detail, 'maxlength="300"')}`));
    } else {
      const data = paper.materials.filter(item => item.type === 'csv');
      const media = paper.materials.filter(item => item.type === 'image');
      if (attrs.sourceFigureId && attrs.assetId) media.push({id:attrs.assetId,name:attrs.caption + '（文献原图）'});
      const chart = attrs.kind === 'chart';
      const tables = currentIndex().objects.filter(item => item.type === 'thesisTable' && !item.pending)
        .filter(item => thesisTableData(paper.doc.content.find(node => blockId(node) === item.id))?.rowCount);
      const binding = attrs.tableId ? 'table:' + attrs.tableId : attrs.datasetId;
      const columns = chartColumns(paper,binding);
      const kind = attrs.kind || 'image';
      const types = `<label class="thesis-field"><span>图的类型</span><select name="kind"><option value="image" ${kind === 'image' ? 'selected' : ''}>图片或截图</option><option value="chart" ${chart ? 'selected' : ''}>数据图</option>${kind === 'diagram' ? '<option value="diagram" selected>结构示意图</option>' : ''}</select></label>`;
      const image = `<div data-thesis-figure-kind="image" ${kind === 'image' ? '' : 'hidden'}><label class="thesis-field"><span>已有图片</span><select name="assetId"><option value="">待上传图片</option>${media.map(item => choice('assetId', item.id, item.name, attrs.assetId)).join('')}</select></label><label class="thesis-field"><span>上传新图片</span><input type="file" name="picture" accept=".png,.jpg,.jpeg,.webp"></label></div>`;
      const plot = `<div data-thesis-figure-kind="chart" ${chart ? '' : 'hidden'}><label class="thesis-field"><span>数据来源</span><select name="datasetId"><option value="">待补数据</option>${data.map(item => choice('datasetId',item.id,item.name,binding)).join('')}${tables.map(item => choice('datasetId','table:' + item.id,item.label,binding)).join('')}</select></label><label class="thesis-field"><span>上传 CSV</span><input type="file" name="csv" accept=".csv"></label><label class="thesis-field"><span>图形</span><select name="chartType">${[['bar','柱状图'],['line','折线图'],['scatter','散点图']].map(([value,label]) => choice('chartType', value, label, attrs.chartType)).join('')}</select></label><div class="thesis-info-grid thesis-info-pair">${['x','y'].map(key => `<label class="thesis-field"><span>${key.toUpperCase()} 轴数据列</span><select name="${key}"><option value="">选择数据列</option>${columns.map(column => choice(key, column, column, attrs[key])).join('')}</select></label>`).join('')}${textField('xLabel', 'X 轴标题（选填）', attrs.xLabel)}${textField('yLabel', 'Y 轴标题（选填）', attrs.yLabel)}</div></div>`;
      const diagram = kind === 'diagram' ? `<div data-thesis-figure-kind="diagram">${views.button('edit-svg', '打开矢量图编辑器', 'edit', { attrs: `data-id="${esc(id)}"` })}</div>` : '';
      showDialog(id ? '编辑插图' : '插入插图', form(`${textField('caption', '图题', attrs.caption, 'maxlength="160" required')}${types}${image}${plot}${diagram}${textField('missing', '待补信息（选填）', attrs.missing, 'maxlength="300"')}${textField('width', '宽度占正文比例（%）', attrs.width || 100, 'type="number" min="25" max="100" required')}`));
    }
  }

  function previewFormula(form) {
    const element = form?.querySelector('[data-thesis-math-preview]');
    if (!element) return;
    const latex = form.elements.latex.value.trim();
    element.classList.remove('thesis-math-invalid');
    if (latex) editorTools.renderThesisMath(element, latex, form.dataset.type !== 'inline-math' && form.elements.display?.value !== 'inline');
    else element.textContent = '公式预览';
  }

  function chartColumns(paper, binding) {
    if (binding?.startsWith('table:')) {
      const table = paper.doc.content.find(node => blockId(node) === binding.slice(6));
      return thesisTableData(table)?.columns || [];
    }
    return paper?.materials.find(item => item.id === binding)?.dataset?.columns || [];
  }

  function fillPlotColumns(form, columns) {
    for (const key of ['x', 'y']) {
      const select = form.elements[key], saved = select.value;
      select.innerHTML = `<option value="">选择数据列</option>${columns.map(column => choice(key, column, column, saved)).join('')}`;
    }
  }

  async function submitObject(form) {
    if (!editor || form.dataset.saving) return;
    const paper = activePaper();
    const { type, id, pos } = form.dataset;
    const values = Object.fromEntries(new FormData(form));
    const existing = paper.doc.content.find(node => blockId(node) === id);
    let attrs, node, uploads = [];
    form.dataset.saving = 'true';
    try {
      if (type === 'table') {
        attrs = { caption: String(values.caption).trim(), missing: values.missing };
        if (!id && values.datasetId) {
          const { parseChartCsv } = await import('./data-charts.js');
          const source = paper.materials.find(item => item.id === values.datasetId);
          const file = source && await readFile(source.id);
          if (!file) throw Error('找不到所选 CSV 文件。');
          const data = parseChartCsv(await file.text());
          if (data.columns.length > 10 || data.rows.length > 150) throw Error('文稿表格最多支持 10 列、150 行数据，请先筛选 CSV。');
          attrs.missing = '';
          node = thesisTable([data.columns, ...data.rows.map(row => data.columns.map(column => row[column]))], attrs);
        } else if (!id) node = thesisTable([Array.from({ length: Number(values.cols) }, (_, i) => `列 ${i + 1}`), ...Array.from({ length: Number(values.rows) }, () => Array(Number(values.cols)).fill(''))], attrs);
      } else if (type === 'math' || type === 'inline-math') {
        const inline = type === 'inline-math' || values.display === 'inline';
        const latex = String(values.latex).trim();
        if (!latex) throw Error('请输入 LaTeX 公式。');
        editorTools.validateThesisMath(latex, !inline);
        attrs = { latex, ...(inline ? {} : { caption: values.caption, missing: '' }) };
        node = { type: inline ? 'thesisInlineMath' : 'thesisEquation', attrs };
      } else if (type === 'pending') attrs = { label: values.label, detail: values.detail };
      else {
        const binding = values.kind === 'chart' ? values.datasetId : '';
        const tableId = binding?.startsWith('table:') ? binding.slice(6) : '';
        attrs = { caption: values.caption, kind: values.kind, width: Number(values.width), missing: values.missing,
          assetId: values.kind === 'image' ? values.assetId : '', datasetId: tableId ? '' : binding, tableId,
          chartType: values.chartType, x: values.x, y: values.y, xLabel: values.xLabel, yLabel: values.yLabel,
          diagram: values.kind === 'diagram' ? existing?.attrs.diagram : null, svg: values.kind === 'diagram' ? existing?.attrs.svg : '' };
        const file = values.kind === 'image' ? values.picture : values.kind === 'chart' ? values.csv : null;
        if (file?.size) {
          formStatus(form, '正在读取文件…');
          const result = await prepareThesisMaterial(file, 'related');
          uploads.push(result);
          if (values.kind === 'image') attrs.assetId = result.material.id;
          else {
            const { columns } = result.material.dataset;
            attrs.tableId = '';
            attrs.datasetId = result.material.id;
            if (!columns.includes(attrs.x)) attrs.x = columns[0];
            if (!columns.includes(attrs.y)) attrs.y = columns[1];
          }
        }
        if (attrs.datasetId || attrs.tableId) {
          const columns = uploads[0]?.material.dataset?.columns || chartColumns(paper, binding);
          if (!columns.includes(attrs.x) || !columns.includes(attrs.y)) throw Error('请选择有效的 X 轴与 Y 轴数据列。');
        }
        if (existing?.attrs.sourceFigureId && existing.attrs.assetId !== attrs.assetId) {
          Object.assign(attrs,{sourceFigureId:'',sourceId:'',sourceCredit:''});
        }
        if (attrs.assetId || attrs.datasetId || attrs.tableId || attrs.diagram || attrs.svg) attrs.missing = '';
        node = { type: 'thesisFigure', attrs };
      }
      if (uploads.length) {
        paper.materials.push(...uploads.map(item => item.material));
        try { await persist(paper, uploads.map(item => item.upload)); }
        catch (error) { paper.materials.splice(-uploads.length); throw error; }
      }
      if (activePaper() !== paper || !editor) return;
      const before = id ? currentIndex().missing.filter(item => item.id === id) : [];
      if (id || type === 'inline-math' && pos !== '') {
        if (!editorTools.editThesisNode(editor, id, attrs, { position: pos === '' ? undefined : Number(pos) })) throw Error('该对象已移动，请重新打开后修改。');
      } else if (node) editor.chain().focus().insertContent(node).run();
      if (before.length && resolvedIssueCount(before,currentIndex().missing.filter(item => item.id === id))) {
        await persist(paper);
        options.toast('已保存，相关待办已更新。');
      }
      dialog?.close();
    } catch (error) { formStatus(form, failMessage(error), true); }
    finally { delete form.dataset.saving; }
  }

  async function editSvg(id) {
    const paper = activePaper(), node = paper?.doc.content.find(item => blockId(item) === id);
    if (!node) return;
    const blob = await thesisFigureMedia(node.attrs, paper, readFile);
    if (!blob) throw Error('当前没有可编辑的矢量图。');
    const { openFigureEditor } = await import('./figure-editor.js');
    dialog?.close();
    openFigureEditor({ svg: await blob.text(), onSave(svg) { if (activePaper() === paper && editor) editorTools.editThesisNode(editor, id, { svg, missing: '' }); } });
  }

  async function sourceDialog(id, page) {
    const paper = activePaper();
    const material = paper?.materials.find(item => item.id === id);
    if (!material) { options.toast('这条引用缺少来源。'); return; }
    const file = await readFile(id);
    const bibliography = material.bibliography || {};
    const savedText = !file && material.searchKind && material.text
      ? new Blob([material.text], {type:'text/plain;charset=utf-8'}) : null;
    const rawUrl = file || savedText ? URL.createObjectURL(file || savedText) : '';
    const externalUrl = thesisSourceUrl(material.url);
    const locator = page && file && (material.type === 'pdf' || file.type === 'application/pdf') ? `#page=${page}` : '';
    const excerpt = page ? material.text?.split(/(?=\[(?:第\s*)?\d+\s*页\])/).find(text => new RegExp(`^\\[(?:第\\s*)?${Number(page)}\\s*页\\]`).test(text)) : material.text;
    const download = rawUrl && (options.downloadLocalSources || savedText);
    const filename = savedText ? material.name + '.txt' : material.originalFilename || material.name;
    const links = [];
    const savedTextLabel = material.fullTextCoverage ? '下载已提取正文' : '下载资料摘录';
    if (rawUrl) links.push(`<a class="thesis-button" href="${esc(rawUrl + (download ? '' : locator))}" ${download ? `download="${esc(filename)}"` : 'target="_blank" rel="noopener noreferrer"'}>${savedText ? savedTextLabel : download ? '下载原始来源' : '打开原始来源'}${page ? ` · 第 ${Number(page)} 页` : ''}</a>`);
    if (externalUrl) links.push(`<a class="thesis-button" href="${esc(externalUrl)}" target="_blank" rel="noopener noreferrer">查看来源网页</a>`);
    const dataUrl = thesisSourceUrl(material.dataUrl || material.fullTextUrl);
    if (dataUrl && dataUrl !== externalUrl) links.push(`<a class="thesis-button" href="${esc(dataUrl)}" target="_blank" rel="noopener noreferrer">${material.dataUrl ? '查看数据文件' : '查看开放全文'}</a>`);
    if (!links.length && material.libraryId) links.push(views.button('library-source', '打开资料库原文', 'book', { attrs: `data-id="${esc(material.libraryId)}"` }));
    const dates = [bibliography.published && '发布日期 ' + String(bibliography.published).slice(0,10), material.searchedAt && '检索日期 ' + material.searchedAt.slice(0,10)].filter(Boolean);
    const access = links.join(' ') + (dates.length ? `<p class="thesis-muted">${esc(dates.join(' · '))}</p>` : '');
    const authors = Array.isArray(bibliography.authors) ? bibliography.authors.join('；') : bibliography.authors;
    const entry = thesisReferenceText(material, thesisFormat(paper).style.citationStyle);
    const textPreview = excerpt ? `<details class="thesis-source-excerpt"><summary>${esc(material.evidence || '原文摘录')} · ${excerpt.length.toLocaleString('zh-CN')} 字符</summary><div></div></details>` : '';
    const modal = showDialog('文献引用', `<p class="thesis-source-record">${esc(entry)}</p>${material.searchProvider ? `<p class="thesis-muted">${esc([material.searchProvider, material.evidence, material.searchedAt?.slice(0, 10)].filter(Boolean).join(' · '))}</p>` : ''}${access}${textPreview}<form class="thesis-object-form" data-thesis-form="bibliography" data-id="${esc(id)}">${textField('title','文献标题',bibliography.title || material.name,'required maxlength="240"')}${textField('authors','作者',authors,'maxlength="240"')}${textField('venue','期刊或出版机构',bibliography.venue,'maxlength="160"')}<div class="thesis-info-grid thesis-info-pair">${textField('year','年份',bibliography.year,'maxlength="12"')}${textField('doi','DOI',bibliography.doi,'maxlength="120"')}${textField('volume','卷',bibliography.volume,'maxlength="40"')}${textField('issue','期',bibliography.issue,'maxlength="40"')}${textField('pages','刊载页码',bibliography.pages,'maxlength="50"')}${textField('publisher','出版社',bibliography.publisher,'maxlength="120"')}</div><div class="thesis-dialog-footer"><button type="submit" class="thesis-button thesis-primary">保存文献信息</button></div></form>`, { onClose: () => { if (rawUrl) URL.revokeObjectURL(rawUrl); } });
    const preview = modal.querySelector('.thesis-source-excerpt');
    preview?.addEventListener('toggle', () => { preview.querySelector('div').textContent = excerpt; }, {once:true});
  }

  function insertLink(kind) {
    if (!editor) return;
    const paper = activePaper();
    const isCitation = kind === 'citation';
    const items = isCitation ? paper.materials.filter(item => item.kind === 'reference').map(item => [item.id, referenceRecord(item)]) : currentIndex().objects.map(item => [item.id, `${item.label} ${item.caption}`]);
    showDialog(isCitation ? '插入文献引用' : '插入交叉引用', items.length ? `<form class="thesis-object-form" data-thesis-form="link" data-type="${kind}"><label class="thesis-field"><span>${isCitation ? '参考文献' : '引用对象'}</span><select name="target" required>${items.map(([id, label]) => choice('target', id, label)).join('')}</select></label>${isCitation ? textField('page', '页码（选填）', '', 'type="number" min="1" max="9999"') : ''}<p class="thesis-form-error" data-thesis-form-status role="status"></p><div class="thesis-dialog-footer"><button class="thesis-button thesis-primary" type="submit">插入文稿</button></div></form>` : `<p class="thesis-muted">${isCitation ? '在「论文信息」中上传参考文献后即可引用。' : '先插入图、表或独立公式。'}</p>`);
  }

  async function exportDialog() {
    const paper = activePaper();
    const index = currentIndex();
    if (!paper || !index.chapters.some(chapter => !index.bibliographyBlocks.has(chapter.id))) {
      options.toast('请先生成初稿或添加正文。');
      return;
    }
    await persist(paper);
    const snapshot = structuredClone(paper);
    const exportModule = await import('./thesis-export.js');
    const profile = await exportModule.thesisPreviewStyle(snapshot, readFile);
    if (activePaper() !== paper) return;
    const pending = thesisAuthorTasks(thesisDocumentIndex(snapshot.doc,snapshot.materials).missing).length;
    const { issues } = exportModule.thesisExportProof(snapshot);
    const manual = issues.filter(issue => !issue.fixed).length;
    const checks = (pending ? `<p class="thesis-check-pending">还有 ${pending} 项需要你补充或确认，可在「图表与待补」中查看。</p>` : '') +
      (issues.length ? `<details class="thesis-proof-issues"><summary>导出校样 · 已处理 ${issues.length - manual} 处，待核对 ${manual} 处</summary>
        <ul>${[...issues].sort((a,b) => Number(a.fixed) - Number(b.fixed)).map(item => `<li><strong>${esc(item.label)}</strong><p>${esc(item.detail)}</p>
          ${item.anchorId ? views.button('jump',item.chapter || '定位原文','',{attrs:`data-id="${esc(item.anchorId)}"`}) : esc(item.chapter)}
          <small>${item.fixed ? '已在导出副本处理' : '需核对原文'}</small></li>`).join('')}</ul></details>` : '');
    const controller = new AbortController();
    let previewUrl = '';
    const modal = showDialog('预览与导出', `<form data-thesis-form="export"><div class="thesis-export-layout"><section class="thesis-export-preview"><iframe title="PDF 预览" data-thesis-pdf hidden></iframe><p role="status" data-thesis-preview-status>正在准备 PDF 预览…</p>${views.button('retry-preview', '重试预览', '', { attrs:'hidden' })}</section><aside class="thesis-export-settings"><section><h3>当前版式</h3><strong>${esc(profile.name)}</strong><p>预览为当前文稿生成的 PDF。</p>${checks}</section><section><h3>导出文件</h3><label class="thesis-format"><input type="radio" name="format" value="pdf" checked><span><strong>PDF 文档</strong><small>与预览相同</small></span></label><label class="thesis-format"><input type="radio" name="format" value="docx"><span><strong>Word 文档</strong><small>可继续编辑</small></span></label></section></aside></div><p data-thesis-form-status class="thesis-form-error" role="status"></p><div class="thesis-dialog-footer">${views.button('close', '返回文稿', '')}<button type="submit" class="thesis-button thesis-primary">${options.icon('download')}导出文件</button></div></form>`, {
      wide:true, onClose() { controller.abort(); if (previewUrl) URL.revokeObjectURL(previewUrl); }
    });
    modal.snapshot = snapshot;
    modal.exportModule = exportModule;
    modal.exportOptions = { profile, signal:controller.signal };
    const iframe = modal.querySelector('[data-thesis-pdf]');
    const status = modal.querySelector('[data-thesis-preview-status]');
    const retry = modal.querySelector('[data-thesis-action="retry-preview"]');
    modal.loadPdf = () => {
      if (modal.pdfPromise) return modal.pdfPromise;
      retry.hidden = true;
      status.textContent = '正在生成 PDF 预览…';
      modal.pdfPromise = exportModule.buildThesisFile(snapshot, 'pdf', readFile, {
        ...modal.exportOptions, onProgress:message => { status.textContent = message; }
      }).then(file => {
        controller.signal.throwIfAborted();
        previewUrl = URL.createObjectURL(file.blob);
        iframe.src = previewUrl;
        iframe.hidden = false;
        status.hidden = true;
        return file;
      }).catch(error => {
        modal.pdfPromise = null;
        if (modal.open) {
          status.textContent = failMessage(error);
          retry.hidden = false;
        }
        throw error;
      });
      return modal.pdfPromise;
    };
    void modal.loadPdf().catch(() => {});
  }

  async function submitExport(form) {
    const modal = form.closest('dialog');
    const selected = new FormData(form).get('format');
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    formStatus(form, '正在准备文件…');
    try {
      const file = selected === 'pdf' ? await modal.loadPdf() : await modal.exportModule.buildThesisFile(modal.snapshot, selected, readFile, {
        ...modal.exportOptions, onProgress:message => formStatus(form, message)
      });
      if (modal.open) formStatus(form, `已下载 ${modal.exportModule.downloadThesisFile(modal.snapshot, file)}`);
    } catch (error) {
      if (modal.open) formStatus(form, failMessage(error), true);
    } finally {
      submit.disabled = false;
    }
  }

  const commands = {
    undo: 'undo', redo: 'redo', bold: 'toggleBold', italic: 'toggleItalic', underline: 'toggleUnderline', 'bullet-list': 'toggleBulletList',
    'ordered-list':'toggleOrderedList',
    'add-row': 'addRowAfter', 'add-column': 'addColumnAfter', 'delete-row': 'deleteRow', 'delete-column': 'deleteColumn'
  };

  async function onClick(event) {
    const control = event.target.closest('[data-thesis-action]');
    if (!control) {
      if (event.target.closest('[data-chat-stage="composer"] [data-thesis-float-panel]')
          && !event.target.closest('button, a, input, select, label, [data-thesis-float-quote]')) {
        showFloatingHistory(activePaper());
      }
      return;
    }
    if (control.disabled) return;
    const action = control.dataset.thesisAction, id = control.dataset.id;
    const paper = activePaper();
    if (control.closest('dialog')?.dataset.saving) return;
    try {
      if (commands[action] && editor) {
        const target = ['bold','italic','underline'].includes(action) ? mounted.headingEditors.formattingTarget() : mounted.headingEditors.active || editor;
        if (action === 'bold') { editorTools.toggleThesisBold(target); target.view.focus(); }
        else target.chain().focus()[commands[action]]().run();
        return;
      }
      if (action === 'ribbon-tab') {
        ribbonTab = id === 'insert' ? 'insert' : 'home';
        for (const tab of mounted.root.querySelectorAll('[data-thesis-ribbon-tab]')) tab.setAttribute('aria-pressed', String(tab.dataset.id === ribbonTab));
        for (const panel of mounted.root.querySelectorAll('[data-thesis-ribbon-panel]')) panel.hidden = panel.dataset.thesisRibbonPanel !== ribbonTab;
        return;
      }
      if (action === 'insert-local-image' && editor) { mounted.root.querySelector('[data-thesis-local-image]').click(); return; }
      if (editor && (action.startsWith('align-') || action === 'clear-format' || action === 'reset-text-color')) {
        const target = mounted.headingEditors.formattingTarget();
        if (action === 'clear-format') editorTools.clearThesisTextFormat(target);
        else if (action === 'reset-text-color') editorTools.setThesisTextFormat(target, 'color', null);
        else editorTools.setThesisParagraphFormat(target, 'textAlign', action.slice(6));
        target.view.focus();
        return;
      }
      if (action === 'close') dialog?.close();
      else if (action === 'home') options.go(routeFor());
      else if (action === 'retry-load') { load(); paint(); }
      else if (action === 'papers') papersDialog();
      else if (action === 'delete-paper') deletePaperDialog(id);
      else if (action === 'cancel-delete-paper') {
        if (control.form.hasAttribute('data-from-paper-list')) papersDialog(control.form.dataset.query);
        else dialog?.close();
      }
      else if (action === 'new' || action === 'info') openInfo(action === 'info');
      else if ((action === 'download-experiment-demo' || action === 'download-experiment-file') && paper) {
        const material = paper.materials.find(item => item.id === id);
        if (!material) throw Error('未找到已保存的实验文件。');
        const { downloadThesisExperimentFile } = await import('./thesis-experiments.js');
        await downloadThesisExperimentFile(material,{ readFile });
      }
      else if (action === 'import') openImport();
      else if (action === 'open-paper') {
        dialog?.close();
        options.go(routeFor(id));
      }
      else if (action === 'dialogue' || action === 'manuscript') options.go(routeFor(paper?.id, action));
      else if (action === 'configure') configureRoles();
      else if (action === 'manuscript-fullscreen') setManuscriptFullscreen(paper, !manuscriptChatState(paper).fullscreen);
      else if (action === 'show-chat-history') showFloatingHistory(paper);
      else if (['toggle-float','close-float','clear-excerpt','selection-request','start-request','cancel-request'].includes(action)) handleFloatingAction(paper, action);
      else if (action === 'attach-chat') control.form.querySelector('[data-thesis-files="chat"]').click();
      else if (action === 'toggle-paper-sidebar') togglePaperSidebar();
      else if (action === 'refresh-balance') await refreshBalance();
      else if (action === 'rename-chapter') renameChapterDialog(id);
      else if (action === 'generate') await generate(paper);
      else if (action === 'retry-chat') await sendChat();
      else if (action === 'stop') {
        const run = activeRun();
        if (run) {
          run.stopRequested = true;
          run.controller.abort();
        }
      }
      else if (action === 'drop-chat-file' && paper) { const draft = chatDraft(paper.id); draft.uploads = draft.uploads.filter(item => item.material.id !== id); rerenderPaper(paper); }
      else if (action === 'drop-form-file' && formState) {
        formState.fields = Object.fromEntries(new FormData(control.closest('form')));
        formState.materials = formState.materials.filter(item => item.id !== id);
        refreshInfo(formState);
      } else if (action === 'show-edit' && paper) {
        if (mounted?.page === 'manuscript') jump(id);
        else { focusTarget = id; options.go(routeFor(paper.id, 'manuscript')); }
      }
      else if (action === 'jump') { dialog?.close(); jump(id); }
      else if (action === 'zoom-in') zoomManuscript(manuscriptZoom + THESIS_ZOOM.step);
      else if (action === 'zoom-out') zoomManuscript(manuscriptZoom - THESIS_ZOOM.step);
      else if (action === 'zoom-reset') zoomManuscript(THESIS_ZOOM.normal);
      else if (action === 'toggle-outline') {
        outlineCollapsed = !outlineCollapsed;
        mounted.root.querySelector('.thesis-document-layout').toggleAttribute('data-thesis-outline-collapsed', outlineCollapsed);
        control.setAttribute('aria-expanded', String(!outlineCollapsed));
        control.querySelector('span').textContent = outlineCollapsed ? '展开目录' : '收起目录';
      }
      else if (action === 'outline' || action === 'chapters') sectionsDialog(action === 'chapters');
      else if (action === 'chapter-up' || action === 'chapter-down') await moveChapter(id, action === 'chapter-up' ? -1 : 1);
      else if (action === 'objects') objectListDialog();
      else if (action === 'research-facts') researchFactsDialog();
      else if (action === 'independent-review' && paper && !activeRun()) {
        dialog?.close();
        const run = startRun(paper,'正在准备独立审校…',undefined,{reviewOnly:true});
        if (!run) return;
        try {
          await independentlyReview(paper,run,async () => { await persist(paper); syncManuscript(paper); });
          await saveReply(paper,{ role:'assistant',text:paper.independentReview.summary,trace:resultTrace(run) });
        } finally { runs.delete(paper.id); rerenderPaper(paper); objectListDialog(); }
      }
      else if (['retry-visual','retry-visual-plan'].includes(action) && paper && !activeRun()) {
        const failed = action === 'retry-visual' ? paper.visualFailures?.[Number(id)] : null;
        if (action === 'retry-visual' && !failed) return;
        dialog?.close();
        const run = startRun(paper,'正在读取图表任务…');
        if (!run) return;
        try {
          await finishDraftFigures(paper,run,[],'',async () => { await persist(paper); syncManuscript(paper); },failed ? [failed.plan] : undefined);
          await saveReply(paper,{ role:'assistant',text:run.trace.steps.at(-1)?.detail || '图表任务已结束。',trace:resultTrace(run) });
        } finally { runs.delete(paper.id); rerenderPaper(paper); objectListDialog(); }
      }
      else if (action === 'view-closeout') viewCloseout();
      else if (action === 'generate-at-pending') pendingVisualDialog(id, control.dataset.group);
      else if (action === 'choose-suggestion') await chooseSuggestion(id);
      else if (action === 'review-pending' && paper) {
        dialog?.close();
        options.go(routeFor(paper.id));
        await sendChat(undefined, undefined, true);
      } else if (action === 'supplement-pending' && paper) {
        const item = currentIndex().missing.find(issue => issue.id === id && issue.code === control.dataset.code);
        if (!item || !(isThesisAuthorTask(item) || item.code === 'placeholder' && item.category === 'content')) return;
        const draft = chatDraft(paper.id);
        if (!draft.text.trim()) {
          const verb = item.category === 'confirmation' ? '确认' : '补充';
          const position = item.chapter ? `「${item.chapter}」的` : '';
          draft.text = `我来${verb}${position}待办「${item.label}」。\n`;
        }
        dialog?.close();
        options.go(routeFor(paper.id));
        requestAnimationFrame(() => document.querySelector('#thesis-question')?.focus({ preventScroll:true }));
      }
      else if (action === 'versions') versionsDialog();
      else if (action === 'restore') await restore(id, control.closest('dialog'));
      else if (action === 'insert-source' || action === 'insert-crossref') insertLink(action === 'insert-source' ? 'citation' : 'crossref');
      else if (action === 'source') await sourceDialog(id, control.dataset.page);
      else if (action === 'library-source') { dialog?.close(); await options.openLibrarySource(id); }
      else if (action === 'insert-figure' || action === 'insert-table' || action === 'insert-math') objectDialog(action.replace('insert-', ''));
      else if (action === 'edit-inline-math') objectDialog('inline-math', '', Number(control.dataset.pos));
      else if (action === 'edit-object') {
        const node = paper?.doc.content.find(item => blockId(item) === id);
        if (node) objectDialog({ thesisFigure: 'figure', thesisTable: 'table', thesisEquation: 'math', thesisPending: 'pending' }[node.type], id);
      } else if (action === 'remove-object') {
        if (editor && paper) { recordThesisVersion(paper, '删除对象前'); editorTools.editThesisNode(editor, id, {}, { remove: true }); dialog?.close(); }
      } else if (action === 'edit-svg') await editSvg(id);
      else if (action === 'export') await exportDialog();
      else if (action === 'retry-preview') await control.closest('dialog').loadPdf();
    } catch (error) { options.toast(failMessage(error)); }
  }

  async function onSubmit(event) {
    const form = event.target;
    const purpose = form.dataset.thesisForm;
    if (!purpose) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      if (purpose === 'info') await submitInfo(form, event.submitter?.value);
      else if (purpose === 'delete-paper') await deletePaper(form);
      else if (purpose === 'directions') await submitDirections(form, event.submitter?.value);
      else if (purpose === 'chat') await sendChat(form);
      else if (purpose === 'closeout') await submitCloseout(form,event.submitter?.value);
      else if (purpose === 'generate-at-pending') await submitPendingVisual(form);
      else if (purpose === 'object') await submitObject(form);
      else if (purpose === 'export') await submitExport(form);
      else if (purpose === 'chapter' && editor) {
        const paper = activePaper();
        const fields = new FormData(form);
        const { doc, id } = addThesisSection(paper.doc, fields.get('title'), fields.get('parent'));
        const next = manuscriptRevision(paper, doc, '编辑修改');
        await commitManuscriptRevision(paper, next);
        dialog?.close();
        jump(id);
      } else if (purpose === 'rename-chapter' && editor) {
        const paper = activePaper();
        const title = new FormData(form).get('title').trim();
        const node = paper.doc.content.find(block => block.type === 'heading' && blockId(block) === form.dataset.id);
        if (!node || !title) { formStatus(form, '请填写有效的章节标题。', true); return; }
        const content = paper.doc.content.map(block => block === node ? { ...block, content:[{ type:'text', text:title }] } : block);
        const next = manuscriptRevision(paper, { ...paper.doc, content }, '编辑修改');
        if (next) await commitManuscriptRevision(paper, next);
        sectionsDialog(true);
      } else if (purpose === 'link' && editor) {
        const data = new FormData(form), target = data.get('target'), paper = activePaper();
        const page = Number(data.get('page')) || null;
        const isCitation = form.dataset.type === 'citation';
        const source = paper.materials.find(item => item.id === target);
        if (isCitation && page && (!source.pages || page > source.pages)) { formStatus(form, '该页码超出已知原文范围，可以清空页码后引用。', true); return; }
        editor.chain().focus().insertContent(isCitation ? { type: 'thesisCitation', attrs: { refId: target, page } } : { type: 'thesisCrossref', attrs: { targetId: target } }).run();
        dialog?.close();
      } else if (purpose === 'bibliography') {
        const paper = activePaper(), item = paper?.materials.find(material => material.id === form.dataset.id);
        if (!item) return;
        item.bibliography = { ...item.bibliography, ...Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()])) };
        refreshEditor(paper);
        await persist(paper);
        dialog?.close();
      }
    } catch (error) { formStatus(form, failMessage(error), true); }
  }

  function onChange(event) {
    const input = event.target;
    if (input.hasAttribute('data-thesis-local-image')) {
      void insertLocalImage(input).catch(error => options.toast(failMessage(error)));
    } else if (input.dataset.thesisFormat && editor) {
      const key = input.dataset.thesisFormat;
      const target = mounted.headingEditors.formattingTarget();
      if (THESIS_TEXT_ATTRIBUTES.includes(key)) editorTools.setThesisTextFormat(target, key, input.value);
      else editorTools.setThesisParagraphFormat(target, key, input.value);
      target.view.focus();
    } else if (input.dataset.thesisFiles === 'chat') void attachChatFiles(input);
    else if (input.dataset.thesisFiles) void attachFormFiles(input);
    else if (input.form?.dataset.thesisForm === 'directions' && input.type === 'radio') {
      const custom = input.closest('[data-thesis-direction-question]')?.querySelector('[data-thesis-direction-custom]');
      if (custom) custom.hidden = custom.disabled = input.value !== 'custom';
    }
    else if (input.hasAttribute('data-thesis-heading') && editor) {
      const level = Number(input.value);
      if (level) editor.chain().focus().setHeading({ level }).run();
      else editor.chain().focus().setParagraph().run();
    } else if (input.form?.dataset.thesisForm === 'object') {
      if (input.name === 'display') previewFormula(input.form);
      if (input.name === 'kind') for (const element of input.form.querySelectorAll('[data-thesis-figure-kind]')) element.hidden = element.dataset.thesisFigureKind !== input.value;
      if (input.name === 'datasetId' && input.form.dataset.type === 'figure') fillPlotColumns(input.form, chartColumns(activePaper(),input.value));
    }
  }

  function onInput(event) {
    const input = event.target, paper = activePaper();
    if (input.id === 'thesis-question' && paper) { chatDraft(paper.id).text = input.value; syncSend(); }
    if (input.hasAttribute('data-thesis-search')) refreshOpenPaperList();
    if (input.name === 'latex') previewFormula(input.form);
  }

  window.addEventListener('pagehide', () => { for (const id of timers.keys()) if (papers.has(id)) persistQuietly(papers.get(id)); });

  return {
    markup() {
      const current = route(), paper = activePaper();
      if (!current) return '';
      const { page } = current;
      let inner, usage;
      if (!paper) inner = views.home({ loading: !store && !loadError, failed: loadError, missing: Boolean(current.id), papers: papers.values(), runs });
      else if (page === 'manuscript') inner = views.manuscript(paper, outlineCollapsed, manuscriptZoom, floatingMarkup(paper), { ...manuscriptChatState(paper), ribbonTab });
      else {
        const model = roleModel('writer'), run = activeRun();
        inner = views.dialogue(paper, run, chatDraft(paper.id), {
          modelLabel: options.modelLabel(model), modelAvailable: canModel(model),
          ...chatControls(model, run)
        });
        if (sidebarPages.has(page)) usage = usageDetails(paper, run, model);
      }
      if (paper) {
        const open = sidebarPages.has(page);
        inner = `${views.header(paper, page, failedSaves.has(paper.id), open)}
          <div class="thesis-sidebar-layout" data-thesis-sidebar-layout="${page}" ${open ? 'data-sidebar-open' : ''}>
            ${inner}${views.sidebar(paper, page, open, usage)}
          </div>`;
      }
      return `<section class="thesis-workbench" data-thesis-root>${inner}</section>`;
    },
    beforeRender() {
      clearInterval(activityClock);
      if (!mounted) return;
      mounted.keys?.abort();
      unmountFloat?.();
      unmountSelection?.();
      unmountFloat = undefined;
      unmountSelection = undefined;
      const current = route();
      if (current?.page === 'manuscript' && mounted.page === current.page && current.id === mounted.paper?.id) {
        rememberFloatingLog();
        if (editor) {
          restoreEditorSelection = {
            paperId:current.id, doc:mounted.manuscriptDocument, bookmark:editor.state.selection.getBookmark(),
            marks:editor.state.storedMarks?.map(mark => mark.toJSON()), focused:editor.view.hasFocus()
          };
        }
        const focused = document.activeElement;
        restoreChatFocus = focused?.id === 'thesis-question' ? '#thesis-question'
          : focused?.matches('[data-thesis-float-launcher]') ? '[data-thesis-float-launcher]' : '';
      } else {
        ribbonTab = 'home';
        restoreEditorSelection = undefined;
        floating.fullscreenFor = '';
        floating.stage = 'launcher';
        floating.log = null;
        restoreChatFocus = '';
      }
      const scroller = mounted.root.querySelector('[data-thesis-scroll]');
      if (scroller) scrollPositions.set(scrollKey(mounted), { top: scroller.scrollTop, left: scroller.scrollLeft, zoom: manuscriptZoom });
      if (mounted.paper && timers.has(mounted.paper.id)) persistQuietly(mounted.paper);
      mounted.headingEditors?.destroy();
      if (editor) { editor.destroy(); editor = null; }
      if (!route()) dialog?.close();
      mounted = null;
    },
    afterRender() {
      const root = document.querySelector('[data-thesis-root]');
      if (!root) return;
      const current = route();
      mounted = { root, paper: activePaper(), page: current.page };
      if (!store && !loadError) load();
      root.addEventListener('click', onClick);
      root.addEventListener('input', onInput);
      root.addEventListener('change', onChange);
      root.addEventListener('submit', onSubmit);
      if (current.page === 'manuscript' && mounted.paper) {
        root.addEventListener('mousedown', event => {
          // Ribbon buttons act on the current Word-style selection, including stored marks at a caret.
          if (event.button === 0 && event.target.closest('.thesis-ribbon button')) event.preventDefault();
        });
        const keys = new AbortController();
        mounted.keys = keys;
        document.addEventListener('keydown', event => {
          if (event.defaultPrevented || event.isComposing || dialog?.open || document.querySelector('#modal-root .modal')) return;
          const paper = activePaper();
          if (!paper) return;
          if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's'
              && event.target.closest?.('.thesis-manuscript') && !event.target.closest('[data-thesis-float]')) {
            event.preventDefault();
            void persist(paper).then(() => options.toast('文稿已保存。')).catch(() => {});
            return;
          }
          const { fullscreen, open } = manuscriptChatState(paper);
          if (event.key === 'F11' || event.key === 'Escape' && fullscreen && event.target === document.body) {
            event.preventDefault();
            if (event.key === 'Escape' && open) handleFloatingAction(paper, 'close-float');
            else setManuscriptFullscreen(paper, !fullscreen);
          }
        }, { signal:keys.signal });
      }
      root.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing) return;
        const paper = activePaper();
        const fullscreen = current.page === 'manuscript' && paper && manuscriptChatState(paper).fullscreen;
        if (event.key === 'Escape' && (event.target.closest('[data-thesis-float-panel]') || fullscreen && floating.stage !== 'launcher')) {
          event.preventDefault();
          handleFloatingAction(paper, 'close-float');
          return;
        }
        if (event.key === 'Escape' && fullscreen) {
          event.preventDefault();
          setManuscriptFullscreen(paper, false);
          return;
        }
        if (event.key === 'Escape' && sidebarPages.has(current.page)
            && event.target.closest('[data-thesis-sidebar-toggle], #thesis-paper-sidebar')) {
          event.preventDefault();
          togglePaperSidebar();
          return;
        }
        const sendKey = current.page === 'manuscript' ? !event.shiftKey : event.ctrlKey || event.metaKey;
        if (event.target.id !== 'thesis-question' || event.key !== 'Enter' || !sendKey) return;
        event.preventDefault();
        const form = event.target.form;
        const send = form.querySelector('button[type="submit"]:enabled');
        if (send) form.requestSubmit(send);
      });
      mountEditor(mounted);
      if (current.page !== 'manuscript') restoreScroll(mounted);
      const layer = root.querySelector('[data-thesis-float]');
      if (layer) {
        unmountFloat = mountThesisFloat(layer, floating);
        syncSelectionRequest(mounted.paper, layer.parentElement);
        restoreFloatingLog();
        if (restoreChatFocus) layer.querySelector(restoreChatFocus)?.focus({ preventScroll:true });
      }
      if (sidebarPages.has('dialogue') && mounted.paper && mounted.page === 'dialogue' && balanceFor(roleModel('writer')).status === 'idle') void refreshBalance();
      watchActivityClock();
    }
  };
}
