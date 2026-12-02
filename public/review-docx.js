import { zipSync, strToU8 } from './vendor/fflate-0.8.2/esm/browser.js';
import { templatePage, templateParagraphStyle } from './academic-export-format.js';
import { academicTemplateFrontMatter, normalizeAcademicTemplateLayout } from './academic-template-layout.js';
import { SHU_THESIS_STYLE } from './thesis-format.js';
import { manuscriptKeywordPrefix } from './manuscript-keywords.js';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const REVIEW_DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Model prose is always XML text, never executable HTML or OOXML.
function xml(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\ufffd')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function textRun(text, properties = '') {
  const pieces = String(text).split(/(\n|\t)/);
  return '<w:r>' + (properties ? `<w:rPr>${properties}</w:rPr>` : '') + pieces.map(piece =>
    piece === '\n' ? '<w:br/>' : piece === '\t' ? '<w:tab/>' : `<w:t xml:space="preserve">${xml(piece)}</w:t>`
  ).join('') + '</w:r>';
}

function inline(text, context, properties = '', depth = 0, raisedCitations = false) {
  if (depth > 5) return textRun(text, properties);
  const prose = value => raisedCitations ? value.split(/(\[\d+(?:\s*[-–—,，、]\s*\d+)*\])/).map((part,index) =>
    textRun(part,properties+(index % 2 ? '<w:vertAlign w:val="superscript"/>' : ''))).join('') : textRun(value,properties);
  const pattern = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^\s)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\n]+)\*/g;
  let result = '', position = 0, match;
  while ((match = pattern.exec(text))) {
    result += prose(text.slice(position, match.index));
    if (match[1] !== undefined) result += textRun(match[1], properties + '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
    else if (match[2] !== undefined) {
      let target = '';
      try { const url = new URL(match[3]); if (['https:', 'http:', 'mailto:'].includes(url.protocol)) target = url.href; } catch {}
      if (target) {
        const id = `link${context.links.length + 1}`;
        context.links.push({ id, target });
        result += `<w:hyperlink r:id="${id}">${textRun(match[2], properties + '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`;
      } else result += textRun(match[2] + ' (' + match[3] + ')', properties);
    } else result += inline(match[4] ?? match[5] ?? match[6], context, properties + (match[6] !== undefined ? '<w:i/><w:iCs/>' : '<w:b/><w:bCs/>'), depth + 1,raisedCitations);
    position = pattern.lastIndex;
  }
  return result + prose(text.slice(position));
}

export function directRunProperties(run) {
  const family = run.fontFamily && xml(run.fontFamily);
  const fonts = family ? `<w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:eastAsia="${family}" w:cs="${family}"/>` : '';
  const size = Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 96 ? Math.round(2 * run.fontSize) : 0;
  const color = /^#[\da-f]{6}$/i.test(run.color || '') ? `<w:color w:val="${run.color.slice(1).toUpperCase()}"/>` : '';
  const weight = run.fontWeight === 'normal' ? '<w:b w:val="0"/><w:bCs w:val="0"/>' : run.bold ? '<w:b/><w:bCs/>' : '';
  return fonts + weight + (run.italic ? '<w:i/><w:iCs/>' : '') + (run.strike ? '<w:strike/>' : '') +
    color + (size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : '') + (run.underline ? '<w:u w:val="single"/>' : '');
}

function directParagraphProperties(block, context, indent = 0) {
  const { textAlign, lineHeight, firstLineIndent = block.flush ? 0 : undefined } = block.paragraphFormat || {};
  const margins = block.type === 'title' ? ' w:before="260" w:after="600"' : '';
  const leading = Number.isFinite(lineHeight) ? ` w:line="${Math.round(lineHeight * 240)}" w:lineRule="auto"` : '';
  const spacing = margins || leading ? `<w:spacing${margins}${leading}/>` : '';
  const points = block.type === 'heading' ? context.thesisStyle?.headingSizes?.[block.level - 1] :
    block.type === 'tableCell' ? context.thesisStyle?.tableSize : context.thesisStyle?.size;
  const fontSize = Number(points) / 2 || (block.type === 'tableCell' ? 10.5 : 12);
  const firstLine = [0, 2].includes(firstLineIndent) ? ` w:firstLine="${Math.round(firstLineIndent * fontSize * 20)}" w:firstLineChars="${firstLineIndent * 100}"` : '';
  const indentation = indent || firstLine ? `<w:ind${indent ? ` w:left="${indent}"` : ''}${firstLine}/>` : '';
  const align = ['left', 'center', 'right', 'justify'].includes(textAlign) ? `<w:jc w:val="${textAlign === 'justify' ? 'both' : textAlign}"/>` : '';
  return (block.pageBreakBefore ? '<w:pageBreakBefore/>' : '') + spacing + indentation + align;
}

function paragraph(text, context, style = 'Normal', properties = '', runProperties = '', prefix = '', direct = context.currentFormat?.paragraph) {
  const raisedCitations = context.layout?.superscriptCitations && /^(?:Normal|Abstract(?:English)?)$/.test(style);
  const formatted = direct?.text === text;
  const appearance = formatted ? directParagraphProperties({paragraphFormat:direct.attrs},context) : '';
  const render = (value,props) => inline(value,context,runProperties + props,0,raisedCitations);
  const content = formatted && direct.runs ? direct.runs.map(run => {
    const props = directRunProperties(run);
    if (!/^(?:https?:\/\/|mailto:)/i.test(run.href || '')) return render(run.text,props);
    const id = 'link' + (context.links.length + 1);
    context.links.push({id,target:run.href});
    return `<w:hyperlink r:id="${id}">${textRun(run.text,runProperties + props + '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`;
  }).join('') : render(text,'');
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${properties}${appearance}</w:pPr>${prefix}${content}</w:p>`;
}

function tableCells(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
  return value.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

function isTableStart(lines, index, richTable = false) {
  if (index + 1 >= lines.length || !lines[index].includes('|')) return false;
  const separator = tableCells(lines[index + 1]);
  return separator.length >= (richTable ? 1 : 2) && separator.every(cell => /^:?-{3,}:?$/.test(cell)) && tableCells(lines[index]).length === separator.length;
}

function table(rows, alignments, context, presentation = {}, formattedCell) {
  const columns = rows[0].length;
  const journal = context.threeLineTable;
  const tableWidth = context.tableWidth || (context.page ? Math.round(context.page.columnWidth * 20) : journal ? 9072 : 9026);
  const thesisTable = Boolean(presentation.tableStyle);
  const threeLine = thesisTable ? presentation.tableStyle !== 'grid' : journal;
  // Allocate descriptive columns more room while retaining a usable minimum.
  const weights = presentation.columnWeights || rows[0].map((_, col) => Math.max(4, Math.min(32, Math.max(...rows.map(row => (row[col] || '').length)))));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const widths = weights.map(value => Math.floor(tableWidth * value / total));
  widths[widths.length - 1] += tableWidth - widths.reduce((sum, value) => sum + value, 0);
  const border = ['top','left','bottom','right','insideH','insideV'].map(side => threeLine
    ? ['top','bottom'].includes(side) ? `<w:${side} w:val="single" w:sz="8" w:color="000000"/>` : `<w:${side} w:val="nil"/>`
    : `<w:${side} w:val="single" w:sz="4" w:color="D9D9D9"/>`).join('');
  const header = thesisTable ? '<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' : '<w:trPr><w:tblHeader/></w:trPr>';
  const body = rows.map((row, index) => `<w:tr>${index === 0 ? header : ''}` + Array.from({ length: columns }, (_, col) => {
    const shade = index === 0 ? threeLine ? '<w:tcBorders><w:bottom w:val="single" w:sz="4" w:color="000000"/></w:tcBorders>' : '<w:shd w:fill="E8EDF2"/>' : '';
    const align = alignments[col] || 'left';
    const bold = index === 0 && (thesisTable || !journal);
    const rich = presentation.cellParagraphs?.[index]?.[col];
    const content = rich && formattedCell ? formattedCell(rich, align, bold) :
      paragraph(row[col] || '', context, 'TableText', `<w:jc w:val="${align}"/>`, bold ? '<w:b/><w:bCs/>' : '', '',context.currentFormat?.cells?.[index]?.[col]);
    return `<w:tc><w:tcPr><w:tcW w:w="${widths[col]}" w:type="dxa"/>${shade}<w:vAlign w:val="${thesisTable ? 'top' : 'center'}"/></w:tcPr>${content}</w:tc>`;
  }).join('') + '</w:tr>').join('');
  const compact = context.layout?.threeLineTable;
  const blockAlign = compact ? '<w:jc w:val="center"/>' : '';
  const vertical = compact ? 0 : 90, horizontal = compact ? 108 : 100;
  return `<w:tbl><w:tblPr><w:tblW w:w="${tableWidth}" w:type="dxa"/>${blockAlign}<w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="${vertical}" w:type="dxa"/><w:left w:w="${horizontal}" w:type="dxa"/><w:bottom w:w="${vertical}" w:type="dxa"/><w:right w:w="${horizontal}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${body}</w:tbl>` + paragraph('', context);
}

const FRONT_STYLES = {abstract:'Abstract',abstractEnglish:'AbstractEnglish',keywords:'Keywords',keywordsEnglish:'KeywordsEnglish'};
const ACADEMIC_METADATA_STYLES = {authors:'Authors',affiliation:'Affiliation',team:'Team'};
const REFERENCE_HEADING = /^(?:参考文献|参考资料|references|bibliography)$/i;
const NUMBERED_HEADING = /^\s*#{1,6}\s+\d+(?:\.\d+)*[.、)]?(?:\s+|(?=[\p{Script=Han}]))/mu;
const UNNUMBERED_ACADEMIC_HEADING = /^(?:key\s*words|index terms|appendix|appendices|acknowledg(?:e)?ments)\b|^(?:关\s*键\s*[词字]|附录|致谢)/i;

function frontParagraph(content, match, context) {
  const {role,label,labelLength} = match;
  const rawLabel = context.layout.styles[role+'Label'];
  const emphasis = rawLabel ? templateRunProperties(templateParagraphStyle(context.layout.styles,role+'Label')) : '';
  const prefix = textRun(label.slice(0,labelLength),emphasis) + textRun(label.slice(labelLength));
  return paragraph(content,context,FRONT_STYLES[role],'','',prefix);
}

function academicKeywordParagraph(content, prefix, context) {
  const styles = context.layout?.styles || {};
  const role = prefix.english && styles.keywordsEnglish ? 'keywordsEnglish' : 'keywords';
  const style = styles[role] ? FRONT_STYLES[role] : 'Normal';
  let direct = context.currentFormat?.paragraph;
  if (direct?.keywordFormatted && direct.text === content && direct.runs) {
    const runs = direct.runs.map(run => run.bold ? run : {...run,fontWeight:'normal'});
    return paragraph(content,context,style,'','','',{...direct,runs});
  }
  const labelStyle = styles[role+'Label'];
  const labelProperties = labelStyle ? templateRunProperties({...templateParagraphStyle(styles,role+'Label'),bold:true}) : '<w:b/><w:bCs/>';
  const label = textRun(content.slice(0,prefix.start) + prefix.label,labelProperties);
  const terms = content.slice(prefix.end,prefix.termsEnd);
  if (direct?.text === content) {
    let offset = 0;
    const runs = direct.runs?.flatMap(run => {
      const text = run.text.slice(Math.max(0,prefix.end-offset),Math.max(0,prefix.termsEnd-offset));
      offset += run.text.length;
      return text ? [{...run,text,bold:false}] : [];
    });
    direct = {...direct,text:terms,runs};
  }
  return paragraph(terms,context,style,'','<w:b w:val="0"/><w:bCs w:val="0"/>',label,direct);
}

function parseBody(text, context, title, includeTitle = true) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const first = lines.findIndex(line => line.trim());
  if (includeTitle && first >= 0 && lines[first].replace(/^#\s+/, '').trim() === title.trim()) lines[first] = '';
  const blocks = includeTitle ? [paragraph(title, context, 'Title','','','',context.paragraphFormats?.get(first)?.paragraph)] : [];
  let index = 0, list = null, frontHeading = null, inReferences = false;
  const layoutStyles = context.layout?.styles || {};
  for (const role of context.academic?.frontMatter || []) {
    while (index < lines.length && !lines[index].trim()) index++;
    if (!ACADEMIC_METADATA_STYLES[role] || !lines[index] || /^\s*#/.test(lines[index])) break;
    blocks.push(paragraph(lines[index++],context,layoutStyles[role] ? ACADEMIC_METADATA_STYLES[role] : 'Normal'));
  }
  let beforeColumns = context.academic?.columnBreak;
  if (beforeColumns && !context.academic.abstractSpansColumns) {
    blocks.push(beforeColumns);
    beforeColumns = '';
  }
  while (index < lines.length) {
    context.currentFormat = context.paragraphFormats?.get(index);
    const line = lines[index], trimmed = line.trim();
    if (!trimmed) { index++; continue; }
    if (/^(```|~~~)/.test(trimmed)) {
      list = null;
      const fence = trimmed.slice(0, 3); index++;
      while (index < lines.length && !lines[index].trim().startsWith(fence)) blocks.push(paragraph(lines[index++], context, 'Code'));
      if (index < lines.length) index++;
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      list = null;
      const level = context.currentFormat?.headingLevel || Math.max(1,Math.min(heading[1].length - (context.academic?.headingLevel || 1) + 1,3));
      const label = heading[2].replace(/[：:]$/,'').trim();
      const abstractRole = /^摘\s*要$/.test(label) ? 'abstract' :
        /^abstract$/i.test(label) || label === context.academic?.abstractHeading ?
          layoutStyles.abstractEnglish ? 'abstractEnglish' : context.academic ? 'abstract' : 'abstractEnglish' : '';
      const keywordsRole = /^(?:关\s*键\s*[词字]|key\s*words|index terms)$/i.test(label) ? 'keywords' : '';
      if (beforeColumns && !abstractRole && !keywordsRole) {
        blocks.push(beforeColumns);
        beforeColumns = '';
      }
      let nextIndex = index + 1;
      while (nextIndex < lines.length && !lines[nextIndex].trim()) nextIndex++;
      const next = lines[nextIndex]?.trim();
      const nextFront = next && academicTemplateFrontMatter(next.replace(/\*\*|__/g,''));
      inReferences = REFERENCE_HEADING.test(label);
      frontHeading = null;
      if (context.academic && (abstractRole || keywordsRole) && layoutStyles[abstractRole || keywordsRole]) {
        const role = abstractRole || keywordsRole;
        blocks.push(paragraph(label,context,FRONT_STYLES[role]+'Label'));
        frontHeading = {label,role,pending:false};
      } else if (abstractRole && layoutStyles[abstractRole] && next && !/^#{1,6}\s+/.test(next) && (!nextFront || nextFront.role === abstractRole)) {
        frontHeading = {label,role:abstractRole,pending:true};
      } else {
        const unnumbered = context.academic && UNNUMBERED_ACADEMIC_HEADING.test(label);
        const numbering = context.numberHeadings && !inReferences && !abstractRole && !unnumbered ? `<w:numPr><w:ilvl w:val="${level-1}"/><w:numId w:val="1"/></w:numPr>` : '';
        const style = inReferences && layoutStyles.referencesHeading ? 'ReferencesHeading' : `Heading${level}`;
        blocks.push(paragraph(heading[2],context,style,numbering));
      }
      index++;
      continue;
    }
    if (isTableStart(lines, index,context.currentFormat?.cells)) {
      list = null;
      const rows = [tableCells(lines[index])], separators = tableCells(lines[index + 1]); index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        const row = tableCells(lines[index]);
        if (row.length !== rows[0].length) break; // A malformed row remains readable text.
        rows.push(row); index++;
      }
      blocks.push(table(rows, separators.map(value => value.startsWith(':') && value.endsWith(':') ? 'center' : value.endsWith(':') ? 'right' : !value.startsWith(':') && context.threeLineTable ? 'center' : 'left'), context));
      continue;
    }
    const item = line.match(/^(\s*)(?:([-+*])|([0-9]+)[.)])\s+(.+)$/);
    if (item) {
      const kind = item[3] ? 'decimal' : 'bullet', level = Math.min(8, Math.floor(item[1].replace(/\t/g, '    ').length / 2));
      if (!list || list.kind !== kind || (kind === 'decimal' && level === 0 && Number(item[3]) !== list.next)) {
        list = { kind, id: context.lists.length + (context.numberHeadings ? 2 : 1), start: Number(item[3]) || 1, next: Number(item[3]) || 1 };
        context.lists.push(list);
      }
      if (level === 0) list.next++;
      blocks.push(paragraph(item[4], context, 'ListParagraph', `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list.id}"/></w:numPr>`)); index++; continue;
    }
    list = null;
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { index++; continue; }
    const parts = [line.replace(/^>\s?/, '')]; index++;
    const keywordPrefix = context.academic && manuscriptKeywordPrefix(parts[0]);
    while (!keywordPrefix && index < lines.length && lines[index].trim() && !/^(?:\s*#{1,6}\s|\s*[-+*]\s|\s*\d+[.)]\s|\s*```|\s*~~~|\s*>)/.test(lines[index]) &&
      !isTableStart(lines,index) && !(context.layout && academicTemplateFrontMatter(lines[index].replace(/\*\*|__/g,'').trim())) &&
      !(context.academic && manuscriptKeywordPrefix(lines[index]))) parts.push(lines[index++]);
    const content = parts.join('\n'), plain = content.replace(/\*\*|__/g, '').trim();
    const caption = /^(图|表)\s*\d+(?:[.\-]\d+)*(?:\s|[：:.、])/.exec(plain)?.[1];
    const captionStyle = caption === '图' && layoutStyles.figureCaption ? 'FigureCaption' : caption === '表' && layoutStyles.tableCaption ? 'TableCaption' : caption && context.journal ? 'Caption' : '';
    const displayEquation = (context.journal || context.layout?.threeLineTable) && /^(?:\$\$[\s\S]*\$\$|\\\[[\s\S]*\\\])$/.test(plain);
    const flush = context.journal && /^(?:关键词|关键字|Keywords)\s*[:：]/i.test(plain);
    const marker = context.layout && academicTemplateFrontMatter(plain);
    const front = context.academic && marker && !layoutStyles[marker.role] ? {...marker,role:marker.role.replace(/English$/,'')} : marker;
    if (keywordPrefix) {
      blocks.push(academicKeywordParagraph(content,keywordPrefix,context));
    } else if (front && layoutStyles[front.role]) {
      const rawPrefix = /^(?:(?:\*\*|__))?(?:摘\s*要|关\s*键\s*[词字]|Abstract|Key\s*words)(?:(?:\*\*|__))?\s*[:：](?:(?:\*\*|__))?\s*/i.exec(content.trimStart());
      blocks.push(frontParagraph(rawPrefix ? content.trimStart().slice(rawPrefix[0].length) : front.body,front,context));
      if (frontHeading?.role === front.role) frontHeading.pending = false;
    } else if (captionStyle || displayEquation || flush || inReferences && layoutStyles.reference) {
      const style = captionStyle || (displayEquation ? 'DisplayEquation' : flush ? 'FlushParagraph' : 'ReferenceEntry');
      const entry = style === 'ReferenceEntry' && layoutStyles.reference.leftIndent > 0 ? content.replace(/^(\[\d+\])\s+/, '$1\t') : content;
      const tab = style === 'ReferenceEntry' && layoutStyles.reference.leftIndent > 0 ? `<w:tabs><w:tab w:val="left" w:pos="${twips(layoutStyles.reference.leftIndent)}"/></w:tabs>` : '';
      blocks.push(paragraph(entry,context,style,tab));
    } else if (frontHeading) {
      if (frontHeading.pending) {
        const {label,role} = frontHeading;
        const punctuation = role === 'abstract' ? '：' : ': ';
        blocks.push(frontParagraph(content,{role,label:label+punctuation,labelLength:label.length},context));
        frontHeading.pending = false;
      } else blocks.push(paragraph(content,context,FRONT_STYLES[frontHeading.role]));
    } else blocks.push(paragraph(content,context));
  }
  return {body:blocks.join(''),fullWidth:Boolean(beforeColumns)};
}

function journalStyles(section) {
  // A readable single-section adaptation of the supplied journal sample.
  // The original journal's smaller paper size and publishing furniture are not added.
  const abstract = section === 'abstract';
  const fonts = `<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="${abstract ? '楷体' : '宋体'}"/>`;
  const normal = fonts + '<w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="000000"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>';
  const spacing = '<w:spacing w:before="0" w:after="0" w:line="340" w:lineRule="exact"/>';
  const noIndent = '<w:ind w:left="0" w:right="0" w:firstLine="0" w:firstLineChars="0"/>';
  const style = (id, p, r = '', extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${id}"/><w:basedOn w:val="Normal"/>${extra}<w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`;
  const heading = (id, size, before, after, level) => style(id, `${noIndent}<w:jc w:val="left"/><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}" w:line="340" w:lineRule="exact"/>${level == null ? '' : `<w:outlineLvl w:val="${level}"/>`}`, `<w:rFonts w:eastAsia="黑体"/><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`, '<w:next w:val="Normal"/><w:qFormat/>');
  return XML + `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${normal}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl/>${spacing}</w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="both"/><w:ind w:firstLine="${abstract ? 0 : 420}" w:firstLineChars="${abstract ? 0 : 200}"/></w:pPr></w:style>` +
    heading('Title', 26, 0, 160) + heading('Heading1', 24, 160, 160, 0) + heading('Heading2', 21, 71, 71, 1) + heading('Heading3', 21, 71, 71, 2) +
    style('FlushParagraph', noIndent + '<w:jc w:val="left"/>' + spacing) +
    style('DisplayEquation', noIndent + '<w:jc w:val="center"/>' + spacing) +
    style('Caption', noIndent + '<w:jc w:val="center"/><w:keepNext/><w:spacing w:before="100" w:after="100" w:line="285" w:lineRule="exact"/>', '<w:rFonts w:eastAsia="宋体"/><w:sz w:val="18"/><w:szCs w:val="18"/>') +
    style('ListParagraph', '<w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="left"/>' + spacing) +
    style('TableText', noIndent + '<w:jc w:val="left"/><w:spacing w:before="0" w:after="0" w:line="285" w:lineRule="exact"/>', '<w:rFonts w:eastAsia="宋体"/><w:sz w:val="18"/><w:szCs w:val="18"/>') +
    style('Code', noIndent + '<w:jc w:val="left"/><w:spacing w:before="0" w:after="0" w:line="280" w:lineRule="exact"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="宋体"/><w:sz w:val="18"/><w:szCs w:val="18"/>') +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="000000"/><w:u w:val="single"/></w:rPr></w:style></w:styles>';
}

const twips = points => Math.round(points * 20);
const WORD_TEMPLATE_FONTS = new Map([['serif','Times New Roman'],['sans-serif','Arial'],['monospace','Courier New']]);

function templateRunProperties(settings) {
  const size = Math.round(settings.size * 2);
  const font = xml(WORD_TEMPLATE_FONTS.get(settings.font) || settings.font);
  return `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${xml(settings.eastAsiaFont)}"/><w:b w:val="${Number(settings.bold)}"/><w:bCs w:val="${Number(settings.bold)}"/><w:i w:val="${Number(settings.italic)}"/><w:iCs w:val="${Number(settings.italic)}"/><w:color w:val="${settings.color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`;
}

function templateStyles(layout) {
  const style = (id,role,{level,overrides = {}} = {}) => {
    const settings = {...templateParagraphStyle(layout.styles,role),...overrides};
    const normal = id === 'Normal', outline = level ? `<w:outlineLvl w:val="${level - 1}"/>` : '';
    const keep = level || role === 'title' || /Label$/.test(role) ? '<w:keepNext/><w:keepLines/>' : '';
    const align = settings.align === 'justify' ? 'both' : settings.align;
    const line = Math.round(settings.lineHeight * (settings.lineRule === 'auto' ? 240 : 20));
    const sizing = `<w:spacing w:before="${twips(settings.before)}" w:after="${twips(settings.after)}" w:line="${line}" w:lineRule="${settings.lineRule}"/>`;
    const hanging = settings.firstIndent < 0;
    const indentChars = hanging && settings.firstIndentChars === undefined ? '' : ` w:${hanging ? 'hangingChars' : 'firstLineChars'}="${Math.round(Math.abs(settings.firstIndentChars || 0) * 100)}"`;
    const indent = `<w:ind w:left="${twips(settings.leftIndent)}" w:right="${twips(settings.rightIndent)}" w:${hanging ? 'hanging' : 'firstLine'}="${twips(Math.abs(settings.firstIndent))}"${indentChars}/>`;
    const paragraph = `${keep}<w:widowControl/>${sizing}${indent}<w:jc w:val="${align}"/>${outline}`;
    const run = templateRunProperties(settings);
    // Each sampled paragraph style is complete. Basing it on Normal would
    // inherit its character-based indent even when the sampled style uses points.
    const inheritance = normal ? '' : '<w:next w:val="Normal"/>';
    return `<w:style w:type="paragraph"${normal ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${id}"/>${inheritance}<w:qFormat/><w:pPr>${paragraph}</w:pPr><w:rPr>${run}</w:rPr></w:style>`;
  };
  const flush = {firstIndent:0,firstIndentChars:undefined,leftIndent:0,rightIndent:0,align:'left'};
  const tableRole = layout.styles.tableText ? 'tableText' : 'body';
  const special = Object.entries(FRONT_STYLES).map(([role,id]) => layout.styles[role] ? style(id,role) : '').join('');
  const front = Object.entries(FRONT_STYLES).map(([role,id]) => layout.styles[role+'Label'] ? style(id+'Label',role+'Label') : '').join('');
  const metadata = Object.entries(ACADEMIC_METADATA_STYLES).map(([role,id]) => layout.styles[role] ? style(id,role) : '').join('');
  return XML + `<w:styles xmlns:w="${W}">` +
    style('Normal','body') + style('Title','title') +
    [1,2,3].map(level => style('Heading'+level,'heading'+level,{level})).join('') +
    special + front + metadata +
    (layout.styles.referencesHeading ? style('ReferencesHeading','referencesHeading',{level:1}) : '') +
    (layout.styles.reference ? style('ReferenceEntry','reference') : '') +
    (layout.styles.figureCaption ? style('FigureCaption','figureCaption') : '') +
    (layout.styles.tableCaption ? style('TableCaption','tableCaption') : '') +
    style('TableText',tableRole,{overrides:{...flush,before:0,after:0}}) +
    style('FlushParagraph','body',{overrides:flush}) +
    style('DisplayEquation','body',{overrides:{...flush,align:'center',lineRule:'atLeast'}}) +
    style('Caption','body',{overrides:{...flush,align:'center'}}) +
    style('ListParagraph','body',{overrides:{firstIndent:0,firstIndentChars:undefined}}) +
    style('Code','body',{overrides:{...flush,font:'Consolas'}}) +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:u w:val="single"/></w:rPr></w:style></w:styles>';
}

function styles(options = {}) {
  if (options.templateLayout) return templateStyles(options.templateLayout);
  if (options.documentStyle === 'journal') return journalStyles(options.paperSection);
  if (options.documentStyle === 'thesis') return thesisStyles(options.templateStyle || {});
  const font = xml(options.templateStyle?.font || '宋体'), size = Math.min(34, Math.max(18, Number(options.templateStyle?.size) || 24));
  const normal = `<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="${font}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:color w:val="000000"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>`;
  const style = (id, name, paragraphProperties, runProperties = '', extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${extra}<w:pPr>${paragraphProperties}</w:pPr><w:rPr>${runProperties}</w:rPr></w:style>`;
  const heading = (level, size) => style(`Heading${level}`, `heading ${level}`, `<w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/>`, `<w:rFonts w:eastAsia="黑体"/><w:b/><w:bCs/><w:color w:val="000000"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`, '<w:next w:val="Normal"/><w:qFormat/>');
  return XML + `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${normal}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl/><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    style('Title', 'Title', '<w:keepNext/><w:jc w:val="center"/><w:spacing w:before="120" w:after="300"/>', '<w:rFonts w:eastAsia="黑体"/><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/><w:color w:val="000000"/>', '<w:next w:val="Normal"/><w:qFormat/>') +
    heading(1, 30) + heading(2, 27) + heading(3, 24) +
    style('ListParagraph', 'List Paragraph', '<w:spacing w:after="80"/>') +
    style('TableText', 'Table Text', '<w:spacing w:after="40" w:line="280" w:lineRule="auto"/>', '<w:sz w:val="21"/><w:szCs w:val="21"/>') +
    style('Code', 'Code', '<w:spacing w:after="0" w:line="260" w:lineRule="auto"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/>') +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>';
}

function thesisStyles(format) {
  const defaults = SHU_THESIS_STYLE;
  const fonts = (font = format.font || defaults.font) => `<w:rFonts w:ascii="${xml(format.latinFont || defaults.latinFont)}" w:hAnsi="${xml(format.latinFont || defaults.latinFont)}" w:eastAsia="${xml(font)}"/>`;
  const run = (size, font, bold = false) => `${fonts(font)}${bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${Number(size) || defaults.size}"/><w:szCs w:val="${Number(size) || defaults.size}"/>`;
  const align = value => `<w:jc w:val="${['left','center','right','both'].includes(value) ? value : 'both'}"/>`;
  const bodyRule = ['auto', 'atLeast'].includes(format.lineRule) ? format.lineRule : 'exact';
  const line = (height, before = 0, after = 0, rule = bodyRule) => `<w:spacing w:before="${Number(before) || 0}" w:after="${Number(after) || 0}" w:line="${Number(height) || defaults.line}" w:lineRule="${rule}"/>`;
  const indent = Number.isFinite(format.firstLine) ? format.firstLine : defaults.firstLine;
  const twoCharacters = indent === 20 * (Number(format.size) || defaults.size);
  const bodyIndent = `<w:ind w:firstLine="${indent}"${twoCharacters ? ' w:firstLineChars="200"' : ''}/>`;
  const flush = '<w:ind w:firstLine="0" w:firstLineChars="0"/>';
  const paragraphStyle = (id, name, properties, runs = '', extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${extra}<w:pPr>${properties}</w:pPr><w:rPr>${runs}</w:rPr></w:style>`;
  const headings = [0, 1, 2].map(index => {
    const before = format.headingBefore?.[index] ?? defaults.headingBefore[index];
    const after = format.headingAfter?.[index] ?? defaults.headingAfter[index];
    const properties = '<w:keepNext/><w:keepLines/>' + line(format.line, before, after) + flush +
      align(format.headingAlign?.[index] || defaults.headingAlign[index]) + `<w:outlineLvl w:val="${index}"/>`;
    const label = run(format.headingSizes?.[index] || defaults.headingSizes[index], format.headingFont || defaults.headingFont,
      format.headingBold?.[index] ?? defaults.headingBold[index]);
    return paragraphStyle(`Heading${index + 1}`, `heading ${index + 1}`, properties, label, '<w:next w:val="Normal"/><w:qFormat/>');
  }).join('');
  const bodySpacing = line(format.line, 0, format.paragraphAfter ?? defaults.paragraphAfter);
  return XML + `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr>${run(format.size)}<w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl/>${bodySpacing}</w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr>${bodySpacing}${bodyIndent}${align(format.alignment)}</w:pPr></w:style>` + headings +
    paragraphStyle('Title', 'Title', '<w:keepNext/>' + line(560, 0, 230, 'exact') + flush + align('center'), run(format.headingSizes?.[0] || 36, format.headingFont || '黑体', true)) +
    paragraphStyle('ThesisAbstract', 'Thesis Abstract', line(format.abstractLine || 400, 0, 0, ['auto', 'atLeast'].includes(format.abstractLineRule) ? format.abstractLineRule : 'exact') + bodyIndent + align(format.alignment), run(format.size)) +
    paragraphStyle('Caption', 'Caption', line(format.line, 90, 90) + flush + align('center'), run(format.captionSize || 24, format.headingFont || '黑体', true)) +
    paragraphStyle('TableText', 'Table Text', line(290, 0, 0, 'exact') + flush + align('left'), run(format.tableSize || 21)) +
    paragraphStyle('ThesisBibliography', 'Thesis Bibliography', `<w:tabs><w:tab w:val="left" w:pos="${format.referenceHanging ?? 720}"/></w:tabs>` + line(format.line) + `<w:ind w:left="${format.referenceHanging ?? 720}" w:hanging="${format.referenceHanging ?? 720}" w:firstLineChars="0"/>` + align(format.alignment), run(format.size)) +
    paragraphStyle('ThesisContents', 'Thesis Contents', line(format.line) + flush + align('left'), run(format.size)) +
    paragraphStyle('ThesisFlush', 'Thesis Flush', line(format.line) + flush + align('left'), run(format.size)) +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="000000"/></w:rPr></w:style></w:styles>';
}

function numbering(lists,numberHeadings,headingNumberStyle) {
  const listStyles = ['bullet','decimal'].map((kind,id) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>` + Array.from({length:9},(_,level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${kind}"/><w:lvlText w:val="${kind === 'bullet' ? '•' : `%${level + 1}.`}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="${(level + 1) * 420}"/></w:tabs><w:ind w:left="${(level + 1) * 420}" w:hanging="300"/></w:pPr></w:lvl>`).join('') + '</w:abstractNum>').join('');
  const ieee = headingNumberStyle === 'roman';
  const formats = ieee ? ['upperRoman','upperLetter','decimal'] : ['decimal','decimal','decimal'];
  const labels = ieee ? ['%1.','%2.','%3)'] : ['%1','%1.%2','%1.%2.%3'];
  const headingStyle = numberHeadings ? '<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="multilevel"/>' +
    formats.map((format,level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:suff w:val="space"/><w:lvlText w:val="${labels[level]}"/><w:lvlJc w:val="left"/></w:lvl>`).join('') + '</w:abstractNum>' : '';
  const headingList = numberHeadings ? '<w:num w:numId="1"><w:abstractNumId w:val="2"/></w:num>' : '';
  const listInstances = lists.map(list => `<w:num w:numId="${list.id}"><w:abstractNumId w:val="${list.kind === 'bullet' ? 0 : 1}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${list.start}"/></w:lvlOverride></w:num>`).join('');
  return XML + `<w:numbering xmlns:w="${W}">${listStyles}${headingStyle}${headingList}${listInstances}</w:numbering>`;
}

function renderStructuredDocx(blocks, context) {
  const tableWidth = context.tableWidth;
  const bookmarks = new Map(blocks.filter(block => block.id).map((block, index) => [block.id, { name: `Thesis_${index + 1}`, id: index + 1 }]));
  const bookmark = (id, markup) => {
    const target = bookmarks.get(id);
    return target ? `<w:bookmarkStart w:id="${target.id}" w:name="${target.name}"/>${markup}<w:bookmarkEnd w:id="${target.id}"/>` : markup;
  };
  const parts = (runs = []) => runs.map(run => {
    if (run.omml) return run.omml;
    const formatting = directRunProperties(run);
    const target = bookmarks.get(run.link);
    const markup = textRun(run.text || '', (target ? '<w:rStyle w:val="Hyperlink"/>' : '') + formatting);
    return target ? `<w:hyperlink w:anchor="${target.name}">${markup}</w:hyperlink>` : markup;
  }).join('');
  const line = (block, style, options = '', runs = block.runs || [{ text: block.text, link: block.link }]) => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${options}</w:pPr>${bookmark(block.id, parts(runs))}</w:p>`;
  const directFormat = (block, indent) => directParagraphProperties(block,context,indent);
  const formattedCell = (paragraphs, align, bold) => paragraphs.map(block => {
    const paragraphFormat = {textAlign:align, ...block.paragraphFormat};
    const runs = bold ? block.runs.map(run => ({ ...run, bold:true })) : block.runs;
    return line(block, 'TableText', directFormat({ ...block, type:'tableCell', paragraphFormat }), runs);
  }).join('');
  return blocks.map(block => {
    if (block.type === 'table') return table(block.rows, block.alignments || [], context, block, formattedCell);
    if (block.type === 'pageBreak') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    if (block.type === 'image' || block.type === 'coverImage') {
      const { bytes, width, height } = block.png;
      const number = context.images.length + 1, name = `figure-${number}.png`, rid = `image${number}`;
      context.images.push({ name, rid, bytes });
      const cover = block.type === 'coverImage';
      const heightLimit = context.figureHeight || 4250000;
      const ratio = cover ? Math.min(11906 * 635 / width, 16838 * 635 / height) : Math.min(tableWidth * 635 * Math.max(0.25, (block.width || 100) / 100) / width, heightLimit / height);
      const cx = Math.round(width * ratio), cy = Math.round(height * ratio);
      const desc = xml(block.description || '论文插图');
      const anchor = cover ? '<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>' : '<wp:inline distT="0" distB="0" distL="0" distR="0">';
      const drawing = `<w:r><w:drawing>${anchor}<wp:extent cx="${cx}" cy="${cy}"/>${cover ? '<wp:wrapNone/>' : ''}<wp:docPr id="${number}" name="${desc}" descr="${desc}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${number}" name="${desc}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:${cover ? 'anchor' : 'inline'}></w:drawing></w:r>`;
      // Body styles may use exact spacing, which clips an inline image to one line.
      const layout = cover ? '' : '<w:keepNext/><w:snapToGrid w:val="0"/><w:spacing w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/>';
      return `<w:p><w:pPr>${layout}<w:jc w:val="center"/></w:pPr>${bookmark(block.id, drawing)}</w:p>`;
    }
    if (block.type === 'equation') {
      const tabs = `<w:tabs><w:tab w:val="center" w:pos="${Math.round(tableWidth / 2)}"/><w:tab w:val="right" w:pos="${tableWidth}"/></w:tabs>`;
      return line(block, 'ThesisFlush', tabs + '<w:spacing w:before="120" w:after="120"/>', [{ text: '\t' }, { omml: block.omml }, { text: '\t' + block.text }]);
    }
    if (block.type === 'title') return line(block, 'Title', directFormat(block));
    if (block.type === 'coverLabel') return line(block, 'Heading2', '<w:jc w:val="center"/><w:spacing w:before="1900" w:after="100"/>');
    if (block.type === 'coverInfo') return line(block, 'Normal', '<w:jc w:val="center"/><w:spacing w:after="200"/>');
    if (block.type === 'caption') return line(block, 'Caption', block.keepNext ? '<w:keepNext/>' : '');
    if (block.type === 'abstract') return line(block, 'ThesisAbstract', directFormat(block, (block.indent || 0) * 360));
    if (block.type === 'reference') return line(block, 'ThesisBibliography', '', [{ text: `${block.label ? block.label + '\t' : ''}${block.text}` }]);
    if (block.type === 'contents' && bookmarks.has(block.link)) {
      const target = bookmarks.get(block.link).name;
      const tabs = `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${tableWidth}"/></w:tabs>`;
      const indent = block.level > 1 ? `<w:ind w:left="${(block.level - 1) * 360}"/>` : '';
      return `<w:p><w:pPr><w:pStyle w:val="ThesisContents"/>${tabs}${indent}</w:pPr>${parts([{text:block.text,link:block.link}])}${textRun('\t')}<w:fldSimple w:instr=" PAGEREF ${target} \\h " w:dirty="true"/></w:p>`;
    }
    const indent = (block.indent || (block.type === 'contents' ? block.level - 1 : 0)) * 360;
    return line(block, block.type === 'heading' ? `Heading${block.level}` : block.type === 'contents' ? 'ThesisContents' : 'Normal', directFormat(block, indent));
  }).join('');
}

/** Create a standard editable Word document locally; pagination is determined by Word/WPS. */
export function buildReviewDocx(options = {}) {
  if (typeof options === 'string') options = { text: options };
  const templateLayout = normalizeAcademicTemplateLayout(options.templateLayout);
  const text = String(options.text ?? options.markdown ?? '').trim();
  const structured = options.structuredBlocks?.length ? options.structuredBlocks : null;
  if (!text && !structured) throw new Error('暂无可导出的正文，请先生成或恢复综述。');
  const title = String(options.title || text.match(/^#\s+([^\n]+)(?:\n|$)/)?.[1] || '文献综述').trim() || '文献综述';
  const journal = options.documentStyle === 'journal';
  const templateMargin = key => {
    const margin = Number(options.templateStyle?.margins?.[key]);
    return options.documentStyle === 'thesis' ? Math.min(3200, Math.max(240, margin || SHU_THESIS_STYLE.margins[key])) :
      Math.min(3000, Math.max(500, margin || 1440));
  };
  const page = templateLayout ? templatePage(templateLayout.page) : null;
  const academicStyle = options.documentStyle === 'academic';
  const headingDepth = options.academicHeadingLevel === 2 ? 2 : 1;
  const mainHeadings = academicStyle ? text.split(/\r?\n/).filter(line => line.trimStart().startsWith('#'.repeat(headingDepth) + ' ')).join('\n') : text;
  const manuallyNumbered = NUMBERED_HEADING.test(mainHeadings) || (academicStyle && /^\s*#{1,2}\s+[IVXLCDM]+\.\s+(?=\S)/mu.test(mainHeadings));
  const numberHeadings = templateLayout?.numberHeadings && !manuallyNumbered;
  const pageSize = page ? `<w:pgSz w:w="${twips(page.width)}" w:h="${twips(page.height)}"${page.width > page.height ? ' w:orient="landscape"' : ''}/>` : '<w:pgSz w:w="11906" w:h="16838"/>';
  const templateMargins = page && `<w:pgMar ${['top','right','bottom','left','header','footer'].map(key => `w:${key}="${twips(page[key])}"`).join(' ')} w:gutter="0"/>`;
  const pageMargins = templateMargins || (journal ? '<w:pgMar w:top="1361" w:right="1417" w:bottom="1247" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>' : structured ? `<w:pgMar w:top="${templateMargin('top')}" w:right="${templateMargin('right')}" w:bottom="${templateMargin('bottom')}" w:left="${templateMargin('left')}" w:header="708" w:footer="708" w:gutter="0"/>` : '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>');
  const columns = page?.columns > 1 ? `<w:cols w:num="${page.columns}" w:space="${twips(page.columnGap)}"/>` : '';
  const pageNumber = '<w:fldSimple w:instr=" PAGE ">' + textRun('1') + '</w:fldSimple>';
  const numericFooter = page || options.documentStyle === 'thesis' && options.templateStyle?.pageNumberFormat === 'number';
  const footer = numericFooter ? pageNumber : textRun('第 ') + pageNumber + textRun(' 页');
  const showNumbers = (options.includePageNumbers ?? templateLayout?.pageNumbers) !== false;
  const headerNumber = showNumbers && templateLayout?.pageNumberPosition === 'header';
  const numberReference = showNumbers ? headerNumber ? '<w:headerReference w:type="default" r:id="header"/>' : '<w:footerReference w:type="default" r:id="footer"/>' : '';
  const firstPage = showNumbers && templateLayout?.firstPageNumber === false ? '<w:titlePg/>' : '';
  const grid = page?.gridLine ? `<w:docGrid w:type="lines" w:linePitch="${twips(page.gridLine)}"/>` : '';
  const section = (columnProperties, type = '') => `<w:sectPr>${numberReference}${type}${pageSize}${pageMargins}${columnProperties}${firstPage}${grid}</w:sectPr>`;
  const academic = academicStyle ? {
    frontMatter:options.academicFrontMatter,
    headingLevel:options.academicHeadingLevel,
    abstractHeading:options.academicAbstractHeading,
    abstractSpansColumns:options.academicAbstractSpansColumns,
    columnBreak:columns ? '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>' +
      section('', '<w:type w:val="continuous"/>') + '</w:pPr></w:p>' : '',
  } : null;
  const context = {links:[],lists:[],journal,page,layout:templateLayout,numberHeadings,threeLineTable:journal || templateLayout?.threeLineTable,academic,images:[],paragraphFormats:options.paragraphFormats,
    ...(structured ? { tableWidth:11906 - templateMargin('left') - templateMargin('right') } : {}),
    ...(options.documentStyle === 'thesis' ? { thesisStyle:options.templateStyle, figureHeight:Math.min(6800000,(16838 - templateMargin('top') - templateMargin('bottom') - 850) * 635) } : {}) };
  const {body,fullWidth} = structured ? {body:renderStructuredDocx(structured, context),fullWidth:false} : parseBody(text,context,title,options.includeTitle !== false);
  const relationship = (id, type, target, external = false) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ''}/>`;
  const structuredNamespaces = structured ? ' xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"' : '';
  const parts = {
    '[Content_Types].xml': XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + (context.images.length ? '<Default Extension="png" ContentType="image/png"/>' : '') + [['document', 'document.main'], ['styles', 'styles'], ['numbering', 'numbering'], ['footer1', 'footer'], ['settings', 'settings'], ...(headerNumber ? [['header1','header']] : [])].map(([file, kind]) => `<Override PartName="/word/${file}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`).join('') + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    '_rels/.rels': XML + `<Relationships xmlns="${RELS}">${relationship('officeDocument', 'officeDocument', 'word/document.xml')}<Relationship Id="coreProperties" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'docProps/core.xml': XML + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title><dc:creator>研迹</dc:creator></cp:coreProperties>`,
    'word/document.xml': XML + `<w:document xmlns:w="${W}" xmlns:r="${R}"${structuredNamespaces}><w:body>${body}${section(fullWidth ? '' : columns,academic?.columnBreak && !fullWidth ? '<w:type w:val="continuous"/>' : '')}</w:body></w:document>`,
    'word/_rels/document.xml.rels': XML + `<Relationships xmlns="${RELS}">${relationship('styles', 'styles', 'styles.xml')}${relationship('numbering', 'numbering', 'numbering.xml')}${relationship('settings', 'settings', 'settings.xml')}${relationship('footer', 'footer', 'footer1.xml')}${headerNumber ? relationship('header','header','header1.xml') : ''}${context.links.map(link => relationship(link.id, 'hyperlink', link.target, true)).join('')}${context.images.map(image => relationship(image.rid, 'image', `media/${image.name}`)).join('')}</Relationships>`,
    'word/styles.xml': styles({...options,templateLayout}),
    'word/numbering.xml': numbering(context.lists,numberHeadings,options.academicHeadingNumberStyle),
    'word/settings.xml': XML + `<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="420"/><w:updateFields w:val="true"/></w:settings>`,
    'word/footer1.xml': XML + `<w:ftr xmlns:w="${W}"><w:p><w:pPr>${options.documentStyle === 'thesis' ? '<w:ind w:firstLine="0" w:firstLineChars="0"/>' : ''}<w:jc w:val="center"/></w:pPr>${footer}</w:p></w:ftr>`
  };
  if (headerNumber) parts['word/header1.xml'] = XML + `<w:hdr xmlns:w="${W}"><w:p><w:pPr><w:jc w:val="right"/></w:pPr>${pageNumber}</w:p></w:hdr>`;
  const files = Object.fromEntries(Object.entries(parts).map(([path, content]) => [path, strToU8(content)]));
  for (const image of context.images) files[`word/media/${image.name}`] = image.bytes;
  return zipSync(files, { level: 6 });
}

/** Browser download; no document content is uploaded during export. */
export function downloadReviewDocx(options = {}) {
  if (typeof options === 'string') options = { text: options };
  const bytes = buildReviewDocx(options);
  const base = String(options.filename || options.title || '文献综述').replace(/\.docx$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').slice(0, 100) || '文献综述';
  const filename = base + '.docx', url = URL.createObjectURL(new Blob([bytes], { type: REVIEW_DOCX_MIME }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return filename;
}
