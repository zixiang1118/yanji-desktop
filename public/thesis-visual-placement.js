import { blockId, thesisBibliographyBlocks, thesisDocumentIndex, thesisNodeText } from './thesis-document.js';
import { thesisBlockEntries } from './thesis-evidence.js';
import { pendingVisualKinds } from './thesis-pending-visual.js';

const quoteLocation = /(?:在|根据|基于|依据|参照|紧跟|原文[：:]?)\s*[“「"]([^”」"\n]+)[”」"]/gu;
const directInsertion = /^(?:请|麻烦)?(?:帮我)?(?:根据|基于|依据|给|为|在)?(?:这个|这里|这段(?:文字|话|内容)?|选段|所选(?:文字|段落)|该段)?(?:后面|之后|后|下面)?[，,\s]*(?:插入|加上|添加|配上|补上|配)(?:一[张幅个份]?|个)?(架构图|示意图|流程图|结构图|框架图|关系图|图片|插图|图|对比表|汇总表|表格|表)[。！!]?$/u;

export function directThesisVisualPlan(question) {
  const match = directInsertion.exec(question.trim());
  return match ? { action:'insertVisual', destination:'manuscript', kind:match[1].includes('表') ? 'table' : 'figure' } : null;
}

function chooseLocation(message = '请先在文稿中选中作为依据的段落，或从「图表与待补」选择要填入的位置。') {
  return Object.assign(new Error(message), { name:'ThesisVisualLocationError' });
}

function quotedParagraph(entries, question) {
  const quotes = [...question.matchAll(quoteLocation)].map(match => match[1].trim()).filter(Boolean);
  if (quotes.length !== 1) throw chooseLocation();
  const matches = entries.filter(({ node }) => node.type === 'paragraph' && thesisNodeText(node).includes(quotes[0]));
  if (matches.length !== 1) throw chooseLocation('这句原文无法唯一定位到正文中的一个段落。请在文稿中选中目标段落后再插入。');
  return { entries:matches, excerpt:quotes[0] };
}

function selectedParagraphs(entries, excerpt, ranges) {
  const ids = excerpt.blockIds || [];
  const start = entries.findIndex(entry => entry.id === ids[0]);
  const selected = entries.slice(start, start + ids.length);
  if (start < 0 || !ids.length || ranges?.length !== ids.length || selected.length !== ids.length ||
      !selected.every(({ id, node, chapter }, index) => node.type === 'paragraph' && chapter === selected[0].chapter &&
        id === ids[index] && id === ranges[index].id && JSON.stringify(node) === ranges[index].original &&
        (ranges[index].chapterId === undefined || chapter === ranges[index].chapterId))) {
    throw chooseLocation('选段已变化，或跨越了章节和其他文稿对象。请重新选中同一节里连续的正文段落。');
  }
  return { entries:selected, excerpt:excerpt.text };
}

function namedPendingSlot(paper, question) {
  if (!/待补|图位|表位/u.test(question)) return null;
  const names = [...question.matchAll(/[“「"]([^”」"\n]+)[”」"]/gu)].map(match => match[1].trim());
  if (names.length !== 1) return null;
  const issues = thesisDocumentIndex(paper.doc,paper.materials).missing;
  const matches = issues.filter(issue => {
    if (!['object','placeholder'].includes(issue.code)) return false;
    const node = paper.doc.content.find(node => blockId(node) === issue.id);
    return [issue.label,node?.attrs?.caption].includes(names[0]);
  });
  if (matches.length > 1) throw chooseLocation('有多处同名待补项，请在「图表与待补」选择要填入的那一处。');
  if (!matches.length) return null;
  const { id, chapterId } = matches[0];
  return { id, chapterId:chapterId || '', original:JSON.stringify(paper.doc.content.find(node => blockId(node) === id)) };
}

export function locateThesisVisual(paper, { kind, question, pending, selectedExcerpt, selectionRanges, before = false }) {
  if (!['table','figure'].includes(kind)) throw chooseLocation('请选择要生成示意图还是表格。');
  const bibliography = thesisBibliographyBlocks(paper.doc, { includeImported:true });
  const entries = thesisBlockEntries(paper.doc).filter(entry => !bibliography.has(entry.id));
  if (!pending) pending = namedPendingSlot(paper,question);
  const selected = selectedExcerpt && selectedParagraphs(entries,selectedExcerpt,selectionRanges);
  let anchor, excerpt, caption = '', detail = '', rows, op;
  if (pending) {
    const position = entries.findIndex(entry => entry.id === pending.id);
    anchor = entries[position];
    const issue = thesisDocumentIndex(paper.doc,paper.materials).missing.find(item => item.id === pending.id && ['object','placeholder'].includes(item.code));
    if (!anchor || !issue || (pending.chapterId !== undefined && pending.chapterId !== anchor.chapter) ||
        JSON.stringify(anchor.node) !== pending.original || !pendingVisualKinds(issue,anchor.node).includes(kind)) {
      throw chooseLocation('这个待补位置已变化或需要原始资料，请在「图表与待补」里重新选择。');
    }
    const previous = entries.slice(0,position).findLast(entry => entry.chapter === anchor.chapter && entry.node.type === 'paragraph');
    const following = entries.slice(position + 1).find(entry => entry.chapter === anchor.chapter && entry.node.type === 'paragraph');
    excerpt = selected?.excerpt || [previous && thesisNodeText(previous.node).slice(-1800), following && thesisNodeText(following.node).slice(0,900)].filter(Boolean).join('\n');
    caption = anchor.node.attrs?.caption || '';
    detail = [issue.label,issue.detail,issue.remaining].filter(Boolean).join('\n');
    const table = anchor.node.type === 'thesisTable' ? anchor.node.content?.[0] : anchor.node;
    if (table?.type === 'table') rows = table.content.map(row => row.content.map(thesisNodeText));
    op = 'replace';
  } else {
    const source = selected || quotedParagraph(entries,question);
    const destination = /在\s*[“「"]([^”」"\n]+)[”」"]\s*(?:这段(?:话|文字)?)?(?:的)?(?:之?[前后]|[上下]方)/u.exec(question);
    if (selected && destination && !source.entries.some(({node}) => thesisNodeText(node).includes(destination[1]))) {
      throw chooseLocation('消息中指定的位置与当前选段不同，请选中要放置图表的那一段。');
    }
    anchor = before ? source.entries[0] : source.entries.at(-1);
    excerpt = source.excerpt;
    op = before ? 'before' : 'after';
  }
  const position = paper.doc.content.indexOf(anchor.node);
  const neighbour = op === 'after' ? paper.doc.content[position + 1] : op === 'before' ? paper.doc.content[position - 1] : null;
  const heading = entries.find(entry => entry.id === anchor.chapter);
  return { targetId:anchor.id, chapterId:anchor.chapter, section:thesisNodeText(heading?.node), op,
    neighbourId:blockId(neighbour) || '', original:JSON.stringify(anchor.node), excerpt, caption, detail, rows,
    figureKind:anchor.node.type === 'thesisFigure' ? anchor.node.attrs.kind : undefined };
}

function fillTable(original, generated) {
  const table = original.type === 'thesisTable' ? original.content[0] : original;
  const filled = generated.content[0];
  const merged = table.content.some(row => row.content.some(cell => cell.attrs?.colspan > 1 || cell.attrs?.rowspan > 1));
  if (merged && (table.content.length !== filled.content.length || table.content.some((row,r) => row.content.length !== filled.content[r].content.length))) {
    throw chooseLocation('生成的行列与原表的合并单元格不匹配，请在原表中核对要填写的单元格。');
  }
  const content = filled.content.map((row, r) => {
    const previous = table.content[r];
    if (!previous) return row;
    return { ...previous, content:row.content.map((cell, c) => {
      const old = previous.content[c];
      if (!old) return cell;
      return thesisNodeText(old) === thesisNodeText(cell) ? old : { ...old, content:cell.content };
    }) };
  });
  return { ...generated, content:[{ ...filled, ...(table.attrs && { attrs:table.attrs }), content }] };
}

export function placeThesisVisual(paper, request, expected, generated) {
  const live = locateThesisVisual(paper,request);
  if (JSON.stringify(live) !== JSON.stringify(expected)) throw chooseLocation('生成期间目标段落或待补位置已变化。请核对当前文稿后重新选择位置。');
  const position = paper.doc.content.findIndex(node => blockId(node) === live.targetId);
  const original = paper.doc.content[position];
  let node = generated;
  if (live.op === 'replace') {
    if (['table','thesisTable'].includes(original.type)) node = fillTable(original,generated);
    const width = original.type === 'thesisFigure' && original.attrs.width;
    node = { ...node, attrs:{ ...node.attrs, ...(width && {width}), thesisId:live.targetId } };
  }
  const content = [...paper.doc.content];
  content.splice(position + (live.op === 'after' ? 1 : 0), live.op === 'replace' ? 1 : 0, node);
  return { doc:{ ...paper.doc, content }, id:blockId(node) };
}
