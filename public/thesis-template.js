import { strFromU8, strToU8, unzipSync, zipSync } from './vendor/fflate-0.8.2/esm/browser.js';
import { detectThesisCitationStyle } from './thesis-format.js';
import { directRunProperties } from './review-docx.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const rootParts = new Set(['word/document.xml','word/styles.xml','word/_rels/document.xml.rels','word/fontTable.xml','word/theme/theme1.xml']);
const imagePath = /^word\/media\/[\w.-]+\.(png|jpe?g|gif|bmp|tiff?|svg|emf|wmf)$/i;
const mediaType = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', bmp:'image/bmp', tif:'image/tiff', tiff:'image/tiff', svg:'image/svg+xml', emf:'image/x-emf', wmf:'image/x-wmf' };
const bodyStart = /^(?:(?:第[一二三四五六七八九十\d]+章|\d+(?:\.\d+)*[.、]?)\s*)?(?:(?:中文|英文)?摘要|abstract|目录|目次|tableofcontents|绪论|引言|正文|introduction)$|^\{\{(?:正文|body)\}\}$/i;
const declaration = /原创性声明|学术诚信声明|论文使用授权|论文授权说明/;
const abstractHeading = /^\s*(?:(?:中文|英文)?摘\s*要|abstract)\s*$/im;
const contentsHeading = /^\s*(?:目\s*录|目\s*次|table of contents)\s*$/im;
const tags = (node, local) => Array.from(node?.getElementsByTagNameNS(W, local) || []);
const tag = (node, local) => tags(node, local)[0];
const attr = (node, local) => node?.getAttributeNS(W, local) || '';
const key = value => String(value || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const nodeText = node => tags(node, 't').map(item => item.textContent).join('');
const shortNumber = (raw, min, max) => raw !== '' && Number.isFinite(Number(raw)) && Number(raw) >= min && Number(raw) <= max ? Math.round(Number(raw)) : undefined;
const sanitizeName = raw => String(raw || '').replace(/[<>"\u0000-\u001f]/g, '').trim().slice(0, 60);
const xml = (bytes, empty = '<empty/>') => new DOMParser().parseFromString(bytes ? strFromU8(bytes) : empty, 'application/xml');
const pack = element => strToU8(new XMLSerializer().serializeToString(element));

function safeWordParts(bytes) {
  let size = 0;
  return unzipSync(bytes, { filter: entry => {
    const allowed = rootParts.has(entry.name) || imagePath.test(entry.name) || /^word\/(?:_rels\/)?(?:header|footer)\d+\.xml(?:\.rels)?$/.test(entry.name);
    if (!allowed || entry.originalSize > 8 * 1024 * 1024 || size + entry.originalSize > 32 * 1024 * 1024) return false;
    size += entry.originalSize;
    return true;
  } });
}

const styleKinds = {
  heading1: /^heading1$|^标题1$|^章标题$/, heading2: /^heading2$|^标题2$|^节一级标题$/, heading3: /^heading3$|^标题3$|^节二级标题$/,
  title: /^title$|^标题$|^论文题目$/, caption: /^caption$|^题注$|^图表题注$/,
  reference: /^bibliography$|^thesisbibliography$|^参考文献正文$/, abstract: /^thesisabstract$|^摘要正文$/
};

function docxStructure(parts, extracted = '') {
  const document = xml(parts['word/document.xml']), styles = xml(parts['word/styles.xml']);
  const body = tag(document, 'body');
  if (!body || document.querySelector('parsererror')) throw Error('无法读取 Word 模板正文。');
  const nodes = Array.from(body.children).filter(child => child.namespaceURI === W && child.localName !== 'sectPr');
  const contentsIndex = nodes.findIndex(node => contentsHeading.test(nodeText(node)) || /\bTOC\b/i.test(tags(node, 'instrText').map(field => field.textContent).join(' ')));
  const abstractIndex = nodes.findIndex(node => abstractHeading.test(nodeText(node)));
  const pageBreak = node => tags(node, 'br').some(element => attr(element, 'type') === 'page') || Boolean(tag(node, 'sectPr'));
  const bodyIndex = nodes.findIndex(node => bodyStart.test(key(nodeText(node))));
  const breakIndex = nodes.findIndex(pageBreak);
  const firstStop = Math.min(...[bodyIndex, breakIndex, 24].filter(index => index >= 0));
  const beginning = nodes.slice(0, Math.min(firstStop + 1, 24));
  const beginningText = beginning.map(nodeText).join('\n');
  const explicitCover = /封面|undergraduate\s+(?:thesis|project)|本科毕业(?:论文|设计|设计（论文）)/i.test(beginningText);
  const fields = [/题\s*目\s*[:：]|\{\{(?:题目|title)\}\}/i, /学\s*号\s*[:：]|\{\{(?:学号|studentNo)\}\}/i, /学生姓名|姓\s*名\s*[:：]|\{\{(?:学生姓名|student)\}\}/i, /指导教师|指导老师|\{\{advisor\}\}/i];
  const cover = explicitCover || fields.filter(pattern => pattern.test(beginningText)).length >= 2;
  const hasDeclaration = bodyIndex > firstStop && bodyIndex <= 90 && declaration.test(key(nodes.slice(firstStop, bodyIndex).map(nodeText).join(' ')));
  let coverNodes = cover ? nodes.slice(0, hasDeclaration ? bodyIndex : bodyIndex === firstStop ? firstStop : firstStop + 1) : [];
  const catalog = tags(styles, 'style');
  const defaults = tag(styles, 'docDefaults');
  const normal = catalog.find(item => key(attr(item, 'styleId')) === 'normal') || catalog.find(item => attr(item, 'default') === '1' && attr(item, 'type') === 'paragraph');
  const lookup = kind => catalog.find(item => styleKinds[kind].test(key(attr(item, 'styleId'))) || styleKinds[kind].test(key(attr(tag(item, 'name'), 'val'))));
  const from = (node, element, attribute) => attr(tag(node, element), attribute) || attr(tag(defaults, element), attribute);
  const section = Array.from(body.children).findLast(node => node.localName === 'sectPr') || tags(document, 'sectPr').at(-1);
  const margins = tag(section, 'pgMar');
  const num = (node, element, attribute, min, max) => shortNumber(from(node, element, attribute), min, max);
  const bodyFont = sanitizeName(from(normal, 'rFonts', 'eastAsia'));
  const latinFont = sanitizeName(from(normal, 'rFonts', 'ascii'));
  const align = from(normal, 'jc', 'val');
  const headingStyles = [1, 2, 3].map(level => lookup(`heading${level}`));
  const toggle = node => node ? !/^(?:0|false|off)$/i.test(attr(node, 'val')) : undefined;
  const imported = {
    font: bodyFont || undefined, latinFont: latinFont || undefined, size: num(normal, 'sz', 'val', 16, 44),
    line: num(normal, 'spacing', 'line', 150, 1000), lineRule: from(normal, 'spacing', 'lineRule') || undefined,
    firstLine: num(normal, 'ind', 'firstLine', 0, 1200), alignment: align === 'justify' ? 'both' : align || undefined,
    paragraphAfter:num(normal, 'spacing', 'after', 0, 3000),
    headingFont: sanitizeName(from(lookup('heading1'), 'rFonts', 'eastAsia')) || undefined,
    headingSizes: headingStyles.map(item => shortNumber(attr(tag(item,'sz'),'val'), 14, 76)),
    headingAlign: headingStyles.map(item => attr(tag(item,'jc'),'val') || undefined),
    headingBold: headingStyles.map(item => toggle(tag(item,'b'))),
    headingBefore: headingStyles.map(item => shortNumber(attr(tag(item,'spacing'),'before'), 0, 3000)),
    headingAfter: headingStyles.map(item => shortNumber(attr(tag(item,'spacing'),'after'), 0, 3000)),
    chapterPageBreak: toggle(tag(headingStyles[0],'pageBreakBefore')),
    captionSize: num(lookup('caption'), 'sz', 'val', 14, 60), abstractLine: num(lookup('abstract'), 'spacing', 'line', 150, 900),
    abstractLineRule: attr(tag(lookup('abstract'), 'spacing'), 'lineRule') || undefined,
    referenceHanging: num(lookup('reference'), 'ind', 'hanging', 0, 1500),
    margins: Object.fromEntries(['top','bottom','left','right'].map(side => [side, shortNumber(attr(margins, side), 240, 3200)])),
    citationStyle: detectThesisCitationStyle(extracted || nodes.slice(0, 100).map(nodeText).join('\n'))
  };
  const style = Object.fromEntries(Object.entries(imported).filter(([, value]) => value !== undefined));
  const styleMap = { Normal: attr(normal, 'styleId'), Title: attr(lookup('title'), 'styleId'),
    Heading1: attr(lookup('heading1'), 'styleId'), Heading2: attr(lookup('heading2'), 'styleId'), Heading3: attr(lookup('heading3'), 'styleId'),
    Caption: attr(lookup('caption'), 'styleId'), ThesisBibliography: attr(lookup('reference'), 'styleId'), ThesisAbstract: attr(lookup('abstract'), 'styleId') };
  while (coverNodes.length && pageBreak(coverNodes.at(-1)) && !nodeText(coverNodes.at(-1)).trim() && !tag(coverNodes.at(-1), 'drawing')) coverNodes = coverNodes.slice(0, -1);
  return { styles, section, coverNodes, styleMap, style, frontMatter: {
    cover: coverNodes.length > 0, contents: contentsIndex >= 0,
    ...(abstractIndex >= 0 && abstractIndex < contentsIndex ? { abstractBeforeContents:true } : {})
  } };
}

function inspectPdf(extracted) {
  const normalized = String(extracted || '').normalize('NFKC');
  const pages = normalized.split(/^\s*\[第\s*(\d+)\s*页\]\s*$/m);
  const frontPages = new Map();
  for (let i = 1; i < pages.length; i += 2) frontPages.set(Number(pages[i]), pages[i + 1]);
  const first = frontPages.get(1) || pages[0];
  const cover = /undergraduate\s+(?:thesis|project)|封面/i.test(first) || /本科毕业(?:论文|设计)/.test(first) && /题\s*目|姓\s*名|学\s*号|指导教师/.test(first) && !/^\s*摘\s*要\s*$/m.test(first);
  const second = frontPages.get(2) || '';
  const coverPages = cover ? [1] : [];
  if (cover && /(?:学生姓名|指导教师|完成日期|学号)\s*[:：]/.test(second) && second.trim().length < 320) coverPages.push(2);
  if (cover && declaration.test(key(frontPages.get(coverPages.length + 1)))) coverPages.push(coverPages.length + 1);
  const contentsPage = Array.from(frontPages).find(([, text]) => {
    if (contentsHeading.test(text)) return true;
    // Some PDF templates render the title as artwork. Detect page numbers at
    // the end of multiple short, nested chapter entries on the same page.
    const entries = text.split('\n').filter(line => /^\s*\d+(?:\.\d+)*[.、]?\s+\S.{1,70}\s+\d{1,3}\s*$/.test(line));
    return entries.length >= 4 && entries.some(line => /^\s*\d+\.\d+/.test(line));
  });
  const abstractPage = Array.from(frontPages).find(([, text]) => abstractHeading.test(text));
  const sizeKey = { '小二':36, '二':44, '小三':30, '三':32, '小四':24, '四':28, '小五':18, '五':21 };
  const formats = [...normalized.matchAll(/(宋体|仿宋|黑体|楷体)\s*[，,、]?\s*(?:Times New Roman\s*)?(小四|四|小五|五)\s*号?(?:字|字体)?[^]{0,100}?(?:行距|行间距)\s*(\d+(?:\.\d+)?)\s*磅/g)];
  const bodyFormat = formats.find(match => /首行缩进|两[边端]对齐/.test(match[0])) || formats.at(-1);
  const style = { citationStyle: detectThesisCitationStyle(normalized) };
  if (bodyFormat) {
    style.font = bodyFormat[1]; style.size = sizeKey[bodyFormat[2]];
    const leading = shortNumber(String(Number(bodyFormat[3]) * 20), 150, 1000);
    if (leading) style.line = leading;
  }
  return { style, frontMatter: {
    cover, coverPages, contents:Boolean(contentsPage) || contentsHeading.test(normalized),
    ...(abstractPage && contentsPage && abstractPage[0] < contentsPage[0] ? { abstractBeforeContents:true } : {})
  } };
}

export async function inspectThesisTemplate(file, extracted) {
  if (/\.pdf$/i.test(file.name)) return inspectPdf(extracted);
  const { style, frontMatter } = docxStructure(safeWordParts(new Uint8Array(await file.arrayBuffer())), extracted);
  return { style, frontMatter };
}

function coverValue(name, info) {
  const label = key(name);
  return ({ '题目': info.title, '论文题目': info.title, title: info.title, '学生姓名': info.student, '姓名': info.student, student: info.student, author: info.student,
    '学号': info.studentNo, studentno: info.studentNo, '指导教师': info.advisor, '指导老师': info.advisor, advisor: info.advisor,
    '学院与专业': info.department, '学院': info.department?.split(/[·/]/)[0]?.trim(), '专业': (info.department?.split(/[·/]/)[1] || info.department)?.trim(), department: info.department, '团队': info.team, team: info.team })[label] || '';
}

const coverLabels = /^\s*([^:：]{1,32})\s*[:：]\s*(.*)$/i;
function coverText(text, info) {
  let line = String(text).replace(/\{\{([^{}]{1,30})\}\}/g, (match, name) => coverValue(name, info) || match);
  const labelled = line.match(coverLabels);
  if (labelled && coverValue(labelled[1], info)) line = line.slice(0, line.search(/[:：]/) + 1) + ' ' + coverValue(labelled[1], info);
  return line;
}

// Only replace the typed title's characters. Cover labels, drawings, fields and
// any run formatting the writer did not override still belong to the template.
function formatCoverTitle(paragraph, format, start) {
  if (!format?.runs?.length || start < 0) return;
  let offset = start;
  const spans = format.runs.map(run => {
    const from = offset;
    offset += run.text.length;
    return {from,to:offset,properties:directRunProperties(run)};
  }).filter(span => span.properties && span.from < span.to);
  let position = 0;
  for (const field of tags(paragraph,'t')) {
    const value = field.textContent, from = position;
    position += value.length;
    const matches = spans.filter(span => span.from < position && span.to > from);
    const original = field.parentNode;
    if (!matches.length || original.localName !== 'r') continue;
    const base = tag(original,'rPr'), tail = original.cloneNode(false);
    if (base) tail.append(base.cloneNode(true));
    while (field.nextSibling) tail.append(field.nextSibling);
    let anchor = original, cursor = 0;
    function appendRun(text, properties = '') {
      if (!text) return;
      const run = original.cloneNode(false);
      const props = base?.cloneNode(true) || paragraph.ownerDocument.createElementNS(W,'w:rPr');
      if (properties) {
        const patch = xml(null,`<w:rPr xmlns:w="${W}">${properties}</w:rPr>`);
        for (const property of Array.from(patch.documentElement.children)) {
          const override = paragraph.ownerDocument.importNode(property,true);
          const previous = tag(props,property.localName);
          if (previous) previous.replaceWith(override);
          else props.append(override);
        }
      }
      if (props.childElementCount) run.append(props);
      const part = field.cloneNode(false);
      part.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
      part.textContent = text;
      run.append(part);
      anchor.after(run);
      anchor = run;
    }
    for (const span of matches) {
      const left = Math.max(0,span.from - from), right = Math.min(value.length,span.to - from);
      appendRun(value.slice(cursor,left));
      appendRun(value.slice(left,right),span.properties);
      cursor = right;
    }
    appendRun(value.slice(cursor));
    field.remove();
    if (Array.from(tail.children).some(child => child.localName !== 'rPr')) anchor.after(tail);
    if (!Array.from(original.children).some(child => child.localName !== 'rPr')) original.remove();
  }
}

const isCoverTitle = name => ['题目','论文题目','title'].includes(key(name));
function applyCoverFields(node, info, titleFormat) {
  const labels = new Set();
  const titleCells = new Set();
  for (const row of tags(node, 'tr')) {
    const cells = tags(row, 'tc');
    for (let i = 0; i < cells.length - 1; i++) {
      const name = nodeText(cells[i]).trim().replace(/[:：]$/, '');
      const value = coverValue(name, info), cell = cells[i + 1];
      if (!value || !/^[\s_.＿…]*$/.test(nodeText(cell))) continue;
      for (const paragraph of tags(cells[i], 'p')) labels.add(paragraph);
      const owner = cell.ownerDocument, paragraph = tag(cell, 'p') || cell.appendChild(owner.createElementNS(W, 'w:p'));
      const run = tag(paragraph, 'r') || paragraph.appendChild(owner.createElementNS(W, 'w:r'));
      const text = tag(run, 't') || run.appendChild(owner.createElementNS(W, 'w:t'));
      text.textContent = value;
      if (isCoverTitle(name)) titleCells.add(paragraph);
    }
  }
  for (const paragraph of [ ...(node.localName === 'p' ? [node] : []), ...tags(node, 'p') ]) {
    if (labels.has(paragraph)) continue;
    const runs = tags(paragraph, 't');
    const before = runs.map(run => run.textContent).join('');
    const after = coverText(before, info);
    if (before !== after && runs.length) {
      let prefix = 0;
      while (prefix < after.length && prefix < before.length && after[prefix] === before[prefix]) prefix++;
      let suffix = 0;
      while (suffix < Math.min(before.length,after.length) - prefix &&
          before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;
      const replacement = after.slice(prefix,after.length - suffix);
      let offset = 0, inserted = false;
      for (const [index,run] of runs.entries()) {
        const text = run.textContent;
        const insertHere = !inserted && (offset + text.length > prefix || offset === prefix && !text.length || index === runs.length - 1);
        const next = text.slice(0,Math.max(0,prefix - offset)) + (insertHere ? replacement : '') +
          text.slice(Math.max(0,before.length - suffix - offset));
        if (next !== text) run.textContent = next;
        if (insertHere) inserted = true;
        offset += text.length;
      }
    }
    if (titleFormat && (titleCells.has(paragraph) || isCoverTitle(before.match(coverLabels)?.[1]) ||
        [...before.matchAll(/\{\{([^{}]+)\}\}/g)].some(match => isCoverTitle(match[1])))) {
      const label = before.match(coverLabels);
      const start = label && isCoverTitle(label[1]) ? after.search(/[:：]/) + 1 : 0;
      formatCoverTitle(paragraph,titleFormat,after.indexOf(info.title,start));
    }
  }
}

async function fillPdfCover(page, bounds, canvas, info, transform) {
  const context = canvas.getContext('2d');
  const { items } = await page.getTextContent();
  const lines = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const matrix = transform(bounds.transform, item.transform);
    const x = matrix[4], y = matrix[5], right = x + item.width * bounds.scale;
    const last = lines.at(-1);
    if (last && Math.abs(last.y - y) < bounds.scale * 1.5 && x >= last.x && x - last.right < bounds.scale * 65) {
      last.text += item.str;
      last.right = right;
    } else lines.push({ text:item.str, x, y, right, em:Math.hypot(matrix[2], matrix[3]) });
  }
  for (const line of lines) {
    const match = line.text.match(coverLabels);
    const value = match && !match[2].trim() && coverValue(match[1], info);
    const x = line.right + 8 * bounds.scale, maximum = canvas.width * 0.86 - x;
    if (!value || maximum < 44 * bounds.scale) continue;
    context.font = `${Math.min(18 * bounds.scale, line.em || 13 * bounds.scale)}px SimSun, "Noto Serif CJK SC", serif`;
    context.fillStyle = '#111';
    context.fillText(value, x, line.y, maximum);
  }
}

async function pdfCover(file, pages, info) {
  const lib = await import('./vendor/pdfjs-6.4.299/legacy/build/pdf.mjs');
  lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs-6.4.299/legacy/build/pdf.worker.mjs', import.meta.url).href;
  const loading = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, cMapUrl: new URL('./vendor/pdfjs-6.4.299/cmaps/', import.meta.url).href, cMapPacked: true, standardFontDataUrl: new URL('./vendor/pdfjs-6.4.299/standard_fonts/', import.meta.url).href });
  try {
    const doc = await loading.promise;
    const images = [];
    for (const number of pages.slice(0, 3)) {
      if (number > doc.numPages) continue;
      const page = await doc.getPage(number), bounds = page.getViewport({ scale: 1.8 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(bounds.width); canvas.height = Math.ceil(bounds.height);
      await page.render({ canvas, viewport: bounds }).promise;
      await fillPdfCover(page, bounds, canvas, info, lib.Util.transform);
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw Error('无法渲染模板封面。');
      images.push({ type:'coverImage', text:'', description:'上传模板封面', png:{ bytes:new Uint8Array(await png.arrayBuffer()), width:canvas.width, height:canvas.height } });
      page.cleanup();
    }
    return images;
  } finally { await loading.destroy(); }
}

export async function thesisTemplateCover(file, template, info) {
  if (!file || !template?.frontMatter?.cover) return [];
  if (template.type === 'pdf') return pdfCover(file, template.frontMatter.coverPages || [1], info);
  const { coverNodes } = docxStructure(safeWordParts(new Uint8Array(await file.arrayBuffer())));
  return coverNodes.flatMap(node => {
    applyCoverFields(node, info);
    if (node.localName === 'tbl') {
      const rows = tags(node, 'tr').map(row => tags(row, 'tc').map(cell => nodeText(cell).trim()));
      const columns = Math.max(0, ...rows.map(row => row.length));
      return columns ? [{ type:'table', rows: rows.map(row => Array.from({length:columns},(_,i)=>row[i] || '')), coverTable:true }] : [];
    }
    const text = nodeText(node).trim();
    const align = attr(tag(node, 'jc'), 'val') || 'left';
    const size = shortNumber(attr(tag(node, 'sz'), 'val'), 12, 90);
    const before = shortNumber(attr(tag(node, 'spacing'), 'before'), 0, 8000);
    return text ? [{ type:'coverInfo', text, align, fontSize: size ? size / 2 : undefined, spaceBefore: before ? before / 20 : undefined }] : [];
  });
}

export async function applyThesisWordTemplate(bytes, file, info, titleFormat) {
  const output = unzipSync(bytes);
  const original = safeWordParts(new Uint8Array(await file.arrayBuffer()));
  const template = docxStructure(original);
  const document = xml(output['word/document.xml']), styles = xml(output['word/styles.xml']);
  const body = tag(document, 'body'), targetSection = tag(body, 'sectPr');
  const relationships = xml(output['word/_rels/document.xml.rels']);
  const originalRelations = xml(original['word/_rels/document.xml.rels']);
  const types = xml(output['[Content_Types].xml']);
  const existingIds = new Set(tags(template.styles, 'style').map(style => attr(style, 'styleId')));
  let relationId = 0;
  const saved = new Map();
  function appendRelation(rels, id, type, target) {
    const element = rels.createElementNS(PKG, 'Relationship');
    element.setAttribute('Id', id); element.setAttribute('Type', `${R}/${type}`); element.setAttribute('Target', target);
    rels.documentElement.append(element);
    return id;
  }
  function addType(local, key, path, contentType) {
    if (Array.from(types.documentElement.children).some(node => node.getAttribute(key) === path)) return;
    const element = types.createElementNS(CT, local);
    element.setAttribute(key, path); element.setAttribute('ContentType', contentType); types.documentElement.append(element);
  }
  function copyImage(target, rels, id) {
    const path = 'word/' + target;
    if (!imagePath.test(path) || !original[path]) return '';
    let destination = saved.get(path);
    if (!destination) {
      const ext = target.toLowerCase().split('.').pop();
      destination = `media/thesis-template-${++relationId}.${ext}`;
      output['word/' + destination] = original[path];
      addType('Default', 'Extension', ext, mediaType[ext]); saved.set(path, destination);
    }
    return appendRelation(rels, id, 'image', destination);
  }
  function sanitize(node, inputRels, outputRels, { removePageBreak = false, numbering = false } = {}) {
    const pageField = /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES)\s*(?:\\\*\s*(?:MERGEFORMAT|Arabic)\s*)?$/i;
    const blocked = ['object','altChunk','sectPr','control','dataBinding'];
    const preserveNumber = numbering && tags(node, 'instrText').every(child => pageField.test(child.textContent));
    for (const child of [node, ...node.getElementsByTagName('*')]) {
      if (child.namespaceURI === W && (blocked.includes(child.localName) ||
        !preserveNumber && ['instrText','fldChar'].includes(child.localName) ||
        child.localName === 'fldSimple' && !(numbering && pageField.test(attr(child, 'instr'))) ||
        removePageBreak && child.localName === 'br' && attr(child, 'type') === 'page')) {
        child.remove();
        continue;
      }
      for (const item of Array.from(child.attributes)) if (item.namespaceURI === R) {
        const relation = Array.from(inputRels.documentElement.children).find(element => element.getAttribute('Id') === item.value && !element.hasAttribute('TargetMode'));
        const id = relation?.getAttribute('Type') === `${R}/image` ? copyImage(relation.getAttribute('Target'), outputRels, `thesisTemplate${++relationId}`) : '';
        if (id) item.value = id;
        else child.removeAttributeNode(item);
      }
    }
  }
  if (template.styles.documentElement.localName === 'styles') {
    for (const style of tags(styles, 'style')) if (!existingIds.has(attr(style, 'styleId'))) template.styles.documentElement.append(template.styles.importNode(style, true));
    output['word/styles.xml'] = pack(template.styles);
    for (const node of tags(body, 'pStyle')) {
      const value = template.styleMap[attr(node, 'val')];
      if (value) node.setAttributeNS(W, 'w:val', value);
    }
  }
  for (const [path, type, content] of [['word/theme/theme1.xml','theme','application/vnd.openxmlformats-officedocument.theme+xml'],['word/fontTable.xml','fontTable','application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml']]) {
    if (!original[path]) continue;
    output[path] = original[path];
    appendRelation(relationships, `thesisTemplate${++relationId}`, type, path.slice(5));
    addType('Override','PartName','/' + path, content);
  }
  if (template.section && targetSection) {
    for (const local of ['pgSz','pgMar','pgNumType','cols','titlePg','docGrid']) {
      const source = tag(template.section, local);
      if (!source) continue;
      const current = tag(targetSection, local), copy = document.importNode(source, true);
      if (current) current.replaceWith(copy); else targetSection.append(copy);
    }
    for (const side of ['header','footer']) {
      const references = tags(template.section, `${side}Reference`);
      for (const ref of tags(targetSection, `${side}Reference`)) ref.remove();
      for (const ref of references) {
        const old = ref.getAttributeNS(R, 'id');
        const rel = Array.from(originalRelations.documentElement.children).find(node => node.getAttribute('Id') === old);
        const path = rel?.getAttribute('Target');
        if (!path || !new RegExp(`^${side}\\d+\\.xml$`).test(path) || !original['word/' + path]) continue;
        const source = xml(original['word/' + path]);
        const input = xml(original[`word/_rels/${path}.rels`]);
        const outputRels = xml(null, `<Relationships xmlns="${PKG}"/>`);
        sanitize(source.documentElement, input, outputRels, { numbering:true });
        const name = `thesis-template-${path}`;
        output['word/' + name] = pack(source);
        output[`word/_rels/${name}.rels`] = pack(outputRels);
        addType('Override','PartName','/word/' + name, `application/vnd.openxmlformats-officedocument.wordprocessingml.${side}+xml`);
        const copy = document.importNode(ref, true);
        copy.setAttributeNS(R,'r:id',appendRelation(relationships,`thesisTemplate${++relationId}`,side,name));
        const anchor = Array.from(targetSection.children).find(node => node.localName !== 'headerReference' && (side === 'header' || node.localName !== 'footerReference'));
        targetSection.insertBefore(copy, anchor || null);
      }
    }
  }
  if (template.coverNodes.length) {
    const anchor = body.firstChild;
    for (const [index, node] of template.coverNodes.entries()) {
      const copy = document.importNode(node, true);
      sanitize(copy, originalRelations, relationships, { removePageBreak:index === template.coverNodes.length - 1 });
      applyCoverFields(copy, info, titleFormat);
      body.insertBefore(copy, anchor);
    }
    const p = document.createElementNS(W, 'w:p'), r = document.createElementNS(W, 'w:r'), br = document.createElementNS(W, 'w:br');
    br.setAttributeNS(W, 'w:type', 'page'); r.append(br); p.append(r); body.insertBefore(p, anchor);
  }
  output['word/document.xml'] = pack(document);
  output['word/_rels/document.xml.rels'] = pack(relationships);
  output['[Content_Types].xml'] = pack(types);
  return zipSync(output, { level: 6 });
}
