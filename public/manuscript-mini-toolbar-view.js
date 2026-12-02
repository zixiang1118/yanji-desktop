import { THESIS_FONT_FAMILIES, THESIS_FONT_SIZES } from './thesis-editor-format.js';

export function createManuscriptMiniToolbar(ownerDocument = document) {
  const toolbar = ownerDocument.createElement('div');
  toolbar.dataset.manuscriptMiniToolbar = '';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', '选区格式工具栏');
  toolbar.hidden = true;

  function formatSelect(key, label, values, displayValue) {
    const field = ownerDocument.createElement('select');
    field.dataset.thesisFormat = key;
    field.setAttribute('aria-label', label);
    field.title = label;
    const option = (value, text) => {
      const item = ownerDocument.createElement('option');
      item.value = value;
      item.textContent = text;
      field.append(item);
      return item;
    };
    option('', '默认' + label);
    for (const value of values) option(String(value), displayValue(value));
    const mixed = option('mixed', '混合' + label);
    mixed.disabled = true;
    mixed.hidden = true;
    return field;
  }
  toolbar.append(
    formatSelect('fontFamily', '字体', THESIS_FONT_FAMILIES, String),
    formatSelect('fontSize', '字号', THESIS_FONT_SIZES, size => size + ' 磅')
  );

  const marks = ownerDocument.createElement('div');
  marks.className = 'manuscript-mini-marks';
  for (const [action, label, letter] of [['bold','加粗','B'], ['italic','斜体','I'], ['underline','下划线','U']]) {
    const button = ownerDocument.createElement('button');
    button.type = 'button';
    button.dataset.miniAction = action;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    button.title = label;
    button.textContent = letter;
    marks.append(button);
  }
  toolbar.append(marks);
  return toolbar;
}
