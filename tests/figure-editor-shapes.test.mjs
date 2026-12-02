import assert from 'node:assert/strict';
import test from 'node:test';
import { canChangeShape, shapeKind, replaceShape } from '../public/figure-editor-shapes.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
// A minimal DOM contract double keeps these tests dependency-free. Browser QA
// exercises native getBBox; these tests check coordinate and DOM invariants.
function element(tag, attrs = {}, box = { x: 12, y: 24, width: 80, height: 40 }) {
  const attributes = new Map(Object.entries(attrs).map(([name, value]) => [name, { name, value: String(value), namespaceURI: null }]));
  const node = {
    namespaceURI: SVG_NS, localName: tag, childNodes: [],
    get attributes() { return [...attributes.values()]; },
    getAttribute(name) { return attributes.get(name)?.value ?? null; },
    setAttribute(name, value) { attributes.set(name, { name, value, namespaceURI: null }); },
    setAttributeNS(namespaceURI, name, value) { attributes.set(name, { name, value, namespaceURI }); },
    getBBox() { return box; },
    appendChild(child) { this.childNodes.push(child); },
    ownerDocument: { createElementNS(namespace, name) { const result = element(name, {}, box); result.namespaceURI = namespace; return result; } },
  };
  node.parentNode = {
    children: [node],
    replaceChild(next, previous) {
      assert.equal(this.children[0], previous);
      this.children[0] = next; next.parentNode = this; previous.parentNode = null;
    },
  };
  return node;
}

test('shape changes preserve parent position, transform, style, references and metadata', () => {
  const original = element('rect', {
    id: 'encoder', x: 12, y: 24, width: 80, height: 40,
    transform: 'translate(50 60) rotate(30) scale(2 0.5)',
    fill: 'url(#shared-gradient)', stroke: '#334155', 'stroke-width': '1.5',
    'clip-path': 'url(#clip)', opacity: '0.75', 'vector-effect': 'non-scaling-stroke',
  });
  original.childNodes.push({ cloneNode(deep) { assert.equal(deep, true); return { textContent: 'A scientific annotation' }; } });
  const parent = original.parentNode;
  const replacement = replaceShape(original, 'ellipse');
  assert.equal(replacement.localName, 'ellipse');
  assert.deepEqual(['cx', 'cy', 'rx', 'ry'].map(name => Number(replacement.getAttribute(name))), [52, 44, 40, 20]);
  for (const name of ['id', 'transform', 'fill', 'stroke', 'stroke-width', 'clip-path', 'opacity', 'vector-effect']) assert.equal(replacement.getAttribute(name), original.getAttribute(name), name);
  for (const name of ['x', 'y', 'width', 'height']) assert.equal(replacement.getAttribute(name), null);
  assert.equal(parent.children[0], replacement);
  assert.equal(replacement.childNodes[0].textContent, 'A scientific annotation');
  assert.equal(original.parentNode, null);
});

test('all picker shapes use the same local geometry box without accumulating transforms', () => {
  let current = element('circle', { cx: 52, cy: 44, r: 20, transform: 'matrix(1 0 0 1 7 8)' });
  for (const kind of ['rectangle', 'rounded', 'diamond', 'ellipse', 'rectangle']) {
    current = replaceShape(current, kind);
    assert.equal(shapeKind(current), kind);
    assert.equal(current.getAttribute('transform'), 'matrix(1 0 0 1 7 8)');
    assert.equal(current.getAttribute('r'), null);
  }
  assert.deepEqual(['x', 'y', 'width', 'height'].map(name => Number(current.getAttribute(name))), [12, 24, 80, 40]);
  assert.equal(current.getAttribute('rx'), null);
  assert.equal(current.getAttribute('points'), null);
});

test('unsupported tags, invalid bounds and invalid targets leave the scene untouched', () => {
  for (const name of ['g', 'path', 'line', 'polyline', 'text', 'svg']) {
    const original = element(name), parent = original.parentNode;
    assert.equal(canChangeShape(original), false);
    assert.throws(() => replaceShape(original, 'rectangle'), /不能更换形状/);
    assert.equal(parent.children[0], original);
  }
  for (const box of [
    { x: 0, y: 0, width: 0, height: 2 }, { x: 0, y: 0, width: 2, height: -1 },
    { x: NaN, y: 0, width: 2, height: 2 }, { x: 0, y: Infinity, width: 2, height: 2 },
    { x: 0, y: 0, width: 20001, height: 2 }, { x: 999999, y: 0, width: 2, height: 2 },
  ]) {
    const original = element('rect', {}, box), parent = original.parentNode;
    assert.equal(canChangeShape(original), false);
    assert.throws(() => replaceShape(original, 'diamond'));
    assert.equal(parent.children[0], original);
  }
  const original = element('rect'), parent = original.parentNode;
  assert.throws(() => replaceShape(original, 'script'), /请选择/);
  assert.equal(parent.children[0], original);
  original.getBBox = () => { throw Error('Not rendered'); };
  assert.equal(canChangeShape(original), false);
});

test('same shape is a no-op and arbitrary polygons do not masquerade as diamonds', () => {
  const rounded = element('rect', { rx: '9', ry: '12' });
  assert.equal(replaceShape(rounded, 'rounded'), rounded);
  assert.equal(rounded.getAttribute('rx'), '9');
  assert.equal(shapeKind(element('polygon', { points: '12,24 92,24 92,64 12,64' })), '');
  assert.equal(shapeKind(element('polygon', { points: '52,24 92,44 52,64 12,44' })), 'diamond');
  assert.equal(shapeKind(element('polygon', { points: '52,24 12,44 52,64 92,44 52,24' })), 'diamond');
  assert.equal(shapeKind(element('polygon', { points: '52,24 52,64 92,44 12,44' })), '');
  assert.equal(canChangeShape(null), false);
  assert.equal(shapeKind(null), '');
});
