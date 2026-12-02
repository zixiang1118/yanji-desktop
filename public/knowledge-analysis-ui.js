import { getModelKey } from './model-store.js';
import { getReadingModel } from './knowledge-reading-model.js';
import { autoReader } from './knowledge-auto-reader.js';
import { generateKnowledgeOverview } from './knowledge-analysis.js';
import { getDocumentCard, listDocumentCards, getLibraryOverview } from './knowledge-analysis-store.js';
import { getKnowledgeDocument, updateKnowledgeDocument } from './knowledge-store.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const number = value => Math.max(0, Number(value) || 0).toLocaleString();
let config, base = null, documents = [], cards = new Map(), overview = null;
let refreshing = false, refreshVersion = 0, operation = null, prepared = null;
let completedDuringRefresh = new Map();
let notice = '', viewer = null;
const icon = name => config?.icon?.(name) || '';
const button = (action, text, extra = '', primary = false) => `<button type="button" class="kb-button${primary ? ' primary' : ''}" data-action="ka-${action}" ${extra}>${text}</button>`;
const currentBase = () => typeof config?.getBase === 'function' ? config.getBase() : base;
const currentDocuments = () => typeof config?.getDocuments === 'function' ? config.getDocuments() : documents;
function completedCard(document) { const record = cards.get(document.id); return !!(record?.status === 'complete' && record.card && (!document.hash || !record.documentHash || record.documentHash === document.hash)); }
function currentCards() { return documents.filter(completedCard).map(document => cards.get(document.id)); }
function validOverview() {
  if (!overview?.overview) return false;
  const ids = currentCards().map(card => card.documentId).sort();
  return overview.totalDocuments === documents.length && JSON.stringify([...(overview.documentIds || [])].sort()) === JSON.stringify(ids) && !currentCards().some(card => Date.parse(card.updatedAt) > Date.parse(overview.updatedAt));
}
function selectedModel() {
  const model = getReadingModel(), apiKey = model ? getModelKey(model.id) : '';
  if (!model || !apiKey) { config?.configureModel?.(); config?.toast?.('请先在模型设置中保存 API Key，再整理文献。'); return null; }
  return { model: { ...model }, apiKey };
}
function progressMarkup() {
  if (!operation || operation.baseId !== base?.id) return '';
  const progress = operation.progress || {}, total = Math.max(1, Number(progress.totalParts) || 1), done = Math.min(total, Math.max(0, Number(progress.processedParts) || 0));
  return `<div class="ka-progress" role="status" aria-live="polite"><div class="ka-progress-heading"><strong>正在生成知识库总览</strong>${button('pause', operation.stopping ? '正在暂停…' : '暂停', operation.stopping ? 'disabled' : '')}</div>${operation.name ? `<p>${esc(operation.name)}</p>` : ''}<progress value="${done}" max="${total}" aria-label="当前文献分段处理进度"></progress><span>${esc(progress.stage || '正在准备…')}${progress.totalParts ? ` · ${number(done)} / ${number(total)} 个处理步骤` : ''}${progress.totalCharacters ? ` · 已处理 ${number(progress.processedCharacters)} / ${number(progress.totalCharacters)} 字符` : ''}</span><small>已完成的分段会保留。暂停后可继续，未完成的请求可能需要重新处理。</small></div>`;
}
function markup(selectedBase = base, selectedDocuments = documents) {
  if (!selectedBase) return '';
  const same = selectedBase.id === base?.id, docs = Array.isArray(selectedDocuments) ? selectedDocuments : [];
  const complete = same ? docs.filter(completedCard).length : 0;
  const busy = !!operation || refreshing;
  return `<section class="ka-panel" id="ka-panel" data-base-id="${esc(selectedBase.id)}" aria-labelledby="ka-heading">
    <div class="ka-heading"><div><h3 id="ka-heading">文献卡与知识库总览</h3><p>本分类已生成 ${complete} / ${docs.length} 张文献卡，可打开核对原文。</p></div></div>
    <div class="ka-toolbar">${button('overview', icon('layers') + '知识库总览', busy || !complete ? 'disabled' : '')}${same && overview?.overview ? button('view-overview', '查看已保存总览') : ''}
    ${same && overview?.overview && !validOverview() ? '<span class="ka-stale">文献或文献卡已变化，建议更新总览</span>' : ''}</div>
    ${same ? progressMarkup() : ''}${same && notice ? `<p class="ka-notice" role="status" aria-live="polite">${esc(notice)}</p>` : ''}</section>`;
}
function documentButton(document) {
  const ready = cards.get(document.id)?.status === 'complete';
  return `<span class="ka-document-action" data-document-id="${esc(document.id)}">${ready ? button('document', '查看文献卡', `data-id="${esc(document.id)}"`) : autoReader.markup(document.id)}</span>`;
}
function redraw() {
  const panel = document.querySelector('#ka-panel');
  if (panel && panel.dataset.baseId === base?.id) {
    const focused = panel.contains(document.activeElement) ? document.activeElement?.dataset?.action : '';
    panel.outerHTML = markup(base, documents);
    if (focused) [...document.querySelectorAll('#ka-panel [data-action]')].find(node => node.dataset.action === focused)?.focus({ preventScroll: true });
  }
  for (const node of document.querySelectorAll('.ka-document-action')) {
    const documentInfo = documents.find(item => item.id === node.dataset.documentId);
    if (documentInfo) node.outerHTML = documentButton(documentInfo);
  }
}
async function refresh(selectedBase = currentBase(), selectedDocuments = currentDocuments()) {
  if (selectedBase?.id !== base?.id) {
    prepared = null;
    if (operation) await pause();
    cards = new Map(); overview = null; notice = '';
  }
  const version = ++refreshVersion;
  completedDuringRefresh = new Map();
  base = selectedBase ? { ...selectedBase } : null;
  documents = Array.isArray(selectedDocuments) ? selectedDocuments.map(item => ({ ...item })) : [];
  if (!base) return;
  refreshing = true; redraw();
  try {
    const [savedCards, savedOverview] = await Promise.all([listDocumentCards(base.id), getLibraryOverview(base.id)]);
    if (version !== refreshVersion) return;
    const known = new Set(documents.map(item => item.id));
    cards = new Map((Array.isArray(savedCards) ? savedCards : []).filter(record => known.has(record.documentId)).map(record => [record.documentId, record]));
    for (const [id,record] of completedDuringRefresh) if (known.has(id)) cards.set(id,record);
    overview = savedOverview;
  } catch (error) { if (version === refreshVersion) notice = error.message || '暂时无法读取文献卡，请稍后重试。'; }
  finally { if (version === refreshVersion) { refreshing = false; redraw(); } }
}
async function cardCompleted(documentId) {
  if (!base || !documents.some(item=>item.id===documentId)) return;
  const version=refreshVersion, record=await getDocumentCard(documentId).catch(()=>null);
  if (version!==refreshVersion || record?.status!=='complete' || record.baseId!==base?.id) return;
  cards.set(documentId,record);
  if (refreshing) completedDuringRefresh.set(documentId,record);
  redraw();
}
function prepareOverview() {
  if (operation || refreshing || !base) return;
  const chosen = selectedModel(); if (!chosen) return;
  const complete = currentCards().length;
  if (!complete) { config.toast('请先生成至少一篇文献卡，再生成总览。'); return; }
  prepared = { kind: 'overview', base: { ...base }, modelId: chosen.model.id };
  config.modal('知识库总览', '按主题汇总已完成的文献卡，并保留原文来源。', 'layers', `<div class="ka-estimate"><strong>本次覆盖 ${complete} / ${documents.length} 篇文献</strong><p>${esc(base.name)} · 当前模型：${esc(chosen.model.model)}</p><p>请求次数上限估算：最多约 ${number(2 * Math.max(1, 2 * complete - 1))} 次（含每步最多一次长度截断重试）。已有未变化的汇总会复用，实际请求可能更少；请求次数不能直接等同于服务商费用。</p><p>总览将分批比较研究主题、方法、共识、分歧和待验证线索。文献较多时会进行多层汇总。</p>${complete < documents.length ? `<p class="ka-warning">另有 ${documents.length - complete} 篇尚无完整文献卡，本次不会代表这些文献。先补全文献卡，可获得更完整的总览。</p>` : ''}<p>总结依据已保存的文献卡，关键结论仍应回查原文；不会自动检索外部文献。</p></div>`, `<div class="modal-footer"><button type="button" class="secondary-button" data-action="close-modal">取消</button>${button('start-overview', overview?.overview ? '更新总览' : '生成总览', '', true)}</div>`);
}
async function runOverview(plan, chosen) {
  const own = { kind: 'overview', baseId: plan.base.id, controller: new AbortController(), progress: {}, stopping: false, promise: null };
  operation = own; notice = ''; redraw();
  const run = async () => {
    try {
      const record = await generateKnowledgeOverview({ baseId: plan.base.id, base: plan.base, model: chosen.model, apiKey: chosen.apiKey, signal: own.controller.signal, onProgress(progress) { if (operation !== own) return; own.progress = progress || {}; redraw(); } });
      if (!own.controller.signal.aborted) { overview = record; notice = `总览已保存，覆盖 ${record.coveredDocuments} / ${record.totalDocuments} 篇文献。`; }
    } catch (error) { notice = error?.name === 'AbortError' || own.controller.signal.aborted ? '总览已暂停，已完成的分层汇总会保留；再次生成可复用。' : error.message || '总览生成失败，请重试。'; }
    finally { if (operation === own) operation = null; await refresh(currentBase(), currentDocuments()); redraw(); }
  };
  own.promise = run();
  return own.promise;
}
function pause() {
  prepared = null; refreshing = false;
  if (!operation) return Promise.resolve();
  operation.stopping = true; operation.controller.abort(); redraw();
  return operation.promise || Promise.resolve();
}
function field(label, value) { return `<section class="ka-view-field"><h3>${esc(label)}</h3><p>${esc(value || '原文中未明确提取到相关信息。')}</p></section>`; }
function manualField(label, value) { return `<section class="ka-view-field"><h3>${esc(label)}</h3><p>${esc(value || '未填写。')}</p></section>`; }
function listField(label, values) { const items = Array.isArray(values) ? values.filter(value => typeof value === 'string' && value.trim()) : []; return `<section class="ka-view-field"><h3>${esc(label)}</h3>${items.length ? `<ul>${items.map(value => `<li>${esc(value)}</li>`).join('')}</ul>` : '<p>当前资料中未形成明确条目。</p>'}</section>`; }
function sourceLocation(source) { return source.page ? `第 ${source.page} 页` : `片段 ${(Number(source.chunkIndex) || 0) + 1}`; }
function sourceReference(source) { return String(source.sourceId || '').match(/^(文献\d+)\s*\//)?.[1] || ''; }
function sourceLabel(source) { const reference = sourceReference(source); return `${reference ? '[' + reference + '] ' : ''}${source.name || '研究资料'} · ${sourceLocation(source)}`; }
function coverageMarkup(record) {
  const coverage = record.coverage || {}, warnings = Array.isArray(coverage.warnings) ? coverage.warnings : [];
  return `<div class="ka-coverage"><strong>${record.status === 'complete' ? '已完成提取文字的分段总结' : '文献卡尚未完成'}</strong><p>覆盖 ${number(coverage.processedCharacters)} / ${number(coverage.totalCharacters)} 字符 · ${number(coverage.processedParts)} / ${number(coverage.totalParts)} 个处理步骤</p>${coverage.sourceLimited ? '<p class="ka-warning">原文件存在提取范围限制。本卡只覆盖实际提取并处理的文字。</p>' : !record.sourceCoverage?.profile ? '<p class="ka-warning">原文件的提取覆盖范围未记录，仅能确认已处理知识库内保存的文字。</p>' : ''}${warnings.length ? `<details><summary>查看提取与覆盖提示</summary><ul>${warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul></details>` : ''}<small>模型：${esc(record.model || '未记录')} · 保存于 ${esc(record.updatedAt ? new Date(record.updatedAt).toLocaleString('zh-CN') : '未记录')}</small></div>`;
}
function sourcesMarkup(record) {
  const sources = Array.isArray(record.sources) ? record.sources : [], count = Math.min(sources.length, viewer?.sourceLimit || 20);
  return `<section class="ka-source-list"><h3>原文来源 · ${sources.length} 个片段</h3><p>点击片段回看文献。来源片段用于核对，不代表模型的所有概括均已被验证。</p>${sources.slice(0, count).map((source, index) => `<button type="button" data-action="ka-source" data-index="${index}"><strong>${esc(source.name || '研究资料')}</strong><span>${sourceReference(source) ? '[' + esc(sourceReference(source)) + '] · ' : ''}${esc(sourceLocation(source))}</span><p>${esc(String(source.text || '').slice(0, 250))}${String(source.text || '').length > 250 ? '…' : ''}</p></button>`).join('')}${count < sources.length ? button('more-sources', `显示更多来源（${count} / ${sources.length}）`) : ''}</section>`;
}
function cardBody(record) {
  const card = record.card || {}, evidence = Array.isArray(card.evidence) ? card.evidence : [];
  return `<div class="ka-view">${coverageMarkup(record)}${field('概览', card.summary)}${field('研究问题', card.researchQuestion)}${field('方法', card.methods)}${field('主要发现', card.findings)}${field('局限与待确认项', card.limitations)}${card.keywords?.length ? `<div class="ka-keywords">${card.keywords.map(value => `<span>${esc(value)}</span>`).join('')}</div>` : ''}${evidence.length ? `<section class="ka-evidence"><h3>已匹配原文的摘录</h3>${evidence.map(item => { const index = (record.sources || []).findIndex(source => source.sourceId === item.sourceId); return index < 0 ? '' : `<button type="button" data-action="ka-source" data-index="${index}"><q>${esc(item.quote)}</q><span>${esc(sourceLabel(record.sources[index]))} · 查看原文</span></button>`; }).join('')}</section>` : '<p class="ka-warning">本卡未提供可逐字匹配的摘录，概括内容需回查原文核对。</p>'}${sourcesMarkup(record)}</div>`;
}
function overviewDocumentsMarkup(record) {
  const entries = Array.isArray(record.documents) ? record.documents : [], count = Math.min(entries.length, viewer?.documentLimit || 20);
  if (!entries.length) return '<p class="ka-warning">此总览未保存文献编号清单，请更新总览以补全编号与原文的对应关系。</p>';
  return `<section class="ka-overview-documents"><h3>本次纳入的文献 · ${entries.length} 篇</h3><p>总览中的“文献 N”对应下列资料。点击可查看库内保存的原文。</p><ul>${entries.slice(0, count).map((entry, index) => `<li><button type="button" data-action="ka-overview-document" data-index="${index}"><strong>${esc(entry.label)}</strong><span>${esc(entry.name || '研究资料')}</span>${entry.sourceLimited ? '<small>提取范围受限</small>' : ''}</button></li>`).join('')}</ul>${count < entries.length ? button('more-documents', `显示更多文献（${count} / ${entries.length}）`) : ''}</section>`;
}
function overviewBody(record) {
  const content = record.overview || {}, missing = Math.max(0, (Number(record.totalDocuments) || 0) - (Number(record.coveredDocuments) || 0));
  return `<div class="ka-view"><div class="ka-coverage"><strong>覆盖 ${number(record.coveredDocuments)} / ${number(record.totalDocuments)} 篇文献卡</strong><p>${missing ? `${missing} 篇尚未纳入，本总览不代表完整知识库。` : '范围为生成当时已完成且未失效的文献卡。'}</p>${!validOverview() ? '<p class="ka-warning">文献或文献卡已变化，建议重新生成总览。</p>' : ''}<small>模型：${esc(record.model || '未记录')} · ${esc(record.updatedAt ? new Date(record.updatedAt).toLocaleString('zh-CN') : '')}</small></div>${field('整体概览', content.summary)}${listField('研究主题与方法路线', content.themes)}${listField('共识与共同发现', content.agreements)}${listField('分歧与证据差异', content.disagreements)}${listField('待验证线索与研究空白', content.gaps)}<p class="ka-warning">“研究空白”是基于已纳入资料的线索，需要进一步检索和验证。</p>${overviewDocumentsMarkup(record)}${sourcesMarkup(record)}</div>`;
}
function renderViewer() {
  if (!viewer) return;
  if (viewer.kind === 'manual') {
    const c=viewer.manual || {}, doc=viewer.documentInfo;
    const stale=c.sourceHash && c.sourceHash!==doc.hash;
    config.modal('人工文献卡', esc(viewer.name || ''), 'document', `<div class="ka-view"><div class="ka-coverage"><strong>人工整理</strong><p>内容由课题组成员手动填写或修改，不代表系统已核验原文或通读文献。</p>${stale?'<p class="ka-warning">资料全文已变化，请重新核对这张人工文献卡。</p>':''}</div>${manualField('概览',c.summary)}${manualField('研究问题',c.researchQuestion)}${manualField('方法',c.methods)}${manualField('主要发现',c.findings)}${manualField('局限与待确认项',c.limitations)}${manualField('关键词',c.keywords)}</div>`, `<div class="modal-footer">${viewer.generated ? button('view-generated','查看自动文献卡') : ''}${button('edit-manual','编辑文献卡','',true)}<button type="button" class="secondary-button" data-action="close-modal">关闭</button></div>`, true);
    return;
  }
  const record = viewer.record;
  config.modal(viewer.kind === 'card' ? '自动文献卡' : '知识库总览', esc(viewer.name || ''), viewer.kind === 'card' ? 'document' : 'layers', viewer.kind === 'card' ? cardBody(record) : overviewBody(record), `<div class="modal-footer">${button('download-result', '导出 Markdown')}${viewer.kind==='card'?`${viewer.manual ? button('view-manual','查看人工文献卡') : ''}${button('edit-manual',viewer.manual?'编辑人工卡':'编辑 / 手动录入')}`:''}<button type="button" class="primary-button" data-action="close-modal">关闭</button></div>`, true);
}
function renderManualEditor() {
  if (!viewer?.documentInfo) return;
  const original=viewer.manual || viewer.generated?.card || {};
  const fields=[['summary','概览'],['researchQuestion','研究问题'],['methods','方法'],['findings','主要发现'],['limitations','局限与待确认项'],['keywords','关键词']];
  const value=key=>key==='keywords'&&Array.isArray(original[key])?original[key].join('、'):(original[key]||'');
  config.modal('编辑人工文献卡',esc(viewer.name || ''),'document',`<form id="ka-manual-form"><p class="ka-warning">手动内容与自动文献卡分别保存，不包含自动卡的原文引用。请自行核对；不会因此标记为已阅读全文。</p>${fields.map(([key,label])=>`<div class="form-field"><label for="ka-manual-${key}">${label}</label><textarea id="ka-manual-${key}" name="${key}" rows="${key==='keywords'?2:3}" maxlength="6000">${esc(value(key))}</textarea></div>`).join('')}<div id="ka-manual-error" class="form-error" role="alert"></div><div class="modal-footer"><button type="button" class="secondary-button" data-action="ka-cancel-manual">取消</button><button type="submit" class="primary-button">保存文献卡</button></div></form>`,'',true);
}
async function openCard(documentId) {
  const documentInfo=await getKnowledgeDocument(documentId);
  if (!documentInfo) throw Error('资料不存在或已被删除。');
  const fetched=await getDocumentCard(documentId,{document:documentInfo});
  const generated=fetched?.status==='complete' && fetched.card ? fetched : null;
  viewer={kind:documentInfo.manualCard?'manual':generated?'card':'manual',record:generated,generated,manual:documentInfo.manualCard||null,documentInfo,name:documentInfo.title||documentInfo.name||'研究资料',sourceLimit:20,documentLimit:20};
  if(!viewer.manual&&!generated){renderManualEditor();return;}
  renderViewer();
}
function openOverview() { if (!overview?.overview) return; viewer = { kind: 'overview', record: overview, name: base?.name || '知识库', sourceLimit: 20, documentLimit: 20 }; renderViewer(); }
function resultMarkdown() {
  if (!viewer) return '';
  const record = viewer.record, lines = ['# ' + viewer.name, ''];
  if (viewer.kind === 'card') {
    const card = record.card || {}, coverage = record.coverage || {};
    lines.push(`处理覆盖：${coverage.processedCharacters || 0} / ${coverage.totalCharacters || 0} 字符；${coverage.processedParts || 0} / ${coverage.totalParts || 0} 步骤。`, coverage.sourceLimited ? '注意：原文件存在提取限制，本文仅总结已提取文字。' : '', '');
    for (const [key, title] of [['summary','概览'],['researchQuestion','研究问题'],['methods','方法'],['findings','主要发现'],['limitations','局限']]) lines.push('## ' + title, card[key] || '未明确提取到', '');
    if (card.keywords?.length) lines.push('关键词：' + card.keywords.join('、'), '');
  } else {
    const content = record.overview || {};
    lines.push(`覆盖：${record.coveredDocuments || 0} / ${record.totalDocuments || 0} 篇文献卡。`, '', '## 整体概览', content.summary || '', '');
    for (const [key, title] of [['themes','研究主题与方法路线'],['agreements','共识'],['disagreements','分歧'],['gaps','待验证线索']]) lines.push('## ' + title, ...(content[key] || []).map(item => '- ' + item), '');
    lines.push('## 本次纳入的文献', ...(record.documents || []).map(entry => `- ${entry.label}：${entry.name || ''}${entry.sourceLimited ? '（提取范围受限）' : ''}`), '');
  }
  lines.push('## 原文来源', '');
  for (const source of record.sources || []) lines.push(`### ${sourceLabel(source)}`, source.text || '', '');
  lines.push(`生成模型：${record.model || ''}`, `保存时间：${record.updatedAt || ''}`);
  return lines.join('\n');
}
async function handleAction(name, element) {
  if (!name?.startsWith('ka-')) return false;
  try {
    if (await autoReader.handleAction(name,element)) return true;
    if (name === 'ka-document') await openCard(element.dataset.id);
    else if (name === 'ka-edit-manual') renderManualEditor();
    else if (name === 'ka-cancel-manual') { if(viewer?.manual||viewer?.generated) renderViewer(); else config.closeModal(); }
    else if (name === 'ka-view-manual') { viewer.kind='manual'; renderViewer(); }
    else if (name === 'ka-view-generated') { viewer.kind='card'; viewer.record=viewer.generated; renderViewer(); }
    else if (name === 'ka-overview') prepareOverview();
    else if (name === 'ka-view-overview') openOverview();
    else if (name === 'ka-pause') void pause();
    else if (name === 'ka-start-overview') {
      if (operation || !prepared) return true;
      if (currentBase()?.id !== prepared.base.id) throw Error('已切换知识库，请重新选择处理范围。');
      const chosen = selectedModel(); if (!chosen) return true;
      if (chosen.model.id !== prepared.modelId) throw Error('当前模型已变化，请重新准备生成任务。');
      const plan = prepared; prepared = null; config.closeModal();
      const task = runOverview(plan, chosen);
      void task.catch(error => { notice = error.message || '生成任务未完成，请稍后继续。'; redraw(); });
    } else if (name === 'ka-source') {
      const source = viewer?.record?.sources?.[Number(element.dataset.index)];
      if (source) await config.previewDocument(source.documentId, source.text, { ...source, label: sourceLabel(source) });
    } else if (name === 'ka-overview-document') {
      const entry = viewer?.kind === 'overview' ? viewer.record.documents?.[Number(element.dataset.index)] : null;
      if (entry?.documentId) await config.previewDocument(entry.documentId);
    } else if (name === 'ka-more-sources' || name === 'ka-more-documents') { if (viewer) { const scroll = document.querySelector('.modal')?.scrollTop || 0; if (name === 'ka-more-sources') viewer.sourceLimit += 20; else viewer.documentLimit += 20; renderViewer(); const modal = document.querySelector('.modal'); if (modal) modal.scrollTop = scroll; } }
    else if (name === 'ka-download-result') { if (viewer) config.download((viewer.name || '知识库整理').replace(/[\\/:*?"<>|]/g,'-') + '.md', resultMarkdown(), 'text/markdown;charset=utf-8'); }
  } catch (error) { config?.toast?.(error.message || '文献整理操作失败，请重试。'); }
  return true;
}
export const knowledgeAnalysisUI = {
  init(options) { config = options; }, markup, documentButton, handleAction,
  handleInput() { return false; }, handleChange() { return false; },
  async handleSubmit(form) {
    if(form.id!=='ka-manual-form'||!viewer?.documentInfo)return false;
    if(!form.reportValidity())return true;
    const submit=form.querySelector('[type=submit]'),error=form.querySelector('#ka-manual-error');submit.disabled=true;
    try {
      const values=Object.fromEntries(new FormData(form));
      if(!Object.values(values).some(v=>String(v).trim()))throw Error('请至少填写一项文献卡内容。');
      const manualCard={...values,sourceHash:viewer.documentInfo.hash||'',updatedAt:new Date().toISOString()};
      const saved=await updateKnowledgeDocument(viewer.documentInfo.id,{manualCard,revision:viewer.documentInfo.revision});
      viewer.documentInfo={...viewer.documentInfo,...saved};viewer.manual=saved.manualCard||manualCard;viewer.kind='manual';
      config.onManualSaved?.(saved);
      renderViewer();config.toast?.('人工文献卡已保存');
    } catch(e){error.textContent=e.message||'保存失败，请重试。';submit.disabled=false;}
    return true;
  },
  refresh, cardCompleted, pause, isBusy() { return !!operation || refreshing; }
};
