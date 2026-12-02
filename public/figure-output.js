/**
 * Safe, dependency-free rendering and export of figures returned by a model.
 * Previews use <img>; the visual editor imports only the rebuilt allowlist SVG.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_BYTES = 500 * 1024;
const MAX_NODES = 5000;
const MAX_DEPTH = 64;
const MAX_DIMENSION = 20000;
const MAX_NUMBER = 1000000;
const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/;
const NUMBER_SOURCE = '[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:[eE][+-]?\\d+)?';
const NUMBER_PATTERN = new RegExp(`^${NUMBER_SOURCE}$`);
const LENGTH_PATTERN = new RegExp(`^(${NUMBER_SOURCE})(?:px)?$`, 'i');
const ALLOWED_TAGS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'text', 'tspan', 'linearGradient',
  'radialGradient', 'stop', 'clipPath', 'marker', 'mask'
]);
const DRAWABLE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text']);
const NUMBER_ATTRIBUTES = new Set([
  'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height',
  'dx', 'dy', 'stroke-width', 'stroke-miterlimit', 'stroke-dashoffset', 'font-size',
  'letter-spacing', 'word-spacing', 'markerWidth', 'markerHeight', 'refX', 'refY',
  'textLength', 'startOffset', 'pathLength'
]);
const NONNEGATIVE_ATTRIBUTES = new Set([
  'r', 'rx', 'ry', 'width', 'height', 'stroke-width', 'stroke-miterlimit', 'font-size',
  'markerWidth', 'markerHeight', 'textLength', 'pathLength'
]);
const OPACITY_ATTRIBUTES = new Set(['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity']);
const PAINT_ATTRIBUTES = new Set(['fill', 'stroke', 'stop-color', 'color']);
const LOCAL_REFERENCES = {
  'clip-path': new Set(['clipPath']), mask: new Set(['mask']),
  'marker-start': new Set(['marker']), 'marker-mid': new Set(['marker']), 'marker-end': new Set(['marker']),
  fill: new Set(['linearGradient', 'radialGradient']), stroke: new Set(['linearGradient', 'radialGradient'])
};
const ENUM_ATTRIBUTES = {
  'stroke-linecap': ['butt', 'round', 'square'],
  'stroke-linejoin': ['miter', 'miter-clip', 'round', 'bevel', 'arcs'],
  'fill-rule': ['nonzero', 'evenodd'], 'clip-rule': ['nonzero', 'evenodd'],
  'text-anchor': ['start', 'middle', 'end'],
  'font-style': ['normal', 'italic', 'oblique'],
  'dominant-baseline': ['auto', 'alphabetic', 'middle', 'central', 'hanging', 'text-before-edge', 'text-after-edge', 'ideographic', 'mathematical'],
  'alignment-baseline': ['auto', 'baseline', 'alphabetic', 'middle', 'central', 'hanging', 'before-edge', 'text-before-edge', 'after-edge', 'text-after-edge', 'ideographic', 'mathematical'],
  'vector-effect': ['none', 'non-scaling-stroke'],
  gradientUnits: ['userSpaceOnUse', 'objectBoundingBox'],
  clipPathUnits: ['userSpaceOnUse', 'objectBoundingBox'],
  maskUnits: ['userSpaceOnUse', 'objectBoundingBox'],
  maskContentUnits: ['userSpaceOnUse', 'objectBoundingBox'],
  markerUnits: ['strokeWidth', 'userSpaceOnUse'],
  spreadMethod: ['pad', 'reflect', 'repeat'],
  lengthAdjust: ['spacing', 'spacingAndGlyphs']
};
const STYLE_ATTRIBUTES = new Set([
  ...PAINT_ATTRIBUTES, ...OPACITY_ATTRIBUTES, ...Object.keys(LOCAL_REFERENCES),
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'fill-rule', 'clip-rule', 'font-family',
  'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline',
  'alignment-baseline', 'letter-spacing', 'word-spacing', 'paint-order', 'vector-effect'
]);

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

function readNumber(value, allowPercent = false) {
  const text = String(value).trim();
  const match = allowPercent && text.endsWith('%') ? text.slice(0, -1).match(NUMBER_PATTERN) : text.match(LENGTH_PATTERN);
  if (!match) return null;
  const number = Number(allowPercent && text.endsWith('%') ? text.slice(0, -1) : match[1]);
  return Number.isFinite(number) && Math.abs(number) <= MAX_NUMBER ? number : null;
}

function readViewBox(value) {
  const parts = String(value || '').trim().split(/[\s,]+/);
  if (parts.length !== 4 || parts.some(part => !NUMBER_PATTERN.test(part))) return null;
  const numbers = parts.map(Number);
  if (numbers.some(number => !Number.isFinite(number) || Math.abs(number) > MAX_NUMBER)) return null;
  const [, , width, height] = numbers;
  if (width <= 0 || height <= 0 || width > MAX_DIMENSION || height > MAX_DIMENSION || Math.max(width / height, height / width) > 100) return null;
  return numbers;
}

function validNumberList(value) {
  const parts = value.trim().split(/[\s,]+/);
  return parts.length && parts.every(part => NUMBER_PATTERN.test(part) && Number.isFinite(Number(part)) && Math.abs(Number(part)) <= MAX_NUMBER);
}

function localReference(value) {
  const match = /^url\(\s*['"]?#([A-Za-z_][A-Za-z0-9_.:-]{0,127})['"]?\s*\)$/i.exec(value.trim());
  return match ? match[1] : null;
}

function safePaint(value, attribute) {
  if (LOCAL_REFERENCES[attribute] && localReference(value)) return `url(#${localReference(value)})`;
  if (/^(?:none|transparent|currentColor|[A-Za-z]{1,30}|#[\da-f]{3,8})$/i.test(value)) return value;
  if (/^(?:rgb|rgba|hsl|hsla)\([\d\s.,%+\-/]+\)$/i.test(value) && value.length <= 100) return value;
  return null;
}

/** Each accepted value has its own grammar. URLs and arbitrary CSS never pass. */
function cleanAttribute(name, rawValue) {
  const value = rawValue.trim();
  if (!value || value.length > 200000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return null;
  if (name === 'id') return ID_PATTERN.test(value) ? value : null;
  if (PAINT_ATTRIBUTES.has(name)) return safePaint(value, name);
  if (LOCAL_REFERENCES[name]) return value === 'none' ? value : localReference(value) ? `url(#${localReference(value)})` : null;
  if (NUMBER_ATTRIBUTES.has(name)) {
    const number = readNumber(value, ['x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height'].includes(name));
    if (number === null || (NONNEGATIVE_ATTRIBUTES.has(name) && number < 0)) return null;
    if (['width', 'height', 'markerWidth', 'markerHeight'].includes(name) && number > MAX_DIMENSION) return null;
    return value;
  }
  if (OPACITY_ATTRIBUTES.has(name)) {
    const number = readNumber(value);
    return number !== null && number >= 0 && number <= 1 ? String(number) : null;
  }
  if (ENUM_ATTRIBUTES[name]) return ENUM_ATTRIBUTES[name].includes(value) ? value : null;
  if (name === 'viewBox') return readViewBox(value)?.join(' ') || null;
  if (name === 'preserveAspectRatio') return /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(value) ? value : null;
  if (name === 'points' || name === 'stroke-dasharray') return value === 'none' && name === 'stroke-dasharray' ? value : validNumberList(value) ? value : null;
  if (name === 'd') {
    if (!/^[MmZzLlHhVvCcSsQqTtAaEe\d\s.,+\-]+$/.test(value)) return null;
    const numbers = value.match(new RegExp(NUMBER_SOURCE, 'g')) || [];
    return numbers.every(number => Number.isFinite(Number(number)) && Math.abs(Number(number)) <= MAX_NUMBER) ? value : null;
  }
  if (['transform', 'gradientTransform'].includes(name)) {
    const remainder = value.replace(/(?:matrix|translate|scale|rotate|skewX|skewY)\s*\(\s*([^()]*)\)/g, (_, numbers) => validNumberList(numbers) ? '' : '!');
    return !remainder.trim() ? value : null;
  }
  if (name === 'font-family') return value.length <= 200 && /^[\p{L}\p{N}\s,'"_.\-]+$/u.test(value) ? value : null;
  if (name === 'font-weight') return /^(?:normal|bold|bolder|lighter|[1-9]00)$/.test(value) ? value : null;
  if (name === 'paint-order') return /^(?:normal|(?:fill|stroke|markers)(?:\s+(?:fill|stroke|markers)){0,2})$/.test(value) ? value : null;
  if (name === 'offset') {
    const number = readNumber(value, true);
    return number !== null && number >= 0 && number <= (value.endsWith('%') ? 100 : 1) ? value : null;
  }
  if (name === 'orient') return ['auto', 'auto-start-reverse'].includes(value) || readNumber(value) !== null ? value : null;
  return null;
}

/**
 * Parse as XML, rebuild a small SVG allowlist and normalize dimensions. The
 * resulting string is safe for an isolated SVG image and its canvas export.
 */
export function sanitizeFigureSvg(svg) {
  if (typeof svg !== 'string' || !svg.trim()) throw new Error('插图 SVG 内容为空。');
  if (byteLength(svg) > MAX_BYTES) throw new Error('插图超过 500 KB，请让模型简化图形后重试。');
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(svg)) throw new Error('插图包含不支持的外部文档声明。');
  const document = new DOMParser().parseFromString(svg.trim(), 'image/svg+xml');
  const root = document.documentElement;
  if (document.getElementsByTagName('parsererror').length || root?.localName !== 'svg' || root.namespaceURI !== SVG_NS) throw new Error('插图不是有效的 SVG 文件。');
  if (document.getElementsByTagName('*').length > MAX_NODES) throw new Error('插图元素过多，请简化后重试。');
  const viewBoxText = root.getAttribute('viewBox');
  let viewBox = readViewBox(viewBoxText);
  if (viewBoxText && !viewBox) throw new Error('插图的 viewBox 或宽高比例无效。');
  const rawWidth = root.getAttribute('width');
  const rawHeight = root.getAttribute('height');
  const width = rawWidth && !rawWidth.trim().endsWith('%') ? readNumber(rawWidth) : null;
  const height = rawHeight && !rawHeight.trim().endsWith('%') ? readNumber(rawHeight) : null;
  if ((rawWidth && !rawWidth.trim().endsWith('%') && width === null) || (rawHeight && !rawHeight.trim().endsWith('%') && height === null)) throw new Error('插图尺寸格式无效或超出支持范围。');
  if ((width !== null && (width <= 0 || width > MAX_DIMENSION)) || (height !== null && (height <= 0 || height > MAX_DIMENSION))) throw new Error('插图尺寸超出支持范围。');
  if (width && height && Math.max(width / height, height / width) > 100) throw new Error('插图宽高比例超出支持范围。');
  if (!viewBox) viewBox = readViewBox(`0 0 ${width} ${height}`);
  if (!viewBox) throw new Error('插图需要有效的 viewBox，或明确的 width 和 height。');

  const ids = new Map();
  let drawables = 0;
  function cleanElement(element, depth = 0) {
    if (depth > MAX_DEPTH) throw new Error('插图分组层级过深，请简化后重试。');
    if (element.namespaceURI !== SVG_NS || !ALLOWED_TAGS.has(element.localName)) {
      element.remove();
      return;
    }
    const attributes = Array.from(element.attributes);
    const declarations = [];
    // Presentation attributes first, inline style second: preserve CSS priority
    // while rewriting the limited safe styles into plain SVG attributes.
    for (const attribute of attributes) {
      if (!attribute.namespaceURI && attribute.name !== 'style') declarations.push([attribute.name, attribute.value]);
      if (attribute.name === 'style') {
        for (const rule of attribute.value.split(';')) {
          const colon = rule.indexOf(':');
          if (colon < 0) continue;
          const property = rule.slice(0, colon).trim().toLowerCase();
          if (STYLE_ATTRIBUTES.has(property)) declarations.push([property, rule.slice(colon + 1).trim()]);
        }
      }
      element.removeAttributeNode(attribute);
    }
    for (const [name, value] of declarations) {
      const cleaned = cleanAttribute(name, value);
      if (cleaned === null) continue;
      if (name === 'id') {
        if (ids.has(cleaned)) continue;
        ids.set(cleaned, element.localName);
      }
      element.setAttribute(name, cleaned);
    }
    if (DRAWABLE_TAGS.has(element.localName)) drawables++;
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 1) cleanElement(child, depth + 1);
      else if (child.nodeType !== 3 && child.nodeType !== 4) child.remove();
    }
  }
  cleanElement(root);
  // Resolve references after IDs have been cleaned, including forward refs.
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const name of Object.keys(LOCAL_REFERENCES)) {
      const value = element.getAttribute(name);
      if (!value || value === 'none') continue;
      const target = localReference(value);
      if (target && !LOCAL_REFERENCES[name].has(ids.get(target))) element.removeAttribute(name);
    }
  }
  if (!drawables) throw new Error('插图中没有可显示的矢量图形或文字。');
  root.setAttribute('xmlns', SVG_NS);
  root.setAttribute('viewBox', viewBox.join(' '));
  root.setAttribute('width', String(viewBox[2]));
  root.setAttribute('height', String(viewBox[3]));
  return new XMLSerializer().serializeToString(root);
}

/** Find the first valid figure without changing or suppressing the model text. */
export function extractFigureSvg(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const candidates = [];
  const fence = /```(?:svg|xml)\s*\r?\n([\s\S]*?)```/gi;
  for (const match of text.matchAll(fence)) candidates.push(match[1].trim());
  if (/^(?:<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(text.trim())) candidates.push(text.trim());
  for (const candidate of candidates) {
    try { return sanitizeFigureSvg(candidate); } catch { /* A broken figure must not break the conversation. */ }
  }
  return null;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

export function figurePreviewMarkup(text, index) {
  const svg = extractFigureSvg(text);
  if (!svg) return '';
  const safeIndex = Number.isSafeInteger(Number(index)) && Number(index) >= 0 ? Number(index) : 0;
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return `<figure class="figure-output"><div class="figure-preview"><img src="${escapeHtml(source)}" alt="模型生成的论文矢量插图" loading="lazy" decoding="async"></div><figcaption class="figure-caption"><span>矢量插图 · 请核对科学内容</span><div class="figure-actions"><button type="button" class="figure-download-btn" data-action="fw-export-pptx" data-index="${safeIndex}">下载可编辑 PPT</button><button type="button" class="figure-download-btn" data-action="download-figure-svg" data-index="${safeIndex}">下载 SVG</button><button type="button" class="figure-download-btn" data-action="download-figure-png" data-index="${safeIndex}">下载 PNG</button></div></figcaption></figure>`;
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    // Revoking immediately can cancel the browser's pending download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function downloadFigure(svg, format = 'svg', filename = '研迹-论文插图') {
  if (format === 'pptx') { const { downloadFigurePptx } = await import('./figure-pptx.js'); return downloadFigurePptx(svg,filename); }
  if (!['svg', 'png'].includes(format)) throw new Error('请选择 SVG 或 PNG 格式。');
  const cleaned = sanitizeFigureSvg(svg);
  const basename = (String(filename || '研迹-论文插图').replace(/\.(?:svg|png)$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim().slice(0, 80) || '研迹-论文插图');
  const sourceBlob = new Blob([cleaned], { type: 'image/svg+xml;charset=utf-8' });
  if (format === 'svg') {
    saveBlob(sourceBlob, `${basename}.svg`);
    return;
  }
  const parsed = new DOMParser().parseFromString(cleaned, 'image/svg+xml');
  const [, , width, height] = readViewBox(parsed.documentElement.getAttribute('viewBox'));
  const scale = 3000 / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器不支持 PNG 导出，请下载 SVG。');
  const url = URL.createObjectURL(sourceBlob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { image.src = ''; reject(new Error('插图加载超时，请下载 SVG 后重试。')); }, 20000);
      image.onload = () => { clearTimeout(timer); resolve(); };
      image.onerror = () => { clearTimeout(timer); reject(new Error('插图加载失败，请下载 SVG 后重试。')); };
      image.src = url;
    });
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG 导出失败，请下载 SVG。')), 'image/png'));
    saveBlob(png, `${basename}.png`);
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = 0;
    canvas.height = 0;
  }
}
