import { blockId } from './thesis-document.js';
import { THESIS_FONT_FAMILIES, THESIS_LINE_HEIGHTS, THESIS_PARAGRAPH_ATTRIBUTES, THESIS_TEXT_ATTRIBUTES, thesisFormatValue } from './thesis-editor-format.js';

const marks = ['bold', 'italic', 'underline'];
const markLabels = { bold:'加粗', italic:'斜体', underline:'下划线' };
const alignmentLabels = { left:'左对齐', center:'居中', right:'右对齐', justify:'两端对齐' };
const paragraphTypes = new Set(['paragraph', 'heading']);
const containers = new Set(['paragraph', 'heading', 'codeBlock', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'thesisTable', 'table', 'tableRow', 'tableHeader', 'tableCell']);

export const thesisFormatPlanInstructions = `- format：用户要求在现有文稿内调整字符或段落格式时直接调用。例：“把这段字体样式改成黑体”给 {"action":"format","destination":"manuscript","format":{"scope":"selection","attrs":{"fontFamily":"黑体"}}}。有选段时格式操作落到真实选区；明确改全稿时 scope 为 document；明确要改单独的整块段落或标题时 scope 为 blocks 并在顶层 blockIds 写实际块 ID。未能定位编辑目标时先询问范围。只问如何排版或只讨论样式时用 answer。不要改写正文来模拟格式，也不要声称已执行操作。attrs 只填写用户要求的字段。fontFamily 可用 ${THESIS_FONT_FAMILIES.join('、')}；fontSize 为磅数，小四为 12 磅；color 为六位十六进制颜色；bold、italic、underline 为布尔值；textAlign 为 left、center、right 或 justify；lineHeight 可用 ${THESIS_LINE_HEIGHTS.join('、')}；firstLineIndent 为 0 或 2 个字。`;

// A narrow shortcut keeps common unambiguous font requests independent of the model's ability
// to produce tool JSON. Longer or mixed instructions go through the normal planning conversation.
export function directThesisFontPlan(question, selectedExcerpt) {
  const match = /^(?:请|麻烦)?(?:帮我)?(?:把|将)?(整篇论文|整篇文稿|全文|全篇|选中文字|选中的文字|这段文字|这段|选段)?(?:的)?(?:中文)?(?:字体(?:样式)?|样式)?(?:统一)?(?:改成|改为|设为|设置成|设置为|换成|换为|调整为)([^，。！？；\n]+)[。！]?$/u.exec(String(question || '').trim());
  if (!match) return null;
  const fontFamily = THESIS_FONT_FAMILIES.find(name => name.toLowerCase() === match[2].trim().toLowerCase());
  const documentScope = ['整篇论文','整篇文稿','全文','全篇'].includes(match[1]);
  if (!fontFamily || (!selectedExcerpt && !documentScope)) return null;
  return { action:'format', destination:'manuscript', format:{ scope:selectedExcerpt ? 'selection' : 'document', attrs:{ fontFamily } } };
}

function formatAttributes(attrs) {
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs) || !Object.keys(attrs).length) throw Error('请指定要调整的字体、字号或段落格式。');
  const validated = {};
  for (const [key, raw] of Object.entries(attrs)) {
    if (marks.includes(key) && typeof raw === 'boolean') validated[key] = raw;
    else if (THESIS_TEXT_ATTRIBUTES.includes(key) || THESIS_PARAGRAPH_ATTRIBUTES.includes(key)) {
      const value = thesisFormatValue(key, raw);
      if (value !== null) validated[key] = value;
      else throw Error('指定的格式值超出了文稿编辑器支持的范围。');
    } else throw Error('本次请求包含文稿编辑器尚不支持的格式。');
  }
  return validated;
}

function formatTextMarks(node, attrs) {
  const existing = node.marks || [];
  const updated = existing.filter(mark => !(marks.includes(mark.type) && attrs[mark.type] === false));
  for (const key of marks) {
    if (attrs[key] === true && !updated.some(mark => mark.type === key)) updated.push({ type:key });
  }
  const textStyle = existing.find(mark => mark.type === 'thesisTextStyle');
  const changes = THESIS_TEXT_ATTRIBUTES.filter(key => Object.hasOwn(attrs, key) && textStyle?.attrs?.[key] !== attrs[key]);
  if (changes.length) {
    const style = { type:'thesisTextStyle', attrs:{ ...textStyle?.attrs, ...Object.fromEntries(changes.map(key => [key, attrs[key]])) } };
    if (textStyle) updated[updated.indexOf(textStyle)] = style;
    else updated.push(style);
  }
  if (existing.length === updated.length && existing.every((mark, index) => mark === updated[index])) return node;
  const result = { ...node };
  if (updated.length) result.marks = updated;
  else delete result.marks;
  return result;
}

// Offsets are ProseMirror positions local to the top-level block's content. Each
// leaf atom occupies one position, and nested containers have opening/closing tokens.
function formatBlock(root, range, attrs) {
  const from = range?.from ?? 0, to = range?.to ?? Infinity;
  let pos = 0, textFound = false;
  function visit(node, parentIsParagraph = false) {
    const start = pos;
    if (node.type === 'text') {
      pos += node.text.length;
      if (!parentIsParagraph || pos <= from || start >= to) return [node];
      textFound = true;
      const changed = formatTextMarks(node, attrs);
      if (changed === node) return [node];
      const first = Math.max(0, from - start), last = Math.min(node.text.length, to - start);
      return [
        ...(first ? [{ ...node, text:node.text.slice(0,first) }] : []),
        { ...changed, text:node.text.slice(first,last) },
        ...(last < node.text.length ? [{ ...node, text:node.text.slice(last) }] : [])
      ];
    }
    if (!node.content && !containers.has(node.type)) {
      pos++;
      return [node];
    }
    if (node !== root) pos++;
    const paragraph = paragraphTypes.has(node.type);
    const original = node.content || [];
    const content = original.flatMap(child => visit(child, paragraph));
    if (node !== root) pos++;
    let result = original.length === content.length && original.every((child, i) => child === content[i]) ? node : { ...node, content };
    if (paragraph && (range ? start < to && pos > from : true)) {
      const keys = THESIS_PARAGRAPH_ATTRIBUTES.filter(key => Object.hasOwn(attrs, key) && node.attrs?.[key] !== attrs[key]);
      if (keys.length) result = { ...result, attrs:{ ...node.attrs, ...Object.fromEntries(keys.map(key => [key, attrs[key]])) } };
    }
    return [result];
  }
  const [node] = visit(root);
  if (range && (to > pos || !textFound)) throw Error('选中文字的位置已变化，请重新选择要排版的原文。');
  return { node, textFound };
}

function formatDescription(attrs) {
  return Object.entries(attrs).map(([key,value]) => {
    if (marks.includes(key)) return (value ? '' : '取消') + markLabels[key];
    if (key === 'fontFamily') return value;
    if (key === 'fontSize') return value + ' 磅';
    if (key === 'color') return '文字颜色 ' + value;
    if (key === 'textAlign') return alignmentLabels[value];
    if (key === 'lineHeight') return value + ' 倍行距';
    return value ? '首行缩进 2 字' : '无首行缩进';
  }).join('、');
}

export function applyThesisAgentFormat(doc, plan, { selectedExcerpt, selectionRanges } = {}) {
  const attrs = formatAttributes(plan?.format?.attrs);
  const scope = selectedExcerpt ? 'selection' : plan?.format?.scope;
  if (!['selection','blocks','document'].includes(scope)) throw Error('请说明要排版的选段、段落或整篇文稿。');
  const ids = scope === 'selection' ? selectedExcerpt?.blockIds : plan.blockIds;
  const blocks = new Map(doc.content.map(node => [blockId(node), node]));
  const ranges = new Map();
  if (scope === 'selection') {
    if (!ids?.length || !Array.isArray(selectionRanges) || ids.length !== selectionRanges.length) throw Error('请重新选中要排版的文字，再使用此选段。');
    for (const range of selectionRanges) {
      if (!ids.includes(range.id) || ranges.has(range.id) || !Number.isInteger(range.from) || !Number.isInteger(range.to) ||
          range.from < 0 || range.from >= range.to || JSON.stringify(blocks.get(range.id)) !== range.original) {
        throw Error('选中文字的位置已变化，请重新选择要排版的原文。');
      }
      ranges.set(range.id, range);
    }
  } else if (scope === 'blocks' && (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !blocks.has(id)))) {
    throw Error('请指定文稿中要调整格式的段落或标题。');
  }
  const targets = scope === 'document' ? null : new Set(ids);
  const updatedIds = [];
  let textFound = false;
  const content = doc.content.map(original => {
    const id = blockId(original);
    if (targets && !targets.has(id)) return original;
    const formatted = formatBlock(original, ranges.get(id), attrs);
    textFound ||= formatted.textFound;
    if (formatted.node !== original) updatedIds.push(id);
    return formatted.node;
  });
  const target = { selection:'所选文字', document:'全文', blocks:'指定段落' }[scope];
  if (!updatedIds.length && !textFound) return { doc, updatedIds, reply:'指定范围内没有可以设置该格式的正文。' };
  return { doc:updatedIds.length ? { ...doc, content } : doc, updatedIds,
    reply:updatedIds.length ? `已为${target}设置${formatDescription(attrs)}。` : `${target}已使用${formatDescription(attrs)}。` };
}
