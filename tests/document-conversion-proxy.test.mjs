import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentConversionHandler} from '../server/document-conversion.mjs';

const output = {version:1, engine:'markitdown', format:'markdown', text:'[第 1 页]\nStudy evidence', pages:1,
  coverage:{profile:'chat', totalPages:1, pagesRead:1, pagesWithText:1, extractedCharacters:28, sourceCharacters:28, truncated:false},
  warnings:['未执行 OCR。'], metadata:{engineVersion:'0.1.9', pageMapping:true, ocr:false, sourceRevision:'verified-revision'}};
const input = (options = {}) => new Request(options.url || 'http://127.0.0.1:8794/api/documents/convert?filename=论文.pdf&profile=chat', {
  method:options.method || 'POST', headers:{origin:'http://127.0.0.1:8794', 'content-type':'application/pdf', ...options.headers},
  ...(options.method === 'GET' ? {} : {body:options.body || new Uint8Array([37,80,68,70,45])}), signal:options.signal
});
const json = (body=output) => Response.json(body);

test('local conversion forwards only original bytes and a fixed conversion route', async () => {
  let call;
  const handler=createDocumentConversionHandler({fetchImpl:async(url, options)=>{call={url,options};return json({...output, privatePath:'C:/private', apiKey:'must-not-appear'});}});
  const result=await handler(input({headers:{cookie:'yanji_session=private', authorization:'Bearer model-secret', 'x-target':'https://attacker.invalid'}}));
  assert.equal(result.status,200);
  const target=new URL(call.url);
  assert.equal(target.origin,'http://127.0.0.1:8795');assert.equal(target.pathname,'/v1/convert');assert.equal(target.searchParams.get('filename'),'论文.pdf');
  assert.deepEqual([...call.options.body],[37,80,68,70,45]);
  assert.deepEqual(Object.keys(call.options.headers).sort(),['Accept','Content-Type']);
  assert.equal(call.options.credentials,'omit');assert.equal(call.options.redirect,'manual');
  const payload=await result.json();assert.equal(payload.text,output.text);assert.equal(payload.pages,1);
  assert.equal(payload.coverage.extractedCharacters,output.text.length);assert.equal(payload.metadata.pageMapping,true);
  assert.equal(payload.privatePath,undefined);assert.equal(payload.apiKey,undefined);
  assert.equal(result.headers.get('cache-control'),'no-store');
});

test('production never attempts to fetch a browser-local converter without explicit configuration', async()=>{
  let calls=0;
  const handler=createDocumentConversionHandler({fetchImpl:async()=>{calls++;return json();}});
  const result=await handler(input({url:'https://yanji.example/api/documents/convert?filename=paper.pdf',headers:{origin:'https://yanji.example'}}));
  assert.equal(result.status,503);assert.equal((await result.json()).code,'converter_not_configured');assert.equal(calls,0);
});

test('remote conversion requires a session and forwards only an operator-held service token',async()=>{
  let call, checks=0;
  const handler=createDocumentConversionHandler({authorize:async(_request,db)=>{assert.equal(db,'database');checks++;},fetchImpl:async(url,options)=>{call={url,options};return json();}});
  const req=()=>input({url:'https://yanji.example/api/documents/convert?filename=talk.pptx',headers:{origin:'https://yanji.example',cookie:'session-private',authorization:'Bearer model-private'}});
  const env={DOCUMENT_CONVERTER_URL:'https://converter.example',DOCUMENT_CONVERTER_TOKEN:'service-private',DB:'database'};
  assert.equal((await handler(req(),env)).status,200);assert.equal(checks,1);
  assert.equal(new URL(call.url).origin,'https://converter.example');assert.equal(call.options.headers.Authorization,'Bearer service-private');
  assert.equal(call.options.headers.cookie,undefined);
  const denied=createDocumentConversionHandler({authorize:async()=>{throw Error('private session diagnostic');},fetchImpl:async()=>{throw Error('must not fetch');}});
  const result=await denied(req(),env);assert.equal(result.status,401);assert.doesNotMatch(await result.text(),/private session diagnostic/);
  assert.equal((await handler(req(),{...env,DOCUMENT_CONVERTER_URL:'http://converter.example'})).status,503);
});

test('invalid origins, file names, profiles and non-file bodies never reach the service',async()=>{
  let calls=0;
  const handler=createDocumentConversionHandler({fetchImpl:async()=>{calls++;return json();}});
  assert.equal((await handler(input({headers:{origin:'https://attacker.invalid'}}))).status,403);
  assert.equal((await handler(input({url:'http://127.0.0.1:8794/api/documents/convert?filename=..%2Fsecret.pdf'}))).status,400);
  assert.equal((await handler(input({url:'http://127.0.0.1:8794/api/documents/convert?filename=x.exe'}))).status,415);
  assert.equal((await handler(input({url:'http://127.0.0.1:8794/api/documents/convert?filename=x.pdf&profile=unlimited'}))).status,400);
  assert.equal((await handler(input({headers:{'content-type':'text/plain'}}))).status,415);
  assert.equal((await handler(input({headers:{'content-length':String(33*1024*1024)}}))).status,413);
  assert.equal((await handler(input({url:'http://127.0.0.1:8794/api/documents/convert?filename=x.pdf&profile=knowledge',headers:{'content-length':String(16*1024*1024)}}))).status,413);
  assert.equal(calls,0);
});

test('redirects, upstream errors and malformed responses do not leak upstream diagnostics',async()=>{
  for (const [response,status] of [
    [new Response('secret',{status:302,headers:{location:'https://attacker.invalid'}}),502],
    [new Response('secret path and token',{status:422}),422],
    [new Response('<script>secret</script>',{headers:{'content-type':'text/html'}}),502],
    [Response.json({text:'secret'}),502],
    [new Response('{not json',{headers:{'content-type':'application/json'}}),502]
  ]) {
    const handler=createDocumentConversionHandler({fetchImpl:async()=>response});
    const result=await handler(input());assert.equal(result.status,status);assert.doesNotMatch(await result.text(),/secret|attacker/);
  }
});

test('cancellation and timeout abort upstream conversion with distinct outcomes',async()=>{
  let upstreamSignal;
  const fetchImpl=async(_url,options)=>{upstreamSignal=options.signal;return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));};
  const controller=new AbortController(),handler=createDocumentConversionHandler({fetchImpl});
  const pending=handler(input({signal:controller.signal}));
  // Let upload preparation finish before cancelling the active conversion.
  while(!upstreamSignal) await new Promise(resolve=>setImmediate(resolve));
  controller.abort();const cancelled=await pending;assert.equal(cancelled.status,499);assert.equal(upstreamSignal.aborted,true);
  const timeout=createDocumentConversionHandler({fetchImpl,timeoutMs:5});
  assert.equal((await timeout(input())).status,504);
});

test('health probing uses the fixed health route without echoing converter internals',async()=>{
  let call;
  const handler=createDocumentConversionHandler({fetchImpl:async(url,options)=>{call={url,options};return json({status:'ok',version:'0.1.9',python:'private/path'});}});
  const result=await handler(input({url:'http://127.0.0.1:8794/api/documents/health',method:'GET'}));
  assert.equal(call.url,'http://127.0.0.1:8795/health');assert.equal(call.options.method,'GET');
  assert.deepEqual(await result.json(),{status:'ok',engine:'markitdown',version:'0.1.9'});
});

test('Office layout conversion uses only a local binary endpoint and validates its artifact',async()=>{
  const layoutUrl = 'http://127.0.0.1:8794/api/documents/office-layout?format=pdf';
  const mime = 'application/pdf', pdf = new TextEncoder().encode('%PDF-1.7\n');
  let call;
  const handler = createDocumentConversionHandler({fetchImpl:async(url,options) => {
    call = {url,options};
    return new Response(pdf,{headers:{'Content-Type':mime}});
  }});
  const bytes = Uint8Array.of(80,75,3,4);
  const request = (url = layoutUrl,headers = {}) => input({url,body:bytes,headers});
  const converted = await handler(request(layoutUrl,{cookie:'browser-secret'}),{DOCUMENT_CONVERTER_TOKEN:'unused'});
  assert.equal(converted.status,200);
  assert.equal(converted.headers.get('content-type'),mime);
  assert.equal(converted.headers.get('cache-control'),'no-store');
  assert.deepEqual(new Uint8Array(await converted.arrayBuffer()),pdf);
  assert.equal(call.url,'http://127.0.0.1:8795/v1/office-layout?format=pdf');
  assert.deepEqual(call.options.headers,{Accept:mime,'Content-Type':'application/octet-stream'});
  assert.deepEqual(call.options.body,bytes);

  call = null;
  assert.equal((await handler(request(layoutUrl+'&format=docx'))).status,400);
  assert.equal((await handler(request(layoutUrl,{origin:'https://example.invalid'}))).status,403);
  assert.equal((await handler(request(),{DOCUMENT_CONVERTER_URL:'https://converter.example'})).status,503);
  assert.equal((await handler(request(layoutUrl.replace('http://127.0.0.1:8794','https://yanji.example'),
    {origin:'https://yanji.example'}),{DOCUMENT_CONVERTER_URL:'https://converter.example'})).status,503);
  assert.equal(call,null);

  const invalid = createDocumentConversionHandler({fetchImpl:async() => new Response('not a PDF',{headers:{'Content-Type':mime}})});
  assert.equal((await invalid(request())).status,502);
});
