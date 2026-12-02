import {bailianImageEndpoint,bailianImageResultUrl,bailianAsyncImageEndpoint,bailianTaskId,bailianTaskEndpoint} from '../public/bailian-endpoints.js';

const MiB=1024*1024,MAX_INPUT=34*MiB,MAX_IMAGE=20*MiB;
const HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const IMAGE_TYPES=new Set(['image/png','image/jpeg','image/webp']);
const PROVIDER_CODES=new Set(['InvalidApiKey','InvalidParameter','ModelNotFound','AccessDenied','Arrearage','QuotaExhausted','Throttling','DataInspectionFailed','InvalidRequest','Unauthorized','invalid_api_key','invalid_parameter','model_not_found','insufficient_quota']);
const json=(body,status=200)=>Response.json(body,{status,headers:HEADERS});
const failure=(status,code,message)=>json({error:{code,message}},status);
class RelayError extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}

function boundedStream(stream,maximum,onFinish=()=>{}) {
  if(!stream)throw new RelayError(400,'EMPTY_BODY','请求内容为空。');
  const reader=stream.getReader();let total=0,finished=false;
  const finish=()=>{if(!finished){finished=true;onFinish();}};
  return new ReadableStream({
    async pull(controller){try{
      const {done,value}=await reader.read();
      if(done){finish();controller.close();return;}
      total+=value.byteLength;
      if(total>maximum){await reader.cancel();throw new RelayError(413,'PAYLOAD_TOO_LARGE','图片数据过大，请缩小参考图或输出尺寸。');}
      controller.enqueue(value);
    }catch(error){finish();controller.error(error);}},
    async cancel(reason){finish();await reader.cancel(reason);}
  });
}
async function readJson(response,limit=MiB){
  if([502,503,504,520,521,522,523,524].includes(response.status)){
    await response.body?.cancel();
    const timeout=[504,524].includes(response.status);
    throw new RelayError(timeout?504:502,timeout?'UPSTREAM_TIMEOUT':'UPSTREAM_UNAVAILABLE',timeout?`百炼上游响应超时（HTTP ${response.status}）；已提交的任务可能仍在处理，请继续查询原任务或检查百炼调用记录。`:`百炼上游暂时不可用（HTTP ${response.status}）；已取得任务编号时可继续查询，请勿重复提交生图。`);
  }
  if(Number(response.headers.get('content-length'))>limit)throw new RelayError(502,'INVALID_RESPONSE','百炼返回的数据过大。');
  try{return await new Response(boundedStream(response.body,limit)).json();}
  catch(error){if(error instanceof RelayError)throw error;throw new RelayError(502,'INVALID_RESPONSE',`百炼未返回有效的 JSON 响应（上游 HTTP ${response.status||0}）。`);}
}
function authorization(request){
  const value=request.headers.get('authorization')||'';
  if(!/^Bearer [^\s\x00-\x1f\x7f]{1,4096}$/.test(value))throw new RelayError(401,'MISSING_KEY','请填写本人的百炼 API Key。');
  return value;
}
function providerFailure(status,payload){
  const raw=payload?.error?.code||payload?.code||'',code=PROVIDER_CODES.has(raw)?raw:'BAILIAN_ERROR';
  let message='百炼拒绝了请求，请检查模型、尺寸及参考图参数。';
  if(status===401)message='已连接百炼，但 API Key 验证失败。请检查 Key 及其北京地域。';
  else if(/Arrearage|Quota|Balance/i.test(code))message='已连接百炼，但余额或额度不足，请检查百炼账户。';
  else if(status===403)message='已连接百炼，但账号或模型权限不足，请在百炼控制台检查。';
  else if(status===404)message='已连接百炼，但找不到该模型或接口，请核对模型 ID 和业务空间。';
  else if(status===429)message='已连接百炼，但请求受限，请检查额度或稍后再试。';
  else if(status>=500)message='百炼服务暂时无法完成请求；本次未自动重试。';
  return failure(status>=400&&status<=599?status:502,code,message);
}

// No user keys, prompts, URLs or generated assets are stored or logged here.
// Only fixed official endpoints are fetched. A bounded binary request body keeps
// Content-Length available to gateways that do not accept chunked JSON uploads.
export function createBailianImageHandler({fetchImpl=globalThis.fetch,generationTimeoutMs=60000,downloadTimeoutMs=90000,connectionTimeoutMs=15000}={}){
  return async function handle(request){
    const path=new URL(request.url).pathname;
    if(!['/api/images/qwen','/api/images/qwen/tasks','/api/images/qwen/status','/api/images/qwen/download','/api/images/qwen/check'].includes(path))return failure(404,'NOT_FOUND','找不到图片接口。');
    if(request.method!=='POST')return failure(405,'METHOD_NOT_ALLOWED','请使用 POST 请求。');
    if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')return failure(403,'ORIGIN_DENIED','图片接口仅接受本站发起的请求。');
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return failure(415,'CONTENT_TYPE','图片请求必须使用 JSON。');
    if(path==='/api/images/qwen')return failure(409,'CLIENT_UPDATE_REQUIRED','图片服务已升级为异步任务，请刷新页面后再发送；本次未提交生图。');
    const controller=new AbortController();let timer,streaming=false,timedOut=false;
    const cancel=()=>controller.abort(),cleanup=()=>{clearTimeout(timer);request.signal.removeEventListener('abort',cancel);};
    request.signal.addEventListener('abort',cancel,{once:true});
    if(request.signal.aborted)cancel();
    try{
      const isDownload=path.endsWith('/download'),isCheck=path.endsWith('/check'),isStatus=path.endsWith('/status');
      const maximum=isDownload||isCheck||isStatus?16384:MAX_INPUT;
      if(Number(request.headers.get('content-length'))>maximum)throw new RelayError(413,'PAYLOAD_TOO_LARGE','图片请求过大，请缩小参考图片。');
      timer=setTimeout(()=>{timedOut=true;controller.abort();},isDownload?downloadTimeoutMs:isCheck||isStatus?connectionTimeoutMs:generationTimeoutMs);
      if(isDownload){
        const input=await readJson(request,16384),url=bailianImageResultUrl(input.url);
        if(!url)throw new RelayError(400,'RESULT_URL_DENIED','仅允许下载百炼返回的官方图片地址。');
        // Never send the API key, browser cookies or request headers to OSS.
        const response=await fetchImpl(url,{method:'GET',headers:{Accept:'image/png, image/jpeg, image/webp'},redirect:'manual',signal:controller.signal});
        if(!response.ok){await response.body?.cancel();return failure(502,'IMAGE_DOWNLOAD_FAILED','图片已生成，但下载失败或链接已过期；请勿反复提交生图。');}
        const type=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
        if(!IMAGE_TYPES.has(type)||Number(response.headers.get('content-length'))>MAX_IMAGE){await response.body?.cancel();return failure(502,'INVALID_IMAGE','图片已生成，但文件格式或大小不符合要求。');}
        const body=boundedStream(response.body,MAX_IMAGE,cleanup);streaming=true;
        return new Response(body,{headers:{...HEADERS,'Content-Type':type}});
      }
      const upstream=bailianImageEndpoint(request.headers.get('x-yanji-bailian-endpoint'));
      if(!upstream)throw new RelayError(400,'ENDPOINT_DENIED','后端仅支持百炼北京地域的官方 Images 兼容地址。');
      const auth=authorization(request);
      if(isCheck){
        const input=await readJson(request,16384);
        if(typeof input.model!=='string'||input.model.length>200)throw new RelayError(400,'INVALID_MODEL','请填写图片模型 ID。');
        const response=await fetchImpl(upstream.replace(/\/images\/generations$/,'/models'),{method:'GET',headers:{Authorization:auth,Accept:'application/json'},redirect:'manual',signal:controller.signal});
        const payload=await readJson(response);
        if(!response.ok)return providerFailure(response.status,payload);
        const available=Array.isArray(payload?.data)?payload.data.some(item=>item?.id===input.model):false;
        return json({connected:true,keyValid:true,modelListed:available,message:available?'已连接百炼，Key 验证通过，模型在可用列表中。':'已连接百炼，Key 验证通过；模型未出现在列表中，请以生图接口的权限结果为准。'});
      }
      let taskId=null,response;
      if(isStatus){
        const input=await readJson(request,16384);taskId=bailianTaskId(input.task_id);
        if(!taskId)throw new RelayError(400,'INVALID_TASK','任务编号无效，请检查原任务记录。');
        response=await fetchImpl(bailianTaskEndpoint(upstream,taskId),{method:'GET',headers:{Authorization:auth,Accept:'application/json'},redirect:'manual',signal:controller.signal});
      }else{
        const bytes=await new Response(boundedStream(request.body,MAX_INPUT)).arrayBuffer();
        response=await fetchImpl(bailianAsyncImageEndpoint(upstream),{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json','X-DashScope-Async':'enable'},body:bytes,redirect:'manual',signal:controller.signal});
      }
      const payload=await readJson(response);
      if(!response.ok||payload?.error||payload?.code)return providerFailure(response.ok?400:response.status,payload);
      const id=bailianTaskId(payload?.output?.task_id),status=payload?.output?.task_status;
      if(!id||(taskId&&id!==taskId)||!['PENDING','RUNNING','SUCCEEDED','FAILED','CANCELED','UNKNOWN'].includes(status))return failure(502,'INVALID_TASK_RESPONSE','百炼未返回有效的任务状态；请检查百炼调用记录，本次未重新提交。');
      const task={id,status};
      if(['PENDING','RUNNING'].includes(status))return json({task},isStatus?200:202);
      if(['FAILED','CANCELED','UNKNOWN'].includes(status)){
        const messages={FAILED:'百炼生成任务失败，请查看百炼调用记录中的失败原因。',CANCELED:'百炼生成任务已取消。',UNKNOWN:'百炼任务不存在或已过期；任务查询有效期为 24 小时。'};
        return json({task,error:{code:'TASK_'+status,message:messages[status]}});
      }
      const content=payload?.output?.choices?.[0]?.message?.content;
      const url=bailianImageResultUrl(Array.isArray(content)?content.find(item=>typeof item?.image==='string')?.image:null);
      if(!url)return failure(502,'INVALID_RESULT','百炼未返回可下载的官方图片地址；本次未自动重试。');
      return json({task,data:[{url}]});
    }catch(error){
      if(request.signal.aborted)return failure(499,'REQUEST_CANCELLED','已停止等待；百炼可能仍在处理已提交的生图任务。');
      if(timedOut)return failure(504,'UPSTREAM_TIMEOUT','等待百炼响应超时；任务可能仍在处理，请先检查百炼调用记录。');
      if(error instanceof RelayError)return failure(error.status,error.code,error.message);
      return failure(502,'UPSTREAM_CONNECTION_FAILED','研迹后端暂时无法连接百炼，请稍后检查连接。');
    }finally{if(!streaming)cleanup();}
  };
}
