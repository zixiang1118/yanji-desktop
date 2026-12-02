import {
  isThesisBackMatterHeading, isThesisReferencesHeading, thesisHeading, thesisHeadingKey,
  thesisId, thesisImportedNumber, thesisNodeText, thesisParagraph
} from './thesis-document.js';

const THESIS_IMPORT_LIMIT = 500_000;

const roles = new Map([
  ['摘要', 'abstract'], ['中文摘要', 'abstract'], ['英文摘要', 'abstract'], ['abstract', 'abstract'],
  ['绪论', 'introduction'], ['引言', 'introduction'], ['introduction', 'introduction'],
  ['相关工作', 'related-work'], ['相关研究', 'related-work'], ['文献综述', 'related-work'],
  ['研究方法', 'methods'], ['方法', 'methods'], ['实验设计', 'methods'],
  ['系统设计', 'design'], ['系统实现', 'design'], ['实验结果', 'results'],
  ['结果', 'results'], ['结果与分析', 'results'], ['实验结果与分析', 'results'],
  ['讨论', 'discussion'], ['discussion', 'discussion'],
  ['结论', 'conclusion'], ['总结', 'conclusion'], ['结论与展望', 'conclusion'], ['conclusion', 'conclusion']
]);

function heading(title, level = 1) {
  const number = thesisImportedNumber(title);
  const role = isThesisReferencesHeading(title) ? 'references' : roles.get(thesisHeadingKey(title)) || 'other';
  const section = thesisHeading({
    id: thesisId(), title, level: Math.min(3, level), role,
    numbered: !number && !/^第[一二三四五六七八九十百零〇\d]+[章节]/u.test(title) && role !== 'abstract' && !isThesisBackMatterHeading(title) && title !== '正文'
  });
  section.attrs.imported = true;
  return section;
}

function textHeading(line) {
  const marked = /^(#{1,6})[ \t]+(.+)$/.exec(line);
  if (marked) return heading(marked[2].trim(), marked[1].length);
  if (line.length > 100 || /[。！？；.!?;]$/u.test(line)) return null;
  const number = thesisImportedNumber(line);
  if (number || /^第[一二三四五六七八九十百零〇\d]+[章节]/u.test(line)) {
    return heading(line, number ? number.split('.').length : 1);
  }
  return roles.has(thesisHeadingKey(line)) || isThesisBackMatterHeading(line) ? heading(line) : null;
}

function finishImport(content, title = '', notices = []) {
  if (!content.some(node => node.type !== 'heading' && thesisNodeText(node).trim())) {
    throw new Error('没有读到正文。请选择包含正文的 Word 文档，或粘贴已写好的段落。');
  }
  if (content[0].type !== 'heading') content.unshift(heading('正文'));
  const chapters = [];
  for (const node of content) {
    if (node.type === 'heading') {
      chapters.push({ title: thesisNodeText(node), level: node.attrs.level, excerpt: '' });
    } else if (!chapters.at(-1).excerpt) {
      chapters.at(-1).excerpt = thesisNodeText(node).trim().slice(0, 84);
    }
  }
  return { doc: { type: 'doc', content }, title: title.trim().slice(0, 200), chapters, notices };
}

function validateLength(text) {
  if (text.length > THESIS_IMPORT_LIMIT) throw new Error('文稿超过 50 万字符。请先按章节拆分，再导入要继续编辑的部分。');
}

export function importThesisText(text) {
  validateLength(text);
  const lines = text.replace(/^\uFEFF/u, '').split(/\r\n?|\n/u).map(line => line.trim()).filter(Boolean);
  return finishImport(lines.map(line => textHeading(line) || thesisParagraph(line)));
}

const inlineMarks = { B: 'bold', STRONG: 'bold', I: 'italic', EM: 'italic', U: 'underline', S: 'strike', STRIKE: 'strike' };

function wordInline(nodes, marks = []) {
  return Array.from(nodes).flatMap(node => {
    if (node.nodeType === 3) return node.textContent ? [{ type: 'text', text: node.textContent, ...(marks.length ? { marks } : {}) }] : [];
    if (node.nodeType !== 1 || node.tagName === 'IMG') return [];
    if (node.tagName === 'BR') return [{ type: 'hardBreak' }];
    const mark = inlineMarks[node.tagName];
    return wordInline(node.childNodes, mark && !marks.some(item => item.type === mark) ? [...marks, { type: mark }] : marks);
  });
}

function wordParagraph(element) {
  return { ...thesisParagraph(), content: wordInline(element.childNodes) };
}

function wordList(element) {
  return {
    type: element.tagName === 'OL' ? 'orderedList' : 'bulletList',
    attrs: { thesisId: thesisId(), ...(element.tagName === 'OL' ? { start: element.start || 1 } : {}) },
    content: Array.from(element.children).filter(child => child.tagName === 'LI').map(item => {
      const sublists = Array.from(item.children).filter(child => /^(OL|UL)$/u.test(child.tagName));
      const text = Array.from(item.childNodes).filter(node => !sublists.includes(node));
      return { type: 'listItem', content: [{ ...thesisParagraph(), content: wordInline(text) }, ...sublists.map(wordList)] };
    })
  };
}

function wordTable(element) {
  const rows = Array.from(element.rows).map((row, index) => ({
    type: 'tableRow',
    content: Array.from(row.cells).map(cell => ({
      type: index === 0 || cell.tagName === 'TH' ? 'tableHeader' : 'tableCell',
      attrs: { colspan: cell.colSpan, rowspan: cell.rowSpan || 1 },
      content: cell.querySelector('p') ? Array.from(cell.querySelectorAll('p')).map(wordParagraph) : [wordParagraph(cell)]
    }))
  })).filter(row => row.content.length);
  if (!rows.length) return null;
  return {
    type: 'thesisTable', attrs: { thesisId: thesisId(), caption: '', missing: '' },
    content: [{ type: 'table', content: rows }]
  };
}

export function importThesisWord({ html, warnings = [], name }) {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  validateLength(body.textContent);
  const content = [];
  let title = '';
  for (const element of body.children) {
    const text = element.textContent.trim();
    if (element.classList.contains('thesis-import-title') && text && !title && !content.length) {
      title = text;
    } else if (/^H[1-6]$/u.test(element.tagName) && text) {
      content.push(heading(text, Number(element.tagName[1])));
    } else if (element.tagName === 'TABLE') {
      const table = wordTable(element);
      if (table) content.push(table);
    } else if (/^(OL|UL)$/u.test(element.tagName) && text) {
      content.push(wordList(element));
    } else if (text) {
      const section = textHeading(text);
      content.push(section || wordParagraph(element));
    }
  }
  return finishImport(content, title || name?.replace(/\.docx$/iu, '') || '', warnings);
}

