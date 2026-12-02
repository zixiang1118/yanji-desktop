// All document data stays in this browser; libraries and fonts are same-origin.
import {templatePage,templateParagraphStyle} from './academic-export-format.js';
import {academicTemplateFrontMatter,normalizeAcademicTemplateLayout} from './academic-template-layout.js';
export const REPLY_PDF_MIME = 'application/pdf';
export const REPLY_PDF_FONT_URL = new URL('./vendor/reply-pdf/NotoSansSC-Regular.ttf', import.meta.url);
export const JOURNAL_PDF_FONT_URL = new URL('./vendor/reply-pdf/NotoSerifSC-Regular.ttf', import.meta.url);
export const PDF_SYMBOL_FONT_URL = new URL('./vendor/reply-pdf/YanjiPDFSymbols-Regular.ttf', import.meta.url);
export const PDF_UNICODE_FONT_URL = new URL('./vendor/reply-pdf/DejaVuSans.ttf', import.meta.url);
let runtimePromise, fontPromise, journalFontPromise;
const fallbackFontRequests = new Map();
const A4 = [595.2756, 841.8898], MARGIN = 57, BOTTOM = 62;
const symbolRange = /[\u02b0-\u02ff\u1d2c-\u1d6a\u1d9b-\u1dbf\u2070-\u209f\u2200-\u22ff]/u;

async function runtime() {
  if (!runtimePromise) runtimePromise = Promise.all([
    import('./vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js'),
    import('./vendor/reply-pdf/fontkit-1.1.1.esm.js'),
  ]).catch(error => { runtimePromise = null; throw error; });
  const [pdf, kit] = await runtimePromise;
  return { ...pdf, fontkit: kit.default };
}
async function getFontBytes(options, journal = false) {
  if (journal) {
    if (options.journalFontBytes) return options.journalFontBytes;
    if (!journalFontPromise) journalFontPromise = fetch(JOURNAL_PDF_FONT_URL, { signal: AbortSignal.timeout(45000) }).then(async response => {
      if (!response.ok) throw new Error('PDF 论文字体未能加载，请检查网络后重试。');
      return new Uint8Array(await response.arrayBuffer());
    }).catch(error => { journalFontPromise = null; throw error; });
    return journalFontPromise;
  }
  if (options.fontBytes) return options.fontBytes;
  if (!fontPromise) fontPromise = fetch(REPLY_PDF_FONT_URL, { signal: AbortSignal.timeout(45000) }).then(async response => {
    if (!response.ok) throw new Error('PDF 中文字体未能加载，请检查网络后重试。');
    return new Uint8Array(await response.arrayBuffer());
  }).catch(error => { fontPromise = null; throw error; });
  return fontPromise;
}

function getFallbackFontBytes(options, symbolsOnly) {
  const supplied = symbolsOnly ? options.symbolFontBytes : options.unicodeFontBytes;
  if (supplied) return supplied;
  const url = symbolsOnly ? PDF_SYMBOL_FONT_URL : PDF_UNICODE_FONT_URL;
  if (!fallbackFontRequests.has(url)) {
    const request = fetch(url, { signal:AbortSignal.timeout(45000) }).then(async response => {
      if (!response.ok) throw Error('PDF 补充字体未能加载，请重试。');
      return new Uint8Array(await response.arrayBuffer());
    }).catch(error => { fallbackFontRequests.delete(url); throw error; });
    fallbackFontRequests.set(url,request);
  }
  return fallbackFontRequests.get(url);
}

function inlineText(value) {
  return String(value).replace(/!\[([^\]\n]*)\]\(([^\s)]+)\)/g, '$1（图片：$2）')
    .replace(/\[([^\]\n]+)\]\(([^\s)]+)\)/g, '$1 ($2)')
    .replace(/`([^`\n]+)`/g, '$1').replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
    .replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, '$1');
}
function tableCells(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
  return value.split(/(?<!\\)\|/).map(cell => inlineText(cell.trim().replace(/\\\|/g, '|')));
}
function tableStart(lines, index) {
  if (!lines[index]?.includes('|') || !lines[index + 1]) return false;
  const cells = tableCells(lines[index + 1]);
  return cells.length > 1 && cells.every(cell => /^:?-{3,}:?$/.test(cell)) && tableCells(lines[index]).length === cells.length;
}

const blockRole = block => block.role || (block.type === 'title' ? 'title' : block.type === 'heading' ? `heading${block.level}` : 'body');
const blockText = block => block.type === 'table' ? block.rows.flat().join('') : (block.label || '') + (block.text || '');
const serifName = /times|cambria|georgia|garamond|palatino|simsun|song|fangsong|kaiti|mingliu|serif|[宋楷明]/i;
const prefersSerif = name => !/sans[\s-]*serif/i.test(name) && serifName.test(name);
const academicMetadataRoles = ['authors','affiliation','team'];
const numberedHeading = /^(?:(\d+)(?:\.\d+)*|([IVXLCDM]+)|[一二三四五六七八九十]+)(?:[.、．:：)）]\s*|\s+)/;
const chapterOrdinal = /^(?:第[一二三四五六七八九十\d]+[章节]\s*)/;
const abstractHeading = /^(?:摘\s*要|结构式摘要|abstract)$/i;
const keywordHeading = /^(?:关\s*键\s*[词字]|key\s*words|index terms)$/i;
const referencesHeading = /^(?:references|bibliography|参考文献|参考资料)$/i;
const unnumberedHeading = /^(?:appendix(?:\s|\b)|附录|acknowledg(?:e)?ments?$|致谢$)/i;
const romanValues = [['M',1000],['CM',900],['D',500],['CD',400],['C',100],['XC',90],['L',50],['XL',40],['X',10],['IX',9],['V',5],['IV',4],['I',1]];
function romanNumber(value) {
  let result = '';
  for (const [symbol,weight] of romanValues) {
    result += symbol.repeat(Math.floor(value / weight));
    value %= weight;
  }
  return result;
}

function existingHeadingNumber(match) {
  if (match?.[1]) return Number(match[1]);
  if (!match?.[2]) return 0;
  let remaining = match[2], value = 0;
  for (const [symbol,weight] of romanValues) {
    while (remaining.startsWith(symbol)) {
      remaining = remaining.slice(symbol.length);
      value += weight;
    }
  }
  return remaining ? 0 : value;
}

function academicPdfBlocks(blocks,options) {
  const customAbstract = String(options.academicAbstractHeading || '').trim();
  const headingStyle = options.academicHeadingNumberStyle;
  const mainLevel = options.academicHeadingLevel === 1 ? 1 : 2;
  let section = 'body', index = 0;
  return blocks.flatMap(block => {
    if (block.role || block.type === 'title') return [block];
    if (block.type === 'heading') {
      const number = block.text.match(numberedHeading);
      const displayLabel = block.text.replace(numberedHeading,'').replace(chapterOrdinal,'').replace(/\s*[:：.]$/,'').trim();
      const main = block.level <= mainLevel;
      if (main && (abstractHeading.test(displayLabel) || displayLabel === customAbstract)) {
        section = 'abstract';
        return [{...block,role:'abstractLabel'}];
      }
      if (main && keywordHeading.test(displayLabel)) {
        section = 'keywords';
        return [{...block,role:'keywordsLabel'}];
      }
      if (main && referencesHeading.test(displayLabel)) {
        section = 'reference';
        return [{...block,role:'referencesHeading'}];
      }
      if (main) section = 'body';
      let {text} = block;
      if (main && options.templateLayout.numberHeadings && !unnumberedHeading.test(displayLabel)) {
        index++;
        const explicit = existingHeadingNumber(number);
        if (explicit > index && explicit <= 100) index = explicit;
        if (!number && !chapterOrdinal.test(text)) text = (headingStyle === 'roman' ? romanNumber(index) + '.' : index) + '  ' + text;
      }
      return [{...block,text,role:`heading${Math.max(1,Math.min(3,block.level - mainLevel + 1))}`}];
    }
    if (block.type === 'table') return [{...block,role:'tableText'}];
    if (block.type !== 'paragraph') return [block];
    const front = academicTemplateFrontMatter(block.text.trimStart());
    if (front?.role === 'keywords' || front?.role === 'keywordsEnglish' || /^Index\s+Terms\s*[:：—–-]/i.test(block.text.trimStart())) {
      return [{...block,role:'keywords'}];
    }
    if (front?.role === 'abstract' || front?.role === 'abstractEnglish') {
      const includeLabel = section !== 'abstract';
      section = 'abstract';
      return [
        ...(includeLabel ? [{type:'heading',level:mainLevel,text:front.label.trim().replace(/[:：]$/,''),role:'abstractLabel'}] : []),
        ...(front.body ? [{...block,text:front.body,role:'abstract'}] : []),
      ];
    }
    if (section === 'body') {
      const label = block.text.trimStart();
      if (/^(?:table|表)\s*\d+(?:[.\-]\d+)*(?:[\s：:.、])/i.test(label)) return [{...block,role:'tableCaption'}];
      if (/^(?:fig(?:ure)?\.?|图)\s*\d+(?:[.\-]\d+)*(?:[\s：:.、])/i.test(label)) return [{...block,role:'figureCaption'}];
    }
    return [{...block,role:section}];
  });
}

function standardTemplateFont(fonts,style) {
  const name = style.font;
  const family = /courier|consolas|mono/i.test(name) ? 'Courier' : prefersSerif(name) ? 'TimesRoman' : 'Helvetica';
  const weight = style.bold ? 'Bold' : '';
  const slant = style.italic ? family === 'TimesRoman' ? 'Italic' : 'Oblique' : '';
  return fonts[family + weight + slant];
}

/** Parse only document structure. HTML, scripts and math remain inert text. */
export function parseReplyPdfBlocks(text, options = {}) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n'), blocks = [];
  const academic = options.documentStyle === 'academic' && options.templateLayout;
  const metadataRoles = academic && Array.isArray(options.academicFrontMatter) ?
    options.academicFrontMatter.filter(role => academicMetadataRoles.includes(role)) : [];
  const title = String(options.title || lines.find(line => /^#\s+/.test(line))?.replace(/^#\s+/, '') || '研究文稿');
  if (options.includeTitle !== false) {
    blocks.push({ type: 'title', text: inlineText(title) });
    const first = lines.findIndex(line => line.trim());
    if (first >= 0 && lines[first].replace(/^#\s+/, '').trim() === title.trim()) lines.splice(first, 1);
  }
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], trimmed = line.trim();
    if (!trimmed) { i++; continue; }
    if (metadataRoles.length && !/^#{1,6}\s/.test(trimmed)) {
      blocks.push({type:'paragraph',text:inlineText(line),role:metadataRoles.shift()}); i++; continue;
    }
    metadataRoles.length = 0;
    if (/^(```|~~~)/.test(trimmed)) {
      const fence = trimmed.slice(0, 3); i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) blocks.push({ type: 'code', text: lines[i++] });
      if (i < lines.length) i++;
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const text = inlineText(heading[2]);
      blocks.push({type:'heading',level:Math.min(academic ? 4 : 3,heading[1].length),
        text:academic ? text.replace(/\\([\\\x60*_[\]<>#])/g,'$1') : text});
      i++; continue;
    }
    if (tableStart(lines, i)) {
      const rows = [tableCells(lines[i])], separators = tableCells(lines[i + 1]); i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = tableCells(lines[i]); if (cells.length !== rows[0].length) break;
        rows.push(cells); i++;
      }
      blocks.push({ type: 'table', rows, ...(academic || options.documentStyle === 'journal' ? {
        alignments: separators.map(value => value.endsWith(':') ? value.startsWith(':') ? 'center' : 'right' : value.startsWith(':') || academic ? 'left' : 'center'),
      } : {}) }); continue;
    }
    const item = line.match(/^(\s*)([-+*]|[0-9]+[.)])\s+(.+)$/);
    if (item) { blocks.push({ type: 'list', level: Math.min(5, Math.floor(item[1].replace(/\t/g, '    ').length / 2)), text: inlineText((/\d/.test(item[2]) ? item[2] : '•') + ' ' + item[3]) }); i++; continue; }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { i++; continue; }
    const parts = [line.replace(/^>\s?/, '')]; i++;
    while (i < lines.length && lines[i].trim() && !/^(?:\s*#{1,6}\s|\s*[-+*]\s|\s*\d+[.)]\s|\s*```|\s*~~~|\s*>)/.test(lines[i]) && !tableStart(lines, i)) parts.push(lines[i++]);
    blocks.push({ type: 'paragraph', text: inlineText(parts.join('\n')) });
  }
  return academic ? academicPdfBlocks(blocks,options) : blocks;
}

/** Build a searchable, font-embedded PDF. No model/provider request is made. */
export async function buildReplyPdf(options = {}) {
  if (typeof options === 'string') options = { text: options };
  const layout = normalizeAcademicTemplateLayout(options.templateLayout);
  const formatted = layout && (Object.keys(layout.page).length || Object.keys(layout.styles).length) ? layout : null;
  const geometry = formatted ? templatePage(formatted.page) : null;
  const journal = options.documentStyle === 'journal' && !formatted;
  const academic = options.documentStyle === 'academic' && Boolean(formatted);
  const pageSize = geometry ? [geometry.width,geometry.height] : A4;
  const structured = options.structuredBlocks?.length ? options.structuredBlocks : null;
  const thesis = structured && options.documentStyle === 'thesis' ? options.templateStyle || {} : null;
  const serifBody = journal || Boolean(thesis && prefersSerif(thesis.font || '宋体'));
  const marginFromTemplate = (key, fallback) => {
    const value = Number(thesis?.margins?.[key]);
    return value ? Math.min(150, Math.max(25, value / 20)) : fallback;
  };
  const margin = geometry?.left ?? (journal ? 70.8661 : marginFromTemplate('left', MARGIN));
  const topMargin = geometry?.top ?? (journal ? 68.0315 : marginFromTemplate('top', MARGIN)), bottom = geometry?.bottom ?? (journal ? 62.3622 : marginFromTemplate('bottom', BOTTOM));
  const pageNumbers = layout?.pageNumbers ?? (options.includePageNumbers !== false);
  const text = String(options.text ?? options.markdown ?? '');
  if (!text.trim() && !structured) throw new Error('暂无可导出的正文，请先生成内容。');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Error('正文含不可打印的控制字符，请清理后重试 PDF 导出。');
  options.signal?.throwIfAborted();
  options.onProgress?.('正在准备 PDF 字体与排版…');
  const title = String(options.title || text.match(/^#\s+([^\n]+)/)?.[1] || '研究文稿');
  const blocks = structured || parseReplyPdfBlocks(text, {...options,title,templateLayout:academic ? formatted : null});
  const numericFooter = Boolean(formatted || thesis?.pageNumberFormat === 'number');
  const footerCoverage = pageNumbers ? numericFooter ? '0123456789' : '第0123456789页 / ' : '';
  const coverageBlocks = [...blocks,{type:'paragraph',text:footerCoverage}];
  const needed = coverageBlocks.map(blockText).join('');
  const asciiOnly = /^[\x20-\x7e\n\r\t]*$/.test(needed);
  const { PDFDocument, rgb, fontkit, PDFName, PDFHexString, StandardFonts, setCharacterSpacing,setWordSpacing,
    beginText,endText,setTextMatrix,setFontAndSize,showText,pushGraphicsState,popGraphicsState,setFillingColor,
    setStrokingColor,setLineWidth,setTextRenderingMode,TextRenderingMode } = await runtime();
  options.signal?.throwIfAborted();
  const doc = await PDFDocument.create();
  if (!asciiOnly) doc.registerFontkit(fontkit);
  const coverages = new Map();
  const covers = (selected,char) => {
    if (!coverages.has(selected)) coverages.set(selected,new Set(selected.getCharacterSet()));
    return coverages.get(selected).has(char.codePointAt(0));
  };
  // Embedding the whole static face preserves native composite glyphs.
  const embeddedCjk = new Map();
  const cjk = serif => {
    if (!embeddedCjk.has(serif)) embeddedCjk.set(serif,getFontBytes(options,serif)
      .then(bytes => doc.embedFont(bytes,{subset:false})));
    return embeddedCjk.get(serif);
  };
  const roleStyles = new Map(), roleFonts = new Map(), fontFallbacks = new Map();
  if (formatted) {
    const byStyle = new Map();
    for (const role of new Set(coverageBlocks.map(blockRole))) {
      const style = templateParagraphStyle(formatted.styles,role);
      const standard = standardTemplateFont(StandardFonts,style);
      const isSerif = prefersSerif(style.eastAsiaFont || style.font);
      const key = `${standard}:${isSerif}`;
      if (!byStyle.has(key)) byStyle.set(key,await doc.embedFont(standard));
      const face = byStyle.get(key);
      const needsCjk = coverageBlocks.some(block => blockRole(block) === role && [...blockText(block)].some(char =>
        !/[\n\r\t]/.test(char) && !symbolRange.test(char) && !covers(face,char)));
      if (needsCjk && !fontFallbacks.has(face)) fontFallbacks.set(face,await cjk(isSerif));
      roleStyles.set(role,style); roleFonts.set(role,face);
    }
  }
  const requestedLatinFont = thesis?.latinFont || 'Times New Roman';
  const latinFont = thesis ? await doc.embedFont(
    /courier/i.test(requestedLatinFont) ? StandardFonts.Courier : /times|roman|georgia/i.test(requestedLatinFont) ? StandardFonts.TimesRoman : StandardFonts.Helvetica
  ) : null;
  const ascii = /^[\x20-\x7e]+$/;
  const font = formatted ? roleFonts.get('body') : asciiOnly ? latinFont || await doc.embedFont(StandardFonts.TimesRoman) : await cjk(serifBody);
  const headingFont = serifBody ? asciiOnly ? await doc.embedFont(StandardFonts.HelveticaBold) : await cjk(false) : font;
  const isThesisHeading = block => thesis && ['title','heading','caption','coverLabel'].includes(block.type);
  const headingBold = block => block.type === 'heading' ? (thesis?.headingBold?.[block.level - 1] ?? block.level === 1) : true;
  const headingFaces = new Map();
  if (thesis) for (const bold of new Set(blocks.filter(isThesisHeading).map(headingBold))) {
    const face = await doc.embedFont(standardTemplateFont(StandardFonts, { font:requestedLatinFont, bold }));
    if (!asciiOnly) fontFallbacks.set(face,await cjk(prefersSerif(thesis.headingFont || '黑体')));
    headingFaces.set(bold,face);
  }
  const selectFont = block => formatted ? roleFonts.get(blockRole(block)) : isThesisHeading(block) ? headingFaces.get(headingBold(block)) :
    journal && ['title','heading'].includes(block.type) ? headingFont : font;
  const thesisRunFaces = new Map(), thesisRunFonts = new Map(), customThesisFonts = new Set(headingFaces.values());
  const hasRunFormat = run => run.fontFamily || run.fontSize || run.color || run.fontWeight || run.bold || run.italic || run.underline || run.strike;
  const tableParagraphs = block => block.cellParagraphs?.flat(2).filter(Boolean) || [];
  if (thesis) for (const block of blocks.flatMap(block => block.type === 'table' ? tableParagraphs(block) : [block])) for (const run of block.runs || []) {
    if (!hasRunFormat(run) || !run.text) continue;
    const heading = isThesisHeading(block);
    const style = {font:run.fontFamily || requestedLatinFont, bold:run.fontWeight !== 'normal' && (run.bold || heading && headingBold(block)), italic:run.italic};
    const standard = standardTemplateFont(StandardFonts,style);
    const serif = run.fontFamily ? prefersSerif(run.fontFamily) : heading ? prefersSerif(thesis.headingFont || '黑体') : serifBody;
    const key = `${standard}:${serif}`;
    if (!thesisRunFonts.has(key)) thesisRunFonts.set(key,await doc.embedFont(standard));
    const face = thesisRunFonts.get(key);
    customThesisFonts.add(face);
    if (!fontFallbacks.has(face) && [...run.text].some(char => !/[\n\r\t]/.test(char) && !symbolRange.test(char) && !covers(face,char))) {
      fontFallbacks.set(face,await cjk(serif));
    }
    thesisRunFaces.set(run,{face,style});
  }
  const availableFont = (base,char) => latinFont && !customThesisFonts.has(base) && ascii.test(char) ? latinFont : covers(base,char) ? base :
    fontFallbacks.has(base) && covers(fontFallbacks.get(base),char) ? fontFallbacks.get(base) : null;
  const missing = new Set();
  const checkGlyphs = (value, face) => {
    for (const char of value) if (!/[\n\r\t]/.test(char) && !availableFont(face,char)) missing.add(char);
  };
  for (const block of coverageBlocks) {
    const activeFont = selectFont(block);
    if (thesis && block.type === 'table') {
      for (const [index,row] of block.rows.entries()) for (const [col,cell] of row.entries()) {
        const face = index === 0 ? headingFont : activeFont;
        const paragraphs = block.cellParagraphs?.[index]?.[col];
        if (paragraphs?.length) {
          for (const paragraph of paragraphs) for (const run of paragraph.runs || [{text:paragraph.text}]) {
            checkGlyphs(run.text || '', thesisRunFaces.get(run)?.face || face);
          }
        } else checkGlyphs(cell,face);
      }
    } else if (thesis && block.runs?.length) {
      for (const run of block.runs) checkGlyphs(run.text || '', thesisRunFaces.get(run)?.face || activeFont);
    } else checkGlyphs(blockText(block), activeFont);
  }
  // The compact symbol face is a subset of the full Unicode fallback.
  const fallbackFont = missing.size ? await doc.embedFont(
    await getFallbackFontBytes(options,[...missing].every(char => symbolRange.test(char))),{subset:false}
  ) : null;
  options.signal?.throwIfAborted();
  if (fallbackFont) for (const char of missing) if (covers(fallbackFont,char)) missing.delete(char);
  if (missing.size) throw new Error('PDF 字体暂不支持这些字符：' + [...missing].slice(0, 8).join(' ') + '。正文未被删改，请使用 Word 导出或调整这些字符。');
  const fontFor = (activeFont,char) => availableFont(activeFont,char) || fallbackFont;
  function fontRuns(value,activeFont) {
    if ((!fallbackFont && !latinFont && !fontFallbacks.has(activeFont)) || !value) return [{font:activeFont,text:value}];
    const runs = [];
    for (const char of value) {
      const face = fontFor(activeFont,char);
      const last = runs.at(-1);
      if (last?.font === face) last.text += char;
      else runs.push({font:face,text:char});
    }
    return runs;
  }
  // The standard fonts are drawn with Tj, which applies their advances without kerning.
  const runWidth = (value,size,face) => (academic || thesis) && typeof face.embedder.font?.layout !== 'function' ?
    [...value].reduce((total,char) => total + glyphWidth(char,size,face),0) : face.widthOfTextAtSize(value,size);
  const textWidth = (value,size,activeFont = font) => fontRuns(value,activeFont)
    .reduce((total,run) => total + runWidth(run.text,size,run.font),0);
  doc.setTitle(title); doc.setAuthor('研迹'); doc.setCreator('研迹'); doc.setProducer('研迹 · pdf-lib');
  const black = rgb(0.08, 0.08, 0.08), gray = rgb(0.42, 0.42, 0.42), lineColor = rgb(0.76, 0.78, 0.80);
  const columnWidth = geometry?.columnWidth ?? pageSize[0] - margin - (journal ? margin : marginFromTemplate('right', MARGIN));
  let spanColumns = academic && geometry.columns > 1;
  let width = spanColumns ? pageSize[0] - geometry.left - geometry.right : columnWidth;
  const widthCache = new Map(), usedGlyphsByFont = new Map(), pageFonts = new WeakMap();
  // Static Noto still contains GSUB alternate glyphs (including digits).
  // pdf-lib's default ToUnicode scans only the base cmap and omits these
  // alternates. Record the glyphs actually drawn, with their source Unicode.
  const rememberGlyphs = (value, activeFont = font) => {
    if (typeof activeFont.embedder.font?.layout !== 'function') return;
    if (!usedGlyphsByFont.has(activeFont)) usedGlyphsByFont.set(activeFont, new Map());
    const usedGlyphs = usedGlyphsByFont.get(activeFont);
    for (const glyph of activeFont.embedder.font.layout(value, activeFont.embedder.fontFeatures).glyphs) {
      const unicode = String.fromCodePoint(...glyph.codePoints), previous = usedGlyphs.get(glyph.id);
      if (previous && previous !== unicode && !(previous.trim() === '' && unicode.trim() === '')) throw new Error('PDF 字体中存在无法唯一复制的字形映射，请使用 Word 导出。');
      usedGlyphs.set(glyph.id, unicode);
    }
  };
  const top = pageSize[1] - topMargin;
  const firstPageTop = academic && Number.isFinite(options.academicFirstPageTop) ?
    pageSize[1] - Math.max(0,Math.min(options.academicFirstPageTop,pageSize[1] - bottom - 54)) : top;
  let page, y, bodyTop = top, column = 0, operations = 0;
  const destinations = new Map(), localLinks = [], contentsPages = [];
  const frameLeft = () => margin + column * (columnWidth + (geometry?.columnGap || 0));
  const newPage = () => {
    const first = doc.getPageCount() === 0;
    page = doc.addPage(pageSize); column = 0; y = bodyTop = first ? firstPageTop : top;
    if (academic && options.academicHeaderRule && first) {
      const y = pageSize[1] - geometry.header;
      page.drawLine({start:{x:margin,y},end:{x:pageSize[0] - geometry.right,y},thickness:0.5,color:rgb(0,0,0)});
    }
  };
  const nextFrame = () => {
    if (spanColumns || column + 1 >= (geometry?.columns || 1)) newPage();
    else { column++; y = bodyTop; }
  };
  newPage();
  function glyphWidth(char,size,face) {
    const key = face.name + ':' + size + ':' + char;
    if (!widthCache.has(key)) widthCache.set(key, face.widthOfTextAtSize(char, size));
    return widthCache.get(key);
  }
  const charWidth = (char,size,activeFont = font) => glyphWidth(char,size,fontFor(activeFont,char));
  function wrapAcademic(value,size,limit,activeFont,firstIndent) {
    const lines = [];
    for (const explicit of String(value).replace(/\t/g,'    ').split('\n')) {
      const units = explicit.trim().match(/ +|[（《〈「『【〔“‘([{]*(?:[\p{Script=Latin}\p{N}_]+(?:[.'’/\-][\p{Script=Latin}\p{N}_]+)*|.)[,.!?;:…，。！？；：、）〕】》〉」』”’\])}]*/gu) || [];
      let buffer = '', used = 0, spaces = '';
      const available = () => limit - (lines.length === 0 ? firstIndent : 0);
      const commit = () => { lines.push({value:buffer,wrapped:true}); buffer = ''; used = 0; };
      for (const unit of units) {
        if (/^ +$/.test(unit)) { spaces += unit; continue; }
        const unitWidth = textWidth(unit,size,activeFont);
        const gapWidth = textWidth(spaces,size,activeFont);
        if (buffer && used + gapWidth + unitWidth > available()) commit();
        if (unitWidth <= available()) {
          if (buffer) { buffer += spaces; used += gapWidth; }
          buffer += unit; used += unitWidth;
        } else for (const char of unit) {
          const advance = charWidth(char,size,activeFont);
          if (buffer && used + advance > available()) commit();
          buffer += char; used += advance;
        }
        spaces = '';
      }
      lines.push({value:buffer,wrapped:false});
    }
    return lines;
  }
  function wrap(value, size, limit, activeFont = font, firstIndent = 0) {
    const lines = [];
    for (const explicit of String(value).replace(/\t/g, '    ').split('\n')) {
      let buffer = '', used = 0;
      const units = explicit.match(thesis ? /https?:\/\/[^\s<>]+|[\p{Script=Latin}\p{N}_]+(?:[.'’\/-][\p{Script=Latin}\p{N}_]+)*|[^\n]/gu : /[A-Za-z0-9_\u1d2c-\u1d6a\u1d9b-\u1dbf\u2070-\u209f]+(?:[.'’\/-][A-Za-z0-9_]+)*|[^\n]/gu) || [''];
      for (const unit of units) {
        const unitWidth = [...unit].reduce((sum, char) => sum + charWidth(char, size, activeFont), 0);
        const available = () => limit - (lines.length === 0 ? firstIndent : 0);
        if (unitWidth <= available()) {
          if (buffer && used + unitWidth > available()) { lines.push(buffer); buffer = ''; used = 0; }
          // Leading source spaces are preserved; natural wrapping does not add spaces.
          buffer += unit; used += unitWidth;
        } else for (const char of unit) {
          const cw = charWidth(char, size, activeFont);
          if (buffer && used + cw > available()) { lines.push(buffer); buffer = ''; used = 0; }
          buffer += char; used += cw;
        }
      }
      lines.push(buffer);
    }
    return lines;
  }
  const ensure = height => {
    if (y - height >= bottom) return;
    nextFrame();
    if (academic && y - height < bottom && bodyTop < top) newPage();
  };
  const location = id => { if (id && !destinations.has(id)) destinations.set(id, { page, y }); };
  const localLink = (id, x, baseline, w, h) => { if (id && w > 0) localLinks.push({ id, page, rect: [x, baseline - 3, x + w, baseline + h] }); };
  const wordGaps = value => value.split(' ').length - 1;
  const linkify = (value, x, baseline, size, activeFont = font, spacing = 0, wordSpacing = 0) => {
    for (const match of value.matchAll(/https?:\/\/[^\s<>]+/g)) {
      let target; try { const url = new URL(match[0].replace(/[),.;，。；]+$/g, '')); target = url.href; } catch { continue; }
      const prefix = value.slice(0,match.index);
      const x1 = x + textWidth(prefix,size,activeFont) + [...prefix].length * spacing + wordGaps(prefix) * wordSpacing;
      const linkWidth = textWidth(match[0],size,activeFont) + [...match[0]].length * spacing;
      const annotation = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x1, baseline - 2, x1 + linkWidth, baseline + size], Border: [0, 0, 0], A: { Type: 'Action', S: PDFName.of('URI'), URI: PDFHexString.fromText(target) } });
      page.node.addAnnot(doc.context.register(annotation));
    }
  };
  const fontKey = (currentPage,face) => {
    if (!pageFonts.has(currentPage)) pageFonts.set(currentPage,new Map());
    const entries = pageFonts.get(currentPage);
    if (!entries.has(face)) entries.set(face,currentPage.node.newFontDictionary(face.name,face.ref));
    return entries.get(face);
  };
  const draw = (value, x, baseline, size, color = black, activeFont = font, spacing = 0, style, wordSpacing = 0, target = page) => {
    if (!value) return;
    const runs = fontRuns(value,activeFont);
    const needsEmphasis = face => (style?.bold || style?.italic) && (face === fontFallbacks.get(activeFont) || face === fallbackFont);
    const emphasizeFallback = runs.some(run => needsEmphasis(run.font));
    if (runs.length === 1 && !emphasizeFallback && !wordSpacing && !((academic || thesis) && spacing)) {
      const [{font:face,text:part}] = runs;
      rememberGlyphs(part,face);
      target.drawText(part,{x,y:baseline,size,font:face,color});
    } else {
      // Keep adjacent glyphs in one PDF text object so a change of font does
      // not turn a formula into separate lines when selecting or copying it.
      const operators = [pushGraphicsState(),setFillingColor(color)];
      if (emphasizeFallback && style.bold) operators.push(setStrokingColor(color),setLineWidth(Math.min(0.4,size * 0.018)));
      operators.push(beginText(),setCharacterSpacing(spacing));
      if (wordSpacing) operators.push(setWordSpacing(wordSpacing));
      let nextX = x, lastSlant = null, lastMode = TextRenderingMode.Fill;
      for (const {font:face,text:part} of runs) {
        const emphasize = needsEmphasis(face);
        const slant = emphasize && style.italic ? 0.18 : 0;
        const mode = emphasize && style.bold ? TextRenderingMode.FillAndOutline : TextRenderingMode.Fill;
        if (slant !== lastSlant) operators.push(setTextMatrix(1,0,slant,1,nextX,baseline));
        if (mode !== lastMode) operators.push(setTextRenderingMode(mode));
        rememberGlyphs(part,face);
        operators.push(setFontAndSize(fontKey(target,face),size),showText(face.encodeText(part)));
        nextX += runWidth(part,size,face) + [...part].length * spacing + wordGaps(part) * wordSpacing;
        lastSlant = slant; lastMode = mode;
      }
      target.pushOperators(...operators,endText(),popGraphicsState());
    }
    if (target === page) linkify(value,x,baseline,size,activeFont,spacing,wordSpacing);
  };
  async function breathe() {
    if (++operations % 16 === 0) { options.signal?.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 0)); }
  }
  const templateColor = style => style ? rgb(...style.color.match(/../g).map(pair => Number.parseInt(pair,16) / 255)) : black;
  const templateLeading = (style, size) => style.lineRule === 'auto' ? size * style.lineHeight :
    style.lineRule === 'atLeast' ? Math.max(size * 1.15,style.lineHeight) : style.lineHeight;
  async function composeRichLines(runs, { size, leading, limit, activeFont, firstIndent, lineHeight, imageLimit = limit, baseStyle }) {
    const lines = [{ pieces:[], width:0, wrapped:false }];
    const addLine = (wrapped = false) => {
      const line = lines.at(-1);
      if (wrapped && thesis) {
        // Discard separator spaces at a soft line break, including across a formatting change.
        while (line.pieces.at(-1)?.text?.endsWith(' ')) {
          const last = line.pieces.at(-1);
          const trimmed = last.text.trimEnd();
          const removed = textWidth(last.text.slice(trimmed.length),last.points,last.face);
          line.width -= removed;
          if (!trimmed) line.pieces.pop();
          else { last.text = trimmed; last.width -= removed; }
        }
      }
      line.wrapped = wrapped;
      lines.push({ pieces:[], width:0, wrapped:false });
    };
    const availableWidth = () => limit - (lines.length === 1 ? firstIndent : 0);
    const append = (piece, newWidth) => {
      const used = lines.at(-1).width;
      if (used && used + newWidth > availableWidth()) addLine(true);
      const line = lines.at(-1), last = line.pieces.at(-1);
      if (!last && lines.at(-2)?.wrapped && /^ +$/.test(piece.text)) return;
      if (!piece.image && last && !last.image && last.run === piece.run) { last.text += piece.text; last.width += newWidth; }
      else line.pieces.push({ ...piece, width:newWidth });
      line.width += newWidth;
    };
    for (const run of runs) {
      if (run.png) {
        const image = await doc.embedPng(run.png.bytes);
        const h = Math.min(leading * 2.5, Math.max(size, run.mathHeight * 0.58));
        const w = Math.min(imageLimit, run.aspect * h);
        append({ image, height:w / run.aspect }, w);
        continue;
      }
      const runStyle = thesisRunFaces.get(run);
      const face = runStyle?.face || activeFont;
      const points = thesis && run.fontSize || size;
      const value = String(run.text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
      const units = thesis ? value.match(/\n| +|[（《〈「『【“‘(\[]*(?:[\p{Script=Latin}\p{N}_]+(?:[.'’/\-][\p{Script=Latin}\p{N}_]+)*|.)[,.!?;:…，。！？；：、）】》〉」』”’\])]*|./gu) || [] : [...value];
      for (const unit of units) {
        if (unit === '\n') { addLine(); continue; }
        const advance = textWidth(unit,points,face);
        const piece = { run, face, points, style:runStyle?.style || baseStyle, text:unit };
        if (advance <= availableWidth()) append(piece,advance);
        else for (const char of unit) append({ ...piece,text:char },charWidth(char,points,face));
      }
    }
    for (const line of lines) {
      line.height = Math.max(leading, ...line.pieces.map(piece => piece.image ? piece.height + 5 :
        piece.points > size ? piece.points * 1.2 * lineHeight : 0));
    }
    return lines;
  }
  function printRichLine(line, left, baseline, limit, align, defaultColor = black) {
    const { pieces, width:measured, wrapped } = line;
    const remaining = Math.max(0,limit - measured);
    let x = left + (align === 'center' ? remaining / 2 : align === 'right' ? remaining : 0);
    const justify = wrapped && (align === 'justify' || align === 'both');
    const eastAsian = /[\p{Script=Han}\u3000-\u303f\uff01-\uff60]/u;
    const visibleText = pieces.map(piece => piece.text || '\uFFFC').join('');
    const gaps = justify ? wordGaps(visibleText) + [...visibleText].filter(char => eastAsian.test(char)).length
      - Number(eastAsian.test([...visibleText].at(-1) || '')) : 0;
    const extra = gaps ? remaining / gaps : 0;
    for (const piece of pieces) {
      if (piece.image) {
        page.drawImage(piece.image, { x, y:baseline - 3, width:piece.width, height:piece.height });
        x += piece.width;
        continue;
      }
      const color = /^#[\da-f]{6}$/i.test(piece.run.color || '') ? templateColor({color:piece.run.color.slice(1)}) : defaultColor;
      const start = x;
      const spans = extra ? piece.text.match(/[\p{Script=Han}\u3000-\u303f\uff01-\uff60]+|[^\p{Script=Han}\u3000-\u303f\uff01-\uff60]+/gu) : [piece.text];
      for (const span of spans) {
        const tracking = extra && eastAsian.test(span) ? extra : 0;
        const wordSpacing = extra && span.includes(' ') ? extra : 0;
        draw(span,x,baseline,piece.points,color,piece.face,tracking,piece.style,wordSpacing);
        x += textWidth(span,piece.points,piece.face) + [...span].length * tracking + wordGaps(span) * wordSpacing;
      }
      const printedWidth = Math.min(left + limit, x) - start;
      localLink(piece.run.link,start,baseline,printedWidth,piece.points);
      for (const dy of [piece.run.underline && -piece.points * 0.12, piece.run.strike && piece.points * 0.29].filter(Boolean)) {
        page.drawLine({ start:{x:start,y:baseline + dy}, end:{x:start + printedWidth,y:baseline + dy}, color, thickness:Math.max(0.35,piece.points * 0.04) });
      }
    }
  }
  async function paragraph(block,next) {
    const titleBlock = block.type === 'title', heading = block.type === 'heading', code = block.type === 'code';
    const caption = block.type === 'caption' || journal && block.type === 'paragraph' && /^(?:图|表)\s*\d+(?:[.\-]\d+)*(?:\s|[：:.、])/.test(block.text.trim());
    const displayEquation = journal && block.type === 'paragraph' && /^(?:\$\$[\s\S]*\$\$|\\\[[\s\S]*\\\])$/.test(block.text.trim());
    const special = journal && block.type === 'paragraph' && (/^(?:关键词|关键字|Keywords)\s*[:：]/i.test(block.text.trim()) || displayEquation || caption);
    const activeFont = selectFont(block);
    const style = roleStyles.get(blockRole(block));
    const thesisSize = thesis ? Math.min(22, Math.max(8, Number(thesis.size) / 2 || 12)) : 11;
    const headingSize = thesis ? (thesis.headingSizes?.[block.level - 1] || [36, 28, 24][block.level - 1]) / 2 : [15, 13, 12][block.level - 1];

    const size = style?.size ?? (journal ? titleBlock ? 13 : heading ? [12, 10.5, 10.5][block.level - 1] : code || caption ? 9 : 10.5 : Number(block.fontSize) || (titleBlock ? 18 : heading ? headingSize : caption ? Number(thesis?.captionSize) / 2 || 9 : code ? 9 : thesisSize));
    const lineHeight = (height, rule) => rule === 'auto' ? size * 1.2 * height / 240 : rule === 'atLeast' ? Math.max(size * 1.2, height / 20) : height / 20;
    const paragraphFormat = thesis ? block.paragraphFormat : null;
    const leading = paragraphFormat?.lineHeight ? size * 1.2 * paragraphFormat.lineHeight : style ? Math.min(top - bottom - 2,templateLeading(style,size)) : journal ? code || caption ? 14.25 : 17 : titleBlock ? 28 : heading ? size * 1.55 : code ? 14 : caption && thesis ? size * 1.4 : block.type === 'abstract' ? lineHeight(thesis?.abstractLine || 400, thesis?.abstractLineRule) : thesis ? lineHeight(thesis.line || 460, thesis.lineRule) : Math.max(size * 1.25, 18);
    const thesisBody = thesis && ['paragraph','abstract'].includes(block.type);
    const headingBefore = heading && thesis?.headingBefore?.[block.level - 1];
    const headingAfter = heading && thesis?.headingAfter?.[block.level - 1];
    const before = style ? Math.min(style.before,Math.max(0,top - bottom - leading)) : block.spaceBefore ?? (Number.isFinite(headingBefore) ? headingBefore / 20 : block.type === 'coverLabel' ? 106 : journal ? heading ? block.level === 1 ? 8 : 3.55 : caption ? 5 : 0 : titleBlock ? 0 : heading ? 13 : 0);
    const after = style?.after ?? (Number.isFinite(headingAfter) ? headingAfter / 20 : thesisBody ? (thesis.paragraphAfter ?? 0) / 20 : journal ? titleBlock ? 8 : heading ? block.level === 1 ? 8 : 3.55 : caption ? 5 : 0 : titleBlock ? 18 : heading ? 7 : code ? 0 : 8);
    const emphasis = isThesisHeading(block) && headingBold(block) ? { bold:true } : undefined;
    const listIndent = block.type === 'list' ? 12 + (block.level || 0) * 13 : code ? 8 : 16 * (block.indent || (block.type === 'contents' ? block.level - 1 : 0));
    const indent = Math.min(width - 12,listIndent + (style?.leftIndent || 0));
    const rightIndent = Math.min(width - indent - 12,style?.rightIndent || 0);
    const firstIndent = style ? Math.max(-indent,Math.min(style.firstIndent,width - indent - rightIndent - 12)) :
      paragraphFormat?.firstLineIndent != null ? paragraphFormat.firstLineIndent * size :
      thesis && ['paragraph','abstract'].includes(block.type) && !block.indent && !block.flush ? (thesis.firstLine ?? 480) / 20 :
      journal && block.type === 'paragraph' && options.paperSection !== 'abstract' && !special ? size * 2 : 0;
    if (block.type === 'reference') {
      const hanging = (thesis?.referenceHanging ?? 720) / 20;
      const firstIndent = block.label ? 0 : -hanging;
      const lines = await composeRichLines([{text:block.text}], { size, leading, activeFont, firstIndent, limit:width - hanging, lineHeight:1 });
      ensure(leading); location(block.id);
      for (const [i, line] of lines.entries()) {
        ensure(leading); y -= leading;
        if (i === 0 && block.label) draw(block.label, frameLeft(), y, size);
        const inset = hanging + (i === 0 ? firstIndent : 0);
        printRichLine(line,frameLeft() + inset,y,width - inset,thesis?.alignment);
        await breathe();
      }
      return;
    }
    if (thesisBody || block.runs?.some(run => run.png || run.link || thesis && hasRunFormat(run)) || paragraphFormat) {
      const lines = await composeRichLines(block.runs || [{text:block.text}], { size, leading, activeFont, firstIndent,
        limit:width - indent - rightIndent, imageLimit:width - indent, lineHeight:paragraphFormat?.lineHeight || 1, baseStyle:emphasis });
      ensure(before + leading + (heading ? after + leading : 0));
      location(block.id);
      y -= before;
      const paragraphAlign = paragraphFormat?.textAlign || block.align || (heading ? thesis?.headingAlign?.[block.level - 1] : block.flush ? 'left' : thesis?.alignment);
      for (const [lineIndex, line] of lines.entries()) {
        ensure(line.height); y -= line.height;
        const start = indent + (lineIndex === 0 ? firstIndent : 0);
        printRichLine(line,frameLeft() + start,y,width - start - rightIndent,paragraphAlign);
        await breathe();
      }
      y -= after;
      return;
    }
    const lines = academic && !code ? wrapAcademic(block.text,size,width - indent - rightIndent,activeFont,firstIndent) :
      wrap(block.text,size,width - indent - rightIndent - (block.type === 'contents' ? 32 : 0),activeFont,firstIndent).map(value => ({value,wrapped:false}));
    const textColor = templateColor(style);
    let required = before + leading + (heading || titleBlock ? 24 : 0);
    if (academic) {
      const keepWithNext = heading || titleBlock || block.role === 'tableCaption';
      const nextStyle = next && roleStyles.get(blockRole(next));
      const nextLine = nextStyle ? templateLeading(nextStyle,nextStyle.size) + nextStyle.before : 0;
      required = keepWithNext ? Math.min(top - bottom,before + leading * lines.length + (next ? after + nextLine : 0)) : before + leading;
    }
    ensure(required); location(block.id); y -= before;
    for (const [lineIndex, {value,wrapped}] of lines.entries()) {
      ensure(leading); y -= leading;
      const left = frameLeft();
      if (code && !journal) page.drawRectangle({ x:left,y:y - 3,width,height:leading + 1,color:rgb(0.96,0.96,0.96) });
      const start = indent + (lineIndex === 0 ? firstIndent : 0);
      const measured = textWidth(value,size,activeFont);
      const available = Math.max(0,width - start - rightIndent - measured);
      const centered = block.align === 'center' || titleBlock && !journal || caption || displayEquation || ['coverLabel', 'coverInfo'].includes(block.type) && !block.align || heading && (thesis?.headingAlign?.[block.level - 1] || (thesis && block.level === 1 ? 'center' : 'left')) === 'center';
      const offset = style ? start + (style.align === 'right' ? available : style.align === 'center' ? available / 2 : 0) :
        centered ? Math.max(0,(width - measured) / 2) : (block.align || (heading && thesis?.headingAlign?.[block.level - 1])) === 'right' ? Math.max(0,width - measured) : start;
      const justify = (style?.align === 'justify' || (journal && /[\u3400-\u9fff]/.test(value))) &&
        ['paragraph','abstract'].includes(block.type) && !special && (academic ? wrapped : !block.text.includes('\n') && lineIndex < lines.length - 1) && !/https?:\/\//.test(value);
      const gaps = academic && justify ? wordGaps(value) : 0;
      const wordSpacing = gaps ? Math.min(available / gaps,size * 0.32) : 0;
      const cjkSpacing = academic && !gaps && /\p{Script=Han}/u.test(value) && !/[\p{Script=Latin}\p{N}]/u.test(value);
      const spacing = justify && (!academic || cjkSpacing) ? Math.min(available / Math.max(1,[...value].length - 1),academic ? size * 0.16 : Infinity) : 0;
      if (spacing && !academic) page.pushOperators(setCharacterSpacing(spacing));
      draw(value,left + offset,y,size,textColor,activeFont,spacing,style || emphasis,wordSpacing);
      localLink(block.link,left + offset,y,measured,size);
      if (block.type === 'contents' && lineIndex === lines.length - 1) contentsPages.push({ page,y,size,link:block.link,endX:left + offset + measured });
      if (spacing && !academic) page.pushOperators(setCharacterSpacing(0));
      await breathe();
    }
    y -= after;
  }
  async function table(block, caption) {
    const style = roleStyles.get(blockRole(block)), activeFont = selectFont(block);
    const threeLine = thesis ? block.tableStyle !== 'grid' : journal || academic && formatted.threeLineTable;
    const columns = block.rows[0].length, fontSize = Number(block.fontSize) || (thesis ? Number(thesis.tableSize) / 2 || 10.5 : columns > 5 ? 8 : style ? Math.min(style.size,11) : journal ? 9 : 9.5);
    const leading = thesis ? Math.max(fontSize * 1.35,14.25) : journal ? 14.25 : academic ? Math.max(fontSize,templateLeading(style,fontSize)) : fontSize * 1.5;
    const padding = academic ? Math.min(4,width / columns * 0.12) : journal || thesis ? 5.4 : 6;
    const textColor = templateColor(style);
    if (journal || formatted) { ensure(leading + padding * 3); y -= padding; }
    const weights = block.columnWeights || block.rows[0].map((_, col) => Math.max(4, Math.min(32, Math.max(...block.rows.map(row => [...row[col]].length)))));
    const sum = weights.reduce((a, b) => a + b, 0), widths = weights.map(weight => width * weight / sum);
    const prepared = block.rows.map((row,index) => row.map((cell,col) => {
      const face = thesis && index === 0 ? headingFont : activeFont;
      const cellWidth = Math.max(8,widths[col] - padding * 2);
      return academic ? wrapAcademic(cell,fontSize,cellWidth,activeFont,0).map(line => line.value) : wrap(cell,fontSize,cellWidth,face);
    }));
    const lineCount = cells => Math.max(...cells.map(cell => cell.length));
    let rowOffsets;
    if (thesis && tableParagraphs(block).length) {
      for (const [row,cells] of prepared.entries()) for (let col = 0; col < cells.length; col++) {
        const paragraphs = block.cellParagraphs[row]?.[col];
        if (!paragraphs?.length) continue;
        const limit = Math.max(8,widths[col] - padding * 2);
        const face = row === 0 ? headingFont : activeFont;
        const formatted = [];
        for (const paragraph of paragraphs) {
          const format = paragraph.paragraphFormat;
          const firstIndent = Math.min(limit - 8, (format?.firstLineIndent || 0) * fontSize);
          const lineHeight = format?.lineHeight || 1;
          const lines = await composeRichLines(paragraph.runs || [{text:paragraph.text}], { size:fontSize, activeFont:face, limit, firstIndent, lineHeight,
            leading:format?.lineHeight ? 1.2 * fontSize * lineHeight : leading });
          for (const [index,line] of lines.entries()) {
            const ascent = Math.max(fontSize, ...line.pieces.map(piece => piece.image ? piece.height : piece.points));
            formatted.push({ ...line, ascent, indent:index === 0 ? firstIndent : 0, align:format?.textAlign || block.alignments?.[col] || 'left' });
          }
        }
        cells[col] = formatted;
        await breathe();
      }
      rowOffsets = prepared.map(cells => {
        const offsets = [0];
        for (let index = 0; index < lineCount(cells); index++) {
          const height = Math.max(...cells.map(cell => typeof cell[index] === 'string' ? leading : cell[index]?.height || 0));
          offsets.push(offsets.at(-1) + height);
        }
        return offsets;
      });
    }
    const lineSpan = (row,offset,count) => rowOffsets ? rowOffsets[row][offset + count] - rowOffsets[row][offset] : count * leading;
    const linesThatFit = (row,offset,available) => {
      if (!rowOffsets) return Math.max(0,Math.floor(available / leading));
      const offsets = rowOffsets[row], limit = offsets[offset] + available + 1e-6;
      let end = offset;
      while (end + 1 < offsets.length && offsets[end + 1] <= limit) end++;
      return end - offset;
    };
    const rule = (position,thickness) => page.drawLine({ start:{x:frameLeft(),y:position}, end:{x:frameLeft() + width,y:position}, thickness, color:black });
    let pageHasRows = false;
    const drawSegment = (row, header, offset, count, last = false) => {
      const cells = prepared[row], height = lineSpan(row,offset,count) + padding * 2;
      ensure(height); const top = y, left = frameLeft(); let x = left;
      if (threeLine && header && offset === 0) page.drawLine({start:{x:left,y:top},end:{x:left+width,y:top},thickness:1,color:black});
      const face = thesis && header ? headingFont : activeFont;
      for (let col = 0; col < columns; col++) {
        if (!threeLine) page.drawRectangle({ x, y: top - height, width: widths[col], height, borderWidth: 0.5, borderColor: lineColor, color: header ? rgb(0.92, 0.94, 0.96) : rgb(1, 1, 1) });
        for (let j = 0; j < count; j++) if (cells[col][offset + j] !== undefined) {
          const value = cells[col][offset + j], lineTop = top - padding - lineSpan(row,offset,j);
          if (typeof value === 'string') {
            const align = block.alignments?.[col] || 'left', valueWidth = textWidth(value,fontSize,face);
            const offsetX = !thesis && !threeLine || align === 'left' ? padding : align === 'right' ? widths[col] - padding - valueWidth : (widths[col] - valueWidth) / 2;
            draw(value,x + offsetX,lineTop - fontSize,fontSize,textColor,face,0,style);
          } else {
            printRichLine(value,x + padding + value.indent,lineTop - value.ascent,widths[col] - padding * 2 - value.indent,value.align,textColor);
          }
        }
        x += widths[col];
      }
      y -= height;
      pageHasRows = true;
      if (threeLine && (header || last)) page.drawLine({start:{x:left,y},end:{x:left+width,y},thickness:last?1:0.5,color:black});
    };
    const headerLines = lineCount(prepared[0]), pageHeight = top - bottom;
    const maxLines = Math.max(1,Math.floor((pageHeight - padding * 2) / leading));
    const headerHeight = lineSpan(0,0,headerLines);
    const repeatHeader = rowOffsets ? headerLines < 10 && headerHeight < (pageHeight - padding * 2) / 3 : headerLines < Math.min(10,maxLines / 3);
    if (caption) {
      const size = Number(thesis?.captionSize) / 2 || 9;
      const titleHeight = wrap(caption.text,size,width,headingFont).length * size * 1.4 + 8;
      const firstRow = prepared[1] ? lineCount(prepared[1]) : 0;
      const full = titleHeight + headerHeight + (firstRow ? lineSpan(1,0,firstRow) : 0) + padding * 4;
      const minimum = titleHeight + headerHeight + (firstRow ? lineSpan(1,0,Math.min(3,firstRow)) : 0) + padding * 4;
      ensure(full <= pageHeight ? full : Math.min(pageHeight,minimum));
      await paragraph(caption);
    }
    const tablePage = row => {
      if (thesis && threeLine && pageHasRows) rule(y,1);
      nextFrame();
      pageHasRows = false;
      if (row && repeatHeader) drawSegment(0,true,0,headerLines);
    };
    // Repeat the header on ordinary page breaks; very tall cells are split,
    // retaining all their lines instead of dropping or overflowing a row.
    for (let row = 0; row < prepared.length; row++) {
      const cells = prepared[row], total = lineCount(cells); let offset = 0;
      while (offset < total) {
        const remaining = linesThatFit(row,offset,y - bottom - padding * 2);
        const fitsPage = rowOffsets ? lineSpan(row,offset,total - offset) <= pageHeight - padding * 2 : total - offset <= maxLines;
        if (!remaining || (fitsPage && remaining < total - offset)) {
          tablePage(row);
        }
        const available = Math.max(1,linesThatFit(row,offset,y - bottom - padding * 2)), count = Math.min(total - offset, available);
        drawSegment(row, row === 0, offset, count, row === prepared.length - 1 && offset + count === total); offset += count; await breathe();
        if (offset < total) {
          if (thesis) { tablePage(row); continue; }
          nextFrame();
          if (academic && row && repeatHeader) drawSegment(0,true,0,headerLines);
        }
      }
    }
    y -= 12;
  }
  const spanningRoles = new Set(['title',...academicMetadataRoles,...(options.academicAbstractSpansColumns ? ['abstractLabel','abstract','keywordsLabel','keywords'] : [])]);
  for (let index = 0; index < blocks.length; index++) {
    options.signal?.throwIfAborted();
    const block = blocks[index];
    if (thesis && block.pageBreakBefore && y !== top) newPage();
    if (spanColumns && !spanningRoles.has(blockRole(block))) {
      spanColumns = false;
      width = columnWidth;
      bodyTop = y;
    }
    if (thesis && block.type === 'caption' && block.keepNext && blocks[index + 1]?.type === 'table') await table(blocks[++index],block);
    else if (block.type === 'table') await table(block);
    else if (block.type === 'pageBreak') { if (y !== top) newPage(); }
    else if (block.type === 'coverImage') {
      const image = await doc.embedPng(block.png.bytes);
      const ratio = Math.min(pageSize[0] / image.width, pageSize[1] / image.height);
      page.drawImage(image, { x: (pageSize[0] - image.width * ratio) / 2, y: (pageSize[1] - image.height * ratio) / 2, width: image.width * ratio, height: image.height * ratio });
      y = bottom;
    } else if (block.type === 'image' || block.type === 'equation') {
      const image = await doc.embedPng(block.png.bytes);
      const equation = block.type === 'equation';
      const imageHeight = thesis ? Math.min(520,top - bottom - 46) : 325;
      const ratio = Math.min(width * (equation ? 0.84 : (block.width || 100) / 100) / image.width, (equation ? block.mathHeight * 0.68 : imageHeight) / image.height);
      const w = image.width * ratio, h = image.height * ratio;
      ensure(h + 32); location(block.id); y -= h + 6;
      page.drawImage(image, { x: margin + (width - w) / 2, y, width: w, height: h });
      if (equation) draw(block.text, margin + width - textWidth(block.text, 10), y + h / 2 - 4, 10);
      y -= 6;
    } else await paragraph(block,blocks[index + 1]);
  }
  for (const link of localLinks) {
    const target = destinations.get(link.id);
    if (!target) continue;
    const annotation = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: link.rect, Border: [0, 0, 0], Dest: [target.page.ref, PDFName.of('XYZ'), 0, target.y, null] });
    link.page.node.addAnnot(doc.context.register(annotation));
  }
  const pageIndices = new Map(doc.getPages().map((pdfPage,index) => [pdfPage,index + 1]));
  for (const item of contentsPages) {
    const target = destinations.get(item.link);
    if (!target) continue;
    const label = String(pageIndices.get(target.page));
    const pageNumberX = margin + width - textWidth(label,item.size);
    const leaderStart = item.endX + 6, leaderEnd = pageNumberX - 6;
    if (leaderEnd - leaderStart >= 12) {
      item.page.drawLine({
        start:{ x:leaderStart, y:item.y + 1 }, end:{ x:leaderEnd, y:item.y + 1 },
        thickness:.55, color:rgb(.35,.35,.35), dashArray:[.6,2.3]
      });
    }
    draw(label,pageNumberX,item.y,item.size,black,font,0,undefined,0,item.page);
  }
  if (pageNumbers) for (const [index, pdfPage] of doc.getPages().entries()) {
    if (structured && index < Number(options.coverPages || 0)) continue;
    if (academic && index === 0 && formatted.firstPageNumber === false) continue;
    const label = numericFooter ? String(index + 1) : `第 ${index + 1} / ${doc.getPageCount()} 页`, size = thesis?.pageNumberFormat === 'number' ? 12 : 9;
    const center = thesis ? margin + columnWidth / 2 : geometry && !academic ? (geometry.left + pageSize[0] - geometry.right) / 2 : pageSize[0] / 2;
    const numberY = academic && formatted.pageNumberPosition === 'header' ? pageSize[1] - geometry.header : geometry?.footer ?? 31;
    draw(label,center - textWidth(label,size) / 2,numberY,size,academic ? rgb(0,0,0) : thesis?.pageNumberFormat === 'number' ? black : gray,font,0,undefined,0,pdfPage);
  }
  options.signal?.throwIfAborted();
  options.onProgress?.('正在封装 PDF…');
  if (!asciiOnly) for (const [activeFont, usedGlyphs] of usedGlyphsByFont) {
    await activeFont.embed();
    const utf16 = value => Array.from({length:value.length},(_,i)=>value.charCodeAt(i).toString(16).padStart(4,'0')).join('').toUpperCase();
    const mappings = [...usedGlyphs].sort(([left],[right])=>left-right).map(([id,value])=>`<${id.toString(16).padStart(4,'0')}> <${utf16(value)}>`);
    const sections = [];
    for(let index=0;index<mappings.length;index+=100){const part=mappings.slice(index,index+100);sections.push(`${part.length} beginbfchar\n${part.join('\n')}\nendbfchar`);}
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /YanjiActualText def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${sections.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    const dictionary=doc.context.lookup(activeFont.ref);
    dictionary.set(PDFName.of('ToUnicode'),doc.context.register(doc.context.flateStream(cmap)));
  }
  return doc.save({ useObjectStreams: true, addDefaultPage: false });
}

/** Download actual PDF bytes, without print dialogs or raster screenshots. */
export async function downloadReplyPdf(options = {}) {
  if (typeof options === 'string') options = { text: options };
  const bytes = await buildReplyPdf(options);
  const base = String(options.filename || options.title || '研究文稿').replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').slice(0, 100) || '研究文稿';
  const filename = base + '.pdf', url = URL.createObjectURL(new Blob([bytes], { type: REPLY_PDF_MIME }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  return filename;
}
