const MARKER = '.academic-paragraph-marker.is-compact[data-requirement]';
const POPOVER_ID = 'academic-paragraph-requirement-popover';
const EDGE = 8;
const GAP = 7;
const CLOSE_DELAY = 220;
const installed = new WeakMap();

const contains = (element, target) => Boolean(target?.nodeType && element?.contains(target));

export function installParagraphRequirementPreview(root = document) {
  if (installed.has(root)) return installed.get(root);
  const doc = root.ownerDocument || root;
  const view = doc.defaultView;
  const markerFor = target => target?.closest?.(MARKER);
  let active = null;
  let panel = null;
  let review = null;
  let pinned = false;
  let nativeTitle = null;
  let closeTimer = null;

  const stillMounted = () => active?.isConnected && contains(root, active) && contains(root, panel);
  const inside = target => contains(active, target) || contains(panel, target);
  const observer = new view.MutationObserver(() => { if (!stillMounted()) close(); });

  function cancelClose() {
    view.clearTimeout(closeTimer);
    closeTimer = null;
  }

  function close() {
    cancelClose();
    observer.disconnect();
    if (active) {
      active.setAttribute('aria-expanded', 'false');
      if (nativeTitle !== null && !active.hasAttribute('title')) active.setAttribute('title', nativeTitle);
    }
    if (panel) {
      if (typeof panel.hidePopover === 'function' && panel.matches(':popover-open')) panel.hidePopover();
      panel.hidden = true;
    }
    active = panel = review = null;
    pinned = false;
    nativeTitle = null;
  }

  function place() {
    const rect = active.getBoundingClientRect();
    const {clientWidth, clientHeight} = doc.documentElement;
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= clientHeight ||
      rect.right <= 0 || rect.left >= clientWidth) {
      close();
      return false;
    }
    const {width, height} = panel.getBoundingClientRect();
    const below = rect.bottom + GAP;
    const above = rect.top - height - GAP;
    const top = below + height <= clientHeight - EDGE || above < EDGE ? below : above;
    panel.style.left = Math.max(EDGE, Math.min(rect.left, clientWidth - width - EDGE)) + 'px';
    panel.style.top = Math.max(EDGE, Math.min(top, clientHeight - height - EDGE)) + 'px';
    return true;
  }

  function open(marker, {pinned: pin = false} = {}) {
    if (!marker?.matches(MARKER) || !marker.isConnected || !contains(root, marker)) return false;
    const popup = root.querySelector(`#${POPOVER_ID}`);
    const text = popup?.querySelector('#academic-paragraph-requirement-text');
    if (!text) return false;
    cancelClose();
    if (active !== marker || panel !== popup) {
      close();
      active = marker;
      panel = popup;
      review = panel.querySelector('#academic-paragraph-requirement-review');
      nativeTitle = marker.getAttribute('title');
      marker.removeAttribute('title');
      marker.setAttribute('aria-controls', POPOVER_ID);
      marker.setAttribute('aria-expanded', 'true');
      text.textContent = marker.dataset.requirement;
      if (review) review.hidden = marker.dataset.readonly === 'true';
      panel.hidden = false;
      panel.showPopover?.();
      observer.observe(root, {childList:true, subtree:true});
    }
    pinned ||= pin;
    return place();
  }

  function closeAfterExit({fromFocus = false} = {}) {
    cancelClose();
    closeTimer = view.setTimeout(() => {
      if (!active || (!fromFocus && pinned) || panel.matches(':hover') ||
        contains(panel, doc.activeElement) || active.matches(':focus-visible')) return;
      close();
    }, CLOSE_DELAY);
  }

  root.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    if (inside(event.target)) return cancelClose();
    const marker = markerFor(event.target);
    if (marker) open(marker);
  });
  root.addEventListener('pointerout', event => {
    if (event.pointerType !== 'touch' && inside(event.target) && !inside(event.relatedTarget)) closeAfterExit();
  });
  root.addEventListener('focusin', event => {
    if (inside(event.target)) return cancelClose();
    const marker = markerFor(event.target);
    if (marker) open(marker);
  });
  root.addEventListener('focusout', event => {
    if (inside(event.target) && !inside(event.relatedTarget)) closeAfterExit({fromFocus:true});
  });
  root.addEventListener('pointerdown', event => { if (!inside(event.target)) close(); }, true);
  root.addEventListener('keydown', event => {
    if (active && event.key === 'Escape') {
      if (contains(panel, doc.activeElement)) active.focus({preventScroll:true});
      close();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const marker = markerFor(event.target);
    if (!marker || event.key !== 'ArrowDown') return;
    if (open(marker) && review && !review.hidden && !review.disabled) {
      event.preventDefault();
      review.focus({preventScroll:true});
    }
  }, true);

  root.addEventListener('scroll', event => {
    if (active && contains(event.target, active)) close();
  }, {capture:true, passive:true});
  view.addEventListener('resize', () => { if (stillMounted()) place(); else close(); });

  const preview = {open, close, trigger:() => stillMounted() ? active : null};
  installed.set(root, preview);
  return preview;
}
