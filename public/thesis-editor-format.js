export const THESIS_FONT_FAMILIES = Object.freeze(['宋体', '黑体', '仿宋', '楷体', '微软雅黑', 'Times New Roman', 'Arial', 'Courier New']);
export const THESIS_FONT_SIZES = Object.freeze([8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48, 72]);
export const THESIS_LINE_HEIGHTS = Object.freeze([1, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3]);
export const THESIS_TEXT_ATTRIBUTES = Object.freeze(['fontFamily', 'fontSize', 'color', 'fontWeight']);
export const THESIS_PARAGRAPH_ATTRIBUTES = Object.freeze(['textAlign', 'lineHeight', 'firstLineIndent']);

export function thesisFormatValue(attribute, value) {
  if (!['number', 'string'].includes(typeof value) || typeof value === 'string' && !value.trim()) return null;
  switch (attribute) {
    case 'fontFamily':
      return typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()'-]{0,79}$/u.test(value) ? value : null;
    case 'fontWeight':
      return value === 'normal' || value === '400' ? 'normal' : null;
    case 'fontSize': {
      const points = Number(value);
      return points >= 6 && points <= 96 && Number.isInteger(points * 2) ? points : null;
    }
    case 'color':
      return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value.toUpperCase() : null;
    case 'textAlign':
      return ['left', 'center', 'right', 'justify'].includes(value) ? value : null;
    case 'lineHeight':
      return THESIS_LINE_HEIGHTS.includes(Number(value)) ? Number(value) : null;
    case 'firstLineIndent':
      return [0, 2].includes(Number(value)) ? Number(value) : null;
    default:
      return null;
  }
}

export function thesisFormatAttrs(keys, attrs) {
  return Object.fromEntries(keys.flatMap(key => {
    const value = thesisFormatValue(key, attrs?.[key]);
    return value === null ? [] : [[key, value]];
  }));
}

export function syncThesisFormatFields(root, format) {
  for (const field of root.querySelectorAll('[data-thesis-format],[data-format]')) {
    const key = field.dataset.thesisFormat || field.dataset.format, value = format[key];
    if (field.type === 'color') {
      field.value = value || '#000000';
      continue;
    }
    const selected = format.mixed?.includes(key) ? 'mixed' : String(value ?? '');
    if (['fontSize','fontFamily'].includes(key) && value != null && selected !== 'mixed' && !Array.from(field.options).some(option => option.value === selected)) {
      field.add(new Option(key === 'fontSize' ? selected + ' 磅' : selected,selected));
    }
    field.value = selected;
  }
}
