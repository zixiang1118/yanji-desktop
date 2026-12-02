// Based on shuosc/SHU-Bachelor-Thesis-Typst. Font sizes are half-points, distances are twips.
export const SHU_THESIS_STYLE = Object.freeze({
  font: '宋体', latinFont: 'Times New Roman', headingFont: '黑体', size: 24,
  headingSizes: [36, 28, 24], headingAlign: ['center', 'left', 'left'],
  headingBold: [true, false, false], headingBefore: [300, 224, 120], headingAfter: [300, 224, 120],
  margins: { top:1587, bottom:1417, left:1701, right:1417 }, chapterPageBreak:true, paragraphAfter:0, pageNumberFormat:'number',
  line: 460, abstractLine: 400, firstLine: 480, alignment: 'both',
  captionSize:24, tableSize:21, tableStyle:'three-line', referenceHanging:720, citationStyle:'gbt7714'
});

export function detectThesisCitationStyle(text) {
  const source = String(text || '').normalize('NFKC');
  if (/GB\s*\/\s*T\s*7714|顺序编码制|顺序编码，?数字外加方括号/i.test(source)) return 'gbt7714';
  if (/\bAPA\s*(?:7(?:th)?|style|格式|第七版)?\b|作者[—–\-－]年份制/i.test(source)) return 'apa';
  if (/\bIEEE\s*(?:引用|格式|citation|reference style)/i.test(source)) return 'ieee';
  return 'gbt7714';
}

export function thesisFormat(paper) {
  const template = paper.materials.find(item => item.kind === 'template');
  let style = SHU_THESIS_STYLE;
  if (template) {
    const imported = template.style || {};
    style = { ...style, chapterPageBreak:false, pageNumberFormat:'labeled', ...imported };
    for (const key of ['headingSizes','headingAlign','headingBold','headingBefore','headingAfter']) {
      style[key] = SHU_THESIS_STYLE[key].map((fallback, level) => imported[key]?.[level] ?? fallback);
    }
    style.margins = Object.fromEntries(Object.entries(SHU_THESIS_STYLE.margins)
      .map(([side, fallback]) => [side, imported.margins?.[side] ?? fallback]));
  }
  return {
    name: template?.name || '本科论文格式（参考上海大学模板）', template, style,
    cover: Boolean(template?.frontMatter?.cover), contents:true
  };
}

const value = item => typeof item === 'string' || Number.isFinite(item) ? String(item).trim() : '';
const series = (items, delimiter) => items.map(value).filter(Boolean).join(delimiter);
const sentence = items => {
  const text = series(items, '. ');
  return text ? text.replace(/[。.]+$/, '') + '.' : '';
};
const datePart = item => value(item).match(/^\d{4}-\d{2}-\d{2}/)?.[0] || value(item);
const authorParts = meta => (Array.isArray(meta.authors) ? meta.authors : value(meta.authors).split(/[；;\n]+/)).map(value).filter(Boolean);
const isChinese = text => /\p{Script=Han}/u.test(text);
const typeCodes = Object.freeze({ 'journal-article': 'J', 'proceedings-article': 'C', proceedings: 'C', book: 'M', 'book-chapter': 'M', dissertation: 'D', report: 'R', standard: 'S', patent: 'P', newspaper: 'N', web: 'EB/OL', dataset:'DS/OL', preprint: 'EB/OL', 'posted-content': 'EB/OL' });

export function thesisReferenceText(material, style = 'gbt7714') {
  const meta = material?.bibliography || {};
  const title = value(meta.title) || value(material?.name);
  const names = authorParts(meta);
  const author = names.length > 3 && style !== 'apa' ? names.slice(0, 3).join(', ') + (isChinese(title) ? ', 等' : ', et al') : names.join(', ');
  const year = value(meta.year) || value(meta.published).slice(0, 4);
  const volume = value(meta.volume);
  const issue = value(meta.issue);
  const pages = value(meta.pages);
  const venue = value(meta.venue);
  const doi = value(meta.doi);
  const url = value(material?.url);
  const doiLink = doi ? 'https://doi.org/' + doi : '';
  const type = Object.hasOwn(typeCodes, meta.type) ? typeCodes[meta.type] : url ? 'EB/OL' : '';
  const issueVolume = volume + (issue ? `(${issue})` : '');
  const journal = series([venue, year, issueVolume], ', ') + (pages ? `: ${pages}` : '');
  if (style === 'apa') {
    const date = `(${year || (isChinese(title) ? '无出版日期' : 'n.d.')})`;
    const source = series([venue || meta.publisher, issueVolume, pages], ', ');
    return [author ? `${author}.` : '', `${date}.`, title ? `${title}.` : '', source ? `${source}.` : '', doiLink || url].filter(Boolean).join(' ');
  }
  if (style === 'ieee') {
    return sentence([series([author, title && `“${title}”`, venue, volume && `vol. ${volume}`, issue && `no. ${issue}`, pages && `pp. ${pages}`, year], ', '), doi ? `doi: ${doi}` : url]);
  }
  const named = title + (type ? `[${type}]` : '');
  if (type === 'EB/OL' || type === 'DS/OL') {
    const dates = `${meta.published ? `(${datePart(meta.published)})` : year ? `(${year})` : ''}${material?.searchedAt ? `[${datePart(material.searchedAt)}]` : ''}`;
    return sentence([author, `${named}${dates ? ` ${dates}` : ''}`, url || doiLink, doi && url && url !== doiLink ? `DOI: ${doi}` : '']);
  }
  if (type === 'J' || !type && venue) return sentence([author, named, journal, doi ? `DOI: ${doi}` : '']);
  const publisher = series([meta.city, meta.publisher || venue], ': ');
  const published = series([publisher, year], ', ') + (pages ? `: ${pages}` : '');
  return sentence([author, named, published, doi ? `DOI: ${doi}` : '']);
}

export function thesisCitationText(source, page, style = 'gbt7714') {
  if (!source) return '';
  if (style !== 'apa') return `[${source.number}${page ? `，第${page}页` : ''}]`;
  const meta = source.material?.bibliography || {};
  const names = authorParts(meta);
  const author = names[0] || value(meta.title) || value(source.material?.name);
  const year = value(meta.year) || value(meta.published).slice(0, 4) || 'n.d.';
  return `（${author}${names.length > 1 ? (isChinese(author) ? '等' : ' et al.') : ''}，${year}${page ? `，第${page}页` : ''}）`;
}

export function thesisReferenceEntries(index, style) {
  const entries = [...index.cited].map(([id, source]) => ({
    id, label: style === 'apa' ? '' : `[${source.number}]`, text: thesisReferenceText(source.material, style), source
  }));
  entries.sort(style === 'apa' ? (a, b) => a.text.localeCompare(b.text) : (a, b) => a.source.number - b.source.number);
  return entries;
}
