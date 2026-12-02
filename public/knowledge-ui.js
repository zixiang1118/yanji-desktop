import {teamState} from './team-client.js';
import {initTeamUI,teamMarkup} from './team-ui.js';
import { openComposerPicker } from './composer-picker.js';
import {autoReader,createCompletionStatusSync} from './knowledge-auto-reader.js';
import { knowledgeAnalysisUI } from './knowledge-analysis-ui.js';
import { deleteDocumentAnalysis, deleteLibraryAnalysis, exportAnalysisBackup, importAnalysisBackup, validateAnalysisBackup, readCardIndex, getDocumentCard } from './knowledge-analysis-store.js';
import { retrieveWithCards, sourceQuoteOffset } from './knowledge-card-retrieval.js';
import { parseAttachment } from './document-attachments.js';
import {isConvertedMarkdown} from './document-conversion.js';
import { retrieveLocalEvidence } from './knowledge-retrieval.js';
import { safeKnowledgeOverview, isKnowledgeAccessQuery, buildKnowledgeInventory, knowledgeEvidenceContext } from './knowledge-overview.js';
import { getSelectedModel, getModelKey } from './model-store.js';
import { setReadingModelSelection } from './knowledge-reading-model.js';
import { resolveKnowledgeQuery } from './literature-query.js';
import { RESEARCH_SOURCES, normalizeResearchSource } from './research-sources.js';
import { listKnowledgeBases, createKnowledgeBase, updateKnowledgeBase, deleteKnowledgeBase, listKnowledgeDocuments, addKnowledgeDocument, getKnowledgeDocument, refreshKnowledgeDocument, deleteKnowledgeDocument, searchKnowledge, exportKnowledgeBackup, importKnowledgeBackup, createKnowledgeRecord, updateKnowledgeDocument, attachKnowledgeOriginal, mergeKnowledgeRecord } from './knowledge-store.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const size = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.ceil(n / 1024)) + ' KB';
let bases = [], documents = [], selected = 'all', scope = 'local', loading = true, error = '', search = '', hits = [], searched = false, searchVersion = 0, uploadBusy = false, queue = [], config, ready, timer, projectFilter = '', statusFilter = '', attachId = '';
let searchController, searchWarning = '', searchMode = '', categoriesOpen = false;
const recordFormSnapshots = new WeakMap();
const recordFormSnapshot = form => JSON.stringify([...new FormData(form).entries()]);
try { scope = normalizeResearchSource(localStorage.getItem('yanji-knowledge-scope')); selected = localStorage.getItem('yanji-knowledge-selected') || 'all'; } catch {}
const svg = name => config?.icon(name) || '';
const action = (name, text, icon = '', extra = '') => (['delete-document','delete-base'].includes(name)&&teamState.activeTeam?.role!=='admin')?'': `<button type="button" class="kb-button${['upload','ask'].includes(name) ? ' primary' : ''}" data-action="kb-${name}" ${extra}>${icon ? svg(icon) : ''}${text}</button>`;
function storeSelection() { try { localStorage.setItem('yanji-knowledge-scope', scope); localStorage.setItem('yanji-knowledge-selected', selected); } catch {} }
async function refresh() {
  const previous = selected;
  [bases, documents] = await Promise.all([listKnowledgeBases(), listKnowledgeDocuments()]);
  if (selected !== 'all' && !bases.some(b => b.id === selected)) selected = 'all';
  if (selected !== previous) clearSearch();
  error = '';
  storeSelection();
  await knowledgeAnalysisUI.refresh(bases.find(base => base.id === selected), analysisDocuments());
}
function clearSearch() { clearTimeout(timer); searchController?.abort(); search = ''; hits = []; searched = false; searchWarning = ''; searchMode = ''; searchVersion++; }
function repaint() { config.onChange(); }
function getProjects() { return config?.getProjects?.() || []; }
function projectLabel(id) { const project = getProjects().find(p => p.id === id); return project ? project.name + (project.deleted || project.archived ? '（已归档）' : '') : '已移除的课题'; }
function belongsToProject(doc, id) { return !id || (doc.projectIds || []).includes(id); }
function selectedDocuments() { return documents.filter(d => (selected === 'all' || d.baseId === selected) && belongsToProject(d, projectFilter) && (!statusFilter || (d.status || '待读') === statusFilter)); }
function analysisDocuments() { return documents.filter(d => d.baseId === selected && d.characters > 0); }
function matchesRecord(doc) { const value = search.trim().toLocaleLowerCase(); return !value || [doc.title, doc.name, doc.author, doc.year, doc.doi, doc.notes].some(field => String(field || '').toLocaleLowerCase().includes(value)); }
function updateReadingIndicators() {
 const summary=document.querySelector('#kb-auto-reading');
 if(summary) {
  const html=autoReader.markup();
  if(summary.innerHTML!==html)summary.innerHTML=html;
 }
 for(const row of document.querySelectorAll('[data-reading-document]')) {
  const html=autoReader.markup(row.dataset.readingDocument);
  if(row.innerHTML!==html)row.innerHTML=html;
 }
}
// The reading queue is shared. A completion may have happened in another
// browser, so refresh document metadata when the queue observes a new result.
let statusRefresh=Promise.resolve();
function refreshCompletedStatuses(teamId) {
 statusRefresh=statusRefresh.catch(()=>{}).then(async()=>{
  const next=await listKnowledgeDocuments();
  if(teamState.activeTeam?.id!==teamId)return;
  const previous=new Map(documents.map(doc=>[doc.id,doc.status||'待读']));
  const changed=next.some(doc=>previous.get(doc.id)!==(doc.status||'待读'));
  documents=next;
  if(!changed)return;
  const list=document.querySelector('#kb-document-list');
  if(list)list.innerHTML=resultMarkup();
  const count=document.querySelector('.kb-sidebar-stats > div:last-child strong');
  if(count)count.textContent=String(documents.filter(d=>(selected==='all'||d.baseId===selected)&&d.status==='已读').length);
  const intro=document.querySelector('.kb-workspace > .kb-section-heading .kb-intro');
  if(intro){const docs=selectedDocuments(),base=bases.find(b=>b.id===selected);intro.textContent=docs.length+' 篇资料 · '+docs.filter(d=>d.characters>0).length+' 篇含全文'+(base?.description?' · '+base.description:'');}
 });
 return statusRefresh;
}
const completionStatusSync=createCompletionStatusSync({refresh:refreshCompletedStatuses,activeTeam:()=>teamState.activeTeam?.id});
function readingUpdated(snapshot) {
 updateReadingIndicators();
 completionStatusSync.update(snapshot);
}
function documentMarkup(doc) {
  const title = doc.title || doc.name, projectNames = (doc.projectIds || []).map(projectLabel), baseName = bases.find(base => base.id === doc.baseId)?.name;
  return `<article class="kb-document" data-document-id="${esc(doc.id)}"><div class="kb-file-icon ${esc(doc.type)}">${doc.type === 'record' ? svg('book') : doc.type === 'docx' ? 'W' : ['ppt','pptx'].includes(doc.type) ? 'P' : doc.type === 'xlsx' ? 'X' : esc(doc.type?.toUpperCase() || 'TXT')}</div><div class="kb-document-main"><button type="button" class="kb-document-title" data-action="kb-view-document" data-id="${esc(doc.id)}">${esc(title)}</button><div class="kb-document-meta"><span>${esc(doc.author || '作者待补充')}${doc.year ? ' · ' + esc(doc.year) : ''}</span><span class="kb-badge">${esc(doc.status || '待读')}</span><span>${doc.characters > 0 ? '已提取正文' : '待补全文'}</span>${selected === 'all' && baseName ? `<span>${esc(baseName)}</span>` : ''}${doc.demo ? '<span class="demo-badge">示例</span>' : ''}</div><div class="kb-document-detail"><p class="kb-projects-label">${esc(projectNames.length ? projectNames.join(' · ') : '未关联课题')}</p>${doc.characters > 0 ? `<div class="kb-reading-indicator" data-reading-document="${esc(doc.id)}">${autoReader.markup(doc.id)}</div>` : ''}</div></div><div class="kb-document-actions"><button type="button" class="kb-button" data-action="ka-document" data-id="${esc(doc.id)}" aria-label="查看或编辑文献卡：${esc(title)}">文献卡</button>${action('view-document', '打开', 'document', `data-id="${esc(doc.id)}" aria-label="打开资料：${esc(title)}"`)}${action('delete-document', '', 'trash', `data-id="${esc(doc.id)}" aria-label="删除资料：${esc(title)}"`)}</div></article>`;
}
function resultMarkup() {
  const docs = selectedDocuments().filter(matchesRecord);
  if (!search.trim()) return docs.length ? docs.map(documentMarkup).join('') : `<div class="kb-empty">${svg('book')}<h3>${projectFilter || statusFilter ? '当前筛选下还没有资料' : '把论文和阅读笔记放在一起'}</h3><p>上传全文，或先添加题录和笔记；之后可随时补充原文件。</p>${action('new-record', '添加题录', 'plus')}</div>`;
  const records = docs.length ? `<div class="kb-section-heading"><strong>标题、作者与笔记</strong><span>${docs.length} 篇资料</span></div>${docs.map(documentMarkup).join('')}` : '';
  if (!searched) return records + '<p class="kb-note" role="status">正在检索文献正文…</p>';
  return records + (searchWarning ? `<p class="kb-note rag-warning">${esc(searchWarning)}</p>` : '') + `<div class="kb-section-heading"><strong>正文检索结果${searchMode === 'hybrid' ? ' · 关键词 + 语义' : ' · 关键词'}</strong><span>${hits.length} 个相关片段</span></div>` + (hits.length ? hits.map((hit, i) => `<article class="kb-hit"><div class="kb-hit-meta"><strong>${esc(hit.name)}</strong><span>${hit.page ? '第 ' + hit.page + ' 页' : '片段 ' + (hit.chunkIndex + 1)}</span></div><p class="kb-hit-text">${esc(hit.text)}</p>${action('view-hit', '查看资料', 'book', `data-index="${i}"`)}</article>`).join('') : `<div class="kb-empty"><h3>${docs.length ? '正文暂无匹配片段' : '没有找到匹配内容'}</h3><p>可尝试作者、标题中的词语，或论文中的中英文关键词。</p></div>`);
}
function queueMarkup() { return queue.length ? `<div class="kb-upload-status" aria-live="polite">${queue.map(q => `<div class="kb-progress ${q.error ? 'error' : ''}"><strong>${esc(q.name)}</strong><span>${esc(q.status)}</span></div>`).join('')}</div>` : ''; }
function pageMarkup() {
  const base = bases.find(b => b.id === selected), docs = selectedDocuments();
  const categoryDocs = documents.filter(d => selected === 'all' || d.baseId === selected);
  const fullTextCount = categoryDocs.filter(d => d.characters > 0).length;
  const readCount = categoryDocs.filter(d => d.status === '已读').length;
  const category = (id, title, count) => `<button type="button" class="kb-base ${id === selected ? 'selected' : ''}" data-action="kb-select-base" data-id="${esc(id)}" aria-pressed="${id === selected}"><span class="kb-base-icon">${svg('book')}</span><span class="kb-base-info"><strong>${esc(title)}</strong></span><span class="kb-base-count">${count}</span></button>`;
  return `<section class="kb-page">${teamMarkup()}<div class="kb-heading"><div><p class="kb-intro">管理课题组的论文全文、阅读笔记和文献卡。</p></div><div class="kb-actions">${action('import', '导入备份', 'restore')}${action('export', '导出备份', 'download')}</div></div>
  ${loading ? '<div class="kb-empty" role="status">正在打开资料库…</div>' : error ? `<div class="kb-empty" role="alert"><h3>资料库暂时无法打开</h3><p>${esc(error)}</p>${action('reload', '重新读取', 'restore')}</div>` : `<div class="kb-category-controls"><button type="button" class="kb-button kb-categories-toggle" data-action="kb-toggle-categories" aria-controls="kb-categories" aria-expanded="${categoriesOpen}">${svg('book')}<span>分类</span>${svg('down')}</button></div><div class="kb-layout${categoriesOpen ? '' : ' kb-categories-closed'}"><aside id="kb-categories" class="kb-bases" aria-label="资料分类" ${categoriesOpen ? '' : 'hidden'}><div class="kb-section-heading"><strong>资料分类</strong></div>${category('all', '全部资料', documents.length)}${bases.map(b => category(b.id, b.name, documents.filter(d => d.baseId === b.id).length)).join('')}${action('new-base', '新建分类', 'plus')}<section class="kb-sidebar-overview" aria-label="当前分类概览"><div class="kb-sidebar-overview-heading"><strong>资料概览</strong><span>${selected === 'all' ? '全部分类' : esc(base?.name || '')}</span></div><div class="kb-sidebar-stats"><div><strong>${categoryDocs.length}</strong><span>资料总数</span></div><div><strong>${fullTextCount}</strong><span>含全文</span></div><div><strong>${readCount}</strong><span>已读</span></div></div></section></aside><div class="kb-workspace"><div class="kb-section-heading"><div><h2 class="kb-base-name">${esc(projectFilter ? projectLabel(projectFilter) : base?.name || '全部资料')}</h2><p class="kb-intro">${docs.length} 篇资料 · ${docs.filter(d => d.characters > 0).length} 篇含全文${base?.description ? ' · ' + esc(base.description) : ''}</p></div><div class="kb-actions">${action('ask', '基于资料库提问', 'chat', uploadBusy ? 'disabled' : '')}${base ? action('edit-base', '', 'edit', `aria-label="编辑分类" ${uploadBusy ? 'disabled' : ''}`) + action('delete-base', '', 'trash', `aria-label="删除分类" ${uploadBusy ? 'disabled' : ''}`) : ''}</div></div>
  <div class="kb-add-row"><button type="button" class="kb-upload" data-action="kb-upload" ${uploadBusy ? 'disabled' : ''}>${svg(uploadBusy ? 'clock' : 'plus')}<span><strong>${uploadBusy ? '正在保存研究资料…' : '添加全文'}</strong><small>PDF、DOCX、PPT/PPTX、XLSX、TXT、Markdown、CSV · 单文件 ≤ 15 MB</small></span></button>${action('new-record', '添加题录', 'edit', uploadBusy ? 'disabled' : '')}</div>${queueMarkup()}
  <div id="kb-auto-reading">${autoReader.markup()}</div>
  <form id="kb-search-form" class="kb-toolbar"><label class="kb-search">${svg('search')}<input id="kb-search" type="search" value="${esc(search)}" placeholder="搜索标题、作者、笔记或正文关键词…" aria-label="搜索资料" maxlength="300"></label><button class="kb-button" type="submit">搜索</button></form>
  <div class="kb-filters"><label for="kb-project-filter">课题<select id="kb-project-filter"><option value="">全部课题</option>${getProjects().map(project => `<option value="${esc(project.id)}" ${projectFilter === project.id ? 'selected' : ''}>${esc(projectLabel(project.id))}</option>`).join('')}</select></label><label for="kb-status-filter">阅读状态<select id="kb-status-filter"><option value="">全部状态</option>${['待读','阅读中','已读'].map(status => `<option ${statusFilter === status ? 'selected' : ''}>${status}</option>`).join('')}</select></label>${projectFilter || statusFilter ? action('clear-filters', '清除筛选', 'close') : ''}</div>
  <div class="kb-list-heading"><strong>资料列表</strong></div><div id="kb-document-list" class="kb-search-results">${resultMarkup()}</div>${base && !projectFilter && !statusFilter ? `<details class="kb-analysis-tools"><summary>文献卡与分类总览</summary>${knowledgeAnalysisUI.markup(base, analysisDocuments())}</details>` : ''}</div></div>`}
  <p class="kb-note kb-storage-note">${svg('shield')}优先使用文档转换服务；服务不可用时，PDF、DOCX 可在浏览器本机解析，PPT 与 XLSX 需先启动转换服务。扫描件请先做 OCR。资料保存到当前课题组，成员共享题录、笔记、全文、文献卡和原文件。文字备份不含原文件，请另行下载保留。自动阅读和基于资料库提问时，相关文字会发送给你配置的模型。</p>
  <input type="file" id="kb-files" accept=".pdf,.docx,.pptx,.ppt,.xlsx,.txt,.md,.csv" multiple hidden><input type="file" id="kb-backup-file" accept=".json,application/json" hidden></section>`;
}
let desktopScopeChosen=false;
try{desktopScopeChosen=localStorage.getItem('yanji-desktop-source-selected')==='yes';}catch{}
function effectiveScope(){
  return globalThis.window?.yanjiDesktop && !teamState.activeTeam && scope==='local' && !desktopScopeChosen ? 'off' : scope;
}
function currentScopeLabel(){return RESEARCH_SOURCES.find(item=>item.value===effectiveScope()).label}
function shortScopeLabel(){return {local:'组内资料',combined:'按需检索',off:'检索关闭'}[effectiveScope()]}
function scopeItems(){return RESEARCH_SOURCES}
function updateScope(value){if(globalThis.window?.yanjiDesktop){desktopScopeChosen=true;try{localStorage.setItem('yanji-desktop-source-selected','yes')}catch{}}scope=normalizeResearchSource(value);storeSelection();const field=document.querySelector('#kb-chat-scope');if(field)field.value=scope;const trigger=document.querySelector('#kb-scope-button');if(trigger){trigger.querySelector('.composer-picker-label').textContent=shortScopeLabel();trigger.title=currentScopeLabel();trigger.setAttribute('aria-label','选择资料来源，当前：'+currentScopeLabel())}}
function contextMarkup(busy = false) {
  return `<div class="kb-composer-context"><div class="kb-context-select"><button type="button" class="composer-picker-trigger kb-scope-trigger" id="kb-scope-button" data-action="kb-choose-scope" aria-label="选择资料来源，当前：${esc(currentScopeLabel())}" aria-haspopup="menu" aria-expanded="false" title="${esc(currentScopeLabel())}" ${busy || loading ? 'disabled' : ''}>${svg('book')}<span class="composer-picker-label">${esc(shortScopeLabel())}</span>${svg('down').replace('<svg ','<svg class="composer-picker-chevron" ')}</button><select id="kb-chat-scope" aria-label="选择资料来源" hidden tabindex="-1">${scopeItems().map(item=>`<option value="${esc(item.value)}" ${scope===item.value?'selected':''}>${esc(item.label)}</option>`).join('')}</select></div></div>`;
}
function baseForm(edit = false) {
  const base = edit ? bases.find(b => b.id === selected) : null;
  config.modal(edit ? '编辑分类' : '新建资料分类', '按研究方向整理资料；同一份资料可以关联多个课题。', 'book', `<form id="kb-base-form" data-id="${esc(base?.id || '')}" data-revision="${base?.revision||''}"><div class="form-field"><label for="kb-name">分类名称 <span class="required">*</span></label><input id="kb-name" name="name" value="${esc(base?.name || '')}" required maxlength="80" placeholder="例如：大语言模型高效微调"></div><div class="form-field"><label for="kb-description">说明</label><textarea id="kb-description" name="description" maxlength="500" placeholder="记录这个分类收集哪些资料。">${esc(base?.description || '')}</textarea></div><div id="kb-form-error" class="form-error" role="alert"></div><div class="modal-footer"><button type="button" class="secondary-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">保存分类</button></div></form>`);
}
function recordForm(doc = null, projectId = '') {
  const linked = doc?.projectIds || (projectId ? [projectId] : []), currentBase = doc?.baseId || (selected === 'all' ? bases[0]?.id : selected) || '';
  const knownProjects = getProjects(), missing = linked.filter(id => !knownProjects.some(project => project.id === id));
  return `<form id="kb-record-form" data-id="${esc(doc?.id || '')}" data-revision="${doc?.revision||''}"><div class="kb-record-fields"><div class="form-field kb-full-field"><label for="kb-record-title">标题 <span class="required">*</span></label><input id="kb-record-title" name="title" required maxlength="300" value="${esc(doc?.title || doc?.name || '')}" placeholder="论文或资料的标题"></div><div class="form-field"><label for="kb-record-author">作者</label><input id="kb-record-author" name="author" maxlength="500" value="${esc(doc?.author || '')}"></div><div class="form-field"><label for="kb-record-year">年份</label><input id="kb-record-year" name="year" inputmode="numeric" maxlength="10" value="${esc(doc?.year || '')}"></div><div class="form-field"><label for="kb-record-status">阅读状态</label><select id="kb-record-status" name="status">${['待读','阅读中','已读'].map(status => `<option ${(doc?.status || '待读') === status ? 'selected' : ''}>${status}</option>`).join('')}</select></div><div class="form-field"><label for="kb-record-base">资料分类</label><select id="kb-record-base" name="baseId" ${doc ? 'disabled' : ''}>${bases.length ? bases.map(base => `<option value="${esc(base.id)}" ${currentBase === base.id ? 'selected' : ''}>${esc(base.name)}</option>`).join('') : '<option value="">未分类（保存时创建）</option>'}</select></div><div class="form-field"><label for="kb-record-doi">DOI</label><input id="kb-record-doi" name="doi" maxlength="500" value="${esc(doc?.doi || '')}" placeholder="10.xxxx/xxxx"></div><div class="form-field"><label for="kb-record-url">来源链接</label><input id="kb-record-url" name="url" type="url" maxlength="2000" value="${esc(doc?.url || '')}" placeholder="https://..."></div></div>
  <fieldset class="kb-project-picker"><legend>关联课题 <small>可多选，原文件只保存一份</small></legend><div>${knownProjects.map(project => `<label><input type="checkbox" name="projectIds" value="${esc(project.id)}" ${linked.includes(project.id) ? 'checked' : ''}><span>${esc(projectLabel(project.id))}</span></label>`).join('')}${missing.map(id => `<label><input type="checkbox" name="projectIds" value="${esc(id)}" checked><span>已移除的课题</span></label>`).join('')}${!knownProjects.length && !missing.length ? '<p>创建课题后，可以在这里关联。</p>' : ''}</div></fieldset>
  <div class="form-field"><label for="kb-record-notes">阅读笔记</label><textarea id="kb-record-notes" name="notes" rows="6" maxlength="100000" placeholder="记录研究问题、方法、主要结论，以及自己的想法。">${esc(doc?.notes || '')}</textarea></div><div id="kb-record-error" class="form-error" role="alert"></div><div class="modal-footer"><button type="button" class="secondary-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">${doc ? '保存修改' : '保存题录'}</button></div></form>`;
}
function mergeForm(doc) {
  return `<form id="kb-merge-form" class="kb-merge-form" data-id="${esc(doc.id)}"><label for="kb-merge-target">已上传过这篇资料？关联已有全文</label><div><select id="kb-merge-target" name="targetId" required><option value="">选择对应的全文资料</option>${documents.filter(item => item.characters > 0 && item.id !== doc.id).map(item => `<option value="${esc(item.id)}">${esc(item.title || item.name)}${item.author ? ' · ' + esc(item.author) : ''}</option>`).join('')}</select><button type="submit" class="kb-button">合并资料</button></div><p>确认后把题录、笔记和课题关联并入已有全文，避免重复保存。</p></form>`;
}
async function previewDocument(id, text = '', hit = null) {
  if (hit?.teamId && hit.teamId!==teamState.activeTeam?.id) throw Error('这条引用来自其他课题组，请切回原课题组查看。');
  const doc = await getKnowledgeDocument(id);
  if (!doc && !text) throw Error('原资料已删除。历史检索片段仍保留在对话中。');
  const name = doc?.title || doc?.name || hit?.name || '检索来源';
  const quoteOffset=sourceQuoteOffset(doc,text,hit);
  const originalPage = hit?.allowOriginalPage && quoteOffset >= 0 && Number.isSafeInteger(hit.page) && hit.page > 0 &&
    (doc?.hasOriginal || doc?.originalFile) && /\.pdf$/i.test(doc.name || '') ? hit.page : null;
  const source = text ? `<div class="kb-hit"><strong>本次引用${hit?.page ? ' · 第 ' + esc(hit.page) + ' 页' : ''}</strong><p class="kb-hit-text">${esc(text)}</p>${quoteOffset>=0?'<button type="button" class="kb-button" data-action="kb-locate-source">定位到提取原文</button>':'<small>当前原文中未定位到这段历史引用。</small>'}${originalPage ? `<button type="button" class="kb-button kb-source-pdf-button" data-action="kb-open-source-pdf" data-id="${esc(doc.id)}" data-page="${originalPage}">打开 PDF 第 ${originalPage} 页</button><div class="kb-source-pdf"></div>` : ''}</div>` : '';
  const markedText=quoteOffset<0?esc(doc?.text||''):esc(doc.text.slice(0,quoteOffset))+'<mark id="kb-source-target" tabindex="-1">'+esc(text)+'</mark>'+esc(doc.text.slice(quoteOffset+text.length));
  const original = doc ? `<section class="kb-record-original"><input type="file" id="kb-attach-file" accept=".pdf,.docx,.pptx,.ppt,.xlsx,.txt,.md,.csv" hidden><div class="kb-section-heading"><h3>全文与文献卡</h3><div class="kb-actions">${!doc.characters ? action('attach-original', '补充全文', 'attach', `data-id="${esc(doc.id)}" ${uploadBusy ? 'disabled' : ''}`) : (doc.hasOriginal || doc.originalFile) ? action('reextract-document', '重新提取', 'restore', `data-id="${esc(doc.id)}" ${uploadBusy ? 'disabled' : ''}`) : ''}${doc.hasOriginal || doc.originalFile ? action('download-document', '下载原文件', 'download', `data-id="${esc(doc.id)}"`) : ''}${doc.text ? action('download-extracted', isConvertedMarkdown(doc) ? '下载 Markdown' : '下载文本', 'download', `data-id="${esc(doc.id)}"`) : ''}${action('record-card', '文献卡', 'document', `data-id="${esc(doc.id)}"`)}</div></div>${doc.text ? `<details ${text ? 'open' : ''}><summary>${isConvertedMarkdown(doc) ? 'Markdown 全文' : '提取全文'} · ${doc.pages ? esc(doc.pages) + ' 页 · ' : ''}${doc.text.length.toLocaleString()} 字符${doc.size ? ' · ' + esc(size(doc.size)) : ''}</summary><div class="kb-detail-text">${markedText}</div></details>${!(doc.hasOriginal || doc.originalFile) ? '<p class="kb-record-hint">已保存提取文字，云端尚无原文件。</p>' : ''}${doc.warnings?.length ? `<p class="kb-note">${doc.warnings.map(esc).join('；')}</p>` : ''}` : `<p class="kb-record-hint">已保存题录和笔记。补充全文后即可检索原文、提问和生成文献卡。${doc.legacyFilename ? '<br>原记录文件名：' + esc(doc.legacyFilename) : ''}</p>`}</section>` : '';
  config.modal(doc ? '资料详情' : '引用来源', esc(name), 'document', source + (doc ? recordForm(doc) : '') + original + (doc && !doc.characters && documents.some(item => item.characters > 0) ? mergeForm(doc) : ''), doc ? '' : '<div class="modal-footer"><button type="button" class="primary-button" data-action="close-modal">关闭</button></div>', true);
  const form=document.querySelector('#kb-record-form');if(form)recordFormSnapshots.set(form,recordFormSnapshot(form));
}

async function openSourcePdf(element) {
  const page = Number(element.dataset.page);
  const host = element.closest('.kb-hit')?.querySelector('.kb-source-pdf');
  if (!host || !Number.isSafeInteger(page) || page < 1) return;
  if (host.firstElementChild) { host.firstElementChild.focus(); return; }
  element.disabled = true;
  try {
    const doc = await getKnowledgeDocument(element.dataset.id,{withOriginal:true});
    if (!host.isConnected) return;
    const file = doc?.originalFile;
    if (!(file instanceof Blob) || !/\.pdf$/i.test(doc.name || '') || page > doc.pages) throw Error('当前资料没有这一页的原始 PDF。');
    const url = URL.createObjectURL(new Blob([file],{type:'application/pdf'}));
    const frame = document.createElement('iframe');
    frame.title = `${doc.title || doc.name} · PDF 第 ${page} 页`;
    frame.src = url + `#page=${page}`;
    host.append(frame);
    const cleanup = new MutationObserver(() => {
      if (frame.isConnected) return;
      URL.revokeObjectURL(url);
      cleanup.disconnect();
    });
    cleanup.observe(document.getElementById('modal-root'),{childList:true,subtree:true});
    frame.focus({preventScroll:true});
    frame.scrollIntoView({block:'nearest'});
  } finally { element.disabled = false; }
}
async function ensureBase() {
  if (bases.some(base => base.id === selected)) return selected;
  const existing = bases.find(base => base.name === '未分类');
  if (existing) return existing.id;
  const base = await createKnowledgeBase({name:'未分类', description:'尚未整理到具体分类的资料。'});
  bases.push(base); return base.id;
}
async function saveRecordForm(form) {
  if (!form.reportValidity()) return null;
  const input = Object.fromEntries(new FormData(form)); if(form.dataset.revision)input.revision=Number(form.dataset.revision);
  input.projectIds = new FormData(form).getAll('projectIds');
  input.demo = false;
  input.baseId = input.baseId || documents.find(doc => doc.id === form.dataset.id)?.baseId || await ensureBase();
  const saved = form.dataset.id ? await updateKnowledgeDocument(form.dataset.id, input) : await createKnowledgeRecord(input.baseId, input);
  await refresh(); repaint(); return saved;
}
async function saveOpenRecord() {
  const form = document.querySelector('#kb-record-form');
  if (!form) return true;
  if(recordFormSnapshots.has(form)&&recordFormSnapshots.get(form)===recordFormSnapshot(form))return true;
  try { return !!(await saveRecordForm(form)); }
  catch (error) { form.querySelector('#kb-record-error').textContent = error.message || '保存失败，请重试'; return false; }
}
async function attachOriginal(file, id) {
  if (!file || !id || uploadBusy) return;
  await knowledgeAnalysisUI.pause();
  const item = {name:file.name, status:'正在读取全文…'};
  queue = [item]; uploadBusy = true; repaint();
  try {
    const parsed = await parseAttachment(file, {profile:'knowledge', onProgress(progress) { item.status = progress; const target = document.querySelector('.kb-upload-status'); if (target) target.outerHTML = queueMarkup(); }});
    if (!parsed.text?.trim()) throw Error(/\.pdf$/i.test(parsed.name) ? '未提取到文字；扫描或图片 PDF 请先做 OCR。' : '文档没有可提取的正文，请检查原文件内容。');
    await attachKnowledgeOriginal(id, parsed, file);
    autoReader.wake();
    item.saved = true; item.status = '全文已补充到原资料';
    await refresh(); config.toast('全文已保存，题录、笔记和课题关联已保留');
  } catch (error) { item.error = true; item.status = error.message; config.toast(error.message); }
  finally { uploadBusy = false; repaint(); await previewDocument(id); }
}
async function runSearch({ expand = false } = {}) {
  searchController?.abort(); const controller = new AbortController(); searchController = controller;
  const version = ++searchVersion, baseIds = selected === 'all' ? bases.map(base => base.id) : [selected], value = search.trim();
  searched = false; hits = []; searchWarning = ''; searchMode = '';
  const target = document.querySelector('#kb-document-list'); if (target) target.innerHTML = resultMarkup();
  if (!value) return;
  try {
    const documentIds = selectedDocuments().map(doc => doc.id);
    const result = await retrieveLocalEvidence({ query: value, baseIds, documentIds, signal: controller.signal,
      search: (query, ids, options) => searchKnowledge(query, ids, { ...options, documentIds }),
      expandQuery: expand ? queryExpansion(controller.signal) : undefined,
    });
    if (version !== searchVersion || controller.signal.aborted) return;
    hits = result.hits.filter(hit => documentIds.includes(hit.documentId)); searched = true;
    searchWarning = result.retrievalWarning || ''; searchMode = result.retrievalMode || 'keyword';
    const node = document.querySelector('#kb-document-list'); if (node) node.innerHTML = resultMarkup();
  } catch (error) {
    if (version !== searchVersion) return; if (error.name === 'AbortError') return;
    searched = true; searchWarning = '正文检索暂时失败，请稍后重试。';
    const node = document.querySelector('#kb-document-list'); if (node) node.innerHTML = resultMarkup();
    config.toast(searchWarning);
  } finally { if (searchController === controller) searchController = null; }
}
async function upload(files) {
  if (uploadBusy || !files?.length) return;
  await knowledgeAnalysisUI.pause();
  const batch = Array.from(files).slice(0, 20), baseId = await ensureBase(), projectId = projectFilter;
  if (files.length > 20) config.toast('一次最多导入 20 个文件，请分批添加。');
  queue = batch.map(file => ({name: file.name, status: '等待提取…'})); uploadBusy = true; repaint();
  try { for (let index = 0; index < batch.length; index++) {
    const item = queue[index];
    try {
      const parsed = await parseAttachment(batch[index], {profile:'knowledge',onProgress(progress) { item.status = progress; const target = document.querySelector('.kb-upload-status'); if (target) target.outerHTML = queueMarkup(); }});
      if (!parsed.text?.trim()) throw Error(/\.pdf$/i.test(parsed.name) ? '未提取到文字；扫描或图片 PDF 请先做 OCR。' : '文档没有可提取的正文，请检查原文件内容。');
      item.status = '正在保存并建立检索片段…';
      const saved = await addKnowledgeDocument(baseId, parsed, batch[index]);
      autoReader.wake();
      if (projectId) await updateKnowledgeDocument(saved.id, {projectIds:[...new Set([...(saved.projectIds || []), projectId])]});
      item.status = '已入库'; item.saved = true;
    } catch (e) { item.error = true; item.status = e.message || '导入失败，请重试'; }
    await refresh(); repaint();
  }} catch (e) {
    error = e.message || '无法读取已保存的资料，请重新读取知识库。';
    queue.filter(item => !item.saved && !item.error).forEach(item => { item.error = true; item.status = '批次中断，请重新选择此文件'; });
    config.toast(error);
  } finally { uploadBusy = false; repaint(); }
  config.toast(`已入库 ${queue.filter(q => q.saved).length} 篇资料${queue.some(q => q.error) ? '，部分文件未成功，请查看提示' : ''}`);
}
async function exportKnowledgeWithAnalysis(){
  const backup=await exportKnowledgeBackup();
  return {...backup,analysis:await exportAnalysisBackup()};
}
async function reextractDocument(documentId){
  if(uploadBusy)return;
  await knowledgeAnalysisUI.pause();
  const doc=await getKnowledgeDocument(documentId,{withOriginal:true});
  if(!doc?.originalFile)throw Error('云端没有保留原文件，请重新上传完整文献。');
  const item={name:doc.name,status:'正在重新读取完整文献…'};
  queue=[item];uploadBusy=true;repaint();
  try{
    const file=new File([doc.originalFile],doc.name,{type:doc.originalFile.type});
    const parsed=await parseAttachment(file,{profile:'knowledge',onProgress(progress){item.status=progress;const node=document.querySelector('.kb-upload-status');if(node)node.outerHTML=queueMarkup()}});
    await refreshKnowledgeDocument(documentId,parsed);
    autoReader.wake();
    item.status='正文已重新提取';item.saved=true;
    await refresh();config.toast('正文已更新，系统会检查并补齐文献卡');
  }catch(error){item.error=true;item.status=error.message;config.toast(error.message)}
  finally{uploadBusy=false;repaint()}
}
function queryExpansion(signal) {
  const model = getSelectedModel(), apiKey = model && getModelKey(model.id);
  return model && apiKey ? query => resolveKnowledgeQuery(query, {model,apiKey,signal}) : undefined;
}
function inventoryMarkup(value) {
  const inventory = safeKnowledgeOverview(value);
  if (!inventory) return '';
  if (!inventory.totalDocuments) return '<p class="kb-note">当前课题组的知识库已读取：0 篇资料。可在本页资料库中确认资料是否已入库。</p>';
  return `<details class="kb-citation-list"><summary>${svg('book')}课题组知识库已读取 · ${inventory.totalDocuments} 篇资料 · ${inventory.fullTextDocuments} 篇有原文${inventory.usedCards!==undefined?' · 本轮使用 '+inventory.usedCards+' 篇文献卡':''}</summary><p class="kb-note">${inventory.truncated?'以下展示部分题录。':''}这是本次读取到的目录，不表示模型已通读全部原文。</p>${inventory.catalog.map((item,index)=>`<button type="button" class="kb-citation" data-action="kb-view-document" data-id="${esc(item.documentId)}"><span><strong>[目录${index+1}] ${esc(item.name)}</strong><small>${esc(item.baseName)} · ${item.hasText?'已收录文字':'仅题录，未收录原文'}</small></span>${svg('chevron')}</button>`).join('')}</details>`;
}
function overviewMarkup(value) {
  const overview = safeKnowledgeOverview(value);
  if (!overview) return '';
  if (!overview.totalDocuments) return '<p class="kb-note">当前知识库还没有资料，可在资料库中添加论文。</p>';
  return `<details class="kb-citation-list"><summary>${svg('book')}知识库概览 · ${overview.includedDocuments}/${overview.totalDocuments} 篇题录 · ${overview.sampledDocuments} 篇原文摘录${overview.usedCards!==undefined?' · 本轮使用 '+overview.usedCards+' 张自动文献卡':''}</summary><p class="kb-note">${overview.cardChecked!==undefined?'本轮检查 '+overview.cardChecked+' 篇资料，其中 '+overview.cardAvailable+' 张自动文献卡可用'+(overview.cardUnknown?'、'+overview.cardUnknown+' 篇状态暂不可用':'')+(overview.cardChecked<overview.totalDocuments?'；其余未逐篇检查':'')+'。':''}${overview.truncated?'本轮仅提供部分目录。':''}题录用于了解主题，原文摘录用于补充依据，不代表已通读全部论文。</p>${overview.catalog.map((item,index)=>`<button type="button" class="kb-citation" data-action="kb-view-document" data-id="${esc(item.documentId)}"><span><strong>[目录${index+1}] ${esc(item.name)}</strong><small>${esc(item.baseName)} · ${item.hasText?'已收录文字':'仅题录，未收录原文'}</small></span>${svg('chevron')}</button>`).join('')}</details>`;
}
function citationsMarkup(items = [], status = '', retrievalMode = '') {
  if (!items.length) return status === 'no-match' ? '<div class="kb-note">本次在所选资料中未找到匹配片段，不代表资料中一定没有相关内容。可换一个中英文关键词再试。</div>' : '';
  return `<details class="kb-citation-list"><summary>${svg('book')}本次检索来源${retrievalMode === 'hybrid' ? ' · 混合检索' : retrievalMode === 'keyword' ? ' · 关键词' : ''} · ${new Set(items.map(h => h.documentId)).size} 篇文献 / ${items.length} 个片段</summary><p class="kb-note">以下是发送给模型的检索资料；模型是否引用、如何引用，请结合回复核对。</p>${items.map((hit, i) => `<button type="button" class="kb-citation" data-action="kb-chat-source" data-hit="${i}" data-message="__MESSAGE__"><span><strong>[知识库${i + 1}] ${esc(hit.name)}</strong><small>${esc(hit.baseName)} · ${hit.page ? '第 ' + hit.page + ' 页' : '片段 ' + (hit.chunkIndex + 1)}</small></span>${svg('chevron')}</button>`).join('')}</details>`;
}
async function handleAction(name, el) {
  if (name?.startsWith('ka-')) {
    if (uploadBusy) { config.toast('请等待文献读取完成'); return true; }
    try { return await knowledgeAnalysisUI.handleAction(name, el); }
    catch(error) { config.toast(error.message || '总结操作失败，请重试'); return true; }
  }
  if (!name?.startsWith('kb-')) return false;
  try {
    if (uploadBusy && ['kb-new-base','kb-import','kb-edit-base','kb-new-record','kb-attach-original','kb-record-card'].includes(name)) { config.toast('请等待本批文献入库完成'); return true; }
    if (name === 'kb-toggle-categories') {
      categoriesOpen = !categoriesOpen;
      el.setAttribute('aria-expanded', String(categoriesOpen));
      const panel = document.querySelector('#kb-categories');
      if (panel) panel.hidden = !categoriesOpen;
      document.querySelector('.kb-layout')?.classList.toggle('kb-categories-closed', !categoriesOpen);
    }
    else if (name === 'kb-choose-scope') openComposerPicker({anchor:el,title:'资料来源',items:scopeItems(),selectedValue:effectiveScope(),onSelect:updateScope});
    else if (name === 'kb-new-base') baseForm();
    else if (name === 'kb-edit-base') baseForm(true);
    else if (name === 'kb-new-record') await knowledge.newRecord(projectFilter);
    else if (name === 'kb-confirm-merge') {
      await knowledgeAnalysisUI.pause();
      await mergeKnowledgeRecord(el.dataset.id, el.dataset.targetId);
      await deleteDocumentAnalysis(el.dataset.id);
      await refresh(); repaint(); await previewDocument(el.dataset.targetId); config.toast('已合并为一份资料，笔记、课题关联和原文件已保留');
    }
    else if (name === 'kb-clear-filters') { projectFilter = ''; statusFilter = ''; clearSearch(); repaint(); }
    else if (name === 'kb-attach-original') { if (!await saveOpenRecord()) return true; attachId = el.dataset.id; document.querySelector('#kb-attach-file')?.click(); }
    else if (name === 'kb-record-card') {
      if (!await saveOpenRecord()) return true;
      const doc = documents.find(item => item.id === el.dataset.id);
      if (!doc) throw Error('资料不存在或已被删除。');
      if (selected !== doc.baseId) { await knowledgeAnalysisUI.pause(); selected = doc.baseId; await refresh(); repaint(); }
      await knowledgeAnalysisUI.handleAction('ka-document', el);
    }
    else if (name === 'kb-reload') { error = ''; loading = true; repaint(); try { await refresh(); } catch (e) { error = e.message; } loading = false; repaint(); }
    else if (name === 'kb-select-base') { if (uploadBusy) { config.toast('请等待本批文献入库完成'); return true; } await knowledgeAnalysisUI.pause(); selected = el.dataset.id; search = ''; hits = []; searched = false; queue = []; searchVersion++; storeSelection(); await refresh(); repaint(); }
    else if (name === 'kb-upload') document.querySelector('#kb-files')?.click();
    else if (name === 'kb-ask') { updateScope('local'); config.onAsk(); }
    else if (name === 'kb-view-document') await previewDocument(el.dataset.id);
    else if (name === 'kb-reextract-document') await reextractDocument(el.dataset.id);
    else if (name === 'kb-view-hit') { const hit = hits[Number(el.dataset.index)]; if (hit) await previewDocument(hit.documentId, hit.text, hit); }
    else if (name === 'kb-download-extracted') { const doc = await getKnowledgeDocument(el.dataset.id); if (!doc?.text) throw Error('没有可下载的提取文字。'); const markdown = isConvertedMarkdown(doc), stem = String(doc.name || '研迹-资料').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\.[^.]+$/, '') || '研迹-资料'; config.download(stem + (markdown ? '.md' : '.txt'), doc.text, (markdown ? 'text/markdown' : 'text/plain') + ';charset=utf-8'); }
    else if (name === 'kb-download-document') { const doc = await getKnowledgeDocument(el.dataset.id,{withOriginal:true}); if (!doc?.originalFile) throw Error('此文献来自文字备份，没有原文件。可在查看文献中读取提取全文。'); config.download(doc.name, doc.originalFile, doc.originalFile.type || 'application/octet-stream'); }
    else if (name === 'kb-delete-document' || name === 'kb-delete-base') { if (uploadBusy) throw Error('请等待本批文献入库完成'); const base = name === 'kb-delete-base', id = base ? selected : el.dataset.id, item = base ? bases.find(b => b.id === id) : documents.find(d => d.id === id); if (!item) return true; config.modal(base ? '删除分类及资料' : '删除资料', '删除后将从所有关联课题与后续检索中移除。', 'trash', `<div class="form-info">${esc(item.title || item.name)}<br>${base ? '此分类内的全部题录、笔记、全文、文献卡及原文件会一并删除。' : '此资料的题录、笔记、全文、文献卡和原文件会一并删除。'}此操作无法撤销，建议先导出备份并另存原文件。</div>`, `<div class="modal-footer"><button type="button" class="secondary-button" data-action="close-modal">取消</button>${action(base ? 'confirm-delete-base' : 'confirm-delete-document', '确认删除', 'trash', `data-id="${esc(id)}"`)}</div>`); }
    else if (name === 'kb-confirm-delete-base' || name === 'kb-confirm-delete-document') { await knowledgeAnalysisUI.pause(); await (name === 'kb-confirm-delete-base' ? deleteKnowledgeBase(el.dataset.id) : deleteKnowledgeDocument(el.dataset.id)); await (name === 'kb-confirm-delete-base' ? deleteLibraryAnalysis(el.dataset.id) : deleteDocumentAnalysis(el.dataset.id)); config.closeModal(); await refresh(); search = ''; searchVersion++; repaint(); config.toast('已删除，后续检索不再使用这些资料'); }
    else if (name === 'kb-export') { const backup = await exportKnowledgeWithAnalysis(); config.download('研迹-资料库备份-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(backup, null, 2), 'application/json'); config.toast('已导出题录、笔记、提取文字、文献卡和总览；原文件请另行保留'); }
    else if (name === 'kb-import') document.querySelector('#kb-backup-file')?.click();
    else if (name === 'kb-locate-source') { const mark=document.getElementById('kb-source-target');mark?.focus({preventScroll:true});mark?.scrollIntoView({block:'center'}); }
    else if (name === 'kb-open-source-pdf') await openSourcePdf(el);
    else if (name === 'kb-chat-source') await config.openChatSource(el);
  } catch (e) { config.toast(e.message || '知识库操作失败，请重试'); }
  return true;
}
async function handleChange(target) {
  if (await knowledgeAnalysisUI.handleChange?.(target)) return true;
  if (target.id === 'kb-reading-model') { try { setReadingModelSelection(target.value); autoReader.credentialsChanged(); repaint(); config.toast('阅读模型已更新，未完成的阅读会继续'); } catch (e) { config.toast(e.message); repaint(); } return true; }
  if (target.id === 'kb-chat-scope') { updateScope(target.value); return true; }
  if (target.id === 'kb-project-filter' || target.id === 'kb-status-filter') { if (target.id === 'kb-project-filter') projectFilter = target.value; else statusFilter = target.value; searchVersion++; repaint(); if (search.trim()) await runSearch(); return true; }
  if (target.id === 'kb-attach-file') { const file = target.files?.[0], id = attachId; target.value = ''; attachId = ''; await attachOriginal(file, id); return true; }
  if (target.id === 'kb-files') { const files = Array.from(target.files || []); target.value = ''; await upload(files); return true; }
  if (target.id === 'kb-backup-file') { const file = target.files?.[0]; target.value = ''; if (!file) return true; try { if (file.size > 80 * 1048576) throw Error('知识库备份不能超过 80 MB。'); await knowledgeAnalysisUI.pause(); const incoming=JSON.parse(await file.text()); if(incoming.analysis)validateAnalysisBackup(incoming.analysis); const result = await importKnowledgeBackup(incoming); if(incoming.analysis)await importAnalysisBackup(incoming.analysis); autoReader.wake(); await refresh(); repaint(); config.toast(`已导入 ${result.bases} 个知识库、${result.documents} 篇文献，跳过 ${result.skipped} 条重复记录`); } catch (e) { config.toast(e.message || '知识库备份无效，未导入'); } return true; }
  return false;
}
async function handleSubmit(form) {
  if (form.id.startsWith('ka-')) { await knowledgeAnalysisUI.handleSubmit?.(form); return; }
  if (form.id === 'kb-search-form') { clearTimeout(timer); await runSearch({expand:true}); return; }
  if (form.id === 'kb-merge-form') {
    if (uploadBusy || !form.reportValidity()) return;
    const targetId = new FormData(form).get('targetId'), sourceId = form.dataset.id;
    if (!await saveOpenRecord()) return;
    const source = documents.find(doc => doc.id === sourceId), target = documents.find(doc => doc.id === targetId);
    if (!source || !target) { config.toast('资料已变化，请重新打开后再试'); return; }
    config.modal('合并题录与已有全文', '请确认这两条记录对应同一份资料。', 'book', `<div class="form-info"><p>题录：${esc(source.title || source.name)}</p><p>全文：${esc(target.title || target.name)}</p><p>合并后保留全文记录和原文件，并合入当前题录的信息、笔记及课题关联。当前独立题录将移除。</p></div>`, `<div class="modal-footer">${action('view-document', '返回资料', '', `data-id="${esc(sourceId)}"`)}${action('confirm-merge', '确认合并', 'check', `data-id="${esc(sourceId)}" data-target-id="${esc(targetId)}"`)}</div>`);
    return;
  }
  if (form.id === 'kb-record-form') {
    if (uploadBusy) { config.toast('请等待全文保存完成'); return; }
    const submit = form.querySelector('[type="submit"]'); submit.disabled = true;
    try { const saved = await saveRecordForm(form); if (!saved) { submit.disabled = false; return; } config.closeModal(); config.toast('资料和笔记已保存'); }
    catch (error) { form.querySelector('#kb-record-error').textContent = error.message || '保存失败，请重试'; submit.disabled = false; }
    return;
  }
  if (form.id !== 'kb-base-form') return;
  const submit = form.querySelector('[type="submit"]'), errorNode = form.querySelector('#kb-form-error'); submit.disabled = true;
  try { const input = Object.fromEntries(new FormData(form)), base = form.dataset.id ? await updateKnowledgeBase(form.dataset.id, {...input,revision:Number(form.dataset.revision)}) : await createKnowledgeBase(input); if (!form.dataset.id) clearSearch(); selected = base?.id || form.dataset.id; await refresh(); config.closeModal(); repaint(); config.toast('分类已保存，可以添加研究资料'); }
  catch (e) { errorNode.textContent = e.message; submit.disabled = false; }
}
export const knowledge = {
  wakeReader() { autoReader.credentialsChanged(); },
  init(options) {
    config = options;
    if(typeof window!=='undefined')Promise.resolve(options.credentialsReady).catch(()=>{}).then(()=>autoReader.start({
      onUpdate:readingUpdated,
      onComplete:documentId=>{
        const base=bases.find(item=>item.id===selected);
        if(base && documents.some(doc=>doc.id===documentId && doc.baseId===base.id)) {
          void knowledgeAnalysisUI.cardCompleted(documentId);
        }
      }
    })).catch(()=>{});
    initTeamUI({...options,refresh:()=>knowledge.refresh()}); knowledgeAnalysisUI.init({icon:options.icon,toast:options.toast,modal:options.modal,closeModal:options.closeModal,download:options.download,onManualSaved:saved=>{const i=documents.findIndex(doc=>doc.id===saved.id);if(i>=0)documents[i]={...documents[i],...saved};},onChange:()=>{if(document.querySelector('.kb-page'))repaint()},getBase:()=>bases.find(base=>base.id===selected),getDocuments:analysisDocuments,previewDocument,configureModel:options.onConfigureModel}); ready = refresh().catch(e => { error = e.message; }).finally(() => { loading = false; repaint(); }); return ready; },
  markup: pageMarkup, contextMarkup, handleAction, handleChange, handleSubmit, previewDocument, citationsMarkup, overviewMarkup, inventoryMarkup,
  async refresh() { await ready; await refresh(); repaint(); },
  projectDocuments(projectId = '') { return documents.filter(doc => belongsToProject(doc, projectId)); },
  async openRecord(id) { await ready; if (error) throw Error(error); await previewDocument(id); },
  async newRecord(projectId = '') { await ready; if (error) throw Error(error); if (uploadBusy) { config.toast('请等待本批资料保存完成'); return; } config.modal('添加题录', '先记录标题和笔记，之后可在同一份资料中补充全文。', 'book', recordForm(null, projectId), '', true); },
  async openProject(projectId = '') { await ready; if (uploadBusy) { config.toast('请等待本批资料保存完成'); return; } await knowledgeAnalysisUI.pause(); selected = 'all'; projectFilter = projectId; statusFilter = ''; clearSearch(); await refresh(); config.navigateLibrary?.(); repaint(); },
  handleInput(target) { if(knowledgeAnalysisUI.handleInput?.(target))return true; if (target.id !== 'kb-search') return false; search = target.value; searchController?.abort(); searchVersion++; clearTimeout(timer); timer = setTimeout(runSearch, 300); return true; },
  sourceMode() { return effectiveScope(); },
  async retrieve(query, options = {}) {
    await ready; if (normalizeResearchSource(options.sourceMode ?? scope) === 'off') return {hits: [], status: 'off'}; if (error) throw Error(error);
    if(typeof window!=='undefined'&&!teamState.activeTeam)throw Error('请先在资料库登录，并创建或加入课题组。');
    // Read current metadata so another tab's imports/deletions are reflected immediately.
    [bases, documents] = await Promise.all([listKnowledgeBases(), listKnowledgeDocuments()]);
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('检索已取消。', 'AbortError');
    const inventory = buildKnowledgeInventory(bases, documents);
    if (isKnowledgeAccessQuery(query)) return {hits:[],status:'inventory',inventory};
    if (!inventory.totalDocuments) return {hits:[],status:'empty',inventory};
    const teamId=teamState.activeTeam?.id||'',userId=teamState.user?.id||'';
    const result = await retrieveWithCards({query,bases,documents,
      readIndex:readCardIndex,readCard:getDocumentCard,readDocument:getKnowledgeDocument,
      expandQuery:inventory.fullTextDocuments?options.expandQuery:undefined,signal:options.signal,onProgress:options.onProgress,
      scope:teamId?JSON.stringify([userId,teamId]):'',teamId});
    if (teamId!==(teamState.activeTeam?.id||'') || userId!==(teamState.user?.id||'')) throw Error('课题组已切换，请重新检索。');
    inventory.usedCards=result.cards.length;
    if (result.status === 'no-match' && !inventory.fullTextDocuments) result.status = 'no-text';
    return {...result,inventory};
  },
  context: knowledgeEvidenceContext,
  async backup() { await ready; if (error) throw Error(error); return exportKnowledgeWithAnalysis(); },
  async restore(input) { await knowledgeAnalysisUI.pause(); if(input.analysis)validateAnalysisBackup(input.analysis); await importKnowledgeBackup(input); if(input.analysis)await importAnalysisBackup(input.analysis); autoReader.wake(); await refresh(); repaint(); },
  async drop(files) { await upload(files); }
};
