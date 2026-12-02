import test from 'node:test';
import assert from 'node:assert/strict';
import {getModelVersion, modelDisplayLabel} from '../public/model-identity.js';
import {workbench} from '../public/figure-workbench.js';
import {saveModel, selectModel} from '../public/model-store.js';

const flash = {id:'flash', name:'我的研究助手', model:'deepseek-flash', baseUrl:'https://api.deepseek.com'};
const proxy = {...flash, id:'proxy', name:'代理连接', baseUrl:'https://proxy.example/v1'};
const flashVersion = 'DeepSeek-V4.1-Flash-1017';

test('the Flash picker resolves current and legacy official routes to their published version', () => {
  for (const model of ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']) {
    assert.equal(modelDisplayLabel({...flash, model, baseUrl:'https://api.deepseek.com/v1/'}), flashVersion);
  }
  assert.match(modelDisplayLabel({...flash, model:'deepseek-v4-pro'}), /Pro/);
  assert.equal(getModelVersion({...flash, model:'unknown'}), '');
  for (const baseUrl of [proxy.baseUrl, 'https://api.deepseek.com.example', 'https://api.deepseek.com/custom']) {
    assert.equal(modelDisplayLabel({...flash, baseUrl}), flash.model);
  }
});

test('the reply badge and system message describe the connection used for this turn', async t => {
  const originalLocal = globalThis.localStorage;
  const originalSession = globalThis.sessionStorage;
  globalThis.localStorage = {setItem() {}};
  globalThis.sessionStorage = {setItem() {}};
  t.after(() => {
    globalThis.localStorage = originalLocal;
    globalThis.sessionStorage = originalSession;
  });
  saveModel(flash, 'fixture-flash-key');
  saveModel(proxy, 'fixture-proxy-key');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    requests.push({endpoint, authorization:options.headers.Authorization, body:JSON.parse(options.body)});
    return Response.json({choices:[{message:{content:'测试回复'}, finish_reason:'stop'}]});
  });
  const question = '你是什么模型';
  const messages = [{role:'system', content:'协助科研工作。'}, {role:'user', content:question}];
  for (const [model, other] of [[flash, proxy], [proxy, flash]]) {
    selectModel(other.id);
    const result = await workbench.execute({question, messages, model, apiKey:'fixture-' + model.id + '-key'});
    assert.equal(requests.length, model === flash ? 1 : 2);
    const {endpoint, authorization, body} = requests.at(-1);
    assert.equal(endpoint, model.baseUrl + '/chat/completions');
    assert.equal(authorization, 'Bearer fixture-' + model.id + '-key');
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.messages.at(-1).content, question);
    const instructions = body.messages.filter(item => item.role === 'system').map(item => item.content).join('\n');
    assert.match(instructions, /协助科研工作/);
    assert.match(instructions, /deepseek-flash/);
    assert.equal(instructions.includes(flashVersion), model === flash);
    assert.equal(result.source.includes(flashVersion), model === flash);
    assert.ok(!instructions.includes('fixture-'));
  }
  assert.equal(messages[0].content, '协助科研工作。');
});
