import { blockId, thesisBrokenText, thesisNodeText } from './thesis-document.js';

const edge = 12;
const launcherSize = 48;
const panelLayouts = new WeakMap();

function fit(value, size, available) {
  const inset = Math.min(edge, Math.max(0, (available - size) / 2));
  return Math.max(inset, Math.min(value, available - size - inset));
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function panelReveal(left, top, width, height) {
  const x = launcherSize / 2 - left, y = launcherSize / 2 - top;
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + 36;
  return [
    { clipPath:`circle(${launcherSize / 2}px at ${x}px ${y}px)`, opacity:0.35 },
    { clipPath:`circle(${radius}px at ${x}px ${y}px)`, opacity:1 }
  ];
}

export function prepareThesisFloatCollapse(layer) {
  const panel = layer.querySelector('[data-thesis-float-panel]');
  if (!panel || reducedMotion()) return;
  const { offsetLeft:left, offsetTop:top, offsetWidth:width, offsetHeight:height } = panel;
  const header = panel.querySelector('.thesis-float-header')?.offsetHeight || 0;
  return () => {
    if (layer.dataset.chatStage !== 'launcher') return;
    const surface = document.createElement('div');
    surface.className = 'thesis-float-collapse';
    surface.inert = true;
    surface.setAttribute('aria-hidden', 'true');
    Object.assign(surface.style, { left:`${left}px`, top:`${top}px`, width:`${width}px`, height:`${height}px` });
    surface.style.setProperty('--tw-float-collapse-header', `${header}px`);
    layer.append(surface);
    const remove = () => surface.remove();
    surface.animate(panelReveal(left,top,width,height).reverse(), { duration:155, easing:'ease-in' }).finished.then(remove,remove);
  };
}

export function layoutThesisFloat(layer, state) {
  const workspace = layer.parentElement;
  if (workspace.dataset.thesisChatLayout !== 'floating') {
    panelLayouts.get(layer)?.animation?.cancel();
    panelLayouts.delete(layer);
    layer.style.removeProperty('left');
    layer.style.removeProperty('right');
    layer.style.removeProperty('top');
    layer.style.removeProperty('bottom');
    return;
  }
  const { clientWidth: width, clientHeight: height } = workspace;
  if (!width || !height) return;
  if (state.position) {
    const { x, y } = state.position;
    layer.style.left = `${fit(x, launcherSize, width)}px`;
    layer.style.top = `${fit(y, launcherSize, height)}px`;
    layer.style.right = layer.style.bottom = 'auto';
  }
  const stage = layer.dataset.chatStage;
  const panel = layer.querySelector('[data-thesis-float-panel]');
  const previous = panelLayouts.get(layer);
  if (!panel) {
    previous?.animation?.cancel();
    panelLayouts.set(layer, { stage });
    return;
  }
  if (previous?.panel === panel && previous.stage === stage && previous.animation?.playState === 'running') return;
  previous?.animation?.cancel();
  const panelWidth = Math.max(0, Math.min(440, width - 2 * edge));
  layer.style.setProperty('--thesis-float-panel-width', `${panelWidth}px`);
  layer.style.setProperty('--thesis-float-panel-height', `${Math.min(410, Math.max(0, height - 2 * edge))}px`);
  const panelHeight = panel.offsetHeight;
  const x = layer.offsetLeft, y = layer.offsetTop;
  const centerX = x + launcherSize / 2, centerY = y + launcherSize / 2;
  const left = fit(state.panelAnchor ? centerX - panelWidth * state.panelAnchor.x : x + launcherSize - panelWidth, panelWidth, width) - x;
  const top = fit(state.panelAnchor ? centerY - panelHeight * state.panelAnchor.y : y + launcherSize - panelHeight, panelHeight, height) - y;
  layer.style.setProperty('--thesis-float-panel-x', `${left}px`);
  layer.style.setProperty('--thesis-float-panel-y', `${top}px`);
  const layout = { panel, stage, height:panelHeight, top };
  panelLayouts.set(layer, layout);
  if (previous?.stage === 'launcher' && !reducedMotion()) {
    layout.animation = panel.animate(panelReveal(left,top,panelWidth,panelHeight), { duration:175, easing:'ease-out' });
  } else if (previous?.panel === panel && previous.stage === 'composer' && stage === 'history'
      && previous.height !== panelHeight && !reducedMotion()) {
    layout.animation = panel.animate([
      { top:`${previous.top}px`, height:`${previous.height}px` },
      { top:`${top}px`, height:`${panelHeight}px` }
    ], { duration:180, easing:'ease-out' });
  }
  if (layout.animation) {
    layout.animation.finished.then(() => layoutThesisFloat(layer, state), () => {});
  }
}

export function mountThesisFloat(layer, state) {
  let drag, suppressClick = false;
  const listeners = new AbortController();
  const options = { signal:listeners.signal };
  layer.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (layer.parentElement.dataset.thesisChatLayout !== 'floating') return;
    const launcher = event.target.closest('[data-thesis-float-launcher]');
    const title = event.target.closest('.thesis-float-header [data-thesis-action="show-chat-history"]');
    const handle = launcher || title || (!event.target.closest('button') && event.target.closest('.thesis-float-header'));
    if (!handle || event.button !== 0 || !event.isPrimary) return;
    panelLayouts.get(layer)?.animation?.cancel();
    const panel = handle.closest('[data-thesis-float-panel]');
    const panelAnchor = panel ? {
      x:(launcherSize / 2 - panel.offsetLeft) / panel.offsetWidth,
      y:(launcherSize / 2 - panel.offsetTop) / panel.offsetHeight,
    } : null;
    drag = { id:event.pointerId, startX:event.clientX, startY:event.clientY, x:layer.offsetLeft, y:layer.offsetTop, panelAnchor };
    handle.setPointerCapture(event.pointerId);
  }, options);
  layer.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!suppressClick && Math.hypot(dx, dy) < 5) return;
    suppressClick = true;
    layer.setAttribute('data-dragging', '');
    state.panelAnchor = drag.panelAnchor;
    state.position = { x:drag.x + dx, y:drag.y + dy };
    layoutThesisFloat(layer, state);
    state.position = { x:layer.offsetLeft, y:layer.offsetTop };
  }, options);
  const end = event => {
    if (event.pointerId !== drag?.id) return;
    drag = null;
    layer.removeAttribute('data-dragging');
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) layer.addEventListener(type, end, options);
  layer.addEventListener('click', event => {
    if (suppressClick && event.detail) {
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    }
  }, { ...options, capture:true });
  const observer = new ResizeObserver(() => layoutThesisFloat(layer, state));
  observer.observe(layer.parentElement);
  let observedPanel;
  const observePanel = () => {
    const panel = layer.querySelector('[data-thesis-float-panel]');
    if (panel === observedPanel) return;
    if (observedPanel) observer.unobserve(observedPanel);
    if (panel) observer.observe(panel);
    observedPanel = panel;
  };
  const children = new MutationObserver(observePanel);
  children.observe(layer, { childList:true });
  observePanel();
  layoutThesisFloat(layer, state);
  return () => {
    listeners.abort();
    children.disconnect();
    observer.disconnect();
    panelLayouts.get(layer)?.animation?.cancel();
    panelLayouts.delete(layer);
    layer.removeAttribute('data-dragging');
  };
}

// Keep the action next to the visible part of the selection as the paper scrolls or zooms.
export function mountSelectionRequest(workspace) {
  const button = workspace.querySelector('[data-thesis-selection-request]');
  const area = workspace.querySelector('.thesis-paper-scroll');
  const content = workspace.querySelector('[data-thesis-editor]');
  let frame, selecting = false;
  function place() {
    const selection = document.getSelection();
    if (!selecting || !selection?.rangeCount || selection.isCollapsed || !content.contains(selection.anchorNode)
        || !content.contains(selection.focusNode) || workspace.querySelector('form:focus-within')) {
      button.hidden = true;
      return;
    }
    const clip = area.getBoundingClientRect();
    const rect = Array.from(selection.getRangeAt(0).getClientRects()).findLast(r =>
      r.width && r.height && r.bottom > clip.top && r.top < clip.bottom && r.right > clip.left && r.left < clip.right);
    if (!rect || !selection.toString().trim()) { button.hidden = true; return; }
    button.hidden = false;
    const root = workspace.getBoundingClientRect();
    const width = button.offsetWidth, height = button.offsetHeight;
    const left = Math.min(rect.right - width / 2, clip.right - width - 5);
    const top = rect.bottom + 5 + height <= clip.bottom ? rect.bottom + 5 : rect.top - height - 5;
    button.style.left = Math.max(clip.left + 5, left) - root.left + 'px';
    button.style.top = Math.max(clip.top, Math.min(clip.bottom - height, top)) - root.top + 'px';
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  }
  const listeners = new AbortController();
  const options = { signal:listeners.signal };
  // Focusing ProseMirror can restore a DOM selection from before revision mode.
  // Wait for the next selection gesture in the manuscript before showing its action.
  for (const type of ['pointerdown', 'keydown', 'selectstart']) {
    content.addEventListener(type, () => { selecting = true; schedule(); }, options);
  }
  document.addEventListener('selectionchange', schedule, options);
  area.addEventListener('scroll', schedule, options);
  workspace.addEventListener('focusin', schedule, options);
  button.addEventListener('mousedown', event => event.preventDefault(), options);
  const observer = new ResizeObserver(schedule);
  observer.observe(area);
  return () => {
    listeners.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    button.hidden = true;
  };
}

export function captureThesisExcerpt(editor, paper) {
  if (!editor || !paper) return null;
  const { doc, selection } = editor.state;
  if (selection.empty || !(selection.$from.parent.inlineContent || selection.$to.parent.inlineContent)) return null;
  const { from, to } = selection;
  const characters = [...doc.textBetween(from, to, '\n').trim()];
  const text = characters.slice(0, 2400).join('');
  if (!text || thesisBrokenText(text)) return null;
  const originals = new Map(paper.doc.content.map(node => [blockId(node), node]));
  const blocks = [];
  const ranges = [];
  let chapterId = '';
  doc.forEach((node, offset) => {
    const id = node.attrs.thesisId;
    if (node.type.name === 'heading') chapterId = id;
    if (!id || blocks.length > 12) return;
    const contentStart = offset + 1;
    const start = Math.max(from, contentStart), end = Math.min(to, offset + node.nodeSize - 1);
    if (start >= end || !doc.textBetween(start, end, '\n').trim()) return;
    blocks.push(id);
    const original = originals.get(id);
    if (original && !node.isAtom) {
      ranges.push({ id, chapterId, from:start - contentStart, to:end - contentStart, original:JSON.stringify(original) });
    }
  });
  const truncated = characters.length > 2400 || blocks.length > 12;
  return { text, truncated,
    blocks:blocks.slice(0, 12).filter(id => originals.has(id)).map(id => [id, thesisNodeText(originals.get(id))]),
    ranges:!truncated && ranges.length === blocks.length ? ranges : null };
}

export function resolveThesisExcerpt(paper, excerpt) {
  if (!excerpt?.text) return null;
  const originals = new Map(paper.doc.content.map(node => [blockId(node), node]));
  const blockIds = excerpt.blocks.filter(([id, text]) => originals.has(id) && thesisNodeText(originals.get(id)) === text).map(([id]) => id);
  return { text:excerpt.text, blockIds };
}
