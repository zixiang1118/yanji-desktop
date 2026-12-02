import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFigureBriefPrompt,detectFigureTask,resolveFigureServiceTask,resolveReferenceFigureTask} from '../public/figure-workflow.js';
import {QWEN_IMAGE_PRESET} from '../public/figure-image-adapter.js';
import {clearDrawingKey,saveDrawingService} from '../public/drawing-services.js';
import {workbench} from '../public/figure-workbench.js';

function route(question,options={},refs=[]) {
  const detected=resolveReferenceFigureTask(question,detectFigureTask(question),refs,QWEN_IMAGE_PRESET);
  return resolveFigureServiceTask(detected,QWEN_IMAGE_PRESET,{question,...options});
}

test('Opting in to the available image service routes scientific diagrams to it',()=>{
  for(const question of ['绘制方法架构图','画一个样本到检测结果的流程图','生成科研机制示意图','画一张图形摘要','生成一张科研图片']) {
    assert.equal(route(question).format,'image',question);
    assert.equal(route(question,{},[{id:'style',role:'style'}]).format,'image',question);
  }
});

test('Explicit editable formats, text advice, code, and data charts keep their intended paths',()=>{
  for(const question of ['绘制 SVG 架构图','生成可编辑 PPT 流程图','画一张矢量示意图'])assert.equal(route(question).format,'svg',question);
  for(const outputPreference of ['svg','python','text'])assert.equal(route('画一张科研图片',{outputPreference}).format,outputPreference);
  assert.equal(route('解释这张科研机制图').format,'text');
  assert.equal(route('只写绘图提示词').format,'text');
  assert.equal(route('根据真实数据画折线图').format,'svg');
  assert.equal(route('调整这张图的模块布局',{preserveSvg:true}).format,'svg');
  assert.equal(resolveFigureServiceTask(detectFigureTask('画一个流程图'),{enabled:false}).format,'svg');
});

test('Chat figures default to previewable SVG even after a dedicated session key is cleared',()=>{
  const original=globalThis.localStorage;
  globalThis.localStorage={setItem() {}};
  try {
    workbench.init({getChat:()=>null});
    const question='生成一张城市夜景图片';
    const task=workbench.getTask(question);
    assert.equal(task.format,'svg');
    assert.equal(task.kind,'illustration');
    assert.match(buildFigureBriefPrompt({},task),/svg 的 Markdown 围栏/);
    saveDrawingService(QWEN_IMAGE_PRESET,'session-test-key');
    assert.equal(workbench.getTask(question).format,'image');
    clearDrawingKey();
    assert.equal(workbench.getTask(question).format,'svg');
  } finally {
    if(original===undefined)delete globalThis.localStorage;else globalThis.localStorage=original;
  }
});

test('Drawing defaults keep Qwen as a disabled preset and preserve saved providers',async()=>{
  const original=globalThis.localStorage,originalSession=globalThis.sessionStorage;
  const defaults={...QWEN_IMAGE_PRESET,enabled:false};
  const scenarios=[
    [null,defaults],
    [{enabled:false,baseUrl:'',model:'',visionModelId:'vision'}, {...defaults,visionModelId:'vision'}],
    [defaults,defaults],
    [{...QWEN_IMAGE_PRESET,model:'custom-image',baseUrl:'https://provider.example/v1',protocol:'json'},{model:'custom-image',enabled:true}],
  ];
  try {
    globalThis.sessionStorage={getItem:()=>null};
    for(let i=0;i<scenarios.length;i++){
      const [saved,expected]=scenarios[i];globalThis.localStorage={getItem:()=>JSON.stringify(saved)};
      const module=await import('../public/drawing-services.js?default-test='+i),actual=module.getDrawingService();
      for(const [key,value] of Object.entries(expected))assert.equal(actual[key],value,key);
      assert.equal(module.getDrawingKey(),'');
    }
  } finally {
    if(original===undefined)delete globalThis.localStorage;else globalThis.localStorage=original;
    if(originalSession===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=originalSession;
  }
});
