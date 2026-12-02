import { Editor, Extension, Plugin, StarterKit } from './vendor/thesis-editor/editor.js';
import { THESIS_PARAGRAPH_ATTRIBUTES } from './thesis-editor-format.js';
import { savedHeadingParagraph } from './manuscript-heading-format.js';
import { mountManuscriptMiniToolbar } from './manuscript-mini-toolbar.js';

// These headings derive their wording from the paper or chapter. Keep their selections,
// formatting and undo history separate from the manuscript body.
export function mountManuscriptHeadings(root, bodyEditor, tools, style, headings) {
  let active = null;
  const levels = new Map();
  const disabledForHeading = new Set();
  function syncControls(editor) {
    tools.syncEditorControls(root,editor);
    const select = root.querySelector('[data-thesis-heading]');
    if (select && levels.has(editor)) select.value = String(levels.get(editor));
  }
  function selectEditor(editor) {
    if (active === editor) return;
    active = editor;
    if (editor) {
      for (const control of root.querySelectorAll('[data-thesis-heading], [data-thesis-action="bullet-list"], [data-thesis-action="ordered-list"], [data-thesis-ribbon-panel="insert"] :is(button,input,select)')) {
        if (!control.disabled) {
          disabledForHeading.add(control);
          control.disabled = true;
        }
      }
    } else {
      for (const control of disabledForHeading) control.disabled = false;
      disabledForHeading.clear();
    }
    syncControls(editor || bodyEditor);
  }
  const selectBody = () => selectEditor(null);
  bodyEditor.on('focus',selectBody);
  const editors = headings.map(({element,text,level,format,onUpdate}) => {
    const paragraph = savedHeadingParagraph(format,text) || {type:'paragraph',content:text ? [{type:'text',text}] : []};
    element.replaceChildren();
    const headingFormat = Extension.create({
      name:'manuscriptHeadingFormat',
      addGlobalAttributes:() => [{types:['paragraph'],attributes:tools.formattingAttributes(THESIS_PARAGRAPH_ATTRIBUTES)}],
      addProseMirrorPlugins:() => [new Plugin({filterTransaction:tr => !tr.docChanged ||
        (tr.doc.childCount === 1 && tr.doc.firstChild.type.name === 'paragraph' && tr.doc.textContent === text &&
         tr.doc.firstChild.content.size === text.length)})],
    });
    const editor = new Editor({
      element, editable:bodyEditor.isEditable, content:{type:'doc',content:[paragraph]},
      extensions:[StarterKit.configure({trailingNode:false,link:false}),tools.thesisTextStyle,headingFormat,tools.thesisTypographyShortcuts],
      editorProps:{attributes:{class:'manuscript-heading-prose','aria-label':level === 1 ? '论文题目格式' : '章节标题格式',
        title:'选择标题文字以设置格式'}},
      onFocus:({editor}) => selectEditor(editor),
      onTransaction:({editor,transaction}) => {
        if (active === editor && (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet))
          syncControls(editor);
      },
      onUpdate:({editor}) => onUpdate(editor.getJSON().content[0]),
    });
    levels.set(editor,level);
    tools.setThesisEditorTypography(editor,style,level);
    return editor;
  });
  const removeMiniToolbar = mountManuscriptMiniToolbar(root,[bodyEditor,...editors],tools);
  return {
    get active() { return active; },
    formattingTarget() {
      if (active?.state.selection.empty) active.commands.selectAll();
      if (!active) {
        const {empty,$from} = bodyEditor.state.selection;
        if (empty && $from.parent.type.name === 'heading') {
          bodyEditor.commands.setTextSelection({from:$from.start(),to:$from.end()});
        }
      }
      return active || bodyEditor;
    },
    destroy() {
      removeMiniToolbar();
      bodyEditor.off('focus',selectBody);
      for (const editor of editors) editor.destroy();
    },
  };
}
