import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiteratureFulltextHandler} from '../server/literature-fulltext.mjs';
import {createThesis,thesisDocumentIndex,thesisHeading,thesisModelBlocks,thesisParagraph} from '../public/thesis-document.js';
import {illustrateThesisDraft} from '../public/thesis-generation.js';

const license = 'https://creativecommons.org/licenses/by/4.0/';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8/x8AAgMBAp6Z9gAAAABJRU5ErkJggg==','base64');
const id = 'PMC123', prefix = 'https://pmc-oa-opendata.s3.amazonaws.com';
const rights = href => `<permissions><license xlink:href="${href}"/></permissions>`;
const fig = (key,extra = '', caption = 'Verified pathway for the methods section.') =>
  `<fig id="${key}"><label>Fig. ${key}</label><caption><p>${caption}</p></caption>${extra}<graphic xlink:href="${key}.png"/></fig>`;
const xml = `<article xmlns:xlink="http://www.w3.org/1999/xlink"><front><article-meta><article-id pub-id-type="pmc">123</article-id>${rights(license)}</article-meta></front><body><sec><title>Methods</title>${fig('one')}${fig('two',rights('https://creativecommons.org/licenses/by-nc/4.0/'))}${fig('three','','Reproduced with permission')}${fig('four','<attrib>Licensed separately</attrib>')}</sec></body></article>`;
const metadata = {pmcid:id,version:1,is_pmc_openaccess:true,is_retracted:false,media_urls:['s3://pmc-oa-opendata/PMC123.1/one.png?md5=123']};
const handler = createLiteratureFulltextHandler({fetchImpl:async url => {
  if (url === 'https://www.ebi.ac.uk/europepmc/webservices/rest/PMC123/fullTextXML') return new Response(xml,{headers:{'content-type':'text/xml'}});
  if (url === prefix + '/metadata/PMC123.1.json') return Response.json(metadata);
  if (url === prefix + '/PMC123.1/one.png') return new Response(png);
  throw Error('Unexpected upstream: ' + url);
}});
const get = url => handler(new Request(new URL(url,'https://app.example')));

test('only originals with traceable captions, reuse terms and a matching official raster are offered',async () => {
  const article = await (await get('/api/literature/fulltext?provider=pmc&id=PMC123')).json();
  assert.deepEqual(article.referenceFigures.map(item=>item.id),['one']);
  assert.equal(article.referenceFigures[0].licenseUrl,license);
  const image = await get('/api/literature/fulltext?provider=pmc&id=PMC123&format=figure&file=one.png');
  assert.equal(image.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  for (const file of ['two.png','../one.png','https://elsewhere.test/one.png']) {
    const response = await get('/api/literature/fulltext?provider=pmc&id=PMC123&format=figure&file=' + encodeURIComponent(file));
    assert.equal(response.status,404);
  }
});

test('a planned original saves its asset bytes and source citation, survives a caption edit and deduplicates on retry',async t => {
  const previous = globalThis.createImageBitmap;
  t.after(() => { if (previous) globalThis.createImageBitmap = previous; else delete globalThis.createImageBitmap; });
  globalThis.createImageBitmap = async blob => {
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()),png);
    return {close(){}};
  };
  const article = await (await get('/api/literature/fulltext?provider=pmc&id=PMC123')).json();
  const source = {id:'source',kind:'reference',type:'external',name:'Original methods',bibliography:{authors:['Original Author'],year:'2020'},...article};
  const paper = createThesis({title:'Methods',student:'Student',researchScope:'off'},[source]);
  paper.doc.content = [thesisHeading({id:'methods',title:'方法',role:'methods',level:1}),thesisParagraph('比较两种方法。','p')];
  let bytes;
  const planner = async (_,input) => {
    assert.deepEqual(input.referenceFigures.map(figure=>figure.id),['PMC123-one']);
    return {figures:[{after:'p',kind:'image',referenceFigureId:input.referenceFigures[0].id,caption:'方法比较'}]};
  };
  const result = await illustrateThesisDraft(paper,planner,{fetchImpl:get,onArtifact:({upload})=>{bytes=upload;}});
  assert.equal(result.figureCount,1);
  assert.equal(result.uploads[0],bytes);
  const figure = result.doc.content.at(-1);
  assert.equal(figure.attrs.assetId,bytes.id);
  assert.match(figure.attrs.sourceCredit,/Original Author.*Fig\. one.*PMC123\/#one.*CC BY 4\.0/);
  assert.equal(thesisDocumentIndex(result.doc,paper.materials).cited.get('source').number,1);
  const [revision] = thesisModelBlocks([{type:'figure',kind:'image',assetId:bytes.id,caption:'编辑标题'}],paper.materials,{doc:result.doc});
  assert.equal(revision.attrs.sourceCredit,figure.attrs.sourceCredit);
  const retry = await illustrateThesisDraft({...paper,doc:result.doc},planner,{fetchImpl:() => assert.fail('Already cached')});
  assert.equal(retry.figureCount,0);
});
