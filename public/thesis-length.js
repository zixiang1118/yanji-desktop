import { ThesisModelOutputError, blockId, thesisBodyEnd, thesisModelText, thesisWordCount } from './thesis-document.js';

export const THESIS_LENGTH_PART = 1650;
const countLabel = value => value.toLocaleString('zh-CN');

export const thesisLengthInstructions = `documentLength 专门记录用户要求的全文总字数。没有全文数字约束时返回 null。只根据论文的写作要求和本轮真实请求判断。附件原文、叙述当前字数、单章或摘要字数、样本数都不是全文目标。将单位换算成整数，例如“约 1.2 万字”给 {"target":12000}，“最多两万字”给 {"max":20000}，“至少八千字”给 {"min":8000}，明确区间给 {"min":18000,"max":20000}，必须精确到某字数时令 min 和 max 相同。中英文按文稿字数统计口径计算，汉字逐字计数，外文按词计数。`;

// Literal quantities help the planner notice numbers, without deciding their scope.
export function thesisLengthClues(value) {
  return (String(value || '').normalize('NFKC').match(/(?:\d+(?:\.\d+)?\s*[千万kKwW]?|[零〇一二两三四五六七八九十百千万]+)\s*(?:字(?![段符])|词|words?\b)/giu) || []).slice(-12);
}

export function readThesisLength(result, clues = []) {
  const spec = result.documentLength;
  if (spec === null || spec === undefined && !clues.length) return null;
  const whole = value => Number.isSafeInteger(value) && value > 0;
  const invalid = () => new ThesisModelOutputError('未能确认全文字数要求。', '请返回合法的 documentLength，按全文要求填写整数目标或上下限，单章、引文和数据中的数字不算全文要求。');
  if (!spec || typeof spec !== 'object' || !['target','min','max'].some(key => whole(spec[key]))) throw invalid();
  if (['target','min','max'].some(key => spec[key] != null && !whole(spec[key]))) throw invalid();
  const target = spec.target ?? spec.max ?? spec.min;
  const min = spec.min ?? (spec.target != null ? Math.ceil(target * 0.95) : 0);
  const max = spec.max ?? spec.target ?? null;
  if (target < min || max !== null && target > max) throw invalid();
  return { target, min, max };
}

export function thesisLengthGap(goal, count) {
  return goal ? Math.max(0, goal.min - count, count - (goal.max ?? Infinity)) : 0;
}

export function thesisLengthSatisfied(goal, count) {
  return thesisLengthGap(goal,count) === 0;
}

export function thesisLengthLabel(goal) {
  if (goal.min === goal.max) return `${countLabel(goal.min)} 字`;
  if (!goal.min) return `不超过 ${countLabel(goal.max)} 字`;
  if (goal.max === null) return `至少 ${countLabel(goal.min)} 字`;
  return `${countLabel(goal.min)}–${countLabel(goal.max)} 字`;
}

export function verifyThesisLength(goal, count) {
  if (!thesisLengthSatisfied(goal,count)) {
    throw new ThesisModelOutputError(`实测全文 ${countLabel(count)} 字，目标为 ${thesisLengthLabel(goal)}。本轮未完成字数调整。`,
      `按文稿统计口径核对目标 ${thesisLengthLabel(goal)}。`);
  }
}

function thesisLengthAim(goal) {
  if (goal.max === null) return goal.target + Math.max(1, Math.round(goal.target * 0.025));
  return goal.min ? Math.round((goal.min + goal.max) / 2) : Math.round(goal.max * 0.975);
}

export function thesisDraftWordTarget(goal, counted, weights, outlineWeight) {
  const aim = thesisLengthAim(goal);
  const nominal = aim * weights[0] / outlineWeight;
  const remaining = weights.reduce((sum, weight) => sum + weight, 0);
  const estimate = (aim - counted) * weights[0] / remaining;
  // Leave room for each unwritten section without shifting the full deficit into the last one.
  return Math.max(1, Math.round(Math.min(nominal * 1.5, Math.max(nominal / 2, estimate))));
}

export function thesisPartBudget(goal, counted, weights, plannedWords) {
  const remaining = Math.max(0, (goal.max ?? Infinity) - counted);
  const aim = plannedWords ?? thesisLengthAim(goal);
  const share = weights[0] / weights.reduce((total, weight) => total + weight, 0);
  const target = Math.min(remaining, Math.max(0, Math.round((aim - counted) * share)));
  const tolerance = Math.max(4, Math.round(target * 0.12));
  const min = weights.length === 1 ? Math.max(0, goal.min - counted) : Math.max(0, target - tolerance);
  // Keep a little of the remaining budget for each unwritten part.
  const max = weights.length === 1 && goal.max !== null ? remaining
    : Math.min(Math.max(0, remaining - weights.length + 1), Math.max(min, target + tolerance));
  return { target:Math.max(min, Math.min(max,target)), min, max };
}

export function verifyThesisPart(budget, blocks) {
  const count = thesisWordCount({ content:blocks });
  if (count >= budget.min && count <= budget.max) return;
  const message = `这一部分有 ${count} 字，目标是 ${budget.min}–${budget.max} 字。`;
  const error = new ThesisModelOutputError(message, `${message} 调整这一部分的篇幅，保留主要事实、实测数据和引文。`);
  error.contextRepair = { measuredWords:count };
  error.recovery = '直接重写本段内容，使实测篇幅进入 lengthBudget 的范围。删减重复和铺垫，篇幅不足时展开已有论证。';
  throw error;
}

export function thesisLengthGroups(doc) {
  const groups = [], current = [];
  let chapter, chars = 0, weight = 0;
  const flush = () => {
    if (current.length) groups.push({ chapter, paragraphs:current.splice(0), weight });
    weight = 0;
    chars = 0;
  };
  // Group only ordinary prose. Headings, lists, quotations, figures, tables and equations stay in place.
  for (const node of doc.content.slice(0, thesisBodyEnd(doc))) {
    const id = blockId(node);
    const text = node.type === 'paragraph' && id && thesisModelText(node);
    const words = text ? thesisWordCount({ content:[node] }) : 0;
    if (!words) {
      flush();
      if (node.type === 'heading') chapter = { id, title:thesisModelText(node), role:node.attrs?.role, level:node.attrs?.level || 1 };
      continue;
    }
    if (chars + text.length > 4900) flush();
    current.push({ id, text });
    weight += words;
    chars += text.length;
  }
  flush();
  return groups;
}

