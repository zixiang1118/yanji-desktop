import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parseMoleculeSdf } from '../public/molecule-data.js';

const source = (await readFile(new URL('../public/molecule-stage.js', import.meta.url), 'utf8')).replace(/^import[^\n]+\n/, '');
const sdf = await readFile(new URL('../public/molecules/caffeine-2519.sdf', import.meta.url), 'utf8');
const channel = 'abc12345-1234-1234-1234-123456789abc';
const origin = 'https://example.test';
function stage({ failInit = false } = {}) {
  const sent = [], calls = [], handlers = {}, canvasHandlers = {};
  const errorElement = { hidden: true, textContent: '' };
  const parent = { postMessage(message, target) { sent.push({ ...message, target }); } };
  let view = [0, 0, 0, 0, 0, 0, 0, 1], failRender = false, atomCount = 0, clickable;
  const viewer = {};
  for (const name of ['spin', 'clear', 'setStyle', 'removeAllLabels', 'setBackgroundColor', 'addPropertyLabels', 'addLabel', 'zoomTo', 'zoom', 'resize']) {
    viewer[name] = (...args) => { calls.push([name, ...args]); return viewer; };
  }
  Object.assign(viewer, {
    setClickable(selection, enabled, callback) { calls.push(['setClickable',selection,enabled]);clickable=callback; },
    render() { calls.push(['render']); if (failRender) throw new Error('WebGL render failure'); return viewer; },
    getView() { return view.slice(); },
    setView(next) { calls.push(['setView', ...next]); view = [...next]; },
    addModel(text, format, options) {
      calls.push(['addModel', text, format, options]);
      atomCount = parseMoleculeSdf(text).atomCount;
      return { selectedAtoms() { return new Array(atomCount); } };
    },
    getCanvas() { return { addEventListener(name, fn) { canvasHandlers[name] = fn; } }; },
    pngURI() { return 'data:image/png;base64,TEST'; },
  });
  const window = { addEventListener(name, fn) { handlers[name] = fn; }, $3Dmol: { createViewer() { if (failInit) throw new Error('no WebGL'); return viewer; } } };
  vm.runInNewContext(source, {
    location: { hash: '#' + channel, origin }, window, parent,
    document: { getElementById(id) { return id === 'molecule-error' ? errorElement : {}; } },
    parseMoleculeSdf, Error,
  });
  return {
    sent, calls, errorElement, canvasHandlers,
    send(action, payload, override = {}) {
      handlers.message({ source: parent, origin, data: { channel, id: 1, action, payload }, ...override });
      return sent.at(-1);
    },
    changeView(next) { view = next; },
    clickAtom(index) { clickable({index}); },
    failRender() { failRender = true; },
    allowRender() { failRender = false; },
  };
}
test('stage accepts requests only from its same-origin parent and matching channel', () => {
  const instance = stage();
  assert.equal(instance.sent[0].type, 'ready');
  instance.send('load', { sdf }, { source: {} });
  instance.send('load', { sdf }, { origin: 'https://other.test' });
  instance.send('load', { sdf }, { data: { channel: 'wrong', id: 1, action: 'load', payload: { sdf } } });
  instance.send('load', { sdf }, { data: { channel, id: {}, action: 'load', payload: { sdf } } });
  assert.equal(instance.sent.length, 1);
  assert.equal(instance.calls.some(call => call[0] === 'addModel'), false);
  const reply = instance.send('load', { sdf, hydrogens: false, labels: true });
  assert.equal(reply.result.atomCount, 24);
  assert.equal(reply.target, origin);
  const add = instance.calls.find(call => call[0] === 'addModel');
  assert.equal(add[1], sdf);
  assert.equal(add[2], 'sdf');
  assert.equal(add[3].keepH, true);
  const select = instance.calls.filter(call => call[0] === 'setStyle').at(-1)[1];
  assert.equal(select.not.elem, 'H');
});

test('atom clicks return original SDF indices and edits can retain the camera', () => {
  const instance=stage();instance.send('load',{sdf});
  instance.clickAtom(2);
  assert.equal(instance.sent.at(-1).type,'atom-selected');assert.equal(instance.sent.at(-1).index,2);
  assert.equal(instance.sent.at(-1).element,parseMoleculeSdf(sdf).atoms[2].element);
  const nextView=[1,2,3,4,0.3,0.6,0,1];instance.changeView(nextView);
  const zooms=instance.calls.filter(call=>call[0]==='zoomTo').length;
  instance.send('load',{sdf,preserveView:true,selectedIndex:2});
  assert.deepEqual(instance.calls.filter(call=>call[0]==='setView').at(-1).slice(1),nextView);
  assert.equal(instance.calls.filter(call=>call[0]==='zoomTo').length,zooms);
  assert.ok(instance.send('select',{index:999}).error);
  assert.equal(instance.send('select',{index:null}).error,undefined);
});
test('invalid structures are rejected before clearing an existing model', () => {
  const instance = stage();
  instance.send('load', { sdf });
  const clearCount = instance.calls.filter(call => call[0] === 'clear').length;
  const invalidStructure = instance.send('load', { sdf: 'not a molecule' });
  assert.ok(invalidStructure.error);
  assert.equal(invalidStructure.invalidated, false);
  assert.equal(instance.calls.filter(call => call[0] === 'clear').length, clearCount);
  assert.ok(instance.send('style', { style: 'invalid' }).error);
  assert.ok(instance.send('png').result.dataUrl.startsWith('data:image/png;'));
});
test('style keeps camera position; reset restores its initial orientation', () => {
  const instance = stage();
  instance.send('load', { sdf });
  const fitCount = instance.calls.filter(call => call[0] === 'zoomTo').length;
  instance.changeView([1, 2, 3, 4, 0.5, 0, 0, 1]);
  instance.send('style', { style: 'spacefill', background: 'dark', hydrogens: false });
  assert.equal(instance.calls.filter(call => call[0] === 'zoomTo').length, fitCount);
  assert.equal(instance.calls.some(call => call[0] === 'setView'), false);
  instance.send('reset');
  assert.deepEqual(instance.calls.find(call => call[0] === 'setView').slice(1), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(instance.calls.filter(call => call[0] === 'zoomTo').length, fitCount + 1);
  assert.ok(instance.send('zoom', { factor: 200 }).error);
  assert.equal(instance.send('zoom', { factor: 1.2 }).error, undefined);
});
test('render failures produce Chinese errors without a success result', () => {
  const instance = stage();
  instance.send('load', { sdf });
  instance.failRender();
  const reply = instance.send('style', { labels: true });
  assert.match(reply.error, /三维/);
  assert.equal(reply.result, undefined);
  assert.equal(reply.invalidated, false);
});
test('load rendering failures clear the incomplete model and tell the parent to invalidate it', () => {
  const instance = stage();
  instance.send('load', { sdf });
  const previousClearCount = instance.calls.filter(call => call[0] === 'clear').length;
  instance.failRender();
  const reply = instance.send('load', { sdf, spin: true });
  assert.match(reply.error, /三维/);
  assert.equal(reply.result, undefined);
  assert.equal(reply.invalidated, true);
  assert.equal(instance.errorElement.hidden, false);
  assert.match(instance.errorElement.textContent, /重新载入/);
  assert.equal(instance.calls.filter(call => call[0] === 'clear').length, previousClearCount + 2);
  assert.equal(instance.calls.filter(call => call[0] === 'spin').at(-1)[1], false);
  assert.ok(instance.send('png').error);
  instance.allowRender();
  const recovered = instance.send('load', { sdf, spin: false });
  assert.equal(recovered.result.atomCount, 24);
  assert.equal(instance.errorElement.hidden, true);
  assert.ok(instance.send('png').result.dataUrl);
});
test('WebGL failure and loss are reported to the parent and shown in the iframe', () => {
  const failed = stage({ failInit: true });
  assert.equal(failed.sent[0].type, 'error');
  assert.equal(failed.errorElement.hidden, false);
  const instance = stage();
  instance.send('load', { sdf });
  instance.canvasHandlers.webglcontextlost();
  assert.equal(instance.sent.at(-1).type, 'error');
  assert.equal(instance.errorElement.hidden, false);
  assert.ok(instance.send('png').error);
});
