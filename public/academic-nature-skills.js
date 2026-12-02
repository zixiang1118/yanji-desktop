// Browser adaptations of the pinned Nature Skills documentation (Apache-2.0).
// The license and exact reviewed sources are in ./skill-sources/nature-writing-workbench/.
const repo = 'Yuan1z0825/nature-skills';
const commit = 'c6701dbea29afa7c596d029b957b7edc92130ea5';
const url = `https://github.com/${repo}`;

export const ACADEMIC_NATURE_SOURCE = Object.freeze({repo, commit, url, stars:54841, starsCheckedAt:'2026-11-24'});

const skills = {
  draft: {
    id:'nature-writing', name:'论文起草', purpose:'用可追溯的证据组织研究问题、贡献和各章节。',
    rule:'先明确研究问题、可支持的核心贡献及适用边界，再组织段落；每段只承担一个论证任务，把关键论断放在依据附近。首次投稿、章节正文和研究计划按各自任务组织。',
  },
  polish: {
    id:'nature-polishing', name:'学术润色', purpose:'先修段落逻辑，再精简表达并保持学术含义。',
    rule:'先校正段落功能、信息顺序和衔接，再精简语言。锁定术语、缩写、单位、数值精度和引用；调整措辞时保持研究范围和确定性，局部修改保留无关内容。',
  },
  review: {
    id:'nature-reviewer', name:'稿件自查', purpose:'定位缺项、证据断点和超出数据的论断。',
    rule:'仅对可见稿件或资料进行一次自查。把问题定位到具体论断、方法或证据，说明它对结论的影响和如何核对或修复；区分阻碍理解或验证的问题与文字建议。',
  },
};

export const ACADEMIC_NATURE_SKILLS = Object.freeze(Object.values(skills).map(({id,name,purpose}) =>
  Object.freeze({id,name,purpose,url:`${url}/blob/${commit}/skills/${id}/SKILL.md`})));

const chapterRules = {
  abstract:'压缩为研究问题、核心方法、已支持的主要发现及有限意义。逐项对齐全文，按目标期刊安排结构。',
  introduction:'从问题及其重要性收束到有证据的具体缺口，再交代本研究的问题和贡献。避免逐篇罗列。',
  methods:'按研究对象、设计、流程和分析组织可复现信息。区分实际执行的方法与尚待确认的方案。',
  results:'按主张及证据顺序报告发现。准确交代比较对象、分母和不确定性，推断和解释留给讨论。',
  discussion:'从主要发现进入解释和文献比较，检查替代解释、适用条件及限制，压缩重复结果。',
  conclusion:'直接回答研究问题并保留证据边界。结尾收束已有论证，避免增加新的主张或数据。',
};

export function academicNatureInstructions(task, chapterIds = []) {
  const skill = skills[task];
  const chapters = chapterIds.filter(id => Object.hasOwn(chapterRules,id));
  return '\n\n[YANJI_NATURE_SKILLS]\n自动应用 ' + skill.id + '。' + skill.rule +
    ' 以作者材料为依据，缺失之处明确标注，保持论断强度与证据相称。按目标期刊、作者指定语言和本次请求规定的输出格式执行。' +
    ' 使用社区 Skill 的写作方法，稿件参考文献仅引用实际研究来源。审读意见应基于本次可见的材料。' +
    chapters.map(id => `\n${id}：${chapterRules[id]}`).join('');
}

export function academicNatureChatTask(instruction) {
  if (/检查(?:缺项|本章|本节|稿件|正文|论文)|核查|审读|审稿|自查|预审|nature-reviewer|(?<!literature )\breview\b|\baudit\b/i.test(instruction)) return 'review';
  if (/润色|文字精简|语言编辑|nature-polishing|\bpolish\b|\bcopyedit\b/i.test(instruction)) return 'polish';
  return 'draft';
}
