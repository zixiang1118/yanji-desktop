import { Decoration, DecorationSet, Editor, Extension, Mark, Node, Plugin, StarterKit, TableKit, katex, mergeAttributes } from './vendor/thesis-editor/editor.js';
import { blockId, thesisDocumentIndex, thesisHasFigure, thesisId, thesisInlineEntries } from './thesis-document.js';
import { formatManuscriptKeywords, manuscriptKeywordPrefix } from './manuscript-keywords.js';
import { thesisFigureMedia } from './thesis-materials.js';
import { SHU_THESIS_STYLE, thesisCitationText, thesisFormat } from './thesis-format.js';
import { thesisTableLayout } from './thesis-table-layout.js';
import { THESIS_PARAGRAPH_ATTRIBUTES, THESIS_TEXT_ATTRIBUTES, syncThesisFormatFields, thesisFormatValue } from './thesis-editor-format.js';
export { syncThesisFormatFields } from './thesis-editor-format.js';
import { mountThesisEditorContextMenu } from './thesis-editor-context-menu.js';
import { thesisPagination } from './thesis-editor-pagination.js';

export function renderThesisMath(element, latex, displayMode = false) {
  try { katex.render(latex, element, { displayMode, trust: false, strict: 'ignore', maxExpand: 300, maxSize: 20 }); }
  catch {
    element.classList.add('thesis-math-invalid');
    element.textContent = latex || '待补公式';
  }
}

export function validateThesisMath(latex, displayMode = false) {
  katex.renderToString(latex, { displayMode, trust: false, strict: 'ignore', maxExpand: 300, maxSize: 20 });
}

export function thesisMathMl(latex, displayMode) {
  const markup = katex.renderToString(latex, { displayMode, trust: false, output: 'mathml', strict: 'ignore', maxExpand: 300, maxSize: 20 });
  return new DOMParser().parseFromString(markup, 'text/html').querySelector('math');
}

const taskAttrs = { taskKey:'', priority:'', impact:'', remaining:'' };
const defaults = {
  thesisFigure: { thesisId: '', kind: 'image', assetId: '', datasetId: '', tableId: '', diagram: null, svg: '', sourceId:'', sourceFigureId:'', sourceCredit:'', placeholder: false, caption: '', missing: '', chartType: 'bar', x: '', y: '', xLabel: '', yLabel: '', width: 100, ...taskAttrs },
  thesisTable: { thesisId: '', caption: '', missing: '', ...taskAttrs },
  thesisEquation: { thesisId: '', latex: '', caption: '', missing: '', ...taskAttrs },
  thesisPending: { thesisId: '', suggested: false, label: '', detail: '', category: '', ...taskAttrs },
  thesisCitation: { refId: '', page: null },
  thesisCrossref: { targetId: '' },
  thesisInlineMath: { latex: '' }
};

function spec(defaultValues) {
  return Object.fromEntries(Object.entries(defaultValues).map(([name, value]) => [name, {
    default: value,
    parseHTML(element) {
      const data = element.getAttribute(`data-thesis-${name.toLowerCase()}`);
      if (!data || data.length > 265000) return value;
      try { return JSON.parse(data); } catch { return value; }
    },
    renderHTML: attrs => attrs[name] === value ? {} : { [`data-thesis-${name.toLowerCase()}`]: JSON.stringify(attrs[name]) }
  }]));
}

const formattingParagraphs = ['paragraph', 'heading'];
const keywordAttribute = {types:['paragraph'],attributes:spec({keywordFormatted:false})};
const textStyleName = 'thesisTextStyle';
const formatCss = {
  fontFamily: ['font-family', value => `"${value}"`],
  fontSize: ['font-size', value => `${value}pt`],
  fontWeight: ['font-weight', String],
  color: ['color', String],
  textAlign: ['text-align', String],
  lineHeight: ['line-height', String],
  firstLineIndent: ['text-indent', value => `${value}em`],
};

function readFormattingAttribute(element, attribute) {
  const [property] = formatCss[attribute];
  let value = element.style.getPropertyValue(property).trim();
  if (attribute === 'fontFamily') value = value.split(',')[0].trim().replace(/^["']|["']$/g, '');
  if (attribute === 'fontSize') {
    if (value.endsWith('pt')) value = value.slice(0, -2);
    else if (value.endsWith('px')) value = Math.round(parseFloat(value) * 1.5) / 2;
  }
  if (attribute === 'lineHeight' && value.endsWith('%')) value = parseFloat(value) / 100;
  if (attribute === 'color') {
    const channels = /^rgb\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\s*\)$/i.exec(value)?.slice(1);
    if (channels?.every(channel => Number(channel) <= 255)) {
      value = '#' + channels.map(channel => Number(channel).toString(16).padStart(2, '0')).join('');
    }
  }
  if (attribute === 'firstLineIndent') value = value === '0px' ? '0' : value.replace(/em$/, '');
  return thesisFormatValue(attribute, value);
}

export function formattingAttributes(attributes) {
  return Object.fromEntries(attributes.map(attribute => [attribute, {
    default: null,
    parseHTML: element => readFormattingAttribute(element, attribute),
    renderHTML(attrs) {
      const value = thesisFormatValue(attribute, attrs[attribute]);
      if (value === null) return {};
      const [property, serialize] = formatCss[attribute];
      return { style:`${property}: ${serialize(value)}`, ...(attribute === 'color' ? { 'data-thesis-ink':value } : {}) };
    }
  }]));
}

export const thesisTextStyle = Mark.create({
  name: textStyleName,
  addAttributes: () => formattingAttributes(THESIS_TEXT_ATTRIBUTES),
  parseHTML() {
    return [{ tag:'span[style]', getAttrs: element => THESIS_TEXT_ATTRIBUTES.some(
      attribute => readFormattingAttribute(element, attribute) !== null
    ) ? null : false }];
  },
  renderHTML({ HTMLAttributes }) { return ['span', HTMLAttributes, 0]; },
});

function selectedParagraphs(state) {
  const { doc, selection } = state;
  const paragraphs = new Map();
  if (selection.empty) {
    const position = selection.$from;
    for (let depth = position.depth; depth > 0; depth--) {
      const node = position.node(depth);
      if (formattingParagraphs.includes(node.type.name)) paragraphs.set(position.before(depth), node);
    }
    return paragraphs;
  }
  for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!formattingParagraphs.includes(node.type.name)) return;
      paragraphs.set(pos, node);
      return false;
    });
  }
  return paragraphs;
}

export function setThesisParagraphFormat(editor, attribute, value) {
  if (!editor || !THESIS_PARAGRAPH_ATTRIBUTES.includes(attribute)) return false;
  const next = thesisFormatValue(attribute, value);
  if (next === null && value != null && value !== '') return false;
  const { state, view } = editor;
  const tr = state.tr;
  for (const [pos, node] of selectedParagraphs(state)) {
    if (node.attrs[attribute] !== next) tr.setNodeMarkup(pos, undefined, { ...node.attrs, [attribute]:next });
  }
  if (tr.docChanged) {
    if (state.selection.empty && state.storedMarks) tr.setStoredMarks(state.storedMarks);
    view.dispatch(tr);
  }
  return tr.docChanged;
}

export function setThesisTextFormat(editor, attribute, value) {
  if (!editor || !THESIS_TEXT_ATTRIBUTES.includes(attribute)) return false;
  const next = thesisFormatValue(attribute, value);
  if (next === null && value != null && value !== '') return false;
  const { state, view } = editor;
  const { doc, selection } = state;
  const type = state.schema.marks[textStyleName], tr = state.tr;
  const updatedMark = marks => {
    const attrs = { ...type.isInSet(marks)?.attrs, [attribute]:next };
    return THESIS_TEXT_ATTRIBUTES.some(key => attrs[key] != null) ? type.create(attrs) : null;
  };
  if (selection.empty) {
    const mark = updatedMark(state.storedMarks ?? selection.$from.marks());
    tr.removeStoredMark(type);
    if (mark) tr.addStoredMark(mark);
  } else for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isText) return;
      const current = type.isInSet(node.marks);
      if ((current?.attrs[attribute] ?? null) === next) return;
      const start = Math.max(pos, $from.pos), end = Math.min(pos + node.nodeSize, $to.pos);
      tr.removeMark(start, end, type);
      const mark = updatedMark(node.marks);
      if (mark) tr.addMark(start, end, mark);
    });
  }
  if (tr.docChanged || tr.storedMarksSet) view.dispatch(tr);
  return tr.docChanged || tr.storedMarksSet;
}

export function clearThesisTextFormat(editor) {
  if (!editor) return false;
  const { state, view } = editor, { selection, schema } = state;
  const tr = state.tr;
  for (const name of [textStyleName, 'bold', 'italic', 'underline', 'strike']) {
    const mark = schema.marks[name];
    if (!mark) continue;
    if (selection.empty) tr.removeStoredMark(mark);
    else for (const { $from, $to } of selection.ranges) tr.removeMark($from.pos, $to.pos, mark);
  }
  if (tr.docChanged || tr.storedMarksSet) view.dispatch(tr);
  return tr.docChanged || tr.storedMarksSet;
}

const typography = new WeakMap();
export function setThesisEditorTypography(editor, style, headingLevel = 0) {
  typography.set(editor,{style:{...SHU_THESIS_STYLE,...style},headingLevel});
}

const eastAsian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF01-\uFF60]/u;
const western = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\d]/u;

function visitSelectionText(editor, visit) {
  const {selection,storedMarks,doc} = editor.state;
  if (selection.empty) {
    const position = selection.$from;
    const before = position.nodeBefore, after = position.nodeAfter;
    const char = before?.isText ? Array.from(before.text.slice(-2)).at(-1) : after?.isText ? Array.from(after.text.slice(0,2))[0] : '';
    visit(position,storedMarks ?? position.marks(),char,position.pos,position.pos);
    return;
  }
  for (const {$from,$to} of selection.ranges) {
    doc.nodesBetween($from.pos,$to.pos,(node,pos) => {
      if (node.isText) {
        const from = Math.max($from.pos,pos), to = Math.min($to.pos,pos+node.nodeSize);
        if (from < to) visit(doc.resolve(from),node.marks,node.text.slice(from-pos,to-pos),from,to);
      } else if (node.isTextblock && !node.content.size) visit(doc.resolve(pos+1),[],'',pos+1,pos+1);
    });
  }
}

function inheritedType(editor, position) {
  const {style,headingLevel} = typography.get(editor) || {style:SHU_THESIS_STYLE,headingLevel:0};
  const level = position.parent.type.name === 'heading' ? position.parent.attrs.level : headingLevel;
  const outer = headingLevel && style.outerHeadings?.[headingLevel-1];
  if (outer) return {east:outer.eastAsiaFont,latin:outer.font,size:outer.size,bold:outer.bold};
  let table = false;
  for (let depth = position.depth; depth > 0; depth--) {
    if (['tableCell','tableHeader'].includes(position.node(depth).type.name)) {
      table = position.node(depth).type.name;
      break;
    }
  }
  return {
    latin:level ? style.headingLatinFonts?.[level-1] || style.latinFont : style.latinFont,
    east:level ? style.headingFonts?.[level-1] || style.headingFont : style.font,
    size:(level ? style.headingSizes[level-1] : table ? style.tableSize : style.size) / 2,
    bold:level ? style.headingBold[level-1] : table === 'tableHeader',
  };
}

export function toggleThesisBold(editor) {
  if (!editor) return false;
  const {state,view} = editor, tr = state.tr;
  const {bold,thesisTextStyle:style} = state.schema.marks;
  const enable = thesisEditorFormatting(editor).fontWeight !== 'bold';
  visitSelectionText(editor,(position,marks,_text,from,to) => {
    const attrs = {...style.isInSet(marks)?.attrs,fontWeight:null};
    if (!enable && inheritedType(editor,position).bold) attrs.fontWeight = 'normal';
    const nextStyle = THESIS_TEXT_ATTRIBUTES.some(key => attrs[key] != null) ? style.create(attrs) : null;
    if (state.selection.empty) {
      tr.removeStoredMark(bold).removeStoredMark(style);
      if (enable) tr.addStoredMark(bold.create());
      if (nextStyle) tr.addStoredMark(nextStyle);
    } else if (from < to) {
      tr.removeMark(from,to,bold).removeMark(from,to,style);
      if (enable) tr.addMark(from,to,bold.create());
      if (nextStyle) tr.addMark(from,to,nextStyle);
    }
  });
  if (tr.docChanged || tr.storedMarksSet) view.dispatch(tr);
  return tr.docChanged || tr.storedMarksSet;
}

export const thesisTypographyShortcuts = Extension.create({
  name:'thesisTypographyShortcuts',priority:110,
  addKeyboardShortcuts() { return {'Mod-b':() => toggleThesisBold(this.editor)}; },
});

export function thesisEditorFormatting(editor) {
  const result = { mixed:[] };
  const read = (keys, formats) => {
    for (const key of keys) {
      const values = new Set(formats.map(attrs => attrs?.[key] ?? null));
      if (values.size > 1) result.mixed.push(key);
      result[key] = values.size === 1 ? values.values().next().value : null;
    }
  };
  const formats = [];
  if (editor) {
    visitSelectionText(editor,(position,marks,text) => {
      const base = inheritedType(editor,position), attrs = editor.state.schema.marks[textStyleName].isInSet(marks)?.attrs;
      const family = thesisFormatValue('fontFamily',attrs?.fontFamily);
      const fonts = family ? [family] : [
        ...(eastAsian.test(text) || !text ? [base.east] : []),
        ...(western.test(text) || text && !eastAsian.test(text) ? [base.latin] : []),
      ];
      for (const fontFamily of fonts) formats.push({fontFamily,fontSize:thesisFormatValue('fontSize',attrs?.fontSize) ?? base.size,color:thesisFormatValue('color',attrs?.color),
        fontWeight:attrs?.fontWeight === 'normal' ? 'normal' : base.bold || editor.state.schema.marks.bold?.isInSet(marks) ? 'bold' : 'normal'});
    });
  }
  read(THESIS_TEXT_ATTRIBUTES, formats);
  read(THESIS_PARAGRAPH_ATTRIBUTES, editor ? Array.from(selectedParagraphs(editor.state).values(), node => node.attrs) : []);
  return result;
}

export function syncEditorControls(root, instance) {
  const tableTools = root.querySelector('[data-thesis-table-tools]');
  if (tableTools) tableTools.hidden = !instance.isActive('table');
  const heading = root.querySelector('[data-thesis-heading]');
  if (heading) heading.value = String(instance.getAttributes('heading').level || 0);
  const format = thesisEditorFormatting(instance);
  syncThesisFormatFields(root,format);
  root.querySelector('[data-thesis-action="bold"]')?.setAttribute('aria-pressed',format.mixed.includes('fontWeight') ? 'mixed' : String(format.fontWeight === 'bold'));
  for (const action of ['italic', 'underline', 'bullet-list', 'ordered-list']) {
    const type = { 'bullet-list':'bulletList', 'ordered-list':'orderedList' }[action] || action;
    root.querySelector(`[data-thesis-action="${action}"]`)?.setAttribute('aria-pressed', String(instance.isActive(type)));
  }
  for (const button of root.querySelectorAll('[data-thesis-action^="align-"]')) {
    button.setAttribute('aria-pressed', String(button.dataset.thesisAction === 'align-' + format.textAlign));
  }
  for (const action of ['undo','redo']) {
    const button = root.querySelector(`[data-thesis-action="${action}"]`);
    if (button) button.disabled = !instance.can()[action]();
  }
}

const documentIds = Extension.create({
  name: 'thesisDocumentIds',
  addGlobalAttributes() {
    return [
      { types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'codeBlock', 'horizontalRule'], attributes: spec({ thesisId: '' }) },
      { types: ['heading'], attributes: spec({ role: 'other', numbered: true, imported: false }) },
        keywordAttribute,
      { types: formattingParagraphs, attributes: formattingAttributes(THESIS_PARAGRAPH_ATTRIBUTES) }
    ];
  },
  addProseMirrorPlugins() {
    const { paper } = this.options;
    return [new Plugin({
      props: {
        decorations(state) {
          const index = thesisDocumentIndex(state.doc.toJSON(), paper.materials);
          const chapters = new Map(index.chapters.map(chapter => [chapter.id, chapter.number]));
          const tableStyle = thesisFormat(paper).style.tableStyle;
          const decorations = [];
          let abstract = false;
          state.doc.forEach((node, pos) => {
            if (node.type.name === 'heading') abstract = node.attrs.role === 'abstract';
            const id = blockId(node);
            const attributes = id ? { 'data-thesis-anchor': id } : {};
            if (abstract && node.type.name === 'paragraph') attributes['data-thesis-abstract'] = '';
            if (node.type.name === 'paragraph' && manuscriptKeywordPrefix(node.textContent)) attributes['data-thesis-keywords'] = '';
            if (chapters.has(id)) attributes['data-thesis-number'] = chapters.get(id);
            if (index.bibliographyBlocks.has(id) || node.type.name === 'thesisPending' || node.type.name === 'thesisFigure' && !thesisHasFigure(node.attrs) && !node.attrs.placeholder) {
              attributes.class = 'thesis-suppressed';
            }
            if (node.type.name === 'thesisTable' && node.firstChild?.firstChild) {
              const table = node.firstChild, columns = table.firstChild.childCount;
              attributes['data-thesis-table-style'] = tableStyle;
              attributes.style = `--thesis-table-columns:${columns}`;
              const rows = [];
              let merged = false;
              table.forEach(row => {
                const cells = [];
                row.forEach(cell => {
                  cells.push(cell.textContent);
                  if (cell.attrs.colspan > 1 || cell.attrs.rowspan > 1) merged = true;
                });
                rows.push(cells);
              });
              if (!merged) {
                const { alignments, columnWeights } = thesisTableLayout(rows);
                const sum = columnWeights.reduce((total,size) => total + size,0);
                table.forEach((row,rowOffset,rowIndex) => row.forEach((cell,cellOffset,column) => {
                  const start = pos + 3 + rowOffset + cellOffset;
                  const attrs = { 'data-thesis-align':alignments[column] || 'left' };
                  if (rowIndex === 0 && columnWeights[column] && !cell.attrs.colwidth?.some(Boolean)) {
                    attrs.style = `width:${(columnWeights[column] / sum * 100).toFixed(2)}%`;
                  }
                  decorations.push(Decoration.node(start,start + cell.nodeSize,attrs));
                }));
              }
            }
            if (Object.keys(attributes).length) decorations.push(Decoration.node(pos, pos + node.nodeSize, attributes));
          });
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            for (const { from, to, source } of thesisInlineEntries(node.text, index)) {
              const anchor = pos + from;
              decorations.push(Decoration.inline(anchor, pos + to, { class:'thesis-suppressed' }));
              if (source) decorations.push(Decoration.widget(anchor, () => {
                const button = openButton('source', source.id, `[${index.cited.get(source.id)?.number ?? ''}]`, 'thesis-inline-link');
                return labelled(button, 'citation', source.id);
              }, { stopEvent:event => event.type === 'click', ignoreSelection:true }));
            }
          });
          return DecorationSet.create(state.doc, decorations);
        }
      },
      appendTransaction(transactions, _old, next) {
        if (!transactions.some(transaction => transaction.docChanged)) return null;
        const seen = new Set();
        const updates = [];
        next.doc.forEach((node, pos) => {
          if (node.type.name === 'table') {
            updates.push({ pos, node, replace: true, id: thesisId() });
            return;
          }
          if (!Object.hasOwn(node.attrs, 'thesisId')) return;
          const id = node.attrs.thesisId;
          if (!id || seen.has(id)) updates.push({ pos, node, id: thesisId() });
          seen.add(id);
        });
        if (!updates.length) return null;
        const transaction = next.tr;
        for (const { pos, node, replace, id } of updates.reverse()) {
          if (replace) transaction.replaceWith(pos, pos + node.nodeSize, next.schema.nodes.thesisTable.create({ thesisId: id }, node));
          else transaction.setNodeMarkup(pos, undefined, { ...node.attrs, thesisId: id });
        }
        return transaction;
      }
    })];
  }
});

function openButton(name, id, text, className = 'thesis-widget-action') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.dataset.thesisAction = name;
  button.dataset.id = id;
  button.textContent = text;
  return button;
}

function labelled(element, kind, id) {
  element.dataset.thesisLabel = kind;
  element.dataset.id = id;
  return element;
}

function figureView(node, options) {
  const attrs = node.attrs;
  const body = document.createElement('div');
  body.className = 'thesis-figure-media';
  if (attrs.placeholder && !thesisHasFigure(attrs)) {
    body.classList.add('thesis-figure-placeholder');
    body.textContent = attrs.missing || '待补绘图资料';
    return { body, destroy() {} };
  }
  let closed = false, objectUrl = '';
  thesisFigureMedia(attrs, options.paper, options.readFile).then(blob => {
    if (closed || !blob) return;
    const image = document.createElement('img');
    image.alt = attrs.caption || '论文插图';
    image.style.width = `${Math.min(100, Math.max(25, attrs.width || 100))}%`;
    objectUrl = URL.createObjectURL(blob);
    image.src = objectUrl;
    body.replaceChildren(image);
  }).catch(() => { if (!closed) body.replaceChildren(); });
  const state = document.createElement('span');
  state.textContent = thesisHasFigure(attrs) ? '加载插图…' : '';
  body.append(state);
  return { body, destroy() { closed = true; if (objectUrl) URL.revokeObjectURL(objectUrl); } };
}

function createWidget(name, options) {
  const inline = ['thesisCitation', 'thesisCrossref', 'thesisInlineMath'].includes(name);
  const table = name === 'thesisTable';
  const tag = inline ? 'span' : 'figure';
  return Node.create({
    name, inline, group: inline ? 'inline' : 'block', ...(table ? { content: 'table', isolating: true } : { atom: true }),
    selectable: true, draggable: !inline && !table,
    addAttributes: () => spec(defaults[name]),
    parseHTML: () => [{ tag: `${tag}[data-thesis-node="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes, { 'data-thesis-node': name }), ...(table ? [0] : [])],
    addNodeView() {
      return ({ node, getPos }) => {
        const dom = document.createElement(tag);
        dom.className = `thesis-widget thesis-widget-${name.slice(6).toLowerCase()}`;
        if (!table) dom.contentEditable = 'false';
        const attrs = node.attrs;
        const id = attrs.thesisId || '';
        if (id) dom.dataset.thesisAnchor = id;
        const editableButton = () => openButton('edit-object', id, '编辑');
        let cleanup, contentDOM;
        if (name === 'thesisFigure' || name === 'thesisTable' || name === 'thesisEquation') {
          const caption = document.createElement('figcaption');
          caption.className = 'thesis-object-caption';
          caption.contentEditable = 'false';
          const title = labelled(document.createElement('span'), 'object', id);
          title.textContent = attrs.caption || '';
          caption.append(title, editableButton());
          if (table) {
            contentDOM = document.createElement('div');
            contentDOM.className = 'thesis-table-scroll';
            dom.append(caption, contentDOM);
          } else if (name === 'thesisFigure') {
            const figure = figureView(node, options);
            cleanup = figure.destroy;
            dom.append(figure.body, caption);
            if (attrs.sourceCredit) {
              const credit = document.createElement('small');
              credit.textContent = attrs.sourceCredit;
              dom.append(credit);
            }
          } else {
            const math = document.createElement('div');
            math.className = 'thesis-display-math';
            renderThesisMath(math, attrs.latex, true);
            dom.append(math, caption);
          }
        } else if (name === 'thesisPending') {
          dom.setAttribute('aria-hidden', 'true');
        } else if (name === 'thesisCitation') {
          const button = openButton('source', attrs.refId, '引用', 'thesis-inline-link');
          button.dataset.page = attrs.page || '';
          dom.append(labelled(button, 'citation', attrs.refId));
        } else if (name === 'thesisCrossref') {
          dom.append(labelled(openButton('jump', attrs.targetId, '交叉引用', 'thesis-inline-link'), 'crossref', attrs.targetId));
        } else {
          const edit = openButton('edit-inline-math', '', '', 'thesis-inline-math');
          edit.setAttribute('aria-label', '编辑行内公式');
          edit.addEventListener('pointerdown', () => { edit.dataset.pos = String(getPos()); });
          edit.addEventListener('focus', () => { edit.dataset.pos = String(getPos()); });
          renderThesisMath(edit, attrs.latex);
          dom.append(edit);
        }
        return { dom, ...(contentDOM ? { contentDOM } : {}), stopEvent: event => Boolean(event.target?.closest?.('button')), ignoreMutation: mutation => !contentDOM || mutation.type !== 'selection' && !contentDOM.contains(mutation.target), destroy: cleanup };
      };
    }
  });
}

function applyPaperStyle(sheet, style) {
  if (!sheet) return;
  const pt = twips => `${twips / 20}pt`;
  const size = halfPoints => `${halfPoints / 2}pt`;
  const align = value => value === 'both' ? 'justify' : value;
  const leading = (units, rule) => rule === 'auto' ? String(units / 240) : rule === 'atLeast' ? `max(1em, ${pt(units)})` : pt(units);
  const font = name => JSON.stringify(String(name));
  const set = (name, value) => sheet.style.setProperty('--thesis-' + name, value);
  set('body-font', [font(style.latinFont), font(style.font), 'SimSun', '"Songti SC"', 'serif'].join(', '));
  set('heading-font', [font(style.latinFont), font(style.headingFont), 'SimHei', '"Heiti SC"', 'sans-serif'].join(', '));
  set('body-size', size(style.size));
  set('body-line', leading(style.line, style.lineRule));
  set('abstract-line', leading(style.abstractLine, style.abstractLineRule));
  set('body-indent', pt(style.firstLine));
  set('body-align', align(style.alignment));
  set('paragraph-after', pt(style.paragraphAfter));
  set('caption-size', size(style.captionSize));
  set('table-size', size(style.tableSize));
  set('reference-hanging', pt(style.referenceHanging));
  for (let level = 0; level < 3; level++) {
    const key = 'h' + (level + 1);
    set(key + '-font',[font(style.headingLatinFonts?.[level] || style.latinFont),font(style.headingFonts?.[level] || style.headingFont),'SimHei','sans-serif'].join(', '));
    set(key + '-size', size(style.headingSizes[level]));
    set(key + '-align', align(style.headingAlign[level]));
    set(key + '-weight', style.headingBold[level] ? '700' : '400');
    set(key + '-before', pt(style.headingBefore[level]));
    set(key + '-after', pt(style.headingAfter[level]));
  }
  style.outerHeadings?.forEach((heading,index) => {
    const key = index ? 'section-title' : 'paper-title';
    set(key+'-font',[font(heading.font),font(heading.eastAsiaFont),'serif'].join(', '));
    set(key+'-size',heading.size+'pt');
    set(key+'-weight',heading.bold ? '700' : '400');
  });
  // On a narrow canvas, keep each margin proportional to the visible A4 width.
  const a4WidthTwips = 210 / 25.4 * 1440;
  for (const [side, margin] of Object.entries(style.margins)) {
    set('margin-' + side, `min(${pt(margin)}, ${100 * margin / a4WidthTwips}%)`);
  }
  sheet.toggleAttribute('data-thesis-chapter-pages', Boolean(style.chapterPageBreak));
}

export function createThesisEditor({ element, paper, readFile, onUpdate, onTransaction, notify, sectionDocument = false, editable = true }) {
  const style = thesisFormat(paper).style;
  applyPaperStyle(element?.closest('.thesis-paper'), style);
  const documentExtensions = sectionDocument ? [Extension.create({
    name:'sectionParagraphFormatting',
    addGlobalAttributes: () => [keywordAttribute,{types:formattingParagraphs, attributes:formattingAttributes(THESIS_PARAGRAPH_ATTRIBUTES)}],
  })] : [documentIds.configure({ paper }), ...Object.keys(defaults).map(name => createWidget(name, { paper, readFile }))];
  const editor = new Editor({
    element, content: formatManuscriptKeywords(paper.doc), editable,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false }, trailingNode: false }),
      TableKit.configure({ table: { resizable: false } }), ...documentExtensions, thesisTextStyle, thesisTypographyShortcuts, thesisPagination
    ],
    editorProps: { attributes: { class: 'thesis-prose', 'aria-label': '论文正文' } },
    onUpdate, onTransaction
  });
  setThesisEditorTypography(editor,style);
  const manuscript = element?.closest('.thesis-manuscript');
  if (manuscript) {
    const closeContextMenu = mountThesisEditorContextMenu({
      editor, notify,
      isEnabled: () => editor.isEditable && (sectionDocument || manuscript.dataset.thesisChatLayout === 'floating'),
      getFormatting: thesisEditorFormatting,
      setTextFormat: setThesisTextFormat,
      setParagraphFormat: setThesisParagraphFormat,
      clearTextFormat: clearThesisTextFormat, toggleBold:toggleThesisBold
    });
    editor.on('destroy', closeContextMenu);
  }
  return editor;
}

export function editThesisNode(editor, id, attrs, { remove = false, position } = {}) {
  let found = null;
  if (Number.isInteger(position)) {
    const node = editor.state.doc.nodeAt(position);
    if (node?.type.name === 'thesisInlineMath') found = { pos: position, node };
  } else editor.state.doc.forEach((node, pos) => { if (node.attrs.thesisId === id) found = { pos, node }; });
  if (!found) return false;
  const { node, pos } = found;
  const tr = editor.state.tr;
  if (remove) tr.delete(pos, pos + node.nodeSize);
  else tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
  editor.view.dispatch(tr);
  return true;
}

export function labelThesisEditor(editor, index, citationStyle) {
  const dom = editor.view.dom;
  for (const element of dom.querySelectorAll('[data-thesis-label]')) {
    const id = element.dataset.id;
    const kind = element.dataset.thesisLabel;
    const object = index.labels.get(id);
    const reference = index.cited.get(id);
    const label = kind === 'citation' ? thesisCitationText(reference, Number(element.dataset.page) || null, citationStyle)
      : kind === 'crossref' ? object?.label || ''
        : object ? `${object.label}${object.caption ? '  ' + object.caption : ''}` : '';
    if (element.textContent !== label) element.textContent = label;
    if (kind !== 'object') element.hidden = !label;
  }
}
export { mountManuscriptHeadings } from './manuscript-heading-editor.js';
