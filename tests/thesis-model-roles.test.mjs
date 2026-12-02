import assert from 'node:assert/strict';
import test from 'node:test';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value))
};
globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { getSelectedModel, getModelKey, saveModel, removeModel } = await import('../public/model-store.js');
const { teamState } = await import('../public/team-client.js');
const { THESIS_MODEL_ROLES, getThesisRoleModel, getThesisRoleModelSelection, setThesisRoleModelSelection } =
  await import('../public/thesis-model-roles.js');
const { modelOverviewMarkup } = await import('../public/model-overview.js');

test('thesis model roles inherit explicit choices and resolve credentials without changing the chat model', () => {
  const writer = saveModel({ id:'writer-id', name:'Writer', model:'writer-model', baseUrl:'https://writer.example/v1' },'writer-key');
  const reviewer = saveModel({ id:'reviewer-id', name:'Reviewer', model:'reviewer-model', baseUrl:'https://reviewer.example/v1' },'reviewer-key');
  const drawing = saveModel({ id:'drawing-id', name:'Drawing', model:'drawing-model', baseUrl:'https://drawing.example/v1' },'drawing-key');
  const chat = saveModel({ id:'chat-id', name:'Chat', model:'chat-model', baseUrl:'https://chat.example/v1' },'chat-key');
  teamState.user = { id:'alice' };

  for (const { role } of THESIS_MODEL_ROLES) assert.equal(getThesisRoleModel(role).id,chat.id);
  setThesisRoleModelSelection('writer',writer.id);
  assert.equal(getThesisRoleModel('reviewer').id,writer.id);
  assert.equal(getThesisRoleModel('drawing').id,writer.id);
  setThesisRoleModelSelection('reviewer',reviewer.id);
  setThesisRoleModelSelection('drawing',drawing.id);
  assert.equal(getModelKey(getThesisRoleModel('reviewer').id),'reviewer-key');
  assert.equal(getModelKey(getThesisRoleModel('drawing').id),'drawing-key');
  assert.equal(getSelectedModel().id,chat.id);
  assert.equal(storage.get('yanji-thesis-model:alice:writer'),writer.id);

  teamState.user = { id:'bob' };
  for (const { role } of THESIS_MODEL_ROLES) assert.equal(getThesisRoleModel(role).id,chat.id);
  teamState.user = { id:'alice' };
  removeModel(writer.id);
  assert.equal(getThesisRoleModel('writer'),null);
  assert.equal(getThesisRoleModel('reviewer').id,reviewer.id);
  assert.equal(getThesisRoleModelSelection('writer'),writer.id);
  assert.throws(() => setThesisRoleModelSelection('writer',writer.id),/已不存在/);
  setThesisRoleModelSelection('reviewer','');
  assert.equal(getThesisRoleModel('reviewer'),null);
  setThesisRoleModelSelection('writer','');
  assert.equal(getThesisRoleModel('reviewer').id,chat.id);
  removeModel(drawing.id);
  assert.equal(getThesisRoleModel('drawing'),null);
});

test('settings identifies missing roles without substituting a different model', () => {
  const markup = modelOverviewMarkup({
    models:[{ id:'available', name:'<model>', model:'chat' }], drawing:{},
    thesisRoles:THESIS_MODEL_ROLES.map(entry => ({ ...entry, selection:entry.role === 'drawing' ? 'removed-id' : '' }))
  });
  assert.match(markup,/毕业论文协作模型/);
  for (const { role } of THESIS_MODEL_ROLES) assert.match(markup,new RegExp(`data-thesis-model-role="${role}"`));
  assert.match(markup,/value="removed-id" selected disabled/);
  assert.match(markup,/&lt;model&gt; · chat/);
});
