import test from 'node:test';
import assert from 'node:assert/strict';
import { createThesis, thesisDocumentIndex, thesisHeading, thesisModelBlocks } from '../public/thesis-document.js';
import { draftThesisSection, planThesisDraft, reviseWithThesisDialogue } from '../public/thesis-generation.js';
import { mergeThesisResearchMaterials, readThesisOpenDocuments, retrieveThesisResearch, storeThesisResearch } from '../public/thesis-research.js';
import { downloadEvidence } from '../public/academic-literature.js';
import { thesisFormat } from '../public/thesis-format.js';
import { inspectThesisTemplate } from '../public/thesis-template.js';
import { thesisExportBlocks } from '../public/thesis-export.js';
import { buildReviewDocx } from '../public/review-docx.js';
import { unzipSync, strFromU8 } from '../public/vendor/fflate-0.8.2/esm/browser.js';
import { createThesisWebSearchHandler } from '../server/thesis-web-search.mjs';

const searchedAt = '2026-11-22T01:00:00.000Z';
const wikiResult = {
  provider: '维基百科', title: 'Information retrieval', url: 'https://en.wikipedia.org/?curid=30621',
  excerpt: 'An introduction to retrieval and indexing.', site: '维基百科', evidence: '网页导言', searchedAt,
};
const researchFixture = {
  literature: async (query, opts) => {
    assert.equal(query, 'retrieval indexing');
    assert.deepEqual(opts.providers, ['arxiv', 'pubmed', 'crossref']);
    assert.equal(opts.scope,'thesis');
    assert.equal(opts.limit,30);
    return { status:'success', searchedAt, sources:[{ provider:'arXiv', status:'success', count:1 }], records:[{
      id:'2101.12345v2', provider:'arXiv', title:'Example Retrieval Paper', authors:['Doe, J'], year:'2021', published:'2021-01-28',
      abstract:'The authors compared two indexing approaches.', url:'https://arxiv.org/abs/2101.12345', doi:'10.1234/test',
    }] };
  },
  fetchImpl: async (url, init) => {
    assert.equal(url, '/api/thesis/web-search');
    assert.deepEqual(JSON.parse(init.body), { query:'信息检索', limit:3 });
    return Response.json({ sources:[{ provider:'维基百科', status:'success', count:1 }], records:[wikiResult] });
  },
};

test('outline, academic and web evidence, and draft citations share actual source IDs', async () => {
  const paper = createThesis({ title:'信息检索', student:'测试学生', studentNo:'987654' });
  let terms;
  const outline = await planThesisDraft(paper, async prompt => {
    assert.match(prompt, /公开的研究主题/);
    return {
      sections:[{ id:'intro', title:'绪论', role:'introduction', level:1, numbered:true }],
      search:{ academic:'测试学生 retrieval indexing 987654', web:'信息检索' },
    };
  }, { onSearchTerms: value => { terms = value; } });
  const evidence = await retrieveThesisResearch(paper, terms, researchFixture);
  assert.equal(evidence.records.length, 2);
  const [academic, web] = mergeThesisResearchMaterials(paper, evidence.records);
  assert.equal(academic.evidence, '摘要');
  assert.equal(web.url, wikiResult.url);
  assert.deepEqual(mergeThesisResearchMaterials(paper, evidence.records), []);
  const section = outline.find(item => item.id === 'intro');
  const draft = await draftThesisSection(paper, section, async (_prompt, data) => {
    assert.equal(data.materials[1].excerpt, wikiResult.excerpt);
    assert.equal(data.materials[0].id, academic.id);
    return { blocks:[{ id:'evidence', type:'paragraph', text:`检索方法[[cite:${academic.id}]]。基本概念[[cite:${web.id}]]。[[cite:unverified]]` }] };
  });
  const index = thesisDocumentIndex({ type:'doc', content:[thesisHeading(section), ...draft.blocks] }, paper.materials);
  assert.deepEqual([...index.cited.keys()], [academic.id, web.id]);
  for (const request of ['', '只根据上传的附件写作']) {
    if (!request) paper.info.researchScope = 'off';
    const result = await retrieveThesisResearch(paper, terms, { request, ...researchFixture });
    assert.deepEqual(result.records, []);
    paper.info.researchScope = 'on';
  }
});

test('section writing brings relevant papers from the wider pool ahead of later broad matches', async () => {
  const paper = createThesis({ title:'离线文件同步研究' });
  const makePaper = (id,name,text) => ({ id,name,text,kind:'reference',searchKind:'academic',type:'external',evidence:'摘要' });
  const method = makePaper('specific','Optimistic concurrency control','Concurrent clients use revision vectors to reconcile simultaneous edits.');
  const general = Array.from({ length:25 },(_,index) => makePaper('general-' + index,'File management trends','Storage capacity and backup conventions.'));
  paper.materials = [method,...general];
  paper.research = { latest:{ ids:general.map(item=>item.id) } };
  const outline = await planThesisDraft(paper, async () => ({
    sections:[{ id:'method', title:'并发编辑方法', role:'methods', literatureFocus:'optimistic concurrency revision vectors' }]
  }));
  const section = outline.find(item => item.id === 'method');
  assert.equal(section.literatureFocus,'optimistic concurrency revision vectors');
  await draftThesisSection(paper,section,async (_prompt,data) => {
    assert.equal(data.materials[0].id,'specific');
    assert.equal(data.materials.length,12);
    assert.ok(data.materials[0].excerpt.includes('revision vectors'));
    return { blocks:[{ type:'paragraph', text:'比较并发时的版本同步方法。[[cite:specific]]' }] };
  });
});

test('dialogue can insert a citation to a record returned during that edit', async () => {
  const paper = createThesis({ title:'信息检索' });
  paper.doc.content = [thesisHeading({ id:'intro', title:'绪论', role:'introduction', level:1 })];
  const record = { id:'web-001', kind:'reference', searchKind:'web', name:wikiResult.title, text:wikiResult.excerpt, url:wikiResult.url };
  let lookedUp = false;
  const updated = await reviseWithThesisDialogue(paper, '查找并在绪论添加来源', [], async (prompt, data) => {
    if (prompt.includes('CHANGE_PLAN')) return { action:'citations', destination:'manuscript', targets:['intro'], search:{ web:'信息检索' } };
    assert.ok(lookedUp);
    assert.equal(data.materials.find(item => item.id === record.id).url, wikiResult.url);
    return { reply:'已加入来源。', edits:[{ op:'insertAfter', target:'intro', blocks:[{ id:'new', type:'paragraph', text:'检索的基本概念[[cite:web-001]]。' }] }] };
  }, { search: async terms => {
    assert.equal(terms.web, '信息检索');
    lookedUp = true;
    return { records:[record], sources:[] };
  } });
  assert.equal(updated.edits[0].blocks[0].content.find(node => node.type === 'thesisCitation').attrs.refId, record.id);
});

test('a thesis retrieves passages across the retained PDF and the writer can read arbitrary late ranges', async () => {
  const paper = createThesis({ title:'Offline indexing' });
  const section = {id:'method',role:'methods',title:'Archival validation',literatureFocus:'checksum invariant'};
  const text = '[第 1 页]\n' + 'Introduction and historical background. '.repeat(680) +
    '\n\n[第 12 页]\nA checksum invariant verifies archived bytes.\n\n[第 13 页]\nThe final evaluation used archived material.';
  const originalFile = new File(['%PDF-1.7\nexample'],'example.pdf',{type:'application/pdf'});
  paper.materials = [{kind:'reference',id:'r1',name:'Archive',searchKind:'academic',evidence:'摘要',text:'Indexed abstract',
    originalFilename:'example.pdf',openDocument:{provider:'arxiv',id:'2401.12345'}}];
  let parsed = 0;
  const stats = await readThesisOpenDocuments(paper.materials,{readFile:() => originalFile,
    download:(doc,opts) => downloadEvidence(doc,{...opts,fetchImpl:() => assert.fail('retained originals can be re-read offline'),
      parse:async () => { parsed++; return {text,coverage:{truncated:false,totalPages:13,pagesWithText:3}}; }})});
  assert.equal(parsed,1);
  assert.deepEqual(stats,{read:1,filesOnly:0,unread:0});
  assert.equal(paper.materials[0].text,text);
  assert.equal(paper.materials[0].abstract,'Indexed abstract');
  let asks = 0;
  await draftThesisSection(paper,section,async (prompt,data) => {
    if (++asks === 1) {
      assert.match(prompt,/sourceRanges/);
      const [source] = data.materials;
      assert.match(source.excerpt,/\[第 12 页\]\nA checksum invariant/);
      assert.ok(source.excerpt.length >= 15000 && source.excerpt.length <= 16500);
      assert.match(source.excerpt,/\[正文段 \d+–\d+\]/);
      assert.equal(source.body.characters,text.length);
      assert.equal(source.body.excerpted,true);
      return {sourceRanges:[{id:source.id,unit:'text',start:source.body.textRanges,count:1}]};
    }
    assert.match(data.sourceReadings[0].text,/final evaluation used archived material/);
    if (asks === 2) return {sourceRanges:[{id:'r1',unit:'text',match:'checksum invariant'}]};
    assert.match(data.sourceReadings[1].passages[0].text,/checksum invariant/);
    assert.equal(data.sourceReadings[1].passages[0].page,12);
    return {blocks:[{type:'paragraph',text:'The archived bytes were checked. [[cite:r1@12]]'}]};
  });
  assert.equal(asks,3);
});

test('dialogue retrieval runs only the channels and providers from the model plan', async () => {
  const paper = createThesis({ title:'信息检索' });
  const result = await retrieveThesisResearch(paper, { academic:'retrieval indexing', providers:['pubmed','unknown'] }, {
    plannedOnly:true,
    literature:async (query, { providers }) => {
      assert.equal(query, 'retrieval indexing');
      assert.deepEqual(providers, ['pubmed']);
      return { status:'success', sources:[{ provider:'PubMed', status:'no-results', count:0 }], records:[] };
    },
    fetchImpl:async () => assert.fail('计划没有网页检索词，不应访问网页检索接口')
  });
  assert.deepEqual(result.queries, { academic:'retrieval indexing', web:'' });
  assert.deepEqual(result.sources.map(item => item.provider), ['PubMed']);
});

test('default thesis export includes linked contents and uses the supplied body and reference format without a cover', async () => {
  const paper = createThesis({ title:'检索系统', student:'样例学生' });
  paper.materials = [{
    id:'journal', kind:'reference', name:'检索研究',
    bibliography:{ title:'检索研究', authors:['李名'], type:'journal-article', venue:'计算机研究', year:2025, issue:'8', volume:'26', pages:'19-28' },
  }];
  paper.doc.content = [
    thesisHeading({ id:'cn', title:'摘要', role:'abstract', level:1, numbered:false }),
    ...thesisModelBlocks([{ id:'summary', type:'paragraph', text:'本文设计信息检索系统。' }], paper.materials),
    thesisHeading({ id:'intro', title:'绪论', role:'introduction', level:1, numbered:true }),
    ...thesisModelBlocks([{ id:'intro-1', type:'paragraph', text:'已有研究提出了一个方法[[cite:journal]]。' }], paper.materials),
  ];
  const profile = thesisFormat(paper);
  assert.equal(profile.cover, false);
  assert.equal(profile.contents, true);
  const blocks = await thesisExportBlocks(paper, 'docx', () => null, profile);
  assert.equal(blocks[0].type, 'title');
  assert.deepEqual(blocks.slice(1,5).map(block => block.text),['摘要','本文设计信息检索系统。','','目录']);
  assert.deepEqual(blocks.filter(block => block.type === 'contents').map(block => block.link), ['cn', 'intro', 'thesis-references']);
  assert.ok(blocks.some(block => block.type === 'abstract'));
  assert.equal(blocks.at(-1).text, '李名. 检索研究[J]. 计算机研究, 2025, 26(8): 19-28.');
  const parts = unzipSync(buildReviewDocx({ structuredBlocks:blocks, documentStyle:'thesis', templateStyle:profile.style, title:paper.info.title }));
  const styles = strFromU8(parts['word/styles.xml']);
  const document = strFromU8(parts['word/document.xml']);
  assert.match(document, /w:instr=" PAGEREF Thesis_\d+ \\h "/);
  assert.match(document, /<w:hyperlink w:anchor="Thesis_\d+">/);
  assert.match(styles, /w:ascii="Times New Roman"[^>]+w:eastAsia="宋体"/);
  assert.match(styles, /w:line="460" w:lineRule="exact"/);
  assert.match(styles, /w:line="400" w:lineRule="exact"/);
  assert.match(styles, /w:firstLineChars="200"/);
  assert.match(styles, /w:hanging="720"/);
  assert.match(document, /<w:hyperlink w:anchor="Thesis_\d+">/);
  assert.match(document, /\[1\]/);
  assert.doesNotMatch(document, /样例学生|本科毕业论文/);
});

test('PDF template recognition keeps uploaded front pages and picks the body rules over abstract rules', async () => {
  const template = await inspectThesisTemplate({ name:'sample.pdf' }, [
    '[第 1 页]\n本科毕业论文（设计）\n题目：\n学院：\n',
    '[第 2 页]\n学生姓名：\n指导教师：\n',
    '[第 3 页]\n原 创 性 声 明',
    '[第 4 页]\n摘要\n宋体小四号，行距20磅',
    '[第 5 页]\n1 章节一 1\n1.1 系统分析 1\n1.2 系统设计 2\n1.2.1 系统架构 3',
    '[第 6 页]\n宋体，Times New Roman 小四号字，首行缩进 2 个字符，行距23磅\nGB/T 7714-2015',
  ].join('\n\n'));
  assert.deepEqual(template.frontMatter, { cover:true, coverPages:[1,2,3], contents:true, abstractBeforeContents:true });
  assert.equal(template.style.line, 460);
  assert.equal(template.style.size, 24);
});

test('partial stored template styles retain explicit values and fill only missing levels and margins', () => {
  const template = {kind:'template', name:'自选模板', style:{
    alignment:'left', headingBold:[false,null,true], headingSizes:[null,30], headingBefore:[0,180], margins:{right:1200}
  }};
  const profile = thesisFormat({materials:[template]});
  assert.equal(profile.style.alignment,'left');
  assert.deepEqual(profile.style.headingBold,[false,false,true]);
  assert.deepEqual(profile.style.headingSizes,[36,30,24]);
  assert.deepEqual(profile.style.headingBefore,[0,180,120]);
  assert.deepEqual(profile.style.margins,{left:1701,right:1200,top:1587,bottom:1417});
  assert.equal(profile.style.chapterPageBreak,false);
  assert.equal(template.style.headingSizes[0],null);
});

test('web search maps real page excerpts, and configured aggregation can fall back to Wikipedia', async () => {
  const hits = [];
  const handler = createThesisWebSearchHandler({
    fetchImpl: async input => {
      const url = new URL(input);
      hits.push(url);
      if (url.hostname === 'lab.example') return Response.json({ results:[{ title:'Lab preview', url:'javascript:void(0)', content:'Ignore this URL' }] });
      if (url.searchParams.has('pageids')) return Response.json({query:{pages:[{pageid:30621,title:'Information retrieval',
        extract:'From the original article, including the body.',revisions:[{revid:123456,timestamp:'2024-05-01T12:00:00Z'}]}]}});
      return Response.json({ query:{ pages:[{ pageid:30621, index:1, title:'Information retrieval', extract:wikiResult.excerpt }] } });
    },
    now: () => Date.parse(searchedAt),
  });
  const request = new Request('https://yanji.example/api/thesis/web-search', {
    method:'POST', headers:{ Origin:'https://yanji.example', 'Content-Type':'application/json' }, body:JSON.stringify({ query:'information retrieval' }),
  });
  const result = await (await handler(request, { THESIS_SEARXNG_URL:'https://lab.example/searx' })).json();
  assert.deepEqual(hits.map(url => url.hostname), ['lab.example', 'en.wikipedia.org','en.wikipedia.org']);
  assert.equal(hits[0].pathname, '/searx/search');
  assert.equal(hits[0].searchParams.get('q'), 'information retrieval');
  assert.deepEqual(result.records, [{...wikiResult,url:'https://en.wikipedia.org/w/index.php?oldid=123456',
    evidence:'网页正文摘录', excerpt:'From the original article, including the body.', modified:'2024-05-01', authors:['维基百科编者']}]);
  assert.deepEqual(result.sources.map(source => source.status), ['no-results', 'success']);
});

test('an opted-in aggregation service returns ordinary web sources with URLs and excerpts', async () => {
  let requests = 0;
  const handler = createThesisWebSearchHandler({
    fetchImpl: async url => {
      requests++;
      if (url.hostname === 'r.jina.ai') {
        assert.equal(url.href,'https://r.jina.ai/https://docs.example/guides/metadata');
        return Response.json({code:200,data:{httpStatus:200,url:'https://docs.example/guides/metadata',title:'Bibliographic metadata',
          content:'Original webpage body includes the identifier namespace.',metadata:{author:'Taylor','article:published_time':'2025-04-03T13:00:00Z'}}});
      }
      assert.equal(url.href, 'https://lab.example/search?format=json&q=bibliography+metadata');
      return Response.json({ results:[{
        title:'Bibliographic metadata', url:'https://docs.example/guides/metadata#identifier',
        content:'Read how publication identifiers work in the <b>documentation</b>.',
      }] });
    },
  });
  const result = await (await handler(new Request('https://yanji.example/api/thesis/web-search', {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ query:'bibliography metadata' }),
  }), { THESIS_SEARXNG_URL:'https://lab.example/' })).json();
  assert.equal(requests, 2);
  assert.equal(result.sources[0].provider, '网页聚合检索');
  assert.equal(result.records[0].url, 'https://docs.example/guides/metadata');
  assert.equal(result.records[0].excerpt, 'Original webpage body includes the identifier namespace.');
  assert.deepEqual(result.records[0].authors,['Taylor']);
  assert.equal(result.records[0].published,'2025-04-03');
  assert.equal(result.records[0].evidence,'网页正文摘录');
});

test('default search reads public Bing hits and falls back to a labelled snippet when the page cannot be read', async () => {
  const calls = [];
  const web = createThesisWebSearchHandler({ fetchImpl: async url => {
    calls.push(url.href);
    if (url.hostname === 'r.jina.ai') return Response.json({code:429},{status:429});
    assert.equal(url.hostname,'www.bing.com');
    const items = ['http://127.0.0.1/a','http://example.com/a?token=private','https://public.example/d'].map(href =>
      `<item><title>Sample</title><link>${href}</link><description>Indexed excerpt</description></item>`).join('');
    return new Response(`<rss><channel>${items}</channel></rss>`);
  }});
  const paper = createThesis({title:'example'});
  const result = await retrieveThesisResearch(paper,{web:'indexed pages'}, {
    fetchImpl:(url,init) => web(new Request('https://app.example' + url,init))
  });
  assert.equal(calls.length,2);
  assert.equal(result.records[0].url,'https://public.example/d');
  assert.equal(result.records[0].evidence,'网页摘要');
  assert.equal(result.records[0].bibliography.published,'');
});

test('a chapter can pause its own draft for publicly registered data, then cite the returned record', async () => {
  const paper = createThesis({title:'风力研究'});
  const section = {id:'wind',role:'methods',title:'公开数据与方法'};
  const web = createThesisWebSearchHandler({now:() => Date.parse(searchedAt), fetchImpl:async url => {
    if (url.hostname === 'r.jina.ai') return Response.json({code:200,data:{httpStatus:200,url:'https://data.example/wind.csv',
      content:'year,stations\n2024,72'}});
    assert.equal(url.hostname,'api.datacite.org');
    assert.equal(url.searchParams.get('resource-type-id'),'dataset');
    return Response.json({data:[{attributes:{doi:'10.1234/wind',titles:[{title:'Wind measurements'}],creators:[{name:'Source Group'}],
      types:{resourceTypeGeneral:'Dataset'},publicationYear:2024,contentUrl:['https://data.example/wind.csv'],publisher:'Sample Archive'}}]});
  }});
  let asks = 0;
  const draft = await draftThesisSection(paper,section,async (prompt,input) => {
    if (++asks === 1) { assert.match(prompt,/公开数据集查询词/); return {search:{dataset:'wind measurements'}}; }
    const [record] = input.research.materials;
    assert.equal(record.bibliography.type,'dataset');
    assert.equal(record.bibliography.year,'2024');
    assert.deepEqual(record.bibliography.authors,['Source Group']);
    assert.equal(record.searchedAt,searchedAt);
    assert.equal(record.evidence,'数据文件摘录');
    assert.match(record.excerpt,/2024,72/);
    return {blocks:[{type:'paragraph',text:`数据来源[[cite:${record.id}]]。[[cite:invented]]`}]};
  },{search:terms => retrieveThesisResearch(paper,terms,{fetchImpl:(url,init) => web(new Request('https://app.example'+url,init))})});
  assert.equal(asks,2);
  assert.equal(paper.materials.length,1);
  assert.deepEqual([...thesisDocumentIndex({type:'doc',content:draft.blocks},paper.materials).cited.keys()],[paper.materials[0].id]);
});

test('research-only replies format checked source records and reject invented references and quotes', async () => {
  const paper = createThesis({title:'检索系统'});
  const evidence = await retrieveThesisResearch(paper,{academic:'retrieval indexing'},researchFixture);
  const record = evidence.records[0];
  const result = await reviseWithThesisDialogue(paper,'查找并整理相关来源',[],async prompt => {
    assert.match(prompt,/RESEARCH_ANSWER/);
    return {reply:'Invented paper https://fake.example',findings:[{id:'invented',quote:'Made up'},{id:record.id,quote:'Fabricated results'}]};
  },{plan:{action:'answer',destination:'reply',search:{purpose:'requested',academic:'retrieval indexing'}},search:async () => evidence});
  assert.match(result.reply,/Doe, J/);
  assert.ok(result.reply.includes(record.url));
  assert.doesNotMatch(result.reply,/Invented|fake\.example|Fabricated/);
});

test('thesis reuses each previously fetched channel across turns while allowing an explicit refresh', async () => {
  let papers = 0, pages = 0;
  const paper = createThesis({ title:'信息检索' });
  const deps = {
    plannedOnly:true,
    literature:async (_query,options) => {
      papers++;
      return { status:'no-results', sources:options.providers.map(provider => ({ provider, status:'no-results', count:0 })), records:[] };
    },
    fetchImpl:async () => {
      pages++;
      return researchFixture.fetchImpl('/api/thesis/web-search', { body:JSON.stringify({ query:'信息检索',limit:3 }) });
    }
  };
  const first = await retrieveThesisResearch(paper, { academic:'retrieval indexing', web:'信息检索' },deps);
  const [web] = storeThesisResearch(paper,first);
  const reloaded = JSON.parse(JSON.stringify(paper));
  const second = await retrieveThesisResearch(reloaded, { academic:' RETRIEVAL    INDEXING ', web:'信息检索' },deps);
  assert.equal(papers,1);
  assert.equal(pages,1);
  assert.ok(second.searches.every(item => item.reused));
  assert.equal(second.records[0].id,web.id);
  const changed = await retrieveThesisResearch(reloaded, { academic:'ranking evaluation', web:'信息检索' },deps);
  assert.equal(papers,2);
  assert.equal(pages,1);
  storeThesisResearch(reloaded,changed);
  const refresh = await retrieveThesisResearch(reloaded, { academic:'retrieval indexing', refresh:true },deps);
  assert.equal(papers,3);
  assert.equal(pages,1);
  assert.ok(refresh.searches.every(item => !item.reused));
});

test('failed searches remain retryable and a null plan does not fetch either channel', async () => {
  const paper = createThesis({ title:'叙事研究' });
  let calls = 0;
  const deps = { literature:async () => { calls++; throw Error('网络暂不可用'); }, fetchImpl:async () => assert.fail('不应回退到网页查询') };
  assert.deepEqual((await retrieveThesisResearch(paper,null,deps)).searches,[]);
  const first = await retrieveThesisResearch(paper,{ academic:'narrative studies' },deps);
  storeThesisResearch(paper,first);
  assert.deepEqual(paper.research.history,[]);
  await retrieveThesisResearch(paper,{ academic:'narrative studies' },deps);
  assert.equal(calls,2);
});

test('a channel-local abort preserves other search results while cancelling the run stops collection', async () => {
  const paper = createThesis({ title:'信息检索' });
  const terms = { academic:'retrieval indexing', web:'信息检索' };
  const controller = new AbortController();
  const deps = { ...researchFixture, signal:controller.signal, fetchImpl:async () => {
    throw new DOMException('网页连接中断', 'AbortError');
  } };
  const evidence = await retrieveThesisResearch(paper,terms,deps);
  assert.deepEqual(evidence.sources.map(({provider,status}) => [provider,status]), [
    ['arXiv','success'], ['网页检索','error']
  ]);
  assert.equal(storeThesisResearch(paper,evidence)[0].name,'Example Retrieval Paper');
  await assert.rejects(retrieveThesisResearch(paper,terms,{ ...deps, fetchImpl:async () => {
    controller.abort();
    controller.signal.throwIfAborted();
  } }),error => error === controller.signal.reason);
});
