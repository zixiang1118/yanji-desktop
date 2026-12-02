import { blockId, isThesisBackMatterHeading, isThesisReferencesHeading, thesisDocumentIndex, thesisHasFigure, thesisInlineEntries, thesisNodeText } from './thesis-document.js';
import { thesisFigureMedia, thesisMediaToPng } from './thesis-materials.js';
import { thesisExportMath } from './thesis-math-export.js';
import { buildReviewDocx, REVIEW_DOCX_MIME } from './review-docx.js';
import { buildReplyPdf, REPLY_PDF_MIME } from './reply-pdf.js';
import { thesisCitationText, thesisFormat, thesisReferenceEntries } from './thesis-format.js';
import { applyThesisWordTemplate, inspectThesisTemplate, thesisTemplateCover } from './thesis-template.js';
import { thesisTableLayout } from './thesis-table-layout.js';
import { THESIS_PARAGRAPH_ATTRIBUTES, THESIS_TEXT_ATTRIBUTES, thesisFormatAttrs } from './thesis-editor-format.js';
import { thesisExportProof } from './thesis-export-proof.js';
import { formatManuscriptKeywordParagraph, manuscriptKeywordPrefix } from './manuscript-keywords.js';
import { headingExportFormat } from './manuscript-heading-format.js';
export { thesisExportProof };

export async function thesisPreviewStyle(paper, readFile) {
  const current = thesisFormat(paper);
  if (!current.template) return current;
  const file = await readFile(current.template.id);
  if (!file) throw Error('找不到原上传的论文模板，请到「论文信息」重新上传。');
  if (!current.template.frontMatter) Object.assign(current.template, await inspectThesisTemplate(file, current.template.text));
  return { ...thesisFormat(paper), file };
}

export async function thesisExportBlocks(paper, format, readFile, profile = thesisFormat(paper)) {
  return renderThesisBlocks(thesisExportProof(paper).paper, format, readFile, profile);
}

async function renderThesisBlocks(paper, format, readFile, profile) {
  const view = thesisDocumentIndex(paper.doc, paper.materials);
  const chapters = view.chapters.filter(chapter => !view.bibliographyBlocks.has(chapter.id));
  const chapterById = new Map(chapters.map(chapter => [chapter.id, chapter]));
  const entries = thesisReferenceEntries(view, profile.style.citationStyle);
  const attachmentsStart = chapters.find(chapter => isThesisBackMatterHeading(chapter.title, chapter.role)
    && (!view.manualReferences || !isThesisReferencesHeading(chapter.title, chapter.role)))?.id;
  const omittedFigures = new Set(paper.doc.content.filter(node => node.type === 'thesisFigure' && !thesisHasFigure(node.attrs)).map(blockId));
  const citationStyle = profile.style.citationStyle;
  const blocks = [];
  const chapterBreak = () => profile.style.chapterPageBreak && blocks.length > 0 && !['pageBreak','title'].includes(blocks.at(-1).type);
  if (profile.cover && !(profile.template?.type === 'docx' && format === 'docx')) {
    const cover = await thesisTemplateCover(profile.file, profile.template, paper.info);
    for (const block of cover) {
      blocks.push(block);
      if (block.type === 'coverImage') blocks.push({ type:'pageBreak', text:'' });
    }
    if (cover.length && cover.at(-1).type !== 'coverImage') blocks.push({ type:'pageBreak', text:'' });
  }
  if (!profile.cover) {
    const title = headingExportFormat(paper.titleFormat,paper.info.title);
    blocks.push({type:'title',text:paper.info.title,...(title && {runs:title.runs,paragraphFormat:title.attrs})});
  }
  const addContents = () => {
    blocks.push({ type:'heading', level:1, text:'目录' });
    const contents = chapters.map(chapter => ({ type:'contents', level:chapter.level, text:[chapter.number,chapter.title].filter(Boolean).join('  '), link:chapter.id }));
    if (entries.length) {
      const end = contents.findIndex(chapter => chapter.link === attachmentsStart);
      contents.splice(end < 0 ? contents.length : end, 0, { type:'contents', level:1, text:view.referenceTitle, link:'thesis-references' });
    }
    blocks.push(...contents);
    blocks.push({ type:'pageBreak', text:'' });
  };
  let delayedContents = profile.contents && (!profile.template || profile.template.frontMatter?.abstractBeforeContents) && chapters[0]?.role === 'abstract';
  const finishAbstracts = () => {
    blocks.push({ type:'pageBreak', text:'' });
    addContents();
    delayedContents = false;
  };
  if (profile.contents && !delayedContents) addContents();
  const addReferences = () => {
    if (!entries.length) return;
    blocks.push({ type:'heading', level:1, id:'thesis-references', text:view.referenceTitle, pageBreakBefore:chapterBreak() });
    for (const entry of entries) blocks.push({ type:'reference', id:'source-' + entry.id, label:entry.label, text:entry.text });
  };
  let chapterRole = '';

  const formula = async (latex, display = false) => {
    try { return await thesisExportMath(latex, display, format); }
    catch { throw Error(`公式无法导出，请检查文稿中的 LaTeX（${String(latex).slice(0, 45)}）。`); }
  };
  async function richText(nodes) {
    const citation = (id, page) => {
      const source = view.cited.get(id);
      return { text:thesisCitationText(source, page, citationStyle), link:source ? `source-${id}` : '' };
    };
    return (await Promise.all((nodes || []).map(async node => {
      const marks = new Set((node.marks || []).map(mark => mark.type));
      const appearance = node.marks?.find(mark => mark.type === 'thesisTextStyle')?.attrs;
      const formatting = { bold:marks.has('bold'), italic:marks.has('italic'), underline:marks.has('underline'), strike:marks.has('strike'),
        ...thesisFormatAttrs(THESIS_TEXT_ATTRIBUTES, appearance) };
      if (node.type === 'thesisCitation') {
        return { ...citation(node.attrs.refId, node.attrs.page), ...formatting };
      }
      if (node.type === 'thesisCrossref') {
        const target = !omittedFigures.has(node.attrs.targetId) && view.labels.get(node.attrs.targetId);
        if (target) return { text:target.label, link:target.id, ...formatting };
        const chapter = chapterById.get(node.attrs.targetId);
        const label = chapter?.number ? `第${chapter.number}${chapter.level === 1 ? '章' : '节'}` : chapter?.title;
        return { text:label || '', link:chapter?.id || '', ...formatting };
      }
      if (node.type === 'thesisInlineMath') return { text: '', ...formatting, ...await formula(node.attrs.latex) };
      const text = thesisNodeText(node);
      const runs = [];
      let at = 0;
      for (const { from, to, source } of thesisInlineEntries(text, view)) {
        if (from > at) runs.push({ text:text.slice(at, from), ...formatting });
        if (source) runs.push({ ...citation(source.id), ...formatting });
        at = to;
      }
      if (at < text.length) runs.push({ text:text.slice(at), ...formatting });
      return runs;
    }))).flat();
  }

  const applyParagraphFormat = (node, block) => {
    const paragraphFormat = thesisFormatAttrs(THESIS_PARAGRAPH_ATTRIBUTES, node.attrs);
    return Object.keys(paragraphFormat).length ? { ...block, paragraphFormat } : block;
  };

  async function paragraph(node, options = {}) {
    const formatted = formatManuscriptKeywordParagraph(node);
    const runs = await richText(formatted.content);
    if (formatted.attrs?.keywordFormatted) {
      for (const run of runs) if (!run.bold) run.fontWeight = 'normal';
    }
    if (options.prefix) runs.unshift({ text: options.prefix });
    const text = runs.map(run => run.text).join('');
    return applyParagraphFormat(node, { type: chapterRole === 'abstract' ? 'abstract' : 'paragraph', text, runs, indent: options.indent,
      flush:Boolean(manuscriptKeywordPrefix(text)), ...(options.id ? { id: options.id } : {}) });
  }

  async function list(node, indent = 1) {
    for (const [i, item] of node.content.entries()) {
      const prefix = node.type === 'orderedList' ? `${(node.attrs?.start || 1) + i}. ` : '• ';
      let first = true;
      for (const child of item.content) {
        if (['bulletList', 'orderedList'].includes(child.type)) await list(child, indent + 1);
        else {
          blocks.push(await paragraph(child, { prefix: first ? prefix : '', indent }));
          first = false;
        }
      }
    }
  }

  for (const node of paper.doc.content) {
    const id = blockId(node);
    if (view.bibliographyBlocks.has(id) || node.type === 'thesisPending' || omittedFigures.has(id)) continue;
    const attrs = node.attrs || {};
    const object = view.labels.get(id);
    const caption = object ? [object.label,object.caption].filter(Boolean).join('  ') : '';
    if (node.type === 'heading') {
      const chapter = chapterById.get(id);
      if (delayedContents && chapter.role !== 'abstract') finishAbstracts();
      if (id === attachmentsStart) addReferences();
      chapterRole = chapter.role;
      const prefix = chapter.number ? `${chapter.number}  ` : '';
      const runs = await richText(node.content);
      if (runs.length) {
        runs[0].text = runs[0].text.trimStart();
        runs.at(-1).text = runs.at(-1).text.trimEnd();
      }
      if (!runs.some(run => run.text || run.omml || run.png)) runs.push({ text: chapter.title });
      if (prefix) runs.unshift({ text:prefix });
      blocks.push(applyParagraphFormat(node, { type:'heading', id, level:chapter.level, pageBreakBefore:chapter.level === 1 && chapterBreak(), text:runs.map(run => run.text).join(''), runs }));
    } else if (node.type === 'thesisTable' || node.type === 'table') {
      const sourceRows = node.type === 'table' ? node.content : node.content[0].content;
      const columns = Math.max(1, ...sourceRows.map(row => row.content.reduce((sum, cell) => sum + (cell.attrs?.colspan || 1), 0)));
      const cellData = await Promise.all(sourceRows.map(async row => {
        const contents = await Promise.all(row.content.map(async cell => {
          const lines = await Promise.all(cell.content.map(line => paragraph(line)));
          const text = lines.map(line => line.text).join('\n');
          if (attrs.missing && /^(?:待补|待填|待核实)$/u.test(text.trim())) return null;
          const hasFormat = lines.some(line => line.paragraphFormat || line.runs.some(run =>
            run.bold || run.italic || run.underline || run.strike || THESIS_TEXT_ATTRIBUTES.some(key => run[key] != null)));
          return { text, paragraphs:hasFormat ? lines : null };
        }));
        const cells = row.content.flatMap((cell, i) => [contents[i], ...Array(Math.max(0, (cell.attrs?.colspan || 1) - 1)).fill(null)]);
        return Array.from({ length:columns }, (_, i) => cells[i] || null);
      }));
      const rows = cellData.map(row => row.map(cell => cell?.text || ''));
      const cellParagraphs = cellData.map(row => row.map(cell => cell?.paragraphs || null));
      blocks.push({ type:'caption', id, text:caption, keepNext:true },
        { type:'table', rows, ...thesisTableLayout(rows), tableStyle:profile.style.tableStyle,
          ...(cellParagraphs.some(row => row.some(Boolean)) ? { cellParagraphs } : {}) });
    } else if (node.type === 'thesisFigure') {
      const media = await thesisFigureMedia(attrs, paper, readFile);
      if (!media) throw Error(`无法导出「${caption}」，原图文件已缺失。`);
      blocks.push({ type:'image', png:await thesisMediaToPng(media), width:attrs.width, text:'', description:caption, id });
      blocks.push({ type:'caption', text:caption });
      if (attrs.sourceCredit) blocks.push({ type:'caption', text:attrs.sourceCredit });
    } else if (node.type === 'thesisEquation') {
      const rendered = await formula(attrs.latex, true);
      blocks.push({ type: 'equation', ...rendered, id, text: `(${object.number})`, description: attrs.caption });
      if (attrs.caption) blocks.push({ type: 'caption', text: attrs.caption });
    } else if (['bulletList', 'orderedList'].includes(node.type)) await list(node);
    else if (node.type === 'blockquote') {
      for (const child of node.content) blocks.push(await paragraph(child, { indent: 1 }));
    } else blocks.push(await paragraph(node, { id }));
  }

  if (delayedContents) finishAbstracts();
  if (!attachmentsStart) addReferences();
  return blocks;
}

export async function buildThesisFile(paper, format, readFile, { profile, onProgress, signal } = {}) {
  if (!['docx', 'pdf'].includes(format)) throw Error('请选择 Word 或 PDF。');
  profile ||= await thesisPreviewStyle(paper, readFile);
  const proof = thesisExportProof(paper);
  paper = proof.paper;
  const structuredBlocks = await renderThesisBlocks(paper, format, readFile, profile);
  signal?.throwIfAborted();
  const options = { title:paper.info.title, structuredBlocks, templateStyle:profile.style, documentStyle:'thesis', coverPages:profile.cover ? Math.max(1,structuredBlocks.filter(block => block.type === 'coverImage').length) : 0, onProgress, signal };
  const word = format === 'docx';
  let bytes = word ? buildReviewDocx(options) : await buildReplyPdf(options);
  if (word && profile.template?.type === 'docx') {
    bytes = await applyThesisWordTemplate(bytes, profile.file, paper.info, headingExportFormat(paper.titleFormat,paper.info.title));
  }
  const blob = new Blob([bytes], { type:word ? REVIEW_DOCX_MIME : REPLY_PDF_MIME });
  return { blob, format, issues:proof.issues };
}

export function downloadThesisFile(paper, { blob, format }) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const name = (paper.info.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 85).replace(/[. ]+$/g, '') || '毕业论文') + '.' + format;
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 2500); }
  return name;
}
