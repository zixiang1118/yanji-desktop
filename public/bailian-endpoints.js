// Only official Beijing Images endpoints can use the site's BYOK relay.
export function bailianImageEndpoint(value) {
  try {
    const url=new URL(value);
    if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash)return null;
    if(!/^(?:dashscope\.aliyuncs\.com|[a-z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com)$/.test(url.hostname))return null;
    const path=url.pathname.replace(/\/+$/,'');
    if(!['/compatible-mode/v1','/compatible-mode/v1/images/generations'].includes(path))return null;
    return url.origin+'/compatible-mode/v1/images/generations';
  } catch { return null; }
}

export function bailianImageResultUrl(value) {
  if(typeof value!=='string'||value.length>8192)return null;
  try {
    const url=new URL(value);
    if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash)return null;
    if(!/^dashscope-[a-z0-9-]+\.oss(?:-[a-z0-9-]+)?\.aliyuncs\.com$/.test(url.hostname))return null;
    return url.href;
  } catch { return null; }
}

export function bailianNativeImageEndpoint(value) {
  return bailianImageEndpoint(value)?.replace('/compatible-mode/v1/images/generations','/api/v1/services/aigc/multimodal-generation/generation')||null;
}

export function bailianAsyncImageEndpoint(value) {
  return bailianImageEndpoint(value)?.replace('/compatible-mode/v1/images/generations','/api/v1/services/aigc/image-generation/generation')||null;
}

export function bailianTaskId(value) {
  return typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value)?value:null;
}

export function bailianTaskEndpoint(value,id) {
  const endpoint=bailianImageEndpoint(value);
  return endpoint&&bailianTaskId(id)?new URL('/api/v1/tasks/'+id,endpoint).href:null;
}

// Translate on the client, so the Worker need not parse/re-serialize large images.
export function bailianNativeImageBody(jsonBody) {
  const body=JSON.parse(jsonBody),parameters={};
  for(const key of ['n','prompt_extend','enable_thinking','seed','negative_prompt','watermark'])if(body[key]!==undefined)parameters[key]=body[key];
  if(body.size)parameters.size=body.size.replace('x','*');
  const images=Array.isArray(body.image)?body.image:body.image?[body.image]:[];
  return JSON.stringify({model:body.model,input:{messages:[{role:'user',content:[...images.map(image=>({image})),{text:body.prompt}]}]},parameters});
}
