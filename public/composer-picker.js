// A small portal menu shared by the composer controls. It stays outside the
// composer so its size and animation never change the conversation layout.
let activePicker = null;
let pickerSequence = 0;

const EDGE = 12;
const GAP = 8;
const CLOSE_DURATION = 120;

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function checkedIcon(doc) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'm5 10 3.2 3.2L15 6.5');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.7');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function focusButton(state, index) {
  if (!state.buttons.length) return;
  const next = (index + state.buttons.length) % state.buttons.length;
  state.buttons.forEach((button, i) => { button.tabIndex = i === next ? 0 : -1; });
  state.index = next;
  state.buttons[next].focus({ preventScroll: true });
  state.buttons[next].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}

function reposition(state) {
  if (activePicker !== state) return;
  if (!state.anchor.isConnected) {
    closePicker(state, false);
    return;
  }
  const rect = state.anchor.getBoundingClientRect();
  const viewport = state.win.visualViewport;
  const leftEdge = viewport?.offsetLeft || 0;
  const topEdge = viewport?.offsetTop || 0;
  const viewportWidth = viewport?.width || state.win.innerWidth;
  const viewportHeight = viewport?.height || state.win.innerHeight;
  const rightEdge = leftEdge + viewportWidth;
  const bottomEdge = topEdge + viewportHeight;
  const width = Math.max(0, Math.min(Math.max(rect.width, 280), 360, viewportWidth - EDGE * 2));
  state.menu.style.width = `${width}px`;
  state.menu.style.maxHeight = `${Math.max(0, Math.min(300, viewportHeight - EDGE * 2))}px`;
  const naturalHeight = state.menu.getBoundingClientRect().height;
  const above = Math.max(0, rect.top - topEdge - EDGE - GAP);
  const below = Math.max(0, bottomEdge - rect.bottom - EDGE - GAP);
  const opensAbove = above >= Math.min(naturalHeight, 160) || above >= below;
  const available = opensAbove ? above : below;
  state.menu.style.maxHeight = `${Math.max(0, Math.min(300, available || viewportHeight - EDGE * 2))}px`;
  const height = state.menu.getBoundingClientRect().height;
  const left = Math.min(Math.max(rect.left, leftEdge + EDGE), rightEdge - EDGE - width);
  const desiredTop = opensAbove ? rect.top - GAP - height : rect.bottom + GAP;
  const top = Math.min(Math.max(desiredTop, topEdge + EDGE), bottomEdge - EDGE - height);
  state.menu.style.left = `${left}px`;
  state.menu.style.top = `${top}px`;
  state.menu.dataset.placement = opensAbove ? 'top' : 'bottom';
}

function closePicker(state, returnFocus = true) {
  if (!state || activePicker !== state) return;
  activePicker = null;
  state.doc.removeEventListener('pointerdown', state.onOutside, true);
  state.menu.removeEventListener('keydown', state.onKeyDown);
  state.win.removeEventListener('resize', state.onPosition);
  state.win.removeEventListener('scroll', state.onPosition, true);
  state.win.visualViewport?.removeEventListener('resize', state.onPosition);
  state.win.visualViewport?.removeEventListener('scroll', state.onPosition);
  state.observer?.disconnect();
  state.win.cancelAnimationFrame(state.openFrame);
  state.win.cancelAnimationFrame(state.positionFrame);
  state.anchor.setAttribute('aria-expanded', 'false');
  state.anchor.removeAttribute('aria-controls');
  // Return focus before calling the consumer. A consumer may immediately open
  // a modal and place focus there, which must take precedence over this menu.
  if (returnFocus && state.anchor.isConnected) state.anchor.focus({ preventScroll: true });
  state.menu.dataset.open = 'false';
  state.menu.setAttribute('aria-hidden', 'true');
  state.menu.inert = true;
  if (state.win.matchMedia('(prefers-reduced-motion: reduce)').matches) state.menu.remove();
  else state.win.setTimeout(() => state.menu.remove(), CLOSE_DURATION);
  state.onClose?.();
}

export function closeComposerPicker() {
  closePicker(activePicker);
}

export function isComposerPickerOpen() {
  return activePicker !== null;
}

/**
 * Open a menu above a composer control, or toggle the same control closed.
 * items: [{ value, label, description?, icon?, action? }]
 * icon may be a DOM node or a plain-text glyph; HTML strings are never parsed.
 */
export function openComposerPicker({ anchor, title, items = [], selectedValue, onSelect, onClose } = {}) {
  if (!anchor?.isConnected || typeof anchor.getBoundingClientRect !== 'function') return null;
  if (activePicker?.anchor === anchor) {
    closeComposerPicker();
    return null;
  }
  if (activePicker) closePicker(activePicker, false);
  const doc = anchor.ownerDocument;
  const win = doc.defaultView;
  const menu = element(doc, 'div', 'composer-picker');
  menu.id = `composer-picker-${++pickerSequence}`;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', title || anchor.getAttribute('aria-label') || '选择选项');
  menu.dataset.open = 'false';
  menu.tabIndex = -1;
  if (title) menu.append(element(doc, 'div', 'composer-picker__title', title));
  const list = element(doc, 'div', 'composer-picker__items');
  list.setAttribute('role', 'none');
  menu.append(list);
  const state = { anchor, menu, doc, win, onClose, buttons: [], index: 0, openFrame: 0, positionFrame: 0, typeahead: '', typeaheadTime: 0 };
  let previousAction = false;
  items.forEach((item, index) => {
    if (!item || item.label == null) return;
    if (item.action && !previousAction && index > 0) {
      const separator = element(doc, 'div', 'composer-picker__separator');
      separator.setAttribute('role', 'separator');
      list.append(separator);
    }
    previousAction = Boolean(item.action);
    const chosen = !item.action && selectedValue != null && String(item.value) === String(selectedValue);
    const button = element(doc, 'button', `composer-picker__item${item.action ? ' composer-picker__item--action' : ''}`);
    button.type = 'button';
    button.tabIndex = -1;
    button.dataset.pickerValue = String(item.value ?? '');
    button.dataset.pickerLabel = String(item.label);
    button.setAttribute('role', item.action ? 'menuitem' : 'menuitemradio');
    if (!item.action) button.setAttribute('aria-checked', String(chosen));
    if (item.disabled) {
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
    }
    if (item.icon) {
      const icon = element(doc, 'span', 'composer-picker__icon');
      icon.setAttribute('aria-hidden', 'true');
      if (typeof item.icon.cloneNode === 'function') icon.append(item.icon.cloneNode(true));
      else icon.textContent = String(item.icon);
      button.append(icon);
    }
    const copy = element(doc, 'span', 'composer-picker__copy');
    copy.append(element(doc, 'span', 'composer-picker__label', item.label));
    if (item.description) copy.append(element(doc, 'span', 'composer-picker__description', item.description));
    button.append(copy);
    const check = element(doc, 'span', 'composer-picker__check');
    check.setAttribute('aria-hidden', 'true');
    if (chosen) check.append(checkedIcon(doc));
    button.append(check);
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      closePicker(state);
      onSelect?.(item.value);
    });
    if (!item.disabled) {
      const buttonIndex = state.buttons.length;
      button.addEventListener('focus', () => {
        state.index = buttonIndex;
        state.buttons.forEach((other, i) => { other.tabIndex = i === buttonIndex ? 0 : -1; });
      });
      state.buttons.push(button);
      if (chosen) state.index = buttonIndex;
    }
    list.append(button);
  });
  if (!items.length) list.append(element(doc, 'div', 'composer-picker__empty', '暂无可选项'));
  state.onOutside = event => {
    if (!menu.contains(event.target) && !anchor.contains(event.target)) closePicker(state, false);
  };
  state.onPosition = () => {
    if (state.positionFrame) return;
    state.positionFrame = win.requestAnimationFrame(() => {
      state.positionFrame = 0;
      reposition(state);
    });
  };
  state.onKeyDown = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusButton(state, state.index + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusButton(state, event.key === 'Home' ? 0 : state.buttons.length - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker(state);
    } else if (event.key === 'Tab') {
      // Focus the trigger synchronously so the browser continues the normal
      // document tab order, instead of tabbing from a detached portal element.
      closePicker(state);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      state.buttons[state.index]?.click();
    } else if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const now = Date.now();
      state.typeahead = now - state.typeaheadTime > 600 ? event.key : state.typeahead + event.key;
      state.typeaheadTime = now;
      const query = state.typeahead.toLocaleLowerCase();
      const matches = state.buttons.findIndex((button, index) => index > state.index && button.dataset.pickerLabel.toLocaleLowerCase().startsWith(query));
      const fallback = state.buttons.findIndex(button => button.dataset.pickerLabel.toLocaleLowerCase().startsWith(query));
      if (matches >= 0 || fallback >= 0) {
        event.preventDefault();
        focusButton(state, matches >= 0 ? matches : fallback);
      }
    }
  };
  activePicker = state;
  anchor.setAttribute('aria-haspopup', 'menu');
  anchor.setAttribute('aria-expanded', 'true');
  anchor.setAttribute('aria-controls', menu.id);
  doc.body.append(menu);
  reposition(state);
  doc.addEventListener('pointerdown', state.onOutside, true);
  menu.addEventListener('keydown', state.onKeyDown);
  win.addEventListener('resize', state.onPosition);
  win.addEventListener('scroll', state.onPosition, true);
  win.visualViewport?.addEventListener('resize', state.onPosition);
  win.visualViewport?.addEventListener('scroll', state.onPosition);
  if (win.MutationObserver) {
    state.observer = new win.MutationObserver(() => {
      if (!anchor.isConnected) closePicker(state, false);
    });
    state.observer.observe(doc.body, { childList: true, subtree: true });
  }
  if (state.buttons.length) focusButton(state, state.index);
  else menu.focus({ preventScroll: true });
  state.openFrame = win.requestAnimationFrame(() => {
    if (activePicker === state) menu.dataset.open = 'true';
  });
  return menu;
}
