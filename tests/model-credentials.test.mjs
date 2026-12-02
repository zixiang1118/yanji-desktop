import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {requestChat} from '../public/model-client.js';

const memory=()=>{const values=new Map();return {values,getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};};
const config={id:'personal',name:'Research',model:'test-model',baseUrl:'https://research.example/v1'};
const messages=[{role:'user',content:'study'}];

test('safe persistence across page reopen, account changes, alias edits, revocation and guest use',async t=>{
  const old={};
  for(const key of ['window','indexedDB','localStorage','sessionStorage','BroadcastChannel','fetch'])old[key]=globalThis[key];
  Object.assign(globalThis,{window:{addEventListener(){}},indexedDB:new IDBFactory(),localStorage:memory(),sessionStorage:memory(),BroadcastChannel:class {}});
  t.after(()=>{for(const [k,v] of Object.entries(old)) if (v===undefined) delete globalThis[k]; else globalThis[k]=v;});
  const secret='device-credential-fixture', calls=[];
  sessionStorage.setItem('yanji-model-keys-session-v1',JSON.stringify({personal:'legacy-unowned-key'}));
  let user='alice', trusted=false, vaultRecord, proxyCalls=0;
  const official='https://api.deepseek.com/chat/completions';
  const serverBindings={alice:'11'.repeat(32),bob:'22'.repeat(32)};
  globalThis.fetch=async(url,opts)=>{
    if (url==='/api/account/session') return Response.json({user:{id:user},teams:[]});
    if (url.startsWith('/api/model-vault')) {
      if (opts.headers['X-Yanji-User']!==user) return Response.json({error:{message:'登录已变化'}},{status:409});
      if (url.endsWith('/device')) return Response.json({binding:serverBindings[user]});
      if (url.endsWith('/models/trusted') && opts.method==='PUT') {
        const value=JSON.parse(opts.body);assert.equal(value.apiKey,'vault-key-fixture');
        vaultRecord={id:'trusted',model:value.model,endpoint:value.endpoint};return Response.json({ok:true});
      }
      if (url.endsWith('/models/trusted/chat')) {
        assert.equal(opts.credentials,'same-origin');assert.equal(opts.headers.Authorization,undefined);
        assert.doesNotMatch(opts.body,/vault-key-fixture|yanji-credential/);proxyCalls++;
        return Response.json({choices:[{message:{content:'proxied'}}]});
      }
      if (opts.method==='DELETE') vaultRecord=undefined;
      return Response.json({models:vaultRecord?[vaultRecord]:[],endpoints:trusted?[official]:[]});
    }
    assert.equal(url,config.baseUrl+'/chat/completions');assert.equal(opts.redirect,'error');
    calls.push(opts.headers.Authorization);
    return Response.json({choices:[{message:{content:'done'}}]});
  };
  const team=await import('../public/team-client.js');
  const openPage=async tag=>{
    const store=await import('../public/model-store.js?device-test='+tag);
    await store.initializeModelCredentials();return store;
  };
  const first=await openPage('first');
  assert.equal(sessionStorage.getItem('yanji-model-keys-session-v1'),null);
  await first.saveConfiguredModel(config,secret);
  await first.saveConfiguredModel({...config,id:'reading-only',name:'阅读模型',model:'reader'},'reader-key',{activate:false});
  assert.equal(first.getSelectedModel().id,'personal');
  assert.ok(first.getModels().some(model=>model.id==='reading-only'));
  await first.deleteConfiguredModel('reading-only');
  assert.equal(first.getModelKeyState(config.id),'device');
  assert.doesNotMatch(first.getModelKey(config.id),new RegExp(secret));
  const handle=first.getModelKey(config.id);
  const db=await new Promise(resolve=>{const req=indexedDB.open('yanji-private-model-credentials-v1',1);req.onsuccess=()=>resolve(req.result);});
  const get=async(store,id)=>new Promise(resolve=>{const req=db.transaction(store).objectStore(store).get(id);req.onsuccess=()=>resolve(req.result);});
  const {key}=await get('keys','alice'), record=await get('records',['alice','personal']);
  assert.equal(key.extractable,false);assert.ok(record.outerIv);assert.notEqual(new TextDecoder().decode(record.ciphertext),secret);
  assert.equal([...sessionStorage.values,...localStorage.values].flat().join(' ').includes(secret),false);
  // Neither the record nor the key(s) in a shared browser profile suffice to decrypt the signed-in owner's envelope.
  const aad=new TextEncoder().encode(JSON.stringify(['private-model-v1','alice',record.id,record.model,record.endpoint]));
  await assert.rejects(crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:aad},key,record.ciphertext));
  const other=await crypto.subtle.importKey('raw',new Uint8Array(32).fill(0x22),'AES-GCM',false,['decrypt']);
  await assert.rejects(crypto.subtle.decrypt({name:'AES-GCM',iv:record.outerIv,additionalData:aad},other,record.ciphertext));
  const second=await openPage('reopen');
  assert.equal(second.getSelectedModel().id,'personal');assert.equal(second.getModelKeyState('personal'),'device');
  await second.saveConfiguredModel({...config,name:'Renamed'},'');
  await assert.rejects(second.saveConfiguredModel({...config,model:'different'},''),/输入 API Key/);
  await assert.rejects(requestChat({...config,baseUrl:'https://other.example',messages,apiKey:handle}),/不匹配/);
  await assert.rejects(requestChat({...config,model:'different',messages,apiKey:handle}),/不匹配/);
  assert.equal(await requestChat({...config,messages,apiKey:handle}),'done');assert.deepEqual(calls,['Bearer '+secret]);
  user='bob'; // cookie changes before the old tab receives the broadcast
  await assert.rejects(requestChat({...config,messages,apiKey:handle}),/登录已变化/);
  team.teamState.user={id:user};const bob=await openPage('bob');assert.equal(bob.getModelKey('personal'),'');
  await assert.rejects(requestChat({...config,messages,apiKey:handle}),/不匹配/);
  await bob.forgetConfiguredKeys();
  user='alice';team.teamState.user={id:user};const restored=await openPage('same-account');
  assert.equal(await requestChat({...config,messages,apiKey:restored.getModelKey('personal')}),'done');
  await restored.deleteConfiguredModel('personal');assert.equal(await get('records',['alice','personal']),undefined);
  user=null;team.teamState.user=null;const guest=await openPage('guest');
  await guest.saveConfiguredModel(config,'guest-fixture',{activate:false});assert.equal(guest.getModelKeyState('personal'),'device');
  assert.equal(guest.getSelectedModel().id,'personal');
  assert.equal((await get('records',['guest','personal'])).outerIv,undefined);
  const guestReopened=await openPage('guest-again');assert.equal(await requestChat({...config,messages,apiKey:guestReopened.getModelKey('personal')}),'done');
  assert.equal(calls.at(-1),'Bearer guest-fixture');await guestReopened.forgetConfiguredKeys();assert.equal(await get('keys','guest'),undefined);
  trusted=true;user='alice';team.teamState.user={id:user};
  const vaultUser=await openPage('vault');
  const officialConfig={...config,id:'trusted',baseUrl:'https://api.deepseek.com'};
  await vaultUser.saveConfiguredModel(officialConfig,'vault-key-fixture');assert.equal(vaultUser.getModelKeyState('trusted'),'saved');
  assert.equal(await get('records',['alice','trusted']),undefined);
  const next=await openPage('vault-reopen');
  assert.equal(await requestChat({...officialConfig,messages,apiKey:next.getModelKey('trusted')}),'proxied');assert.equal(proxyCalls,1);
  await next.forgetConfiguredKeys();assert.equal(vaultRecord,undefined);
  db.close();
});
