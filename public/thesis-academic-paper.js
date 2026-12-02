import { THESIS_OUTLINE_LIMIT, ThesisModelOutputError, blockId, thesisBodyEnd, thesisId, thesisModelText, thesisNodeText } from './thesis-document.js';
import { manuscriptKeywordPrefix } from './manuscript-keywords.js';

// Original rules for 研迹, based on the writing and visualization methods in
// Cheng-I Wu's Academic Paper skill: https://github.com/Imbad0202/academic-research-skills/tree/main/academic-paper
export const ACADEMIC_PAPER_SKILL = Object.freeze({
  id:'academic-paper',
  name:'学术论文写作（Academic Paper）'
});

export const ACADEMIC_PAPER_OUTLINE = '为每节的 brief 写明要回答的问题、承接前文的关系和可用的依据。使各节共同服务于研究目标。实测还未进行时，安排清楚验证问题、方案和指标，把结论留到取得证据之后。';

const argument = '先确定本节的论点、支持它的文献或实际材料，以及从证据到结论的推断。每段围绕一个清楚的要点展开。把引文放在它支持的论断附近，用学科适用的方式说明推断边界。有设计方案但缺少验证时，写明设计理由、检验方法和判据。';
const quality = '交付前检查当前写作范围中的空泛开场、重复段落和不一致的术语。采用清楚的学术用语，保留原文实测数值、单位、引文和必要的限定语。自查说明不进入正文。';
const evidenceReview = '对本次核对事项涉及的论断检查其依据与适用条件。按本轮要求修正有证据可支持的部分，保留原有事实、单位、引用和限定语。';
const abstract = '有 abstractEvidence 时，从各章正文摘录提取研究目的、实际方法、可核实的主要结果和相应结论。简体中文或英文按各自表达习惯撰写，并以 companionAbstract（如有）核对中英文的术语、数值、单位和结论范围。companionAbstract 只用于对照，事实以正文为准。只有方案时用计划语气陈述，省去尚未产生的结果。';
const writingActions = new Set(['draft', 'regenerate', 'continue', 'revise']);

const abstractTitles = { zh:'摘要', en:'Abstract' };

export function thesisAbstractLanguage(section) {
  const title = section.title.normalize('NFKC').replace(/\s/gu,'');
  if (/^(?:abstract|englishabstract|英文摘要|英语摘要)$/iu.test(title)) return 'en';
  if (/^(?:(?:中文|汉语)摘要|摘要)$/u.test(title)) return 'zh';
  if (section.role === 'abstract') return /english|英文|英语|abstract/i.test(title) ? 'en' : 'zh';
}

// Only a documented exception in the author's instructions or template changes the default.
export function completeThesisAbstractOutline(sections, override, requirements) {
  const quote = typeof override?.quote === 'string' ? override.quote.trim() : '';
  const explicit = /摘要|abstract/iu.test(quote) && requirements.some(text => text?.includes(quote))
    && Array.isArray(override.languages) && override.languages.every(lang => lang === 'zh' || lang === 'en');
  const required = explicit ? [...new Set(override.languages)] : ['zh','en'];
  const body = sections.filter(section => !thesisAbstractLanguage(section));
  if (!body.length) throw new ThesisModelOutputError('目录中没有正文。','请返回摘要以外的实际论文章节。');
  if (body.length + required.length > THESIS_OUTLINE_LIMIT) {
    throw new ThesisModelOutputError('目录超过章节上限。',`请在保留摘要后将目录缩减到 ${THESIS_OUTLINE_LIMIT} 节以内。`);
  }
  const used = new Set(sections.map(section => section.id));
  const abstracts = required.map(language => {
    const existing = sections.find(section => thesisAbstractLanguage(section) === language);
    const defaultId = 'abstract-' + language;
    const id = existing?.id || (used.has(defaultId) ? thesisId() : defaultId);
    const recognizable = existing && thesisAbstractLanguage({ ...existing, role:'' }) === language;
    return { id, title:recognizable ? existing.title : abstractTitles[language], role:'abstract', level:1, numbered:false,
      brief:existing?.brief || '', ...(existing?.skillIds ? { skillIds:existing.skillIds } : {}) };
  });
  return [...abstracts, ...body];
}

export function validateThesisAbstract(blocks, language) {
  const paragraphs = blocks.map(thesisNodeText);
  const body = paragraphs.slice(0,-1);
  const prose = body.join(' ').trim();
  const last = paragraphs.at(-1) || '', prefix = manuscriptKeywordPrefix(last);
  const keywords = prefix && prefix.english === (language === 'en') ? last.slice(prefix.end).trim() : '';
  const han = prose.match(/\p{Script=Han}/gu)?.length || 0;
  const englishWords = prose.match(/[A-Za-z]+/gu)?.length || 0;
  const inLanguage = language === 'zh' ? han >= 8 : englishWords >= 5 && englishWords > han;
  const hasKeywords = (language === 'en' ? /[A-Za-z]/u : /[\p{L}\p{N}]/u).test(keywords || '');
  const repeatedKeywords = body.some(text => manuscriptKeywordPrefix(text));
  if (!inLanguage || !hasKeywords || repeatedKeywords || blocks.some(node => node.type !== 'paragraph')) {
    const label = language === 'en' ? '英文摘要正文和单独的 Keywords: 段落' : '中文摘要正文和单独的“关键词：”段落';
    const error = new ThesisModelOutputError('摘要正文或关键词不完整。', `返回${label}，将关键词列在最后一个 paragraph 中。根据已写正文概括实际研究内容。`);
    error.recovery = '请用指定语言补全摘要，仅使用 paragraph 块。';
    throw error;
  }
}

export function academicPaperInstructions(role, action) {
  if (action === 'polish') return quality;
  if (action === 'review') return evidenceReview;
  if (!writingActions.has(action)) return '';
  const rules = role === 'abstract' ? [abstract, quality] : [argument, quality];
  return rules.join('\n');
}

const proseTypes = new Set(['paragraph', 'bulletList', 'orderedList', 'blockquote']);

function abstractBlockText(node) {
  if (proseTypes.has(node.type)) return thesisModelText(node).trim();
  if (node.type !== 'thesisTable' || node.attrs?.missing) return '';
  const rows = node.content?.[0]?.content?.slice(0, 5) || [];
  return [node.attrs?.caption, ...rows.map(row => (row.content || []).map(thesisModelText).join(' | '))].filter(Boolean).join('\n');
}

export function academicPaperAbstractContext(doc, targetId) {
  const sections = [];
  let current;
  for (const node of doc.content.slice(0, thesisBodyEnd(doc))) {
    if (node.type === 'heading') {
      current = { id:blockId(node), title:thesisModelText(node), role:node.attrs?.role || 'other', blocks:[] };
      sections.push(current);
    } else if (current) {
      const text = abstractBlockText(node);
      if (text) current.blocks.push(text);
    }
  }

  const body = sections.filter(section => section.role !== 'abstract' && section.blocks.length);
  const excerptSize = Math.min(1100, Math.floor(3800 / Math.max(1, body.length)));
  const abstractEvidence = body.map(({ title, role, blocks }) => {
    const text = blocks.join('\n');
    if (text.length <= excerptSize) return { title, role, text };
    const head = Math.ceil(excerptSize / 2);
    const tail = Math.floor(excerptSize / 2);
    return { title, role, text:text.slice(0, head) + '\n…\n' + text.slice(text.length - tail), partial:true };
  });
  const companion = sections.find(section => section.role === 'abstract' && section.id !== targetId && section.blocks.length);
  return {
    abstractEvidence,
    ...(companion ? { companionAbstract:{ title:companion.title, text:companion.blocks.join('\n').slice(0, 1300) } } : {})
  };
}
