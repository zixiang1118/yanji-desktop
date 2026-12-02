import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {ORIGIN, startURL, withSiteOrigin} = require('../desktop/site.cjs');
const {createAccountGateway, localAccountOrigin} = require('../desktop/account.cjs');

test('desktop restores the Origin of a POST only for its packaged document',async()=>{
  const request = new Request(ORIGIN+'/api/account/login', {method:'POST',referrer:startURL,body:'test'});
  const trusted = withSiteOrigin(request);
  assert.equal(trusted.headers.get('origin'), ORIGIN);
  assert.equal(await trusted.text(), 'test');
  for (const init of [{}, {referrer:ORIGIN+'/other.html'}, {referrer:'https://example.org/index.html'},
    {referrer:startURL,headers:{origin:'null'}}, {referrer:startURL,headers:{'sec-fetch-site':'cross-site'}}]) {
    assert.equal(withSiteOrigin(new Request(request.url,{method:'POST',...init})),null);
  }
});

test('local account transport only accepts explicit loopback origins',()=>{
  assert.equal(localAccountOrigin('http://127.0.0.1:8794/'),'http://127.0.0.1:8794');
  assert.equal(localAccountOrigin(''),null);
  for (const url of ['https://example.org','http://127.0.0.1/x','http://user@127.0.0.1','http://10.0.0.2:8794'])
    assert.throws(()=>localAccountOrigin(url));
});

test('cloud tools still require a server-verified session',async()=>{
  const cookies=new EventEmitter();
  let token = '', upstreamFails = false, calls = 0, signedOut = 0;
  cookies.get=async()=>token?[{value:token}]:[];
  const ses={cookies,fetch:async()=>{
    calls++;
    if(upstreamFails)throw Error('offline');
    return Response.json({user:{id:'synthetic-user'},teams:[]});
  }};
  const gateway=createAccountGateway(ses,ORIGIN,()=>signedOut++);
  await assert.rejects(gateway.requireUser(),/请登录/);
  const req=()=>new Request(ORIGIN+'/api/account/session',{headers:{'X-Yanji-User':'synthetic-user'}});
  assert.equal((await (await gateway.handle(req())).json()).user,null);
  assert.equal(calls,0);
  token='a'.repeat(64);
  await gateway.handle(req());
  assert.equal(await gateway.requireUser(),'synthetic-user');
  assert.equal(calls,1);
  upstreamFails=true;
  await assert.rejects(gateway.handle(req()),/offline/);
  await assert.rejects(gateway.requireUser(),/offline/);
  token='';
  await assert.rejects(gateway.requireUser(),/请登录/);
  assert.equal(signedOut,1);
  token='b'.repeat(64); upstreamFails=true;
  await assert.rejects(gateway.handle(req()),/offline/);
  await assert.rejects(gateway.requireUser(),/offline/);
});

test('default desktop enters a local workspace without sending account requests',async()=>{
  const cookies=new EventEmitter();
  cookies.get=async()=>[];
  let calls=0;
  const gateway=createAccountGateway({cookies,fetch:async()=>{calls++;}},ORIGIN,()=>{});
  const req=(path,method='GET')=>new Request(ORIGIN+path,{method});
  const local=await (await gateway.handle(req('/api/account/session'))).json();
  assert.equal(local.localWorkspace,true);
  assert.equal(local.user.id,await gateway.requireUser());
  assert.deepEqual(local.teams,[]);
  assert.equal((await gateway.handle(req('/api/account/teams','POST'))).status,403);
  assert.equal((await gateway.handle(req('/api/teams/anything/files'))).status,403);
  assert.equal((await gateway.handle(req('/api/model-vault/device','POST'))).status,403);
  assert.equal(calls,0);
});

test('an unreachable cloud session falls back locally and a verified sign-in restores cloud access',async()=>{
  const cookies=new EventEmitter();
  let token='a'.repeat(64), online=false, changes=0;
  cookies.get=async()=>[{value:token}];
  cookies.set=async cookie=>{token=cookie.value;};
  cookies.flushStore=async()=>{};
  const cloudUser={id:'actual-cloud-user'};
  const fetch=async request=>{
    if(!online)throw Error('offline');
    if(request.method==='POST'){
      const valid=(await request.json()).password==='valid-password';
      return valid?Response.json({user:cloudUser},{headers:{'Set-Cookie':`yanji_session=${'b'.repeat(64)}; Max-Age=3600`}})
        :Response.json({error:'账号或密码不正确。'},{status:401});
    }
    assert.equal(token,'b'.repeat(64));
    return Response.json({user:cloudUser,teams:[{id:'cloud-team'}]});
  };
  const gateway=createAccountGateway({cookies,fetch},ORIGIN,()=>changes++);
  const getSession=async()=> (await gateway.handle(new Request(ORIGIN+'/api/account/session'))).json();
  const login=password=>gateway.handle(new Request(ORIGIN+'/api/account/login',{method:'POST',body:JSON.stringify({password})}));
  assert.equal((await getSession()).localWorkspace,true);
  assert.equal(token,'a'.repeat(64));
  await assert.rejects(login('valid-password'),/offline/);
  online=true;
  assert.equal((await login('invalid-password')).status,401);
  assert.equal((await getSession()).localWorkspace,true);
  assert.equal((await login('valid-password')).status,200);
  assert.equal(changes,1);
  assert.deepEqual(await getSession(),{user:cloudUser,teams:[{id:'cloud-team'}],localWorkspace:false});
  assert.equal(await gateway.requireUser(),cloudUser.id);
  assert.equal((await (await gateway.handle(new Request(ORIGIN+'/api/account/local-workspace',{method:'POST'}))).json()).localWorkspace,true);
  assert.equal(await gateway.requireUser(),'desktop-local');
  assert.equal(changes,2);
});
