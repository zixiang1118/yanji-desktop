// Preserve Infistar and NoneLinear's JSON image extensions. A GPT model name alone
// does not establish which input protocol a relay accepts.
// Direct OpenAI-compatible GPT edits continue to upload multipart files.
export function compatibleImageRequest(body,base='',provider=''){
  const references=Array.isArray(body.image)?body.image:body.image?[body.image]:[];
  let jsonReferences=provider==='nonelinear';
  try{jsonReferences ||= /^(?:(?:www\.)?infistar\.(?:cc|ai)|api\.nonelinear\.com\.cn)$/.test(new URL(base).hostname);}catch{}
  if(jsonReferences || !/^gpt-image-/i.test(body.model)||!references.length)
    return {endpoint:'/images/generations',body};
  const form=new FormData();
  for(const [key,value] of Object.entries(body)){
    if(key!=='image' && value!=null) form.append(key,String(value));
  }
  references.forEach((uri,index)=>{
    const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(uri);
    if(!match) throw new Error('GPT image references must be PNG, JPEG or WebP base64 images');
    const bytes=Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0));
    if(!bytes.length) throw new Error('Reference image is empty');
    form.append('image[]',new Blob([bytes],{type:match[1]}),
      `reference-${index+1}.${match[1].split('/')[1]}`);
  });
  return {endpoint:'/images/edits',body:form};
}

export function usesInfistarGemini(base, model){
  try { return /^(?:www\.)?infistar\.(?:cc|ai)$/.test(new URL(base).hostname) && /^gemini-/i.test(model); }
  catch { return false; }
}

export function geminiImageRequest(base, model, prompt, references=[], options={}){
  const parts=[{text:prompt}];
  for(const uri of references){
    const match=/^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(uri);
    if(!match) throw new Error('Reference image must be a base64 image');
    parts.push({inlineData:{mimeType:match[1],data:match[2]}});
  }
  return {base:base.replace(/\/+$/,'').replace(/\/v1(?:beta)?$/,''),
    endpoint:'/v1beta/models/'+encodeURIComponent(model)+':generateContent',
    body:{contents:[{role:'user',parts}],generationConfig:{
      responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio:options.aspectRatio||'16:9',imageSize:options.imageSize||'2K'}
    }}};
}

export function geminiImageResult(data, {requestId='',locale='en'}={}){
  const candidates=Array.isArray(data?.candidates)?data.candidates:[];
  const partsOf=candidate=>Array.isArray(candidate?.content?.parts)?candidate.content.parts:[];
  for(const candidate of candidates){
    for(const part of partsOf(candidate)){
      if(!part || typeof part!=='object') continue;
      if(part.thought) continue;
      const image=part.inlineData||part.inline_data;
      const mime=image?.mimeType||image?.mime_type||'image/png';
      if(typeof image?.data==='string' && image.data.trim() && /^image\//i.test(mime)) return {b64_json:image.data,mimeType:mime};
    }
  }
  const reason=data?.promptFeedback?.blockReason || candidates[0]?.finishReason || 'NO_IMAGE';
  const detail=candidates.flatMap(candidate=>[
    candidate?.finishMessage,...partsOf(candidate).filter(part=>!part?.thought).map(part=>part?.text)
  ]).filter(value=>typeof value==='string' && value.trim()).join(' ').replace(/\s+/g,' ').slice(0,700);
  const id=String(data?.responseId||requestId||'').slice(0,160);
  const zh=locale==='zh';
  const message=(zh?`Gemini 响应中没有可用图片（${reason}）。`:`Gemini returned no image (${reason}). `)
    +(reason==='STOP'?(zh?'STOP 表示响应正常结束，不代表已生成图片。':'STOP means the response ended, not that an image was generated. '):'')
    +(detail?(zh?' 模型说明：':' Model message: ')+detail:(zh?' 未返回模型文字说明。':' No model explanation returned.'))
    +(id?' Request ID: '+id:'')
    +(zh?' 未自动重试，以免重复计费。':' Not automatically retried to avoid duplicate charges.');
  throw Object.assign(new Error(message),{code:'GEMINI_NO_IMAGE',reason,requestId:id});
}
