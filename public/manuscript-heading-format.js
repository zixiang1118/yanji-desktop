import { manuscriptParagraphFormat, safeAcademicRichDoc } from './academic-manuscript-data.js';

// Heading text comes from paper metadata. Ignore obsolete formatting when the title is renamed.
export function savedHeadingParagraph(value, text) {
  if (typeof text !== 'string' || value?.type !== 'paragraph' || !Array.isArray(value.content) || value.content.length > text.length ||
      !value.content.every(node => node?.type === 'text') || value.content.map(node => node.text).join('') !== text) return null;
  return safeAcademicRichDoc({type:'doc',content:[value]})?.content[0] ?? null;
}

export function headingExportFormat(value, title, exportTitle = title) {
  const paragraph = savedHeadingParagraph(value,title);
  if (!paragraph) return null;
  const direct = manuscriptParagraphFormat(paragraph);
  if (title === exportTitle) return direct;
  // A journal template can relabel a chapter. Carry whole-heading attributes onto its label.
  const shared = Object.fromEntries(Object.entries(direct.runs[0] || {}).filter(([key,val]) =>
    key !== 'text' && direct.runs.every(run => run[key] === val)));
  return {text:exportTitle,attrs:direct.attrs,runs:[{text:exportTitle,...shared}]};
}
