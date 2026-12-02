import test from 'node:test';
import assert from 'node:assert/strict';
import {retryAfterSeconds,waitForLiteratureLease} from '../server/literature-lease-wait.mjs';
import {createLiteratureSearchHandler} from '../server/literature-search.mjs';
import {createMultiLiteratureSearchHandler} from '../server/multi-literature-search.mjs';
import {literatureSourcesMarkup, literatureContext, safeLiteratureSearch} from '../public/literature-search.js';

const endpoint='https://yanji.example/api/literature/search';
const req=(query,providers=['pubmed'])=>new Request(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query,providers})});
const xml='<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>12345</PMID><Article><ArticleTitle>Actual title</ArticleTitle><Journal><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>';
const atom='<feed><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/1706.03762v7</id><title>Attention</title></entry></feed>';

test('shared lease waits a bounded period, and abort or infrastructure failure never calls upstream',async()=>{
  let clock=0, attempts=0;
  const sleep=async ms=>{clock+=ms;};
  const release=()=>{};
  assert.equal(await waitForLiteratureLease(async()=>{if(++attempts<3)throw Object.assign(Error('busy'),{code:'rate_limited',status:429});return release;},{sleep,now:()=>clock}),release);
  assert.equal(clock,2000);
  attempts=0;clock=0;
  await assert.rejects(waitForLiteratureLease(async()=>{attempts++;throw Object.assign(Error('busy'),{code:'rate_limited',status:429});},{sleep,now:()=>clock,maxWaitMs:2100}));
  assert.equal(clock,2100);assert.equal(attempts,4);
  attempts=0;await assert.rejects(waitForLiteratureLease(async()=>{attempts++;throw Object.assign(Error('failed'),{status:503});},{sleep,now:()=>clock}));assert.equal(attempts,1);
  const controller=new AbortController();controller.abort();await assert.rejects(waitForLiteratureLease(async()=>{throw Error('must not run');},{sleep,signal:controller.signal}));
});

test('arXiv retries one short upstream 429 under the same lease with a compliant interval',async()=>{
  let calls=0,leases=0,releases=0;const waits=[];
  const handler=createLiteratureSearchHandler({intervalMs:0,acquireLease:async()=>{leases++;return async()=>{releases++;};},sleep:async ms=>{waits.push(ms);},fetchImpl:async()=>++calls===1?new Response('',{status:429,headers:{'Retry-After':'1'}}):new Response(atom)});
  const result=await handler(req('attention',['arxiv']));assert.equal(result.status,200);assert.equal((await result.json()).status,'success');
  assert.equal(calls,2);assert.equal(leases,1);assert.equal(releases,1);assert.ok(waits.includes(3100));
});

test('two independent Workers wait for the same provider rather than overlapping upstream',async()=>{
  let held=false,active=0,maxActive=0,entered,releaseFirst;
  const started=new Promise(resolve=>{entered=resolve;});const gate=new Promise(resolve=>{releaseFirst=resolve;});let count=0;
  const acquireLease=async()=>{if(held)throw Object.assign(Error('busy'),{code:'rate_limited',status:429});held=true;return async()=>{held=false;};};
  const fetchImpl=async()=>{active++;maxActive=Math.max(maxActive,active);if(++count===1){entered();await gate;}active--;return new Response(atom);};
  const opts={intervalMs:0,acquireLease,fetchImpl,sleep:ms=>ms?new Promise(resolve=>setTimeout(resolve,10)):Promise.resolve()};
  const first=createLiteratureSearchHandler(opts),second=createLiteratureSearchHandler(opts);
  const a=first(req('attention',['arxiv']));await started;const b=second(req('transformer',['arxiv']));
  await new Promise(resolve=>setTimeout(resolve,25));assert.equal(count,1);releaseFirst();
  assert.equal((await a).status,200);assert.equal((await b).status,200);assert.equal(count,2);assert.equal(maxActive,1);
});

test('arXiv honors a long upstream Retry-After without retrying',async()=>{
  let calls=0;const handler=createLiteratureSearchHandler({intervalMs:0,fetchImpl:async()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':'30'}});}});
  const result=await handler(req('attention',['arxiv']));assert.equal(result.status,429);assert.equal(result.headers.get('retry-after'),'30');assert.equal(calls,1);
});

test('PubMed honors short Retry-After and never retries a long HTTP-date',async()=>{
  const waits=[];let calls=0;
  const call=createMultiLiteratureSearchHandler({intervals:{pubmed:0},pubmedStepMs:400,sleep:async ms=>waits.push(ms),fetchImpl:async raw=>{
    if(++calls===1)return new Response('',{status:429,headers:{'Retry-After':'2'}});
    return new Response(new URL(raw).pathname.endsWith('esearch.fcgi')?JSON.stringify({esearchresult:{count:'1',idlist:['12345']}}):xml);
  }});
  const result=await (await call(req('cancer'))).json();assert.equal(result.status,'success');assert.equal(calls,3);assert.ok(waits.includes(2000));assert.ok(waits.includes(400));
  calls=0;const future=new Date(Date.now()+60_000).toUTCString();const later=createMultiLiteratureSearchHandler({intervals:{pubmed:0},sleep:async()=>{},fetchImpl:async()=>{calls++;return new Response('',{status:429,headers:{'Retry-After':future}});}});
  assert.equal((await later(req('cancer'))).status,429);assert.equal(calls,1);assert.ok(retryAfterSeconds(future)>50);
});

test('PubMed relaxes one non-specific term only after empty search, and labels actual query',async()=>{
  const terms=[],steps=[];
  const call=createMultiLiteratureSearchHandler({intervals:{arxiv:0,pubmed:0,crossref:0},pubmedStepMs:400,sleep:async ms=>steps.push(ms),fetchImpl:async raw=>{
    const url=new URL(raw);if(url.pathname.endsWith('esearch.fcgi')){terms.push(url.searchParams.get('term'));return new Response(JSON.stringify({esearchresult:terms.length===1?{count:'0',idlist:[]}:{count:'1',idlist:['12345']}}));}return new Response(xml);
  }});
  const response=await call(req('lung cancer treatment'));const payload=await response.json();
  assert.equal(payload.status,'success');assert.equal(payload.sources[0].relaxedQuery,'lung cancer');assert.deepEqual(terms,['"lung"[All Fields] AND "cancer"[All Fields] AND "treatment"[All Fields]','"lung"[All Fields] AND "cancer"[All Fields]']);
  assert.equal(steps.filter(ms=>ms===400).length,2);
  const safe=safeLiteratureSearch(payload);assert.ok(literatureSourcesMarkup(safe).includes('原关键词无结果，已放宽为：lung cancer'));assert.ok(literatureContext(safe).includes('不能声称宽泛结果满足原始全部关键词'));
});

test('PubMed does not relax exact titles, identifiers, AND expressions, short queries or true empty replies',async()=>{
  for(const query of ['"unfindable exact title"','first AND second third','123456','10.9999/example','first second']) {
    let requests=0;const call=createMultiLiteratureSearchHandler({intervals:{pubmed:0},pubmedStepMs:0,sleep:async()=>{},fetchImpl:async raw=>{requests++;return new Response(new URL(raw).pathname.endsWith('efetch.fcgi')?'<PubmedArticleSet/>':JSON.stringify({esearchresult:{count:'0',idlist:[]}}));}});
    const result=await (await call(req(query))).json();assert.equal(result.status,'no-results',query);assert.equal(requests,1,query);assert.equal(result.sources[0].relaxedQuery,undefined);
  }
});

test('unsupported PubMed boolean/grouping/field syntax is rejected before upstream',async()=>{
  for(const query of ['cancer OR diabetes','cancer not diabetes','(cancer OR diabetes)','cancer[Title]','"breast cancer" OR "lung cancer"']) {
    let calls=0;const call=createMultiLiteratureSearchHandler({intervals:{pubmed:0},sleep:async()=>{},fetchImpl:async()=>{calls++;throw Error('unexpected');}});
    const response=await call(req(query)),result=await response.json();
    assert.equal(calls,0,query);assert.equal(result.sources[0].status,'error');assert.match(result.sources[0].error,/暂不支持/);
  }
});
