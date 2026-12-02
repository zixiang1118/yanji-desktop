import { thesisMathMl } from './thesis-editor.js';
import { escapeThesis } from './thesis-document.js';
import { thesisMediaToPng } from './thesis-materials.js';

const part = (tag, content) => `<m:${tag}>${content}</m:${tag}>`;
const mathText = text => part('r', part('t', escapeThesis(text)));

function officeMath(node) {
  if (!node) return '';
  const children = Array.from(node.children).filter(child => child.localName !== 'annotation');
  const values = children.map(officeMath);
  const [a, b, c] = values;
  switch (node.localName) {
    case 'mi': case 'mo': case 'mn': case 'mtext': case 'ms': return mathText(node.textContent);
    case 'mfrac': return part('f', part('num', a) + part('den', b));
    case 'msqrt': return part('rad', '<m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>' + part('e', values.join('')));
    case 'mroot': return part('rad', part('deg', b) + part('e', a));
    case 'msub': return part('sSub', part('e', a) + part('sub', b));
    case 'msup': return part('sSup', part('e', a) + part('sup', b));
    case 'msubsup': return part('sSubSup', part('e', a) + part('sub', b) + part('sup', c));
    case 'munder': return part('limLow', part('e', a) + part('lim', b));
    case 'mover': return part('limUpp', part('e', a) + part('lim', b));
    case 'munderover': return part('limUpp', part('e', part('limLow', part('e', a) + part('lim', b))) + part('lim', c));
    case 'mtable': return part('m', values.join(''));
    case 'mtr': return part('mr', values.join(''));
    case 'mtd': return part('e', values.join(''));
    case 'mspace': return mathText(' ');
    default: return values.join('');
  }
}

export async function thesisExportMath(latex, displayMode, format) {
  if (format === 'docx') {
    const math = thesisMathMl(latex, displayMode);
    if (!math) throw Error('公式解析失败，请在文稿中检查 LaTeX。');
    return { omml: part('oMath', officeMath(math)) };
  }
  const { renderMathSvg } = await import('./vendor/thesis-editor/math-svg.js');
  const rendered = renderMathSvg(latex, displayMode);
  const svg = new DOMParser().parseFromString(rendered, 'image/svg+xml').documentElement;
  if (svg.localName !== 'svg') throw Error('公式图形格式无效。');
  const [, , width, height] = svg.getAttribute('viewBox').split(/\s+/).map(Number);
  if (!(width > 0 && height > 0)) throw Error('公式尺寸无效。');
  const scale = Math.min(0.026, 1100 / width, 450 / height);
  const w = Math.ceil(width * scale), h = Math.ceil(height * scale);
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.removeAttribute('style');
  const markup = new XMLSerializer().serializeToString(svg);
  return { png: await thesisMediaToPng(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })), aspect: w / h, mathHeight: h };
}
