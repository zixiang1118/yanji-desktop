import { parseAttachment } from './document-attachments.js';
import { parseChartCsv, buildDataChart } from './data-charts.js';
import { sanitizeFigureSvg } from './figure-output.js';
import { blockId, thesisDiagram, thesisId, thesisTableData } from './thesis-document.js';
import { thesisDiagramSvg } from './thesis-diagram-svg.js';
import { inspectThesisTemplate } from './thesis-template.js';

const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'webp']);
const templateTypes = new Set(['docx', 'pdf']);

export async function prepareThesisMaterial(file, kind, options = {}) {
  const type = file.name.split('.').pop().toLowerCase();
  if (kind === 'template' && !templateTypes.has(type)) throw Error('论文模板支持 Word（.docx）和 PDF。');
  if (kind === 'reference' && !['pdf', 'docx', 'txt', 'md'].includes(type)) throw Error('参考文献支持 PDF、Word、TXT 和 Markdown。');
  if (file.size < 1 || file.size > 15 * 1024 * 1024) throw Error('请选择不超过 15 MB 的非空文件。');
  const id = thesisId();
  const upload = { id, blob: file };
  const material = { id, kind, name: file.name, type, bytes: file.size };
  if (imageExtensions.has(type) && kind === 'related') {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) throw Error('图片无法打开，请重新选择 PNG、JPEG 或 WebP 图片。');
    bitmap.close();
    material.type = 'image';
  } else if (type === 'csv' && kind === 'related') {
    const data = parseChartCsv(await file.text());
    material.dataset = { columns: data.columns.slice(0, 40), rowCount: data.rows.length, rows: data.rows.slice(0, 60) };
  } else {
    const parsed = await parseAttachment(file, { ...options, profile: 'knowledge' });
    material.text = parsed.text?.slice(0, 120000) || '';
    material.pages = parsed.pages || null;
    material.warnings = parsed.warnings || [];
    if (kind === 'template') Object.assign(material, await inspectThesisTemplate(file, material.text));
  }
  return { material, upload };
}

export async function thesisFigureMedia(attrs, paper, readFile) {
  if (attrs.kind === 'diagram') {
    const diagram = thesisDiagram(attrs.diagram);
    const raw = attrs.svg || (diagram ? thesisDiagramSvg(diagram) : '');
    if (raw) return new Blob([sanitizeFigureSvg(raw)], { type: 'image/svg+xml;charset=utf-8' });
  }
  if (attrs.kind === 'chart' && (attrs.datasetId || attrs.tableId)) {
    const source = attrs.datasetId && paper.materials.find(item => item.id === attrs.datasetId && item.type === 'csv');
    const file = source && await readFile(source.id);
    const node = attrs.tableId && paper.doc.content.find(item => blockId(item) === attrs.tableId);
    const table = file ? parseChartCsv(await file.text()) : thesisTableData(node);
    if (!table) throw Error(attrs.tableId ? '找不到用于绘图的正文表格。' : '数据文件不可用，请重新上传 CSV。');
    const chart = buildDataChart({ table, source:source?.name || node?.attrs?.caption, type: attrs.chartType || 'bar', x: attrs.x, y: attrs.y, title: attrs.caption, presentation:'publication', xLabel: attrs.xLabel, yLabel: attrs.yLabel });
    return new Blob([sanitizeFigureSvg(chart.svg)], { type: 'image/svg+xml;charset=utf-8' });
  }
  if (attrs.kind === 'image' && attrs.assetId) return readFile(attrs.assetId);
  return null;
}

export async function thesisMediaToPng(blob, maxDimension = 1600) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(2, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw Error('图片转换失败。');
    return { bytes: new Uint8Array(await png.arrayBuffer()), width: canvas.width, height: canvas.height };
  } finally { URL.revokeObjectURL(url); }
}
