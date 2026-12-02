const MARKER = /\[来源[:：]\s*([^\]\r\n|｜]+?)(?:[|｜]([^\]\r\n]{1,500}))?\]/g;
const ANCHORED_MARKER = new RegExp('^' + MARKER.source);
const PAGE_MARKER = /^\[第 (\d+) 页\][ \t]*\r?$/gm;
const citationBasisCache = new WeakMap();

export const WRITING_CITATION_RULE = '学术论文引用请在对应论断后标注 [来源:S1｜原文短引]。将 S1 换成提供的真实编号，竖线用全角，短引必须是该来源正文中连续、可核对的原句，通常 15 至 120 字符。不要翻译、改写或拼接短引，不在短引中使用方括号。只有题录、无法找到确切引句或内容无法支持论断时，请标为待补充或待核实。手工保留的 [来源:S1] 可以继续使用。';

function citationFromMatch([raw, sourceId, quote = ''], start) {
  return {raw, sourceId:sourceId.trim(), quote:quote.trim(), start, end:start + raw.length};
}

export function writingCitationAt(text, index) {
  if (!text.startsWith('[来源', index)) return null;
  const match = ANCHORED_MARKER.exec(text.slice(index, index + 630));
  return match ? citationFromMatch(match, index) : null;
}

export function writingCitations(text) {
  return [...String(text || '').matchAll(MARKER)].map(match => citationFromMatch(match, match.index));
}

export function replaceWritingCitations(text, replacement) {
  return String(text || '').replace(MARKER, (raw, sourceId, quote, index) => replacement(citationFromMatch([raw,sourceId,quote], index)));
}

export function writingCitationClaim(text, {start, raw}) {
  const prefix = text.slice(Math.max(0, start - 600), start);
  const paragraph = prefix.split(/\r?\n[ \t]*\r?\n/).at(-1);
  const clean = replaceWritingCitations(paragraph, () => '').replace(/\s+/g,' ').trim();
  if (!clean) return raw;
  const sentence = clean.split(/[。！？；]\s*(?=\S)|[.!?]\s+(?=\S)/).at(-1);
  return sentence.length > 240 ? '…' + sentence.slice(-240) : sentence;
}

export function normalizePdfMapping(value) {
  if (!Number.isSafeInteger(value?.pages) || value.pages < 1 || value.pages > 100_000 ||
      !Number.isSafeInteger(value.textPages) || value.textPages < 1 || value.textPages > value.pages) return null;
  return {pages:value.pages,textPages:value.textPages};
}

export function sourcePdfMapping(source) {
  const coverage = source?.coverage;
  const pdfMapping = source?.conversion?.pageMapping === false ? null : normalizePdfMapping({
    pages:coverage?.totalPages, textPages:coverage?.pagesWithText,
  });
  return pdfMapping ? {pdfMapping} : {};
}

function pageFor(source, index, end) {
  const mapping = normalizePdfMapping(source.pdfMapping);
  if (!mapping) return null;
  const markers = [...source.text.matchAll(PAGE_MARKER)];
  if (markers.length !== mapping.textPages || markers.some((match, offset) => {
    const page = Number(match[1]);
    return page < 1 || page > mapping.pages || (offset > 0 && page <= Number(markers[offset - 1][1]));
  })) return null;
  const offset = markers.findLastIndex(marker => marker.index + marker[0].length <= index);
  if (offset < 0 || (markers[offset + 1] && markers[offset + 1].index < end)) return null;
  return Number(markers[offset][1]);
}

function quoteLocation(source, quote) {
  const terms = quote.trim().split(/\s+/);
  if (terms.join('').length < 8 || quote.length > 500) return {status:'unverified', reason:'请提供一段可以核对的原文短引。'};
  const pattern = new RegExp(terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g');
  const match = pattern.exec(source.text);
  if (!match) return {status:'unverified', reason:'当前提取正文中没有定位到这段短引，请核对原文。'};
  pattern.lastIndex = match.index + 1;
  if (pattern.test(source.text)) return {status:'unverified', reason:'这段短引在原文中出现多次，请补一段更明确的原文。'};
  const end = match.index + match[0].length;
  const page = pageFor(source,match.index,end);
  const paragraph = page ? null : 1 + [...source.text.slice(0,match.index).matchAll(/\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*/g)].length;
  return {status:'located', excerpt:match[0], offset:match.index, page, paragraph};
}

export function locateCitationEvidence(source, quote = '') {
  if (!source) return {status:'unverified', reason:'论文中找不到这条引用关联的资料。'};
  if (!source.text?.trim()) return {status:'record', reason:'资料尚未提供可核对的正文。'};
  if (!quote) return {status:'unverified', reason:'这条引用只有资料编号，请结合原文核对对应论断。'};
  let cached = citationBasisCache.get(source);
  if (cached?.text !== source.text || cached.pdfMapping !== source.pdfMapping) {
    cached = {text:source.text,pdfMapping:source.pdfMapping,locations:new Map()};
    citationBasisCache.set(source,cached);
  }
  if (!cached.locations.has(quote)) {
    if (cached.locations.size >= 256) cached.locations.delete(cached.locations.keys().next().value);
    cached.locations.set(quote,quoteLocation(source,quote));
  }
  return cached.locations.get(quote);
}
