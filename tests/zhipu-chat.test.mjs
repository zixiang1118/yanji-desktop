import test from 'node:test';
import assert from 'node:assert/strict';
import {createZhipuChatHandler} from '../server/zhipu-chat.mjs';
import {requestChat} from '../public/model-client.js';

const endpoint='https://open.bigmodel.cn/api/paas/v4/chat/completions';
const payload={model:'glm-4',messages:[{role:'user',content:'hello'}],stream:true};
const input=(body=payload,options={})=>new Request('https://yanji.example/api/models/zhipu/chat',{
  method:'POST',headers:{origin:'https://yanji.example','content-type':'application/json',authorization:'Bearer secret-key',...options.headers},
  body:JSON.stringify(body),signal:options.signal
});

test('official proxy streams to the fixed endpoint with only the intended headers and fields',async()=>{
  let call;
  const handler=createZhipuChatHandler({fetchImpl:async(url,options)=>{
    call={url,options};return new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  }});
  const response=await handler(input({...payload,url:'https://attacker.invalid',extra:'ignored'},{headers:{cookie:'session=private','x-target':'https://attacker.invalid'}}));
  assert.equal(call.url,endpoint);assert.equal(call.options.redirect,'manual');assert.equal(call.options.credentials,'omit');
  assert.deepEqual(Object.keys(call.options.headers).sort(),['Accept','Authorization','Content-Type']);
  assert.equal(call.options.headers.Authorization,'Bearer secret-key');
  assert.deepEqual(JSON.parse(call.options.body),payload);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.match(await response.text(),/hello/);
});

test('proxy rejects cross-origin requests, missing keys and redirects without disclosing provider errors',async()=>{
  let calls=0;
  const handler=createZhipuChatHandler({fetchImpl:async()=>{calls++;return new Response('secret-key', {status:302,headers:{location:'https://attacker.invalid'}});}});
  assert.equal((await handler(input(payload,{headers:{origin:'https://attacker.invalid'}}))).status,403);
  assert.equal((await handler(input(payload,{headers:{authorization:''}}))).status,401);
  assert.equal((await handler(input({...payload,messages:[]}))).status,400);
  assert.equal(calls,0);
  const result=await handler(input());assert.equal(result.status,502);assert.doesNotMatch(await result.text(),/secret-key|attacker/);assert.equal(calls,1);
});

test('upstream errors retain their HTTP status and do not expose echoed credentials',async()=>{
  const handler=createZhipuChatHandler({fetchImpl:async()=>new Response('secret-key',{status:401})});
  const result=await handler(input());assert.equal(result.status,401);assert.doesNotMatch(await result.text(),/secret-key/);
});

test('cancelling a response aborts the upstream stream',async()=>{
  let upstreamSignal,cancelled=false;
  const handler=createZhipuChatHandler({fetchImpl:async(_url,options)=>{
    upstreamSignal=options.signal;
    return new Response(new ReadableStream({pull(controller){controller.enqueue(new TextEncoder().encode('data: hello\n\n'));},cancel(){cancelled=true;}}),{headers:{'content-type':'text/event-stream'}});
  }});
  const result=await handler(input());const reader=result.body.getReader();await reader.read();await reader.cancel();
  assert.equal(upstreamSignal.aborted,true);assert.equal(cancelled,true);
});

test('browser routes only the exact official endpoint via proxy and consumes streaming responses',async()=>{
  const original=globalThis.fetch,calls=[];
  globalThis.fetch=async(target,options)=>{calls.push({target,options});return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});};
  try{
    assert.equal(await requestChat({baseUrl:'https://open.bigmodel.cn/api/paas/v4',apiKey:'key',...payload}),'ok');
    assert.equal(await requestChat({baseUrl:'https://open.bigmodel.cn.evil.invalid/api/paas/v4',apiKey:'key',...payload}),'ok');
    assert.equal(calls[0].target,'/api/models/zhipu/chat');
    assert.equal(calls[1].target,'https://open.bigmodel.cn.evil.invalid/api/paas/v4/chat/completions');
    assert.equal(calls[0].options.credentials,'omit');
  }finally{globalThis.fetch=original;}
});
