import assert from 'node:assert/strict';
import test from 'node:test';
import {collectAcademicLiterature,downloadEvidence} from '../public/academic-literature.js';
import {locateCitationEvidence} from '../public/writing-citations.js';
import {createLiteratureFulltextHandler, LITERATURE_PDF_MAX_BYTES} from '../server/literature-fulltext.mjs';

const arxiv = {provider:'arXiv',id:'2401.12345v2',title:'Neural memory for autonomous agents',
  url:'https://arxiv.org/abs/2401.12345v2',abstract:'The original abstract discusses neural memory in agents.',authors:['A. Author'],year:2024};
const paper = {title:'Neural Memory for Agents: Confidential Internal Study',brief:{methods:'PRIVATE_MANUSCRIPT_TEXT'},
  sources:[{id:'S1',title:'Private author notes',text:'PRIVATE_ATTACHMENT_TEXT'}]};
const annotation = 'The reference system stores prior interaction states and retrieves them using an external index.';
const pdfResponse = () => new Response('%PDF-1.7\nsynthetic bytes',{headers:{'content-type':'application/pdf'}});

test('academic collection searches only focused terms, bounds open downloads and preserves exact citation text',async () => {
  const phases = [];
  const hits = [];
  const other = {provider:'Crossref',id:'10.1234/article',doi:'10.1234/article',title:'Neural memory for interactive agents',
    url:'https://doi.org/10.1234/article',abstract:'The indexed abstract describes memory contextualization.'};
  const unrelated = {provider:'PubMed',id:'888',title:'Long term investigation of reservoirs',abstract:'Patients were said to receive currently available therapies.'};
  const data = await collectAcademicLiterature(paper,{onProgress:phase => phases.push(phase),
    search:async (query, options) => {
      assert.equal(query,'neural memory agents');
      assert.deepEqual(options.providers,['arxiv','pubmed','crossref']);
      return {status:'success',sources:[{provider:'arXiv',status:'success'},{provider:'Crossref',status:'success'}],records:[arxiv,other,unrelated]};
    },
    fetchImpl:async (url) => { hits.push(url); return pdfResponse(); },
    parse:async (file,{profile}) => {
      assert.equal(file.name,'arxiv-2401.12345v2.pdf');
      assert.equal(profile,'knowledge');
      return {text:`[第 1 页]\n\n${annotation}`,coverage:{totalPages:2,pagesWithText:1}};
    }});
  assert.equal(data.status,'success');
  assert.equal(data.fullTextCount,1);
  assert.deepEqual(phases,['searching','downloading']);
  assert.deepEqual(hits,['/api/literature/fulltext?provider=arxiv&id=2401.12345v2']);
  assert.equal(data.sources.length,2);
  assert.match(data.sources[0].locator,/开放全文摘录/);
  assert.equal(locateCitationEvidence(data.sources[0],annotation).page,1);
  assert.equal(data.sources[1].text,other.abstract);
  assert.match(data.sources[1].locator,/数据库摘要/);
  assert.ok(data.sources.every(source => source.kind === 'literature' && /^LIT-[a-f0-9]{24}$/.test(source.id)));
  assert.equal(paper.sources.length,1);
});

test('arXiv public PDF fallback sends no credentials and failed extraction falls back to the indexed abstract',async () => {
  const downloaded = [];
  const search = async () => ({status:'success',records:[arxiv]});
  const result = await collectAcademicLiterature(paper,{search,fetchImpl:async (url,options) => {
    downloaded.push(url);
    if (url.startsWith('/')) return Response.json({error:'offline proxy'},{status:502});
    assert.equal(url,'https://arxiv.org/pdf/2401.12345v2');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    return pdfResponse();
  },parse:async () => { throw Error('not readable'); }});
  assert.equal(downloaded.length,2);
  assert.equal(result.status,'success');
  assert.equal(result.fullTextCount,0);
  assert.equal(result.sources[0].text,arxiv.abstract);
  assert.match(result.sources[0].locator,/数据库摘要/);
  const repeated = await collectAcademicLiterature({...paper,sources:result.sources},{search,
    fetchImpl:async () => assert.fail('should not download a source already attached')});
  assert.equal(repeated.status,'empty');
});

test('local-only instructions and abort stop academic literature collection',async () => {
  const search = async () => assert.fail('no provider should be called');
  assert.equal((await collectAcademicLiterature(paper,{instruction:'仅使用上传材料，不要联网',search})).status,'skipped');
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(collectAcademicLiterature(paper,{signal:stop.signal,search}),{name:'AbortError'});
  assert.equal((await collectAcademicLiterature(paper,{search:async () => ({status:'error'})})).status,'unavailable');
});

function request(provider,id,headers) {
  return new Request('https://yanji.example/api/literature/fulltext?' + new URLSearchParams({provider,id}),{headers});
}

test('the full-text proxy derives canonical upstream URLs and validates response type, signature and size',async () => {
  const urls = [];
  let response = pdfResponse();
  const proxy = createLiteratureFulltextHandler({fetchImpl:async (url,options) => {
    assert.equal(options.redirect,'manual');
    urls.push(url);
    return response;
  }});
  assert.equal((await proxy(request('arxiv','2401.12345v2',{origin:'https://other.example'}))).status,403);
  assert.equal((await proxy(request('arxiv','https://other.example/2401.12345'))).status,400);
  assert.deepEqual(urls,[]);
  const pdf = await proxy(request('arxiv','2401.12345v2'));
  assert.equal(pdf.status,200);
  assert.equal(pdf.headers.get('content-disposition'),'attachment; filename="arxiv-2401.12345v2.pdf"');
  assert.deepEqual(urls,['https://arxiv.org/pdf/2401.12345v2']);
  response = new Response('bad bytes',{headers:{'content-type':'application/pdf'}});
  assert.equal((await proxy(request('arxiv','2401.12345v2'))).status,404);
  response = new Response(null,{status:302,headers:{location:'https://other.example/2401.12345v2'}});
  assert.equal((await proxy(request('arxiv','2401.12345v2'))).status,404);
  response = new Response('big',{headers:{'content-type':'application/pdf','content-length':String(LITERATURE_PDF_MAX_BYTES + 1)}});
  assert.equal((await proxy(request('arxiv','2401.12345v2'))).status,404);
});

test('PMC open XML contributes only body paragraphs from the requested article',async () => {
  const article = `<!DOCTYPE article SYSTEM "archivearticle.dtd"><article><front><article-meta><article-id pub-id-type="pmc">2468</article-id></article-meta></front><body><sec><title>Findings</title><p>The measurements used <italic>independent</italic> preparations.</p></sec></body><back><ref-list><p>REFERENCE_LIST_SENTINEL</p></ref-list></back></article>`;
  const proxy = createLiteratureFulltextHandler({fetchImpl:async (url) => {
    assert.match(url,/^https:\/\/www\.ebi\.ac\.uk\/europepmc\/webservices\/rest\/PMC\d+\/fullTextXML$/);
    return new Response(article,{headers:{'content-type':'application/xml; charset=UTF-8'}});
  }});
  const success = await proxy(request('pmc','PMC2468'));
  assert.equal(success.status,200);
  assert.deepEqual(await success.json(),{text:'Findings\n\nThe measurements used independent preparations.'});
  assert.equal((await proxy(request('pmc','PMC2469'))).status,404);
});

test('PMC archive fallback preserves long paragraphs, late tables and captions for thesis evidence',async () => {
  const id = 'PMC2468', version = id + '.1', chunk = 'Methods were recorded in the study. '.repeat(1400);
  const article = `<article><front><article-meta><article-id pub-id-type="pmcid">${id}</article-id></article-meta></front><body><sec><p>${chunk}</p>
    <boxed-text><p>Eligibility definitions</p></boxed-text><table-wrap><table><tbody><tr><td>16b</td><td>Exclusions</td></tr></tbody></table></table-wrap>
    <fig><caption><p>Conditional boxes</p></caption></fig></sec></body><back><p>Unrelated references</p></back></article>`;
  const handler = createLiteratureFulltextHandler({fetchImpl:async url => {
    if (url.includes('europepmc')) return new Response(null,{status:503});
    if (url.endsWith('metadata/' + version + '.json')) return Response.json({pmcid:id, version:1,is_pmc_openaccess:true,
      is_retracted:false,is_historical_ocr:false,xml_url:`s3://pmc-oa-opendata/${version}/${version}.xml`});
    assert.equal(url,`https://pmc-oa-opendata.s3.amazonaws.com/${version}/${version}.xml`);
    return new Response(article,{headers:{'content-type':'binary/octet-stream'}});
  }});
  const full = await downloadEvidence({provider:'pmc',id},{retainBody:true,fetchImpl:url => handler(new Request('https://yanji.example' + url))});
  assert.ok(full.text.startsWith(chunk.trimEnd()));
  assert.match(full.text,/Eligibility definitions\n\n16b \| Exclusions\n\nConditional boxes$/);
  assert.deepEqual(full.coverage,{extractedCharacters:full.text.length,truncated:false});
});
