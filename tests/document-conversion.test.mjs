import test from 'node:test';
import assert from 'node:assert/strict';
import {convertDocument, validateDocumentConversion, isConvertedMarkdown} from '../public/document-conversion.js';
import {parseAttachment} from '../public/document-attachments.js';

const file = (name='报告.docx', content='office data') => new File([content], name);
function result(text='# 标题\n\n正文', extra={}) {
  return {version:1, engine:'markitdown', format:'markdown', text, markdown:text, warnings:[],
    coverage:{profile:'chat',truncated:false,extractedCharacters:text.length,sourceCharacters:text.length},
    metadata:{engineVersion:'0.1.9',sourceRevision:'ed178abc',ocr:false,pageMapping:false}, ...extra};
}
const json = value => new Response(JSON.stringify(value), {headers:{'Content-Type':'application/json'}});
async function globals(values, run) {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
  try{return await run();}finally{for(const [key,descriptor] of Object.entries(saved))if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
}

test('conversion posts original file to same-origin JSON API and keeps canonical Markdown',async()=>{
  const input=file('组会 + 研究.pptx'); const progress=[];
  const converted=await convertDocument(input,{onProgress:note=>progress.push(note),fetchImpl:async(url,options)=>{
    const parsed=new URL(url,'http://127.0.0.1');
    assert.equal(parsed.pathname,'/api/documents/convert');
    assert.equal(parsed.searchParams.get('filename'),input.name);assert.equal(parsed.searchParams.get('profile'),'chat');
    assert.equal(options.method,'POST');assert.equal(options.credentials,'same-origin');assert.equal(options.body,input);
    assert.equal(options.headers['Content-Type'],'application/octet-stream');assert.ok(options.signal instanceof AbortSignal);
    return json(result('## 幻灯片 1\n\n研究问题',{metadata:{ocr:false,pageMapping:false,slideCount:1}}));
  }});
  assert.equal(converted.text,'## 幻灯片 1\n\n研究问题');
  assert.equal(converted.conversion.slideCount,1);assert.equal(converted.pages,undefined);
  assert.match(converted.warnings[0],/MarkItDown.*未执行 OCR/);assert.equal(converted.coverage.extractedCharacters,converted.text.length);
  assert.equal(isConvertedMarkdown(converted),true);assert.equal(isConvertedMarkdown({warnings:converted.warnings}),true);
  assert.equal(isConvertedMarkdown({warnings:['文档转换服务未完成；已改用浏览器本机提取原文。']}),false);
  assert.equal(isConvertedMarkdown({conversion:{engine:'markitdown',format:'markdown',ocr:true,pageMapping:false}}),false);
  assert.equal(progress.length,2);
});

test('real PDF page mapping survives and chat text has no old length or page ceiling',async()=>{
  const text='[第 1 页]\n'+'研究文字。'.repeat(15000)+'\n[第 501 页]\n最后一页';
  const converted=await convertDocument(file('长文.pdf'),{fetchImpl:async()=>json(result(text,{pages:501,
    metadata:{ocr:false,pageMapping:true},coverage:{profile:'chat',truncated:false,extractedCharacters:text.length,totalPages:501,pagesRead:501,pagesWithText:2}}))});
  assert.equal(converted.text,text);assert.equal(converted.pages,501);assert.equal(converted.coverage.maxCharacters,undefined);
  assert.match(converted.text,/\[第 501 页\]/);assert.equal(converted.coverage.truncated,false);
});

test('malformed conversion responses and invented page counts never become saved documents',async()=>{
  const bad=[null,[],{}, {...result(),engine:'html'}, {...result(),format:'html'}, {...result(),markdown:'different'},
    {...result(),warnings:[{}]}, {...result(),metadata:{ocr:true,pageMapping:false}},
    {...result(),coverage:{profile:'chat',truncated:false,extractedCharacters:3}},
    {...result(),pages:2}, {...result(),metadata:{ocr:false,pageMapping:true}}];
  for(const value of bad)await assert.rejects(convertDocument(file(),{fetchImpl:async()=>json(value)}),/无效|页码/);
  await assert.rejects(convertDocument(file(),{fetchImpl:async()=>new Response('<script>alert(1)</script>',{headers:{'Content-Type':'text/html'}})}),/JSON/);
  await assert.rejects(convertDocument(file('mapped.pdf'),{fetchImpl:async()=>json(result('没有页码标记',{pages:1,metadata:{ocr:false,pageMapping:true},
    coverage:{profile:'chat',truncated:false,extractedCharacters:6,totalPages:1,pagesRead:1,pagesWithText:1}}))}),/页码标记/);
});

test('knowledge enforces file/page limits before storage and bounds Markdown to 500000 characters',async()=>{
  let calls=0;
  await assert.rejects(convertDocument({name:'large.docx',size:15*1024*1024+1},{profile:'knowledge',fetchImpl:async()=>{calls++;}}),/15 MB/);
  assert.equal(calls,0);
  await assert.rejects(convertDocument(file('old.doc'),{profile:'knowledge'}),/DOCX/);
  const text='x'.repeat(500020), coverage={profile:'knowledge',truncated:false,extractedCharacters:text.length,sourceCharacters:text.length};
  const converted=await convertDocument(file(),{profile:'knowledge',fetchImpl:async()=>json(result(text,{coverage}))});
  assert.ok(converted.text.length<=500000);assert.equal(converted.coverage.maxCharacters,500000);
  assert.equal(converted.coverage.truncated,true);assert.equal(converted.coverage.sourceCharacters,500020);
  assert.match(converted.warnings.join(' '),/截断|前部/);
  await assert.rejects(convertDocument(file('long.pdf'),{profile:'knowledge',fetchImpl:async()=>json(result('[第 1 页]',{pages:501,
    metadata:{ocr:false,pageMapping:true},coverage:{profile:'knowledge',truncated:false,extractedCharacters:7,totalPages:501,pagesRead:501,pagesWithText:1}}))}),/500 页/);
});

test('network failure and unavailable service give actionable office-format guidance',async()=>{
  for(const fetchImpl of [async()=>{throw new TypeError('network')},async()=>new Response('',{status:503}),async()=>new Response('',{status:404})]) {
    await assert.rejects(convertDocument(file('slides.pptx'),{fetchImpl}),/转换服务.*启动|转换服务.*配置/);
  }
});

test('user abort and timeout reject even when fetch ignores its signal',async()=>{
  const stop=new AbortController(); let started;
  const began=new Promise(resolve=>started=resolve);
  const pending=convertDocument(file(),{signal:stop.signal,fetchImpl:async()=>{started();return new Promise(()=>{})}});
  await began;stop.abort();await assert.rejects(pending,{name:'AbortError'});
  await assert.rejects(convertDocument(file(),{timeoutMs:10,fetchImpl:async()=>new Promise(()=>{})}),error=>error.code==='CONVERSION_TIMEOUT');
});

test('DOM parser prefers conversion, falls back to isolated Worker with warning, and never falls back on cancel',async()=>{
  let workers=0;
  class Worker {
    constructor(){workers++;}
    postMessage(){queueMicrotask(()=>this.onmessage({data:{kind:'done',result:{text:'浏览器正文',warnings:['浏览器提示']}}}));}
    terminate(){}
  }
  await globals({document:{},Worker,fetch:async()=>json(result())},async()=>{
    const parsed=await parseAttachment(file());assert.equal(parsed.conversion.engine,'markitdown');assert.equal(workers,0);
  });
  await globals({document:{},Worker,fetch:async()=>new Response('',{status:503})},async()=>{
    const parsed=await parseAttachment(file('fallback.pdf'));assert.equal(parsed.text,'浏览器正文');assert.equal(parsed.conversion,undefined);
    assert.match(parsed.warnings.join(' '),/转换服务未完成.*浏览器本机/);assert.equal(workers,1);
    await assert.rejects(parseAttachment(file('slides.pptx')),/需要文档转换服务/);assert.equal(workers,1);
  });
  const stop=new AbortController();let started;const began=new Promise(resolve=>started=resolve);
  await globals({document:{},Worker,fetch:async()=>{started();return new Promise(()=>{})}},async()=>{
    const pending=parseAttachment(file(),{signal:stop.signal});await began;stop.abort();
    await assert.rejects(pending,{name:'AbortError'});assert.equal(workers,1);
  });
});

test('raw TXT stays in browser Worker and never calls document conversion',async()=>{
  let posts=0;
  class Worker {postMessage(message){posts++;assert.equal(message.type,'txt');queueMicrotask(()=>this.onmessage({data:{kind:'done',result:{text:'原始文字',warnings:[]}}}));}terminate(){}}
  await globals({document:{},Worker,fetch:async()=>{throw Error('must not upload raw text')}},async()=>{
    const parsed=await parseAttachment(file('note.txt','原始文字'));assert.equal(parsed.text,'原始文字');assert.equal(posts,1);
  });
});
