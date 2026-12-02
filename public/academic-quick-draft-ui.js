import {paperTaskMarkup} from './desktop-activity.js';
import {desktopAccessButtonMarkup} from './desktop-access.js';
import {academicCitationBody} from './academic-citations.js';
import {quickDraftSections, quickDraftSources} from './academic-quick-draft.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
}[char]));

const icons = {
  draft:'<path d="M5 4h9l4 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM13 4v5h5M8 13h6m-6 3h4M20 2v4m-2-2h4"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back:'<path d="M20 12H5m6 6-6-6 6-6"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  book:'<path d="M12 6v14M3 4h4c2 0 3 1 5 2 2-1 3-2 5-2h4v14h-4c-2 0-3 1-5 2-2-1-3-2-5-2H3z"/>',
  file:'<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h7"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  stop:'<rect x="7" y="7" width="10" height="10" rx="2"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  warning:'<path d="m12 3 9 16H3zM12 9v4m0 3h.01"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
const button = (action, label, {glyph, className = 'academic-button', disabled = false, extra = ''} = {}) =>
  `<button class="${className}" type="button" data-academic-action="${action}"${extra ? ` ${extra}` : ''}${disabled ? ' disabled' : ''}>${glyph ? icon(glyph) : ''}${label}</button>`;
const option = (id, label, value) => `<option value="${escapeHtml(id)}"${id === value ? ' selected' : ''}>${escapeHtml(label)}</option>`;

function selectedMaterials(sources, busy) {
  if (!sources.length) return '';
  return `<ul class="academic-quick-sources" aria-label="已添加材料">${sources.map(source => {
    const title = escapeHtml(source.title || source.id);
    const kind = source.kind === 'literature' ? '参考文献' : '研究材料';
    const status = source.error || (source.pending ? '正在读取…' : kind);
    return `<li class="academic-quick-source-row">
      ${icon(source.kind === 'literature' ? 'book' : 'file')}
      <span class="academic-quick-source-text"><strong title="${title}">${title}</strong><small${source.error ? ' class="academic-quick-error"' : ''} title="${escapeHtml(status)}">${escapeHtml(status)}</small></span>
      ${button('quick-remove-source', '', {glyph:'close',className:'academic-square',disabled:busy,extra:`data-id="${escapeHtml(source.id)}" aria-label="移除材料 ${title}"`})}
    </li>`;
  }).join('')}</ul>`;
}

function libraryPicker(sources, open, busy) {
  if (!sources.length) return '';
  return `<details class="academic-quick-options" id="academic-quick-draft-library"${open ? ' open' : ''}>
    <summary>${icon('book')}<span>从资料库选择</span>${icon('down')}</summary>
    <div class="academic-quick-library" role="group" aria-label="资料库材料">${sources.map(source => {
      const title = escapeHtml(source.title || source.name || source.id);
      return `<label class="academic-quick-library-row">
        <input type="checkbox" name="sourceId" value="${escapeHtml(source.id)}"${source.selected ? ' checked' : ''}${busy ? ' disabled' : ''}>
        <span class="academic-quick-source-text"><strong title="${title}">${title}</strong></span>
        ${icon(source.kind === 'experiment' ? 'file' : 'book')}
      </label>`;
    }).join('')}</div>
  </details>`;
}

const ACCEPTED_MATERIAL = '.pdf,.doc,.docx,.txt,.md,.csv,.ppt,.pptx,.xlsx';
const uploadInput = (id, label, glyph, busy, {multiple = true, accept = ACCEPTED_MATERIAL} = {}) => `<label class="academic-upload academic-button">${icon(glyph)}${label}
  <input id="${id}" class="academic-sr-only" type="file"${multiple ? ' multiple' : ''} accept="${accept}"${busy ? ' disabled' : ''}>
</label>`;

function formatReferenceMarkup(reference, busy) {
  return `<div class="academic-quick-format">
    ${uploadInput('academic-quick-draft-template', reference && !reference.error ? '更换格式参考' : '上传格式参考', 'plus', busy, {multiple:false,accept:'.pdf,.doc,.docx,.md,.txt'})}
    <small class="academic-quick-material-note">Word 和 PDF 导出会采用可读取的模板版式与章节顺序。</small>
    ${reference ? `<div class="academic-quick-source-row">
      ${icon('file')}
      <span class="academic-quick-source-text"><strong title="${escapeHtml(reference.title)}">${escapeHtml(reference.title)}</strong><small${reference.error ? ' class="academic-quick-error"' : ''}>${escapeHtml(reference.error || (reference.pending ? '正在读取…' : reference.reference?.layout ? '用于起草和导出版式' : '用于参考章节结构'))}</small></span>
      ${button('quick-remove-template','',{glyph:'close',className:'academic-square',disabled:busy,extra:'aria-label="移除格式参考"'})}
    </div>` : ''}
  </div>`;
}

function lengthLabel(rule) {
  const relation = rule.relation === 'max' ? '最多 ' : rule.relation === 'min' ? '至少 ' : '约 ';
  return `${relation}${rule.value} ${rule.unit === 'words' ? '词' : '字'}`;
}

export function academicQuickDraftRequirementMarkup(requirements) {
  if (!requirements) return '';
  const chips = [
    requirements.language === 'English' ? '英文' : requirements.language,
    requirements.bodyLength && `正文 ${lengthLabel(requirements.bodyLength)}`,
    requirements.abstractLimit && `摘要 ${lengthLabel(requirements.abstractLimit)}`,
    requirements.abstractStructured && '结构式摘要',
    requirements.separateResultsDiscussion && '结果与讨论分列',
    requirements.templateName,
  ].filter(Boolean);
  return chips.map(chip => `<span>${escapeHtml(chip)}</span>`).join('');
}

export function academicLandingEntryMarkup({id, controls, title, description, glyph, action, open, disabled = false}) {
  return `<button id="${id}" class="academic-quick-entry" type="button" data-academic-action="${action}" aria-expanded="${open}" aria-controls="${controls}"${disabled ? ' disabled' : ''}>
    <span class="academic-module-icon">${icon(glyph)}</span>
    <span class="academic-quick-entry-text"><strong>${title}</strong><small>${description}</small></span>
    ${icon('down')}
  </button>`;
}

const STEPS = ['题目与目标','研究材料','写作设置'];
const stepPanel = (index,step,heading,content,extra = '') => `<section class="academic-quick-step-panel" data-quick-step-panel="${index}" aria-labelledby="academic-quick-step-${index}-title"${step === index ? '' : ' hidden inert'}${extra ? ` ${extra}` : ''}>
  <h3 class="academic-quick-step-title" id="academic-quick-step-${index}-title" tabindex="-1">${heading}</h3>
  ${content}
</section>`;

export function academicQuickDraftMarkup({open = false, step = 1, values = {}, journals = [], projects = [], sources = [], librarySources = [], busy = false, error = '', modelLabel = '', modelReady = true, libraryOpen = false, evidenceOpen = false, revising = false, formatReference = null, requirements = null} = {}) {
  const entry = revising ? '' : academicLandingEntryMarkup({id:'academic-quick-entry',controls:'academic-quick-entry-panel',
    title:'一键生成论文初稿',description:'根据论文类型与材料规划章节，起草后逐章核对。',
    glyph:'draft',action:open ? 'quick-close' : 'quick-open',open,disabled:busy});
  if (!open) return `<div class="academic-quick-draft academic-entry-card">${entry}<div id="academic-quick-entry-panel" hidden></div></div>`;

  const disabled = busy ? ' disabled' : '';
  const processing = Boolean(formatReference?.pending || sources.some(source => source.pending));
  const sourceCount = sources.length + librarySources.filter(source => source.selected).length;
  const progress = `<ol class="academic-quick-steps" aria-label="初稿设置进度">${STEPS.map((label,index) => {
    const number = index + 1;
    return `<li${number === step ? ' aria-current="step"' : ''}${number < step ? ' class="is-complete"' : ''}><span class="academic-quick-step-number">${number}</span><span>${label}</span></li>`;
  }).join('')}</ol>`;
  return `<div class="academic-quick-draft${revising ? '' : ' academic-entry-card'}">
    ${entry}
    <section class="academic-quick-panel${revising ? '' : ' academic-entry-content'}"${revising ? ' aria-labelledby="academic-quick-draft-title"' : ' id="academic-quick-entry-panel" aria-label="一键生成论文初稿表单"'}>
    ${revising ? `<header class="academic-quick-header">
      <span class="academic-module-icon">${icon('draft')}</span>
      <h2 id="academic-quick-draft-title">补充材料与写作要求</h2>
      ${button('quick-close', '', {glyph:'close',className:'academic-square',disabled:busy,extra:'aria-label="关闭一键生成"'})}
    </header>` : ''}
    <form class="academic-quick-form" id="academic-quick-draft-form" data-quick-step="${step}" aria-busy="${busy || processing}">
      ${progress}
      ${stepPanel(1,step,'论文题目与写作目标',`
      <label class="academic-quick-field" for="academic-quick-draft-topic"><span>论文题目</span>
        <input id="academic-quick-draft-topic" class="academic-start-input" name="title" value="${escapeHtml(values.title)}"${step === 1 ? ' required' : ''} maxlength="1000" placeholder="输入论文题目或暂定题目"${disabled}>
      </label>
      <label class="academic-quick-field" for="academic-quick-draft-requirements"><span>写作目标 <small>选填</small></span>
        <textarea id="academic-quick-draft-requirements" class="academic-start-input" name="requirements" maxlength="4000" rows="3" placeholder="例如：写一篇中文综述，按研究脉络、代表方法、评估和局限分节。"${disabled}>${escapeHtml(values.requirements)}</textarea>
      </label>
      <div class="academic-quick-requirements" data-quick-requirements aria-live="polite">${academicQuickDraftRequirementMarkup(requirements)}</div>`)}
      ${stepPanel(2,step,'研究材料',`
      ${projects.length ? `<label class="academic-quick-field"><span>关联课题 <small>选填</small></span><select class="academic-start-input" name="projectId"${disabled}>${option('','暂不关联',values.projectId)}${projects.map(project => option(project.id,project.name || project.title,values.projectId)).join('')}</select></label>` : ''}
      <div class="academic-quick-materials">
        <p class="academic-quick-material-note">可上传研究材料和参考文献。生成时也会检索同类文献，补充可核对的背景和论据。${sourceCount ? ` 已选择 ${sourceCount} 份材料。` : ''}</p>
        <div class="academic-quick-source-actions">
          ${uploadInput('academic-quick-draft-files', '上传研究材料', 'plus', busy)}
          ${uploadInput('academic-quick-draft-references', '上传参考文献', 'plus', busy)}
        </div>
        ${selectedMaterials(sources,busy)}
        ${libraryPicker(librarySources,libraryOpen,busy)}
        <details class="academic-quick-options" id="academic-quick-draft-evidence"${evidenceOpen ? ' open' : ''}>
          <summary><span>直接填写实际方法和结果</span>${icon('down')}</summary>
          <div class="academic-quick-optional">
            <label class="academic-quick-field"><span>实际方法</span><textarea class="academic-start-input" name="methods" maxlength="20000" rows="2" placeholder="描述已执行的研究步骤"${disabled}>${escapeHtml(values.methods)}</textarea></label>
            <label class="academic-quick-field"><span>实际结果</span><textarea class="academic-start-input" name="results" maxlength="20000" rows="2" placeholder="粘贴已获得的数据或结果"${disabled}>${escapeHtml(values.results)}</textarea></label>
          </div>
        </details>
      </div>`)}
      ${stepPanel(3,step,'写作及导出设置',`
        <div class="academic-quick-optional">
          <label class="academic-quick-field"><span>写作语言</span><select class="academic-start-input" name="language"${disabled}>${option('','随写作要求',values.language)}${option('中文','中文',values.language)}${option('English','英文',values.language)}</select></label>
          <label class="academic-quick-field"><span>目标期刊模板</span><select class="academic-start-input" name="journalTemplateId"${disabled}>${option('generic','通用模板',values.journalTemplateId || 'generic')}${journals.filter(journal => journal.id && journal.id !== 'generic').map(journal => option(journal.id,journal.name,values.journalTemplateId)).join('')}</select></label>
          ${formatReferenceMarkup(formatReference,busy)}
        </div>`,'id="academic-quick-draft-options"')}
      ${error ? `<p class="academic-quick-error" role="alert" tabindex="-1">${escapeHtml(error)}</p>` : ''}
      <footer class="academic-quick-footer">
        ${step === 3 ? `<small class="academic-quick-note">${modelLabel ? `写作模型 · ${escapeHtml(modelLabel)}` : modelReady ? '使用当前对话模型' : '请配置写作模型'}${!modelReady ? ` ${button('quick-model', '配置模型', {className:'academic-link',disabled:busy})}` : ''}</small>` : ''}
        <div class="academic-quick-navigation">${desktopAccessButtonMarkup()}
          ${step > 1 ? button('quick-prev','上一步',{glyph:'back',disabled:busy}) : ''}
          ${step < 3 ? button('quick-next','下一步',{glyph:'arrow',className:'academic-button academic-quick-generate',disabled:busy}) :
            `<button type="submit" class="academic-button academic-quick-generate"${busy || processing ? ' disabled' : ''}>${icon('draft')}${processing ? '正在读取材料…' : revising ? '保存材料并重新生成' : '生成论文初稿'}</button>`}
        </div>
      </footer>
    </form>
    </section>
  </div>`;
}

export function quickDraftChapterHasGaps(chapter) {
  return Boolean(chapter && (chapter.status === 'missing' || chapter.guidance || /\[待补(?:充)?[:：]/.test(chapter.text)));
}

function chapterMarkup({id,label,role = id}, chapter, active, sources) {
  const preview = chapter?.text ? `<div class="paper-draft-body academic-quick-chapter-text">${academicCitationBody(chapter.text,{sources,
    renderInlineMarker(line,index) {
      const marker = /^\[(?:待补充|待核实)[:：][^\]\r\n]{1,500}\]/.exec(line.slice(index));
      return marker ? {html:`<mark class="academic-quick-gap" tabindex="-1" data-quick-gap>${escapeHtml(marker[0])}</mark>`,end:index + marker[0].length} : null;
    }})}</div>` : '';
  const guidance = chapter?.guidance || (chapter?.status === 'missing' ? '补充与本节相关的研究证据后再生成。' : '');
  const hasGaps = quickDraftChapterHasGaps(chapter);
  const status = active ? '正在生成' : preview ? hasGaps ? '已生成 · 有待补' : '已生成' : hasGaps ? '待补充' : '未生成';
  const sectionId = escapeHtml(id);
  return `<section class="academic-quick-chapter" aria-labelledby="academic-quick-chapter-${sectionId}" data-quick-chapter="${sectionId}" data-quick-role="${escapeHtml(role)}" data-status="${escapeHtml(chapter?.status || (active ? 'running' : 'pending'))}" tabindex="-1">
    <header><h2 id="academic-quick-chapter-${sectionId}">${escapeHtml(label)}</h2><span class="academic-quick-chapter-state${hasGaps ? ' is-missing' : ''}">${status}</span></header>
    ${preview}${guidance ? `<p class="academic-quick-guidance">${escapeHtml(guidance)}</p>` : ''}
  </section>`;
}

function reviewMarkup(checks, sources, sections) {
  if (!checks?.length) return '';
  const warnings = checks.filter(check => check.status === 'warning').length;
  return `<section class="academic-quick-review" data-quick-review aria-labelledby="academic-quick-review-title"><header><h2 id="academic-quick-review-title">${icon('check')}写作要求核对</h2>${warnings ? `<span>${warnings} 项待核对</span>` : ''}</header>
    <ul>${checks.map(check => {
      const status = check.status === 'warning' ? '待核对' : check.status === 'pass' ? '已核对' : '说明';
      const section = sections.find(({id}) => id === check.sectionId)?.label;
      return `<li>
        <span class="academic-quick-review-state${check.status === 'warning' ? ' is-warning' : ''}">${status}</span>
        <div><p>${section ? `<strong>${escapeHtml(section)} · </strong>` : ''}${escapeHtml(check.message)}</p>
          ${section && check.status === 'warning' ? button('quick-jump','定位到章节',{className:'academic-link',extra:`data-section="${escapeHtml(check.sectionId)}"`}) : ''}
          ${check.evidence?.length ? `<div class="academic-quick-evidence-links">${check.evidence.map(evidence => {
            const source = sources.find(({id}) => id === evidence.sourceId);
            const title = source?.title || '查看依据';
            const location = evidence.page ? `第 ${evidence.page} 页` : evidence.locator || (evidence.paragraph ? `第 ${evidence.paragraph} 段` : '');
            return button('citation',escapeHtml(location ? `${title} · ${location}` : title),{className:'academic-link',glyph:'book',extra:`data-source-id="${escapeHtml(evidence.sourceId)}" data-citation-quote="${escapeHtml(evidence.quote)}" data-citation-claim="${escapeHtml(check.message)}"`});
          }).join('')}</div>` : ''}
        </div>
      </li>`;
    }).join('')}</ul>
  </section>`;
}

export function academicQuickDraftResultMarkup({paper, checkpoint, status = 'paused', stage = '', sectionId = '', error = '', stale = false, checks = checkpoint?.checks, canAdjust = false, setup = null} = {}) {
  const running = status === 'running';
  const sections = quickDraftSections(checkpoint);
  const chapters = checkpoint?.chapters || {};
  const done = sections.filter(({id}) => chapters[id]);
  const hasText = done.some(({id}) => chapters[id].text?.trim());
  const hasPending = done.some(({id}) => quickDraftChapterHasGaps(chapters[id]));
  const completed = checkpoint?.complete;
  const heading = paper?.title || paper?.topic || '论文初稿';
  const statusText = running ? stage || '正在准备生成…' : stale ? '写作资料已更新' : status === 'error' ? '生成遇到问题' : completed ? hasPending ? '初稿含待补充项' : '初稿已生成' : '生成已暂停';
  const canResume = !running && !stale && !checkpoint?.complete;
  const sources = quickDraftSources(paper,checkpoint);
  const supplementalCount = checkpoint?.supplementalSources?.length || 0;
  const language = checkpoint?.requirements?.language || paper?.language || '中文';
  const template = checkpoint?.requirements?.templateName || paper?.academic?.template?.name || '通用原创研究模板';
  const actions = running ? button('quick-stop','停止生成',{glyph:'stop'}) : [
    canResume ? button('quick-resume','继续生成',{className:'academic-button academic-quick-generate',glyph:'arrow'}) : '',
    canAdjust ? button('quick-adjust','补充材料',{glyph:'plus'}) : '',
    hasText ? button('quick-open-editor','打开论文编辑器',{glyph:'draft'}) : '',
    hasText ? button('export-template','导出模板',{glyph:'file'}) : '',
    hasText && !stale ? button('quick-export-word','下载 Word',{glyph:'download'}) + button('quick-export-pdf','下载 PDF',{glyph:'download'}) : '',
  ].join('');
  return `<section class="academic-page academic-quick-result" id="academic-quick-draft-result" aria-labelledby="academic-quick-result-title" data-quick-status="${escapeHtml(status)}">
    <div class="academic-quick-result-top">
      ${button('quick-back', '返回论文工作台', {glyph:'back',className:'academic-link'})}
      <h1 id="academic-quick-result-title">${escapeHtml(heading)}</h1>
      <div class="academic-quick-result-meta"><span>${escapeHtml(template)}</span><span>${language === 'English' ? '英文' : escapeHtml(language)}</span><span>材料 ${sources.length} 份</span>${supplementalCount ? `<span>自动补充文献 ${supplementalCount} 篇</span>` : ''}</div>
    </div>
    <div class="academic-quick-progress">
      ${paperTaskMarkup(paper,'quick')}
      <div class="academic-quick-progress-head" role="status"><span>${escapeHtml(statusText)}</span><small>${sections.length ? `${done.length} / ${sections.length} 章` : '章节待规划'}</small></div>
      ${sections.length ? `<progress value="${done.length}" max="${sections.length}" aria-label="论文章节生成进度"></progress>` : running ? '<progress aria-label="论文目录规划中"></progress>' : ''}
      ${error ? `<p class="academic-quick-error" role="alert">${escapeHtml(error)}</p>` : ''}
      ${stale ? '<p class="academic-quick-note">请按最新资料重新生成，已有初稿可供核对。</p>' : ''}
      ${actions ? `<div class="academic-quick-progress-actions">${actions}</div>` : ''}
    </div>
    ${setup ? academicQuickDraftMarkup(setup) : ''}
    ${reviewMarkup(checks,sources,sections)}
    ${sections.length ? `<div class="paper-draft-card academic-quick-manuscript">
      <article class="paper-manuscript" aria-label="论文初稿正文" aria-busy="${running}">
        ${sections.map(section => chapterMarkup(section,chapters[section.id],running && sectionId === section.id,sources)).join('')}
      </article>
    </div>` : ''}
  </section>`;
}
