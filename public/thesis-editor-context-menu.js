import { THESIS_FONT_FAMILIES, THESIS_FONT_SIZES, THESIS_LINE_HEIGHTS, syncThesisFormatFields } from './thesis-editor-format.js';

const toggles = {
  bold: ['bold', 'toggleBold'], italic: ['italic', 'toggleItalic'], underline: ['underline', 'toggleUnderline'],
  bullets: ['bulletList', 'toggleBulletList'], numbering: ['orderedList', 'toggleOrderedList'],
};
const alignments = [['left', '左对齐'], ['center', '居中对齐'], ['right', '右对齐'], ['justify', '两端对齐']];

function formatSelect(key, label, options) {
  return `<select data-format="${key}" aria-label="${label}" title="${label}"><option value="mixed" disabled>混合${label}</option>${
    options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')
  }</select>`;
}

function tool(action, label, icon) {
  return `<button type="button" data-command="${action}" aria-label="${label}" title="${label}" aria-pressed="false">${icon}</button>`;
}

function clipboardButton(action, label, keys) {
  return `<button type="button" data-command="${action}"><span>${label}</span><kbd aria-hidden="true">${keys}</kbd></button>`;
}

function menuMarkup() {
  return `<div class="thesis-context-quick" role="group" aria-label="常用格式">
    <div class="thesis-context-fields">
      ${formatSelect('fontFamily', '字体', [['', '默认字体'], ...THESIS_FONT_FAMILIES.map(name => [name, name])])}
      ${formatSelect('fontSize', '字号', [['', '默认字号'], ...THESIS_FONT_SIZES.map(size => [size, `${size} 磅`])])}
      <label class="thesis-context-color" title="文字颜色"><span aria-hidden="true">A</span><input type="color" data-format="color" aria-label="文字颜色"></label>
    </div>
    <div class="thesis-context-tools">
      <div role="group" aria-label="字符样式">
        ${tool('bold', '加粗', '<b aria-hidden="true">B</b>')}${tool('italic', '斜体', '<i aria-hidden="true">I</i>')}${tool('underline', '下划线', '<u aria-hidden="true">U</u>')}
      </div>
      <div role="group" aria-label="对齐方式">
        ${alignments.map(([key, label]) => tool(`align-${key}`, label, `<span class="thesis-context-align" data-align="${key}" aria-hidden="true"><span></span><span></span><span></span><span></span></span>`)).join('')}
      </div>
      <div role="group" aria-label="列表">
        ${tool('bullets', '项目列表', '<span class="thesis-context-list-icon" aria-hidden="true"><span>•</span><span>•</span><span>•</span></span>')}
        ${tool('numbering', '编号列表', '<span class="thesis-context-list-icon" aria-hidden="true"><span>1</span><span>2</span><span>3</span></span>')}
      </div>
    </div>
  </div>
  <div class="thesis-context-actions" role="group" aria-label="编辑">
    ${clipboardButton('cut', '剪切', 'Ctrl+X')}${clipboardButton('copy', '复制', 'Ctrl+C')}${clipboardButton('paste', '粘贴', 'Ctrl+V')}
  </div>
  <div class="thesis-context-paragraph" role="group" aria-label="段落格式">
    ${formatSelect('lineHeight', '行距', [['', '默认行距'], ...THESIS_LINE_HEIGHTS.map(height => [height, `${height} 倍行距`])])}
    ${formatSelect('firstLineIndent', '首行缩进', [['', '默认缩进'], [0, '不缩进'], [2, '首行缩进 2 字']])}
  </div>
  <div class="thesis-context-actions" role="group" aria-label="清除格式">
    <button type="button" data-command="clear">清除字符格式</button>
  </div>`;
}

function editorSelection(editor) {
  const { view, state } = editor;
  const dom = view.dom.ownerDocument.getSelection();
  if (!dom?.rangeCount || dom.isCollapsed || !view.dom.contains(dom.anchorNode) || !view.dom.contains(dom.focusNode) || !dom.toString().trim()) return null;
  const range = dom.getRangeAt(0);
  const from = view.posAtDOM(range.startContainer, range.startOffset, 1);
  const to = view.posAtDOM(range.endContainer, range.endOffset, -1);
  if (from >= to) return null;
  return { doc: state.doc, from, to, rects: Array.from(range.getClientRects()).filter(rect => rect.width && rect.height) };
}

function selectedAt(selection, x, y) {
  return selection?.rects.some(rect => x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1);
}

function placeMenu(panel, workspace, x, y) {
  const bounds = workspace.getBoundingClientRect();
  const inset = 8;
  const left = Math.max(bounds.left + inset, Math.min(x, bounds.right - panel.offsetWidth - inset));
  const below = y + inset;
  const above = y - panel.offsetHeight - inset;
  const top = Math.max(bounds.top + inset, below + panel.offsetHeight <= bounds.bottom - inset ? below : above);
  panel.style.left = `${left - bounds.left}px`;
  panel.style.top = `${top - bounds.top}px`;
}

function syncMenu(panel, editor, format) {
  syncThesisFormatFields(panel,format);
  for (const [action, [mark]] of Object.entries(toggles)) {
    const pressed = action === 'bold' ? format.mixed.includes('fontWeight') ? 'mixed' : String(format.fontWeight === 'bold') : String(editor.isActive(mark));
    panel.querySelector(`[data-command="${action}"]`).setAttribute('aria-pressed',pressed);
  }
  for (const [alignment] of alignments) {
    panel.querySelector(`[data-command="align-${alignment}"]`).setAttribute('aria-pressed', String(format.textAlign === alignment));
  }
}

async function pasteFromClipboard(view, clipboard, selectionStillCurrent) {
  const items = clipboard?.read ? await clipboard.read().catch(() => []) : [];
  for (const item of items) {
    if (!item.types.includes('text/html')) continue;
    const html = await (await item.getType('text/html')).text();
    if (html) {
      if (selectionStillCurrent()) view.pasteHTML(html);
      return;
    }
  }
  const text = await clipboard.readText();
  if (text && selectionStillCurrent()) view.pasteText(text);
}

async function copyToClipboard(view, clipboard) {
  const { dom, text } = view.serializeForClipboard(view.state.selection.content());
  if (clipboard?.write && typeof ClipboardItem === 'function') {
    await clipboard.write([new ClipboardItem({
      'text/html': new Blob([dom.innerHTML], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })]);
    return;
  }
  await clipboard.writeText(text);
}

export function mountThesisEditorContextMenu({ editor, isEnabled, getFormatting, setTextFormat, setParagraphFormat, clearTextFormat, toggleBold, notify }) {
  const { view } = editor;
  const surface = view.dom;
  const workspace = surface.closest('.thesis-manuscript');
  const document = surface.ownerDocument;
  const scroll = surface.closest('.thesis-paper-scroll');
  const panel = document.createElement('div');
  panel.className = 'thesis-context-menu';
  panel.dataset.thesisContextMenu = '';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '文字编辑菜单');
  panel.hidden = true;
  panel.innerHTML = menuMarkup();
  workspace.append(panel);

  const listeners = new AbortController();
  const listen = { signal: listeners.signal };
  const capture = { ...listen, capture: true };
  let savedSelection, rightPress;

  function restore(selection) {
    if (!selection || editor.isDestroyed || !isEnabled() || selection.doc !== editor.state.doc) return false;
    if (editor.state.selection.from !== selection.from || editor.state.selection.to !== selection.to) {
      editor.commands.setTextSelection({ from: selection.from, to: selection.to });
    }
    view.focus();
    return true;
  }

  function dismiss(refocus = false) {
    const selection = savedSelection;
    savedSelection = null;
    panel.hidden = true;
    if (refocus) restore(selection);
    return selection;
  }

  function show(selection, x, y, keyboard = false) {
    if (!restore(selection)) return false;
    savedSelection = selection;
    syncMenu(panel, editor, getFormatting(editor));
    panel.hidden = false;
    placeMenu(panel, workspace, x, y);
    if (keyboard) panel.querySelector('select').focus({ preventScroll: true });
    return true;
  }

  function showAtPointer(event) {
    const pressed = rightPress;
    rightPress = null;
    if (!isEnabled() || event.target === surface || event.target.closest?.('[contenteditable="false"]')) return;
    const { clientX: x, clientY: y } = event;
    const current = editorSelection(editor);
    const selection = selectedAt(current, x, y) ? current
      : pressed?.x === x && pressed.y === y ? pressed.selection : null;
    if (selection && show(selection, x, y)) event.preventDefault();
  }

  function onKeyDown(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === 'F11') { dismiss(); return; }
    const insideEditor = surface.contains(event.target);
    if (!insideEditor && !panel.contains(event.target)) return;
    if (!panel.hidden && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
      return;
    }
    if (!panel.hidden && event.key === 'Tab' && insideEditor) {
      event.preventDefault();
      const controls = panel.querySelectorAll('button, select, input');
      controls[event.shiftKey ? controls.length - 1 : 0].focus({ preventScroll: true });
      return;
    }
    if (!insideEditor) return;
    if (!isEnabled() || !(event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey)) {
      dismiss();
      return;
    }
    const selection = editorSelection(editor);
    const clip = scroll.getBoundingClientRect();
    const rect = selection?.rects.findLast(rect => rect.bottom > clip.top && rect.top < clip.bottom && rect.right > clip.left && rect.left < clip.right);
    if (rect && show(selection, Math.min(rect.right, clip.right), Math.min(rect.bottom, clip.bottom), true)) event.preventDefault();
  }

  async function useClipboard(action, selection) {
    const window = document.defaultView;
    const clipboard = window.navigator.clipboard;
    const selectionStillCurrent = () => !editor.isDestroyed && isEnabled() && view.hasFocus() &&
      editor.state.doc === selection.doc && editor.state.selection.from === selection.from && editor.state.selection.to === selection.to;
    try {
      if (action === 'paste') {
        if (window.yanjiDesktop?.pasteThesisSelection) await window.yanjiDesktop.pasteThesisSelection();
        else await pasteFromClipboard(view, clipboard, selectionStillCurrent);
      } else if (!document.execCommand?.(action)) {
        await copyToClipboard(view, clipboard);
        if (action === 'cut' && selectionStillCurrent()) editor.commands.deleteSelection();
      }
    } catch {
      notify?.(`请在正文中按 Ctrl+${{ cut: 'X', copy: 'C', paste: 'V' }[action]}${{ cut: '剪切', copy: '复制', paste: '粘贴' }[action]}。`);
    }
  }

  surface.addEventListener('contextmenu', showAtPointer, listen);
  document.addEventListener('pointerdown', event => {
    rightPress = null;
    if (!panel.contains(event.target)) dismiss();
    if (event.button !== 2 || !surface.contains(event.target) || !isEnabled()) return;
    // Retain the range if the browser moves the caret before dispatching contextmenu.
    const selection = editorSelection(editor);
    const { clientX: x, clientY: y } = event;
    if (selectedAt(selection, x, y)) rightPress = { x, y, selection };
  }, capture);
  document.addEventListener('focusin', event => {
    if (!panel.contains(event.target) && !surface.contains(event.target)) dismiss();
  }, listen);
  document.addEventListener('keydown', onKeyDown, capture);
  scroll.addEventListener('scroll', () => dismiss(), listen);
  document.defaultView.addEventListener('resize', () => dismiss(), listen);

  panel.addEventListener('contextmenu', event => event.preventDefault(), listen);
  panel.addEventListener('mousedown', event => {
    if (event.button === 0 && event.target.closest('button')) event.preventDefault();
  }, listen);
  panel.addEventListener('click', event => {
    const action = event.target.closest('[data-command]')?.dataset.command;
    if (!action) return;
    const selection = dismiss();
    if (!restore(selection)) return;
    if (action === 'bold' && toggleBold) toggleBold(editor);
    else if (toggles[action]) editor.commands[toggles[action][1]]();
    else if (action.startsWith('align-')) setParagraphFormat(editor, 'textAlign', action.slice(6));
    else if (action === 'clear') clearTextFormat(editor);
    else void useClipboard(action, selection);
  }, listen);
  panel.addEventListener('change', event => {
    const { format } = event.target.dataset;
    const { value } = event.target;
    if (!format || !restore(dismiss())) return;
    const apply = format === 'lineHeight' || format === 'firstLineIndent' ? setParagraphFormat : setTextFormat;
    apply(editor, format, value);
  }, listen);

  return () => { listeners.abort(); panel.remove(); };
}
