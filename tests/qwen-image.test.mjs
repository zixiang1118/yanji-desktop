import test from 'node:test';
import assert from 'node:assert/strict';
import {QWEN_IMAGE_PRESET,resolveImageProtocol,buildFigureImageRequest,extractFigureImageResult} from '../public/figure-image-adapter.js';

const reference=new Blob([new Uint8Array([1,2,3])],{type:'image/png'});
test('Bailian auto detection selects Qwen JSON without changing unrelated services',()=>{
  for(const baseUrl of ['https://dashscope.aliyuncs.com/compatible-mode/v1','https://workspace-123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'])
    assert.equal(resolveImageProtocol({...QWEN_IMAGE_PRESET,baseUrl,protocol:'auto'}),'qwen');
  assert.equal(resolveImageProtocol({...QWEN_IMAGE_PRESET,baseUrl:'https://dashscope.aliyuncs.com.example.org/v1',protocol:'auto'}),'multipart');
  assert.equal(resolveImageProtocol({...QWEN_IMAGE_PRESET,model:'other-image-model',protocol:'auto'}),'multipart');
  assert.equal(resolveImageProtocol({...QWEN_IMAGE_PRESET,protocol:'multipart'}),'multipart');
});
test('Qwen reference editing sends actual pixels without rewriting the explicit reference contract',async()=>{
  const request=await buildFigureImageRequest(QWEN_IMAGE_PRESET,{prompt:'只画用户提供的研究关系',refs:[reference,reference],quality:'high'});
  const body=JSON.parse(request.body);
  assert.equal(request.url,'https://dashscope.aliyuncs.com/compatible-mode/v1/images/generations');
  assert.equal(body.model,'qwen-image-3.0-pro');assert.equal(body.prompt,'只画用户提供的研究关系');
  assert.deepEqual(body.image,['data:image/png;base64,AQID','data:image/png;base64,AQID']);
  assert.equal(body.quality,undefined);assert.equal(body.size,'2560x1440');assert.equal(body.n,1);
  assert.equal(body.prompt_extend,false);assert.equal(body.enable_thinking,false);
  assert.equal(request.json,true);assert.equal(request.nativeGemini,false);
});
test('Qwen text-to-image omits empty image input and selects valid sizes in every orientation',async()=>{
  for(const [ratio,size] of Object.entries({landscape:'2560x1440',portrait:'1728x2304',square:'2048x2048'})){
    const body=JSON.parse((await buildFigureImageRequest(QWEN_IMAGE_PRESET,{prompt:'科研图',ratio})).body);
    assert.equal(body.size,size);assert.equal(Object.hasOwn(body,'image'),false);
    assert.equal(body.prompt_extend,true);assert.equal(body.enable_thinking,true);
    const [w,h]=size.split('x').map(Number);assert.ok(w*h<=2048*2048);
  }
  const request=await buildFigureImageRequest(QWEN_IMAGE_PRESET,{prompt:'草稿',size:'1024x1024'});
  assert.equal(JSON.parse(request.body).size,'1024x1024');
  assert.equal(extractFigureImageResult({data:[{url:'https://result.example/image.png'}]},false).url,'https://result.example/image.png');
});
test('Invalid Qwen dimensions, legacy model, wrong native endpoint and reference overflow fail before sending',async()=>{
  await assert.rejects(buildFigureImageRequest(QWEN_IMAGE_PRESET,{prompt:'图',size:'2848x1600'}),/总像素/);
  await assert.rejects(buildFigureImageRequest(QWEN_IMAGE_PRESET,{prompt:'图',refs:Array(4).fill(reference)}),/3 张参考图/);
  await assert.rejects(buildFigureImageRequest({...QWEN_IMAGE_PRESET,model:'qwen-image-plus'},{prompt:'图'}),/其他模型请使用其对应接口/);
  await assert.rejects(buildFigureImageRequest({...QWEN_IMAGE_PRESET,baseUrl:'https://dashscope.aliyuncs.com/api/v1'},{prompt:'图'}),/compatible-mode/);
});
test('Manual JSON Qwen configuration also avoids unsupported quality parameters',async()=>{
  const request=await buildFigureImageRequest({...QWEN_IMAGE_PRESET,protocol:'json'},{prompt:'图',quality:'high',refs:[reference]});
  assert.equal(JSON.parse(request.body).quality,undefined);assert.match(request.url,/images\/generations$/);
});
