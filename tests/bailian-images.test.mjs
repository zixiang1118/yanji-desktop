import test from 'node:test';
import assert from 'node:assert/strict';
import {createBailianImageHandler} from '../server/bailian-images.mjs';
import {bailianImageEndpoint,bailianImageResultUrl,bailianNativeImageBody} from '../public/bailian-endpoints.js';
const origin='https://site.example',endpoint='https://dashscope.aliyuncs.com/compatible-mode/v1/images/generations';
const asset='https://dashscope-result-sz.oss-cn-shenzhen.aliyuncs.com/image.png?Expires=123&Signature=fixture';
const body=JSON.parse(bailianNativeImageBody(JSON.stringify({model:'qwen-image-3.0-pro',prompt:'private research fixture',size:'2560x1440',n:1,image:['data:image/png;base64,AQID']})));
function request(path='/api/images/qwen/tasks',data=body,headers={}){return new Request(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer fixture-user-key','X-Yanji-Bailian-Endpoint':endpoint,...headers},body:JSON.stringify(data)});}
test('Relay only allows exact Beijing Images endpoint and official result hosts',()=>{
  assert.equal(bailianImageEndpoint(endpoint),endpoint);
  assert.equal(bailianImageEndpoint('https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'),'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/images/generations');
  for(const value of ['http://dashscope.aliyuncs.com/compatible-mode/v1','https://dashscope.aliyuncs.com.evil.test/compatible-mode/v1','https://user@dashscope.aliyuncs.com/compatible-mode/v1','https://dashscope.aliyuncs.com:444/compatible-mode/v1','https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions','https://127.0.0.1/compatible-mode/v1','https://dashscope-intl.aliyuncs.com/compatible-mode/v1',endpoint+'?key=foo'])assert.equal(bailianImageEndpoint(value),null,value);
  assert.equal(bailianImageResultUrl(asset),asset);
  for(const value of ['http://localhost/private','https://evil.test/asset.png','https://dashscope-a.oss-cn-beijing.aliyuncs.com.evil.test/a','https://user@dashscope-a.oss-cn-beijing.aliyuncs.com/a'])assert.equal(bailianImageResultUrl(value),null);
});
test('Async submission sends the native body once, forwards only own key and promptly returns a task',async()=>{
  let calls=0;
  const handle=createBailianImageHandler({fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,'https://dashscope.aliyuncs.com/api/v1/services/aigc/image-generation/generation');assert.equal(options.redirect,'manual');assert.ok(options.body instanceof ArrayBuffer);
    assert.deepEqual(options.headers,{Authorization:'Bearer fixture-user-key','Content-Type':'application/json',Accept:'application/json','X-DashScope-Async':'enable'});
    assert.deepEqual(await new Response(options.body).json(),body);
    return Response.json({output:{task_id:'fixture-task-1',task_status:'PENDING'},unrelated:'private'});
  }});
  const response=await handle(request());assert.equal(response.status,202);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{task:{id:'fixture-task-1',status:'PENDING'}});assert.equal(calls,1);
});
test('Download strips authorization, cookies and redirects, and returns binary without caching',async()=>{
  const handle=createBailianImageHandler({fetchImpl:async(url,options)=>{
    assert.equal(url,asset);assert.deepEqual(options.headers,{Accept:'image/png, image/jpeg, image/webp'});assert.equal(options.redirect,'manual');
    return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/png'}});
  }});
  const response=await handle(request('/api/images/qwen/download',{url:asset},{Cookie:'private-cookie'}));
  assert.equal(response.headers.get('content-type'),'image/png');assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[1,2,3]);
});
test('Connectivity check uses only GET models and does not generate an image',async()=>{
  let calls=0;
  const handle=createBailianImageHandler({fetchImpl:async(url,options)=>{calls++;assert.match(url,/\/models$/);assert.equal(options.method,'GET');assert.equal(options.body,undefined);return Response.json({data:[{id:'qwen-image-3.0-pro'}]});}});
  const response=await handle(request('/api/images/qwen/check',{model:'qwen-image-3.0-pro'}));
  assert.deepEqual(await response.json(),{connected:true,keyValid:true,modelListed:true,message:'已连接百炼，Key 验证通过，模型在可用列表中。'});assert.equal(calls,1);
});
test('Origin, destination, missing key and oversized requests fail before fetch',async()=>{
  let calls=0;const handle=createBailianImageHandler({fetchImpl:async()=>{calls++;throw Error('unexpected');}});
  assert.equal((await handle(request(undefined,body,{Origin:'https://evil.example'}))).status,403);
  assert.equal((await handle(request(undefined,body,{'X-Yanji-Bailian-Endpoint':'https://localhost/private'}))).status,400);
  assert.equal((await handle(request(undefined,body,{Authorization:''}))).status,401);
  assert.equal((await handle(request(undefined,body,{'Content-Length':String(35*1024*1024)}))).status,413);
  assert.equal((await handle(request('/api/images/qwen/download',{url:'https://localhost/private'}))).status,400);
  assert.equal((await handle(new Request(origin+'/api/images/qwen'))).status,405);assert.equal(calls,0);
});
test('Provider failures do not retry or echo private input and remain distinguishable from network errors',async()=>{
  let calls=0;const handle=createBailianImageHandler({fetchImpl:async()=>{calls++;return Response.json({error:{code:'InvalidApiKey',message:'fixture-user-key private research fixture'}},{status:401});}});
  const response=await handle(request());assert.equal(response.status,401);const value=await response.text();assert.match(value,/已连接百炼/);assert.doesNotMatch(value,/fixture-user-key|private research/);assert.equal(calls,1);
  const failed=createBailianImageHandler({fetchImpl:async()=>{throw Error('private connection data');}});
  const network=await failed(request());assert.equal(network.status,502);assert.equal((await network.json()).error.code,'UPSTREAM_CONNECTION_FAILED');
});
test('Timeout cancels the upstream operation without retrying',async()=>{
  let calls=0;const handle=createBailianImageHandler({generationTimeoutMs:5,fetchImpl:async(url,{signal})=>{calls++;await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true}));}});
  const response=await handle(request());assert.equal(response.status,504);assert.equal((await response.json()).error.code,'UPSTREAM_TIMEOUT');assert.equal(calls,1);
});
test('Image download rejects redirects, HTML and large payloads',async()=>{
  for(const upstream of [new Response(null,{status:302,headers:{Location:'https://evil.test'}}),new Response('<html>',{headers:{'Content-Type':'text/html'}}),new Response('x',{headers:{'Content-Type':'image/png','Content-Length':String(21*1024*1024)}})]){
    const response=await createBailianImageHandler({fetchImpl:async()=>upstream})(request('/api/images/qwen/download',{url:asset}));assert.equal(response.status,502);
  }
  const handle=createBailianImageHandler({fetchImpl:async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(21*1024*1024));c.close();}}),{headers:{'Content-Type':'image/png'}})});
  const response=await handle(request('/api/images/qwen/download',{url:asset}));await assert.rejects(response.arrayBuffer(),/过大/);
});

test('Status polling uses GET on the original workspace, never submits generation',async()=>{
  let status='RUNNING',calls=0;
  const workspace='https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
  const handle=createBailianImageHandler({fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1/tasks/task-1');
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);
    assert.deepEqual(options.headers,{Authorization:'Bearer fixture-user-key',Accept:'application/json'});
    return Response.json({output:{task_id:'task-1',task_status:status,choices:[{message:{content:[{image:asset}]}}]}});
  }});
  const poll=()=>handle(request('/api/images/qwen/status',{task_id:'task-1'},{'X-Yanji-Bailian-Endpoint':workspace}));
  assert.deepEqual(await (await poll()).json(),{task:{id:'task-1',status:'RUNNING'}});
  status='SUCCEEDED';assert.deepEqual(await (await poll()).json(),{task:{id:'task-1',status:'SUCCEEDED'},data:[{url:asset}]});
  for(status of ['FAILED','CANCELED','UNKNOWN']){
    const payload=await (await poll()).json();assert.equal(payload.task.status,status);assert.equal(payload.error.code,'TASK_'+status);assert.equal(payload.data,undefined);
  }
  assert.equal(calls,5);
});

test('Task IDs cannot alter paths; invalid or mismatched responses do not create another task',async()=>{
  let calls=0;const handle=createBailianImageHandler({fetchImpl:async()=>{calls++;return Response.json({output:{task_id:'other-task',task_status:'SUCCEEDED'}});}});
  for(const task_id of ['../models','abc?x=1','https://evil.test','a/b','%2f',null,'x'.repeat(129)])assert.equal((await handle(request('/api/images/qwen/status',{task_id}))).status,400);
  assert.equal(calls,0);
  assert.equal((await handle(request('/api/images/qwen/status',{task_id:'task-1'}))).status,502);assert.equal(calls,1);
});

test('524 HTML is reported as timeout and old clients are rejected before generation',async()=>{
  let calls=0;const handle=createBailianImageHandler({fetchImpl:async()=>{calls++;return new Response('<html>private diagnostic text</html>',{status:524});}});
  const old=await handle(request('/api/images/qwen'));assert.equal(old.status,409);assert.equal(calls,0);
  const response=await handle(request());assert.equal(response.status,504);
  const payload=await response.json();assert.equal(payload.error.code,'UPSTREAM_TIMEOUT');assert.match(payload.error.message,/524/);assert.doesNotMatch(JSON.stringify(payload),/JSON|private diagnostic/);assert.equal(calls,1);
});
