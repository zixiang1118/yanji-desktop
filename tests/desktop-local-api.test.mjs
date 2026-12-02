import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,realpath,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createLocalApi} from '../desktop/local-api.mjs';
import {createLocalConverter,findConverterPython} from '../desktop/local-converter.mjs';
import {docx} from './fixtures/desktop-documents.mjs';

const origin='https://yanji-research.yanji-research-20261025.workers.dev';
const req=(path,options)=>new Request(origin+path,options);
const post=(bytes,extra)=>({method:'POST',headers:{origin,'content-type':'application/octet-stream',...extra},body:bytes});

test('an installation on C can discover the existing environment on another fixed drive', {
  skip:process.platform!=='win32' || !process.env.YANJI_TEST_LOCAL_CONVERTER,
},async ()=>{
  const folder=path.join(os.homedir(),'AppData','Local','Programs','研迹','resources');
  assert.equal(path.parse(folder).root.toUpperCase(),'C:\\');
  const result=await findConverterPython({locations:[folder],resourcesPath:folder});
  const expected='D:/科研agent/tools/yanji-document-converter/.venv/Scripts/python.exe';
  assert.equal(await realpath(result.file),await realpath(expected));
});

test('local desktop dispatch uses the current web handlers; cloud account, teams, and vault pass through',async t=>{
  const calls=[];
  const api=createLocalApi({fetchImpl:async url=>{
    calls.push(String(url));
    return new Response('%PDF-1.4\nfixture',{headers:{'content-type':'application/pdf'}});
  }});
  t.after(()=>api.close());
  for(const path of ['/api/account/session','/api/teams/synthetic/bases','/api/model-vault/entries','/api/health','/api/unknown']){
    assert.equal(await api.handle(req(path)),null);
  }
  assert.equal(await api.handle(new Request('https://other.test/api/literature/search')),null);
  assert.equal((await api.handle(req('/api/literature/search'))).status,405);
  assert.equal((await api.handle(req('/api/cells/atcc/search'))).status,400);
  assert.equal((await api.handle(req('/api/models/zhipu/chat'))).status,405);
  assert.notEqual(await api.handle(req('/api/images/qwen/status')),null);
  const full=await api.handle(req('/api/literature/fulltext?provider=arxiv&id=2401.12345v2'));
  assert.equal(full.status,200);assert.match(await full.text(),/^%PDF/);
  assert.deepEqual(calls,['https://arxiv.org/pdf/2401.12345v2']);
});

test('converter carries only approved same-origin requests and drops cloud credentials',async t=>{
  const calls=[];
  const converter={
    async capabilities(){return {officeLayout:true,conversion:true};}, async close(){},
    async fetch(url,options){
      calls.push({url,options});
      return new Response('%PDF-1.4', {headers:{'content-type':'application/pdf'}});
    },
  };
  const api=createLocalApi({converter});t.after(()=>api.close());
  assert.equal((await api.handle(req('/api/documents/office-layout?format=pdf',post('file',{origin:'https://another.site'})))).status,403);
  assert.equal(calls.length,0);
  const output=await api.handle(req('/api/documents/office-layout?format=pdf',post('file',{
    authorization:'Bearer synthetic',cookie:'synthetic=1',
  })));
  assert.equal(output.status,200);assert.equal(await output.text(),'%PDF-1.4');
  assert.equal(calls.length,1);assert.equal(calls[0].url,'http://127.0.0.1:8795/v1/office-layout?format=pdf');
  const forwarded=new Headers(calls[0].options.headers);
  for(const name of ['authorization','cookie','origin'])assert.equal(forwarded.has(name),false);
  assert.deepEqual(await (await api.handle(req('/api/documents/capabilities'))).json(),{officeLayout:true,conversion:true});
});

test('thesis web search uses the bundled handler and forwards only public search terms',async t=>{
  const calls=[];
  const api=createLocalApi({thesisSearxngUrl:'',fetchImpl:async (url,options)=>{
    calls.push(new URL(url));
    const headers=new Headers(options.headers);
    assert.equal(headers.has('cookie'),false);
    assert.equal(headers.has('authorization'),false);
    if (new URL(url).hostname === 'www.bing.com') return new Response('<rss><channel></channel></rss>');
    return Response.json({query:{pages:[{pageid:30621,index:1,title:'Information retrieval',extract:'An introduction to retrieval and indexing.'}]}});
  }});
  t.after(()=>api.close());
  const options={method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer synthetic',cookie:'synthetic=1'},
    body:JSON.stringify({query:'information retrieval'})};
  assert.equal((await api.handle(req('/api/thesis/web-search',{...options,headers:{...options.headers,origin:'https://another.site'}}))).status,403);
  assert.equal(calls.length,0);
  const result=await (await api.handle(req('/api/thesis/web-search',options))).json();
  assert.equal(result.status,'success');
  assert.equal(result.records[0].url,'https://en.wikipedia.org/?curid=30621');
  assert.equal(result.records[0].excerpt,'An introduction to retrieval and indexing.');
  assert.deepEqual(calls.map(url=>url.hostname),['www.bing.com','en.wikipedia.org','en.wikipedia.org']);
  assert.equal(calls[0].searchParams.get('q'),'information retrieval');
  assert.equal(calls[1].searchParams.get('gsrsearch'),'information retrieval');
  assert.equal(calls[2].searchParams.get('pageids'),'30621');
});

test('the missing-converter case never falls back to another listener or the cloud',async t=>{
  const converter=createLocalConverter({python:'nonabsolute-program',fetchImpl:()=>{throw Error('unexpected dial');}});
  const api=createLocalApi({converter});t.after(()=>api.close());
  assert.equal((await (await api.handle(req('/api/documents/capabilities'))).json()).officeLayout,false);
  assert.equal((await api.handle(req('/api/documents/office-layout?format=pdf', post(docx())))).status,503);
});

test('owned sidecar converts actual synthetic Office documents using the local environment', {
  skip:!process.env.YANJI_TEST_LOCAL_CONVERTER,
  timeout:240000,
},async t=>{
  let healthURL;
  const converter=createLocalConverter({fetchImpl:(url,options)=>{
    if(new URL(url).pathname==='/desktop-health')healthURL=url;
    return fetch(url,options);
  }});
  const api=createLocalApi({converter});t.after(()=>api.close());
  const caps=await (await api.handle(req('/api/documents/capabilities'))).json();
  assert.deepEqual(caps,{officeLayout:true,conversion:true});
  assert.equal(new URL(healthURL).hostname,'127.0.0.1');
  assert.notEqual(new URL(healthURL).port,'8795');
  assert.equal((await fetch(healthURL)).status,403);
  const rendered=await api.handle(req('/api/documents/office-layout?format=pdf',post(docx())));
  const pdf=Buffer.from(await rendered.arrayBuffer());
  assert.equal(rendered.status,200,pdf.toString('utf8',0,200));assert.equal(pdf.toString('ascii',0,5),'%PDF-');
  // Generate an actual Word 97 file. The web extraction test's small synthetic
  // OLE stream is enough for a text-parser test but does not contain a Word layout.
  const tmp=await realpath(os.tmpdir()),dir=await mkdtemp(path.join(tmp,'yanji-desktop-office-'));
  t.after(async()=>{assert.equal(path.dirname(await realpath(dir)),tmp);assert.ok(path.basename(dir).startsWith('yanji-desktop-office-'));await rm(dir,{recursive:true,force:true});});
  const source=path.join(dir,'synthetic.docx');await writeFile(source,docx());
  await promisify(execFile)('C:/Program Files/LibreOffice/program/soffice.exe',[
    '--headless','--norestore','--nologo','-env:UserInstallation='+pathToFileURL(path.join(dir,'profile')).href,
    '--convert-to','doc:MS Word 97','--outdir',dir,source],{windowsHide:true,timeout:65000});
  const binary=await readFile(path.join(dir,'synthetic.doc'));
  const legacy=await api.handle(req('/api/documents/office-layout?format=docx',post(binary)));
  const modern=Buffer.from(await legacy.arrayBuffer());
  assert.equal(legacy.status,200,modern.toString('utf8',0,200));assert.deepEqual([...modern.subarray(0,4)],[80,75,3,4]);
  const markdown=await api.handle(req('/api/documents/convert?filename=synthetic.docx&profile=chat',post(docx())));
  const result=await markdown.json();assert.equal(markdown.status,200,JSON.stringify(result).slice(0,200));
  assert.match(result.text,/Synthetic evidence/);
  await api.close();
  await assert.rejects(fetch(healthURL,{signal:AbortSignal.timeout(2000)}));
});

test('closing a desktop session during conversion releases the owned listener', {
  skip:!process.env.YANJI_TEST_LOCAL_CONVERTER, timeout:25000,
},async t=>{
  let ready, listening;
  const started=new Promise(resolve=>{ready=resolve;});
  const converter=createLocalConverter({fetchImpl:(url,options)=>{
    if(new URL(url).pathname==='/v1/office-layout'){listening=new URL('/desktop-health',url);ready();}
    return fetch(url,options);
  }});
  const api=createLocalApi({converter});t.after(()=>api.close());
  const running=api.handle(req('/api/documents/office-layout?format=pdf',post(docx())));
  await started;
  await new Promise(resolve=>setTimeout(resolve,600));
  await api.close();
  await assert.rejects(fetch(listening,{signal:AbortSignal.timeout(2000)}));
  await running;
});
