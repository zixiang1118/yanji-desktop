import {paperTaskMarkup} from './desktop-activity.js';
import {desktopAccessAvailable,desktopAccessButtonMarkup} from './desktop-access.js';
import {desktopToolMarkup} from './desktop-files.js';
import {renderChatMarkdown} from './chat-markdown.js';
import {academicLandingEntryMarkup, academicQuickDraftMarkup} from './academic-quick-draft-ui.js';
import {academicCitationBody, academicCitationCheckMarkup} from './academic-citations.js';
import {ACADEMIC_NATURE_SKILLS, ACADEMIC_NATURE_SOURCE} from './academic-nature-skills.js';
import {paragraphDraftMarkup, paragraphReviewMarkup, paragraphSupplements} from './academic-supplements.js';
import {academicTextDiff} from './academic-text-diff.js';
import {writingChecksMarkup} from './writing-workbench.js';
import {writingCitations} from './writing-citations.js';
import {ACADEMIC_IDEA_FIELDS, academicSectionChanges, writingSections} from './writing-workflow.js';
import {journalTemplateFieldsMarkup, journalTemplateMarkup, referenceTemplateMarkup} from './writing-journals.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[character]));

const icons = {
  document: '<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h7"/>',
  graduate: '<path d="m2 9 10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5m4-2v6"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  refresh: '<path d="M20 7v5h-5m5 0a8 8 0 1 0-2 6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  write: '<path d="m16 3 5 5-12 12-6 1 1-6zM14 5l5 5"/>',
  sparkle: '<path class="sparkle-outline" d="M10 3 12 9l6 2-6 2-2 6-2-6-6-2 6-2z"/><path class="sparkle-accent" d="M19 2v5m-2.5-2.5h5"/>',
  tube: '<path d="M9 3h6M10 3v7L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 16h10"/>',
  up: '<path d="M12 20V4m-6 6 6-6 6 6"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="2.8"/>',
  panel: '<path d="M3 5h18v14H3zM15 5v14"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 10 10 0 0 1-4-.9L3 21l1.8-5.3A8.5 8.5 0 1 1 21 11.5z"/>',
  shield: '<path d="m12 3 8 3v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"/>',
  shieldChecked: '<path d="m12 3 8 3v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6zM9 12l2 2 4-4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
const action = (name, label, {className = 'academic-button', extra = '', disabled = false, glyph = ''} = {}) =>
  `<button type="button" class="${className}" data-academic-action="${name}"${extra ? ` ${extra}` : ''}${disabled ? ' disabled' : ''}>${glyph ? icon(glyph) : ''}${label}</button>`;
const sectionFor = (paper,id) => writingSections(paper).find(section => section.id === id);
const hasSectionPlan = paper => Boolean(paper.academic.sectionPlan?.length);
const hasResultsSection = paper => !hasSectionPlan(paper) || writingSections(paper).some(({role}) => role === 'results');

function sectionTitle(id, paper) {
  if (hasSectionPlan(paper)) return sectionFor(paper,id)?.label || '';
  if (id === 'methods') return paper.brief?.methods?.trim() ? '实验方法' : '实验设计';
  return id === 'results' ? '实验结果' : sectionFor(paper,id)?.label || '';
}

function safeLink(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? escapeHtml(url.href) : '';
  } catch {
    return '';
  }
}

function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric'
  }).format(date);
}

export function writingHubMarkup() {
  return `<section class="academic-page academic-hub research-welcome paper-welcome" aria-labelledby="writing-hub-title">
    <header class="academic-page-heading conversation-empty"><h1 id="writing-hub-title">研迹工作台</h1></header>
    <div class="academic-hub-grid">
      <button type="button" class="academic-hub-card" data-route="writing/academic">
        <span class="academic-module-icon">${icon('document')}</span><strong>学术论文工作台</strong><span>从论文题目开始</span>${icon('arrow')}
      </button>
      <button type="button" class="academic-hub-card" data-route="writing/thesis">
        <span class="academic-module-icon">${icon('graduate')}</span><strong>本科毕设论文工作台</strong><span>进入本科毕设写作空间</span>${icon('arrow')}
      </button>
    </div>
    <div class="academic-hub-links"><button type="button" class="academic-link" data-route="home">日常工作台 ${icon('arrow')}</button></div>
  </section>`;
}

function recentAcademicPapers(papers) {
  return papers.filter(paper => paper.academic && !paper.deleted)
    .sort((a,b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export function academicRecentProgressMarkup({status,stage,processed,total,missing}) {
  const label = status === 'running' ? (stage || '正在生成…') : status === 'stale' ? '资料已更新' :
    status === 'error' ? '生成遇到问题 · 可继续' : status === 'paused' ? '待继续生成' :
    missing ? `${missing} 章待补充` : '初稿已生成';
  const meter = total > 0
    ? `<progress value="${processed}" max="${total}" aria-label="初稿章节处理进度"></progress><span class="academic-recent-progress-count">${processed}/${total} 章</span>`
    : status === 'running' ? '<progress aria-label="正在规划章节"></progress>' : '';
  return `<span class="academic-recent-progress-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
    ${meter}`;
}

function recentPapersMarkup(papers, quickProgress, open) {
  const recent = recentAcademicPapers(papers);
  if (!recent.length) return '';
  return `<section class="academic-recent" aria-labelledby="academic-recent-title">
    <h2 id="academic-recent-title"><button type="button" id="academic-recent-toggle" class="academic-recent-toggle" data-academic-action="toggle-recent" aria-expanded="${open}" aria-controls="academic-recent-list">
      <span>最近的学术论文</span><span class="academic-recent-count">${recent.length}<span class="academic-sr-only"> 篇</span></span>${icon('right')}
    </button></h2>
    <ul id="academic-recent-list" class="academic-recent-list"${open ? '' : ' hidden'}>${recent.map(paper => {
      const id = escapeHtml(paper.id), title = escapeHtml(paper.title || paper.topic || '未命名论文');
      const deleteLabel = `删除论文 ${title}`;
      const progress = quickProgress?.(paper);
      return `<li class="academic-recent-row">
        <button class="academic-recent-paper" type="button" data-academic-action="open" data-id="${id}">
          <span class="academic-module-icon">${icon('document')}</span><span class="academic-recent-text"><strong>${title}</strong><small>${escapeHtml(paper.academic?.template?.name || paper.journal || '通用模板')}</small>
            ${progress ? `<span id="academic-recent-progress-${id}" class="academic-recent-progress" data-quick-progress="${escapeHtml(progress.status)}">${academicRecentProgressMarkup(progress)}</span>` : ''}
          </span><time>${escapeHtml(dateLabel(paper.updatedAt))}</time>${icon('right')}
        </button>
        ${action('delete-paper', '', {className:'academic-button academic-recent-delete',glyph:'trash',extra:`data-id="${id}" aria-label="${deleteLabel}" title="${deleteLabel}"`})}
      </li>`;
    }).join('')}</ul>
  </section>`;
}

export function academicLandingMarkup({papers = [], notice = '', journalSelection = {}, changingPaper = null, projectName = '', landingTitle = null, journalOpen = false, referenceTemplate = null, quickDraft = {}, newPaperOpen = false, quickProgress, recentOpen = true} = {}) {
  return `<section class="academic-page academic-landing research-welcome paper-welcome" aria-labelledby="academic-landing-title">
    <header class="academic-page-heading conversation-empty">
      <h1 id="academic-landing-title">学术论文工作台</h1>
      ${projectName ? `<p>关联课题 · ${escapeHtml(projectName)}</p>` : ''}
    </header>
    ${notice ? `<p class="academic-notice" role="status">${escapeHtml(notice)}</p>` : ''}
    ${changingPaper ? '' : academicQuickDraftMarkup(quickDraft)}
    ${changingPaper ? `<section class="academic-journal-panel" aria-labelledby="academic-journal-title">
      <div class="academic-journal-heading"><h2 id="academic-journal-title">${changingPaper.journal ? '更换期刊模板' : '选择期刊模板'}</h2>
        ${action('cancel-journal', '返回论文', {className:'academic-link', glyph:'left'})}</div>
      ${journalTemplateMarkup({...journalSelection,referenceTemplate})}
    </section>` : `<div class="academic-quick-draft academic-entry-card">
      ${academicLandingEntryMarkup({id:'academic-new-paper-entry',controls:'academic-new-paper-panel',title:'新建论文',
        description:'选择目标期刊，进入论文编辑器分章写作。',glyph:'file',action:'toggle-new-paper',open:newPaperOpen})}
      ${newPaperOpen ? `<section id="academic-new-paper-panel" class="academic-journal-panel academic-entry-content" aria-label="新建论文表单">
      <form id="academic-start-form" class="academic-start-form">
        <label class="writing-field" for="academic-start-title">论文题目</label>
        <input class="academic-start-input" id="academic-start-title" name="title" value="${escapeHtml(landingTitle ?? projectName)}" required maxlength="1000" placeholder="输入一个暂定题目">
        <details id="academic-optional-journal" class="academic-optional-journal"${journalOpen ? ' open' : ''}>
          <summary><h2 id="academic-journal-title">选择目标期刊</h2><span id="academic-selected-journal" hidden></span>${icon('down')}</summary>
          <div class="writing-journal-form">
            ${journalTemplateFieldsMarkup({...journalSelection,allowGeneric:false})}
            ${referenceTemplateMarkup(referenceTemplate ?? undefined)}
          </div>
        </details>
        <div class="academic-start-actions">${desktopAccessButtonMarkup()}
          <small id="academic-start-requirements">填写题目并选择目标期刊后即可开始。</small>
          <button type="submit" id="academic-start-submit" class="academic-button is-primary" aria-describedby="academic-start-requirements" disabled>${icon('write')}开始写作</button>
        </div>
      </form>
      </section>` : '<div id="academic-new-paper-panel" hidden></div>'}
    </div>`}
    ${changingPaper ? '' : recentPapersMarkup(papers,quickProgress,recentOpen)}
  </section>`;
}

function field(label, name, value, {placeholder = '', rows = 0, required = false, max = 1000} = {}) {
  return `<label class="academic-field"><span>${label}</span>${rows
    ? `<textarea id="academic-paper-${name}" name="${name}" rows="${rows}" maxlength="${max}" placeholder="${escapeHtml(placeholder)}"${required ? ' required' : ''}>${escapeHtml(value)}</textarea>`
    : `<input id="academic-paper-${name}" name="${name}" value="${escapeHtml(value)}" maxlength="${max}" placeholder="${escapeHtml(placeholder)}"${required ? ' required' : ''}>`}</label>`;
}

function optionMarkup(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function metadataForm(paper, paperDraft, projects, busy, ideaPreview, ideaGenerating) {
  const value = {...paper.brief, ...paper.academic, ...paperDraft};
  const title = paperDraft?.title ?? (paper.title === '未命名论文' ? '' : paper.title);
  const projectId = paperDraft?.projectId ?? paper.projectId;
  const language = paperDraft?.language ?? paper.language;
  return `<form id="academic-paper-form" class="academic-metadata">
    ${field('论文题目', 'title', title, {placeholder:'输入暂定题目', required:true})}
    ${field('作者', 'authors', value.authors, {placeholder:'按署名顺序填写'})}
    ${field('单位', 'affiliation', value.affiliation, {placeholder:'学校或研究机构'})}
    ${field('团队', 'team', value.team, {placeholder:'课题组或研究团队'})}
    ${field('研究目的', 'question', value.question, {placeholder:'研究希望回答什么问题？', rows:3, max:20000})}
    <details class="academic-disclosure" id="academic-extra-details">
      <summary>
        <span>实验设计、实际方法与其他信息</span>
        <span class="academic-extra-cue" aria-hidden="true"><span>展开</span><span>收起</span></span>
        ${icon('down')}
      </summary>
      <div class="academic-metadata-extra">
        ${field('实验设计', 'plan', value.plan ?? value.design, {placeholder:'拟用样品、对照、步骤和指标', rows:3, max:20000})}
        ${field('实际方法', 'methods', value.methods, {placeholder:'填写已经执行的步骤和分析方法', rows:3, max:20000})}
        ${field('补充说明', 'notes', value.notes, {rows:2, max:20000})}
        <label class="academic-field"><span>关联课题</span><select id="academic-paper-projectId" name="projectId">${optionMarkup('', '暂不关联', projectId)}${projects.filter(item => !item.deleted).map(item => optionMarkup(item.id, item.name || item.title, projectId)).join('')}</select></label>
        <label class="academic-field"><span>写作语言</span><select id="academic-paper-language" name="language">${optionMarkup('中文', '中文', language)}${optionMarkup('English', '英文', language)}</select></label>
      </div>
    </details>
    ${hasSectionPlan(paper) ? '<small class="academic-idea-hint">资料自动保存。</small>' : `<div class="academic-metadata-actions">${desktopAccessButtonMarkup()}
      ${action('generate-idea','一键生成 Idea',{className:'academic-button academic-idea-generate',glyph:'sparkle',disabled:busy,extra:'aria-describedby="academic-idea-hint"'})}
    </div>
    <div class="academic-idea-hint">
      <small id="academic-idea-hint">资料自动保存。只填题目即可生成研究思路和初稿。</small>
      ${!ideaPreview && (paper.academic.ideaDraft || ideaGenerating) ? action('show-idea',paper.academic.ideaDraft?.planning ? '查看研究方向' : '查看 Idea 初稿',{className:'academic-link'}) : ''}
    </div>`}
  </form>`;
}

function resultInput(key, title, value, index, max = 120) {
  const name = key === 'notes' ? 'resultNotes' : key;
  return `<input id="academic-result-${index}-${name}" name="${name}" aria-label="结果 ${index + 1} · ${title}" placeholder="${title}" value="${escapeHtml(value)}" maxlength="${max}">`;
}

function resultsForm(paper, dataRows, resultsOpen, busy) {
  const rows = dataRows ?? paper.academic?.resultRows ?? [];
  const fields = rows.length ? rows : [{}];
  const saved = !!paper.brief?.results?.trim();
  const pending = !!paper.academic?.resultsPending;
  return `<details class="academic-disclosure academic-results" id="academic-results"${resultsOpen ? ' open' : ''}>
    <summary>${icon('tube')}<strong>实验结果</strong><span class="academic-state${saved && !pending ? ' is-saved' : ''}">${pending ? '待补写' : saved ? '已保存' : '待补数据'}</span>${icon('down')}</summary>
    <form id="academic-results-form">
      <div class="academic-result-rows">${fields.map((row, index) => `<fieldset class="academic-result-row">
        <legend>结果 ${index + 1}</legend>
        <div class="academic-result-fields">${resultInput('group','实验组（选填）',row.group,index)}${resultInput('metric','指标',row.metric,index)}${resultInput('value','数值',row.value,index)}${resultInput('unit','单位',row.unit,index)}${resultInput('notes','观测说明',row.notes,index,500)}</div>
        ${action('remove-result', icon('close'), {className:'academic-result-remove', extra:`data-index="${index}" aria-label="移除结果 ${index + 1}"`, disabled:busy})}
      </fieldset>`).join('')}</div>
      <div class="academic-result-actions">${action('add-result', '添加一行', {glyph:'plus',disabled:busy})}${desktopAccessButtonMarkup()}<button type="submit" class="academic-button is-primary"${busy ? ' disabled' : ''}>保存实验结果</button></div>
      ${pending ? action('retry-results', '继续补写结果和结论', {className:'academic-link',disabled:busy}) : ''}
    </form>
  </details>`;
}

function sourcesMarkup(paper, sourceOptions, busy) {
  const sources = paper.sources ?? [];
  return `<details id="academic-sources" class="academic-disclosure academic-sources">
    <summary>${icon('document')}<strong>材料与依据${sources.length ? ` · ${sources.length}` : ''}</strong>${icon('down')}</summary>
    <div class="academic-source-controls">
      <label class="academic-upload academic-button">${icon('plus')}上传材料<input type="file" id="academic-file-input" class="academic-sr-only" multiple accept=".pdf,.doc,.docx,.txt,.md,.csv,.ppt,.pptx,.xlsx"${busy ? ' disabled' : ''}></label>
      ${sources.length ? `<ul class="academic-source-list">${sources.map(source => `<li><strong>${escapeHtml(source.title || source.id)}${source.kind === 'literature' && !source.text.trim() ? ' · 仅有题录' : ''}</strong>${action('remove-source', icon('close'), {className:'academic-icon-button', extra:`data-id="${escapeHtml(source.id)}" aria-label="移除材料 ${escapeHtml(source.title || source.id)}"`, disabled:busy})}</li>`).join('')}</ul>` : ''}
      ${sourceOptions.length ? `<div class="academic-source-picker">${sourceOptions.map(source => `<label><input type="checkbox" name="academic-source" value="${escapeHtml(source.id)}"${source.selected ? ' checked' : ''}${busy ? ' disabled' : ''}><span>${escapeHtml(source.title || source.name || source.id)}</span></label>`).join('')}${action('add-sources','添加所选材料',{disabled:busy})}</div>` : ''}
    </div>
  </details>`;
}

function drawerMarkup({paper, paperDraft, drawerOpen, width, projects, dataRows, resultsOpen, sourceOptions, busy, ideaPreview, ideaGenerating}) {
  return `<aside class="academic-drawer" aria-label="论文资料"${drawerOpen ? '' : ' hidden'}>
    <div class="academic-drawer-bar">
      <h2>${icon('document')}论文资料</h2>
      ${drawerOpen ? action('toggle-drawer', icon('left'), {className:'academic-square',extra:'aria-label="收起论文资料" title="收起论文资料" aria-expanded="true" aria-controls="academic-drawer-body"'}) : ''}
    </div>
    <div id="academic-drawer-body" class="academic-drawer-body">
      ${metadataForm(paper,paperDraft,projects,busy,ideaPreview,ideaGenerating)}${hasResultsSection(paper) ? resultsForm(paper,dataRows,resultsOpen,busy) : ''}${sourcesMarkup(paper,sourceOptions,busy)}
    </div>
  </aside>
  ${drawerOpen ? `<div class="academic-resize" data-academic-resize role="separator" aria-label="调整论文资料栏宽度" aria-controls="academic-drawer-body" aria-orientation="vertical" aria-valuemin="260" aria-valuemax="600" aria-valuenow="${width}" tabindex="0"><span aria-hidden="true"></span></div>` : ''}
  ${drawerOpen ? action('toggle-drawer', '', {className:'academic-drawer-scrim',extra:'aria-label="收起论文资料" tabindex="-1"'}) : ''}`;
}

function citationRenderer(sources) {
  return (text,options) => academicCitationBody(text,{...options,sources});
}

function manuscriptMarkup(text, title, renderCitations, split) {
  if (split) return `<div class="academic-writing-response">${renderCitations(text)}</div>`;
  return `<article class="paper-manuscript"><h3 class="paper-manuscript-title">${escapeHtml(title)}</h3><div class="paper-draft-body">${renderCitations(text)}</div></article>`;
}

function assistantMessage(content, activity = '', generating = false) {
  if (!content) return activity;
  return `<div class="chat-message"><div class="chat-avatar${generating ? ' is-generating' : ''}">${icon('sparkle')}</div><div class="desktop-reply-column"><div class="message-content api-content paper-reply-content"><div class="reply-model">AI 写作助手</div><div class="reply-text">${content}</div></div>${activity}</div></div>`;
}

export function academicChatReplyMarkup(text, renderCitations) {
  return `<div class="academic-writing-response">${renderCitations ? renderCitations(text) : renderChatMarkdown(text,undefined,undefined,{previews:false})}</div>`;
}

const attachmentKinds = {PDF:'file-pdf', DOC:'file-word', DOCX:'file-word', PPT:'file-ppt', PPTX:'file-ppt', CSV:'file-sheet', XLS:'file-sheet', XLSX:'file-sheet'};

function attachmentFileIcon(filename) {
  const extension = /\.([a-z0-9]{1,5})$/i.exec(filename)?.[1].toUpperCase() || '文件';
  return `<span class="attachment-file-icon ${attachmentKinds[extension] || ''}" aria-hidden="true">${extension}</span>`;
}

function sentAttachmentsMarkup(attachments) {
  return `<ul class="sent-attachments attachment-chips academic-sent-attachments" aria-label="已发送的附件">
    ${attachments.map(({filename}) => {
      const name = escapeHtml(filename);
      return `<li class="attachment-card" title="${name}"><div class="academic-attachment-content">
        ${attachmentFileIcon(filename)}<span class="attachment-info"><span class="attachment-name">${name}</span></span>
      </div></li>`;
    }).join('')}
  </ul>`;
}

function conversationMarkup(messages, section, candidateCard, title, sectionId, renderCitations, split) {
  const {candidate, generating, text:adopted} = section;
  const candidateIndex = candidate ? messages.findLastIndex(message =>
    message.role === 'assistant' && !message.kind && message.text === candidate) : -1;
  const history = messages.map((message,index) => {
    if (message.role === 'user') {
      const attachments = message.attachments?.length ? sentAttachmentsMarkup(message.attachments) : '';
      return `<div class="chat-message user${attachments ? ' academic-user-with-attachments' : ''}">${attachments}<div class="message-content">${escapeHtml(message.text)}</div></div>`;
    }
    const timeline=desktopToolMarkup(message.desktopTools,'timeline'),artifacts=desktopToolMarkup(message.desktopTools,'artifacts');
    if (index === candidateIndex) return assistantMessage(candidateCard+artifacts,timeline,generating);
    if (message.kind === 'chat' || message.kind === 'edit') {
      const reply=message.text ? academicChatReplyMarkup(message.text,renderCitations) : '';
      return assistantMessage(reply+artifacts,timeline);
    }
    return assistantMessage(`<div class="paper-draft-card" data-paper-section="${escapeHtml(sectionId)}"><header class="paper-draft-heading"><span class="paper-draft-kicker">论文初稿</span><span class="paper-draft-state">${message.text === adopted ? '已采纳' : '历史草稿'}</span></header>${manuscriptMarkup(message.text,title,renderCitations,split)}</div>`+artifacts,timeline);
  }).join('');
  return candidateIndex >= 0 ? history : history + assistantMessage(candidateCard,'',generating);
}

function warningSupplementMarkup(index, input, disabled) {
  return `<form id="academic-warning-form" class="academic-warning-form">
    <input type="hidden" name="warningIndex" value="${index}">
    <label for="academic-warning-input">补充材料</label>
    <textarea name="supplement" id="academic-warning-input" rows="3" maxlength="10000" required placeholder="粘贴与这项提醒相关的信息、数据或参考资料…"${disabled ? ' readonly' : ''}>${escapeHtml(input)}</textarea>
    <div class="academic-warning-actions">${desktopAccessButtonMarkup()}
      ${action('cancel-supplement','取消',{disabled})}
      <button class="academic-button is-primary" type="submit"${disabled ? ' disabled' : ''}>提交并让 AI 修订</button>
    </div>
  </form>`;
}

function candidateWarningsMarkup(warnings = [], review = {}, disabled) {
  if (!warnings.length) return '';
  const entries = warnings.map((text,index) => ({text,index}));
  const ignoredIndices = new Set(review.ignoredWarningIndices || []);
  const pending = entries.filter(({index}) => !ignoredIndices.has(index));
  const ignored = entries.filter(({index}) => ignoredIndices.has(index));
  const activeIndex = review.activeWarningIndex ?? -1;
  return `<details id="academic-candidate-warnings" class="academic-disclosure academic-candidate-warnings"${review.warningsOpen || activeIndex >= 0 ? ' open' : ''}>
    <summary>查看 ${pending.length} 项待核对内容 ${icon('down')}</summary>
    ${pending.length ? `<ul class="academic-warning-list">${pending.map(({text,index}) => `<li data-warning-index="${index}">
      <div class="academic-warning-line"><p id="academic-warning-${index}">${escapeHtml(text)}</p><div class="academic-warning-actions">
        ${action('supplement-warning','补充',{extra:`data-index="${index}" aria-describedby="academic-warning-${index}" aria-expanded="${activeIndex === index}"${activeIndex === index ? ' aria-controls="academic-warning-form"' : ''}`,disabled})}
        ${action('ignore-warning','忽略',{extra:`data-index="${index}" aria-describedby="academic-warning-${index}"`,disabled})}
      </div></div>
      ${activeIndex === index ? warningSupplementMarkup(index, review.input, disabled) : ''}
    </li>`).join('')}</ul>` : ''}
    ${ignored.length ? `<details id="academic-ignored-warnings" class="academic-disclosure academic-ignored-warnings"${review.ignoredOpen ? ' open' : ''}>
      <summary>已忽略 ${ignored.length} 项 ${icon('down')}</summary>
      <ul class="academic-warning-list">${ignored.map(({text,index}) => `<li data-warning-index="${index}"><div class="academic-warning-line">
        <p id="academic-warning-${index}">${escapeHtml(text)}</p>
        ${action('restore-warning','撤销忽略',{extra:`data-index="${index}" aria-describedby="academic-warning-${index}"`,disabled})}
      </div></li>`).join('')}</ul>
    </details>` : ''}
  </details>`;
}

function candidateMarkup(section, title, sectionId, busy, stage, review, renderCitations, split) {
  const available = !!section.candidate?.trim();
  if (!available && !section.error && !section.generating) return '';
  const acceptable = available && section.candidateComplete && !section.candidateStale && !busy && !section.generating;
  return `<div class="academic-candidate paper-draft-card" id="academic-candidate" data-paper-section="${escapeHtml(sectionId)}">
      <header class="paper-draft-heading"><span class="paper-draft-kicker">论文初稿</span><span class="paper-draft-state">${section.generating ? '正在撰写' : section.candidateStale ? '待更新' : '待采纳'}</span></header>
      ${available ? manuscriptMarkup(section.candidate,title,renderCitations,split) : ''}
      <div class="academic-candidate-review">
      ${section.candidateStale ? '<p class="academic-candidate-note">资料或正文已更新，请重新生成本章草稿。</p>' : ''}
      ${section.generating ? `<p class="academic-candidate-note" role="status">${escapeHtml(stage || '正在写作…')}</p>` : ''}
      ${section.error ? `<p class="academic-error" role="alert">${escapeHtml(section.error)}</p>` : ''}
      ${candidateWarningsMarkup(section.candidateWarnings, review, !acceptable)}
      ${available && section.text?.trim() && section.text !== section.candidate ? `<details class="academic-disclosure"><summary>对照当前正文 ${icon('down')}</summary>${renderCitations(section.text)}</details>` : ''}
      <div class="academic-candidate-actions">
        ${available && !section.candidateComplete && !section.candidateStale && !busy ? action('continue', '继续生成') : ''}
        ${available ? action('accept', '采纳到正文', {className:'academic-button is-primary', disabled:!acceptable}) : ''}
      </div>
      </div>
    </div>`;
}

export function academicSectionEvidenceMarkup(section, sectionId, sources) {
  if (!writingCitations(section.text).length && !paragraphSupplements(section.text).length) return '';
  return `<details id="academic-section-evidence-preview" class="academic-disclosure academic-section-evidence-preview">
    <summary>查看缺项和引用 ${icon('down')}</summary>
    <div class="paper-draft-body">${paragraphDraftMarkup(section.text,sectionId,citationRenderer(sources),{scope:'section',revision:section.revision})}</div>
  </details>`;
}

function sectionHistoryMarkup(section, sectionId, busy) {
  return (section.history || []).slice().reverse().map(version => `<div class="academic-history-row">
    <details>
      <summary>${escapeHtml(version.reason || '已保存版本')} <time>${escapeHtml(dateLabel(version.createdAt))}</time></summary>
      <pre>${escapeHtml(version.text || '（空白章节）')}</pre>
    </details>
    ${action('restore','恢复',{extra:`data-id="${escapeHtml(version.id)}" data-section="${escapeHtml(sectionId)}"`,disabled:busy})}
  </div>`).join('');
}

function textMarkup(section, title, busy, sectionId, paragraphReview, paragraphSources, sources, includeHistory = true) {
  const status = section.stale ? '待同步' : section.status === 'confirmed' ? '已确认' : '正文自动保存';
  return `<div class="academic-text-content">
    <label class="academic-sr-only" for="academic-section-text">${escapeHtml(title)}正文</label>
    <textarea id="academic-section-text" data-section="${escapeHtml(sectionId)}" maxlength="100000" spellcheck="false" placeholder="可直接填写正文，或从写作对话采纳初稿。"${busy ? ' readonly' : ''}>${escapeHtml(section.text)}</textarea>
    <div class="academic-text-actions"><span class="academic-help" role="status">${status}</span>${busy ? action('stop','停止') : action('confirm','确认本章',{glyph:'check',extra:`data-section="${escapeHtml(sectionId)}"`})}</div>
    <div id="academic-section-evidence">${academicSectionEvidenceMarkup(section,sectionId,sources)}</div>
    ${paragraphReviewMarkup(paragraphReview,paragraphSources,busy)}
    ${includeHistory && section.history?.length ? `<details class="academic-disclosure academic-history"><summary>章节版本 ${icon('down')}</summary>
      ${sectionHistoryMarkup(section,sectionId,busy)}
    </details>` : ''}
  </div>`;
}

function sectionChangeMarkup(change, heading) {
  const diff = academicTextDiff(change.before,change.after).map(({type,text}) => {
    const content = escapeHtml(text);
    if (type === 'delete') return `<del>${content}</del>`;
    if (type === 'insert') return `<ins>${content}</ins>`;
    return content;
  }).join('');
  return `<section class="academic-change-comparison">
    <header class="academic-change-heading">
      <h4>${heading}</h4>
      <span>${escapeHtml(change.label)}</span>
      ${change.createdAt ? `<time datetime="${escapeHtml(change.createdAt)}">${escapeHtml(dateLabel(change.createdAt))}</time>` : ''}
    </header>
    <div class="academic-change-text">${diff}</div>
  </section>`;
}

function paperChangesMarkup(paper, sectionId) {
  const {pending,applied} = academicSectionChanges(paper,sectionId);
  if (!pending && !applied) return '<p class="academic-paper-panel-empty">本章暂无可对照的 AI 修改。</p>';
  return `<div class="academic-change-legend" aria-label="对照标记"><del>删除</del><ins>新增</ins></div>
    ${pending ? sectionChangeMarkup(pending,'待采纳') : ''}
    ${applied ? sectionChangeMarkup(applied,'最近一次 AI 修改') : ''}`;
}

function paperPreviewLanguages(preview, hasText, busy) {
  const languageButton = (language, id) => {
    const original = language === preview.sourceLanguage;
    const needsTranslation = !original && !preview.translation?.text;
    const translating = preview.translating && !original;
    return action('paper-preview-language',language,{
      className:'academic-paper-preview-language',
      disabled:!hasText || (busy && !preview.translating && needsTranslation),
      extra:`id="academic-paper-preview-${id}" data-language="${language}" aria-pressed="${preview.language === language}"${id === 'en' ? ' lang="en"' : ''}${translating ? ' aria-disabled="true"' : ''}${needsTranslation ? ' title="用当前模型翻译本章"' : ''}`,
    });
  };
  return `<div class="academic-paper-preview-languages" role="group" aria-label="初稿预览语言">
    ${languageButton('中文','zh')}${languageButton('English','en')}
  </div>`;
}

function paperPanelMarkup({paper, panel, busy, paragraphReview, paragraphSources}) {
  const {sectionId, editing, preview} = panel;
  const section = paper.sections[sectionId];
  const title = sectionTitle(sectionId,paper);
  const tab = panel.tab === 'versions' || panel.tab === 'changes' ? panel.tab : 'draft';
  const hasText = !!section.text.trim();
  const translation = preview?.translation;
  const translated = translation?.selected && translation.text;
  const previewLang = (translated ? translation.targetLanguage : preview?.sourceLanguage) === 'English' ? 'en' : 'zh-CN';
  const status = section.stale ? '待同步' : section.status === 'confirmed' ? '已确认' : hasText ? '已保存到论文正文' : '待撰写';
  const tabButton = (id, label, glyph) => action('paper-panel-tab', label, {
    className:'academic-paper-panel-tab', glyph,
    extra:`id="academic-paper-panel-${id}-tab" data-tab="${id}" role="tab" aria-selected="${tab === id}" aria-controls="academic-paper-panel-${id}"${tab === id ? '' : ' tabindex="-1"'}`,
  });
  const draftBody = () => editing ? textMarkup(section,title,busy,sectionId,paragraphReview,paragraphSources,paper.sources,false) : `
    ${preview?.translating ? `<div class="academic-paper-translation-status"><p role="status">正在翻译当前章节…</p>${action('stop','停止翻译',{className:'academic-link'})}</div>`
      : translation?.error ? `<p class="academic-paper-translation-status academic-error" role="alert">${escapeHtml(translation.error)}</p>`
      : translated ? '<p class="academic-paper-translation-status">AI 翻译预览</p>' : ''}
    <article class="paper-manuscript academic-paper-panel-sheet" aria-labelledby="academic-paper-panel-document-title">
      <h3 id="academic-paper-panel-document-title" class="paper-manuscript-title">${escapeHtml(paper.title || paper.topic || '未命名论文')}</h3>
      <h4 class="academic-paper-panel-section-title">${escapeHtml(title)}</h4>
      ${hasText ? `<div class="paper-draft-body" lang="${previewLang}">${paragraphDraftMarkup(translated || section.text,sectionId,
        citationRenderer(paper.sources),{scope:'section',revision:section.revision,compactMarkers:true,readOnly:!!translated})}</div>`
        : '<p class="academic-paper-panel-empty">本章尚无正文。</p>'}
    </article>
    <div id="academic-paragraph-requirement-popover" class="academic-paragraph-requirement-popover" popover="manual" role="group" aria-label="缺项说明" hidden>
      <p id="academic-paragraph-requirement-text"></p>
      ${action('review-paragraph-requirement','补写此处',{className:'academic-link',extra:'id="academic-paragraph-requirement-review"',disabled:busy})}
    </div>
    ${translated ? '' : `${paragraphReviewMarkup(paragraphReview,paragraphSources,busy)}
    <div class="academic-paper-panel-foot"><span role="status">${hasText && !section.stale ? icon('check') : ''}${status}</span>
      ${hasText && section.status !== 'confirmed' ? action('confirm','确认本章',{className:'academic-link',extra:`data-section="${escapeHtml(sectionId)}"`,disabled:busy}) : ''}
    </div>`}`;
  const editorClass = tab === 'draft' && editing ? ' is-editing' : '';
  return `<aside id="academic-paper-panel" class="academic-paper-panel${editorClass}" aria-label="论文预览">
    <header class="academic-paper-panel-head">
      <div class="academic-paper-panel-tabs" role="tablist" aria-label="论文标签页">
        ${tabButton('draft','论文初稿','document')}${tabButton('changes','修改对照')}${tabButton('versions','章节版本')}
      </div>
      ${action('toggle-paper-panel',icon('close'),{className:'academic-square academic-paper-panel-close',extra:'aria-label="收起论文预览" title="收起论文预览"'})}
    </header>
    <nav class="academic-paper-panel-chapters" aria-label="预览章节">${writingSections(paper).map(({id}) =>
      action('paper-panel-section',escapeHtml(sectionTitle(id,paper)),{
        className:'academic-paper-panel-chapter',extra:`data-section="${escapeHtml(id)}" aria-pressed="${id === sectionId}"`,
      })).join('')}</nav>
    <div id="academic-paper-panel-body" class="academic-paper-panel-body">
      <section id="academic-paper-panel-draft" class="academic-paper-panel-draft${editorClass}" role="tabpanel" aria-labelledby="academic-paper-panel-draft-tab"${tab === 'draft' ? '' : ' hidden'}>
        ${tab === 'draft' ? `<div class="academic-paper-panel-edit-actions">
          ${preview ? paperPreviewLanguages(preview,hasText,busy) : ''}
          ${action('paper-panel-edit',editing ? '返回预览' : '编辑正文',{className:'academic-link',glyph:editing ? 'left' : 'write',disabled:busy && !editing})}
        </div>${draftBody()}` : ''}
      </section>
      <section id="academic-paper-panel-changes" class="academic-paper-panel-changes" role="tabpanel" aria-labelledby="academic-paper-panel-changes-tab"${tab === 'changes' ? ' tabindex="0"' : ' hidden'}>
        ${tab === 'changes' ? paperChangesMarkup(paper,sectionId) : ''}
      </section>
      <section id="academic-paper-panel-versions" class="academic-paper-panel-versions" role="tabpanel" aria-labelledby="academic-paper-panel-versions-tab"${tab === 'versions' ? '' : ' hidden'}>
        ${tab === 'versions' ? `<h3>${escapeHtml(title)}的版本</h3>${hasText ? `<p class="academic-paper-panel-current-version">${icon('check')}当前正文</p>` : ''}${sectionHistoryMarkup(section,sectionId,busy) || '<p class="academic-paper-panel-empty">本章暂无历史版本。</p>'}` : ''}
      </section>
    </div>
  </aside>`;
}

function attachmentTrayMarkup(attachments, busy) {
  if (!attachments.length) return '';
  return `<div id="academic-attachment-tray" aria-label="论文附件" role="region" aria-live="polite">
    <ul class="attachment-list"${attachments.length > 1 ? ' tabindex="0" aria-label="论文附件列表"' : ''}>
    ${attachments.map(({id,filename,status,error}) => {
      const variant = status === 'parsing' || status === 'error' ? status : 'ready';
      const state = variant === 'parsing' ? '正在解析…' : variant === 'error' ? `解析失败${error ? ` · ${error}` : ''}` : '已解析';
      return `<li class="attachment-card attachment-${variant}">
        <div class="academic-attachment-content" title="${escapeHtml(filename)}">
          ${attachmentFileIcon(filename)}
          <span class="attachment-info"><span class="attachment-name">${escapeHtml(filename)}</span><span class="attachment-status" title="${escapeHtml(state)}">${escapeHtml(state)}</span></span>
        </div>
        ${action('remove-attachment',icon('close'),{className:'attachment-remove',extra:`data-id="${escapeHtml(id)}" aria-label="移除附件 ${escapeHtml(filename)}" title="移除附件"`,disabled:busy})}
      </li>`;
    }).join('')}
    </ul>
  </div>`;
}

function composerMarkup(title, input, busy, modelLabel, reasoningMarkup, contextMarkup, attachments, directEditAllowed) {
  return `<div class="conversation-composer academic-composer-wrap">
    <form class="composer live-composer academic-composer" id="academic-chat-form">
      ${attachmentTrayMarkup(attachments, busy)}
      <textarea id="academic-instruction" name="instruction" aria-label="给 AI 写作助手发送消息" title="当前协作章节 · ${escapeHtml(title)}" rows="1" maxlength="12000" placeholder="补充材料，或说明想修改什么…"${busy ? ' disabled' : ''}>${escapeHtml(input)}</textarea>
      <div class="composer-bottom">
        ${action('attach', icon('plus'), {className:'attachment-plus-button', extra:'aria-label="添加论文资料" title="添加论文资料"',disabled:busy})}
        ${desktopAccessButtonMarkup()}
        <span class="academic-direct-edit">
          ${action('toggle-direct-edit',desktopAccessAvailable()?'正文编辑':'',{className:'academic-direct-edit-toggle',glyph:desktopAccessAvailable()?'write':directEditAllowed ? 'shieldChecked' : 'shield',
            extra:`id="academic-direct-edit-toggle" aria-label="${desktopAccessAvailable()?'允许直接编辑当前论文正文':'允许完全访问'}" aria-pressed="${directEditAllowed}" aria-describedby="academic-direct-edit-description"`})}
          <span id="academic-direct-edit-description" class="academic-direct-edit-tooltip" role="tooltip">
            <strong>${directEditAllowed ? '已允许直接修改' : '修改前需采纳'}</strong>
            <span>${directEditAllowed ? '明确的修改指令会自动写入当前论文，可从章节版本恢复。' : 'AI 会先给出修订建议。点击可允许 AI 按明确指令直接修改正文。'}</span>
          </span>
        </span>
        <div class="model-control"><button type="button" class="composer-picker-trigger model-picker-trigger" id="model-picker-button" data-action="choose-model" aria-label="选择对话模型" aria-haspopup="menu" aria-expanded="false" title="${escapeHtml(modelLabel)}"${busy ? ' disabled' : ''}><span class="composer-picker-label">${escapeHtml(modelLabel)}</span>${icon('down')}</button></div>
        <span id="academic-reasoning-control">${reasoningMarkup}</span>
        ${contextMarkup}
        ${busy ? action('stop','<span></span>',{className:'stop-button',extra:'aria-label="停止生成" title="停止生成"'}) : `<button id="academic-send" type="submit" class="send-button" aria-label="发送消息" title="Enter 发送，Shift + Enter 换行"${input.trim() ? '' : ' disabled'}>${icon('up')}</button>`}
      </div>
    </form>
  </div>`;
}

function ideaEditMarkup(index, idea, {values = {}, error = ''}, busy) {
  const fields = {...idea, ...values};
  const field = (name, label, rows) => {
    const attributes = `id="academic-edit-idea-${name}" name="${name}" maxlength="${ACADEMIC_IDEA_FIELDS[name]}" required${busy ? ' disabled' : ''}`;
    const value = escapeHtml(fields[name]);
    const control = rows ? `<textarea ${attributes} rows="${rows}">${value}</textarea>` : `<input ${attributes} type="text" value="${value}">`;
    return `<label><span>${label}</span>${control}</label>`;
  };
  return `<form id="academic-edit-idea-form" class="academic-idea-editor" data-idea-index="${index}"${error ? ' aria-describedby="academic-idea-edit-error"' : ''}>
    ${field('title','研究方向名称')}
    ${field('question','研究问题',4)}
    ${field('evidence','所需资料或数据',3)}
    ${field('method','验证方法',3)}
    ${error ? `<p class="academic-idea-edit-error" id="academic-idea-edit-error" role="alert">${escapeHtml(error)}</p>` : ''}
    <div class="academic-idea-editor-actions">
      ${action('cancel-idea-edit','取消',{extra:`data-idea-index="${index}"`,disabled:busy})}
      <button type="submit" class="academic-button is-primary"${busy ? ' disabled' : ''}>保存</button>
    </div>
  </form>`;
}

function ideaOptionsMarkup(draft, {busy, optionsCurrent, activeIdeaIndex, editing, refreshing}) {
  const disabled = busy || !optionsCurrent || Boolean(editing);
  return `<section class="academic-idea-part academic-idea-picker" aria-labelledby="academic-idea-options-title">
    <div class="academic-idea-picker-head">
      <h4 id="academic-idea-options-title">可选研究方向</h4>
      ${action(refreshing ? 'stop' : 'refresh-ideas',refreshing ? '停止生成' : '换一批 Idea',{
        className:'academic-button academic-idea-refresh',extra:'id="academic-idea-refresh"',
        glyph:refreshing ? 'stop' : 'refresh',disabled:!refreshing && (busy || Boolean(editing)),
      })}
    </div>
    ${draft.ideas?.length ? `<div class="academic-idea-options">${draft.ideas.map((idea, index) => {
      const {title,question,evidence,method} = idea;
      const id = `academic-idea-option-${index}`;
      const active = index === activeIdeaIndex;
      const editingThis = editing?.index === index;
      const name = escapeHtml(title);
      return `<article class="academic-idea-option${active ? ' is-active' : ''}" aria-labelledby="${id}">
        <header>
          <h5 id="${id}"${active ? ' aria-current="true"' : ''}>${name}</h5>
          ${editingThis ? '' : action('edit-idea','编辑',{className:'academic-button academic-idea-edit',extra:`data-idea-index="${index}" aria-label="编辑研究方向 ${name}"`,disabled})}
        </header>
        ${editingThis ? ideaEditMarkup(index,idea,editing,busy) : `<dl class="academic-idea-question"><dt>研究问题</dt><dd>${escapeHtml(question)}</dd></dl>
        <div class="academic-idea-option-actions">
          <details class="academic-idea-details">
            <summary>资料与验证方法 ${icon('down')}</summary>
            <dl><div><dt>所需资料或数据</dt><dd>${escapeHtml(evidence)}</dd></div>
              <div><dt>验证方法</dt><dd>${escapeHtml(method)}</dd></div></dl>
          </details>
          ${action('generate-idea-direction','选择',{className:'academic-button is-primary academic-idea-choose',disabled,extra:`data-idea-index="${index}" aria-label="选择 ${name} 并起草"`})}
        </div>`}
      </article>`;
    }).join('')}</div>` : ''}
  </section>`;
}

export function ideaAdoptionReviewMarkup(paper, chapters) {
  const firstComparison = chapters.find(({currentText}) => currentText.trim())?.id;
  return `<form id="academic-idea-adopt-form" class="academic-idea-adopt-form">
    <fieldset class="academic-idea-adopt-chapters"><legend class="academic-sr-only">要采纳的章节</legend>
      ${chapters.map(({id,text,currentText}) => {
        const existing = Boolean(currentText.trim());
        return `<div class="academic-idea-adopt-chapter">
          <label class="academic-idea-adopt-choice"><input type="checkbox" name="sectionId" value="${escapeHtml(id)}"${existing ? '' : ' checked'}>
            <strong>${escapeHtml(sectionTitle(id,paper))}</strong><small>${existing ? '替换当前正文' : '填入空白章节'}</small>
          </label>
          <details class="academic-idea-adopt-details"${firstComparison === id ? ' open' : ''}>
            <summary>${existing ? '对照正文与初稿' : '查看本章初稿'} ${icon('down')}</summary>
            <div class="academic-idea-adopt-texts${existing ? ' has-current' : ''}">
              ${existing ? `<section><h3>当前正文</h3><pre tabindex="0" aria-label="当前正文">${escapeHtml(currentText)}</pre></section>` : ''}
              <section><h3>新初稿</h3><pre tabindex="0" aria-label="新初稿">${escapeHtml(text)}</pre></section>
            </div>
          </details>
        </div>`;
      }).join('')}
    </fieldset>
    <div class="modal-footer academic-idea-adopt-actions">
      ${action('cancel-idea-adopt','取消',{className:'secondary-button'})}
      <button type="submit" class="primary-button"${chapters.some(({currentText}) => !currentText.trim()) ? '' : ' disabled'}>确认采纳</button>
    </div>
  </form>`;
}

const IDEA_CHAPTER_STATUS = {pending:'待生成',writing:'生成中',ready:'已完成',missing:'待补资料'};

function ideaProgressMarkup(paper, progress, noResults) {
  const processed = progress.filter(({status}) => status === 'ready' || status === 'missing').length;
  return `<div class="academic-idea-progress" data-academic-idea-progress>
    <p role="status">已处理 ${processed}/${progress.length} 章</p>
    <ul aria-label="逐章生成进度">${progress.map(({id,status}) => {
      const label = status === 'missing' && noResults && ['results','discussion','conclusion'].includes(id) ? '待补数据' : IDEA_CHAPTER_STATUS[status];
      return `<li data-section="${escapeHtml(id)}" data-status="${escapeHtml(status)}"${status === 'writing' ? ' aria-current="step"' : ''}>
        <span>${escapeHtml(sectionTitle(id,paper))}</span><small>${escapeHtml(label)}</small>
      </li>`;
    }).join('')}</ul>
  </div>`;
}

function ideaPreviewMarkup(paper, {draft, generating, planning, current, progress, canResume = false, adoptionOptions = [], optionsCurrent = current, activeIdeaIndex = draft?.draftIdeaIndex, editing, refreshing}, busy, paragraphReview, paragraphSources, renderCitations) {
  const incomplete = draft?.incomplete === true;
  const status = generating ? '正在生成' : incomplete && current ? '未完成' : draft?.adopted ? '已采纳' : current ? planning ? '待选择' : '待确认' : draft ? '资料已更新' : '';
  const noResults = !paper.brief.results.trim();
  const showAdopt = draft && !draft.planning && !draft.adopted && current && (!incomplete || adoptionOptions.length > 0);
  const showFooter = generating ? !(refreshing && draft) : showAdopt || canResume;
  const requiresReview = adoptionOptions.some(({currentText}) => currentText.trim());
  const chapters = incomplete ? draft.chapters.filter(({id}) => draft.completedChapterIds?.includes(id)) : draft?.chapters;
  const heading = planning ? '研究方向' : 'AI 生成初稿';
  const directionsHeading = !draft?.planning && draft?.ideas?.length && draft.draftIdeaIndex === null ? '上次初稿的研究思路' : '研究思路与方法建议';
  return `<section id="academic-idea-preview" class="academic-idea-preview" aria-labelledby="academic-idea-title" tabindex="-1">
    <header class="academic-idea-preview-head">
      <h3 id="academic-idea-title">${icon('sparkle')}${heading}</h3>
      ${status ? `<span class="academic-state${status === '已采纳' ? ' is-saved' : ''}">${status}</span>` : ''}
      ${action('close-idea',icon('close'),{className:'academic-square academic-idea-close',extra:`aria-label="关闭${planning ? '研究方向' : '初稿预览'}"`})}
    </header>
    ${!planning && !refreshing && progress?.length ? ideaProgressMarkup(paper,progress,noResults) : ''}
    <div class="academic-idea-content" aria-busy="${generating}">
      ${draft ? `${!current && !generating ? `<p class="academic-idea-guidance">${optionsCurrent ? '论文资料已更新，请按所选方向重新起草。' : '论文资料已更新，请重新生成研究方向和初稿。'}</p>` : ''}
        ${ideaOptionsMarkup(draft,{busy,optionsCurrent,activeIdeaIndex,editing,refreshing})}
        ${draft.directions ? `<section class="academic-idea-part"><h4>${directionsHeading}</h4><div class="paper-draft-body">${renderChatMarkdown(draft.directions,undefined,undefined,{previews:false})}</div></section>` : ''}
        ${chapters.map(({id,text,guidance}) => `<section class="academic-idea-part">
          <h4>${escapeHtml(sectionTitle(id,paper))}${!text ? `<span class="academic-state">${noResults && ['results','discussion','conclusion'].includes(id) ? '待补数据' : '待补资料'}</span>` : ''}</h4>
          ${text ? `<div class="paper-draft-body">${current && !draft.adopted && !draft.adoptedSectionIds?.includes(id) ? paragraphDraftMarkup(text,id,renderCitations) : renderCitations(text)}</div>` : ''}
          ${paragraphReview?.sectionId === id ? paragraphReviewMarkup(paragraphReview,paragraphSources,busy) : ''}
          ${guidance ? `<div class="academic-idea-guidance academic-idea-supplement"><strong>需补充内容</strong><p>${escapeHtml(guidance)}</p></div>` : ''}
        </section>`).join('')}` : generating ? `<p class="academic-idea-guidance">${planning ? '正在根据题目比较研究方向。' : '正在根据当前论文资料撰写初稿。'}</p>` : '<p class="academic-idea-guidance">可在论文资料中重新生成 Idea 初稿。</p>'}
    </div>
    ${showFooter ? `<footer class="academic-idea-footer">
      ${generating ? action('stop','停止生成') : `
        ${showAdopt ? `<small>${adoptionOptions.length ? requiresReview ? '先对照正文，再勾选要采纳的章节。' : '采纳后写入空白章节。' : '当前没有可采纳的新正文。'}</small>
          ${action('adopt-idea','采纳初稿',{className:canResume ? 'academic-button' : 'academic-button is-primary',glyph:'check',disabled:busy || !adoptionOptions.length || Boolean(editing)})}` : ''}
        ${canResume ? action('resume-idea','继续生成剩余章节',{className:'academic-button is-primary',disabled:busy || Boolean(editing)}) : ''}`}
    </footer>` : ''}
  </section>`;
}

function adoptedChaptersMarkup(paper) {
  const ids = paper.academic.ideaDraft?.adoptedSectionIds;
  if (!ids?.length) return '';
  const names = writingSections(paper).filter(({id}) => ids.includes(id)).map(({id}) => sectionTitle(id,paper));
  if (!names.length) return '';
  return `<div class="academic-writing-chat-marker">${icon('check')}<span>已采纳${escapeHtml(names.join('、'))}</span></div>`;
}

function writingPaneMarkup({paper, sectionId, drawerOpen, mode, messages, input, busy, stage, modelLabel, reasoningMarkup, contextMarkup, review, attachments, ideaPreview, paragraphReview, paragraphSources, paperPanel, directEditAllowed, pendingReply}) {
  const section = paper.sections[sectionId] || {};
  const renderCitations = citationRenderer(ideaPreview ? [...paper.sources,...(ideaPreview.draft?.supplementalSources || [])] : paper.sources);
  const title = sectionTitle(sectionId,paper);
  const chapterLabel = escapeHtml(title);
  const waiting = !hasSectionPlan(paper) && ['results','discussion','conclusion'].includes(sectionId) && !paper.brief?.results?.trim();
  const empty = !messages.length && !section.candidate && !section.generating && !section.error && !busy;
  const composer = mode === 'chat' && !ideaPreview ? composerMarkup(title,input,busy,modelLabel,reasoningMarkup,contextMarkup,attachments,directEditAllowed) : '';
  const waitingMarkup = waiting ? '<p class="academic-await-data"><span class="academic-state">待补数据</span> 保存实验结果后自动补写。</p>' : '';
  let content;
  if (ideaPreview) {
    content = ideaPreviewMarkup(paper,ideaPreview,busy,paragraphReview,paragraphSources,renderCitations);
  } else if (mode === 'text') {
    content = textMarkup(section,title,busy,sectionId,paragraphReview,paragraphSources,paper.sources);
  } else {
    const candidateCard = candidateMarkup(section,title,sectionId,busy,stage,review,renderCitations,paperPanel);
    const pendingMessage = pendingReply && messages.find(message => message.id === pendingReply.id);
    const history = pendingMessage ? messages.filter(message => message !== pendingMessage) : messages;
    const liveReply = pendingReply ? assistantMessage(`<div id="academic-live-reply">${pendingReply.text.trim()
      ? academicChatReplyMarkup(pendingReply.text)
      : `<p class="reply-status" role="status">${escapeHtml(pendingReply.stage)}</p>`}</div>`+
      desktopToolMarkup(pendingMessage?.desktopTools,'artifacts'),desktopToolMarkup(pendingMessage?.desktopTools,'timeline'),true) : '';
    content = `<div class="conversation-scroll academic-chat-scroll" id="academic-chat-scroll" role="region" aria-label="${chapterLabel}写作对话" tabindex="0">
      ${empty ? '' : `<div class="conversation-inner">${waitingMarkup}${conversationMarkup(history,section,candidateCard,title,sectionId,renderCitations,paperPanel)}${liveReply}</div>`}
    </div>${composer}`;
  }
  return `<section class="academic-pane${mode === 'text' ? ' is-text' : ''}${paperPanel ? ' has-paper-panel' : ''}" aria-label="论文协作">
    ${paperPanel ? adoptedChaptersMarkup(paper) : ''}
    ${paperTaskMarkup(paper,'section:'+sectionId)}
    ${paragraphReview?.sectionId===sectionId?'':paperTaskMarkup(paper,'paragraph:'+sectionId)}
    ${ideaPreview?paperTaskMarkup(paper,'idea'):''}
    ${content}
  </section>`;
}

function paperPickerMarkup(paper, papers) {
  const title = escapeHtml(paper.title || paper.topic || '未命名论文');
  const entries = [paper,...recentAcademicPapers(papers).filter(item => item.id !== paper.id)];
  return `<details class="academic-topbar-paper-picker" id="academic-topbar-paper-picker">
    <summary id="academic-paper-picker-trigger" aria-label="切换论文：${title}" aria-controls="academic-topbar-paper-menu" title="${title}">
      <h1 class="academic-topbar-title">${title}</h1>${icon('down')}
    </summary>
    <ul class="academic-topbar-paper-menu" id="academic-topbar-paper-menu" aria-label="已创建的学术论文">
      ${entries.map(item => {
        const id = escapeHtml(item.id), active = item.id === paper.id;
        const name = escapeHtml(item.title || item.topic || '未命名论文');
        const journal = escapeHtml(item.academic?.template?.name || item.journal || '通用模板');
        return `<li>${action('open',
          `<span><strong>${name}</strong><small>${journal}</small></span>${active ? icon('check') : ''}`,
          {className:'academic-topbar-paper-option',extra:`id="academic-paper-picker-option-${id}" data-id="${id}"${active ? ' aria-current="page"' : ''}`})}</li>`;
      }).join('')}
    </ul>
  </details>`;
}

const NATURE_SKILL_TASKS = {
  'nature-writing':'章节起草',
  'nature-polishing':'润色与改写',
  'nature-reviewer':'AI 审读',
};

function natureSkillsMarkup() {
  const {repo,stars,starsCheckedAt,commit,url} = ACADEMIC_NATURE_SOURCE;
  return `<details class="academic-nature-skills" data-academic-nature-skills>
    <summary class="academic-topbar-menu-item"><span>Nature 写作 Skill</span><small>自动应用</small>${icon('down')}</summary>
    <div class="academic-nature-skills-source">
      <a href="${safeLink(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(repo)}</a>
      <small>${stars.toLocaleString('zh-CN')} GitHub Stars · <time datetime="${escapeHtml(starsCheckedAt)}">${escapeHtml(starsCheckedAt)}</time> 核验</small>
      <small>固定版本 <code title="${escapeHtml(commit)}">${escapeHtml(commit.slice(0,8))}</code></small>
    </div>
    <ul class="academic-nature-skills-list">${ACADEMIC_NATURE_SKILLS.map(({id,name,purpose,url:skillUrl}) => `<li>
      <strong>${escapeHtml(NATURE_SKILL_TASKS[id])}</strong>
      <a href="${safeLink(skillUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(name)}">${escapeHtml(id)}</a>
      <small>${escapeHtml(purpose)}</small>
    </li>`).join('')}</ul>
  </details>`;
}

export function academicTopbarMarkup({paper, papers = [], busy = false, ideaGenerating = false, planning = paper?.academic?.ideaDraft?.planning, workspaceTab = 'collaboration', drawerOpen = false, panelOpen = false, sectionId} = {}) {
  if (!paper) return '';
  const template = paper.academic?.template;
  const guideUrl = safeLink(template?.guideUrl);
  const adaptive = hasSectionPlan(paper);
  const hasIdeaPreview = !adaptive && (!!paper.academic.ideaDraft || ideaGenerating);
  const collaboration = workspaceTab === 'collaboration';
  const workspaceButton = (tab, name, glyph) => action('workspace-tab', `<span>${name}</span>`, {
    className:'thesis-button',glyph,extra:`data-tab="${tab}" aria-current="${tab === workspaceTab ? 'page' : 'false'}"`,
  });
  return `<header class="academic-project-header thesis-header">
    <div class="thesis-title-group">
      ${action('back', icon('left'), {className:'thesis-tool',extra:'aria-label="返回最近的学术论文" title="返回最近的学术论文"'})}
      ${paperPickerMarkup(paper,papers)}
    </div>
    <nav class="thesis-tabs" aria-label="学术论文页面">
      ${workspaceButton('collaboration','论文协作','chat')}
      ${workspaceButton('manuscript','论文文稿','document')}
    </nav>
    <div class="thesis-header-actions">
    ${action('toggle-drawer', icon('panel'), {className:'thesis-tool',extra:`aria-label="论文资料" title="论文资料" aria-expanded="${drawerOpen}" aria-controls="academic-drawer-body"`})}
    <details class="academic-topbar-menu">
      <summary class="thesis-tool" aria-label="论文工具" title="论文工具">${icon('folder')}</summary>
      <div class="academic-topbar-menu-body">
        <div class="academic-topbar-journal"><span>目标期刊</span><strong>${escapeHtml(template?.name || paper.journal || '通用模板')}</strong><small>${escapeHtml(template?.articleType || '研究论文')}</small></div>
        ${collaboration ? `<label class="academic-section-picker">协作章节<select id="academic-chat-section" ${busy ? 'disabled' : ''}>${writingSections(paper).map(({id}) => optionMarkup(id,sectionTitle(id,paper),sectionId)).join('')}</select></label>
          ${action('toggle-paper-panel',panelOpen ? '收起对照初稿' : '对照章节初稿',{className:'academic-topbar-menu-item',glyph:'panel',extra:`id="academic-paper-panel-toggle" aria-expanded="${panelOpen}" aria-controls="academic-paper-panel"`})}` : ''}
        ${hasIdeaPreview
          ? action('show-idea',planning ? '查看研究方向' : '查看初稿',{className:'academic-topbar-menu-item',glyph:'document'})
          : adaptive || paper.academic.quickDraft?.checkpoint?.complete ? ''
            : action('generate','生成初稿',{className:'academic-topbar-menu-item',glyph:'write',disabled:busy})}
        ${!adaptive && !hasIdeaPreview ? action('plan-idea','先看研究方向',{className:'academic-topbar-menu-item',glyph:'sparkle',disabled:busy}) : ''}
        ${action('change-journal',paper.journal ? '更换期刊' : '选择期刊',{className:'academic-topbar-menu-item',disabled:busy})}
        ${guideUrl ? `<a class="academic-topbar-menu-item" href="${guideUrl}" rel="noopener noreferrer" target="_blank">投稿指南 ${icon('arrow')}</a>` : ''}
        ${paper.academic.quickDraft ? action('quick-review','一键初稿核对',{className:'academic-topbar-menu-item',glyph:'document'}) : ''}
        ${natureSkillsMarkup()}
        ${action('check','全文检查',{className:'academic-topbar-menu-item',glyph:'check',disabled:busy})}
        ${action('export-template','导出模板',{className:'academic-topbar-menu-item',glyph:'document',disabled:busy})}
        ${action('export-word','导出 Word',{className:'academic-topbar-menu-item',glyph:'download',disabled:busy})}
        ${action('export-pdf','导出 PDF',{className:'academic-topbar-menu-item',glyph:'download',disabled:busy})}
      </div>
    </details>
    </div>
  </header>`;
}

export function academicEditorMarkup({paper, sectionId, manuscript = '', drawerOpen = false, drawerWidth = 360, mode = 'chat', messages = [], input = '', busy = false, stage = '', notice = '', checks = null, dataRows = null, paperDraft = {}, resultsOpen = false, sourceOptions = [], projects = [], modelLabel = '选择模型', reasoningMarkup = '', contextMarkup = '', review = {}, attachments = [], ideaPreview = null, ideaGenerating = false, paragraphReview = null, paragraphSources = [], paperPanel = null, directEditAllowed = false, pendingReply = null} = {}) {
  if (!paper) return '';
  sectionId ??= hasSectionPlan(paper) ? writingSections(paper)[0].id : 'methods';
  const width = Number.isFinite(drawerWidth) ? Math.min(600,Math.max(260,drawerWidth)) : 360;
  const paperWidth = Number.isFinite(paperPanel?.widthPercent) ? Math.min(100,Math.max(0,paperPanel.widthPercent)) : 50.5;
  return `<section class="academic-page academic-editor" aria-label="学术论文写作">
    ${notice || stage ? `<p class="academic-notice" role="status">${escapeHtml(stage || notice)}</p>` : ''}
    ${checks ? `<div class="academic-checks" role="status">${writingChecksMarkup(checks,academicCitationCheckMarkup)}</div>` : ''}
    <div class="academic-layout${drawerOpen ? ' is-open' : ''}${paperPanel ? ' has-paper-panel' : ''}" data-academic-layout style="--academic-drawer-width:${width}px${paperPanel ? `;--academic-paper-panel-width:${paperWidth}%` : ''}">
      ${drawerMarkup({paper,paperDraft,drawerOpen,width,projects,dataRows,resultsOpen,sourceOptions,busy,ideaPreview,ideaGenerating})}
      ${manuscript ? `<div class="academic-document-body">${manuscript}</div>` : writingPaneMarkup({paper,sectionId,mode,messages,input,busy,stage,modelLabel,reasoningMarkup,contextMarkup,review,attachments,ideaPreview,paragraphReview:paperPanel ? null : paragraphReview,paragraphSources,paperPanel,directEditAllowed,pendingReply})}
      ${paperPanel ? `<div class="academic-paper-resize" data-academic-paper-resize role="separator" tabindex="0" aria-label="调整论文初稿宽度" aria-controls="academic-paper-panel" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(paperWidth)}" title="拖动调整论文初稿宽度"></div>` : ''}
      ${paperPanel ? paperPanelMarkup({paper,panel:paperPanel,busy,paragraphReview,paragraphSources}) : ''}
    </div>
  </section>`;
}
