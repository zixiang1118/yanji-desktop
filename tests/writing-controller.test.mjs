import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createWritingController} from '../public/writing-controller.js';
import {createWritingProject, reviseWritingSection, runWritingSection, safeWritingProject} from '../public/writing-workflow.js';

// Exercise controller events and the real before/after render lifecycle. A model
// stub produces a candidate; no paid request, browser package or user data is used.
function harness(state) {
  const oldDocument = globalThis.document, oldWindow = globalThis.window;
  const listeners = new Map(), notices = [], snapshots = [];
  let editor = null, controller, rendered = '';
  const status = {textContent:''}, scroller = {scrollTop:0};
  globalThis.document = {
    activeElement:null,
    addEventListener(type, handler) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(handler); },
    querySelector(selector) {
      if (selector === '#writing-editor') return editor;
      if (selector === '#writing-status') return status;
      if (selector === '.writing-workbench') return scroller;
      return null;
    },
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  globalThis.window = {addEventListener() {}};
  function render() {
    controller.beforeRender();
    rendered = controller.markup();
    const paperId = rendered.match(/data-paper-id="([^"]+)"/)?.[1];
    const sectionId = rendered.match(/data-writing-section="([^"]+)"/)?.[1];
    const paper = state.writingProjects.find(item => item.id === paperId);
    editor = paper ? {value:paper.sections[sectionId].text, dataset:{}, selectionStart:0, selectionEnd:0} : null;
    controller.afterRender();
  }
  controller = createWritingController({
    getData:()=>state, getRoute:()=> 'writing', getProjects:()=>[], getExperiments:()=>[], getSourceDocuments:()=>[],
    save:()=>{snapshots.push(JSON.parse(JSON.stringify(state))); return true;},
    render, go:()=>render(), toast:value=>notices.push(value), modelLabel:()=> '测试模型',
  });
  render();
  return {
    controller, state, notices, snapshots,
    get editor() {return editor;},
    get rendered() {return rendered;},
    async click(action, data = {}) {
      const element = {dataset:{writingAction:action, ...data}, disabled:false};
      for (const handler of listeners.get('click') || []) handler({target:{closest:()=>element},preventDefault() {}});
      await nextTurn();
    },
    restoreGlobals() {globalThis.document=oldDocument;globalThis.window=oldWindow;},
  };
}

const draft = () => createWritingProject({topic:'合成测试研究',title:'合成测试研究'});
const candidate = (paper, sectionId, text) => runWritingSection(paper, sectionId, {
  request:async()=>text, model:{baseUrl:'https://example.invalid/v1',model:'synthetic'}, apiKey:'synthetic-test-key',
});

test('accept and history restore survive the old editor beforeRender capture', async () => {
  const paper = draft();
  reviseWritingSection(paper,'introduction','原先的正文。');
  const ui = harness({writingProjects:[paper],currentWritingProject:paper.id,currentWritingSection:'introduction'});
  try {
    await candidate(paper,'introduction','已核对的新正文。');
    await ui.click('accept');
    assert.equal(paper.sections.introduction.text,'已核对的新正文。');
    assert.equal(ui.editor.value,'已核对的新正文。');
    assert.equal(paper.sections.introduction.candidate,'');
    const original = paper.sections.introduction.history.find(version=>version.text==='原先的正文。');
    assert.ok(original);
    await ui.click('restore',{id:original.id});
    assert.equal(paper.sections.introduction.text,'原先的正文。');
    assert.equal(ui.editor.value,'原先的正文。');
    assert.equal(paper.sections.introduction.stale,true);
    assert.equal(ui.snapshots.at(-1).writingProjects[0].sections.introduction.text,'原先的正文。');
    assert.deepEqual(ui.notices,[]);
  } finally {ui.restoreGlobals();}
});

test('switching chapters flushes the last keystrokes before changing the active section', async () => {
  const paper = draft();
  reviseWritingSection(paper,'results','已保存结果。');
  const ui = harness({writingProjects:[paper],currentWritingProject:paper.id,currentWritingSection:'introduction'});
  try {
    ui.editor.value = '尚未经过自动保存等待的引言。';
    await ui.click('section',{section:'results'});
    assert.equal(paper.sections.introduction.text,'尚未经过自动保存等待的引言。');
    assert.equal(paper.sections.results.text,'已保存结果。');
    assert.equal(ui.editor.value,'已保存结果。');
    ui.editor.value = '修改后的结果。';
    await ui.click('section',{section:'introduction'});
    assert.equal(paper.sections.results.text,'修改后的结果。');
    assert.equal(ui.editor.value,'尚未经过自动保存等待的引言。');
    assert.equal(ui.state.currentWritingSection,'introduction');
  } finally {ui.restoreGlobals();}
});

test('opening another paper flushes edits only to the source paper', async () => {
  const first=draft(), second=draft();
  reviseWritingSection(first,'methods','第一篇方法。');
  reviseWritingSection(second,'methods','第二篇方法。');
  const ui=harness({writingProjects:[first,second],currentWritingProject:first.id,currentWritingSection:'methods'});
  try {
    ui.editor.value='第一篇尚未保存的修改。';
    await ui.click('open',{id:second.id});
    assert.equal(first.sections.methods.text,'第一篇尚未保存的修改。');
    assert.equal(second.sections.methods.text,'第二篇方法。');
    assert.equal(ui.editor.value,'第二篇方法。');
    assert.equal(ui.state.currentWritingProject,second.id);
  } finally {ui.restoreGlobals();}
});

test('restored workbench opens the saved paper and section with its candidate intact', async () => {
  const paper=draft();
  reviseWritingSection(paper,'discussion','讨论正文及局限。');
  await candidate(paper,'discussion','新的讨论候选及局限。');
  const restored=safeWritingProject(JSON.parse(JSON.stringify(paper)));
  assert.ok(restored);
  const ui=harness({writingProjects:[restored],currentWritingProject:paper.id,currentWritingSection:'discussion'});
  try {
    assert.equal(ui.editor.value,'讨论正文及局限。');
    assert.match(ui.rendered,/新的讨论候选及局限。/);
    assert.match(ui.rendered,/data-writing-section="discussion"/);
    assert.equal(restored.sections.discussion.candidateComplete,true);
  } finally {ui.restoreGlobals();}
});
