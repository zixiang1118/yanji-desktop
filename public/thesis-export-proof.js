import { blockId, THESIS_EDITORIAL_MARKERS, thesisDocumentIndex, thesisHasFigure, thesisNodeText } from './thesis-document.js';

const tokens = /\[\[\s*(pending|ref|cite)\s*:\s*([\w-]+(?:\r?\n[ \t]*[\w-]+)*)(?:@([1-9]\d{0,4}))?\s*\]\]/gu;
const duplicatePrefix = /([图表式])\s*\1(?=[ \t　]*(?:[（(]\s*)?\d)/gu;
const dangling = /(?:已|分别|均)?在\s*(?:和|与|及)\s*中(?:展开|说明|给出|讨论|列出|阐述|介绍)/gu;
const editorialNote = /(?:本段|本节|此处)\s*留待[^。！？\n]{0,110}?(?:补写|回填|补入)/gu;
const ordinal = /(?:^|[。！？\n])\s*(第[一二三四五六七八九十百零\d]+项(?:工作|任务|研究内容))\s*(?:是|为|[：:])/gu;
const codeMark = node => node.marks?.some(mark => mark.type === 'code');
const proofText = node => node.type === 'hardBreak' ? '\n' : node.text;
const proofRun = node => node.type === 'hardBreak' || node.type === 'text' && !codeMark(node);
const sample = (text, at, length) => text.slice(Math.max(0,at - 18),at + length + 18).trim();

// Match across rich-text runs without flattening the formatting on either side of an edit.
function reviseRuns(nodes, report, { prefix = null, scalar = false } = {}) {
  const text = nodes.map(proofText).join('');
  const edits = [];
  const literals = [...text.matchAll(/(`+)[^\n]*?\1/gu)].map(hit => [hit.index,hit.index + hit[0].length]);
  const claimed = (start,end) => [...literals,...edits.map(edit => [edit.start,edit.end])].some(([a,b]) => a < end && b > start);
  function match(hit, code, label, replacement, fixed = true) {
    const start = hit.index, end = start + hit[0].length;
    if (claimed(start,end)) return;
    report(code,label,sample(text,start,hit[0].length),fixed);
    if (replacement !== undefined) edits.push({ start,end,replacement });
  }
  for (const hit of text.matchAll(tokens)) {
    const [,kind,wrappedId,page] = hit;
    const id = wrappedId.replace(/\s+/gu,'');
    if (id.length > 100) continue;
    if (kind === 'pending' && !page) {
      const from = hit.index, to = from + hit[0].length;
      const wraps = [['（','）'],['(',')']].some(([left,right]) => text[from - 1] === left && text[to] === right);
      const found = wraps ? {0:text.slice(from - 1,to + 1),index:from - 1} : hit;
      const separateWords = /[a-z\d]/iu.test(text[found.index - 1] || '') && /[a-z\d]/iu.test(text[found.index + found[0].length] || '');
      match(found,'pending-token','正文含待补标记',separateWords ? { type:'text',text:' ' } : null);
    } else if (!scalar && (kind === 'cite' || kind === 'ref' && !page)) {
      const node = kind === 'cite' ? { type:'thesisCitation',attrs:{ refId:id,page:page ? Number(page) : null } }
        : { type:'thesisCrossref',attrs:{ targetId:id } };
      match(hit,'inline-token','文字中的引用已还原为文稿引用',node);
    }
  }
  for (const hit of text.matchAll(THESIS_EDITORIAL_MARKERS)) match(hit,'pending-token','正文含待补标记',null);
  for (const hit of text.matchAll(duplicatePrefix)) match(hit,'reference-prefix','交叉引用的前缀重复',{ type:'text',text:hit[1] });
  if (prefix) {
    const hit = prefix.exec(text);
    if (hit) match(hit,'duplicate-number','手写编号与自动编号重复',null);
  }
  for (const hit of text.matchAll(/^\s*([1-9]\d{0,2})(?:[.．][ \t]+|、[ \t]*)\1(?:[.．][ \t]+|、[ \t]*)/gmu)) {
    match(hit,'duplicate-number','行首序号重复',{ type:'text',text:hit[0].replace(/(\d+[.．、]\s*)\d+[.．、]\s*$/u,'$1') });
  }
  for (const hit of text.matchAll(editorialNote)) match(hit,'editorial-note','正文仍有给作者的补写说明',undefined,false);
  for (const hit of text.matchAll(/\[\[\s*(?:pending|ref|cite)\s*:/gu)) {
    match(hit,'incomplete-token','引用或待补标记需要核对',undefined,false);
  }
  if (!edits.length) return nodes;
  edits.sort((a,b) => a.start - b.start);
  let offset = 0, cursor = 0;
  const result = [];
  for (const node of nodes) {
    const end = offset + proofText(node).length;
    let at = offset;
    while (cursor < edits.length && edits[cursor].start < end) {
      const edit = edits[cursor];
      if (edit.start >= offset) {
        if (at < edit.start) result.push({ ...node,text:text.slice(at,edit.start) });
        if (edit.replacement) result.push({ ...edit.replacement,...(node.marks ? { marks:node.marks } : {}) });
      }
      at = Math.min(end,edit.end);
      if (edit.end > end) break;
      cursor++;
    }
    if (at < end) result.push(node.type === 'hardBreak' ? node : { ...node,text:text.slice(at,end) });
    offset = end;
  }
  return result;
}

export function thesisExportProof(paper) {
  const index = thesisDocumentIndex(paper.doc,paper.materials);
  const chapters = new Map(index.chapters.map(chapter => [chapter.id,chapter]));
  const excluded = new Set((paper.doc?.content || []).filter(node => node.type === 'thesisFigure' && !thesisHasFigure(node.attrs)).map(blockId));
  const sources = new Set((paper.materials || []).filter(item => item.kind === 'reference').map(item => item.id));
  const issues = [];
  const sectionOrdinals = new Set();
  let context = { chapter:'论文标题',chapterId:'',anchorId:'' };
  const report = (code,label,detail,fixed) => issues.push({ ...context,code,label,detail,fixed });
  function checkReferences(value) {
    for (const hit of value.matchAll(dangling)) report('dangling-reference','指代缺少对应章节或对象',sample(value,hit.index,hit[0].length),false);
  }
  const scalar = value => {
    const cleaned = reviseRuns([{type:'text',text:value}],report,{ scalar:true }).map(node => node.text).join('');
    checkReferences(cleaned);
    return cleaned;
  };
  const info = { ...paper.info,title:scalar(paper.info?.title || '') };

  function inline(content,prefix) {
    const parts = [];
    for (let i = 0; i < content.length;) {
      const node = content[i];
      if (!proofRun(node)) {
        parts.push(node);
        i++;
        continue;
      }
      let end = i + 1;
      while (end < content.length && proofRun(content[end])) end++;
      parts.push(...reviseRuns(content.slice(i,end),report,{ prefix:i === 0 ? prefix : null }));
      i = end;
    }
    for (let i = 0; i < parts.length; i++) {
      const node = parts[i];
      if (node.type === 'thesisCitation' && !sources.has(node.attrs?.refId)) {
        report('missing-citation','文献引用缺少对应来源',node.attrs?.refId || '',false);
      }
      if (node.type !== 'thesisCrossref') continue;
      const id = node.attrs?.targetId;
      const target = index.labels.get(id);
      if (excluded.has(id) || !target && (!chapters.has(id) || index.bibliographyBlocks.has(id))) {
        report('missing-crossref','交叉引用缺少可导出的目标',id || '',false);
        continue;
      }
      const previous = parts[i - 1];
      const label = target?.label?.[0];
      if (previous?.type === 'text' && !codeMark(previous) && label && previous.text.trimEnd().endsWith(label)) {
        report('reference-prefix','交叉引用的前缀重复',previous.text.slice(-18) + target.label,true);
        parts[i - 1] = { ...previous,text:previous.text.trimEnd().slice(0,-1) };
      }
    }
    checkReferences(parts.map(node => node.type === 'text' && !codeMark(node) ? node.text : '…').join(''));
    return parts.filter(node => node.type !== 'text' || node.text);
  }

  function visit(node,prefix) {
    if (node.type === 'codeBlock' || node.type === 'thesisPending') return node;
    let attrs = node.attrs;
    for (const key of ['caption','sourceCredit']) {
      if (typeof attrs?.[key] === 'string') attrs = { ...attrs,[key]:scalar(attrs[key]) };
    }
    if (!Array.isArray(node.content)) return attrs === node.attrs ? node : { ...node,attrs };
    let content;
    if (node.type === 'paragraph' || node.type === 'heading') content = inline(node.content,prefix);
    else if (node.type === 'orderedList' || node.type === 'bulletList') {
      content = node.content.map((item,i) => {
        const number = (node.attrs?.start || 1) + i;
        const listPrefix = node.type === 'orderedList'
          ? new RegExp('^\\s*(?:' + number + '(?:[.．][ \\t]+|、[ \\t]*)|[（(]' + number + '[）)]\\s*)','u')
          : /^\s*•\s*/u;
        return { ...item,content:(item.content || []).map((child,j) => visit(child,j === 0 ? listPrefix : null)) };
      });
    } else content = node.content.map(child => visit(child));
    return { ...node,...(attrs ? { attrs } : {}),content };
  }

  const content = [];
  for (const node of paper.doc?.content || []) {
    const id = blockId(node);
    const chapter = node.type === 'heading' ? chapters.get(id) : null;
    context = { chapter:chapter?.title || context.chapter,chapterId:chapter?.id || context.chapterId,anchorId:id || context.chapterId };
    if (chapter) sectionOrdinals.clear();
    if (node.type === 'paragraph') {
      const prose = (node.content || []).map(part => part.type === 'text' && !codeMark(part) ? part.text : ' ').join('');
      for (const hit of prose.matchAll(ordinal)) {
        if (sectionOrdinals.has(hit[1])) report('repeated-ordinal','本节有重复的事项序号',sample(prose,hit.index,hit[0].length),false);
        sectionOrdinals.add(hit[1]);
      }
    }
    if (node.type === 'thesisPending') {
      report('pending-block','待补事项已移出导出正文',node.attrs?.label || '待补事项',true);
      continue;
    }
    const number = chapter?.number?.replace(/\./gu,'\\.');
    const prefix = number ? new RegExp('^\\s*' + number + '(?:[.．、]\\s*|\\s+)(?=\\p{L})','u') : null;
    const revised = visit(node,prefix);
    const emptied = node.type === 'paragraph' && node.content?.length && !revised.content.length;
    if (!emptied) content.push(revised);
  }
  return { paper:{ ...paper,info,doc:{ ...paper.doc,content } },issues };
}
