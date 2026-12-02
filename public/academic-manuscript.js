import { academicPlainDoc } from './academic-manuscript-data.js';
import { DEFAULT_ACADEMIC_PDF_LAYOUT, templateParagraphStyle } from './academic-export-format.js';
import { journalExportProfile } from './academic-journal-layouts.js';
import {formatManuscriptKeywords} from './manuscript-keywords.js';
import { reviseAcademicRichSection, writingSections } from './writing-workflow.js';
import { escapeThesis as esc, thesisWordCount } from './thesis-document.js';
import { THESIS_TEXT_ATTRIBUTES } from './thesis-editor-format.js';
import { THESIS_ZOOM, thesisViews } from './thesis-view.js';
import { thesisFormat } from './thesis-format.js';

const commands = {undo:'undo',redo:'redo',bold:'toggleBold',italic:'toggleItalic',underline:'toggleUnderline',
  'bullet-list':'toggleBulletList','ordered-list':'toggleOrderedList','add-row':'addRowAfter','delete-row':'deleteRow',
  'add-column':'addColumnAfter','delete-column':'deleteColumn'};

function academicManuscriptStyle(paper,sectionId) {
  const {template,referenceTemplate,exportTemplate} = paper.academic;
  const chosen = (exportTemplate || referenceTemplate)?.layout;
  const layout = chosen?.styles || chosen?.page ? chosen : journalExportProfile(template.id,paper.journal || template.name)?.layout || DEFAULT_ACADEMIC_PDF_LAYOUT;
  const role = writingSections(paper).find(section => section.id === sectionId)?.role;
  const paragraphStyle = key => templateParagraphStyle(layout.styles,key);
  const body = paragraphStyle(role === 'abstract' ? 'abstract' : 'body');
  const heading = [1,2,3].map(level => paragraphStyle('heading'+level));
  return {font:body.eastAsiaFont,latinFont:body.font,size:body.size*2,tableSize:paragraphStyle('tableText').size*2,
    headingFonts:heading.map(style => style.eastAsiaFont),headingLatinFonts:heading.map(style => style.font),
    headingSizes:heading.map(style => style.size*2),headingBold:heading.map(style => style.bold),
    outerHeadings:[paragraphStyle('title'),role === 'abstract' && layout.styles?.abstractLabel ? paragraphStyle('abstractLabel') : heading[0]]};
}

export function academicManuscriptMarkup({paper,sectionId,icon = () => '',busy = false}) {
  const plan = writingSections(paper), selected = plan.find(section => section.id === sectionId) || plan[0];
  const {editorRibbon} = thesisViews(icon);
  const insertTools = `<div class="thesis-ribbon-group"><button type="button" class="thesis-button" data-thesis-action="insert-table" aria-label="插入表格">${icon('table')}<span>表格</span></button></div>`;
  return `<div class="academic-manuscript thesis-workbench" data-academic-manuscript data-section="${esc(selected.id)}" ${busy ? 'data-readonly' : ''}>
    <section class="thesis-manuscript" data-paginate-document aria-label="论文文稿">
      <div class="thesis-manuscript-bar">
        <div class="thesis-manuscript-actions"><label class="academic-manuscript-section-picker">章节
          <select aria-label="选择文稿章节" data-manuscript-section-picker>${plan.map(({id,label}) => `<option value="${esc(id)}" ${id === selected.id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
        </label><span class="academic-manuscript-status" data-manuscript-status role="status">${busy ? '协作进行中，文稿只读' : ''}</span></div>
        <div class="thesis-manuscript-actions"><span class="thesis-word-count">本章字数 <strong data-manuscript-words></strong></span>
          <button type="button" class="thesis-button" data-academic-action="export-word" ${busy ? 'disabled' : ''}>${icon('download')}<span>导出 Word</span></button></div>
      </div>
      <div class="thesis-document-layout">
        <aside class="thesis-outline" aria-label="章节目录"><h2>章节目录</h2>${plan.map(({id,label}) => `<button type="button" class="thesis-chapter" data-manuscript-section="${esc(id)}" ${id === selected.id ? 'aria-current="true"' : ''}>${esc(label)}</button>`).join('')}</aside>
        <div class="thesis-document-work">${editorRibbon(100,'home',insertTools)}
          <div class="thesis-paper-scroll" tabindex="0" role="region" aria-label="论文正文滚动区"><section class="thesis-paper">
            <h2 class="thesis-paper-title">${esc(paper.title)}</h2><h3 class="academic-manuscript-section-title">${esc(selected.label)}</h3>
            <div data-thesis-editor aria-busy="true"></div><div data-thesis-bibliography></div>
          </section></div>
        </div>
      </div>
    </section></div>`;
}

export function mountAcademicManuscript({root,paper,save,toast,onSectionChange,view = {}}) {
  const host = root.querySelector('[data-academic-manuscript]'), id = host.dataset.section;
  const element = host.querySelector('[data-thesis-editor]'), status = host.querySelector('[data-manuscript-status]');
  const words = host.querySelector('[data-manuscript-words]'), scroll = host.querySelector('.thesis-paper-scroll');
  const editable = !host.hasAttribute('data-readonly');
  const events = new AbortController(), {signal} = events;
  let editor, headingEditors, tools, timer, dirty = false, zoom = view.zoom ?? THESIS_ZOOM.normal;

  function applyZoom() {
    scroll.style.setProperty('--thesis-paper-zoom',zoom / 100);
    host.querySelector('[data-thesis-zoom-value]').textContent = zoom + '%';
    host.querySelector('[data-thesis-action="zoom-out"]').disabled = zoom === THESIS_ZOOM.min;
    host.querySelector('[data-thesis-action="zoom-in"]').disabled = zoom === THESIS_ZOOM.max;
  }
  applyZoom();

  function flush() {
    clearTimeout(timer);
    if (!dirty) return true;
    try { dirty = save() === false; } catch { dirty = true; }
    status.textContent = dirty ? '保存失败，请重试' : '已保存';
    if (dirty) toast?.('文稿尚未保存，按 Ctrl+S 重试。');
    return !dirty;
  }
  function scheduleSave() {
    status.textContent = '正在保存…';
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush,420);
  }
  function changeSection(next) {
    if (next !== id && flush()) onSectionChange(next);
  }
  function click(event) {
    const section = event.target.closest('[data-manuscript-section]');
    if (section) { changeSection(section.dataset.manuscriptSection); return; }
    const button = event.target.closest('[data-thesis-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.thesisAction;
    if (action.startsWith('zoom-')) {
      zoom = action === 'zoom-reset' ? THESIS_ZOOM.normal :
        Math.max(THESIS_ZOOM.min,Math.min(THESIS_ZOOM.max,zoom + (action === 'zoom-in' ? 1 : -1) * THESIS_ZOOM.step));
      applyZoom();
    } else if (action === 'ribbon-tab') {
      for (const tab of host.querySelectorAll('[data-thesis-ribbon-tab]')) tab.setAttribute('aria-pressed',String(tab === button));
      for (const panel of host.querySelectorAll('[data-thesis-ribbon-panel]')) panel.hidden = panel.dataset.thesisRibbonPanel !== button.dataset.id;
    } else if (editor && editable) {
      const target = action === 'undo' || action === 'redo' ? headingEditors.active || editor : headingEditors.formattingTarget();
      if (action === 'bold') { tools.toggleThesisBold(target); target.view.focus(); }
      else if (Object.hasOwn(commands,action)) target.chain().focus()[commands[action]]().run();
      else if (action === 'insert-table') editor.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run();
      else {
        if (action.startsWith('align-')) tools.setThesisParagraphFormat(target,'textAlign',action.slice(6));
        else if (action === 'clear-format') tools.clearThesisTextFormat(target);
        else if (action === 'reset-text-color') tools.setThesisTextFormat(target,'color',null);
        target.view.focus();
      }
    }
  }
  host.addEventListener('click',click,{signal});
  host.addEventListener('mousedown',event => {
    if (event.button === 0 && event.target.closest('.thesis-ribbon button')) event.preventDefault();
  },{signal});
  host.addEventListener('change',({target}) => {
    if (target.matches('[data-manuscript-section-picker]')) { changeSection(target.value); return; }
    if (!editor || !editable) return;
    const key = target.dataset.thesisFormat;
    if (key) {
      const instance = headingEditors.formattingTarget();
      if (THESIS_TEXT_ATTRIBUTES.includes(key)) tools.setThesisTextFormat(instance,key,target.value);
      else tools.setThesisParagraphFormat(instance,key,target.value);
      instance.view.focus();
    } else if (target.hasAttribute('data-thesis-heading')) {
      const level = Number(target.value);
      if (level) editor.chain().focus().setHeading({level}).run();
      else editor.chain().focus().setParagraph().run();
    }
  },{signal});
  host.addEventListener('keydown',event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      flush();
    }
  },{signal});
  window.addEventListener('pagehide',flush,{signal});

  const section = paper.sections[id];
  const doc = section.richDoc || academicPlainDoc(section.text);
  const wordCount = content => { words.textContent = thesisWordCount(content).toLocaleString('zh-CN'); };
  wordCount(doc);
  import('./thesis-editor.js').then(module => {
    if (signal.aborted || !host.isConnected) return;
    tools = module;
    const manuscript = {doc,materials:[{kind:'template',style:academicManuscriptStyle(paper,id)}]};
    editor = tools.createThesisEditor({
      element,paper:manuscript,editable,sectionDocument:true,notify:toast,
      onUpdate({editor:instance}) {
        if (!editable || signal.aborted) return;
        const next = instance.getJSON();
        try { reviseAcademicRichSection(paper,id,next); }
        catch (error) {
          instance.commands.setContent(formatManuscriptKeywords(section.richDoc || academicPlainDoc(section.text)),{emitUpdate:false});
          toast?.(error.message);
          return;
        }
        wordCount(next);
        scheduleSave();
      },
      onTransaction({editor:instance,transaction}) {
        if (editable && !headingEditors?.active && (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet)) tools.syncEditorControls(host,instance);
      },
    });
    const chapterTitle = host.querySelector('.academic-manuscript-section-title');
    const heading = (element,text,level,owner) => ({element,text,level,format:owner.titleFormat,
      onUpdate(paragraph) {
        owner.titleFormat = paragraph;
        paper.updatedAt = new Date().toISOString();
        scheduleSave();
      }});
    headingEditors = tools.mountManuscriptHeadings(host,editor,tools,thesisFormat(manuscript).style,[
      heading(host.querySelector('.thesis-paper-title'),paper.title,1,paper),
      heading(chapterTitle,chapterTitle.textContent,2,section),
    ]);
    if (view.selection) editor.commands.setTextSelection(view.selection);
    if (view.focused && document.activeElement === document.body) editor.view.dom.focus({preventScroll:true});
    if (view.scrollTop) scroll.scrollTop = view.scrollTop;
    if (editable) tools.syncEditorControls(host,editor);
    else for (const control of host.querySelectorAll('.thesis-ribbon-panel button,.thesis-ribbon-panel input,.thesis-ribbon-panel select')) control.disabled = true;
    element.removeAttribute('aria-busy');
  }).catch(() => {
    if (signal.aborted) return;
    element.removeAttribute('aria-busy');
    element.textContent = '文稿编辑器加载失败，请重新打开论文文稿。';
  });
  return {flush,destroy() {
    flush();
    if (editor) {
      const {from,to} = editor.state.selection;
      Object.assign(view,{selection:{from,to},zoom,scrollTop:scroll.scrollTop,focused:editor.view.hasFocus()});
    }
    events.abort();
    headingEditors?.destroy();
    editor?.destroy();
  }};
}
