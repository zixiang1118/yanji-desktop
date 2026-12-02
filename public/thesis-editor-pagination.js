import { Decoration, DecorationSet, Extension, Plugin } from './vendor/thesis-editor/editor.js';

const paginationMeta = 'thesisPageBreaks';
const pageGap = 18;
const a4Ratio = 297 / 210;
const groupedBlocks = new Set(['blockquote', 'bulletList', 'orderedList']);
const lineBlocks = new Set(['paragraph', 'listItem']);

function pageBreakWidget(position) {
  return Decoration.widget(position, view => {
    const gap = view.dom.ownerDocument.createElement('span');
    gap.className = 'thesis-page-break';
    gap.setAttribute('aria-hidden', 'true');
    return gap;
  }, { side: -1, marks: [], ignoreSelection: true, key: `thesis-page-break-${position}` });
}

function textLines(view, element, relative) {
  const owner = element.ownerDocument;
  const { Node, NodeFilter } = owner.defaultView;
  const walker = owner.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node.parentElement?.closest('[contenteditable="false"]')) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.TEXT_NODE) return node.length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      if (node.matches('.thesis-suppressed, .thesis-page-break, .ProseMirror-trailingBreak, figure, table, pre')) return NodeFilter.FILTER_REJECT;
      return node.matches('br, [contenteditable="false"]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    }
  });
  const range = owner.createRange();
  const lines = [];
  const bounds = (text, offset) => {
    range.setStart(text, offset);
    range.setEnd(text, offset + 1);
    return range.getBoundingClientRect();
  };
  const remember = (rect, node, offset) => {
    if (!rect.height) return;
    const top = relative(rect.top), bottom = relative(rect.bottom);
    const text = node.nodeType === Node.TEXT_NODE;
    const position = text ? view.posAtDOM(node, offset) : view.posAtDOM(node.parentNode, [...node.parentNode.childNodes].indexOf(node));
    lines.push({ top, bottom, position });
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType !== Node.TEXT_NODE) {
      remember(node.getBoundingClientRect(), node, 0);
      continue;
    }
    for (let offset = 0; offset < node.length;) {
      const rect = bounds(node, offset);
      if (!rect.height) break;
      remember(rect, node, offset);
      let low = offset + 1, high = node.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (Math.abs(bounds(node, mid).top - rect.top) < 1) low = mid + 1;
        else high = mid;
      }
      offset = low;
    }
  }
  // A line can contain several nodes with different fonts and baseline heights.
  // Keep its first model position and the full vertical extent of its text.
  const merged = [];
  for (const line of lines.sort((a, b) => a.top - b.top || a.position - b.position)) {
    const before = merged.at(-1);
    const overlap = before ? Math.min(before.bottom, line.bottom) - line.top : 0;
    if (before && overlap >= Math.min(before.bottom - before.top, line.bottom - line.top) * .55) {
      before.bottom = Math.max(before.bottom, line.bottom);
      before.position = Math.min(before.position, line.position);
    } else merged.push(line);
  }
  return merged;
}

function flowItems(view, bibliography, relative) {
  const items = [];
  function visit(node, position) {
    const element = view.nodeDOM(position);
    if (!element?.getClientRects().length) return;
    if (groupedBlocks.has(node.type.name)) {
      node.forEach((child, offset) => visit(child, position + offset + 1));
      return;
    }
    const rect = element.getBoundingClientRect();
    items.push({ element, position, top: relative(rect.top), bottom: relative(rect.bottom), split: lineBlocks.has(node.type.name),
      chapterStart:node.type.name === 'heading' && node.attrs.level === 1 });
  }
  view.state.doc.forEach(visit);
  const references = [...bibliography.querySelectorAll('.thesis-reference-list > li')];
  references.forEach((entry, index) => {
    const rect = entry.getBoundingClientRect();
    const element = index ? entry : bibliography;
    items.push({ element, top: relative(index ? rect.top : bibliography.getBoundingClientRect().top), bottom: relative(rect.bottom), chapterStart:index === 0 });
  });
  return items;
}

function measureLayout(view, paper, bibliography) {
  const scale = paper.currentCSSZoom || paper.getBoundingClientRect().width / paper.offsetWidth || 1;
  const paperBounds = paper.getBoundingClientRect();
  const relative = y => (y - paperBounds.top) / scale;
  const style = getComputedStyle(paper);
  const paddingTop = parseFloat(style.paddingTop);
  const paddingBottom = parseFloat(style.paddingBottom);
  const pageHeight = Math.max(350, paperBounds.width / scale * a4Ratio);
  const pages = [], breaks = [];
  let pageTop = 0, shift = 0, bottom = relative(view.dom.getBoundingClientRect().top);

  const limit = () => pageTop + pageHeight - paddingBottom;
  const pageEnd = () => Math.max(pageTop + pageHeight, bottom + paddingBottom + 1);
  const nextPage = (item, sourceTop) => {
    const end = pageEnd();
    pages.push({ top: pageTop, height: end - pageTop });
    pageTop = end + pageGap;
    const amount = Math.max(pageGap, pageTop + paddingTop + 1 - sourceTop - shift);
    breaks.push({ ...item, amount });
    shift += amount;
  };

  const chapterPages = paper.hasAttribute('data-thesis-chapter-pages');
  for (const [index, item] of flowItems(view, bibliography, relative).entries()) {
    if (chapterPages && item.chapterStart && index > 0) {
      nextPage(item, item.top - parseFloat(getComputedStyle(item.element).marginTop));
    }
    if (item.bottom + shift <= limit()) {
      bottom = item.bottom + shift;
      continue;
    }
    const lines = item.split ? textLines(view, item.element, relative) : [];
    if (lines.length < 3) {
      if (item.top + shift > pageTop + paddingTop + 2) nextPage(item, item.top);
    } else {
      // Keep at least two lines together at the beginning and end of a split paragraph.
      if (lines[1].bottom + shift > limit() && item.top + shift > pageTop + paddingTop + 2) nextPage(item, item.top);
      for (let index = 1; index < lines.length; index++) {
        const line = lines[index];
        const lastPair = index === lines.length - 2;
        if ((lastPair ? lines[index + 1] : line).bottom + shift > limit() && line.position > item.position) {
          nextPage({ position: line.position }, line.top);
        }
        bottom = Math.max(bottom, line.bottom + shift);
      }
    }
    bottom = Math.max(bottom, item.bottom + shift);
  }
  pages.push({ top: pageTop, height: pageEnd() - pageTop });
  return { breaks, pages };
}

function paginationView(view, plugin) {
  const paper = view.dom.closest('.thesis-paper');
  const scrolling = paper?.closest('.thesis-paper-scroll');
  const manuscript = scrolling?.closest('.thesis-manuscript');
  const bibliography = paper?.querySelector('[data-thesis-bibliography]');
  if (!manuscript || !bibliography) return {};
  const owner = paper.ownerDocument;
  const window = owner.defaultView;
  const backdrop = owner.createElement('div');
  backdrop.className = 'thesis-page-sheets';
  backdrop.setAttribute('aria-hidden', 'true');
  paper.prepend(backdrop);
  let frame = 0, active = false, updating = false, externalBreaks = [];

  const emitLayout = () => view.dom.dispatchEvent(new window.CustomEvent('thesis-pagination-layout', {
    bubbles: true, detail: { paginated: active, pageCount: active ? backdrop.childElementCount : 1 }
  }));
  function clearExternalBreaks() {
    for (const element of externalBreaks) element.style.removeProperty('--thesis-page-leading');
    externalBreaks = [];
  }
  function updateDecorations(positions) {
    const current = plugin.getState(view.state).positions;
    if (positions.length === current.length && positions.every((position, index) => position === current[index])) return;
    view.dispatch(view.state.tr.setMeta(paginationMeta, positions).setMeta('addToHistory', false));
  }
  function layout() {
    frame = 0;
    if (!paper.isConnected || view.isDestroyed) return;
    if (view.composing) return;
    updating = true;
    try {
      if (manuscript.dataset.thesisChatLayout !== 'floating' && !manuscript.hasAttribute('data-paginate-document')) {
        if (!active) return;
        active = false;
        delete paper.dataset.thesisPaginated;
        paper.style.removeProperty('--thesis-page-stack-height');
        clearExternalBreaks();
        backdrop.replaceChildren();
        updateDecorations([]);
        emitLayout();
        return;
      }

      const { head } = view.state.selection;
      const visible = scrolling.getBoundingClientRect();
      const caretTop = active && view.hasFocus() ? view.coordsAtPos(head).top : null;
      const keepCaret = caretTop !== null && caretTop >= visible.top && caretTop <= visible.bottom;
      const scrollTop = scrolling.scrollTop;
      active = true;
      paper.dataset.thesisPaginated = '';
      paper.dataset.thesisPageMeasuring = '';
      let result;
      try { result = measureLayout(view, paper, bibliography); }
      finally { delete paper.dataset.thesisPageMeasuring; }

      const gaps = result.breaks.filter(entry => entry.position !== undefined);
      updateDecorations(gaps.map(entry => entry.position));
      view.dom.querySelectorAll('.thesis-page-break').forEach((gap, index) => {
        gap.style.blockSize = `${gaps[index]?.amount || 0}px`;
      });
      clearExternalBreaks();
      for (const entry of result.breaks) {
        if (entry.position !== undefined) continue;
        entry.element.style.setProperty('--thesis-page-leading', `${entry.amount}px`);
        externalBreaks.push(entry.element);
      }

      while (backdrop.childElementCount < result.pages.length) {
        const sheet = owner.createElement('div');
        sheet.className = 'thesis-page-sheet';
        backdrop.append(sheet);
      }
      while (backdrop.childElementCount > result.pages.length) backdrop.lastElementChild.remove();
      result.pages.forEach(({ top, height }, index) => {
        const sheet = backdrop.children[index];
        sheet.style.insetBlockStart = `${top}px`;
        sheet.style.blockSize = `${height}px`;
      });
      const last = result.pages.at(-1);
      paper.style.setProperty('--thesis-page-stack-height', `${last.top + last.height}px`);
      if (keepCaret) scrolling.scrollTop = scrollTop + view.coordsAtPos(head).top - caretTop;
      emitLayout();
    } finally { updating = false; }
  }

  function schedule() {
    if (!frame && !updating) frame = window.requestAnimationFrame(layout);
  }
  const mutations = new window.MutationObserver(schedule);
  mutations.observe(manuscript, { attributes: true, attributeFilter: ['data-thesis-chat-layout'] });
  mutations.observe(scrolling, { attributes: true, attributeFilter: ['style'] });
  mutations.observe(bibliography, { childList: true, characterData: true, subtree: true });
  const resize = new window.ResizeObserver(schedule);
  resize.observe(scrolling);
  paper.addEventListener('load', schedule, true);
  view.dom.addEventListener('compositionend', schedule);
  owner.fonts?.addEventListener('loadingdone', schedule);
  schedule();

  return {
    update(current, previous) { if (current.state.doc !== previous.doc) schedule(); },
    destroy() {
      window.cancelAnimationFrame(frame);
      mutations.disconnect();
      resize.disconnect();
      paper.removeEventListener('load', schedule, true);
      view.dom.removeEventListener('compositionend', schedule);
      owner.fonts?.removeEventListener('loadingdone', schedule);
      backdrop.remove();
      clearExternalBreaks();
      delete paper.dataset.thesisPaginated;
      paper.style.removeProperty('--thesis-page-stack-height');
    }
  };
}

export const thesisPagination = Extension.create({
  name: 'thesisPagination',
  addProseMirrorPlugins() {
    const plugin = new Plugin({
      state: {
        init: () => ({ positions: [], decorations: DecorationSet.empty }),
        apply(transaction, previous) {
          const positions = transaction.getMeta(paginationMeta);
          if (positions) {
            return { positions, decorations: DecorationSet.create(transaction.doc, positions.map(pageBreakWidget)) };
          }
          if (!transaction.docChanged || !previous.positions.length) return previous;
          const decorations = previous.decorations.map(transaction.mapping, transaction.doc);
          return { positions: decorations.find().map(item => item.from), decorations };
        }
      },
      props: { decorations: state => plugin.getState(state).decorations },
      view: view => paginationView(view, plugin)
    });
    return [plugin];
  }
});
