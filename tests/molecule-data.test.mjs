import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMoleculeSdf, fetchPubChem3D, MAX_SDF_BYTES } from '../public/molecule-data.js';

function fixture({ dimension = '3D', atoms = [['C',0,0,0],['O',1.3,0,0.2],['H',-0.6,0.8,-0.2]], bonds = [[1,2,1],[1,3,1]], cid = 2244, title = 'example', properties = '' } = {}) {
  const count = n => String(n).padStart(3);
  const atom = ([element,...xyz]) => xyz.map(n=>n.toFixed(4).padStart(10)).join('') + ' ' + element.padEnd(3) + ' 0  0  0  0  0  0  0  0  0  0  0  0';
  return [title, '  -OEChem-1025260935' + dimension, '', count(atoms.length)+count(bonds.length)+'  0     0  0  0  0  0999 V2000', ...atoms.map(atom), ...bonds.map(b=>b.map(count).join('')+'  0  0  0  0'), 'M  END', `>  <PUBCHEM_COMPOUND_CID>\n${cid}\n`, properties, '$$$$', ''].join('\n');
}
const response = value => new Response(typeof value === 'string' ? value : JSON.stringify(value));

test('valid V2000 coordinates and bonds preserve original science data and CRLF exactly', () => {
  const sdf='\uFEFF'+fixture({properties:'>  <NOTE>\nOriginal charge/isotope metadata stays intact.\n'}).replaceAll('\n','\r\n');
  const result=parseMoleculeSdf(sdf,{title:'  Input molecule  '});
  assert.equal(result.sdf,sdf);assert.equal(result.title,'Input molecule');
  assert.deepEqual(result.atoms[1],{element:'O',x:1.3,y:0,z:0.2});
  assert.deepEqual(result.bonds[0],{from:0,to:1,order:1});
  assert.equal(result.atomCount,3);assert.equal(result.bondCount,2);assert.equal(result.source,'file');
  assert.equal(result.sourceUrl,undefined);
});
test('known planar 3D coordinates are allowed, but explicitly 2D and unmarked flat drawings are rejected', () => {
  const atoms=[['C',0,0,0],['O',1.2,0,0],['H',-0.5,0.8,0]];
  assert.equal(parseMoleculeSdf(fixture({atoms})).atomCount,3);
  for(const dimension of ['2D',''])assert.throws(()=>parseMoleculeSdf(fixture({atoms,dimension})),{code:'NOT_3D'});
  assert.throws(()=>parseMoleculeSdf(fixture({dimension:'2D'})),{code:'NOT_3D'});
  assert.equal(parseMoleculeSdf(fixture({dimension:''})).atomCount,3);
});
test('reject empty, oversized, unsupported and multiple molecule files without silently using the first', () => {
  assert.throws(()=>parseMoleculeSdf(''));
  assert.throws(()=>parseMoleculeSdf('x'.repeat(MAX_SDF_BYTES+1)),{code:'TOO_LARGE'});
  assert.throws(()=>parseMoleculeSdf(fixture()+fixture()),{code:'MULTIPLE_MOLECULES'});
  assert.throws(()=>parseMoleculeSdf(fixture().replace('V2000','V3000')),{code:'UNSUPPORTED_FORMAT'});
  assert.throws(()=>parseMoleculeSdf(fixture().replace('M  END','')));
  assert.throws(()=>parseMoleculeSdf(fixture({atoms:[],bonds:[]})),{code:'TOO_LARGE'});
});
test('reject non-finite, unknown, coincident or truncated atom coordinates', () => {
  assert.throws(()=>parseMoleculeSdf(fixture().replace('    1.3000','       NaN')));
  assert.throws(()=>parseMoleculeSdf(fixture({atoms:[['R',0,0,0]],bonds:[]})));
  assert.throws(()=>parseMoleculeSdf(fixture({atoms:[['C',0,0,0],['O',0,0,0]],bonds:[[1,2,1]]})),{code:'INVALID_COORDINATES'});
  assert.throws(()=>parseMoleculeSdf(fixture().split('\n').filter((_,i)=>i!==5).join('\n')));
  assert.throws(()=>parseMoleculeSdf(fixture().replace('    1.3000','99999.0000')));
});
test('bonds must reference distinct existing atoms with concrete bond orders and no duplicates', () => {
  for(const bonds of [[[1,4,1]],[[1,1,1]],[[0,2,1]],[[1,2,8]],[[1,2,1],[2,1,1]]])assert.throws(()=>parseMoleculeSdf(fixture({bonds})));
  assert.equal(parseMoleculeSdf(fixture({bonds:[[1,2,4]]})).bonds[0].order,4);
});
test('untrusted backup metadata cannot create arbitrary provenance URLs or mismatched CID claims', () => {
  const file=parseMoleculeSdf(fixture(),{source:'file',sourceUrl:'https://evil.example',cid:999,title:'x'.repeat(1000)});
  assert.equal(file.sourceUrl,undefined);assert.equal(file.cid,undefined);assert.equal(file.title.length,160);
  const remote=parseMoleculeSdf(fixture(),{source:'pubchem',cid:2244,sourceUrl:'https://evil.example'});
  assert.equal(remote.sourceUrl,'https://pubchem.ncbi.nlm.nih.gov/compound/2244');
  for(const cid of [0,-1,Infinity,'2244/evil','1e3'])assert.throws(()=>parseMoleculeSdf(fixture(),{source:'pubchem',cid}));
  assert.throws(()=>parseMoleculeSdf(fixture(),{source:'pubchem',cid:999}),{code:'CID_MISMATCH'});
  assert.throws(()=>parseMoleculeSdf(fixture(),{source:'unknown'}));
});
test('single CID goes directly to fixed official 3D SDF URL without credentials', async () => {
  const calls=[];
  const result=await fetchPubChem3D('CID: 2244',{fetchImpl:async(url,options)=>{calls.push({url,options});return response(fixture());}});
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/2244/record/SDF?record_type=3d');
  assert.equal(calls[0].options.credentials,'omit');assert.equal(calls[0].options.redirect,'error');
  assert.equal(result.cid,2244);assert.equal(result.source,'pubchem');assert.equal(result.title,'PubChem CID 2244');
});
test('complete name is URL-encoded, resolved to exactly one CID, then requests 3D explicitly', async () => {
  const urls=[];
  const result=await fetchPubChem3D('beta alanine',{fetchImpl:async(url)=>{urls.push(url);return urls.length===1?response({IdentifierList:{CID:[2244]}}):response(fixture());}});
  assert.match(urls[0],/\/name\/beta%20alanine\/cids\/JSON\?name_type=complete$/);
  assert.match(urls[1],/\/cid\/2244\/record\/SDF\?record_type=3d$/);
  assert.equal(result.title,'beta alanine');
});

test('Chinese aliases resolve to verified CID and preserve a Chinese display title', async () => {
  for (const query of ['阿司匹林','乙酰水杨酸']) {
    const urls=[];
    const model=await fetchPubChem3D(query,{fetchImpl:async url=>{urls.push(url);return response(fixture());}});
    assert.equal(model.cid,2244);assert.match(model.title,/[\u3400-\u9fff]/);
    assert.equal(urls.length,1);assert.match(urls[0],/\/cid\/2244\/record\/SDF\?record_type=3d$/);
  }
});

test('Chinese glucose requires an explicit stereoisomer choice before any structure request', async () => {
  let calls=0;
  await assert.rejects(fetchPubChem3D('葡萄糖',{fetchImpl:async()=>{calls++;throw Error('No structure may be guessed');}}),error=>{
    assert.equal(error.code,'AMBIGUOUS_NAME');
    assert.deepEqual(error.candidates.map(item=>item.cid).sort((a,b)=>a-b),[5793,2724488]);
    return true;
  });
  assert.equal(calls,0);
});
test('ambiguous names and invalid ID responses never trigger a guessed molecule download', async () => {
  for(const [body,code] of [[{IdentifierList:{CID:[2244,2519]}},'AMBIGUOUS_NAME'],[{IdentifierList:{CID:[]}},'INVALID_RESPONSE'],[{IdentifierList:{CID:['bad']}},'INVALID_RESPONSE'],['not json','INVALID_RESPONSE']]){
    let calls=0;
    await assert.rejects(fetchPubChem3D('unknown',{fetchImpl:async()=>{calls++;return response(body);}}),{code});
    assert.equal(calls,1);
  }
});
test('not found and no 3D are distinct; failed sources never become fabricated coordinates', async () => {
  const fetchImpl=async()=>new Response('not found',{status:404});
  await assert.rejects(fetchPubChem3D('missing name',{fetchImpl}),{code:'NOT_FOUND'});
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl}),{code:'NO_3D'});
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>response(fixture({dimension:'2D'}))}),{code:'NOT_3D'});
});
test('rate limiting, malformed upstream, response size and network failure remain explicit', async () => {
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>new Response('busy',{status:429,headers:{'retry-after':'8'}})}),error=>error.code==='RATE_LIMITED'&&error.retryAfter===8);
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>new Response('unavailable',{status:503})}),{code:'RATE_LIMITED'});
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>new Response('bad',{status:500})}),{code:'UPSTREAM_ERROR'});
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>new Response('x',{headers:{'content-length':String(MAX_SDF_BYTES+1)}})}),{code:'TOO_LARGE'});
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>response('x'.repeat(MAX_SDF_BYTES+1))}),{code:'TOO_LARGE'});
  await assert.rejects(fetchPubChem3D('2244',{fetchImpl:async()=>{throw Error('network');}}),{code:'NETWORK_ERROR'});
});
test('abort and timeout stop an uncooperative pending fetch without waiting indefinitely', async () => {
  const controller=new AbortController();let fetchSignal;
  const pending=fetchPubChem3D('2244',{signal:controller.signal,fetchImpl:async(_,{signal})=>{fetchSignal=signal;return new Promise(()=>{});}});
  controller.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(fetchSignal.aborted,true);
  await assert.rejects(fetchPubChem3D('2244',{timeoutMs:5,fetchImpl:()=>new Promise(()=>{})}),{code:'TIMEOUT'});
  let calls=0;
  await assert.rejects(fetchPubChem3D('2244',{signal:controller.signal,fetchImpl:()=>{calls++;}}),{name:'AbortError'});
  assert.equal(calls,0);
});
test('invalid user inputs never leave the browser', async () => {
  let calls=0;
  for(const query of ['', 'https://evil.example/path', 'CID:0','CID:wrong','a\nb','user@example.com','Bearer secret','x'.repeat(201)]){
    await assert.rejects(fetchPubChem3D(query,{fetchImpl:()=>{calls++;}}),{code:'INVALID_QUERY'});
  }
  assert.equal(calls,0);
});
