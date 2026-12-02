import {compatibleImageRequest,usesInfistarGemini,geminiImageRequest,geminiImageResult} from './vendor/figureforge-187901c/image-api.mjs';
export const IMAGE_PROTOCOLS=['auto','multipart','json','gemini','qwen','zhipu'];
export const ZHIPU_IMAGE_PRESET=Object.freeze({enabled:true,baseUrl:'https://open.bigmodel.cn/api/paas/v4',model:'cogview-4-250304',protocol:'zhipu',quality:'auto',size:'auto'});
export const OPENAI_IMAGE_PRESET=Object.freeze({enabled:true,baseUrl:'https://api.openai.com/v1',model:'gpt-image-1',protocol:'multipart',quality:'auto',size:'auto'});
export const QWEN_IMAGE_PRESET=Object.freeze({enabled:true,baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-image-3.0-pro',protocol:'qwen',quality:'auto',size:'auto'});
const qwenModel=model=>/^qwen-image-(?:3\.0(?:-pro)?|2\.1-(?:pro|turbo))(?:-\d{4}-\d{2}-\d{2})?$/i.test(model);
function bailianHost(host){return /^(?:dashscope(?:-intl|-us)?\.aliyuncs\.com|[a-z0-9-]+\.(?:cn-beijing|ap-southeast-1|us-east-1|eu-central-1|ap-northeast-1)\.maas\.aliyuncs\.com)$/.test(host);}
export function resolveImageProtocol(service){
  if(service.protocol&&service.protocol!=='auto')return service.protocol;
  if(usesInfistarGemini(service.baseUrl,service.model))return 'gemini';
  let host='';try{host=new URL(service.baseUrl).hostname;}catch{}
  if(bailianHost(host)&&qwenModel(service.model))return 'qwen';
  if(host==='open.bigmodel.cn'&&/^cogview-/i.test(service.model))return 'zhipu';
  return /seedream/i.test(service.model)||/^(?:www\.)?infistar\.(?:cc|ai)$/.test(host)?'json':'multipart';
}
async function dataUrl(blob){const bytes=new Uint8Array(await blob.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return `data:${blob.type};base64,${btoa(raw)}`;}
export async function buildFigureImageRequest(service,{prompt,refs=[],size='auto',quality='auto',ratio='landscape'}){
  const protocol=resolveImageProtocol(service),base=service.baseUrl.replace(/\/+$/,'').replace(/\/images\/(?:edits|generations)$/,'');
  let selectedSize=size;
  const qwen=protocol==='qwen'||protocol==='json'&&qwenModel(service.model);
  if(qwen){
    if(!qwenModel(service.model))throw Error('千问新版 Images 接口支持 qwen-image-3.0 / 3.0-pro / 2.1-pro / 2.1-turbo；其他模型请使用其对应接口。');
    const url=new URL(base);
    if(bailianHost(url.hostname)&&url.pathname!=='/compatible-mode/v1')throw Error('百炼图片 Base URL 应以 /compatible-mode/v1 结尾，请使用百炼中国内地快捷配置或控制台给出的兼容地址。');
    if(refs.length>3)throw Error('当前千问绘图流程最多发送 3 张参考图，请减少或合并参考图片。');
    if(selectedSize==='auto')selectedSize=({landscape:'2560x1440',portrait:'1728x2304',square:'2048x2048'}[ratio]||'2560x1440');
    const dimensions=/^(\d+)x(\d+)$/.exec(selectedSize),w=Number(dimensions?.[1]),h=Number(dimensions?.[2]);
    if(!w||!h||w*h<512*512||w*h>2048*2048||w/h>8||h/w>8)throw Error('千问图片尺寸需在 512×512 至 2048×2048 总像素范围内，宽高比不超过 8:1；请选择自动或千问 2K 尺寸。');
  }
  if(/seedream/i.test(service.model))selectedSize=({'1536x1024':'2496x1664','1024x1536':'1664x2496','1024x1024':'2048x2048'}[size]||size);
  if(selectedSize==='auto'&&/seedream/i.test(service.model))selectedSize=({landscape:'2848x1600',portrait:'1728x2304',square:'2048x2048'}[ratio]||'2848x1600');
  if(protocol==='zhipu'){
    if(refs.length)throw Error('智谱 CogView-4 模板仅支持文字生图，无法发送参考图或修改原图；请移除参考图或切换支持图片编辑的模型。');
    if(size!=='auto'&&size!=='1024x1024')throw Error('CogView-4 请使用自动或方形 1024 × 1024 尺寸。');
    const body={model:service.model,prompt,...(size==='auto'?{}:{size})};
    return {url:base+'/images/generations',body:JSON.stringify(body),json:true,nativeGemini:false};
  }
  if(protocol==='gemini'){
    const request=geminiImageRequest(base,service.model,prompt,await Promise.all(refs.map(dataUrl)),{aspectRatio:{landscape:'16:9',portrait:'3:4',square:'1:1'}[ratio]||'16:9',imageSize:'2K'});
    return {url:request.base+request.endpoint,body:JSON.stringify(request.body),json:true,nativeGemini:true};
  }
  const body={model:service.model,prompt,...(selectedSize==='auto'?{}:{size:selectedSize})};
  if(!/seedream/i.test(service.model)){body.n=1;if(!qwen&&quality!=='auto')body.quality=quality;}
  // Reference/edit prompts already contain an explicit visual contract. Avoid
  // another rewrite changing it or adding a slow thinking pass before I2I.
  if(qwen){body.prompt_extend=!refs.length;body.enable_thinking=!refs.length;}
  if(protocol==='json'||qwen){
    if(refs.length)body.image=await Promise.all(refs.map(dataUrl));
    // Explicit JSON also covers compatible relays whose protocol cannot be inferred from a model ID.
    const request=compatibleImageRequest(body,base,'nonelinear');
    return {url:base+request.endpoint,body:JSON.stringify(request.body),json:true,nativeGemini:false};
  }
  if(!refs.length)return {url:base+'/images/generations',body:JSON.stringify(body),json:true,nativeGemini:false};
  const form=new FormData();for(const[k,v]of Object.entries(body))form.set(k,String(v));
  refs.forEach((blob,i)=>form.append('image[]',blob,`reference-${i+1}.${blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1]}`));
  return {url:base+'/images/edits',body:form,json:false,nativeGemini:false};
}
export function extractFigureImageResult(payload,nativeGemini){return nativeGemini?geminiImageResult(payload,{locale:'zh'}):payload?.data?.[0];}
