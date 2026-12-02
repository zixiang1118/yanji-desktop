const SVG_NS = 'http://www.w3.org/2000/svg';
const CHANGEABLE = new Set(['rect', 'circle', 'ellipse', 'polygon']);
const SHAPES = new Set(['rectangle', 'rounded', 'ellipse', 'diamond']);
const GEOMETRY = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'points', 'd', 'x1', 'x2', 'y1', 'y2']);

// getBBox is expressed in the element's own user space, before its transform.
// Keeping that transform unchanged preserves placement inside rotated/scaled
// groups. Screen-space bounds must never be written as local SVG coordinates.
function localBounds(element) {
  if (element?.namespaceURI !== SVG_NS || !CHANGEABLE.has(element.localName)) return null;
  try {
    const bounds = element.getBBox();
    const { x, y, width, height } = bounds;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || width > 20000 || height > 20000) return null;
    if ([x, y, x + width, y + height].some(value => Math.abs(value) > 1000000)) return null;
    return { x, y, width, height };
  } catch { return null; }
}

export function canChangeShape(element) {
  return Boolean(localBounds(element));
}

/** Return the matching picker item; arbitrary polygons have no active item. */
export function shapeKind(element) {
  if (element?.namespaceURI !== SVG_NS) return '';
  if (element.localName === 'rect') return ['rx', 'ry'].some(name => Number.parseFloat(element.getAttribute(name) || '0') > 0) ? 'rounded' : 'rectangle';
  if (['circle', 'ellipse'].includes(element.localName)) return 'ellipse';
  if (element.localName !== 'polygon') return '';
  const bounds = localBounds(element);
  if (!bounds) return '';
  const numbers = (element.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
  if (numbers.length !== 8 && numbers.length !== 10 || numbers.some(value => !Number.isFinite(value))) return '';
  if (numbers.length === 10 && (numbers[0] !== numbers[8] || numbers[1] !== numbers[9])) return '';
  const { x, y, width, height } = bounds;
  const expected = [[x + width / 2, y], [x + width, y + height / 2], [x + width / 2, y + height], [x, y + height / 2]];
  const tolerance = Math.max(width, height, 1) * 1e-6;
  for (let start = 0; start < 4; start++) for (const direction of [1, -1]) {
    if (expected.every((_, index) => {
      const point = expected[(start + direction * index + 4) % 4];
      return Math.abs(numbers[index * 2] - point[0]) <= tolerance && Math.abs(numbers[index * 2 + 1] - point[1]) <= tolerance;
    })) return 'diamond';
  }
  return '';
}

/**
 * Replace a basic shape in an already sanitized editor scene. Retain identity,
 * paint, local references, child metadata and the original transform. Callers
 * update their selection/history using the returned element. No global DOM or
 * screen-coordinate dependency is introduced here.
 */
export function replaceShape(element, kind) {
  if (!SHAPES.has(kind)) throw new Error('请选择列表中的图形。');
  const bounds = localBounds(element);
  if (!bounds || !element.parentNode) throw new Error('这个元素暂时不能更换形状，请选择一个有大小的基本图形。');
  if (shapeKind(element) === kind) return element;
  const { x, y, width, height } = bounds;
  const tag = kind === 'ellipse' ? 'ellipse' : kind === 'diamond' ? 'polygon' : 'rect';
  const replacement = element.ownerDocument.createElementNS(SVG_NS, tag);
  for (const attribute of element.attributes) {
    if (!attribute.namespaceURI && GEOMETRY.has(attribute.name)) continue;
    if (attribute.namespaceURI) replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
    else replacement.setAttribute(attribute.name, attribute.value);
  }
  const geometry = kind === 'ellipse'
    ? { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
    : kind === 'diamond'
      ? { points: `${x + width / 2},${y} ${x + width},${y + height / 2} ${x + width / 2},${y + height} ${x},${y + height / 2}` }
      : { x, y, width, height, ...(kind === 'rounded' ? { rx: Math.min(width, height) * 0.16, ry: Math.min(width, height) * 0.16 } : {}) };
  for (const [name, value] of Object.entries(geometry)) replacement.setAttribute(name, String(value));
  for (const child of element.childNodes) replacement.appendChild(child.cloneNode(true));
  element.parentNode.replaceChild(replacement, element);
  return replacement;
}
