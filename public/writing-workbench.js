import {paperTaskMarkup} from './desktop-activity.js';
import {desktopAccessButtonMarkup} from './desktop-access.js';
import {WRITING_SECTIONS} from './writing-workflow.js';
import {getWritingSectionSkills} from './writing-skills.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const paths = {
  arrow:'<path d="m12 5-7 7 7 7M5 12h14"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  write:'<path d="m16 3 5 5-12 12-6 1 1-6zM14 5l5 5"/>',
  book:'<path d="M12 5v16M3 4h4a5 5 0 0 1 5 3 5 5 0 0 1 5-3h4v15h-4a5 5 0 0 0-5 2 5 5 0 0 0-5-2H3z"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  attach:'<path d="m8 12 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9M6 14l8-8"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  history:'<path d="M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l4 2"/>',
  external:'<path d="M14 3h7v7M21 3 10 14M10 3H3v18h18v-7"/>'
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.write}</svg>`;
const action = (name, label, {className = 'writing-button', extra = '', disabled = false, glyph = ''} = {}) => `<button type="button" class="${className}" data-writing-action="${name}"${disabled ? ' disabled' : ''}${extra ? ' ' + extra : ''}>${glyph ? icon(glyph) : ''}${label}</button>`;
const safeUrl = value => {try {const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : '';} catch {return '';}};
const shortDate = value => {const date = new Date(value);return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(date);};
const sectionLabel = id => WRITING_SECTIONS.find(section => section.id === id)?.label || id;
const statusLabel = section => section?.stale ? '待同步' : section?.status === 'confirmed' ? '已确认' : section?.text?.trim() ? '草稿' : '待起草';
const statusMarkup = section => `<span class="writing-section-status${section?.stale ? ' is-stale' : section?.status === 'confirmed' ? ' is-confirmed' : ''}">${statusLabel(section)}</span>`;
const field = (label, name, value, {type = 'text', placeholder = '', rows, required = false} = {}) => `<label class="writing-field"><span>${label}</span>${rows ? `<textarea id="writing-field-${name}" name="${name}" rows="${rows}" placeholder="${esc(placeholder)}"${required ? ' required' : ''}>${esc(value)}</textarea>` : `<input id="writing-field-${name}" type="${type}" name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}"${required ? ' required' : ''}${type === 'number' ? ' min="100" max="100000" step="100"' : ''}>`}</label>`;
const projectSelect = (projects = [], selected = '') => `<label class="writing-field"><span>关联课题</span><select id="writing-field-projectId" name="projectId"><option value="">暂不关联</option>${projects.filter(project => !project.deleted).map(project => `<option value="${esc(project.id)}"${selected === project.id ? ' selected' : ''}>${esc(project.name || project.title)}</option>`).join('')}</select></label>`;
const languageSelect = (language = '中文') => `<label class="writing-field"><span>写作语言</span><select id="writing-field-language" name="language">${['中文', 'English'].map(item => `<option value="${item}"${item === language ? ' selected' : ''}>${item === 'English' ? '英文' : '中文'}</option>`).join('')}</select></label>`;

function listMarkup({papers, projects, notice}) {
  const recent = papers.filter(paper => !paper.deleted).slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return `<section class="writing-workbench writing-home" aria-label="论文工作台">
    <header class="writing-home-heading"><span class="writing-eyebrow">RESEARCH WRITING</span><h1>论文工作台</h1><p>从研究材料出发，逐章写好一篇论文。</p></header>
    ${notice ? `<p class="writing-notice" role="status">${esc(notice)}</p>` : ''}
    <form id="writing-create-form" class="writing-create-form">
      <label class="writing-topic-label" for="writing-new-topic">开始一篇论文</label>
      <div class="writing-topic-row"><input id="writing-new-topic" name="topic" required maxlength="500" placeholder="输入研究主题或暂定题目" autocomplete="off"><button type="submit" class="writing-button is-primary">${icon('plus')}新建论文</button></div>
      <details class="writing-create-options"><summary>关联课题与语言 ${icon('down')}</summary><div class="writing-form-grid">${projectSelect(projects)}${languageSelect()}</div></details>
    </form>
    <p class="writing-workflow-hint">建议顺序：方法与结果 → 引言 → 讨论与结论 → 摘要</p>
    <section class="writing-recent" aria-labelledby="writing-recent-title"><div class="writing-recent-heading"><h2 id="writing-recent-title">最近文稿</h2><span>${recent.length} 篇</span></div>
      ${recent.length ? `<div class="writing-paper-list">${recent.map(paper => {const confirmed = Object.values(paper.sections || {}).filter(section => section.status === 'confirmed' && !section.stale).length; const project = projects.find(item => item.id === paper.projectId);return `<button class="writing-paper-item" type="button" data-writing-action="open" data-id="${esc(paper.id)}"><span class="writing-paper-icon">${icon('write')}</span><span class="writing-paper-info"><strong>${esc(paper.title || paper.topic || '未命名论文')}</strong><span>${esc(project?.name || '独立文稿')} · ${confirmed}/6 章已确认</span></span><time>${esc(shortDate(paper.updatedAt || paper.createdAt))}</time><span class="writing-paper-arrow">→</span></button>`;}).join('')}</div>` : `<div class="writing-empty"><p>还没有文稿</p><span>输入主题即可开始；已有材料可以稍后添加。</span></div>`}
    </section>
  </section>`;
}

export function writingChecksMarkup(checks, renderDetail = () => '') {
  if (!Array.isArray(checks)) return '';
  if (!checks.length) return `<div class="writing-check-empty">${icon('check')}本次检查未发现待处理项。</div>`;
  return `<div class="writing-check-heading"><strong>全文检查</strong><span>${checks.length} 项待核对</span></div><ul class="writing-check-list">${checks.map(check => {
    const detail = renderDetail(check);
    return `<li class="${check.severity === 'error' ? 'is-error' : ''}">${check.sectionId ? `<span class="writing-check-section">${esc(sectionLabel(check.sectionId))}</span>` : ''}${detail ? `<div><span>${esc(check.message)}</span>${detail}</div>` : `<span>${esc(check.message)}</span>`}</li>`;
  }).join('')}</ul>`;
}

export function writingCandidateMarkup(section = {}, {busy = false, stage = ''} = {}) {
  const available = !!section.candidate?.trim();
  const canAccept = available && section.candidateComplete && !section.candidateStale && !busy && !section.generating;
  return `<section id="writing-candidate-panel" class="writing-candidate-panel" aria-label="生成建议"${!available && !busy && !section.error ? ' hidden' : ''}>
    <div class="writing-candidate-heading"><div><h3>生成建议</h3><p>${section.candidateStale ? '资料或正文已变更，请重新生成。' : busy ? esc(stage || '正在撰写，原正文已保留…') : section.candidateComplete ? '核对后采纳，替换当前章节正文。' : '已保留中断内容，可以继续写作。'}</p></div>${busy ? '<span class="writing-running-dot" aria-label="正在生成"></span>' : ''}</div>
    <textarea id="writing-candidate" aria-label="生成的章节建议" readonly rows="12" placeholder="生成的内容将显示在这里…">${esc(section.candidate || '')}</textarea>
    ${section.error ? `<p class="writing-error" role="alert">${esc(section.error)}</p>` : ''}
    ${section.candidateWarnings?.length ? `<details class="writing-candidate-warnings"><summary>查看 ${section.candidateWarnings.length} 项提醒</summary><ul>${section.candidateWarnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul></details>` : ''}
    <div class="writing-candidate-actions">${action('accept', '采纳建议', {className:'writing-button is-primary',glyph:'check',disabled:!canAccept})}${!busy && available && !section.candidateComplete && !section.candidateStale ? action('continue', '继续写作') : ''}${action('discard', '放弃建议', {className:'writing-button is-quiet',disabled:busy || !available})}</div>
  </section>`;
}

function sourcesMarkup(paper, sourceOptions, selectedSourceIds, busy) {
  const selected = new Set(selectedSourceIds || []);
  const sources = paper.sources || [];
  return `<div class="writing-material-content">
    <div class="writing-material-bar"><label class="writing-button writing-upload">${icon('attach')}上传材料<input type="file" id="writing-file-input" multiple accept=".pdf,.doc,.docx,.txt,.md,.csv,.ppt,.pptx,.xlsx"${busy ? ' disabled' : ''}></label><span class="writing-help">保留提取文字；原件请自行保存。</span></div>
    ${sources.length ? `<div class="writing-source-list">${sources.map(source => {const url = safeUrl(source.url);return `<div class="writing-source-row"><details><summary><span class="writing-source-title">${icon('book')}<span>${esc(source.title || source.id)}</span></span><span class="writing-source-id">${esc(source.id)}</span></summary><div class="writing-source-detail">${source.locator ? `<p>${esc(source.locator)}</p>` : ''}${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">查看来源 ${icon('external')}</a>` : ''}<pre>${esc(source.text || '尚未取得正文。')}</pre></div></details>${action('remove-source', icon('close'), {className:'writing-icon-button',extra:`data-id="${esc(source.id)}" aria-label="移除材料：${esc(source.title || source.id)}"`,disabled:busy})}</div>`;}).join('')}</div>` : '<p class="writing-help writing-material-empty">添加文献、实验记录或分析结果，供各章节共同使用。</p>'}
    ${sourceOptions?.length ? `<details class="writing-library-picker"><summary>从课题与资料库添加 ${icon('down')}</summary><div class="writing-source-options">${sourceOptions.map(source => `<label><input type="checkbox" name="writing-source" value="${esc(source.id)}"${selected.has(source.id) || source.selected ? ' checked' : ''}${busy ? ' disabled' : ''}><span>${esc(source.title || source.name || source.id)}${source.kind ? `<small>${esc(source.kind === 'experiment' ? '实验记录' : source.kind === 'knowledge' ? '资料库' : source.kind === 'paper' ? '文献' : source.kind)}</small>` : ''}</span></label>`).join('')}</div>${action('add-sources', '添加所选材料', {disabled:busy})}</details>` : ''}
  </div>`;
}

function settingsMarkup(paper, projects, busy) {
  return `<details class="writing-disclosure" id="writing-settings"><summary><span>研究信息与写作要求</span>${icon('down')}</summary><form id="writing-settings-form" class="writing-settings-form">
    ${field('论文题目', 'title', paper.title, {placeholder:'暂定题目'})}
    ${field('研究主题', 'topic', paper.topic, {required:true})}
    <div class="writing-form-grid">${projectSelect(projects, paper.projectId)}${languageSelect(paper.language)}${field('目标期刊（可选）', 'journal', paper.journal, {placeholder:'按期刊要求调整表达'})}${field('篇幅要求（可选）', 'length', paper.length, {placeholder:'如：全文约 6000 字，摘要 250 字'})}</div>
    ${field('研究问题与目标', 'question', paper.brief?.question, {rows:2,placeholder:'这项研究希望回答什么问题？'})}
    ${field('实际研究方法', 'methods', paper.brief?.methods, {rows:3,placeholder:'样本、材料、流程、参数与分析方法；未知的信息可以留空。'})}
    ${field('已确认的分析结果', 'results', paper.brief?.results, {rows:3,placeholder:'填写实际结果、关键数字及对应图表。'})}
    ${field('补充说明', 'notes', paper.brief?.notes, {rows:2,placeholder:'创新点、局限、术语约定或图表说明。'})}
    <div class="writing-settings-footer"><span class="writing-help">更新后，相关章节会提示复核。</span><button type="submit" class="writing-button" data-writing-action="save-settings"${busy ? ' disabled' : ''}>保存研究信息</button></div>
  </form></details>`;
}

export function writingHistoryMarkup(section, busy) {
  const history = section.history || [];
  if (!history.length) return '';
  return `<details class="writing-disclosure writing-history"><summary><span>${icon('history')}章节版本 <span class="writing-count">${history.length}</span></span>${icon('down')}</summary><div class="writing-history-list">${history.slice().reverse().map(version => `<div class="writing-history-row"><details><summary><span>${esc(version.reason || '已保存版本')}</span><time>${esc(shortDate(version.createdAt))}</time></summary><pre>${esc(version.text || '（空白章节）')}</pre></details>${action('restore', '恢复', {className:'writing-button is-quiet',extra:`data-id="${esc(version.id)}"`,disabled:busy})}</div>`).join('')}</div></details>`;
}

function skillsMarkup(sectionId) {
  const skills = getWritingSectionSkills(sectionId) || [];
  if (!skills.length) return '';
  return `<details class="writing-disclosure writing-skill-details"><summary><span>本章写作方法 <span class="writing-count">${skills.length}</span></span>${icon('down')}</summary><div class="writing-skill-list"><p class="writing-help">已随本章任务启用，生成时自动应用。</p>${skills.map(skill => {const url = safeUrl(skill.url);return `<div class="writing-skill-item"><div>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(skill.name)} ${icon('external')}</a>` : `<span>${esc(skill.name)}</span>`}<small>${esc(skill.repo || '')}${Number.isFinite(skill.stars) ? ` · ${new Intl.NumberFormat('zh-CN', {notation:'compact',maximumFractionDigits:1}).format(skill.stars)} stars` : ''}</small></div>${skill.checkedAt ? `<time title="来源核对日期">${esc(String(skill.checkedAt).slice(0,10))}</time>` : ''}</div>`;}).join('')}</div></details>`;
}

export function writingWorkbenchMarkup({papers = [], activePaperId = '', sectionId = 'introduction', projects = [], modelLabel = '', busy = false, stage = '', checks, notice = '', sourceOptions = [], selectedSourceIds = []} = {}) {
  const paper = papers.find(item => item.id === activePaperId && !item.deleted);
  if (!paper) return listMarkup({papers, projects, notice});
  const definition = WRITING_SECTIONS.find(section => section.id === sectionId) || WRITING_SECTIONS.find(section => section.id === 'introduction') || WRITING_SECTIONS[0];
  const section = paper.sections?.[definition.id] || {text:'',candidate:'',status:'empty',history:[]};
  const combined = ['discussion', 'conclusion'].includes(definition.id);
  const navItems = [['abstract','摘要'],['introduction','引言'],['methods','方法'],['results','结果'],['discussion','讨论与结论']];
  return `<section class="writing-workbench writing-document" data-paper-id="${esc(paper.id)}" data-writing-section="${esc(definition.id)}" aria-label="论文工作台">
    <header class="writing-document-header"><div class="writing-document-title">${action('back', icon('arrow'), {className:'writing-icon-button',extra:'aria-label="返回文稿列表"'})}<div><h1 title="${esc(paper.title || paper.topic)}">${esc(paper.title || paper.topic || '未命名论文')}</h1><span id="writing-status" role="status">${esc(stage || '正文自动保存在当前浏览器')}</span></div></div><div class="writing-header-actions">${action('check', '全文检查', {glyph:'check',disabled:busy})}<details class="writing-export-menu"><summary class="writing-button">${icon('download')}导出 ${icon('down')}</summary><div>${action('export-word','Word 文档')}${action('export-pdf','PDF 文档')}</div></details></div></header>
    ${notice ? `<p class="writing-notice" role="status">${esc(notice)}</p>` : ''}
    <nav class="writing-section-nav" aria-label="论文章节">${navItems.map(([id, label]) => {const current = id === definition.id || id === 'discussion' && combined;const stale = id === 'discussion' ? paper.sections?.discussion?.stale || paper.sections?.conclusion?.stale : paper.sections?.[id]?.stale;return `<button type="button" data-writing-action="section" data-section="${id}" class="${current ? 'is-current' : ''}"${current ? ' aria-current="page"' : ''}>${label}${stale ? '<span class="writing-tab-dot" title="待同步" aria-label="待同步"></span>' : ''}</button>`;}).join('')}</nav>
    ${combined ? `<div class="writing-subsections" aria-label="讨论与结论">${[['discussion','讨论'],['conclusion','结论']].map(([id,label]) => action('section',label,{className:`writing-subsection${definition.id === id ? ' is-current' : ''}`,extra:`data-section="${id}" aria-pressed="${definition.id === id}"`})).join('')}</div>` : ''}
    <div class="writing-chapter-heading"><div><h2>${esc(definition.label)}</h2>${statusMarkup(section)}</div><p>${esc(definition.purpose || definition.inputHint || '围绕本章任务，使用已提供的研究材料。')}</p></div>
    ${section.stale ? `<p class="writing-sync-notice">研究信息或相关章节已更新，请核对本章后重新确认。</p>` : ''}
    <div class="writing-editor-wrap"><label class="writing-sr-only" for="writing-editor">${esc(definition.label)}正文</label><textarea id="writing-editor" data-section="${esc(definition.id)}" spellcheck="false" placeholder="在这里直接写作，或添加材料后生成本章初稿。">${esc(section.text || '')}</textarea><div class="writing-editor-footer"><span id="writing-character-count">${String(section.text || '').replace(/\s/g,'').length} 字</span>${action('confirm',section.status === 'confirmed' && !section.stale ? '已确认本章' : '确认本章',{className:'writing-button is-quiet',glyph:'check',disabled:busy || !section.text?.trim()})}</div></div>
    ${paperTaskMarkup(paper,'section:'+definition.id)}
    <div class="writing-generation-bar"><div class="writing-generation-actions">${desktopAccessButtonMarkup()}${busy ? action('stop','暂停写作',{className:'writing-button is-primary'}) : action('generate',section.text?.trim() ? '生成修改建议' : '生成初稿',{className:'writing-button is-primary',glyph:'write'})}${action('model-settings',esc(modelLabel || '配置写作模型'),{className:'writing-model-button',extra:'title="使用研迹现有模型设置"'})}</div><details class="writing-instruction"><summary>补充写作要求 ${icon('down')}</summary><label class="writing-sr-only" for="writing-instruction">补充写作要求</label><textarea id="writing-instruction" rows="2" placeholder="如：突出研究缺口；压缩到 500 字；选中正文后，仅修改该段。"${busy ? ' disabled' : ''}></textarea></details></div>
    ${writingCandidateMarkup(section,{busy,stage})}
    <div id="writing-checks" class="writing-checks" aria-live="polite">${writingChecksMarkup(checks)}</div>
    <div class="writing-support"><details class="writing-disclosure writing-materials"><summary><span>${icon('attach')}材料与依据 <span class="writing-count">${paper.sources?.length || 0}</span></span>${icon('down')}</summary>${sourcesMarkup(paper,sourceOptions,selectedSourceIds,busy)}</details>${settingsMarkup(paper,projects,busy)}${skillsMarkup(definition.id)}<div id="writing-history">${writingHistoryMarkup(section,busy)}</div></div>
  </section>`;
}
