import {parseAttachment} from './document-attachments.js';
import {readDocxTemplateLayout} from './academic-template-layout.js';
import {hasLocalOfficeLayout,isLegacyOfficeTemplate,readLegacyOfficeTemplate} from './academic-office-layout.js';

export async function readAcademicReferenceTemplate(file, options = {}) {
  const legacy = isLegacyOfficeTemplate(file.name);
  const input = legacy && hasLocalOfficeLayout() ? await readLegacyOfficeTemplate(file,options) : file;
  const [parsed,docxLayout] = await Promise.all([
    parseAttachment(input,{...options,templateLayout:true}),
    readDocxTemplateLayout(input),
  ]);
  options.signal?.throwIfAborted();
  const layout = docxLayout || (parsed.text?.trim() ? parsed.templateLayout : null) || null;
  if (legacy && hasLocalOfficeLayout() && !layout) {
    throw Error('这份旧版 Word 文档没有读到可用的页面版式，请先另存为 DOCX 后再上传。');
  }
  return {...parsed,layout};
}
