import {bailianImageEndpoint,bailianTaskId} from './bailian-endpoints.js';

const STATES=new Set(['PENDING','RUNNING','SUCCEEDED','FAILED','CANCELED','UNKNOWN']);
const FINISHED=new Set(['FAILED','CANCELED','UNKNOWN']);

// Persist only this allowlisted metadata with the chat. Never persist credentials or request bodies.
export function safeBailianTask(value){
  const endpoint=bailianImageEndpoint(value?.endpoint),id=bailianTaskId(value?.id);
  if(!id||!endpoint||!STATES.has(value?.status)||typeof value?.model!=='string'||!value.model||value.model.length>200)return null;
  return {id,endpoint,status:value.status,model:value.model,createdAt:typeof value.createdAt==='string'?value.createdAt.slice(0,40):''};
}
export function canResumeBailianTask(value){const task=safeBailianTask(value);return !!task&&!FINISHED.has(task.status);}

function abort(signal){if(signal?.aborted)throw new DOMException('已停止等待；百炼任务可能仍在处理。','AbortError');}
function delay(ms,signal){
  abort(signal);
  return new Promise((resolve,reject)=>{
    const finish=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
    const cancel=()=>{finish();reject(new DOMException('已停止等待','AbortError'));};
    const timer=setTimeout(()=>{finish();resolve();},ms);
    signal?.addEventListener('abort',cancel,{once:true});
  });
}

async function readPayload(response){
  if(Number(response.headers.get('content-length'))>65536)throw Error('任务响应过大。');
  if(!response.body)throw Error('任务接口返回空响应。');
  const reader=response.body.getReader(),parts=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();throw Error('任务响应过大。');}parts.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Submit exactly once. Retry only status reads, retaining the same task and endpoint. */
export async function runBailianImageTask({endpoint,secret,model,body,task:previous,signal,onTask,onStage}={},
  {fetchImpl=globalThis.fetch,wait=delay,now=Date.now,pollIntervalMs=3000,maxWaitMs=15*60*1000}={}){
  let task=previous?safeBailianTask(previous):null;
  if(previous&&!task)throw Error('已保存的图片任务无效。');
  endpoint=task?.endpoint||bailianImageEndpoint(endpoint);model=task?.model||model;
  if(!endpoint)throw Error('图片任务仅支持百炼北京地域的官方地址。');
  if(!secret||secret.length>4096||/[\r\n]/.test(secret))throw Error('请填写提交该任务时使用的百炼 API Key。');
  const started=now();let failures=0;
  const request=async(path,data,submit=false)=>{
    abort(signal);
    const timeout=AbortSignal.timeout(submit?70000:25000),requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
    let response,payload;
    try{
      response=await fetchImpl(path,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:`Bearer ${secret}`,'X-Yanji-Bailian-Endpoint':endpoint},body:typeof data==='string'?data:JSON.stringify(data),signal:requestSignal,credentials:'omit',redirect:'error'});
      try{payload=await readPayload(response);}catch{throw Object.assign(Error(response.status===524?'上游响应超时（HTTP 524）。':'任务接口返回了异常响应。'),{status:response.status});}
      if(!response.ok)throw Object.assign(Error(payload?.error?.message||`任务请求失败（HTTP ${response.status}）。`),{status:response.status});
      return payload;
    }catch(error){
      abort(signal);
      const message=String(error.message||'网络连接中断').split(secret).join('[密钥已隐藏]');
      throw Object.assign(Error(submit?message+' 若未取得任务编号，请先检查百炼调用记录；本次未自动重新提交。':message),{status:error.status});
    }
  };
  const receive=payload=>{
    const next=safeBailianTask({...payload?.task,endpoint,model,createdAt:task?.createdAt||new Date(now()).toISOString()});
    if(!next||(task&&next.id!==task.id))throw Error('任务接口返回了不匹配的任务编号或状态。');
    task=next;onTask?.({...task});
    if(FINISHED.has(task.status))throw Error(payload?.error?.message||'图片生成任务已结束，未取得图片。');
    if(task.status==='SUCCEEDED'){
      if(!payload?.data?.[0]?.url)throw Error('任务已完成，但暂未取得图片地址；请继续查询结果。');
      onStage?.('图片已生成，正在下载');return payload;
    }
    onStage?.(task.status==='PENDING'?'任务已提交，正在排队':'正在生成图片');return null;
  };
  if(!task){
    onStage?.('正在提交图片任务');
    const completed=receive(await request('/api/images/qwen/tasks',body,true));
    if(completed)return completed;
  }else if(FINISHED.has(task.status))throw Error('该图片任务已结束，无法继续查询。');
  let first=!!previous;
  while(true){
    abort(signal);
    if(now()-started>=maxWaitMs)throw Error('已暂停等待，任务编号已保留。可点击「继续查询结果」，无需重新生图。');
    if(!first)await wait(Math.min(15000,pollIntervalMs*Math.max(1,failures)),signal);
    first=false;
    let payload;
    try{payload=await request('/api/images/qwen/status',{task_id:task.id});failures=0;}
    catch(error){
      abort(signal);
      if([400,401,403,404].includes(error.status)||++failures>=5)throw Error(error.message+' 任务编号已保留，可继续查询原任务。');
      onStage?.('查询暂时中断，正在重新查询原任务');continue;
    }
    const completed=receive(payload);if(completed)return completed;
  }
}
