import { thesisReferenceText } from './thesis-format.js';
import { sanitizeFigureSvg } from './figure-output.js';
import { formatManuscriptKeywordParagraph } from './manuscript-keywords.js';

export const THESIS_ROLES = Object.freeze({
  abstract: '摘要', introduction: '引言与背景', 'related-work': '相关研究',
  methods: '研究方法', design: '方案与实现', results: '结果与验证',
  discussion: '讨论', conclusion: '结论', other: '其他'
});

export const THESIS_MATERIALS = Object.freeze({ reference: '参考文献', template: '论文模板', related: '相关资料' });
export const THESIS_OBJECTS = new Set(['thesisFigure', 'thesisTable', 'thesisEquation']);
const identifier = /^[\w-]{1,100}$/;
const sizeLimit = 120;
const figureLabel = { thesisFigure: '图', thesisTable: '表', thesisEquation: '式' };
const textValue = (value, limit = 9000) => typeof value === 'string' ? value.trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '') : '';
export const thesisBrokenText = value => typeof value === 'string' && /[\uFFFD\p{Cs}]/u.test(value);
export const THESIS_EDITORIAL_MARKERS = /（待补文献来源）|\[待补来源\]|[【〔]待补(?:[:：][^】〕\n]*)?[】〕]/gu;
export const thesisCleanText = value => String(value ?? '').replace(THESIS_EDITORIAL_MARKERS, '');
export const thesisHasFigure = attrs => Boolean(attrs.assetId || attrs.datasetId || attrs.tableId || attrs.diagram || attrs.svg);
const captionNumber = /^(?:[图表]|figure|table)[ \t　]*[0-9０-９]+(?:[.\-–—][0-9０-９]+)*(?=$|[\s.：:、])[\s.：:、]*/iu;
export const thesisObjectCaption = value => String(value ?? '').trim().replace(captionNumber, '');
export const thesisId = () => globalThis.crypto.randomUUID();
export const blockId = node => node?.attrs?.thesisId;
export const escapeThesis = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export class ThesisModelOutputError extends Error {
  constructor(message, detail) {
    super(message);
    this.name = 'ThesisModelOutputError';
    this.detail = detail;
  }
}

export function thesisParagraph(text = '', id = thesisId()) {
  return { type: 'paragraph', attrs: { thesisId: id }, content: text ? [{ type: 'text', text }] : [] };
}

export function thesisHeading(section) {
  return { type: 'heading', attrs: { thesisId: section.id, level: section.level, role: section.role, numbered: section.numbered }, content: [{ type: 'text', text: section.title }] };
}

export function createThesis(fields, materials = []) {
  return {
    id: thesisId(), updatedAt: new Date().toISOString(), revision: 0,
    info: { ...Object.fromEntries(Object.entries({ title: 200, student: 100, studentNo: 60, advisor: 100, team: 140, department: 160, projectId: 100, requirements: 4500 }).map(([name, limit]) => [name, textValue(fields[name], limit)])), researchScope: fields.researchScope === 'off' ? 'off' : 'on' },
    materials, doc: { type: 'doc', content: [thesisParagraph()] }, messages: [], versions: [], outline: [], drafted: [], stage: 'setup'
  };
}

export function thesisNodeText(node) {
  if (node?.type === 'text') return node.text || '';
  if (node?.type === 'hardBreak') return '\n';
  if (node?.type === 'thesisInlineMath') return node.attrs.latex;
  return (node?.content || []).map(thesisNodeText).join('');
}

export function thesisModelText(node) {
  if (!node || typeof node !== 'object') return '';
  const { type, attrs, content } = node;
  if (type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (type === 'hardBreak') return '\n';
  if (type === 'thesisCitation' && attrs?.refId) return `[[cite:${attrs.refId}${attrs.page ? '@' + attrs.page : ''}]]`;
  if (type === 'thesisCrossref' && attrs?.targetId) return `[[ref:${attrs.targetId}]]`;
  if (type === 'thesisInlineMath' && attrs?.latex) return `\\(${attrs.latex}\\)`;
  if (!Array.isArray(content)) return '';
  if (type === 'bulletList' || type === 'orderedList') {
    return content.map((item, index) => {
      const marker = type === 'orderedList' ? ((attrs?.start || 1) + index) + '.' : '-';
      return marker + ' ' + thesisModelText(item).replace(/\n/g, '\n  ');
    }).join('\n');
  }
  const separator = type === 'blockquote' ? '\n\n' : type === 'listItem' ? '\n' : '';
  return content.map(thesisModelText).join(separator);
}

export function thesisHeadingKey(title) {
  return title.normalize('NFKC').trim().toLowerCase()
    .replace(/^(?:第[一二三四五六七八九十百\d]+[章节]\s*|\d+(?:\.\d+)*(?:[.、]\s*|\s+))/u, '')
    .replace(/[:\s]+$/u, '');
}

export function thesisImportedNumber(title) {
  const text = title.trim().normalize('NFKC');
  const decimal = /^(?!0)(\d{1,3}(?:\.\d{1,3}){1,2})\.?\s*(?=[\p{L}(])/u.exec(text)?.[1];
  const integer = /^(?!0)(\d{1,3})(?:[.、]\s*|\s+)(?=[\p{L}(])/u.exec(text)?.[1];
  if (decimal || integer) return decimal || integer;
  const chinese = /^第\s*([一二三四五六七八九十\d]+)\s*章/u.exec(text)?.[1];
  if (!chinese) return '';
  if (/^\d+$/u.test(chinese)) return String(Number(chinese));
  const digits = '零一二三四五六七八九';
  if (chinese.length === 1) return String(chinese === '十' ? 10 : digits.indexOf(chinese));
  const [tens, ones] = chinese.split('十');
  return tens.length <= 1 && ones?.length <= 1 ? String((tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0)) : '';
}

export function isThesisBackMatterHeading(title, role) {
  if (['bibliography', 'references', 'acknowledgments', 'acknowledgements', 'appendix'].includes(role)) return true;
  // Legacy manuscripts can store a reference list or appendix as an ordinary heading.
  const key = thesisHeadingKey(title);
  return ['参考文献', '参考文献列表', '引用文献', '文献目录', '致谢', 'references', 'bibliography', 'works cited', 'acknowledgments', 'acknowledgements'].includes(key)
    || /^(?:附录\s*[a-z0-9一二三四五六七八九十]*|appendix(?:\s+[a-z0-9]+)?|appendices)(?:$|[\s:、.])/u.test(key);
}

export function isThesisReferencesHeading(title, role) {
  return ['bibliography','references'].includes(role) ||
    ['参考文献','参考文献列表','引用文献','文献目录','references','bibliography','works cited'].includes(thesisHeadingKey(title));
}

export function thesisBibliographyBlocks(doc, { includeImported = false } = {}) {
  const blocks = new Set();
  let level = 0;
  for (const node of doc?.content || []) {
    if (node.type === 'heading') {
      const title = thesisNodeText(node), depth = node.attrs?.level || 1;
      if (isThesisReferencesHeading(title,node.attrs?.role)) level = includeImported || !node.attrs?.imported ? depth : 0;
      else if (depth <= level || isThesisBackMatterHeading(title,node.attrs?.role)) level = 0;
    }
    if (level) blocks.add(blockId(node));
  }
  return blocks;
}

export function thesisVersionLabel(label) {
  if (['初稿','重新生成初稿','重新生成前'].includes(label)) return '初稿';
  if (['对话修改','对话修改前','对话续写','续写前','章节移动前'].includes(label)) return '对话修改';
  return '编辑修改';
}

export function thesisBodyEnd(doc) {
  const boundary = doc.content.findIndex(node => node.type === 'heading' && isThesisBackMatterHeading(thesisNodeText(node), node.attrs?.role));
  return boundary < 0 ? doc.content.length : boundary;
}

export function thesisSectionEnd(content, start, level) {
  const found = content.findIndex((node, index) => index > start && node.type === 'heading' && node.attrs.level <= level);
  return found < 0 ? content.length : found;
}

export function moveThesisChapter(doc, move) {
  const { chapterId, anchorId, position, numbered } = move || {};
  const locate = (nodes, id) => nodes.findIndex(node => node.type === 'heading' && blockId(node) === id);
  const content = [...doc.content];
  const start = locate(content, chapterId);
  const target = locate(content, anchorId);
  const level = content[start]?.attrs.level;
  const message = '无法确定章节移动位置，当前文稿已保留。';
  if (start < 0 || target < 0 || start === target || content[target].attrs.level !== level) {
    throw new ThesisModelOutputError(message, '需要两个不同的同级章节 ID。');
  }
  if (!['before', 'after'].includes(position) || numbered !== undefined && typeof numbered !== 'boolean') {
    throw new ThesisModelOutputError(message, '章节位置应指定为前面或后面，编号设置应为布尔值。');
  }
  const moved = content.splice(start, thesisSectionEnd(content, start, level) - start);
  const anchor = locate(content, anchorId);
  const insertion = position === 'after' ? thesisSectionEnd(content, anchor, level) : anchor;
  if (numbered !== undefined) moved[0] = { ...moved[0], attrs:{ ...moved[0].attrs, numbered } };
  content.splice(insertion, 0, ...moved);
  return { type:'doc', content };
}

export function stableThesisDocument(doc) {
  const seen = new Set();
  return { type: 'doc', content: (doc?.content?.length ? doc.content : [thesisParagraph()]).map(node => {
    const current = blockId(node);
    const id = identifier.test(current || '') && !seen.has(current) ? current : thesisId();
    seen.add(id);
    if (node.type === 'table') {
      const { caption = '', missing = '', taskKey, priority, impact, remaining } = node.attrs || {};
      return { type:'thesisTable', attrs:{ thesisId:id, caption, missing, taskKey, priority, impact, remaining }, content:[node] };
    }
    return current === id ? node : { ...node, attrs: { ...node.attrs, thesisId: id } };
  }) };
}

export const THESIS_OUTLINE_LIMIT = 40;

export function interpretThesisOutline(value) {
  if (!Array.isArray(value) || !value.length || value.length > THESIS_OUTLINE_LIMIT) throw Error('没有收到可用的论文目录，请重试。');
  const used = new Set();
  let parentDepth = 0;
  return value.map((section, index) => {
    const title = textValue(section?.title, 100).replace(/^(?:第[一二三四五六七八九十\d]+章\s*|\d+(?:\.\d+)*[.、]?\s+)/u, '');
    if (!title) throw Error('生成的目录包含空章节，请重试。');
    const proposed = textValue(section?.id, 85);
    const id = identifier.test(proposed) && !used.has(proposed) ? proposed : `section-${index + 1}-${thesisId().slice(0, 8)}`;
    used.add(id);
    const role = Object.hasOwn(THESIS_ROLES, section.role) ? section.role : 'other';
    const requestedLevel = ['1','2','3'].includes(String(section.level)) ? Number(section.level) : 1;
    const level = role === 'abstract' ? 1 : Math.max(1, Math.min(requestedLevel, parentDepth + 1));
    parentDepth = role === 'abstract' ? 0 : level;
    return { id, title, role, level, numbered: section.numbered !== false && role !== 'abstract', brief: textValue(section.brief, 400) };
  });
}

export function addThesisSection(doc, title, parentId = '') {
  const content = [...doc.content];
  const bodyEnd = thesisBodyEnd(doc);
  const parent = parentId ? content.findIndex(node => node.type === 'heading' && blockId(node) === parentId) : -1;
  if (parentId && (parent < 0 || parent >= bodyEnd || content[parent].attrs.role === 'abstract' || content[parent].attrs.level >= 3)) throw Error('请选择正文中的一级或二级标题作为上级。');
  const name = textValue(title, 100);
  if (!name) throw Error('请填写章节标题。');
  const parentLevel = parentId ? Number(content[parent].attrs.level) : 0;
  const index = parentId ? Math.min(bodyEnd, thesisSectionEnd(content, parent, parentLevel)) : bodyEnd;
  const id = thesisId();
  content.splice(index, 0, thesisHeading({ id, title:name, role:'other', level:parentLevel + 1, numbered:true }), thesisParagraph());
  return { doc:{ type:'doc', content }, id };
}

function wordCountText(node) {
  if (node.type === 'text') return node.text || '';
  if (node.type === 'thesisPending') return '';
  if (['hardBreak','thesisInlineMath','thesisCitation','thesisCrossref'].includes(node.type)) return ' ';
  const inline = ['heading','paragraph','codeBlock'].includes(node.type);
  const content = (node.content || []).map(wordCountText).join(inline ? '' : ' ');
  return node.attrs?.caption ? content + ' ' + node.attrs.caption : content;
}

export function thesisWordCount(doc) {
  const references = thesisBibliographyBlocks(doc, { includeImported:true });
  let count = 0;
  for (const block of doc?.content || []) {
    if (references.has(blockId(block)) || block.type === 'thesisFigure' && !thesisHasFigure(block.attrs)) continue;
    const text = thesisCleanText(wordCountText(block)).replace(/\p{Script=Han}/gu, ' $& ');
    count += text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:[.'’‐-][\p{L}\p{N}\p{M}]+)*/gu)?.length || 0;
  }
  return count;
}

export function referenceRecord(material, style) {
  return thesisReferenceText(material, style);
}

function taskText(value) {
  return String(value || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/[.!?。！？]+$/u,'');
}

export function thesisTableHasData(node) {
  const table = node?.type === 'thesisTable' ? node.content?.[0] : node;
  const rows = table?.content;
  return Boolean(table?.type === 'table' && rows?.length > 1 && rows.every(row => row.content?.length &&
    row.content.every(cell => {
      const value = thesisNodeText(cell).trim();
      return value && !/^(?:待补|待填|待核实)$/u.test(value);
    })));
}

export function thesisObjectMissing(node) {
  const attrs = node.attrs || {};
  if (node.type === 'thesisFigure') return thesisHasFigure(attrs) ? '' : attrs.missing || '请提供该图所需的原图或绘图数据。';
  if ((node.type === 'thesisTable' || node.type === 'table') && thesisTableHasData(node)) return '';
  return attrs.missing || '';
}

export function thesisTaskKey(item) {
  if (item.taskKey) return item.category + ':request:' + item.taskKey;
  if (item.code === 'placeholder') return item.category + ':note:' + taskText(item.label) + ':' + taskText(item.detail);
  if (item.sourceId) return item.category + ':' + item.code + ':' + item.sourceId;
  return item.category + ':' + item.code + ':' + item.id;
}

export function thesisTaskGroups(items) {
  const groups = new Map();
  for (const item of items) {
    const key = thesisTaskKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups].map(([key, locations]) => ({ key, item:locations[0], locations }));
}

export const THESIS_TASK_PRIORITIES = Object.freeze({ required:'必需', recommended:'建议补充', optional:'可选优化' });
const taskPriorityOrder = Object.keys(THESIS_TASK_PRIORITIES);
export const isThesisAuthorTask = item => ['material','confirmation'].includes(item.category);

export function thesisAuthorTasks(items) {
  return thesisTaskGroups(items.filter(isThesisAuthorTask)).map(group => ({
    ...group,
    item:group.locations.find(location => location.code === 'placeholder' && location.remaining) ||
      group.locations.find(location => location.remaining) || group.locations.find(location => location.code === 'placeholder') || group.item,
    priority:taskPriorityOrder[Math.min(...group.locations.map(location => {
      const index = taskPriorityOrder.indexOf(location.priority);
      return index < 0 ? 1 : index;
    }))]
  })).sort((first,second) => taskPriorityOrder.indexOf(first.priority) - taskPriorityOrder.indexOf(second.priority));
}

export function thesisPendingCategory({ label = '', category }) {
  if (['evidence','content','material','confirmation'].includes(category)) return category;
  if (/引文|引用|题录|文献/.test(label)) return 'evidence';
  return /实验|实测|数据|样本|截图|图片|图表/.test(label) ? 'material' : 'content';
}

export function thesisPendingBlockKey(node) {
  if (node.type !== 'thesisPending') return '';
  return thesisTaskKey({ ...node.attrs, code:'placeholder', category:thesisPendingCategory(node.attrs) });
}

export function thesisDocumentIndex(doc, materials = []) {
  const references = new Map(materials.filter(item => item.kind === 'reference').map(item => [item.id, item]));
  const chapters = [], objects = [], missing = [], suggestions = [], cited = new Map(), labels = new Map();
  const bibliographyBlocks = thesisBibliographyBlocks(doc);
  const legacyCitations = new Map();
  const manualReferences = Boolean(doc?.content?.some(node => node.type === 'heading'
    && node.attrs?.imported && isThesisReferencesHeading(thesisNodeText(node), node.attrs.role)));
  const referenceBlocks = manualReferences ? thesisBibliographyBlocks(doc, { includeImported:true }) : bibliographyBlocks;
  let manualReferenceNumber = 0;
  const lookup = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
  if (referenceBlocks.size) {
    for (const node of doc?.content || []) {
      const id = blockId(node);
      if (node.type === 'heading' || !referenceBlocks.has(id)) continue;
      const entries = ['orderedList','bulletList'].includes(node.type) ? node.content : [node];
      for (const [index, entry] of entries.entries()) {
        const text = thesisNodeText(entry).normalize('NFKC').trim();
        const number = Number(text.match(/^\[(\d{1,4})\]/u)?.[1]);
        if (!bibliographyBlocks.has(id)) {
          const printed = number || Number(text.match(/^(\d{1,4})[.、]\s*/u)?.[1])
            || (node.type === 'orderedList' ? (node.attrs?.start || 1) + index : 0);
          manualReferenceNumber = Math.max(manualReferenceNumber, printed);
          continue;
        }
        if (!number || legacyCitations.has(number)) continue;
        const line = lookup(text);
        const matches = [...references.values()].filter(item => {
          const doi = lookup(item.bibliography?.doi);
          const title = lookup(item.bibliography?.title || item.name?.replace(/\.(pdf|docx|txt)$/iu,''));
          return (doi && line.includes(doi)) || (title.length >= 6 && line.includes(title));
        });
        legacyCitations.set(number, { source:matches.length === 1 ? matches[0] : undefined, text });
      }
    }
  }
  const counts = [0, 0, 0];
  let chapter = null, numberingContext = '', numberCounts = new Map(), anchorId = '';
  const issue = (id, code, category, label, detail = '', target = id, metadata = {}) => {
    missing.push({ id, code, category, label, detail, anchorId:target, chapter:chapter?.title || '', chapterId:chapter?.id, ...metadata });
  };
  const taskDetails = (attrs, category) => {
    const defaultPriority = category === 'confirmation' ? 'required' : 'recommended';
    return {
      ...(attrs.taskKey ? { taskKey:attrs.taskKey } : {}),
      ...(isThesisAuthorTask({category}) ? {
        priority:Object.hasOwn(THESIS_TASK_PRIORITIES,attrs.priority) ? attrs.priority : defaultPriority,
        ...(attrs.impact ? { impact:attrs.impact } : {}),
        ...(attrs.remaining ? { remaining:attrs.remaining } : {})
      } : {})
    };
  };
  const cite = material => {
    if (!cited.has(material.id)) cited.set(material.id, { number:manualReferenceNumber + cited.size + 1, material });
  };
  const collectInline = (node, block) => {
    if (node.type === 'thesisFigure' && node.attrs.sourceId) {
      const source = references.get(node.attrs.sourceId);
      if (source) cite(source);
      else issue(block,'citation','evidence','插图来源已缺失','核对图注中的原文和许可。',block,{sourceId:node.attrs.sourceId});
    }
    if (node.type === 'thesisCitation') {
      const id = node.attrs.refId;
      if (!references.has(id)) issue(block,'citation','evidence','引用来源已缺失','核对文献身份及对应论据。',block,{ sourceId:id });
      else cite(references.get(id));
    }
    if (node.type === 'text') {
      if (thesisCleanText(node.text) !== node.text) issue(block,'editorial-marker','content','旧版待补标记','核对相应文字，将补充说明移出论文正文。');
      if (legacyCitations.size) for (const match of node.text.matchAll(/\[(\d{1,4})\]/gu)) {
        const legacy = legacyCitations.get(Number(match[1]));
        if (!legacy) continue;
        if (legacy.source) cite(legacy.source);
        else issue(block,`legacy-reference-${match[1]}`,'evidence','未匹配的旧版引用',legacy.text.slice(0,350));
      }
    }
    for (const child of node.content || []) collectInline(child,block);
  };
  for (const node of doc?.content || []) {
    const id = blockId(node);
    if (node.type === 'heading') {
      const level = Math.max(1, Math.min(3, Number(node.attrs.level) || 1));
      let number = '';
      const originalNumber = node.attrs.imported && node.attrs.numbered === false
        ? thesisImportedNumber(thesisNodeText(node)) : '';
      if (originalNumber) {
        counts.fill(0);
        originalNumber.split('.').forEach((part, index) => { counts[index] = Number(part); });
      } else if (node.attrs.numbered !== false && !bibliographyBlocks.has(id)) {
        counts[level - 1]++;
        counts.fill(0, level);
        number = counts.slice(0, level).filter(Boolean).join('.');
      }
      const sectionNumber = originalNumber ? originalNumber.split('.')[0] : number;
      if ((originalNumber || level === 1) && sectionNumber !== numberingContext) {
        numberingContext = sectionNumber;
        numberCounts = new Map();
      }
      chapter = { id, title: thesisNodeText(node).trim() || '未命名章节', level, number, role: node.attrs.role || 'other' };
      chapters.push(chapter);
    }
    if (bibliographyBlocks.has(id)) continue;
    if ([thesisNodeText(node),node.attrs?.caption,node.attrs?.latex].some(thesisBrokenText)) {
      issue(id,'encoding','content','正文含异常字符','根据原文核对，无法确认原字时可改写对应句子。');
    }
    const attrs = node.attrs || {};
    const type = node.type === 'table' ? 'thesisTable' : node.type;
    const hiddenFigure = type === 'thesisFigure' && !thesisHasFigure(attrs);
    const preceding = anchorId || chapter?.id || '';
    if (THESIS_OBJECTS.has(type)) {
      const placeholder = hiddenFigure && attrs.placeholder;
      const current = (numberCounts.get(type) || 0) + 1;
      if (!placeholder) numberCounts.set(type,current);
      const number = placeholder ? '' : numberingContext ? `${numberingContext}-${current}` : String(current);
      const label = placeholder ? '待补图' : `${figureLabel[type]} ${number}`;
      const missingPart = thesisObjectMissing(node);
      const object = { id, type, label, number, caption:thesisObjectCaption(attrs.caption), chapter:chapter?.title || '',
        anchorId:hiddenFigure && !placeholder ? preceding : id, pending:Boolean(missingPart) };
      labels.set(id, object);
      objects.push(object);
      if (missingPart) issue(id,'object','material',label + (object.caption ? ' ' + object.caption : ''),
        missingPart,object.anchorId,taskDetails(attrs,'material'));
    }
    if (node.type === 'thesisPending') {
      const { label = '待补资料', detail = '' } = attrs;
      const category = thesisPendingCategory(attrs);
      if (attrs.suggested) {
        suggestions.push({ id, code:'placeholder', category, label, detail, chapter:chapter?.title || '',
          chapterId:chapter?.id, anchorId:preceding || id, ...taskDetails(attrs,category) });
      } else issue(id,'placeholder',category,label,detail,preceding || id,taskDetails(attrs,category));
    } else {
      if (!referenceBlocks.has(id)) collectInline(node,id);
      if (!hiddenFigure) anchorId = id;
    }
  }
  const findBroken = (node, id, section) => {
    if (node.type === 'thesisCrossref' && !labels.has(node.attrs.targetId)) {
      missing.push({ id, anchorId:id, code:'crossref', category:'content', label:'交叉引用的目标已缺失', chapter:section?.title, chapterId:section?.id });
    }
    for (const child of node.content || []) findBroken(child, id, section);
  };
  const chapterMap = new Map(chapters.map(item => [item.id,item]));
  for (const node of doc?.content || []) {
    const id = blockId(node);
    if (chapterMap.has(id)) chapter = chapterMap.get(id);
    if (!bibliographyBlocks.has(id)) findBroken(node,id,chapter);
  }
  const seen = new Set();
  return { chapters, objects, labels, cited, bibliographyBlocks, legacyCitations, manualReferences, suggestions,
    referenceTitle:manualReferences ? '新增参考文献' : '参考文献', missing:missing.filter(item => {
    const key = `${item.id}:${item.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) };
}

export function thesisInlineEntries(text, index) {
  const markers = new RegExp(`${THESIS_EDITORIAL_MARKERS.source}|\\[(\\d{1,4})\\]`, 'gu');
  return [...String(text ?? '').matchAll(markers)].flatMap(match => {
    const legacy = match[1] && index.legacyCitations.get(Number(match[1]));
    return match[1] && !legacy ? [] : [{ from:match.index, to:match.index + match[0].length, source:legacy?.source }];
  });
}

function inlineText(text, references) {
  const parts = [];
  const add = value => { if (value) parts.push({ type: 'text', text: value }); };
  const pattern = /\[\[cite:([\w-]{1,100})(?:@([1-9]\d{0,4}))?\]\]|\[\[ref:([\w-]{1,100})\]\]|\\\(([^\n]{1,1600}?)\\\)|\n/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    add(text.slice(offset, match.index));
    if (match[1]) {
      const reference = references.get(match[1]);
      const page = Number(match[2]);
      parts.push({ type: 'thesisCitation', attrs: { refId: match[1], page: page && page <= reference?.pages ? page : null } });
    } else if (match[3]) parts.push({ type: 'thesisCrossref', attrs: { targetId: match[3] } });
    else if (match[4]) parts.push({ type: 'thesisInlineMath', attrs: { latex: match[4] } });
    else parts.push({ type: 'hardBreak' });
    offset = match.index + match[0].length;
  }
  add(text.slice(offset));
  return parts;
}

export function thesisTable(rows, attrs = {}) {
  return {
    type: 'thesisTable', attrs: { thesisId: thesisId(), caption: '', missing: '', ...attrs },
    content: [{ type: 'table', content: rows.map((row, rowIndex) => ({ type: 'tableRow', content: row.map(cell => ({ type: rowIndex ? 'tableCell' : 'tableHeader', content: [thesisParagraph(String(cell ?? '').slice(0, 1200))] })) })) }]
  };
}

export function thesisDiagram(value) {
  if (!Array.isArray(value?.nodes)) return null;
  const nodes = [], positions = new Map();
  for (const [index,item] of value.nodes.slice(0,12).entries()) {
    const label = typeof item === 'string' ? textValue(item, 32) : textValue(item?.label, 32);
    if (!label) continue;
    positions.set(index,nodes.length);
    nodes.push(label);
  }
  if (!nodes.length) return null;
  const edges = Array.isArray(value.edges) ? value.edges.slice(0,24).filter(edge =>
    Array.isArray(edge) && edge.length === 2 && edge[0] !== edge[1] && edge.every(index => positions.has(index)))
    .map(edge => edge.map(index => positions.get(index))) : [];
  const { layout } = value;
  if (Array.isArray(value.groups) && !['radial','cycle'].includes(layout)) {
    const assigned = new Set(), groups = [];
    for (const group of value.groups.slice(0,6)) {
      const label = textValue(group?.label,32);
      if (!label || !Array.isArray(group.nodes)) continue;
      const members = [];
      for (const index of group.nodes.slice(0,12)) {
        const node = positions.get(index);
        if (node === undefined || assigned.has(node)) continue;
        assigned.add(node);
        members.push(node);
      }
      if (members.length) groups.push({ label, nodes:members });
    }
    if (groups.length) return { nodes, edges, layout:'layered', groups };
  }
  if (['horizontal','vertical'].includes(layout) || nodes.length >= 3 && ['radial','cycle'].includes(layout)) {
    return { nodes, edges, layout };
  }
  return { nodes, edges };
}

const listTypes = new Set(['list', 'bulletList', 'bullet_list', 'orderedList', 'ordered_list']);
const modelBlockTypes = new Set([...listTypes, 'paragraph', 'markdown', 'quote', 'blockquote', 'heading', 'table', 'figure', 'equation', 'pending']);
const textBlockFields = new Set(['id', 'type', 'text', 'content']);
const invalidRichText = detail => new ThesisModelOutputError('模型返回的列表或引文格式不完整。', detail);

function modelBlockText(value) {
  if (typeof value.text === 'string') return value.text;
  if (typeof value.content === 'string') return value.content;
  if (Array.isArray(value.content) && value.content.every(node => node?.type === 'text' && typeof node.text === 'string' || node?.type === 'hardBreak')) {
    return thesisModelText(value);
  }
  return '';
}

function modelBlockInput(value) {
  if (typeof value === 'string') return { type:'markdown', text:value };
  if (!value || typeof value !== 'object' || Array.isArray(value) || modelBlockTypes.has(value.type)) return value;
  // Map compatible structures by their payload, independently of the model's name for them.
  if (Array.isArray(value.rows) && value.rows.length && value.rows.every(Array.isArray)) return { ...value, type:'table' };
  if (textValue(value.latex)) return { ...value, type:'equation' };
  if (textValue(value.datasetId) && textValue(value.x) && textValue(value.y)) return { ...value, type:'figure', kind:'chart' };
  if (textValue(value.assetId)) return { ...value, type:'figure', kind:'image' };
  if (Array.isArray(value.diagram?.nodes)) return { ...value, type:'figure', kind:'diagram' };
  // A text wrapper has an editable representation. Other structures need a format repair.
  const text = modelBlockText(value);
  if (text.trim() && Object.keys(value).every(key => textBlockFields.has(key))) return { id:value.id, type:'markdown', text };
  return value;
}

function markdownTextBlocks(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const listLine = line => /^([ \t]*)([-+*]|\d{1,8}[.)])[ \t]+(\S.*)$/.exec(line || '');
  const quoteLine = line => /^ {0,3}>[ \t]?(.*)$/.exec(line || '');
  const indent = line => line[1].replace(/\t/g, '    ').length;
  const ordered = line => /^\d/.test(line[2]);
  const tableCells = line => {
    const source = line?.trim();
    if (!source?.includes('|')) return [];
    return source.replace(/^\|/u,'').replace(/(?<!\\)\|$/u,'').split(/(?<!\\)\|/u).map(cell => cell.trim().replace(/\\\|/gu,'|'));
  };
  const tableStart = index => {
    const headers = tableCells(lines[index]), separator = tableCells(lines[index + 1]);
    return headers.length > 1 && separator.length === headers.length && separator.every(cell => /^:?-{3,}:?$/u.test(cell));
  };
  let cursor = 0;

  function list(first, depth) {
    if (depth > 5) throw invalidRichText('列表嵌套过深，请使用较少层级。');
    const column = indent(first), numbered = ordered(first), items = [];
    let current = first;
    while (current && indent(current) === column && ordered(current) === numbered) {
      const item = { text:current[3], lists:[] };
      current = listLine(lines[++cursor]);
      while (current && indent(current) > column) {
        item.lists.push(list(current, depth + 1));
        current = listLine(lines[cursor]);
      }
      items.push(item);
    }
    return { type:'list', ordered:numbered, start:numbered ? Number.parseInt(first[2], 10) : 1, items };
  }

  const blocks = [];
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (!line.trim()) { cursor++; continue; }
    const hasCaption = captionNumber.test(line.trim()) && tableStart(cursor + 1);
    if (hasCaption || tableStart(cursor)) {
      const caption = hasCaption ? thesisObjectCaption(lines[cursor++]) : '';
      const rows = [tableCells(lines[cursor])];
      cursor += 2;
      for (let row = tableCells(lines[cursor]); row.length === rows[0].length; row = tableCells(lines[++cursor])) rows.push(row);
      blocks.push({ type:'table', caption, rows });
      continue;
    }
    const marker = listLine(line);
    if (marker) { blocks.push(list(marker, 0)); continue; }
    if (quoteLine(line)) {
      const quoted = [];
      for (let part = quoteLine(line); part; part = quoteLine(lines[cursor])) {
        quoted.push(part[1]);
        cursor++;
      }
      blocks.push({ type:'quote', text:quoted.join('\n') });
      continue;
    }
    const paragraph = [line];
    cursor++;
    while (lines[cursor]?.trim() && !listLine(lines[cursor]) && !quoteLine(lines[cursor]) && !tableStart(cursor) &&
      !(captionNumber.test(lines[cursor].trim()) && tableStart(cursor + 1))) paragraph.push(lines[cursor++]);
    blocks.push({ type:'paragraph', text:paragraph.join('\n') });
  }
  return blocks;
}

function modelList(value, paragraph, attrs = {}, depth = 0) {
  const items = value.items ?? value.content;
  if (!Array.isArray(items) || !items.length || items.length > sizeLimit || depth > 5) {
    throw invalidRichText('列表须有有效条目，items 可以是文字数组。');
  }
  const numbered = value.ordered === true || value.type === 'orderedList' || value.type === 'ordered_list';
  const start = Number(value.start ?? value.attrs?.start ?? 1);
  const content = items.map(item => {
    const parts = item?.type === 'listItem' ? item.content
      : [{ type:'paragraph', text:typeof item === 'string' ? item : item?.text }, ...(Array.isArray(item?.lists) ? item.lists : [])];
    if (!Array.isArray(parts) || parts[0]?.type !== 'paragraph') throw invalidRichText('列表条目必须以段落开头。');
    const children = parts.map(part => {
      if (listTypes.has(part?.type)) return modelList(part, paragraph, {}, depth + 1);
      if (part?.type !== 'paragraph') throw invalidRichText('列表条目支持段落和子列表。');
      const text = textValue(part.text) || (Array.isArray(part.content) ? thesisModelText(part) : '');
      if (!text.trim()) throw invalidRichText('列表条目缺少可写入的文字。');
      return paragraph(text);
    });
    return { type:'listItem', content:children };
  });
  return {
    type:numbered ? 'orderedList' : 'bulletList',
    attrs:numbered ? { ...attrs, start:Number.isSafeInteger(start) && start > 0 && start <= 99999999 ? start : 1 } : attrs,
    content
  };
}

export function thesisTableData(node) {
  const table = node?.type === 'thesisTable' ? node.content?.[0] : node;
  if (table?.type !== 'table' || !table.content?.length) return null;
  const rows = table.content.map(row => row.content.map(cell => thesisNodeText(cell).trim()));
  const [columns, ...values] = rows;
  const merged = table.content.some(row => row.content.some(cell => cell.attrs?.colspan > 1 || cell.attrs?.rowspan > 1));
  if (merged || !columns.length || columns.some(column => !column) || new Set(columns).size !== columns.length ||
    values.some(row => row.length !== columns.length)) return null;
  return { columns, rows:values.map(row => Object.fromEntries(columns.map((column,i) => [column,row[i]]))), rowCount:values.length };
}

export function thesisModelBlocks(raw, materials, { excludedIds = new Set(), namespace = '', includeHeadings = false, doc, optionalSuggestions = false, deferTableBinding = false } = {}) {
  const malformed = value => thesisBrokenText(value) || Boolean(value && typeof value === 'object' && Object.values(value).some(malformed));
  if (malformed(raw)) throw new ThesisModelOutputError('生成内容有异常字符，原文已保留。','替换字符或不完整的 Unicode 字符需要结合原文修正。仅重写有异常字符的输出，保留原有数据和引文。');
  const input = Array.isArray(raw) ? raw : [raw];
  if (raw == null || input.length > sizeLimit) throw new ThesisModelOutputError('模型没有返回可解析的文稿内容。', 'blocks 需要包含有效的文稿块或正文片段。');
  const refs = new Map(materials.filter(item => item.kind === 'reference').map(item => [item.id, item]));
  const related = new Map(materials.filter(item => item.kind === 'related').map(item => [item.id, item]));
  const ids = new Set(excludedIds);
  const paragraph = (value, attrs) => {
    const text = textValue(value).replace(/\[\[ref:([\w-]+)\]\]/g, (full, id) => namespace ? `[[ref:${namespace}-${id}]]` : full);
    return formatManuscriptKeywordParagraph({ type:'paragraph', ...(attrs ? { attrs } : {}), content:inlineText(text, refs) });
  };
  const expanded = input.map(modelBlockInput).flatMap(value => {
    if (value?.type !== 'markdown') return [value];
    const blocks = markdownTextBlocks(textValue(value.text));
    if (!blocks.length) throw invalidRichText('Markdown 文稿块缺少文字。');
    blocks[0].id = value.id;
    return blocks;
  });
  if (expanded.length > sizeLimit) throw invalidRichText('请把本节拆成较短的文稿块。');
  return expanded.map((value, index) => {
    if (!value || typeof value !== 'object') throw new ThesisModelOutputError('模型返回了无效的文稿块。', '文稿块必须是包含 type 的对象。');
    const namedId = textValue(value.id, 80);
    const requestedId = namespace ? `${namespace}-${namedId}` : namedId;
    const thesisIdValue = identifier.test(requestedId) && !ids.has(requestedId) ? requestedId : thesisId();
    ids.add(thesisIdValue);
    const attrs = { thesisId: thesisIdValue };
    const caption = thesisObjectCaption(textValue(value.caption,160));
    const missing = textValue(value.missing, 300);
    const rawTaskKey = textValue(value.taskKey,80).toLowerCase();
    const impact = textValue(value.impact,240);
    const task = {
      ...(/^[a-z0-9][a-z0-9-]*$/.test(rawTaskKey) ? { taskKey:rawTaskKey } : {}),
      ...(Object.hasOwn(THESIS_TASK_PRIORITIES,value.priority) ? { priority:value.priority } : {}),
      ...(impact ? { impact } : {})
    };
    if (value.type === 'paragraph') {
      const text = modelBlockText(value);
      if (!text.trim()) throw new ThesisModelOutputError('段落没有可写入的正文。', '第 ' + (index + 1) + ' 个文稿块（paragraph）缺少正文。');
      return paragraph(text, attrs);
    }
    if (listTypes.has(value.type)) return modelList(value, paragraph, attrs);
    if (value.type === 'quote' || value.type === 'blockquote') {
      const texts = Array.isArray(value.content)
        ? value.content.map(node => node?.type === 'paragraph' ? (textValue(node.text) || thesisModelText(node)) : '')
        : textValue(value.text).split(/\n[ \t]*\n/);
      if (!texts.length || texts.some(text => !text.trim())) throw invalidRichText('引文块须包含非空段落。');
      return { type:'blockquote', attrs, content:texts.map(text => paragraph(text)) };
    }
    if (value.type === 'heading' && includeHeadings) {
      const heading = interpretThesisOutline([{ ...value, title: value.text || value.title }])[0];
      return thesisHeading({ ...heading, id: thesisIdValue, level: Math.max(1, Math.min(3, Number(value.level) || 1)) });
    }
    if (value.type === 'table') {
      const rows = Array.isArray(value.rows) ? value.rows.filter(Array.isArray) : [];
      const columns = Math.max(0,...rows.map(row => row.length));
      if (rows.length > 151 || columns > 10) {
        throw new ThesisModelOutputError('表格需要分为几张较小的表。','单表最多 10 列、150 行数据。将长表分组，保留全部原始数据和表头。');
      }
      if (!columns) return { type: 'thesisPending', attrs: { ...attrs, ...task, label:caption || '待补表格', detail:missing || '请补充表头和数据。' } };
      return thesisTable(rows.map(row => Array.from({ length: columns }, (_, i) => row[i] ?? '')), { ...attrs, ...task, caption, missing });
    }
    if (value.type === 'figure') {
      const media = related.get(value.assetId);
      const data = related.get(value.datasetId);
      const kind = ['image', 'chart', 'diagram'].includes(value.kind) ? value.kind : 'image';
      const diagram = kind === 'diagram' ? thesisDiagram(value.diagram) : null;
      let svg = '';
      if (kind === 'diagram' && typeof value.svg === 'string' && value.svg.trim()) {
        try { svg = sanitizeFigureSvg(value.svg); }
        catch (error) { throw new ThesisModelOutputError('插图没有生成有效的 SVG。', error.message); }
      }
      const citedImage = kind === 'image' && value.assetId && doc?.content.find(node =>
        node.type === 'thesisFigure' && node.attrs?.sourceFigureId && node.attrs.assetId === value.assetId)?.attrs;
      const hasImage = kind === 'image' && (media?.type === 'image' || citedImage);
      const hasData = kind === 'chart' && data?.type === 'csv' && data.dataset?.columns.includes(value.x) && data.dataset.columns.includes(value.y);
      const tableNode = kind === 'chart' && value.tableId && doc?.content.find(node => blockId(node) === value.tableId);
      const table = thesisTableData(tableNode);
      // A material revision can write the table and its chart in the same transaction.
      const newBinding = deferTableBinding && kind === 'chart' && typeof value.tableId === 'string' &&
        /^[\w-]{1,96}$/u.test(value.tableId) && textValue(value.x,120) && textValue(value.y,120);
      const hasTable = newBinding || (table?.columns.includes(value.x) && table.columns.includes(value.y));
      const ready = hasImage || hasData || hasTable || diagram || svg;
      return { type: 'thesisFigure', attrs: {
        ...attrs, ...task, kind, caption, assetId:hasImage ? value.assetId : '', datasetId:hasData ? data.id : '',
        ...(citedImage ? {sourceFigureId:citedImage.sourceFigureId,sourceId:citedImage.sourceId,sourceCredit:citedImage.sourceCredit} : {}),
        ...(hasTable && !hasData ? { tableId:value.tableId } : {}), diagram, ...(svg ? { svg } : {}),
        ...(value.placeholder === true && !ready ? { placeholder:true } : {}),
        width:100, chartType:['line', 'bar', 'scatter'].includes(value.chartType) ? value.chartType : 'bar',
        x:textValue(value.x,120), y:textValue(value.y,120), xLabel:textValue(value.xLabel,100), yLabel:textValue(value.yLabel,100),
        missing:ready ? missing : missing || '需要补充图片或绘图数据。'
      } };
    }
    if (value.type === 'equation') {
      const latex = textValue(value.latex, 1800);
      if (!latex) throw new ThesisModelOutputError('公式缺少可编辑内容。', '第 ' + (index + 1) + ' 个文稿块（equation）缺少 LaTeX。');
      return { type: 'thesisEquation', attrs: { ...attrs, ...task, latex, caption, missing } };
    }
    if (value.type === 'pending') {
      return { type:'thesisPending', attrs:{ ...attrs, ...task, label:caption || textValue(value.label,160) || '待补资料',
        detail:missing || textValue(value.text,300), category:['evidence','content','material','confirmation'].includes(value.category) ? value.category : '',
        ...(optionalSuggestions && value.priority === 'optional' ? { suggested:true } : {}) } };
    }
    const label = typeof value.type === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value.type) ? value.type : '缺少有效的类型名';
    throw new ThesisModelOutputError('有一块内容无法转换为可编辑文稿。', '第 ' + (index + 1) + ' 个块的类型为 ' + label + '，请用已声明的格式表达相同内容。');
  });
}

export function updateThesisDocument(paper, doc) {
  const next = stableThesisDocument(doc);
  if (JSON.stringify(paper.doc) === JSON.stringify(next)) return false;
  paper.doc = next;
  paper.revision++;
  paper.updatedAt = new Date().toISOString();
  return true;
}

export function recordThesisVersion(paper, label) {
  const snapshot = JSON.stringify(paper.doc);
  if (paper.versions.some(version => JSON.stringify(version.doc) === snapshot)) return;
  paper.versions.unshift({ id: thesisId(), time: new Date().toISOString(), label:thesisVersionLabel(label), doc: structuredClone(paper.doc),
    ...(paper.cancelledTasks?.length ? { cancelledTasks:structuredClone(paper.cancelledTasks) } : {}) });
  paper.versions.length = Math.min(paper.versions.length, 12);
}

export const THESIS_ROUTE = 'writing/thesis';
export const THESIS_WORKSPACE_TITLE = '本科毕设论文工作台';

export function readThesisRoute(route) {
  if (route === THESIS_ROUTE) return { id: '', page: 'dialogue' };
  if (typeof route !== 'string' || !route.startsWith(THESIS_ROUTE + '/')) return null;
  const [id, page, ...extra] = route.slice(THESIS_ROUTE.length + 1).split('/');
  if (!identifier.test(id) || extra.length) return null;
  return { id: id || '', page: page === 'manuscript' ? 'manuscript' : 'dialogue' };
}
