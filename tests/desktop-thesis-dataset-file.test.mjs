import assert from 'node:assert/strict';
import test from 'node:test';
import { createThesisDatasetFileHandler } from '../desktop/thesis-dataset-file.mjs';
import { createLocalApi } from '../desktop/local-api.mjs';
import network from '../desktop/browser-network.cjs';

const origin = 'https://yanji-research.yanji-research-20261025.workers.dev';
const route = '/api/thesis/dataset-file';
const request = (doi,headers = {}) => new Request(origin + route,{
  method:'POST', headers:{origin,'Content-Type':'application/json',...headers}, body:JSON.stringify({doi})
});
const dataCite = (doi, attributes = {}) => ({data:{attributes:{doi,types:{resourceTypeGeneral:'Dataset'},...attributes}}});
const document = (url,body,contentType) => ({
  url, bytes:Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)),
  headers:{'content-type':contentType || 'application/json'}
});

test('downloads only verified data files and returns exact original bytes with encoded provenance',async () => {
  const doi='10.1234/fake', csv=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from('试验组,温度\r\nA,28\r\n')]);
  const contentUrl=['https://127.0.0.1/local.csv','https://repo.example.org/link.csv?token=fake',
    'https://repo.example.org/landing.csv','https://repo.example.org/%E8%AF%95%E9%AA%8C.csv'];
  const calls=[];
  const handle=createThesisDatasetFileHandler({async fetchFile(_policy,url,{maxBytes,cookiesFor}){
    calls.push(url);
    assert.equal(await cookiesFor(url),'');
    if (url.startsWith('https://api.datacite.org/')) {
      assert.equal(maxBytes,1024*1024);
      return document(url,dataCite(doi,{contentUrl,rightsList:[{rightsUri:'https://creativecommons.org/licenses/by/4.0/'}]}));
    }
    assert.equal(maxBytes,8*1024*1024);
    if (url===contentUrl[2]) return document(url,Buffer.from('<html>\nnot data</html>'),'text/html');
    return document('https://cdn.example.org/result.csv',csv,'text/csv');
  }});
  const response=await handle(request(doi));
  assert.equal(response.status,200);
  assert.deepEqual(calls,['https://api.datacite.org/dois/'+doi,...contentUrl.slice(2)]);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),csv);
  assert.equal(decodeURIComponent(response.headers.get('X-Yanji-Dataset-Filename')),'试验.csv');
  assert.equal(decodeURIComponent(response.headers.get('X-Yanji-Dataset-URL')),'https://cdn.example.org/result.csv');
  assert.equal(decodeURIComponent(response.headers.get('X-Yanji-Dataset-License')),'https://creativecommons.org/licenses/by/4.0/');
});

test('uses a matching open Zenodo record when DataCite omits direct data links',async () => {
  const doi='10.5281/zenodo.6789', target='https://zenodo.org/api/records/6789/files/data.tsv/content';
  let open=true;
  const calls=[];
  const handle=createThesisDatasetFileHandler({async fetchFile(_policy,url){
    calls.push(url);
    if(url.startsWith('https://api.datacite.org/'))return document(url,dataCite(doi));
    if(url.endsWith('/6789'))return document(url,{
      doi,id:6789,metadata:{access_right:open?'open':'restricted',license:{id:'cc-by-4.0'}},files:[
        {key:'data.tsv',links:{self:target}},{key:'archive.zip',links:{self:'https://zenodo.org/files/archive.zip'}}
      ]
    });
    assert.equal(url,target);
    return document(url,Buffer.from('time\tvalue\n1\t2\n'),'text/tab-separated-values');
  }});
  const response=await handle(request(doi));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('X-Yanji-Dataset-Filename'),'data.tsv');
  assert.equal(response.headers.get('X-Yanji-Dataset-License'),'cc-by-4.0');
  open=false;
  assert.equal((await handle(request(doi))).status,404);
  assert.equal(calls.filter(url=>url===target).length,1);
});

test('rejects metadata redirects away from their provider and local renderer API calls from other origins',async t => {
  const urls=[];
  const handle=createThesisDatasetFileHandler({
    policy:{url:network.createPolicy().url,destination:async url=>{urls.push(url);return {target:new URL(url)};}},
    fetchFile:async ({destination},url)=>{
      await destination(url);
      await destination('https://another.example.org/faked.json');
      assert.fail('cross-provider metadata redirect reached transport');
    }
  });
  const valid='10.1234/mock';
  assert.equal((await handle(request('10.1234/../../elsewhere'))).status,400);
  assert.equal((await handle(request(valid))).status,502);
  assert.deepEqual(urls,['https://api.datacite.org/dois/'+valid]);
  const local=createLocalApi({converter:{async close(){}}});
  t.after(()=>local.close());
  assert.equal((await local.handle(request(valid,{origin:'https://other.example.org'}))).status,403);
  assert.equal((await local.handle(request('invalid'))).status,400);
});
