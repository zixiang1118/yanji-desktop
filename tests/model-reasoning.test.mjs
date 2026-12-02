import test from 'node:test';
import assert from 'node:assert/strict';
import {supportsReasoningControl,supportsDeepSeekThinking,modelReasoningLevels,modelReasoningOptions} from '../public/model-reasoning.js';
import {requestChat} from '../public/model-client.js';
import {resolveKnowledgeQuery} from '../public/literature-query.js';
import {enhancePrompt} from '../public/prompt-enhancer.js';

const official={id:'flash',name:'Flash',baseUrl:'https://api.deepseek.com',model:'deepseek-flash'};
const response=()=>Response.json({choices:[{message:{content:'模拟回答'},finish_reason:'stop'}]});
const memory=()=>{const values=new Map();return {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};};
const gateway={id:'swe',name:'SWE',baseUrl:'http://127.0.0.1:18423/v1',model:'devin/swe-2-flash'};

test('catalogs and old local gateway configurations expose only advertised reasoning levels',()=>{
  const values=model=>modelReasoningLevels(model).map(level=>level.value);
  assert.deepEqual(values(gateway),['default','medium','high','max']);
  assert.deepEqual(values({...gateway,model:'devin/swe-2'}),['default','medium','high','max']);
  for(const suffix of ['medium','high','max']) assert.deepEqual(values({...gateway,model:`devin/swe-2-${suffix}-lightning`}),['default']);
  assert.deepEqual(values({...gateway,reasoningSupported:false,reasoningLevels:['max']}),['default']);
  assert.deepEqual(values({...gateway,reasoningLevels:['low','ultra','low','garbage']}),['default','low','ultra']);
  assert.deepEqual(modelReasoningOptions(gateway),{});
  assert.deepEqual(modelReasoningOptions({...gateway,reasoningEffort:'medium'}),{reasoningEffort:'medium'});
  assert.deepEqual(modelReasoningOptions({...gateway,reasoningEffort:'low'}),{});
  assert.deepEqual(modelReasoningOptions({...gateway,reasoningSupported:false,reasoningEffort:'medium'}),{});
  assert.ok(values({...gateway,baseUrl:'http://127.0.0.1:9999/v1'}).includes('ultra'));
});

test('non-DeepSeek model calls transmit explicit reasoning effort without vendor-specific thinking',async()=>{
  const previous=globalThis.fetch,bodies=[];globalThis.fetch=async(_url,options)=>{bodies.push(JSON.parse(options.body));return response();};
  try {
    const generic={...gateway,model:'example',baseUrl:'https://fixture.invalid/v1'};
    for(const effort of ['default','none','low','medium','high','xhigh','max','ultra']) {
      await requestChat({...generic,...modelReasoningOptions({...generic,reasoningEffort:effort}),apiKey:'synthetic-key',messages:[{role:'user',content:'x'}]});
    }
    assert.deepEqual(bodies.map(body=>body.reasoning_effort),[undefined,'none','low','medium','high','xhigh','max','ultra']);
    assert.ok(bodies.every(body=>body.thinking===undefined));
  } finally { globalThis.fetch=previous; }
});

test('per-model catalog levels survive reload and stale metadata is cleared when model changes',async()=>{
  const local=globalThis.localStorage,session=globalThis.sessionStorage;
  globalThis.localStorage=memory();globalThis.sessionStorage=memory();
  try {
    const store=await import('../public/model-store.js?catalog-test-1');
    store.saveModel({...gateway,reasoningLevels:['medium','high','max'],reasoningSupported:true},'synthetic-key');
    store.setModelReasoningEffort('swe','medium');
    assert.throws(()=>store.setModelReasoningEffort('swe','low'),/有效/);
    const reload=await import('../public/model-store.js?catalog-test-2');
    assert.deepEqual(reload.getSelectedModel().reasoningLevels,['medium','high','max']);
    assert.equal(reload.getSelectedModel().reasoningEffort,'medium');
    reload.saveModel({...gateway,model:'devin/other'},'synthetic-key');
    assert.equal(reload.getSelectedModel().reasoningLevels,undefined);
    assert.equal(reload.getSelectedModel().reasoningEffort,'default');
    assert.equal(localStorage.getItem('yanji-model-settings-v1').includes('synthetic-key'),false);
  } finally {globalThis.localStorage=local;globalThis.sessionStorage=session;}
});

test('only supported official DeepSeek endpoints receive vendor-specific thinking controls',()=>{
  for(const baseUrl of ['https://api.deepseek.com','https://api.deepseek.com/v1/','https://api.deepseek.com/chat/completions','https://api.deepseek.com/v1/chat/completions']){
    for(const model of ['deepseek-flash','deepseek-v4-pro','deepseek-v4-flash','deepseek-v4-flash-vision-exp'])assert.equal(supportsDeepSeekThinking({...official,baseUrl,model}),true);
  }
  for(const baseUrl of ['https://api.deepseek.com.attacker.invalid','https://proxy.example/v1','http://api.deepseek.com','https://api.deepseek.com:8443','https://api.deepseek.com/anthropic','https://api.deepseek.com?x=1']) {
    assert.equal(supportsDeepSeekThinking({...official,baseUrl}),false);
    assert.deepEqual(modelReasoningOptions({...official,baseUrl,reasoningEffort:'max'}),{reasoningEffort:'max'});
  }
  assert.equal(supportsDeepSeekThinking({...official,model:'unknown-model'}),false);
  assert.equal(supportsReasoningControl({...official,model:'unknown-model'}),true);
  assert.deepEqual(modelReasoningOptions({...official,model:'unknown-model'}),{});
});

test('legacy defaults stay high and all four choices produce the correct JSON payload',async()=>{
  const previous=globalThis.fetch,bodies=[];globalThis.fetch=async(_url,options)=>{bodies.push(JSON.parse(options.body));return response();};
  try{
    for(const effort of [undefined,'none','low','high','max'])await requestChat({...official,...modelReasoningOptions({...official,reasoningEffort:effort}),apiKey:'synthetic-key',messages:[{role:'user',content:'测试'}]});
    assert.deepEqual(bodies.map(b=>[b.thinking,b.reasoning_effort]),[[{type:'enabled'},'high'],[{type:'disabled'},undefined],[{type:'enabled'},'low'],[{type:'enabled'},'high'],[{type:'enabled'},'max']]);
    const count=bodies.length;
    await assert.rejects(requestChat({...official,apiKey:'synthetic-key',messages:[{role:'user',content:'x'}],reasoningEffort:'invalid'}),/推理强度/);
    await assert.rejects(requestChat({...official,apiKey:'synthetic-key',messages:[{role:'user',content:'x'}],reasoningEffort:'max',thinking:'disabled'}),/关闭思考/);
    assert.equal(bodies.length,count);
  }finally{globalThis.fetch=previous;}
});

test('per-model preferences survive editing, switching and reload without storing keys in localStorage',async()=>{
  const local=globalThis.localStorage,session=globalThis.sessionStorage;
  globalThis.localStorage=memory();globalThis.sessionStorage=memory();
  localStorage.setItem('yanji-model-settings-v1',JSON.stringify({models:[official],selected:'flash'}));
  try{
    const store=await import('../public/model-store.js?reasoning-store-1');
    assert.equal(store.getSelectedModel().reasoningEffort,'high');
    store.setModelReasoningEffort('flash','max');
    store.saveModel({...official,name:'研究助手'},'synthetic-key');
    assert.equal(store.getSelectedModel().reasoningEffort,'max');
    store.saveModel({...official,id:'pro',model:'deepseek-v4-pro'},'synthetic-pro-key');
    store.setModelReasoningEffort('pro','low');store.selectModel('flash');
    assert.equal(store.getSelectedModel().reasoningEffort,'max');
    const reload=await import('../public/model-store.js?reasoning-store-2');
    assert.equal(reload.getSelectedModel().reasoningEffort,'max');reload.selectModel('pro');
    assert.equal(reload.getSelectedModel().reasoningEffort,'low');
    assert.equal(localStorage.getItem('yanji-model-settings-v1').includes('synthetic-key'),false);
    assert.equal(reload.getModelKey('flash'),'synthetic-key');
    assert.throws(()=>reload.setModelReasoningEffort('pro','invalid'),/有效/);
    reload.saveModel({...official,id:'other',baseUrl:'https://other.example/v1'},'synthetic-other-key');
    assert.deepEqual(modelReasoningOptions(reload.getSelectedModel()),{});
    reload.setModelReasoningEffort('other','high');
    assert.deepEqual(modelReasoningOptions(reload.getSelectedModel()),{reasoningEffort:'high'});
  }finally{globalThis.localStorage=local;globalThis.sessionStorage=session;}
});

test('short query planning keeps its explicit fast override even when the model is set to max',async()=>{
  let request;
  const result=await resolveKnowledgeQuery('查找材料制备方法',{model:{...official,reasoningEffort:'max'},apiKey:'synthetic-key',translate:async value=>{request=value;return '{"query":"材料制备 material preparation"}';}});
  assert.match(result,/材料制备/);assert.equal(request.thinking,'disabled');assert.equal(request.reasoningEffort,undefined);
});

test('prompt enhancement uses the chosen model reasoning level',async()=>{
  const previous=globalThis.fetch;let body;globalThis.fetch=async(_url,init)=>{body=JSON.parse(init.body);return response();};
  try{await enhancePrompt({text:'解释模型',model:{...official,reasoningEffort:'low'},apiKey:'synthetic-key'});assert.equal(body.reasoning_effort,'low');assert.equal(body.thinking.type,'enabled');}
  finally{globalThis.fetch=previous;}
});

test('ordinary workbench conversation sends the selected persisted level on every request',async()=>{
  const previous={fetch:globalThis.fetch,local:globalThis.localStorage,session:globalThis.sessionStorage};
  globalThis.localStorage=memory();globalThis.sessionStorage=memory();
  const bodies=[];globalThis.fetch=async(_url,init)=>{bodies.push(JSON.parse(init.body));return response();};
  try{
    const store=await import('../public/model-store.js');store.saveModel(official,'synthetic-key');
    const {workbench}=await import('../public/figure-workbench.js');
    for(const level of ['none','low','high','max']){
      store.setModelReasoningEffort('flash',level);
      const result=await workbench.execute({question:'解释过拟合',messages:[{role:'system',content:'回答问题'},{role:'user',content:'解释过拟合'}],model:store.getSelectedModel(),apiKey:'synthetic-key'});
      assert.equal(result.text,'模拟回答');
      assert.equal(bodies.at(-1).thinking.type,level==='none'?'disabled':'enabled');
      assert.equal(bodies.at(-1).reasoning_effort,level==='none'?undefined:level);
    }
  }finally{globalThis.fetch=previous.fetch;globalThis.localStorage=previous.local;globalThis.sessionStorage=previous.session;}
});
