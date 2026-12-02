import { THESIS_PARAGRAPH_ATTRIBUTES, THESIS_TEXT_ATTRIBUTES, thesisFormatAttrs } from './thesis-editor-format.js';
import { replaceWritingCitations, writingCitations } from './writing-citations.js';
import { manuscriptKeywordPrefix } from './manuscript-keywords.js';

const blocks = ['paragraph','heading','blockquote','codeBlock','bulletList','orderedList','table','horizontalRule'];
const inline = ['text','hardBreak'];
const children = new Map([
  ['doc',blocks], ['paragraph',inline], ['heading',inline], ['codeBlock',['text']], ['blockquote',blocks],
  ['bulletList',['listItem']], ['orderedList',['listItem']], ['listItem',blocks],
  ['table',['tableRow']], ['tableRow',['tableHeader','tableCell']], ['tableCell',blocks], ['tableHeader',blocks],
]);
const simpleMarks = new Set(['bold','italic','underline','strike','code']);

// Only the editor schema and validated formatting values may enter a restored paper.
export function safeAcademicRichDoc(value) {
  let nodes = 0, characters = 0;
  function visit(node, depth) {
    if (!node || ++nodes > 100_000 || depth > 40) throw Error();
    const {type} = node, result = {type};
    if (type === 'text') {
      if (typeof node.text !== 'string' || !node.text.length || (characters += node.text.length) > 100_000) throw Error();
      result.text = node.text;
      const marks = (node.marks || []).slice(0,8).flatMap(mark => {
        if (simpleMarks.has(mark.type)) return [{type:mark.type}];
        if (mark.type === 'thesisTextStyle') return [{type:mark.type,attrs:thesisFormatAttrs(THESIS_TEXT_ATTRIBUTES,mark.attrs)}];
        if (mark.type === 'link' && typeof mark.attrs?.href === 'string' && mark.attrs.href.length <= 8192 && /^(https?:\/\/|mailto:)/i.test(mark.attrs.href)) {
          return [{type:'link',attrs:{href:mark.attrs.href}}];
        }
        return [];
      });
      if (marks.length) result.marks = marks;
    } else if (children.has(type)) {
      const allowed = children.get(type), content = node.content || [];
      if (!Array.isArray(content) || !content.every(child => allowed.includes(child?.type))) throw Error();
      if (!content.length && !['paragraph','heading','codeBlock'].includes(type)) throw Error();
      if (content.length) result.content = content.map(child => visit(child,depth+1));
      const attrs = inline === allowed ? thesisFormatAttrs(THESIS_PARAGRAPH_ATTRIBUTES,node.attrs) : {};
      if (type === 'paragraph' && node.attrs?.keywordFormatted === true) attrs.keywordFormatted = true;
      if (type === 'heading') attrs.level = [1,2,3].includes(node.attrs?.level) ? node.attrs.level : 1;
      if (type === 'orderedList' && Number.isSafeInteger(node.attrs?.start)) attrs.start = node.attrs.start;
      if (type === 'tableCell' || type === 'tableHeader') {
        for (const key of ['colspan','rowspan']) if (Number.isInteger(node.attrs?.[key]) && node.attrs[key] > 1 && node.attrs[key] <= 100) attrs[key] = node.attrs[key];
      }
      if (Object.keys(attrs).length) result.attrs = attrs;
    } else if (type !== 'hardBreak' && type !== 'horizontalRule') throw Error();
    return result;
  }
  try { return value?.type === 'doc' ? visit(value,0) : null; } catch { return null; }
}

export function manuscriptParagraphFormat(node) {
  const runs = (node.content || []).map(child => {
    const marks = child.marks || [];
    const style = marks.find(mark => mark.type === 'thesisTextStyle');
    return {text:child.type === 'hardBreak' ? '\n' : child.text || '',
      ...thesisFormatAttrs(THESIS_TEXT_ATTRIBUTES,style?.attrs),
      ...Object.fromEntries(marks.filter(mark => simpleMarks.has(mark.type)).map(mark => [mark.type,true])),
      ...(marks.some(mark => mark.type === 'link') && {href:marks.find(mark => mark.type === 'link').attrs.href})};
  });
  return {text:runs.map(run => run.text).join(''),runs,attrs:thesisFormatAttrs(THESIS_PARAGRAPH_ATTRIBUTES,node.attrs),
    ...(node.attrs?.keywordFormatted && {keywordFormatted:true})};
}

function documentBlocks(node) {
  const content = node.content || [];
  switch (node.type) {
    case 'paragraph':
    case 'heading':
    case 'codeBlock': {
      const line = manuscriptParagraphFormat(node);
      const marker = node.type === 'heading' ? '#'.repeat(node.attrs.level) + ' ' : '';
      const source = node.type === 'codeBlock' ? ['```',line.text,'```'].join('\n') : marker + line.text;
      return [{source,paragraph:line,...(node.type === 'heading' && {headingLevel:node.attrs.level})}];
    }
    case 'horizontalRule': return [{source:'---'}];
    case 'blockquote': return content.flatMap(documentBlocks).map(block => ({...block,source:block.source.replace(/^/gm,'> ')}));
    case 'bulletList':
    case 'orderedList': {
      const entries = content.flatMap((item,index) => item.content.flatMap(documentBlocks).map((block,part) => {
        const marker = node.type === 'orderedList' ? ((node.attrs?.start ?? 1) + index) + '. ' : '- ';
        return {...block,source:(part ? '  ' : marker) + block.source.replace(/\n/g,'\n  '),list:true};
      }));
      return entries;
    }
    case 'table': {
      const cells = content.map(row => row.content.map(cell => {
        const parts = cell.content.flatMap(documentBlocks);
        return parts.length === 1 && parts[0].paragraph ? parts[0].paragraph : {text:parts.map(part => part.source).join(' '),attrs:{}};
      }));
      const rowText = row => '| ' + row.map(cell => cell.text.replace(/\|/g,'\\|').replace(/\n/g,' ')).join(' | ') + ' |';
      const rows = cells.map(rowText);
      rows.splice(1,0,'| ' + cells[0].map(() => '---').join(' | ') + ' |');
      return [{source:rows.join('\n'),cells}];
    }
    default: return content.flatMap(documentBlocks);
  }
}

export function academicRichText(doc) {
  const blocks = documentBlocks(doc);
  return blocks.map((block,index) => (index ? block.list && blocks[index-1].list ? '\n' : '\n\n' : '') + block.source).join('');
}

export function academicPlainDoc(text) {
  const content = String(text || '').replace(/\r\n?/g,'\n').split('\n\n').map(block => ({type:'paragraph',
    content:block.split('\n').flatMap((line,index) => [...(index ? [{type:'hardBreak'}] : []),...(line ? [{type:'text',text:line}] : [])])}));
  return {type:'doc',content};
}

// Attach presentation to the lines that survived export cleanup and reference renumbering.
// Offsets keep identical text in different chapters or paragraphs independent.
export function recordAcademicParagraphFormats(formats, startLine, exported, doc, citation) {
  const numbered = text => replaceWritingCitations(text,citation);
  const resolve = line => {
    if (!line) return undefined;
    const hits = writingCitations(line.text);
    let at = 0, index = 0;
    const runs = line.runs?.map(run => {
      const start = at, end = at + run.text.length;
      let text = '';
      while (index < hits.length && hits[index].start < end) {
        const hit = hits[index];
        if (hit.start >= start) text += line.text.slice(at,hit.start) + citation(hit);
        at = Math.min(hit.end,end);
        if (hit.end > end) break;
        index++;
      }
      text += line.text.slice(at,end);
      at = end;
      return {...run,text};
    });
    return {...line,text:numbered(line.text),runs};
  };
  let offset = 0, line = startLine;
  for (const block of documentBlocks(doc)) {
    const source = numbered(block.source).trim();
    if (!source) continue;
    const at = exported.indexOf(source,offset);
    if (at < 0) continue;
    line += exported.slice(offset,at).split('\n').length - 1;
    if ((at === 0 || exported[at-1] === '\n') && (at + source.length === exported.length || exported[at+source.length] === '\n')) {
      const paragraph = resolve(block.paragraph);
      formats.set(line,{paragraph,headingLevel:block.headingLevel,cells:block.cells?.map(row => row.map(resolve))});
      if (paragraph?.keywordFormatted && paragraph.text.includes('\n')) {
        // Word writes each keyword line as its own paragraph, including editor soft breaks.
        let runs = [], index = line;
        const finishLine = () => {
          const text = runs.map(run => run.text).join('');
          if (manuscriptKeywordPrefix(text)) formats.set(index,{paragraph:{...paragraph,text,runs}});
          runs = [];
          index++;
        };
        for (const run of paragraph.runs) {
          for (const [part,text] of run.text.split('\n').entries()) {
            if (part) finishLine();
            if (text) runs.push({...run,text});
          }
        }
        finishLine();
      }
    }
    line += source.split('\n').length - 1;
    offset = at + source.length;
  }
}
