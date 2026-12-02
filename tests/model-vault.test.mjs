import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {digest} from '../server/team-auth.mjs';
import {handleModelVault} from '../server/model-vault.mjs';
import {consumeChatResponse} from '../public/model-client.js';

const endpoint = 'https://api.deepseek.com/chat/completions', secret = 'fake-secret-for-vault-test';
const textBody = {model:'my-model',messages:[{role:'user',content:'hello'}]};

async function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for(const name of ['0001_team_knowledge','0002_team_academic_role','0004_personal_model_credentials'])
    sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
  const users = ['alice','bob'];
  const tokens = {};
  for (const [index,user] of users.entries()) {
    tokens[user] = String(index+1).repeat(64);
    sql.prepare('INSERT INTO team_users VALUES(?,?,?,?,?,?,?)').run(user,user,user,'test','test','date','student');
    sql.prepare('INSERT INTO team_sessions VALUES(?,?,?)').run(await digest(tokens[user]),user,Date.now()+60000);
  }
  const env = {MODEL_VAULT_KEY:btoa('a'.repeat(32)),DB:{prepare(query) { return {bind(...args) {
    return {async first(){return sql.prepare(query).get(...args);},async run(){return sql.prepare(query).run(...args);},async all(){return {results:sql.prepare(query).all(...args)};}};
  }};}}};
  const call = (path,method='GET',body,user='alice',upstream,extra={}) => handleModelVault(new Request('https://test.invalid/api/model-vault'+path,{
    method,headers:{Origin:'https://test.invalid','X-Yanji-User':user,Cookie:'yanji_session='+tokens[user],'Content-Type':'application/json',...extra},
    ...(body?{body:JSON.stringify(body)}:{})
  }),env,upstream);
  const save = () => call('/models/test','PUT',{model:'my-model',endpoint,apiKey:secret});
  return {sql,env,call,save};
}

test('stored credentials survive sessions and isolate users, custom URLs, edits, redirects and errors',async()=>{
  const f=await fixture(), {call,sql}=f;
  assert.equal((await f.save()).status,200);
  assert.equal(JSON.stringify(sql.prepare('SELECT * FROM personal_model_credentials').all()).includes(secret),false);
  const meta=await call('').then(r=>r.json());assert.deepEqual(meta.models,[{id:'test',model:'my-model',endpoint}]);
  assert.deepEqual((await call('','GET',null,'bob').then(r=>r.json())).models,[]);
  assert.equal((await call('/models/test/chat','POST',textBody,'bob')).status,404);
  assert.equal((await call('/models/test/chat','POST',textBody,'alice',null,{'X-Yanji-User':'bob'})).status,409);
  assert.equal((await call('/models/test','DELETE',null,'alice',null,{Origin:'https://evil.invalid'})).status,403);
  assert.equal((await call('/models/test','PUT',{model:'new',endpoint:'https://evil.invalid/api',apiKey:secret})).status,400);
  assert.equal((await call('/models/test/chat','POST',{...textBody,model:'other'})).status,409);
  const visits=[];
  const redirect=await call('/models/test/chat','POST',{...textBody,endpoint:'https://evil.invalid'},'alice',async(url,init)=>{
    visits.push(url);assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer '+secret);return Response.redirect('https://evil.invalid',307);
  });
  assert.equal(redirect.status,502);assert.deepEqual(visits,[endpoint]);assert.doesNotMatch(await redirect.text(),/evil|fake-secret/);
  const error=await call('/models/test/chat','POST',textBody,'alice',async()=>Response.json({error:{message:secret}},{status:401}));
  assert.doesNotMatch(await error.text(),/fake-secret/);
  const original=sql.prepare('SELECT iv,ciphertext FROM personal_model_credentials').get();
  await f.save();assert.notDeepEqual(sql.prepare('SELECT iv,ciphertext FROM personal_model_credentials').get(),original);
  // A database rewrite of the stored endpoint or model cannot reuse the envelope.
  sql.prepare("UPDATE personal_model_credentials SET model_name='tampered'").run();
  assert.equal((await call('/models/test/chat','POST',{...textBody,model:'tampered'},'alice',()=>assert.fail())).status,503);
  sql.close();
});

test('relay sends only safe deltas and termination status including an echoed key split over frames',async()=>{
  const {sql,call,save}=await fixture();await save();
  const frames=['test|fake-','secret-for-','vault-test|end'].map(content=>({choices:[{index:0,delta:{content}}]}));
  frames.push({choices:[{index:0,delta:{},finish_reason:'length'}],usage:{total_tokens:52,untrusted:secret}});
  const response = await call('/models/test/chat','POST',textBody,'alice',async()=>new Response(
    frames.map(item=>'data: '+JSON.stringify(item)+'\n\n').join('')+'data: [DONE]\n\n',
    {headers:{'Content-Type':'text/event-stream','X-Upstream-Secret':secret}}));
  assert.equal(response.headers.get('X-Upstream-Secret'),null);
  const wire=await response.clone().text();
  assert.doesNotMatch(wire,/fake-|secret-for-|vault-test|untrusted/);
  let usage;
  await assert.rejects(consumeChatResponse(response,{apiKey:'local-opaque-handle',onMeta:meta=>{usage=meta.usage;}}),error=>
    error.name==='ModelTruncatedError' && error.partialText==='test|[密钥已隐藏]|end');
  assert.deepEqual(usage,{total_tokens:52});
  sql.close();
});

test('device unlock material is stable per account and requires a live matching session even without a vault master key',async()=>{
  const {sql,env,call}=await fixture();delete env.MODEL_VAULT_KEY;
  const binding=async user=> (await call('/device','POST',{},user).then(r=>r.json())).binding;
  const first=await binding('alice');assert.match(first,/^[a-f0-9]{64}$/);assert.equal(await binding('alice'),first);assert.notEqual(await binding('bob'),first);
  assert.deepEqual((await call('').then(r=>r.json())).endpoints,[]);
  sql.prepare("DELETE FROM team_sessions WHERE user_id='alice'").run();
  assert.equal((await call('/device','POST',{},'alice')).status,401);
  sql.close();
});

test('saved credential balance requests use the authenticated account and the official URL',async()=>{
  const f = await fixture();
  try {
    assert.equal((await f.save()).status,200);
    const notCalled = () => assert.fail('unauthorized requests must not reach the provider');
    assert.equal((await f.call('/models/test/balance','GET',null,'bob',notCalled)).status,404);
    const result = await f.call('/models/test/balance','GET',null,'alice',async (url,init) => {
      assert.equal(url,'https://api.deepseek.com/user/balance');
      assert.equal(init.method,'GET');
      assert.equal(init.headers.Authorization,'Bearer '+secret);
      assert.equal(init.redirect,'error');
      return Response.json({is_available:true,balance_infos:[{currency:'CNY',total_balance:'5.08',unused:secret}]});
    });
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{available:true,balances:[{currency:'CNY',amount:'5.08'}]});
    assert.equal((await f.call('/models/test','PUT',{
      model:textBody.model, endpoint:'https://api.openai.com/v1/chat/completions', apiKey:secret
    })).status,200);
    assert.equal((await f.call('/models/test/balance','GET',null,'alice',notCalled)).status,422);
  } finally {
    f.sql.close();
  }
});
