import { getFigureSkill } from './figure-skills.js';

// Writing and figure rules adapted for 研迹 from
// https://github.com/Yuan1z0825/nature-skills.
const purposes = {
  'nature-writing':'写作或重写结果与讨论时，按研究问题安排证据并解释结论边界。',
  'nature-polishing':'本轮目标为润色、精简或翻译已有文字时采用，保留事实和目标语言。',
  'nature-statistics':'本轮涉及定量方法、真实数据、统计结果或图表数值核对时采用。',
  'nature-figure':'本轮需要规划、生成或修改实际图表对象时采用。'
};

export const THESIS_NATURE_SKILLS = Object.freeze(Object.entries(purposes).map(([id, purpose]) => (
  Object.freeze({ id, name:getFigureSkill(id).name, purpose })
)));

const skillsById = new Map(THESIS_NATURE_SKILLS.map(skill => [skill.id,skill]));
const writingActions = new Set(['draft','regenerate','continue','revise']);
const discussionRoles = new Set(['results','discussion']);
const measurementRoles = new Set(['methods','results','discussion']);

export const NATURE_FIGURE_RULES = '每张图回答一个具体问题。同一组步骤、节点或比较只画一次，章节需要复用时交叉引用。结构、层级、依赖关系用分层或中心关系图，流程图留给确实需要说明步骤或决策的地方。用分区、层级、并列或其他与内容匹配的构图表达关系，确实需要说明顺序或决策时才画流程。直接出图时从完整 SVG 设计形状和位置，只有表达特定关系所必需时使用连线。实测类别对比用柱状图，有序变化用折线图，两个数值变量的关系用散点图。有适用的数据就优先画能看出差异的实测结果图。数据图绑定真实 CSV 或文稿表格列并说明单位。上传的照片、截图等仅作为其实际记录对象的图片使用。无证据支持的图位只在确实影响论文论证且需要作者提供时保留。题注交代对象、条件和指标，正文说明图里的关键关系。实验未做时，示意图和题注明确标明所画的是设计或验证方案。';

const results = '围绕要回答的研究问题组织结果。把主要发现和必要的验证证据放在正文。文字说明图表中真正支持结论的比较及其条件，保留关键数字，不逐项重复表格。已有材料只有方案时写验证安排。';
const discussion = '把相互关联的发现合起来解释，说明它们与已有研究的关系。区分直接得到的结果、证据支持的解释和仍待检验的推测。局限写清限制了哪条结论，以及在什么条件下不能外推。';
const polishing = '保持本轮指定的语言和改动范围。优先理顺句子间的论证关系，再处理用词和句式。核对术语、缩写、数字、单位与限定语。翻译时按目标语言表达，同时保持原有结论的确定程度。';
const statistics = '核对独立观测单位、样本量与重复测量的区别。使比较条件、指标单位、有效样本、误差线或区间定义在方法、结果和图表中对应。只报告已有记录中的分析，保留不显著或不确定的发现，把确需补充的实测信息留给相应待办。';

export function thesisNatureInstructions(role, action, requested, { figure = false, quantitative = false, figureOutput = true } = {}) {
  const use = (id, instruction) => ({ skill:skillsById.get(id), instruction });
  if (action === 'polish') return [use('nature-polishing',polishing)];
  const writes = writingActions.has(action);
  if (!writes && action !== 'review') return [];

  const selected = [];
  if (writes && discussionRoles.has(role) && (action !== 'revise' || requested.includes('nature-writing'))) {
    selected.push(use('nature-writing',role === 'results' ? results : discussion));
  }
  if (role !== 'abstract' && (requested.includes('nature-statistics') || quantitative && measurementRoles.has(role))) {
    selected.push(use('nature-statistics',statistics));
  }
  if (figureOutput && role !== 'abstract' && (figure || requested.includes('nature-figure'))) {
    selected.push(use('nature-figure',NATURE_FIGURE_RULES));
  }
  return selected;
}

export function scopedThesisSkillIds(plan, chapterId, multiple) {
  const shared = Array.isArray(plan?.skillIds) ? plan.skillIds : [];
  const local = chapterId && plan?.chapterSkills && Object.hasOwn(plan.chapterSkills,chapterId) ? plan.chapterSkills[chapterId] : [];
  const applicable = multiple ? shared.filter(id => !skillsById.has(id)) : shared;
  return [...new Set([...applicable,...(Array.isArray(local) ? local : [])])];
}
