const ENDPOINT='https://open.bigmodel.cn/api/paas/v4/chat/completions';
const MAX_BODY=35000000;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const fail=(status,message)=>Response.json({error:{message}},{status,headers});

// Credentials and prompts are forwarded only to the fixed official endpoint,
// never stored, logged, redirected, or combined with browser cookies.
export function createZhipuChatHandler({fetchImpl=globalThis.fetch}={}){
  return async request=>{
    if(request.method!=='POST')return fail(405,'请使用 POST 请求。');
    if(request.headers.get('origin')!==new URL(request.url).origin || request.headers.get('sec-fetch-site')==='cross-site')return fail(403,'仅接受本站发起的请求。');
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return fail(415,'请求必须使用 JSON。');
    const auth=request.headers.get('authorization')||'';
    if(!/^Bearer [^\s\x00-\x1f\x7f]{1,5000}$/.test(auth))return fail(401,'请填写有效的 API Key。');
    if(Number(request.headers.get('content-length'))>MAX_BODY)return fail(413,'请求内容过大。');
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    const cleanup=()=>request.signal.removeEventListener('abort',cancel);
    request.signal.addEventListener('abort',cancel,{once:true});
    if(request.signal.aborted)cancel();
    let streaming=false;
    try{
      if(!request.body)return fail(400,'请求内容为空。');
      const reader=request.body.getReader(),chunks=[];let length=0;
      try{
        while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX_BODY){await reader.cancel();return fail(413,'请求内容过大。');}chunks.push(value);}
      }finally{reader.releaseLock();}
      const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
      let body;try{body=JSON.parse(new TextDecoder().decode(bytes));}catch{return fail(400,'请求 JSON 无效。');}
      if(!body || typeof body!=='object' || typeof body.model!=='string' || !body.model.trim() || body.model.length>200 || !Array.isArray(body.messages) || !body.messages.length || body.messages.length>2000)return fail(400,'模型或消息无效。');
      const payload={model:body.model,messages:body.messages,stream:true};
      for(const key of ['max_tokens','thinking','reasoning_effort'])if(body[key]!==undefined)payload[key]=body[key];
      const upstream=await fetchImpl(ENDPOINT,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'text/event-stream, application/json'},body:JSON.stringify(payload),redirect:'manual',credentials:'omit',signal:controller.signal});
      if(!upstream.ok){await upstream.body?.cancel();return fail(upstream.status>=400&&upstream.status<=599?upstream.status:502,'智谱模型服务未能完成请求，请检查模型、密钥及服务状态。');}
      if(!upstream.body)return fail(502,'智谱模型服务返回了空响应。');
      const upstreamReader=upstream.body.getReader();
      const stream=new ReadableStream({
        async pull(output){try{const part=await upstreamReader.read();if(part.done){cleanup();output.close();}else output.enqueue(part.value);}catch(error){cleanup();output.error(error);}},
        async cancel(reason){controller.abort();cleanup();await upstreamReader.cancel(reason);}
      });
      streaming=true;
      const type=upstream.headers.get('content-type')||'application/json';
      return new Response(stream,{status:upstream.status,headers:{...headers,'Content-Type':type}});
    }catch(error){
      if(request.signal.aborted)return fail(499,'请求已取消。');
      return fail(502,'暂时无法连接智谱模型服务。');
    }finally{if(!streaming)cleanup();}
  };
}
