import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStyleResponse,selectGenerationReferences,buildReferenceStylePrompt,normalizeDesignSpec} from '../public/figure-reference-style.js';
import {buildFigureImageRequest,resolveImageProtocol,extractFigureImageResult} from '../public/figure-image-adapter.js';
import {normalizeFigureBrief,detectFigureTask,isChartDataFollowup,resolveReferenceFigureTask,resolveFigureServiceTask} from '../public/figure-workflow.js';
import {workbench} from '../public/figure-workbench.js';
const spec={layout:'上方总览，下方双分支',panels:[{name:'总览',x:100,y:100,w:1400,h:300}],layoutBlueprint:[{id:'zone-1',role:'方法模块',x:100,y:440,w:650,h:300,moduleCount:3}],palette:{primary:'#123456',accent:'#fedcba'},representative:['ref-8','ref-3','ref-5','ref-2'],imageRefIds:['ref-8','ref-3'],density:{containers:3},topology:{zones:'上下两层',flow:'从左到右'}};
test('FigureForge style schema retains detailed blueprint and validated representative IDs',()=>{
  const style=parseStyleResponse(JSON.stringify({...spec,imageRefIds:['ref-8','ref-3','ref-900','ref-8']}));
  assert.equal(style.status,'analyzed');assert.equal(style.design.layoutBlueprint[0].moduleCount,3);assert.deepEqual(style.imageRefIds,[8,3]);assert.deepEqual(style.design.topology.zones,['上下两层']);
  const prompt=buildReferenceStylePrompt(style,[{role:'style'}],{ratio:'portrait'},'svg');assert.match(prompt,/1600x2133/);assert.match(prompt,/#123456/);assert.match(prompt,/zone-1/);assert.match(prompt,/不能为迎合参考图补造内容/);
});
test('Reference selection uses model-chosen anchors and preserves content references',()=>{
  const refs=Array.from({length:10},(_,i)=>({id:String(i+1),role:i===9?'content':'style'}));
  assert.deepEqual(selectGenerationReferences(parseStyleResponse(JSON.stringify(spec)),refs,3).map(r=>r.id),['10','8','3']);
  assert.deepEqual(selectGenerationReferences({imageRefIds:[8,99,8]},refs,3).map(r=>r.id),['10','8']);
  assert.throws(()=>selectGenerationReferences(null,refs.map(r=>({...r,role:'content'})),3),/科学内容参考超过/);
});
test('Design schema bounds geometry, ignores unsafe colors and rejects malformed layouts',()=>{
  const design=normalizeDesignSpec({layout:'x',palette:{primary:'url(javascript:x)',accent:'#aabbcc'},panels:[{x:-2,y:800,w:9000,h:9000},{x:NaN,y:0,w:1,h:1}],typography:{title:1000}});
  assert.equal(design.palette.primary,undefined);assert.equal(design.palette.accent,'#aabbcc');assert.equal(design.panels.length,1);assert.deepEqual([design.panels[0].x,design.panels[0].w,design.panels[0].h],[0,1600,100]);assert.equal(design.typography.title,100);
});
test('Ten refs and normalized detailed style survive workspace backup',()=>{
  const refs=Array.from({length:10},(_,i)=>({id:'ref-'+i,role:'style'}));const original=parseStyleResponse(JSON.stringify(spec));
  const result=workbench.safeMetadata({referenceImages:refs,referenceStyle:{...original,analyzedCount:10,usedCount:2,usedReferenceIds:['ref-7','ref-2']}});
  assert.equal(result.referenceImages.length,10);assert.equal(result.referenceStyle.design.panels[0].name,'总览');assert.equal(result.referenceStyle.usedCount,2);
});
test('Paper mode preserves explicit text, data chart and editable PPT requests',()=>{
  const brief=normalizeFigureBrief({paperMode:'true'});assert.equal(detectFigureTask('解释论文主图的意义',brief).isFigure,false);assert.equal(detectFigureTask('画真实数据折线图',brief).kind,'chart');assert.equal(detectFigureTask('生成可编辑PPT架构图',brief).format,'svg');
  const task=detectFigureTask('绘制方法架构图',brief);assert.equal(task.format,'image');assert.equal(resolveReferenceFigureTask('绘制方法架构图',task,[{}],{}).format,'image');assert.equal(resolveFigureServiceTask(task,{}).format,'svg');assert.equal(resolveFigureServiceTask(task,{enabled:true}).format,'image');
});
test('Conversation charts default to SVG and still support explicitly requested Python',()=>{
  for(const question of ['画一张折线图','生成一张折线图图片，输出 PNG','画一个饼图']){
    const task=detectFigureTask(question);
    assert.equal(task.kind,'chart');
    assert.equal(resolveFigureServiceTask(task,{enabled:true},{question}).format,'svg');
    assert.equal(resolveFigureServiceTask(task,{enabled:false},{question,outputPreference:'python'}).format,'python');
  }
  assert.equal(detectFigureTask('用 Python 绘制折线图').format,'python');
});
test('A request for a chart with missing measurements gets an in-chat question from the selected model',async()=>{
  const question='画一张我这次实验的实测折线图';
  const calls=[];
  const result=await workbench.execute({
    question,
    messages:[{role:'system',content:'请按要求答复。'},{role:'user',content:question}],
    model:{id:'chat-test',model:'selected-chat',baseUrl:'https://example.test/v1'},
    apiKey:'mock-chat-key',
    requestForeground:async options=>{
      calls.push(options);
      return '请提供实验测量时间和对应数值，可以直接把表格贴在这里。';
    }
  });
  assert.equal(calls.length,1);
  assert.equal(calls[0].model,'selected-chat');
  assert.match(calls[0].messages[0].content,/本轮图表要求/);
  assert.match(calls[0].messages[0].content,/不要补造实测值/);
  assert.equal(result.figureTask.kind,'chart');
  assert.equal(result.figureTask.needsInput,true);
  assert.equal(result.figureReport,undefined);
  assert.match(result.text,/可以直接把表格贴在这里/);
  const reply={...result,role:'assistant'};
  assert.equal(isChartDataFollowup('时间,读数\n1,4.5\n2,6',reply),true);
  assert.equal(isChartDataFollowup('第 1 天 4.5，第 2 天 6',reply),true);
  assert.equal(isChartDataFollowup('',reply,[{type:'csv'}]),true);
  assert.equal(isChartDataFollowup('解释 4.5 和 6 代表什么',reply),false);
  assert.equal(isChartDataFollowup('时间,读数\n1,4.5\n2,6',{role:'assistant'}),false);
});
const ref=new Blob([new Uint8Array([1,2,3])],{type:'image/png'});
test('Seedream uses JSON generation with actual reference pixels and 2K dimensions',async()=>{
  const request=await buildFigureImageRequest({baseUrl:'https://example.test/api/v3',model:'doubao-seedream-test',protocol:'auto'},{prompt:'own research',refs:[ref],ratio:'landscape'}),body=JSON.parse(request.body);
  assert.equal(request.url,'https://example.test/api/v3/images/generations');assert.equal(body.image[0],'data:image/png;base64,AQID');assert.equal(body.size,'2848x1600');assert.equal(body.quality,undefined);assert.equal(body.prompt,'own research');
});
test('Existing generic Images editing still uses multipart and honors explicit relay protocol',async()=>{
  const service={baseUrl:'https://example.test/v1',model:'existing-image-model',protocol:'auto'};
  const request=await buildFigureImageRequest(service,{prompt:'edit',refs:[ref],size:'1024x1024'});assert.match(request.url,/images\/edits$/);assert.ok(request.body instanceof FormData);assert.equal(request.body.getAll('image[]').length,1);
  const json=await buildFigureImageRequest({...service,model:'gpt-image-any',protocol:'json'},{prompt:'edit',refs:[ref]});assert.match(json.url,/images\/generations$/);assert.equal(JSON.parse(json.body).image.length,1);
});
test('Gemini relay adapter preserves references and returns actual image data only',async()=>{
  const service={baseUrl:'https://infistar.cc/v1',model:'gemini-image-test'};assert.equal(resolveImageProtocol(service),'gemini');
  const request=await buildFigureImageRequest(service,{prompt:'draw',refs:[ref],ratio:'square'});const body=JSON.parse(request.body);assert.match(request.url,/v1beta\/models\/gemini-image-test:generateContent$/);assert.equal(body.contents[0].parts[1].inlineData.data,'AQID');assert.equal(body.generationConfig.imageConfig.aspectRatio,'1:1');
  assert.equal(extractFigureImageResult({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'AQID'}}]}}]},true).b64_json,'AQID');assert.throws(()=>extractFigureImageResult({candidates:[{finishReason:'STOP',content:{parts:[{text:'No image'}]}}]},true),/没有可用图片/);
});
