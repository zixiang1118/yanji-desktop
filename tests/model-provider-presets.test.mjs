import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFigureImageRequest, resolveImageProtocol, ZHIPU_IMAGE_PRESET, OPENAI_IMAGE_PRESET} from '../public/figure-image-adapter.js';

test('智谱 CogView 使用官方文生图请求，不携带不支持的参数', async () => {
  assert.equal(resolveImageProtocol({...ZHIPU_IMAGE_PRESET,protocol:'auto'}),'zhipu');
  const request=await buildFigureImageRequest(ZHIPU_IMAGE_PRESET,{prompt:'绘制科研示意图'});
  assert.equal(request.url,'https://open.bigmodel.cn/api/paas/v4/images/generations');
  assert.deepEqual(JSON.parse(request.body),{model:'cogview-4-250304',prompt:'绘制科研示意图'});
  await assert.rejects(buildFigureImageRequest(ZHIPU_IMAGE_PRESET,{prompt:'修改',refs:[new Blob(['a'],{type:'image/png'})]}),/仅支持文字生图/);
  await assert.rejects(buildFigureImageRequest(ZHIPU_IMAGE_PRESET,{prompt:'绘制',size:'1536x1024'}),/自动或方形/);
});

test('OpenAI 模板生成使用 Images 接口，编辑使用 multipart', async () => {
  const generation=await buildFigureImageRequest(OPENAI_IMAGE_PRESET,{prompt:'绘制'});
  assert.equal(generation.url,'https://api.openai.com/v1/images/generations');
  const edit=await buildFigureImageRequest(OPENAI_IMAGE_PRESET,{prompt:'编辑',refs:[new Blob(['a'],{type:'image/png'})]});
  assert.equal(edit.url,'https://api.openai.com/v1/images/edits');
  assert.equal(edit.body.get('model'),'gpt-image-1');
  assert.ok(edit.body.get('image[]') instanceof Blob);
});
