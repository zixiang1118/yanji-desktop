import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openMoleculeViewer } from '../public/molecule-viewer.js';

const sdf = readFileSync(new URL('../public/molecules/caffeine-2519.sdf', import.meta.url), 'utf8');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

// Only the DOM operations used by the dialog are modeled. Events invoke the real
// viewer handlers; iframe replies exercise its real asynchronous command queue.
class MockTarget {
  listeners = new Map();
  addEventListener(type, callback, { signal } = {}) {
    const entries = this.listeners.get(type) || [];
    entries.push({ callback, signal });
    this.listeners.set(type, entries);
  }
  dispatch(type, event = {}) {
    event.preventDefault ||= () => {};
    return Promise.all((this.listeners.get(type) || [])
      .filter(entry => !entry.signal?.aborted)
      .map(entry => entry.callback(event)));
  }
}

class MockElement extends MockTarget {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.disabled = false;
    this.hidden = false;
    this.checked = false;
    this.textContent = '';
    this.value = '';
    this.isConnected = true;
    this.classList = { toggle() {} };
  }
  set innerHTML(html) {
    this.children = [...html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)].map(([, tag, attributes]) => {
      const element = new MockElement(tag);
      for (const [, name, value = ''] of attributes.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, value);
      element.parentElement = this;
      return element;
    });
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = String(value);
    else if (['disabled', 'hidden', 'checked'].includes(name)) this[name] = true;
    else if (name === 'id') this.id = value;
  }
  matches(selector) {
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    const attribute = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attribute) return Object.hasOwn(this.attributes, attribute[1]) && (attribute[2] === undefined || this.attributes[attribute[1]] === attribute[2]);
    return this.tagName === selector.toUpperCase();
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
  append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  prepend(child) { child.parentElement = this; this.children.unshift(child); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() {
    this.isConnected = false;
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
}

function harness(t) {
  const window = new MockTarget(), body = new MockElement('body'), commands = [], networkCalls = [];
  const document = {
    body,
    activeElement: null,
    createElement(tag) {
      const element = new MockElement(tag);
      if (tag === 'iframe') element.contentWindow = { postMessage(message) { commands.push(message); } };
      return element;
    },
  };
  const values = {
    window, document, location: { origin: 'https://example.test' },
    fetch: async (...args) => { networkCalls.push(args); throw Error('Unexpected network request'); },
  };
  const originals = Object.fromEntries(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const saves = [];
  const controller = openMoleculeViewer({ model: { sdf, title: 'Original molecule', source: 'file' }, onSave: model => saves.push(model) });
  const root = body.querySelector('#molecule-viewer-root'), frame = root.querySelector('iframe');
  const get = name => root.querySelector(`[data-mv="${name}"]`);
  const message = data => window.dispatch('message', {
    origin: values.location.origin, source: frame.contentWindow,
    data: { channel: new URL(frame.src).hash.slice(1), ...data },
  });
  t.after(() => {
    controller.close();
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    get, root, commands, saves, networkCalls, message,
    click: name => root.dispatch('click', { target: get(name) }),
    submit: query => {
      root.querySelector('#mv-query').value = query;
      return root.querySelector('#mv-search').dispatch('submit');
    },
    import: file => { get('file').files = [file]; return get('file').dispatch('change'); },
    reply: (command, extra = {}) => message({ type: 'result', id: command.id, result: {}, ...extra }),
  };
}

async function initialLoad(h) {
  await h.message({ type: 'ready' });
  await nextTurn();
  assert.equal(h.commands.length, 1);
  assert.equal(h.commands[0].action, 'load');
  await h.reply(h.commands[0]);
  await nextTurn();
  assert.equal(h.get('name').textContent, 'Original molecule');
  assert.equal(h.get('save').disabled, false);
}

async function settlesQuickly(promise) {
  let timer;
  try {
    await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Pending viewer commands did not settle after fatal error')), 1000); })]);
  } finally { clearTimeout(timer); }
}

test('a pending model load rejects reentrant form/file loads and accepts a later load after completion', async t => {
  const h = harness(t);
  await h.message({ type: 'ready' });
  await nextTurn();
  assert.equal(h.commands[0].action, 'load');
  assert.equal(h.get('search').disabled, true);
  let fileReads = 0;
  const file = { name: 'Replacement.sdf', size: sdf.length, text: async () => { fileReads++; return sdf; } };

  // Dispatch even while disabled: the load guard must protect keyboard/form and
  // asynchronous file events as well as ordinary disabled-button clicks.
  await h.submit('2244');
  await h.import(file);
  await h.click('demo');
  await nextTurn();
  assert.equal(h.networkCalls.length, 0);
  assert.equal(fileReads, 0);
  assert.equal(h.commands.length, 1);

  await h.reply(h.commands[0]);
  await nextTurn();
  assert.equal(h.get('search').disabled, false);
  await h.import(file);
  await nextTurn();
  assert.equal(fileReads, 1);
  assert.equal(h.commands.length, 2);
  assert.equal(h.commands[1].action, 'load');
  await h.reply(h.commands[1]);
  await nextTurn();
  assert.equal(h.get('name').textContent, 'Replacement');
  assert.equal(h.get('save').disabled, false);
});

test('an invalidated stage load clears old metadata and prevents saving or exporting the previous molecule', async t => {
  const h = harness(t);
  await initialLoad(h);
  assert.equal(h.get('source').hidden, false);
  assert.match(h.get('counts').textContent, /24.*25/);

  await h.import({ name: 'Replacement.mol', size: sdf.length, text: async () => sdf });
  await nextTurn();
  await h.reply(h.commands.at(-1), { error: 'Structure rendering failed', invalidated: true });
  await nextTurn();
  assert.equal(h.get('name').textContent, '打开一个分子');
  assert.equal(h.get('counts').textContent, '');
  assert.equal(h.get('source').hidden, true);
  for (const name of ['tools', 'save', 'png', 'sdf', 'reset', 'zoom-in', 'zoom-out']) assert.equal(h.get(name).disabled, true, name);
  assert.equal(h.get('status').textContent, 'Structure rendering failed');
  assert.equal(h.get('import').disabled, false, 'a recoverable load failure still permits another file');
  await h.click('save');
  assert.equal(h.saves.length, 0);

  await h.import({ name: 'Recovered.sdf', size: sdf.length, text: async () => sdf });
  await nextTurn();
  await h.reply(h.commands.at(-1));
  await nextTurn();
  await h.click('save');
  assert.equal(h.saves.length, 1);
  assert.equal(h.saves[0].title, 'Recovered');
  assert.equal(h.saves[0].sdf, sdf);
});

test('a fatal stage error promptly rejects pending commands, clears metadata, and disables future operations', async t => {
  const h = harness(t);
  await initialLoad(h);
  const reset = h.click('reset'), zoom = h.click('zoom-in');
  await nextTurn();
  assert.deepEqual(h.commands.slice(1).map(command => command.action), ['reset', 'zoom']);
  await h.message({ type: 'error', error: 'WebGL context lost' });
  await settlesQuickly(Promise.all([reset, zoom]));
  assert.equal(h.get('status').textContent, 'WebGL context lost');
  assert.equal(h.get('counts').textContent, '');
  assert.equal(h.get('source').hidden, true);
  for (const name of ['tools', 'save', 'png', 'sdf', 'reset', 'zoom-in', 'zoom-out', 'search', 'demo', 'import']) assert.equal(h.get(name).disabled, true, name);

  let fileReads = 0;
  await h.submit('2244');
  await h.import({ name: 'Another.sdf', size: sdf.length, text: async () => { fileReads++; return sdf; } });
  await h.click('reset');
  await h.click('save');
  // A late success reply cannot revive a failed stage or stale metadata.
  for (const command of h.commands) await h.reply(command);
  await nextTurn();
  assert.equal(h.networkCalls.length, 0);
  assert.equal(fileReads, 0);
  assert.equal(h.commands.length, 3);
  assert.equal(h.saves.length, 0);
  assert.equal(h.get('name').textContent, '打开一个分子');
  assert.equal(h.get('save').disabled, true);
});

test('ambiguous Chinese names show choices and load only the CID explicitly selected', async t => {
  const h=harness(t);await initialLoad(h);
  const requests=[];
  globalThis.fetch=async url=>{requests.push(String(url));return new Response(sdf.replace(/\n2519\n/g,'\n5793\n'));};
  await h.submit('葡萄糖');await nextTurn();
  assert.equal(h.get('choices').hidden,false);
  const choices=h.get('choices').querySelectorAll('button');
  assert.equal(choices.length,2);assert.equal(requests.length,0);assert.equal(h.commands.length,1);
  const selected=choices.find(button=>button.children.some(child=>child.textContent.includes('CID 5793')));
  assert.ok(selected);
  await h.root.dispatch('click',{target:selected});await nextTurn();
  assert.equal(requests.length,1);assert.match(requests[0],/\/cid\/5793\/record\/SDF\?record_type=3d$/);
  assert.equal(h.get('choices').hidden,true);assert.equal(h.commands.at(-1).action,'load');
  await h.reply(h.commands.at(-1));await nextTurn();
  assert.match(h.get('name').textContent,/D.*葡萄糖/);
  await h.click('save');assert.equal(h.saves[0].cid,5793);assert.match(h.saves[0].title,/D.*葡萄糖/);
});

test('editing a Chinese query removes obsolete candidates before another selection', async t => {
  const h=harness(t);await initialLoad(h);
  await h.submit('葡萄糖');await nextTurn();assert.equal(h.get('choices').hidden,false);
  const query=h.root.querySelector('#mv-query');query.value='阿司匹林';await query.dispatch('input');
  assert.equal(h.get('choices').hidden,true);assert.equal(h.get('choices').children.length,0);
  assert.equal(h.commands.length,1);assert.equal(h.networkCalls.length,0);
});

test('a clicked atom can be replaced, undone, redone and saved as an edited draft',async t=>{
  const h=harness(t);await initialLoad(h);
  await h.message({type:'atom-selected',index:0,element:'O'});
  assert.match(h.get('selected').textContent,/#1 O/);
  h.get('element').value='F';await h.get('element').dispatch('change');
  assert.equal(h.get('replace').disabled,false);
  await h.click('replace');await nextTurn();
  const edit=h.commands.at(-1);assert.equal(edit.action,'load');assert.equal(edit.payload.preserveView,true);assert.equal(edit.payload.selectedIndex,0);
  await h.reply(edit);await nextTurn();
  assert.match(h.get('name').textContent,/已编辑/);assert.match(h.get('selected').textContent,/#1 F/);
  assert.match(h.get('edit-note').textContent,/草稿/);assert.match(h.get('edit-log').textContent,/O → F/);
  assert.equal(h.get('undo').disabled,false);assert.equal(h.get('redo').disabled,true);
  await h.click('undo');await nextTurn();await h.reply(h.commands.at(-1));await nextTurn();
  assert.equal(h.get('name').textContent,'Original molecule');assert.equal(h.get('undo').disabled,true);assert.equal(h.get('redo').disabled,false);
  await h.click('redo');await nextTurn();await h.reply(h.commands.at(-1));await nextTurn();
  await h.click('save');assert.equal(h.saves.length,1);assert.equal(h.saves[0].source,'edited');assert.equal(h.saves[0].cid,undefined);
  assert.deepEqual(h.saves[0].editLog,[{atomIndex:0,from:'O',to:'F'}]);
});

test('replacement is disabled until a valid atom is selected; forged selection and late selection are ignored',async t=>{
  const h=harness(t);await initialLoad(h);assert.equal(h.get('replace').disabled,true);
  await h.message({type:'atom-selected',index:999,element:'O'});assert.equal(h.get('replace').disabled,true);
  await h.message({type:'atom-selected',index:0,element:'C'});assert.equal(h.get('replace').disabled,true);
  await h.message({type:'atom-selected',index:0,element:'O'});assert.equal(h.get('replace').disabled,false);
  await h.message({type:'error',error:'Lost canvas'});
  await h.message({type:'atom-selected',index:0,element:'O'});assert.equal(h.get('replace').disabled,true);assert.equal(h.get('undo').disabled,true);
});
