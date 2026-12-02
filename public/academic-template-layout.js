import {unzipSync, strFromU8} from './vendor/fflate-0.8.2/esm/browser.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const STYLE_ROLES = ['body','title','authors','affiliation','team','heading1','heading2','heading3','abstract','abstractLabel','abstractEnglish','abstractEnglishLabel',
  'keywords','keywordsLabel','keywordsEnglish','keywordsEnglishLabel','referencesHeading','reference','figureCaption','tableCaption','tableText'];
const ALIGNMENTS = ['left','center','right','justify'];
const LINE_RULES = ['exact','atLeast','auto'];
const PAGE_BOUNDS = {width:[144,1440],height:[144,1728],top:[0,480],right:[0,480],bottom:[0,480],left:[0,480],columns:[1,3],columnGap:[0,180],header:[0,360],footer:[0,360],gridLine:[5,80]};
const STYLE_BOUNDS = {size:[5,76],before:[0,180],after:[0,180],firstIndent:[-144,288],leftIndent:[0,288],rightIndent:[0,288]};

const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const short = (value,limit) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,limit) : '';
const bounded = (value,[minimum,maximum]) => Number.isFinite(value) && value >= minimum && value <= maximum;

function pickNumbers(value,bounds) {
  return Object.fromEntries(Object.entries(bounds).flatMap(([key,range]) => bounded(value?.[key],range) ? [[key,value[key]]] : []));
}

export function normalizeAcademicTemplateLayout(value) {
  if (!record(value)) return null;
  const page = pickNumbers(value.page,PAGE_BOUNDS);
  if (!Number.isInteger(page.columns)) delete page.columns;
  if (page.width && (page.left || 0) + (page.right || 0) + (page.columnGap || 0) * ((page.columns || 1) - 1) > page.width - 54) {
    delete page.left; delete page.right; delete page.columns; delete page.columnGap;
  }
  if (page.height && (page.top || 0) + (page.bottom || 0) > page.height - 54) {
    delete page.top; delete page.bottom;
  }

  const styles = {};
  for (const role of STYLE_ROLES) {
    const raw = value.styles?.[role];
    if (!record(raw)) continue;
    const style = pickNumbers(raw,STYLE_BOUNDS);
    if (bounded(raw.firstIndentChars,[-12,24])) style.firstIndentChars = raw.firstIndentChars;
    for (const key of ['font','eastAsiaFont']) {
      const name = short(raw[key],120);
      if (name) style[key] = name;
    }
    for (const key of ['bold','italic']) if (typeof raw[key] === 'boolean') style[key] = raw[key];
    if (typeof raw.color === 'string' && /^[0-9a-fA-F]{6}$/.test(raw.color)) style.color = raw.color.toUpperCase();
    if (ALIGNMENTS.includes(raw.align)) style.align = raw.align;
    if (LINE_RULES.includes(raw.lineRule) && bounded(raw.lineHeight,raw.lineRule === 'auto' ? [.5,5] : [5,180])) {
      style.lineRule = raw.lineRule;
      style.lineHeight = raw.lineHeight;
    }
    if (Object.keys(style).length) styles[role] = style;
  }
  const headings = Array.isArray(value.headings) ? value.headings.slice(0,24).flatMap(item => {
    const text = short(item?.text,80);
    return text && Number.isInteger(item?.level) && item.level >= 1 && item.level <= 3 ? [{text,level:item.level}] : [];
  }) : [];
  const formatting = Object.fromEntries(['pageNumbers','firstPageNumber','numberHeadings','threeLineTable','superscriptCitations']
    .filter(key => typeof value[key] === 'boolean').map(key => [key,value[key]]));
  if (value.pageNumberPosition === 'header') formatting.pageNumberPosition = 'header';
  if (!Object.keys(page).length && !Object.keys(styles).length && !headings.length && !Object.keys(formatting).length) return null;
  return {page,styles,headings,...formatting};
}

const children = (node,name) => Array.from(node?.children || []).filter(child => child.namespaceURI === W && child.localName === name);
const child = (node,name) => children(node,name)[0];
const descendants = (node,name) => Array.from(node?.getElementsByTagNameNS(W,name) || []);
const attr = (node,name) => node?.getAttributeNS(W,name) ?? null;
function numberAttr(node,name,divisor = 1) {
  const value = attr(node,name);
  return /^-?\d+$/.test(value || '') ? Number(value) / divisor : undefined;
}
function toggle(node) {
  if (!node) return undefined;
  return !['0','false','off'].includes(attr(node,'val'));
}

function fontScript(language) {
  const tags = (language || '').toLowerCase().split('-');
  if (tags[0] === 'ja') return 'Jpan';
  if (tags[0] === 'ko') return 'Hang';
  if (tags[0] !== 'zh') return '';
  if (tags.some(tag => ['hant','tw','hk','mo'].includes(tag))) return 'Hant';
  if (tags.some(tag => ['hans','cn','sg'].includes(tag))) return 'Hans';
  return '';
}

function readTheme(themeDocument, eastAsiaLanguage) {
  const scheme = themeDocument?.getElementsByTagNameNS(A,'fontScheme')[0];
  const families = new Map(Array.from(scheme?.children || []).filter(node => node.namespaceURI === A)
    .map(node => [node.localName,node]));
  const defaultScript = fontScript(eastAsiaLanguage);
  return function themeFont(name, language) {
    const match = /^(major|minor)(?:Ascii|HAnsi|EastAsia)$/i.exec(name || '');
    const family = match && families.get(match[1].toLowerCase() + 'Font');
    if (!family) return '';
    const eastAsian = /EastAsia$/i.test(name);
    const script = fontScript(language) || defaultScript;
    const fonts = Array.from(family.children).filter(node => node.namespaceURI === A);
    const basic = fonts.find(node => node.localName === (eastAsian ? 'ea' : 'latin'))?.getAttribute('typeface');
    return basic || (eastAsian && script ? fonts.find(node => node.localName === 'font' && node.getAttribute('script') === script)?.getAttribute('typeface') : '');
  };
}

function runStyle(node, theme) {
  const fonts = child(node,'rFonts');
  const language = attr(child(node,'lang'),'eastAsia');
  return Object.fromEntries(Object.entries({
    font:theme(attr(fonts,'asciiTheme'),language) || attr(fonts,'ascii') || theme(attr(fonts,'hAnsiTheme'),language) || attr(fonts,'hAnsi'),
    eastAsiaFont:theme(attr(fonts,'eastAsiaTheme') || attr(fonts,'eastasiaTheme'),language) || attr(fonts,'eastAsia'),
    size:numberAttr(child(node,'sz'),'val',2), color:attr(child(node,'color'),'val'),
    bold:toggle(child(node,'b')), italic:toggle(child(node,'i')),
  }).filter(([,value]) => value != null));
}

function paragraphStyle(node) {
  const spacing = child(node,'spacing');
  const indent = child(node,'ind');
  const justification = attr(child(node,'jc'),'val');
  const align = {start:'left',end:'right',both:'justify',distribute:'justify'}[justification] || justification;
  const lineRule = attr(spacing,'lineRule') || 'auto';
  const lineHeight = numberAttr(spacing,'line',lineRule === 'auto' ? 240 : 20);
  const hanging = numberAttr(indent,'hanging',20);
  const hangingChars = numberAttr(indent,'hangingChars',100);
  const firstIndent = numberAttr(indent,'firstLine',20) ?? (hanging === undefined ? undefined : -hanging);
  const firstIndentChars = numberAttr(indent,'firstLineChars',100) ?? (hangingChars === undefined ? undefined : -hangingChars);
  return Object.fromEntries(Object.entries({
    align, before:numberAttr(spacing,'before',20), after:numberAttr(spacing,'after',20),
    firstIndent, firstIndentChars, leftIndent:numberAttr(indent,'start',20) ?? numberAttr(indent,'left',20),
    rightIndent:numberAttr(indent,'end',20) ?? numberAttr(indent,'right',20),
    ...(lineHeight === undefined ? {} : {lineHeight,lineRule}),
  }).filter(([,value]) => value != null));
}

function mergeStyle(base, added) {
  const merged = {...base,...added};
  if (added.firstIndent !== undefined && added.firstIndentChars === undefined) delete merged.firstIndentChars;
  return merged;
}

function docxStyles(styleDocument, themeDocument, settingsDocument) {
  const root = styleDocument?.documentElement;
  const nodes = children(root,'style');
  const byId = new Map(nodes.map(node => [attr(node,'styleId'),node]));
  const paragraphs = nodes.filter(node => attr(node,'type') === 'paragraph');
  const normal = paragraphs.find(node => toggleDefault(node)) || findNamed('normal|正文|普通');
  const docDefaults = child(root,'docDefaults');
  const runDefaults = child(child(docDefaults,'rPrDefault'),'rPr');
  const language = attr(child(runDefaults,'lang'),'eastAsia') || attr(child(settingsDocument?.documentElement,'themeFontLang'),'eastAsia');
  const theme = readTheme(themeDocument,language);
  const defaults = {...paragraphStyle(child(child(docDefaults,'pPrDefault'),'pPr')), ...runStyle(runDefaults,theme)};

  function toggleDefault(node) { return ['1','true','on'].includes(attr(node,'default')); }
  function findNamed(pattern) {
    const name = new RegExp(`^(?:${pattern})$`,'i');
    return paragraphs.find(node => [attr(node,'styleId'),attr(child(node,'name'),'val')].some(value => value && name.test(value)));
  }
  function style(node, seen = new Set()) {
    if (!node || seen.size >= 20 || seen.has(node)) return {};
    seen.add(node);
    const parent = byId.get(attr(child(node,'basedOn'),'val'));
    return mergeStyle(style(parent,seen), {...paragraphStyle(child(node,'pPr')), ...runStyle(child(node,'rPr'),theme)});
  }
  return {byId,normal,defaults,findNamed,style,theme};
}

const labels = /^(?:abstract|keywords|introduction|(?:materials and |experimental )?methods|(?:materials|methodology)|results(?: and discussion)?|discussion|conclusions?|references|acknowledg(?:e)?ments|摘要|关键词|引言|绪论|前言|研究方法|实验方法|材料(?:与|和)方法|方法|(?:实验|研究)?结果(?:与讨论)?|讨论|结论|总结|参考文献|致谢)$/i;
const referenceHeading = /^(?:references|bibliography|参考文献|参考资料)$/i;
const titlePattern = /^(?:title|subtitle|题名|标题(?:样式)?|副标题)$/i;
const citation = /^\[\d+(?:\s*[-–—,，、]\s*\d+)*\]$/;

export function academicTemplateFrontMatter(text) {
  const match = /^(摘\s*要|关\s*键\s*[词字]|Abstract|Key\s*words)\s*[:：]\s*/i.exec(text);
  if (!match) return null;
  const word = match[1];
  const role = /^摘/.test(word) ? 'abstract' : /^关/.test(word) ? 'keywords' : /^Abstract$/i.test(word) ? 'abstractEnglish' : 'keywordsEnglish';
  return {role,label:match[0],body:text.slice(match[0].length),labelLength:word.length};
}

function outlineLevel(node, styleNode) {
  const explicit = numberAttr(child(child(node,'pPr'),'outlineLvl'),'val') ?? numberAttr(child(child(styleNode,'pPr'),'outlineLvl'),'val');
  if (explicit !== undefined && explicit >= 0 && explicit < 3) return explicit + 1;
  for (const name of [attr(styleNode,'styleId'), attr(child(styleNode,'name'),'val')]) {
    const match = name?.match(/^(?:heading|标题)\s*([1-3])$/i);
    if (match) return Number(match[1]);
  }
  return 0;
}

function paragraphText(node) {
  return descendants(node,'t').map(entry => entry.textContent).join('').trim();
}

function sampleRuns(node, styles) {
  return descendants(node,'r').map(run => {
    const direct = child(run,'rPr');
    const inherited = styles.byId.get(attr(child(direct,'rStyle'),'val'));
    return {text:descendants(run,'t').map(entry => entry.textContent).join(''), style:{...styles.style(inherited),...runStyle(direct,styles.theme)}};
  });
}

function sampledStyle(node, styles, base, range) {
  const pPr = child(node,'pPr');
  const styled = styles.byId.get(attr(child(pPr,'pStyle'),'val'));
  let result = mergeStyle(base,styles.style(styled));
  result = mergeStyle(result,{...paragraphStyle(pPr),...runStyle(child(pPr,'rPr'),styles.theme)});
  let offset = 0;
  const mainRun = sampleRuns(node,styles).reduce((best,run) => {
    const end = offset + run.text.length;
    const weight = range ? Math.max(0,Math.min(end,range[1]) - Math.max(offset,range[0])) : run.text.trim().length;
    offset = end;
    return weight > best.weight ? {weight,style:run.style} : best;
  },{weight:0,style:{}});
  return mergeStyle(result,mainRun.style);
}

function finishStyle(style) {
  const result = {...style};
  if (result.firstIndentChars !== undefined) result.firstIndent = result.firstIndentChars * (result.size || 12);
  for (const key of ['font','eastAsiaFont']) {
    if (result[key]?.includes(';')) {
      const names = result[key].split(';').map(name => name.trim()).filter(Boolean);
      result[key] = names.find(name => !/_GB\d+$/i.test(name)) || names[0];
    }
  }
  return result;
}

function hasDecimalHeadingNumbering(samples,styleInfo,numberingXml) {
  const abstractIds = new Set(descendants(numberingXml,'abstractNum').filter(node => children(node,'lvl').some(level =>
    attr(child(level,'numFmt'),'val') === 'decimal' && /^%1(?:[.%\d\s]*)$/.test(attr(child(level,'lvlText'),'val') || '')
  )).map(node => attr(node,'abstractNumId')));
  const decimalIds = new Set(descendants(numberingXml,'num').filter(node =>
    abstractIds.has(attr(child(node,'abstractNumId'),'val'))).map(node => attr(node,'numId')));
  return samples.some(sample => {
    if (!sample.level || sample.title || sample.references) return false;
    const properties = [child(sample.node,'pPr'),child(styleInfo.byId.get(sample.styleId),'pPr')];
    return properties.some(prop => decimalIds.has(attr(child(child(prop,'numPr'),'numId'),'val')));
  });
}

function tableAppearance(document,styleInfo,normal) {
  const tables = children(child(document.documentElement,'body'),'tbl').slice(0,20);
  if (!tables.length) return {};
  const table = tables[0];
  const rows = children(table,'tr');
  const tableBorders = child(child(table,'tblPr'),'tblBorders');
  const cellBorders = row => children(row,'tc').map(cell => child(child(cell,'tcPr'),'tcBorders'));
  const hasRule = (nodes,names,weight = 1) => nodes.some(node => names.some(name => {
    const line = child(node,name);
    return line && !['nil','none'].includes(attr(line,'val')) && (numberAttr(line,'sz') ?? 4) >= weight;
  }));
  const first = cellBorders(rows[0]);
  const last = cellBorders(rows.at(-1));
  const middle = cellBorders(rows[1]);
  const threeLineTable = rows.length >= 2 &&
    hasRule([tableBorders,...first],['top']) && hasRule([tableBorders,...last],['bottom']) &&
    (hasRule(first,['bottom']) || hasRule(middle,['top'])) &&
    !hasRule([tableBorders,...rows.flatMap(cellBorders)],['start','left','end','right','insideH','insideV']);
  const cellText = rows.slice(1).flatMap(row => children(row,'tc')).map(cell => child(cell,'p')).find(node => paragraphText(node));
  return {threeLineTable:threeLineTable || undefined,tableText:cellText && finishStyle(sampledStyle(cellText,styleInfo,normal))};
}

function readStyles(documentXml,styleXml,themeXml,settingsXml,numberingXml,page) {
  const styleInfo = docxStyles(styleXml,themeXml,settingsXml);
  const normal = mergeStyle({before:0,after:0,color:'000000',align:'left',bold:false,italic:false},mergeStyle(styleInfo.defaults,styleInfo.style(styleInfo.normal)));
  const body = child(documentXml.documentElement,'body');
  const samples = children(body,'p').slice(0,3000).map(node => {
    const text = paragraphText(node);
    const pStyle = child(child(node,'pPr'),'pStyle');
    const styleId = attr(pStyle,'val');
    const styleNode = styleInfo.byId.get(styleId);
    const styleName = attr(child(styleNode,'name'),'val') || '';
    const title = [styleId,styleName].some(name => titlePattern.test(name || ''));
    const level = outlineLevel(node,styleNode);
    const heading = text.replace(/^(?:\d+(?:\.\d+)*[.、)]?\s+|[一二三四五六七八九十]+、\s*)/,'').replace(/[：:]$/,'').trim()
      .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu,'');
    const front = academicTemplateFrontMatter(text);
    const caption = /^(图|表)\s*\d+(?:[.\-]\d+)*(?:\s|[：:.、])/.exec(text)?.[1];
    return {node,text,styleId,styleName,title,front,caption,level:title ? 0 : level || (labels.test(heading) ? 1 : 0),
      heading,plainHeading:labels.test(heading),references:referenceHeading.test(heading)};
  }).filter(({text}) => !!text);
  const first = samples[0];
  let titleSample = samples.find(sample => sample.title);
  if (!titleSample && first && !first.level && first.text.length <= 120) {
    const firstStyle = sampledStyle(first.node,styleInfo,normal);
    if (firstStyle.align === 'center' && (firstStyle.bold || (firstStyle.size || 0) > (normal.size || 12))) titleSample = first;
  }
  const referenceIndex = samples.findIndex(sample => sample.references);
  const bodyCandidates = samples.filter((sample,index) => sample !== titleSample && !sample.title && !sample.level && !sample.front && !sample.caption &&
    (referenceIndex < 0 || index < referenceIndex) && !/author|affiliation|单位|作者|date|日期/i.test(sample.styleName));
  const substantive = bodyCandidates.filter(sample => sample.text.length >= 36);
  const frequencies = new Map();
  for (const sample of substantive) frequencies.set(sample.styleId,(frequencies.get(sample.styleId) || 0) + 1);
  const bodySample = substantive.reduce((best,sample) => !best || frequencies.get(sample.styleId) > frequencies.get(best.styleId) ? sample : best,null) || bodyCandidates[0];
  const read = (sample,range) => finishStyle(sampledStyle(sample.node,styleInfo,normal,range));
  const roles = {body:bodySample ? read(bodySample) : finishStyle(normal)};
  const applyLineGrid = style => {
    if (page.gridLine && (!style.lineHeight || (style.lineRule === 'auto' && style.lineHeight === 1))) {
      Object.assign(style,{lineHeight:page.gridLine,lineRule:'exact'});
    }
  };
  applyLineGrid(roles.body);
  const titleStyle = styleInfo.findNamed('title|题名|标题(?:样式)?');
  if (titleSample || titleStyle) {
    roles.title = titleSample ? read(titleSample) : finishStyle(mergeStyle(normal,styleInfo.style(titleStyle)));
    if (roles.title.align === 'justify') roles.title.align = 'left';
  }
  for (let level = 1; level <= 3; level++) {
    const templateStyle = styleInfo.findNamed(`heading\\s*${level}|标题\\s*${level}`);
    const levelSamples = samples.filter(sample => sample.level === level && !sample.references && !/^(?:abstract|摘要|keywords|关键词)$/i.test(sample.heading));
    const representative = levelSamples.find(sample => outlineLevel(sample.node,styleInfo.byId.get(sample.styleId)) === level) || levelSamples[0];
    if (representative || templateStyle) roles[`heading${level}`] = finishStyle(representative
      ? sampledStyle(representative.node,styleInfo,normal) : mergeStyle(normal,styleInfo.style(templateStyle)));
  }
  for (const sample of samples.filter(sample => sample.front?.body)) {
    const {role,label,labelLength} = sample.front;
    if (roles[role]) continue;
    roles[role] = {...read(sample,[label.length,sample.text.length]),firstIndent:0,firstIndentChars:0};
    applyLineGrid(roles[role]);
    roles[role+'Label'] = read(sample,[0,labelLength]);
  }
  if (referenceIndex >= 0) {
    roles.referencesHeading = read(samples[referenceIndex]);
    const entry = samples[referenceIndex+1];
    if (entry && !entry.level) {
      roles.reference = read(entry);
      if (roles.reference.leftIndent > 0) {
        delete roles.reference.firstIndentChars;
        roles.reference.firstIndent = -roles.reference.leftIndent;
      }
    }
  }
  for (const [caption,role] of [['图','figureCaption'],['表','tableCaption']]) {
    const sample = samples.find(sample => sample.caption === caption);
    if (sample) roles[role] = read(sample);
  }
  const {threeLineTable,tableText} = tableAppearance(documentXml,styleInfo,normal);
  if (tableText) roles.tableText = tableText;
  const numberHeadings = hasDecimalHeadingNumbering(samples,styleInfo,numberingXml) || undefined;
  const superscriptCitations = substantive.some(sample => descendants(sample.node,'r').some(run =>
    attr(child(child(run,'rPr'),'vertAlign'),'val') === 'superscript' && citation.test(paragraphText(run)))) || undefined;
  const headings = samples.filter(sample => sample.level && sample.plainHeading).map(sample => ({text:sample.heading,level:sample.level}));
  return {styles:roles,headings,numberHeadings,threeLineTable,superscriptCitations};
}

function readPage(document) {
  const section = descendants(document,'sectPr').at(-1);
  const size = child(section,'pgSz');
  const margin = child(section,'pgMar');
  const columns = child(section,'cols');
  const grid = child(section,'docGrid');
  const equal = !['0','false','off'].includes(attr(columns,'equalWidth'));
  return {
    width:numberAttr(size,'w',20),height:numberAttr(size,'h',20),
    ...Object.fromEntries(['top','right','bottom','left','header','footer'].map(key => [key,numberAttr(margin,key,20)])),
    gridLine:['lines','linesAndChars','snapToChars'].includes(attr(grid,'type')) ? numberAttr(grid,'linePitch',20) : undefined,
    columns:columns && equal ? numberAttr(columns,'num') || 1 : undefined,
    columnGap:equal ? numberAttr(columns,'space',20) : undefined,
  };
}

function readPart(entry) {
  if (!entry) return null;
  const text = strFromU8(entry);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return null;
  const document = new DOMParser().parseFromString(text,'application/xml');
  return document.getElementsByTagName('parsererror').length ? null : document;
}

function hasPageNumber(part) {
  const fields = descendants(part,'fldSimple').map(node => attr(node,'instr') || '');
  const instructions = descendants(part,'instrText').map(node => node.textContent).join('');
  return [...fields,instructions].some(value => /(?:^|\s)PAGE(?:\s|$)/i.test(value.trim()));
}

export async function readDocxTemplateLayout(file) {
  if (!file || !/\.docx$/i.test(file.name || '') || file.size > 20 * 1024 * 1024 || typeof DOMParser === 'undefined') return null;
  const maximum = 8 * 1024 * 1024;
  let parts;
  try {
    let size = 0;
    parts = unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:({name,originalSize}) => {
      if (!/^word\/(?:document|styles|settings|numbering|theme\/theme1|(?:header|footer)\d+)\.xml$/.test(name)) return false;
      size += originalSize;
      if (size > maximum) throw Error('格式参考的 Word 样式内容过大。');
      return true;
    }});
  } catch { return null; }
  const document = readPart(parts['word/document.xml']);
  if (!document || document.documentElement.namespaceURI !== W) return null;
  const page = readPage(document);
  const layout = readStyles(document,readPart(parts['word/styles.xml']),readPart(parts['word/theme/theme1.xml']),readPart(parts['word/settings.xml']),readPart(parts['word/numbering.xml']),page);
  const fields = Object.entries(parts).flatMap(([name,data]) => {
    const kind = /^word\/(header|footer)\d+\.xml$/.exec(name)?.[1];
    return kind && hasPageNumber(readPart(data)) ? [kind] : [];
  });
  const pageNumbers = fields.length > 0;
  const pageNumberPosition = fields.includes('header') && !fields.includes('footer') ? 'header' : undefined;
  const firstPageNumber = pageNumberPosition && toggle(child(descendants(document,'sectPr').at(-1),'titlePg')) ? false : undefined;
  return normalizeAcademicTemplateLayout({page,...layout,pageNumbers,pageNumberPosition,firstPageNumber});
}

const median = values => [...values].sort((left,right) => left-right)[Math.floor(values.length / 2)];
const rounded = value => Number.isFinite(value) ? Math.round(value * 10) / 10 : undefined;
const pageNumber = /^(?:第\s*\d+\s*页|page\s+\d+|\d+)$/i;

function pdfLines(runs) {
  const lines = [];
  for (const run of runs) {
    if (!run.text || ![run.x,run.y,run.width,run.size].every(Number.isFinite)) continue;
    const end = run.x + run.width;
    const last = lines.at(-1);
    if (last && Math.abs(last.y - run.y) < 1.5 && run.x >= last.x && run.x - last.end < Math.max(12,run.size * 1.7)) {
      last.text += ' ' + run.text;
      last.end = Math.max(last.end,end);
    } else lines.push({...run,end});
  }
  return lines;
}

function pdfBodySize(lines) {
  const weights = new Map();
  for (const line of lines) {
    if (line.text.length < 15) continue;
    const size = Math.round(line.size * 2) / 2;
    weights.set(size,(weights.get(size) || 0) + line.text.length);
  }
  return [...weights].sort((a,b) => b[1]-a[1])[0]?.[0];
}

function genericPdfFont(value) {
  if (/sans/i.test(value || '')) return 'sans-serif';
  if (/serif/i.test(value || '')) return 'serif';
  if (/mono/i.test(value || '')) return 'monospace';
  return undefined;
}

function pdfBodyColumns(lines, matchesBody, width, height) {
  const body = lines.filter(matchesBody);
  const middle = width / 2;
  const plausible = body.filter(line => line.end-line.x > width * .16);
  const left = plausible.filter(line => line.x < width * .24 && line.end < middle + width * .025);
  const right = plausible.filter(line => line.x > middle - width * .025 && line.x < width * .68 && line.end > width * .73);
  if (left.length < 8 || right.length < 8 || left.length+right.length < body.length * .65) return null;
  const first = Math.max(Math.min(...left.map(line => line.y)),Math.min(...right.map(line => line.y)));
  const last = Math.min(Math.max(...left.map(line => line.y)),Math.max(...right.map(line => line.y)));
  if (last-first < height * .20) return null;
  const ends = left.map(line => line.end).sort((a,b) => b-a);
  const starts = right.map(line => line.x).sort((a,b) => a-b);
  const gap = starts[Math.floor(starts.length * .12)] - ends[Math.floor(ends.length * .12)];
  return gap >= 6 && gap <= width * .12 ? gap : null;
}

export function describePdfTemplateLayout(samples) {
  const first = samples[0];
  if (!first) return null;
  const {width,height} = first;
  const page = {width:rounded(width),height:rounded(height)};
  const pages = samples.filter(sample => Math.abs(sample.width-width)<3 && Math.abs(sample.height-height)<3).map(sample => ({
    lines:pdfLines(sample.runs),
  }));
  const lines = pages.flatMap(sample => sample.lines);
  const text = lines.filter(line => line.x >= 0 && line.end <= width + 2 && line.y > 10 && line.y <= height && !pageNumber.test(line.text));
  const bodySize = pdfBodySize(text);
  if (!bodySize) return normalizeAcademicTemplateLayout({page});
  const styles = {body:{size:bodySize}};
  const matchesBody = line => line.text.length >= 15 && Math.abs(line.size-bodySize) <= .5;
  const body = text.filter(matchesBody);
  const bodyFont = genericPdfFont(body[0]?.font);
  if (bodyFont) styles.body.font = bodyFont;
  let left = Infinity, right = Infinity;
  for (const line of body) {
    left = Math.min(left,line.x);
    right = Math.min(right,width-line.end);
  }
  if (left < width * .32) page.left = rounded(Math.max(0,left));
  if (right < width * .26) page.right = rounded(Math.max(0,right));
  const gutters = pages.map(({lines}) => pdfBodyColumns(lines,matchesBody,width,height)).filter(Number.isFinite);
  if (gutters.length) Object.assign(page,{columns:2,columnGap:rounded(median(gutters))});

  const contentRanges = pages.flatMap(({lines}) => {
    const main = lines.filter(line => line.text.length > 3 && !pageNumber.test(line.text));
    if (!main.length) return [];
    const start = Math.min(...main.map(line => line.y - line.size * .8));
    const end = Math.max(...main.map(line => line.y + line.size * .2));
    return [{start,end}];
  });
  const top = Math.min(...contentRanges.map(range => range.start));
  const filled = contentRanges.filter(range => range.end-range.start > height * .45);
  const bottom = Math.min(...filled.map(range => height-range.end));
  if (top >= 0 && top < height * .26) page.top = rounded(top);
  if (bottom >= 0 && bottom < height * .22) page.bottom = rounded(bottom);

  const leading = pages.flatMap(({lines}) => {
    const groups = page.columns === 2
      ? [lines.filter(line => line.x < width*.48),lines.filter(line => line.x >= width*.48)]
      : [lines];
    return groups.flatMap(group => group.slice(1).flatMap((line,index) => {
      const previous = group[index];
      const distance = line.y - previous.y;
      return matchesBody(line) && matchesBody(previous) && Math.abs(line.x-previous.x) < bodySize && distance > bodySize * .7 && distance < bodySize * 2.5 ? [distance] : [];
    }));
  });
  if (leading.length >= 2) Object.assign(styles.body,{lineHeight:rounded(median(leading)),lineRule:'exact'});

  const headings = [];
  const headingLines = [];
  for (const line of text) {
    const normalized = line.text.replace(/^(?:\d+(?:\.\d+)*[.、)]?\s+|[一二三四五六七八九十]+、\s*)/,'').replace(/[：:]$/,'').trim();
    if (labels.test(normalized)) {
      headings.push({text:normalized,level:1});
      headingLines.push(line);
    }
  }
  const centered = line => Math.abs((line.x+line.end)/2-width/2) < width*.08;
  const title = pages[0]?.lines.find(line => line.y < height*.4 && line.size > bodySize*1.15 && line.text.length > 5 && !headingLines.includes(line));
  const heading = headingLines.find(line => /^(?:introduction|引言|绪论)/i.test(line.text)) || headingLines[0];
  for (const [role,line] of [['title',title],['heading1',heading]]) if (line) {
    const font = genericPdfFont(line.font);
    styles[role] = {size:rounded(line.size),align:centered(line) ? 'center' : 'left',...(font ? {font} : {})};
  }

  const footers = pages.flatMap(({lines}) => lines.filter(line => line.y >= height*.9 && pageNumber.test(line.text) && /^[^\d]*\d+[^\d]*$/.test(line.text)));
  const pageNumbers = footers.length >= 2 && new Set(footers.map(line => line.text.match(/\d+/)?.[0])).size >= 2;
  if (pageNumbers) page.footer = rounded(height-median(footers.map(line => line.y)));
  return normalizeAcademicTemplateLayout({page,styles,headings,...(pageNumbers ? {pageNumbers:true} : {})});
}
