import test from 'node:test';
import assert from 'node:assert/strict';
const memory=()=>{const values=new Map();return {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};};
test('custom context windows persist across reload, can be cleared, and do not follow a different model',async()=>{
 const previous={local:globalThis.localStorage,session:globalThis.sessionStorage};
 globalThis.localStorage=memory();globalThis.sessionStorage=memory();
 const config={id:'context-test',name:'Proxy model',model:'custom-model',baseUrl:'https://fixture.invalid/v1'};
 try{
  const store=await import('../public/model-store.js?context-settings-first');
  store.saveModel({...config,contextWindow:'8192'},'synthetic-context-key');
  assert.equal(store.getSelectedModel().contextWindow,8192);
  const reload=await import('../public/model-store.js?context-settings-reload');
  assert.equal(reload.getSelectedModel().contextWindow,8192);
  reload.saveModel({...config,name:'Renamed'},'synthetic-context-key');
  assert.equal(reload.getSelectedModel().contextWindow,8192);
  reload.saveModel({...config,contextWindow:''},'synthetic-context-key');
  assert.equal(reload.getSelectedModel().contextWindow,undefined);
  reload.saveModel({...config,contextWindow:32768},'synthetic-context-key');
  reload.saveModel({...config,model:'different-model'},'synthetic-context-key');
  assert.equal(reload.getSelectedModel().contextWindow,undefined);
  assert.equal(localStorage.getItem('yanji-model-settings-v1').includes('synthetic-context-key'),false);
  for(const contextWindow of [100,1024.5,'garbage',Infinity])assert.throws(()=>reload.saveModel({...config,contextWindow},'synthetic-context-key'),/上下文窗口/);
 }finally{globalThis.localStorage=previous.local;globalThis.sessionStorage=previous.session;}
});
