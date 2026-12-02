import {paperOutputInstruction} from './paper-deliverable.js';
import {getWritingSectionSkills, writingSkillInstructions} from './writing-skills.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));

/** A mode belongs to a chat and to each submitted turn, never to the global skill picker. */
export const PAPER_CHAT_MODES = Object.freeze([
  {id:'abstract',label:'摘要',placeholder:'粘贴研究目的、方法与主要结果，开始写摘要…',description:'凝练研究目的、方法、主要结果与结论。',prompt:'请根据我提供的研究材料起草摘要，保留关键结果和结论边界。'},
  {id:'introduction',label:'引言',placeholder:'描述研究问题，或添加参考文献，开始写引言…',description:'从研究背景与文献梳理，逐步明确研究缺口。',prompt:'请根据我提供的材料起草引言，梳理研究背景、已有工作、研究缺口和研究目标。'},
  {id:'methods',label:'方法',placeholder:'粘贴实验流程、研究设计或分析记录，开始写方法…',description:'忠实说明研究设计、操作步骤与分析方法。',prompt:'请把我提供的研究设计和实验记录整理为方法部分，指出影响复现的缺失信息。'},
  {id:'results',label:'结果',placeholder:'提供分析结果、数据表或图表说明，开始写结果…',description:'准确呈现已有数据、统计结果与图表发现。',prompt:'请根据我提供的分析输出和图表起草结果部分，保持数值、单位与统计含义准确。'},
  {id:'discussion',label:'讨论',placeholder:'提供主要发现与相关文献，开始写讨论…',description:'解释发现、比较文献，并说明局限与意义。',prompt:'请根据我提供的研究发现和文献起草讨论，区分证据、可能解释、研究局限与意义。'},
  {id:'conclusion',label:'结论',placeholder:'提供研究问题和主要发现，开始写结论…',description:'回应研究问题，概括贡献并保留适用边界。',prompt:'请根据我提供的结果与讨论凝练结论，不引入新结果或扩大研究的适用范围。'},
].map(Object.freeze));

const modeFor = value => typeof value === 'string' ? PAPER_CHAT_MODES.find(mode => mode.id === value) : undefined;

export function normalizePaperSection(value, fallback = 'abstract') {
  return modeFor(value)?.id || modeFor(fallback)?.id || '';
}

/** Reject incomplete, unknown and prototype-derived records on backup import. */
export function paperChatMetadata(value) {
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, 'workspace') || !Object.hasOwn(value, 'paperSection') || value.workspace !== 'paper') return {};
  const section = normalizePaperSection(value.paperSection, '');
  return section ? {workspace:'paper',paperSection:section} : {};
}

export function paperChatInstructions(sectionId) {
  const mode = modeFor(sectionId);
  if (!mode) return '';
  return `[YANJI_PAPER_CHAT:${mode.id}]\n当前为论文聊天的${mode.label}模式。本轮模式优先于历史轮次的章节模式。\n` +
    writingSkillInstructions(mode.id) + '\n\n论文聊天主指令（决定上述章节方法的应用方式与输出格式）：\n' +
    [
      `只围绕当前${mode.label}任务写作。用户请求起草或润色时，默认直接给出可使用的学术正文；用户明确要求框架、解释、对比或修改建议时，按其要求回答，不强制生成整篇论文。`,
      '本聊天没有独立的论文档案或章节确认流程。上述指南中的档案、正文和已确认章节，仅指本次对话实际提供的材料与用户明确确认的内容；不能声称已读取、已确认或已同步未提供的章节。',
      '历史助手回复是待核对草稿，不是已核实的研究证据；用户认可文字也不等于完成数据或引文核验。先使用用户提供的研究事实与本轮实际检索证据，事实冲突时指出具体差异。',
      '修改和续写须保持已有事实、数字、单位、术语及论断强度。保留材料已有且能对应来源的引用标记；缺少来源时用“[待补来源]”标记或简短说明，不编造作者、年份、DOI、页码或参考文献。',
      '资料不足时给出有依据的可写部分，简短指出最关键的待补信息；若尚无研究结果，不填入示例数据，也不把计划写成完成。对无关问题可以简洁回答，但不擅自切换章节或扩写全文。',
      '输出普通聊天正文，使用用户要求的语言、结构和篇幅；不输出文稿编辑器所用的 JSON、candidate、evidence 等字段，不附未经要求的依据清单或整套检查报告。不要把写作 Skill 的来源列作论文参考文献。',
      '正文排版参考学术期刊的克制层级：默认使用连贯段落，不将论文改成逐条答题、整段加粗、引用框或装饰性分隔线。段落之间空一行，不手动填空格缩进；网页与导出会统一处理字体、首行缩进和间距。仅将术语定义、必要的小标题或结构式摘要标签加粗，不用表情符号。',
      '摘要默认使用紧凑连贯的学术段落；只有用户要求或已有材料采用结构式摘要时，才保留“目的、方法、结果、结论”等简短行内标签。其他章节需要层次时，用 Markdown 二级、三级标题标记下级标题，标题简明且与内容对应。保留用户已有的章节编号；缺少全文目录时，不自行猜测章节编号。',
      '表格仅在需要对照真实数据时使用 Markdown 表格，并按用户提供的信息保留表题、单位与注释；已有公式及引文标记保持一致。参考稿仅用于排版，不把其中的示例文字、作者、刊号、页码、DOI 或数据写入用户论文，也不因参考了某个期刊格式就强制改变目标期刊或研究领域。',
    ].map((rule, index) => `${index + 1}. ${rule}`).join('\n') + '\n\n' + paperOutputInstruction(mode.id);
}

export function paperModeMarkup(sectionId, {busy = false} = {}) {
  const selected = normalizePaperSection(sectionId);
  const mode = modeFor(selected);
  return `<div class="paper-mode-controls"><div class="paper-mode-options" role="group" aria-label="论文写作模式">${PAPER_CHAT_MODES.map(item => `<button type="button" class="paper-mode-button${item.id === selected ? ' is-current' : ''}" data-action="paper-mode" data-section="${item.id}" aria-pressed="${item.id === selected}"${busy ? ' disabled' : ''}>${item.label}模式</button>`).join('')}</div><p class="paper-mode-description">${esc(mode.description)}</p></div>`;
}

export function paperSkillSourcesMarkup(sectionId) {
  const mode = modeFor(sectionId);
  if (!mode) return '';
  const skills = getWritingSectionSkills(mode.id), repository = skills[0];
  return `<details class="paper-skill-sources"><summary>写作方法与来源</summary><div class="paper-skill-source-body"><p>${esc(mode.label)}模式自动采用：${skills.map(skill => esc(skill.name)).join('、')}。</p><ul>${skills.map(skill => `<li><a href="${esc(skill.url)}" target="_blank" rel="noopener noreferrer">${esc(skill.name)}</a><span>${esc(skill.purpose)}</span></li>`).join('')}</ul><p class="paper-skill-provenance">${esc(repository.repo)} · ${new Intl.NumberFormat('zh-CN').format(repository.stars)} GitHub stars（仓库级） · 核对于 ${esc(repository.checkedAt)} · ${esc(repository.license)}</p></div></details>`;
}

export function paperMessageBadge(value) {
  const metadata = paperChatMetadata(value), mode = modeFor(metadata.paperSection);
  return mode ? `<span class="paper-message-badge" data-paper-section="${mode.id}">${mode.label}模式</span>` : '';
}
