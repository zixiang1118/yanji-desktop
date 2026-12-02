import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceRole,parseStyleResponse,buildReferenceStylePrompt,referenceAnalysisPrompt,parseStyleReview} from '../public/figure-reference-style.js';
import {FIGURE_GALLERY,ORIGINAL_FIGURE_GALLERY,FIGURE_GALLERY_CATEGORIES,searchFigureGallery} from '../public/figure-gallery-data.js';
import {detectFigureTask,normalizeFigureBrief,resolveReferenceFigureTask} from '../public/figure-workflow.js';
import {workbench} from '../public/figure-workbench.js';

test('references keep their scope through backup normalization',()=>{
  const message={referenceImages:[{id:'local',name:'我的图',role:'layout',galleryId:'pipeline-1'},{id:'upload',name:'用户上传',role:'palette'}]};
  const safe=workbench.safeMetadata(message);assert.equal(safe.referenceImages[0].role,'layout');assert.equal(safe.referenceImages[1].role,'palette');assert.equal(safe.referenceImages[0].galleryId,'pipeline-1');
  assert.equal(referenceRole('untrusted'),'style');assert.equal(workbench.safeMetadata({referenceImages:[{id:'x',role:'content'}]}).referenceImages[0].role,'content');
});
test('style analysis rejects invalid outputs and bounds model-generated fields',()=>{
  assert.equal(parseStyleResponse('not json'),null);assert.equal(parseStyleResponse('{"references":[{}]}'),null);
  const value=parseStyleResponse(JSON.stringify({references:[{layout:'x'.repeat(3000),palette:['#123456','url(https://example.com)'],shapes:'rounded'}],synthesis:'combine'}));
  assert.equal(value.references[0].layout.length,1600);assert.deepEqual(value.references[0].palette,['#123456']);assert.equal(value.status,'analyzed');
});
test('reference prompts enforce requested visual scope and preserve scientific facts',()=>{
  const refs=[{role:'layout'},{role:'palette'}],prompt=buildReferenceStylePrompt(null,refs,normalizeFigureBrief({}));
  assert.match(prompt,/图1=布局结构/);assert.match(prompt,/图2=配色风格/);assert.match(prompt,/不能为迎合参考图补造内容/);assert.match(prompt,/独立可编辑/);
  assert.match(referenceAnalysisPrompt(refs),/只分析实际传入图片/);assert.equal(parseStyleReview('{"matches":false,"issues":["细线"]}').issues[0],'细线');
});
test('editable PPT drawing intent selects vector generation and text-only tasks stay text',()=>{
  assert.equal(detectFigureTask('画一张参考风格的图片，输出可编辑PPT').format,'svg');
  assert.equal(detectFigureTask('解释可编辑PPT如何工作').format,'text');
  assert.equal(detectFigureTask('绘制真实数据折线图，可编辑PPT').kind,'chart');
  assert.equal(detectFigureTask('生成一张写实图片').kind,'illustration');
});
test('gallery keeps original templates and adds attributed paper references with independent filtering',()=>{
  assert.equal(FIGURE_GALLERY.length,46);assert.equal(ORIGINAL_FIGURE_GALLERY.length,36);assert.equal(FIGURE_GALLERY_CATEGORIES.length,12);assert.equal(new Set(FIGURE_GALLERY.map(i=>i.id)).size,46);
  assert.ok(ORIGINAL_FIGURE_GALLERY.every(i=>i.source.kind==='original'&&i.source.license==='CC0-1.0'));
  const papers=searchFigureGallery({sourceKind:'paper'});assert.equal(papers.length,10);
  assert.ok(papers.every(i=>i.source.authors.length&&i.source.paperTitle&&new URL(i.source.paperUrl).protocol==='https:'&&i.source.license==='CC-BY-4.0'));
  assert.ok(searchFigureGallery({query:papers[0].source.paperTitle,sourceKind:'paper'}).some(i=>i.id===papers[0].id));
  assert.equal(searchFigureGallery({favorites:['pipeline-1','untrusted'],onlyFavorites:true}).length,1);
  assert.equal(searchFigureGallery({category:'architecture',sourceKind:'original'}).length,3);
});
test('generic reference drawing uses the editable pipeline without overriding explicit photo or text tasks',()=>{
  const resolve=(q,service={})=>resolveReferenceFigureTask(q,detectFigureTask(q),[{id:'ref'}],service);
  assert.equal(resolve('按照参考图画一张图').format,'svg');
  assert.equal(resolve('按这个风格生成我的科研图').format,'svg');
  assert.equal(resolve('解释参考图中的含义').format,'text');
  assert.equal(resolve('生成一张写实照片').format,'image');
  assert.equal(resolve('画一张图',{enabled:true}).format,'image');
});
