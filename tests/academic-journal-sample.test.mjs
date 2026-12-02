import test from 'node:test';
import assert from 'node:assert/strict';
import {findJournalSampleLayout} from '../public/academic-journal-sample.js';
import {createLiteratureFulltextHandler} from '../server/literature-fulltext.mjs';
import {createMultiLiteratureSearchHandler} from '../server/multi-literature-search.mjs';

const article = {
  provider:'PubMed', id:'36537061', pmcid:'PMC10009416', title:'Published example',
  journalRef:'Neuropsychopharmacology Reports', journalAbbreviation:'Neuropsychopharmacol Rep',
};

test('exact PubMed venue or ISO abbreviation selects a published PDF and returns only measured layout', async () => {
  const reads = [];
  let searches = 0;
  const cache = new Map();
  const options = {
    cache,
    search: async (journal,{providers,scope}) => {
      searches++;
      assert.equal(journal,'Neuropsychopharmacol. Rep.');
      assert.deepEqual(providers,['pubmed']);
      assert.equal(scope,'journal');
      return {status:'success',records:[
        {...article,pmcid:'PMC123',journalAbbreviation:'Neuropsychopharmacol Rep Letters'},
        {...article,pmcid:'PMC124',provider:'arXiv'},
        article,
      ]};
    },
    fetchImpl: async url => {
      reads.push(url);
      return new Response('%PDF-test',{headers:{'content-type':'application/pdf'}});
    },
    parse: async (file,{templateLayout,signal}) => {
      assert.equal(file.name,'PMC10009416.pdf');
      assert.equal(await file.text(),'%PDF-test');
      assert.equal(templateLayout,true);
      assert.equal(signal.aborted,false);
      return {templateLayout:{page:{width:612,height:792,columns:2,columnGap:18},
        styles:{body:{size:10}},headings:[{text:'Sample heading',level:1}]},text:'Sample manuscript'};
    },
  };
  const first = findJournalSampleLayout('Neuropsychopharmacol. Rep.',options);
  const next = findJournalSampleLayout(' neuropsychopharmacol rep ',options);
  const result = await first;
  assert.deepEqual(await next,result);
  assert.equal(searches,1);
  assert.deepEqual(reads,['/api/literature/fulltext?provider=pmc&format=pdf&id=PMC10009416&pmid=36537061']);
  assert.deepEqual(result,{
    layout:{page:{width:612,height:792,columns:2,columnGap:18},styles:{body:{size:10}},headings:[]},
    source:{title:article.title,url:'https://pmc.ncbi.nlm.nih.gov/articles/PMC10009416/'},
  });
});

test('lookup times out or cancels without caching failures', async () => {
  const cache = new Map();
  const options = {
    cache, timeoutMs:15,
    search:() => new Promise(() => {}),
  };
  const controller = new AbortController();
  const pending = findJournalSampleLayout('Unavailable journal',{...options,signal:controller.signal});
  controller.abort();
  assert.equal(await pending,null);
  assert.equal(await findJournalSampleLayout('Unavailable journal',options),null);
  assert.equal(cache.size,0);
});

test('journal scope applies the fixed PubMed venue query and rejects query operators',async () => {
  const calls = [];
  const handler = createMultiLiteratureSearchHandler({sleep:async () => {},fetchImpl:async url => {
    calls.push(new URL(url));
    return Response.json({esearchresult:{count:'0',idlist:[]}});
  }});
  const query = name => new Request('https://yanji.test/api/literature/search',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({query:name,providers:['pubmed'],scope:'journal'}),
  });
  assert.equal((await handler(query('Example Journal'))).status,200);
  assert.equal(calls[0].searchParams.get('term'),'"Example Journal"[Journal] AND "pubmed pmc"[sb]');
  assert.equal((await handler(query('Example"[Journal] OR "Other'))).status,400);
  assert.equal(calls.length,1);
});

test('PMC publisher PDF route rejects author manuscripts and takes only the verified fixed bucket PDF',async () => {
  const urls = [];
  let pdf = 's3://pmc-oa-opendata/PMC10009416.2/PMC10009416.2.pdf';
  const handler = createLiteratureFulltextHandler({fetchImpl:async (url,{redirect}) => {
    assert.equal(redirect,'manual');
    urls.push(url);
    if (url.includes('list-type=2')) return new Response(
      '<ListBucketResult><Prefix>PMC10009416.</Prefix><IsTruncated>false</IsTruncated><CommonPrefixes><Prefix>PMC10009416.1/</Prefix></CommonPrefixes><CommonPrefixes><Prefix>PMC10009416.2/</Prefix></CommonPrefixes></ListBucketResult>',
      {headers:{'content-type':'application/xml'}});
    if (url.endsWith('.json')) {
      const version = Number(/\.(\d)\.json$/.exec(url)[1]);
      const metadata = {
        pmcid:article.pmcid,pmid:Number(article.id),version,is_pmc_openaccess:true,is_manuscript:version === 1,
        is_retracted:false,is_historical_ocr:false,pdf_url:pdf,
      };
      return new Response(JSON.stringify(metadata),{headers:{'content-type':'binary/octet-stream'}});
    }
    assert.equal(url,'https://pmc-oa-opendata.s3.amazonaws.com/PMC10009416.2/PMC10009416.2.pdf');
    return new Response('%PDF-publisher',{headers:{'content-type':'binary/octet-stream'}});
  }});
  const request = () => new Request('https://yanji.test/api/literature/fulltext?provider=pmc&format=pdf&id=PMC10009416&pmid=36537061');
  const response = await handler(request());
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'application/pdf');
  assert.equal(await response.text(),'%PDF-publisher');
  assert.equal(urls.length,4);
  pdf = 'https://untrusted.example/sample.pdf';
  assert.equal((await handler(request())).status,404);
  assert.equal(urls.length,7);
});
