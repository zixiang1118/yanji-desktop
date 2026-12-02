import test from 'node:test';
import assert from 'node:assert/strict';

const storage=new Map();
globalThis.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value))};
globalThis.sessionStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
const {saveModel,selectModel,removeModel}=await import('../public/model-store.js');
const {teamState}=await import('../public/team-client.js');
const {getReadingModel,getReadingModelSelection,setReadingModelSelection}=await import('../public/knowledge-reading-model.js');

test('reading choice is independent, account scoped, and missing models do not silently fall back',()=>{
  const first=saveModel({id:'reading-first',name:'First',model:'model-one',baseUrl:'https://first.example/v1'},'key');
  const second=saveModel({id:'reading-second',name:'Second',model:'model-two',baseUrl:'https://second.example/v1'},'key');
  teamState.user={id:'alice'};
  assert.equal(getReadingModel().id,second.id);
  setReadingModelSelection(first.id);
  assert.equal(getReadingModel().id,first.id);
  selectModel(second.id);
  assert.equal(getReadingModel().id,first.id);
  teamState.user={id:'bob'};
  assert.equal(getReadingModelSelection(),'');
  assert.equal(getReadingModel().id,second.id);
  teamState.user={id:'alice'};
  removeModel(first.id);
  assert.equal(getReadingModel(),null);
  setReadingModelSelection('');
  assert.equal(getReadingModel().id,second.id);
  removeModel(second.id);
});
