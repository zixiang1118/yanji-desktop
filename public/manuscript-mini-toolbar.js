import {createManuscriptMiniToolbar} from './manuscript-mini-toolbar-view.js';

// Range rectangles are already in viewport coordinates, including the paper's zoom.
function placeToolbar(toolbar, range, selection, scroll, workspace) {
  const clip = scroll.getBoundingClientRect(), gap = 6;
  const leftEdge = Math.max(0,clip.left) + gap;
  const rightEdge = Math.min(window.innerWidth,clip.right) - gap;
  const topEdge = Math.max(0,clip.top) + gap;
  const bottomEdge = Math.min(window.innerHeight,clip.bottom) - gap;
  const visible = Array.from(range.getClientRects()).filter(r => r.width && r.height &&
    r.bottom > topEdge && r.top < bottomEdge && r.right > leftEdge && r.left < rightEdge);
  if (!visible.length) return false;
  toolbar.style.maxInlineSize = Math.max(0,rightEdge-leftEdge)+'px';
  toolbar.hidden = false;
  const {width,height} = toolbar.getBoundingClientRect();
  if (rightEdge-leftEdge < width || bottomEdge-topEdge < height) return false;
  const backwards = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset;
  const focus = backwards ? visible[0] : visible.at(-1);
  const x = backwards ? focus.left : focus.right;
  const left = Math.max(leftEdge,Math.min(x-width/2,rightEdge-width));
  const above = focus.top-height-gap, below = focus.bottom+gap;
  const multiline = visible.at(-1).top >= visible[0].bottom;
  const candidates = multiline && !backwards ? [below,above] : [above,below];
  const obstacles = Array.from(workspace.querySelectorAll('[data-thesis-selection-request]:not([hidden]),[data-thesis-float-panel],[data-thesis-float-launcher]'),
    element => element.getBoundingClientRect()).filter(rect => rect.width && rect.height);
  for (const top of candidates) {
    if (top < topEdge || top+height > bottomEdge) continue;
    const clampLeft = value => Math.max(leftEdge,Math.min(value,rightEdge-width));
    const across = obstacles.filter(rect => rect.bottom > top && rect.top < top+height);
    const positions = [left,...across.flatMap(rect => [clampLeft(rect.left-width-gap),clampLeft(rect.right+gap)])];
    const freeLeft = positions.find(start => across.every(rect => start+width <= rect.left || start >= rect.right));
    if (freeLeft === undefined) continue;
    toolbar.style.left = freeLeft+'px';
    toolbar.style.top = top+'px';
    return true;
  }
  return false;
}

export function mountManuscriptMiniToolbar(workspace, editors, tools) {
  const scroll = workspace.querySelector('.thesis-paper-scroll');
  const toolbar = createManuscriptMiniToolbar();
  document.body.append(toolbar);
  const controller = new AbortController();
  const {signal} = controller;
  const capture = {capture:true,signal};
  let active, pressed, snapshot, navigatingField, frame = 0;
  function dismiss() {
    active = pressed = snapshot = navigatingField = null;
    cancelAnimationFrame(frame);
    frame = 0;
    toolbar.hidden = true;
  }
  function sync(editor) {
    const format = tools.thesisEditorFormatting(editor);
    tools.syncThesisFormatFields(toolbar,format);
    for (const button of toolbar.querySelectorAll('[data-mini-action]')) {
      const mark = button.dataset.miniAction;
      const state = mark === 'bold' ? (format.mixed.includes('fontWeight') ? 'mixed' : format.fontWeight === 'bold') : editor.isActive(mark);
      button.setAttribute('aria-pressed',String(state));
    }
  }
  function refresh() {
    frame = 0;
    if (!active || active.isDestroyed || !active.isEditable || !workspace.isConnected ||
        document.querySelector('dialog[open],#modal-root .modal') || workspace.querySelector('[data-thesis-context-menu]:not([hidden])')) {
      dismiss();
      return;
    }
    // Native selects temporarily own the DOM selection while their popup is open.
    if (toolbar.contains(document.activeElement) && snapshot?.doc === active.state.doc) return;
    const selection = document.getSelection(), surface = active.view.dom;
    if (!selection?.rangeCount || selection.isCollapsed || !surface.contains(selection.anchorNode) ||
        !surface.contains(selection.focusNode) || active.state.selection.empty || !selection.toString().trim()) {
      toolbar.hidden = true;
      snapshot = null;
      return;
    }
    sync(active);
    snapshot = {doc:active.state.doc,selection:active.state.selection};
    toolbar.hidden = !placeToolbar(toolbar,selection.getRangeAt(0),selection,scroll,workspace);
  }
  function schedule() {
    if (active && !frame) frame = requestAnimationFrame(refresh);
  }
  document.addEventListener('pointerdown',event => {
    navigatingField = null;
    if (event.button === 0 && toolbar.contains(event.target)) return;
    dismiss();
    if (event.isPrimary && event.button === 0 && event.pointerType !== 'touch') {
      pressed = editors.find(editor => !editor.isDestroyed && editor.view.dom.contains(event.target));
    }
  },capture);
  document.addEventListener('pointerup',event => {
    if (!pressed || event.button !== 0 || !event.isPrimary) return;
    active = pressed;
    pressed = null;
    schedule();
  },capture);
  document.addEventListener('pointercancel',dismiss,capture);
  document.addEventListener('contextmenu',dismiss,capture);
  document.addEventListener('selectionchange',schedule,{signal});
  document.addEventListener('focusin',event => {
    if (active && !toolbar.contains(event.target) && !active.view.dom.contains(event.target)) dismiss();
  },capture);
  function confirmField(event) {
    if (event.key !== 'Enter' || !toolbar.contains(event.target) || !event.target.matches('select')) return false;
    event.preventDefault();
    navigatingField = null;
    restoreTarget(true);
    schedule();
    return true;
  }
  document.addEventListener('keydown',event => {
    if (confirmField(event)) return;
    if (event.key === 'Escape' && !toolbar.hidden) {
      event.preventDefault();
      if (toolbar.contains(event.target)) active?.view.focus();
      dismiss();
    } else if (toolbar.contains(event.target) && event.target.matches('select')) {
      navigatingField = event.target;
    } else if (!toolbar.contains(event.target) && !['Shift','Control','Alt','Meta'].includes(event.key)) dismiss();
  },capture);
  document.addEventListener('keyup',event => {
    // Some native dropdowns consume Enter's keydown and return only its keyup.
    confirmField(event);
    navigatingField = null;
  },capture);
  document.addEventListener('scroll',schedule,capture);
  window.addEventListener('resize',schedule,{signal});
  window.addEventListener('blur',() => {
    // Windows can transfer focus to the native dropdown while it is open.
    if (!toolbar.contains(document.activeElement)) dismiss();
  },{signal});
  const observer = new ResizeObserver(schedule);
  observer.observe(scroll);
  for (const editor of editors) editor.on('transaction',schedule);

  function restoreTarget(focusEditor) {
    const editor = active;
    if (!editor || !snapshot || editor.isDestroyed || !editor.isEditable || snapshot.doc !== editor.state.doc) {
      dismiss();
      return null;
    }
    if (!snapshot.selection.eq(editor.state.selection)) editor.view.dispatch(editor.state.tr.setSelection(snapshot.selection));
    if (focusEditor) editor.view.focus();
    return editor;
  }
  toolbar.addEventListener('mousedown',event => {
    if (event.button === 0 && event.target.closest('button')) event.preventDefault();
  },{signal});
  toolbar.addEventListener('change',event => {
    const field = event.target.closest('[data-thesis-format]');
    if (!field) return;
    // Windows selects may send change on ArrowDown, before Enter confirms. Keep
    // focus in the select so its confirmation cannot replace the manuscript text.
    const editor = restoreTarget(false);
    if (!editor) return;
    tools.setThesisTextFormat(editor,field.dataset.thesisFormat,field.value);
    snapshot = {doc:editor.state.doc,selection:editor.state.selection};
    sync(editor);
    if (navigatingField !== field) restoreTarget(true);
    schedule();
  },{signal});
  toolbar.addEventListener('click',event => {
    const button = event.target.closest('[data-mini-action]');
    if (!button) return;
    const editor = restoreTarget(true);
    if (!editor) return;
    const mark = button.dataset.miniAction;
    if (mark === 'bold') tools.toggleThesisBold(editor);
    if (mark === 'italic') editor.commands.toggleItalic();
    if (mark === 'underline') editor.commands.toggleUnderline();
    schedule();
  },{signal});
  return () => {
    controller.abort();
    observer.disconnect();
    for (const editor of editors) editor.off('transaction',schedule);
    dismiss();
    toolbar.remove();
  };
}
