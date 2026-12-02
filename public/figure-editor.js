import { sanitizeFigureSvg, downloadFigure } from './figure-output.js';
import { editorPanelMarkup } from './figure-editor-panel.js';
import { canChangeShape, shapeKind, replaceShape } from './figure-editor-shapes.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SELECTABLE = new Set(['g', 'svg', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text']);
const HIDDEN_CONTAINERS = new Set(['defs', 'marker', 'clipPath', 'mask', 'linearGradient', 'radialGradient']);
const NUMBER_SOURCE = '[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:[eE][+-]?\\d+)?';
const FIRST_TRANSLATE = new RegExp(`^\\s*translate\\(\\s*(${NUMBER_SOURCE})(?:[\\s,]+(${NUMBER_SOURCE}))?\\s*\\)\\s*`);
let activeEditor = null;

function ensureStylesheet() {
  if (document.getElementById('figure-editor-styles')) return;
  const link = document.createElement('link');
  link.id = 'figure-editor-styles';
  link.rel = 'stylesheet';
  link.href = new URL('./figure-editor.css', import.meta.url).href;
  document.head.append(link);
}

function parseSvg(svg) {
  const xml = new DOMParser().parseFromString(svg, 'image/svg+xml');
  return document.importNode(xml.documentElement, true);
}

function serialize(svg) {
  return sanitizeFigureSvg(new XMLSerializer().serializeToString(svg));
}

function elementPath(element, svg) {
  if (!element || element === svg) return [];
  const result = [];
  let current = element;
  while (current && current !== svg) {
    const parent = current.parentElement;
    if (!parent) return [];
    result.unshift(Array.prototype.indexOf.call(parent.children, current));
    current = parent;
  }
  return current === svg ? result : [];
}

function elementAtPath(svg, path) {
  let element = svg;
  for (const index of path || []) element = element?.children[index];
  return element === svg ? null : element || null;
}

function translationOf(element) {
  const transform = element.getAttribute('transform') || '';
  const first = FIRST_TRANSLATE.exec(transform);
  return first ? { x: Number(first[1]), y: Number(first[2] || 0), base: transform.slice(first[0].length) } : { x: 0, y: 0, base: transform };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function setTranslation(element, x, y, base) {
  // Replace a single leading translation rather than nesting drag wrappers or
  // appending another transform every time the pointer moves.
  const transform = `${x || y ? `translate(${round(x)} ${round(y)}) ` : ''}${base || ''}`.trim();
  if (transform) element.setAttribute('transform', transform);
  else element.removeAttribute('transform');
}

function plainLabel(element) {
  if (element.localName === 'text') return (textLines(element).map(line => line.text).join(' / ').trim() || '空文字').slice(0, 36);
  const names = { g: '图形组', svg: '嵌套画布', path: '路径', rect: '矩形', circle: '圆形', ellipse: '椭圆', line: '直线', polyline: '折线', polygon: '多边形' };
  return `${names[element.localName] || element.localName}${element.id ? ` · ${element.id}` : ''}`;
}

/** Identify nested tspan line breaks and carry inherited span styles forward. */
function textLines(text) {
  const lines = [];
  let current = null;
  const inheritedNames = new Set(['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'alignment-baseline', 'letter-spacing', 'word-spacing']);
  function visit(child, inherited = new Map()) {
    if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      if (!child.textContent.trim() && !child.textContent.includes('\u00a0')) return;
      if (!current) { current = { text: '', template: null }; lines.push(current); }
      current.text += child.textContent;
    } else if (child.nodeType === Node.ELEMENT_NODE && child.localName === 'tspan') {
      const styles = new Map(inherited);
      for (const attribute of child.attributes) if (inheritedNames.has(attribute.name)) styles.set(attribute.name, attribute.value);
      const template = document.createElementNS(SVG_NS, 'tspan');
      for (const [name, value] of styles) template.setAttribute(name, value);
      for (const attribute of child.attributes) template.setAttribute(attribute.name, attribute.value);
      const explicitBreak = child.hasAttribute('x') || child.hasAttribute('y') || Number.parseFloat(child.getAttribute('dy') || '0') !== 0;
      if (!current || (explicitBreak && current.text.length)) {
        current = { text: '', template };
        lines.push(current);
      } else if (!current.text.length) {
        // An outer positioning tspan can wrap a styled inner first line. Keep
        // its baseline position without copying it onto subsequent dy lines.
        for (const name of ['x', 'y', 'dx', 'dy']) {
          if (!template.hasAttribute(name) && current.template?.hasAttribute(name)) template.setAttribute(name, current.template.getAttribute(name));
        }
        current.template = template;
      }
      for (const nested of child.childNodes) visit(nested, styles);
    }
  }
  for (const child of text.childNodes) visit(child);
  return lines.length ? lines : [{ text: '', template: null }];
}

function replaceTextLines(text, value, fontSize) {
  const originals = textLines(text);
  const originalFirst = originals[0]?.template;
  const anchor = text.getAttribute('x') || originalFirst?.getAttribute('x') || '0';
  const nodes = String(value).replace(/\r\n?/g, '\n').split('\n').map((line, index) => {
    const template = originals[index]?.template;
    const span = template ? template.cloneNode(false) : document.createElementNS(SVG_NS, 'tspan');
    // Existing y/dy and style attributes survive on corresponding lines. New
    // lines use the original text anchor and a consistent baseline spacing.
    if (!span.hasAttribute('x')) span.setAttribute('x', anchor);
    if (!template) {
      if (index === 0 && originalFirst?.hasAttribute('y')) span.setAttribute('y', originalFirst.getAttribute('y'));
      else span.setAttribute('dy', index === 0 ? '0' : String(round(fontSize * 1.4)));
    }
    span.append(document.createTextNode(line || '\u00a0'));
    return span;
  });
  text.replaceChildren(...nodes);
}

function chromeMarkup() {
  return `<dialog class="fe-dialog" aria-labelledby="fe-title"><header class="fe-header"><div><h2 id="fe-title">编辑论文插图</h2><p>选中图形或文字，在右侧点选颜色、形状与样式</p></div><div class="fe-header-actions"><button type="button" data-fe="cancel">取消</button><button type="button" class="fe-primary" data-fe="save">保存修改</button></div></header><div class="fe-toolbar"><div class="fe-tool-group"><button type="button" data-fe="undo" title="撤销 Ctrl / ⌘ + Z" disabled>↶ 撤销</button><button type="button" data-fe="redo" title="重做 Ctrl / ⌘ + Shift + Z" disabled>↷ 重做</button><span class="fe-divider"></span><button type="button" data-fe="duplicate" disabled>复制</button><button type="button" data-fe="delete" disabled>删除</button></div><div class="fe-tool-group"><button type="button" data-fe="zoom-out" aria-label="缩小画布">−</button><output data-fe="zoom-label">100%</output><button type="button" data-fe="zoom-in" aria-label="放大画布">+</button><button type="button" data-fe="fit">适配画布</button><span class="fe-divider"></span><button type="button" data-fe="export-pptx">导出可编辑 PPT</button><button type="button" data-fe="export-svg">导出 SVG</button><button type="button" data-fe="export-png">导出 PNG</button></div></div><div class="fe-body"><aside class="fe-layers"><div class="fe-panel-heading"><h3>图层</h3><span data-fe="layer-count"></span></div><p class="fe-panel-note">选择组可整体移动；Alt + 点击选择组内元素。</p><div class="fe-layer-list" data-fe="layers" role="tree" aria-label="插图图层"></div></aside><section class="fe-viewport" data-fe="viewport" aria-label="插图编辑画布" tabindex="0"><div class="fe-center" data-fe="center"><div class="fe-artboard" data-fe="artboard"></div></div><div class="fe-empty-hint" data-fe="empty-hint">点击图形或文字开始编辑</div></section>${editorPanelMarkup()}</div><footer class="fe-footer"><span data-fe="status" role="status" aria-live="polite">所有修改仅在保存后应用到对话中的插图。</span><span class="fe-shortcuts">Esc 取消 · Ctrl / ⌘ + Z 撤销</span></footer><div class="fe-selection" data-fe="selection-box" hidden aria-hidden="true"><span data-fe="selection-label"></span></div></dialog>`;
}

/** Open an isolated editing session; cancel never changes the source figure. */
export function openFigureEditor({ svg, onSave, onClose } = {}) {
  const original = sanitizeFigureSvg(svg);
  ensureStylesheet();
  activeEditor?.close();
  const root = document.createElement('div');
  root.id = 'figure-editor-root';
  root.innerHTML = chromeMarkup(); // This string contains only fixed editor UI.
  document.body.append(root);
  const get = name => root.querySelector(`[data-fe="${name}"]`);
  const dialog = root.querySelector('dialog');
  const viewport = get('viewport');
  const artboard = get('artboard');
  const fields = get('fields');
  const form = get('properties');
  const input = name => form.elements.namedItem(name);
  let scene = null;
  let selected = null;
  let drag = null;
  let zoom = 1;
  let dimensions = [800, 500];
  let history = [{ svg: original, selected: [] }];
  let cursor = 0;
  let closed = false;
  let saving = false;
  let copyNumber = 0;
  let paintTarget = 'fill';
  let resizeObserver = null;
  const previousFocus = document.activeElement;
  const events = new AbortController();
  const layerElements = new WeakMap();
  const listen = (target, type, handler, options = {}) => target.addEventListener(type, handler, { ...options, signal: events.signal });

  function status(message, error = false) {
    get('status').textContent = message;
    get('status').classList.toggle('fe-error', error);
  }

  function eligible(element) {
    if (!element || element === scene || !SELECTABLE.has(element.localName)) return false;
    let ancestor = element;
    while (ancestor && ancestor !== scene) {
      if (HIDDEN_CONTAINERS.has(ancestor.localName)) return false;
      ancestor = ancestor.parentElement;
    }
    return ancestor === scene;
  }

  function refreshHistory() {
    get('undo').disabled = cursor === 0;
    get('redo').disabled = cursor >= history.length - 1;
  }

  function refreshSelectionBox() {
    const box = get('selection-box');
    if (!selected?.isConnected || !dialog.open) { box.hidden = true; return; }
    const rect = selected.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    // Clip the editor overlay to the viewport without adding any SVG nodes.
    const left = Math.max(rect.left, bounds.left);
    const top = Math.max(rect.top, bounds.top);
    const right = Math.min(rect.right, bounds.right);
    const bottom = Math.min(rect.bottom, bounds.bottom);
    if (right < left || bottom < top) { box.hidden = true; return; }
    box.hidden = false;
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${Math.max(2, right - left)}px`, height: `${Math.max(2, bottom - top)}px` });
    get('selection-label').textContent = selected.localName === 'g' ? '图形组' : selected.localName === 'text' ? '文字' : '图形';
  }

  function renderLayers() {
    const list = get('layers');
    const fragment = document.createDocumentFragment();
    let count = 0;
    function visit(parent, depth) {
      for (const element of parent.children) {
        if (HIDDEN_CONTAINERS.has(element.localName)) continue;
        if (eligible(element)) {
          count++;
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'fe-layer';
          button.setAttribute('role', 'treeitem');
          button.setAttribute('aria-level', String(depth + 1));
          button.setAttribute('aria-selected', String(element === selected));
          button.style.paddingLeft = `${12 + Math.min(depth, 12) * 13}px`;
          const icon = document.createElement('span');
          icon.className = 'fe-layer-icon';
          icon.textContent = element.localName === 'g' || element.localName === 'svg' ? '▣' : element.localName === 'text' ? 'T' : '◇';
          const label = document.createElement('span');
          label.textContent = plainLabel(element);
          button.append(icon, label);
          layerElements.set(button, element);
          fragment.append(button);
        }
        if (element.localName !== 'text') visit(element, depth + 1);
      }
    }
    visit(scene, 0);
    list.replaceChildren(fragment);
    get('layer-count').textContent = String(count);
  }

  function styleTargets(element, attribute) {
    if (!element) return [];
    if (element.localName === 'text') return attribute === 'stroke' ? [] : [element, ...element.querySelectorAll('tspan')];
    if (['g', 'svg'].includes(element.localName)) {
      return [...element.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon')].filter(child => eligible(child)
        && (attribute !== 'fill' || !['line', 'polyline'].includes(child.localName) && !(child.localName === 'path' && getComputedStyle(child).fill === 'none')));
    }
    return attribute === 'fill' && ['line', 'polyline'].includes(element.localName) ? [] : [element];
  }

  function paintState(attribute) {
    const targets = styleTargets(selected, attribute);
    const values = [...new Set(targets.map(target => getComputedStyle(target).getPropertyValue(attribute)))];
    return { targets, value: values.length === 1 ? values[0] : '', mixed: values.length > 1 };
  }

  function asHex(value) {
    const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(value);
    if (rgb) return '#' + rgb.slice(1).map(number => Math.min(255, Number(number)).toString(16).padStart(2, '0')).join('');
    return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '';
  }

  function updatePalette() {
    const state = paintState(paintTarget), hex = asHex(state.value);
    get('palette-title').textContent = paintTarget === 'stroke' ? '选择边框颜色' : selected?.localName === 'text' ? '选择文字颜色' : '选择图形颜色';
    for (const button of form.querySelectorAll('[data-fe-color]')) button.setAttribute('aria-pressed', String(button.dataset.feColor === (state.value === 'none' ? 'none' : hex)));
    if (hex) input('customColor').value = hex;
  }

  function updateProperties() {
    const enabled = Boolean(selected?.isConnected);
    fields.disabled = !enabled;
    fields.hidden = !enabled;
    get('properties-empty').hidden = enabled;
    get('duplicate').disabled = !enabled;
    get('delete').disabled = !enabled;
    get('parent').disabled = !enabled || !eligible(selected.parentElement);
    get('text-field').hidden = !enabled || selected.localName !== 'text';
    get('group-note').hidden = !enabled || !['g', 'svg'].includes(selected.localName);
    get('empty-hint').hidden = enabled;
    get('selection-name').textContent = enabled ? selected.localName === 'text' ? plainLabel(selected) : plainLabel(selected).split(' · ')[0] : '尚未选择元素';
    if (!enabled) { form.reset(); return; }
    const text = selected.localName === 'text';
    get('fill-label').textContent = text ? '文字颜色' : '图形颜色';
    get('shape-section').hidden = !canChangeShape(selected);
    const kind = shapeKind(selected);
    for (const button of form.querySelectorAll('[data-fe-shape]')) button.setAttribute('aria-pressed', String(button.dataset.feShape === kind));
    for (const button of form.querySelectorAll('[data-fe-paint]')) {
      const state = paintState(button.dataset.fePaint), preview = button.querySelector('.fe-color-preview');
      button.disabled = !state.targets.length;
      preview.classList.toggle('fe-no-color', state.value === 'none');
      preview.classList.toggle('fe-mixed-color', state.mixed || !asHex(state.value) && state.value !== 'none');
      preview.style.backgroundColor = asHex(state.value) || '';
      button.title = state.mixed ? '包含多种颜色' : state.value.includes('url(') ? '当前为渐变色' : state.value === 'none' ? '当前无颜色' : '点击选择颜色';
    }
    const borders = styleTargets(selected, 'stroke');
    get('border-section').hidden = !borders.length;
    const widths = [...new Set(borders.map(target => Number.parseFloat(getComputedStyle(target).strokeWidth)))];
    const dashes = [...new Set(borders.map(target => getComputedStyle(target).strokeDasharray.replace(/px/g, '').replace(/,\s*/g, ' ')))];
    for (const button of form.querySelectorAll('[data-fe-width]')) button.setAttribute('aria-pressed', String(widths.length === 1 && widths[0] === Number(button.dataset.feWidth)));
    for (const button of form.querySelectorAll('[data-fe-dash]')) button.setAttribute('aria-pressed', String(dashes.length === 1 && dashes[0] === button.dataset.feDash));
    const offset = translationOf(selected);
    input('offsetX').value = round(offset.x);
    input('offsetY').value = round(offset.y);
    const computed = getComputedStyle(selected);
    input('fontSize').value = round(Number.parseFloat(computed.fontSize) || 16);
    input('text').value = text ? textLines(selected).map(line => line.text.replace(/\u00a0/g, '')).join('\n') : '';
    for (const button of form.querySelectorAll('[data-fe-format]')) {
      const values = styleTargets(selected, 'fill').map(target => getComputedStyle(target));
      button.setAttribute('aria-pressed', String(text && values.every(style => button.dataset.feFormat === 'bold' ? Number.parseFloat(style.fontWeight) >= 600 || style.fontWeight === 'bold' : style.fontStyle === 'italic')));
    }
    const transparency = Math.round((1 - Number(computed.opacity)) * 100);
    input('transparency').value = transparency;
    get('transparency-value').textContent = transparency + '%';
    updatePalette();
  }

  function select(element) {
    flushProperties();
    selected = eligible(element) ? element : null;
    history[cursor].selected = elementPath(selected, scene);
    get('palette').hidden = true;
    for (const button of form.querySelectorAll('[data-fe-paint]')) button.setAttribute('aria-expanded', 'false');
    updateProperties();
    renderLayers();
    refreshSelectionBox();
  }

  function setZoom(value) {
    zoom = Math.max(0.01, Math.min(4, value));
    artboard.style.width = `${dimensions[0] * zoom}px`;
    artboard.style.height = `${dimensions[1] * zoom}px`;
    get('center').style.width = `${Math.max(viewport.clientWidth, dimensions[0] * zoom + 80)}px`;
    get('center').style.height = `${Math.max(viewport.clientHeight, dimensions[1] * zoom + 80)}px`;
    get('zoom-label').textContent = `${Math.round(zoom * 100)}%`;
    refreshSelectionBox();
  }

  function fit() {
    setZoom(Math.min((viewport.clientWidth - 80) / dimensions[0], (viewport.clientHeight - 80) / dimensions[1], 2));
    viewport.scrollTo({ left: 0, top: 0 });
  }

  function load(markup, path = []) {
    scene = parseSvg(markup);
    dimensions = scene.getAttribute('viewBox').split(/[\s,]+/).slice(2).map(Number);
    artboard.replaceChildren(scene);
    selected = elementAtPath(scene, path);
    if (!eligible(selected)) selected = null;
    updateProperties();
    renderLayers();
    setZoom(zoom);
    refreshHistory();
  }

  function commit(message) {
    const markup = serialize(scene);
    if (markup === history[cursor].svg) return;
    history = history.slice(0, cursor + 1);
    history.push({ svg: markup, selected: elementPath(selected, scene) });
    if (history.length > 51) history.shift();
    cursor = history.length - 1;
    refreshHistory();
    renderLayers();
    refreshSelectionBox();
    status(message || '修改已记录，可撤销。');
  }

  function undo() {
    flushProperties();
    if (cursor === 0 || drag) return;
    cursor--;
    load(history[cursor].svg, history[cursor].selected);
    status('已撤销上一步修改。');
  }

  function redo() {
    flushProperties();
    if (cursor >= history.length - 1 || drag) return;
    cursor++;
    load(history[cursor].svg, history[cursor].selected);
    status('已重做修改。');
  }

  function canvasPoint(event, parent) {
    const matrix = parent.getScreenCTM();
    if (!matrix) throw new Error('无法获取图形坐标，请重新选择元素。');
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('该图形的缩放为零，无法拖动。');
    return point;
  }

  function hitElement(target) {
    let element = target;
    while (element && element !== scene) {
      if (eligible(element)) return element;
      element = element.parentElement;
    }
    return null;
  }

  function startDrag(event) {
    if (event.button !== 0 || saving) return;
    const target = hitElement(event.target);
    if (!target) { if (event.target === scene || event.target === artboard) select(null); return; }
    event.preventDefault();
    const keepGroup = selected && ['g', 'svg'].includes(selected.localName) && selected.contains(target) && !event.altKey;
    if (!keepGroup) select(target);
    try {
      const point = canvasPoint(event, selected.parentElement);
      const offset = translationOf(selected);
      drag = { pointerId: event.pointerId, start: point, offset, parent: selected.parentElement, element: selected, moved: false };
      scene.setPointerCapture(event.pointerId);
      viewport.classList.add('fe-dragging');
    } catch (error) { status(error.message, true); }
  }

  function moveDrag(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    try {
      const point = canvasPoint(event, drag.parent);
      const dx = point.x - drag.start.x;
      const dy = point.y - drag.start.y;
      if (!drag.moved && Math.abs(dx * zoom) + Math.abs(dy * zoom) < 1) return;
      const x = Math.max(-999999, Math.min(999999, drag.offset.x + dx));
      const y = Math.max(-999999, Math.min(999999, drag.offset.y + dy));
      setTranslation(drag.element, x, y, drag.offset.base);
      drag.moved = true;
      input('offsetX').value = round(x);
      input('offsetY').value = round(y);
      refreshSelectionBox();
    } catch (error) { finishDrag(); status(error.message, true); }
  }

  function finishDrag() {
    if (!drag) return;
    const moved = drag.moved;
    try { if (scene.hasPointerCapture(drag.pointerId)) scene.releasePointerCapture(drag.pointerId); } catch { /* A pointer can already be released by the browser. */ }
    drag = null;
    viewport.classList.remove('fe-dragging');
    if (moved) commit('位置已更新。');
  }


  function changeStyle(attribute, value, { preview = false } = {}) {
    if (!selected || saving) return;
    const targets = attribute === 'opacity' ? [selected] : styleTargets(selected, attribute.startsWith('stroke') ? 'stroke' : 'fill');
    for (const target of targets) {
      target.setAttribute(attribute, value);
      if (attribute.startsWith('stroke') && value !== 'none') {
        if (attribute !== 'stroke' && getComputedStyle(target).stroke === 'none') target.setAttribute('stroke', '#64748b');
        if (attribute !== 'stroke-width' && Number.parseFloat(getComputedStyle(target).strokeWidth) === 0) target.setAttribute('stroke-width', '2');
      }
    }
    refreshSelectionBox();
    if (!preview) { commit('外观已更新，可撤销。'); updateProperties(); }
  }

  function applyText(preview = false) {
    if (!selected || saving || selected.localName !== 'text') return true;
    const content = input('text').value;
    const previous = textLines(selected).map(line => line.text.replace(/\u00a0/g, '')).join('\n');
    if (content === previous) return true;
    if (content.length > 20000 || content.split('\n').length > 200) {
      status('文字过长，请保持在 200 行、20000 字符以内。', true);
      return false;
    }
    replaceTextLines(selected, content, Number.parseFloat(getComputedStyle(selected).fontSize) || 16);
    if (!preview) commit('文字已更新。');
    refreshSelectionBox();
    return true;
  }

  function flushProperties() {
    if (!selected || saving) return true;
    if (!applyText()) return false;
    commit();
    return true;
  }

  function setPosition(preview = false) {
    if (!selected || saving) return;
    const x = Number(input('offsetX').value), y = Number(input('offsetY').value);
    if (!input('offsetX').value.trim() || !input('offsetY').value.trim() || ![x, y].every(value => Number.isFinite(value) && Math.abs(value) < 1000000)) { if (!preview) { status('位置需要是有效数字。', true); updateProperties(); } return; }
    setTranslation(selected, x, y, translationOf(selected).base);
    refreshSelectionBox();
    if (!preview) { commit('位置已更新。'); updateProperties(); }
  }

  function nudge(direction, step = 1) {
    if (!selected || saving) return;
    const offset = translationOf(selected);
    const x = Math.max(-999999, Math.min(999999, offset.x + (direction === 'right' ? step : direction === 'left' ? -step : 0)));
    const y = Math.max(-999999, Math.min(999999, offset.y + (direction === 'down' ? step : direction === 'up' ? -step : 0)));
    setTranslation(selected, x, y, offset.base);
    commit('位置已更新。');
    updateProperties();
  }

  function setFontSize(value, preview = false) {
    if (!selected || selected.localName !== 'text' || saving) return;
    if (!Number.isFinite(value) || value < 1 || value > 1000) { if (!preview) { status('字号需在 1–1000 之间。', true); updateProperties(); } return; }
    changeStyle('font-size', String(value), { preview });
  }

  function applyPaint(value, preview = false) {
    if (value !== 'none' && !/^#[0-9a-f]{6}$/i.test(value)) return;
    changeStyle(paintTarget, value, { preview });
  }

  function duplicate() {
    if (!selected || saving) return;
    if (!flushProperties()) return;
    const copy = selected.cloneNode(true);
    const replacements = new Map();
    for (const element of [copy, ...copy.querySelectorAll('[id]')]) {
      if (!element.id) continue;
      const old = element.id;
      let next;
      do { next = `${old.slice(0, 100)}-copy-${++copyNumber}`; } while (scene.querySelector(`[id="${CSS.escape(next)}"]`));
      element.id = next;
      replacements.set(old, next);
    }
    for (const element of [copy, ...copy.querySelectorAll('*')]) {
      for (const attribute of element.attributes) {
        const match = /^url\(#([^)]*)\)$/.exec(attribute.value);
        if (match && replacements.has(match[1])) element.setAttribute(attribute.name, `url(#${replacements.get(match[1])})`);
      }
    }
    const offset = translationOf(copy);
    setTranslation(copy, Math.min(999999, offset.x + 20), Math.min(999999, offset.y + 20), offset.base);
    selected.after(copy);
    select(copy);
    commit('已复制元素，并向右下移动 20 个单位。');
  }

  function removeSelected() {
    if (!selected || saving) return;
    const count = scene.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text').length;
    const removing = (selected.matches('path,rect,circle,ellipse,line,polyline,polygon,text') ? 1 : 0) + selected.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text').length;
    if (removing >= count) { status('请至少保留一个图形或文字元素。', true); return; }
    selected.remove();
    select(null);
    commit('已删除选中元素。');
  }

  function close(notify = true) {
    if (closed) return;
    closed = true;
    drag = null;
    resizeObserver?.disconnect();
    events.abort();
    dialog.close();
    root.remove();
    if (activeEditor === controller) activeEditor = null;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    if (notify && typeof onClose === 'function') onClose();
  }

  async function save() {
    if (saving) return;
    finishDrag();
    if (!flushProperties()) return;
    try {
      saving = true;
      get('save').disabled = true;
      const result = serialize(scene);
      if (typeof onSave === 'function') await onSave(result);
      close(false);
    } catch (error) { status(error.message || '保存失败，请重试。', true); }
    finally { saving = false; if (!closed) get('save').disabled = false; }
  }

  async function exportCurrent(format) {
    if (!flushProperties()) return;
    try { await downloadFigure(serialize(scene), format, '研迹-论文插图-已编辑'); status(`已导出 ${format.toUpperCase()}。`); }
    catch (error) { status(error.message || '导出失败，请重试。', true); }
  }

  const actions = { cancel: () => close(), save, undo, redo, duplicate, delete: removeSelected, parent: () => select(selected?.parentElement), fit, 'zoom-in': () => setZoom(zoom * 1.2), 'zoom-out': () => setZoom(zoom / 1.2), 'export-pptx': () => exportCurrent('pptx'), 'export-svg': () => exportCurrent('svg'), 'export-png': () => exportCurrent('png') };
  for (const [name, action] of Object.entries(actions)) listen(get(name), 'click', action);
  listen(get('layers'), 'click', event => {
    const button = event.target.closest('.fe-layer');
    if (button && get('layers').contains(button)) select(layerElements.get(button));
  });
  listen(form, 'submit', event => { event.preventDefault(); document.activeElement?.blur(); flushProperties(); });
  listen(form, 'click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || !selected || saving) return;
    if (!flushProperties()) return;
    try {
      if (button.dataset.fePaint) {
        const open = get('palette').hidden || paintTarget !== button.dataset.fePaint;
        paintTarget = button.dataset.fePaint;
        get('palette').hidden = !open;
        for (const control of form.querySelectorAll('[data-fe-paint]')) control.setAttribute('aria-expanded', String(open && control === button));
        updatePalette();
      } else if (button.dataset.feColor) applyPaint(button.dataset.feColor);
      else if (button.dataset.feShape) {
        selected = replaceShape(selected, button.dataset.feShape);
        updateProperties();
        commit('形状已更新。');
      } else if (button.dataset.feWidth) changeStyle('stroke-width', button.dataset.feWidth);
      else if (button.dataset.feDash) changeStyle('stroke-dasharray', button.dataset.feDash);
      else if (button.dataset.feNudge) nudge(button.dataset.feNudge, event.shiftKey ? 10 : 1);
      else if (button.dataset.feFontStep) setFontSize(Math.max(1, Math.min(1000, Number(input('fontSize').value) + Number(button.dataset.feFontStep))));
      else if (button.dataset.feFormat) {
        const active = button.getAttribute('aria-pressed') === 'true';
        changeStyle(button.dataset.feFormat === 'bold' ? 'font-weight' : 'font-style', button.dataset.feFormat === 'bold' ? active ? 'normal' : 'bold' : active ? 'normal' : 'italic');
      }
    } catch (error) { status(error.message || '这次修改未能完成，请重新选择图形。', true); }
  });
  listen(input('customColor'), 'input', event => applyPaint(event.target.value, true));
  listen(input('customColor'), 'change', () => { flushProperties(); updateProperties(); });
  listen(input('transparency'), 'input', event => {
    const value = Number(event.target.value);
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    changeStyle('opacity', String(1 - value / 100), { preview: true });
    get('transparency-value').textContent = value + '%';
  });
  listen(input('transparency'), 'change', () => { flushProperties(); updateProperties(); });
  listen(input('text'), 'input', () => applyText(true));
  listen(input('text'), 'change', () => flushProperties());
  listen(input('fontSize'), 'input', event => setFontSize(Number(event.target.value), true));
  listen(input('fontSize'), 'change', event => setFontSize(Number(event.target.value)));
  for (const name of ['offsetX', 'offsetY']) {
    listen(input(name), 'input', () => setPosition(true));
    listen(input(name), 'change', () => setPosition());
  }
  listen(artboard, 'pointerdown', startDrag);
  listen(dialog, 'pointermove', moveDrag);
  listen(dialog, 'pointerup', finishDrag);
  listen(dialog, 'pointercancel', finishDrag);
  listen(artboard, 'dblclick', event => {
    const target = hitElement(event.target);
    if (!target) return;
    select(target);
    if (selected.localName === 'text') { input('text').focus(); input('text').select(); }
  });
  listen(viewport, 'scroll', refreshSelectionBox, { passive: true });
  listen(window, 'resize', refreshSelectionBox);
  listen(dialog, 'cancel', event => { event.preventDefault(); close(); });
  listen(dialog, 'keydown', event => {
    const editing = event.target.matches('input,textarea,select,[contenteditable="true"]');
    const modifier = event.ctrlKey || event.metaKey;
    if (!editing && modifier && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
    else if (!editing && modifier && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); }
    else if (!editing && modifier && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicate(); }
    else if (!editing && ['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); removeSelected(); }
    else if (!editing && !form.contains(event.target) && selected && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const offset = translationOf(selected);
      const step = event.shiftKey ? 10 : 1;
      const x = Math.max(-999999, Math.min(999999, offset.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0)));
      const y = Math.max(-999999, Math.min(999999, offset.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0)));
      setTranslation(selected, x, y, offset.base);
      updateProperties();
      commit('已微调元素位置。');
    }
  });
  const controller = { close: () => close(), getSvg: () => serialize(scene) };
  activeEditor = controller;
  load(original);
  dialog.showModal();
  resizeObserver = new ResizeObserver(() => { setZoom(zoom); refreshSelectionBox(); });
  resizeObserver.observe(viewport);
  requestAnimationFrame(() => { if (!closed) fit(); });
  return controller;
}
