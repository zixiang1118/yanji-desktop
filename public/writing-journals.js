const catalog = [
  {
    id: 'acs-applied-materials-interfaces',
    name: 'ACS Applied Materials & Interfaces',
    subject: '材料与工程',
    issn: '1944-8244 1944-8252',
    articleType: 'Article',
    language: 'English',
    guideUrl: 'https://researcher-resources.acs.org/publish/author_guidelines?coden=aamick',
    sections: '摘要、独立引言、实验或方法、结果与讨论',
    summary: '不超过 300 个英文单词，概括关键结果和结论。',
    references: '首次投稿可使用任一引用格式，条目信息须完整并包含文献标题。',
    statements: '投稿时需附投稿信，说明研究的具体应用。涉及伦理审查时，按作者指南报告审批和同意情况。',
    writing: '引言说明研究动机和应用价值。结果与讨论可在工作台分开写作，投稿稿件再合并为 Results and Discussion。讨论应解释测量或观察结果对所述应用的意义。'
  },
  {
    id: 'scientific-reports',
    name: 'Scientific Reports',
    subject: '自然科学与工程',
    issn: '2045-2322',
    articleType: 'Article',
    language: 'English',
    guideUrl: 'https://www.nature.com/srep/author-instructions/submission-guidelines',
    sections: '摘要后建议按引言、结果、讨论、方法组织正文',
    summary: '建议不超过 200 个英文单词，不分小节，不放图或引用，用非专业读者可读的语言概述主要结果和意义。',
    references: '采用 Nature 数字顺序编码格式，每个编号对应一条文献。',
    statements: '需提供数据可用性和利益冲突声明，并注明作者贡献。按研究类型补充适用的伦理声明。',
    writing: '结果可分小节，讨论不设小标题。若工作台单独起草结论，投稿稿件可将其要点放在讨论末段。'
  },
  {
    id: 'plos-one',
    name: 'PLOS ONE',
    subject: '跨学科研究',
    issn: '1932-6203',
    articleType: 'Research Article',
    language: 'English',
    guideUrl: 'https://journals.plos.org/plosone/s/submission-guidelines',
    sections: '标题页、摘要、引言、材料与方法、结果、讨论、结论（可选）、致谢和参考文献',
    summary: '不超过 300 个英文单词，涵盖研究目的、做法和主要结果及意义，避免引文。',
    references: 'Vancouver 顺序编码，正文以方括号引用。',
    statements: '在投稿系统填写数据可用性、经费披露和利益冲突等所需信息，按研究类型报告适用的伦理审批。',
    writing: '方法、结果和讨论等中间章节可依需要调整顺序和命名。'
  },
  {
    id: 'aaai',
    name: 'AAAI',
    fullName: 'AAAI Conference on Artificial Intelligence',
    subject: '人工智能会议',
    articleType: 'Main Technical Track Paper',
    language: 'English',
    guideUrl: 'https://aaai.org/conference/aaai/aaai-27/submission-instructions/',
    sections: '建议按摘要、引言、相关工作、方法、实验与分析、结论、参考文献组织，具体结构随贡献类型调整。',
    summary: '写明问题、技术贡献和主要依据，摘要与全文的研究范围和结果保持一致。',
    references: '引用与贡献相关的已有工作，按当届 AAAI Author Kit 的样式编排。',
    statements: '使用当届 AAAI 双栏模板和匿名投稿规则，按指南核对页数、可复现性清单、补充材料及 AI 使用披露。',
    writing: '把技术贡献与相关工作区分清楚，说明评估条件和基线，报告支撑结论的结果。'
  },
  {
    id: 'ieee-tai',
    name: 'IEEE TAI',
    fullName: 'IEEE Transactions on Artificial Intelligence',
    subject: '人工智能期刊',
    issn: '2691-4581',
    articleType: 'Research Article',
    language: 'English',
    guideUrl: 'https://cis.ieee.org/publications/ieee-transactions-on-artificial-intelligence/information-for-authors-tai',
    sections: '摘要、关键词、引言、方法、结果、讨论、结论和参考文献。按论文类型调整章节。',
    summary: '用独立成段的英文摘要概述问题、方法、主要结果与贡献，关键词另列。',
    references: '使用 IEEE 顺序编码格式，按在正文首次出现的顺序编号。',
    statements: '采用 IEEE 期刊论文模板，按期刊作者指南核对稿件类别、篇幅和适用的披露要求。',
    writing: '说明 AI 理论、方法或应用上的贡献，交代可复现的评估流程，并依据结果讨论局限。'
  },
  {
    id: 'iclr',
    name: 'ICLR',
    fullName: 'International Conference on Learning Representations',
    subject: '机器学习会议',
    articleType: 'Conference Paper',
    language: 'English',
    guideUrl: 'https://iclr.cc/Conferences/2027/AuthorGuidelines',
    sections: '建议按摘要、引言、相关工作、方法、实验或理论分析、结论、参考文献及附录组织。',
    summary: '概述机器学习问题、核心想法和实证或理论支持，摘要和全文的贡献保持一致。',
    references: '遵循当届 ICLR LaTeX 样式，匿名评审稿按作者指南引用自己的相关工作。',
    statements: '按当届指南准备匿名稿件和补充材料，核对 AI 使用声明要求，并考虑加入可复现性和适用的伦理说明。',
    writing: '对实证工作说明数据、基线和评估设置。对理论工作说明假设与证明要点，细节可按指南放入附录。'
  },
  {
    id: 'generic',
    name: '通用模板',
    subject: '暂未确定期刊',
    articleType: '原创研究论文',
    sections: '摘要、引言、方法、结果、讨论、结论',
    summary: '概述研究背景、目的、方法和已经得到验证的主要发现。',
    references: '写作阶段统一引用编号，确定期刊后再调整格式。',
    statements: '可在准备投稿时根据实际情况补充声明。'
  },
  {
    id: 'custom',
    name: '自定义期刊',
    subject: '录入投稿要求',
    articleType: '原创研究论文'
  }
];

export const JOURNAL_TEMPLATES = Object.freeze(catalog.map(template => {
  const {writing = '', ...fields} = template;
  const requirements = [
    fields.sections && '章节结构：' + fields.sections,
    fields.summary && '摘要要求：' + fields.summary,
    fields.references && '参考文献：' + fields.references,
    fields.statements && '声明与投稿：' + fields.statements,
    writing
  ].filter(Boolean).join('\n');
  return Object.freeze({
    guideUrl: '',
    issn: '',
    language: '',
    sections: '',
    summary: '',
    references: '',
    statements: '',
    ...fields,
    requirements
  });
}));

export function findJournalTemplate(id) {
  return JOURNAL_TEMPLATES.find(template => template.id === id) || null;
}

const escapeMarkup = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[character]
);

const normalizeSearch = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function renderChoice(template, selectedId, required) {
  const searchText = [template.name, template.fullName, template.issn, template.subject, template.articleType].filter(Boolean).join(' ');
  const details = [template.subject, template.articleType].join(' · ');
  return `<div class="writing-journal-choice" data-journal-id="${template.id}" data-journal-search-text="${escapeMarkup(searchText)}">
    <label class="writing-journal-card">
      <input type="radio" name="journalTemplateId" value="${template.id}"${required ? ' required' : ''}${selectedId === template.id ? ' checked' : ''}>
      <span class="writing-journal-card-content">
        <strong>${escapeMarkup(template.name)}</strong>
        <small>${escapeMarkup(details)}</small>
      </span>
    </label>
  </div>`;
}

function renderPreview(template, {selectedId, customJournal, customGuide, customRequirements}) {
  const active = selectedId === template.id;
  const previewAttributes = `class="writing-journal-preview" data-journal-preview="${template.id}"${active ? '' : ' hidden'}`;
  if (template.id === 'custom') {
    const disabled = active ? '' : ' disabled';
    return `<div ${previewAttributes}>
      <div class="writing-journal-custom">
        <label class="writing-field">
          <span>期刊名称</span>
          <input name="customJournal" maxlength="200" required${disabled} value="${escapeMarkup(customJournal)}">
        </label>
        <label class="writing-field">
          <span>作者指南网址（选填）</span>
          <input type="url" name="customGuide" pattern="https?://.+" maxlength="2000" placeholder="https://…" title="请输入 http 或 https 网址"${disabled} value="${escapeMarkup(customGuide)}">
        </label>
        <label class="writing-field">
          <span>投稿要求</span>
          <textarea name="customRequirements" rows="5" maxlength="12000" required${disabled} placeholder="粘贴作者指南中的章节、摘要和引用要求">${escapeMarkup(customRequirements)}</textarea>
        </label>
      </div>
    </div>`;
  }
  const rules = [
    ['全称', template.fullName],
    ['稿件类型', template.articleType],
    ['章节结构', template.sections],
    ['摘要要求', template.summary],
    ['参考文献格式', template.references],
    ['声明与投稿', template.statements]
  ].filter(([, rule]) => rule);
  const guideLink = template.guideUrl
    ? `<a class="writing-journal-guide" href="${escapeMarkup(template.guideUrl)}" target="_blank" rel="noopener noreferrer">查看官方作者指南 ↗</a>`
    : '';
  return `<div ${previewAttributes}>
    <dl class="writing-journal-rules">
      ${rules.map(([label, rule]) => `<div><dt>${label}</dt><dd>${escapeMarkup(rule)}</dd></div>`).join('')}
    </dl>
    ${guideLink}
  </div>`;
}

export function journalTemplateFieldsMarkup({selectedId = '', customJournal = '', customGuide = '', customRequirements = '',
  allowGeneric = true, required = allowGeneric} = {}) {
  const templates = allowGeneric ? JOURNAL_TEMPLATES : JOURNAL_TEMPLATES.filter(template => template.id !== 'generic');
  return `
    <label class="writing-field">
      <span class="writing-sr-only">搜索期刊</span>
      <input type="search" id="writing-journal-search" placeholder="搜索期刊名称或 ISSN" autocomplete="off">
    </label>
    <fieldset class="writing-journal-grid">
      <legend class="writing-sr-only">目标期刊</legend>
      ${templates.map(template => renderChoice(template, selectedId, required)).join('')}
    </fieldset>
    <p id="writing-journal-empty" class="writing-help" role="status" hidden>未找到匹配的期刊，${allowGeneric ? '可使用通用模板或' : '可'}录入自定义期刊。</p>
    <div class="writing-journal-previews">
      ${templates.map(template => renderPreview(template, {selectedId, customJournal, customGuide, customRequirements})).join('')}
    </div>
  `;
}

export function referenceTemplateMarkup({template = null, pending = null, error = '', note = ''} = {}, {visible = false} = {}) {
  return `<section id="academic-reference-template" class="academic-reference-template" aria-labelledby="academic-reference-template-title"${visible ? '' : ' hidden'}>
    <div class="academic-reference-template-head">
      <div>
        <h3 id="academic-reference-template-title">参考模板 <small>选填</small></h3>
        <p id="academic-reference-template-help">起草时参考章节结构，导出 Word 和 PDF 时应用可读取的版式。支持 PDF、Word、Markdown 和 TXT。</p>
      </div>
      <label class="academic-button academic-reference-template-pick">
        <span>${template || pending ? '更换模板' : '上传模板'}</span>
        <input type="file" id="academic-reference-template-file" class="writing-sr-only" accept=".pdf,.doc,.docx,.md,.txt"
          aria-label="${template || pending ? '更换参考模板' : '上传参考模板'}" aria-describedby="academic-reference-template-help">
      </label>
    </div>
    ${template ? `<div class="academic-reference-template-file">
      <span>已添加 <strong>${escapeMarkup(template.filename)}</strong></span>
      <button type="button" class="academic-link" data-reference-template-action="remove">移除</button>
    </div>` : ''}
    ${pending ? `<div class="academic-reference-template-file">
      <span role="status"><strong>${escapeMarkup(pending.filename)}</strong> · <span id="academic-reference-template-progress">${escapeMarkup(pending.progress)}</span></span>
      <button type="button" class="academic-link" data-reference-template-action="cancel">取消读取</button>
    </div>` : ''}
    ${error ? `<p class="academic-error" role="alert">${escapeMarkup(error)}</p>` : ''}
    ${note ? `<small class="academic-reference-template-note">${escapeMarkup(note)}</small>` : ''}
  </section>`;
}

export function journalTemplateMarkup({referenceTemplate, ...fields} = {}) {
  return `<form id="writing-journal-form" class="writing-journal-form">
    ${journalTemplateFieldsMarkup(fields)}
    ${referenceTemplate ? referenceTemplateMarkup(referenceTemplate,{visible:Boolean(fields.selectedId && fields.selectedId !== 'generic')}) : ''}
    <div class="writing-journal-actions">
      <button type="submit" class="writing-button is-primary">使用此模板</button>
    </div>
  </form>`;
}

export function updateJournalPicker(form) {
  const selectedId = form.elements.namedItem('journalTemplateId')?.value;
  const query = form.querySelector('#writing-journal-search').value.split(/\s+/).map(normalizeSearch).filter(Boolean);
  let found = false;
  for (const choice of form.querySelectorAll('[data-journal-search-text]')) {
    const {journalId, journalSearchText} = choice.dataset;
    const fallback = journalId === 'generic' || journalId === 'custom';
    const searchText = normalizeSearch(journalSearchText);
    const matched = query.every(term => searchText.includes(term));
    choice.hidden = !fallback && !matched;
    found ||= !fallback && matched;
  }
  form.querySelector('#writing-journal-empty').hidden = found;
  for (const preview of form.querySelectorAll('[data-journal-preview]')) {
    preview.hidden = preview.dataset.journalPreview !== selectedId;
  }
  for (const field of form.querySelectorAll('.writing-journal-custom :is(input, textarea)')) {
    field.disabled = selectedId !== 'custom';
  }
  const referenceTemplate = form.querySelector('#academic-reference-template');
  if (referenceTemplate) referenceTemplate.hidden = !selectedId || selectedId === 'generic';
}
