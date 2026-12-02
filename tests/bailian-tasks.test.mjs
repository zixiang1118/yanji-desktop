import test from 'node:test';
import assert from 'node:assert/strict';
import {runBailianImageTask,safeBailianTask,canResumeBailianTask} from '../public/bailian-tasks.js';

const endpoint='https://dashscope.aliyuncs.com/compatible-mode/v1/images/generations',model='qwen-image-3.0-pro',secret='synthetic-key';
const saved={id:'task-1',status:'RUNNING',endpoint,model,createdAt:'2026-11-01T00:00:00Z'};
const completed={task:{id:'task-1',status:'SUCCEEDED'},data:[{url:'https://dashscope-result-sz.oss-cn-shenzhen.aliyuncs.com/result.png'}]};
const options={endpoint,model,secret,body:'{"model":"qwen-image-3.0-pro"}'};
const fast={wait:async()=>{},pollIntervalMs:0};

test('Long-running generation submits once, polls repeatedly, and preserves recoverable metadata',async()=>{
  const calls=[],updates=[],stages=[];let polls=0;
  const payload=await runBailianImageTask({...options,onTask:t=>updates.push(t),onStage:s=>stages.push(s)}, {...fast,fetchImpl:async(path,init)=>{
    calls.push(path);assert.equal(init.headers.Authorization,'Bearer '+secret);
    if(path.endsWith('/tasks'))return Response.json({task:{id:'task-1',status:'PENDING'}},{status:202});
    assert.deepEqual(JSON.parse(init.body),{task_id:'task-1'});
    return Response.json(++polls===4?completed:{task:{id:'task-1',status:'RUNNING'}});
  }});
  assert.deepEqual(payload,completed);assert.equal(calls.filter(x=>x.endsWith('/tasks')).length,1);assert.equal(polls,4);
  assert.equal(updates[0].status,'PENDING');assert.equal(updates.at(-1).status,'SUCCEEDED');assert.ok(stages.includes('正在生成图片'));
  assert.equal(JSON.stringify(updates).includes(secret),false);assert.deepEqual(Object.keys(updates[0]).sort(),['createdAt','endpoint','id','model','status']);
});

test('Transient polling failures retry only the same task and endpoint',async()=>{
  let polls=0;
  const result=await runBailianImageTask({...options,task:saved,endpoint:'https://wrong.example'}, {...fast,fetchImpl:async(path,init)=>{
    assert.equal(path,'/api/images/qwen/status');assert.equal(init.headers['X-Yanji-Bailian-Endpoint'],endpoint);
    assert.equal(JSON.parse(init.body).task_id,'task-1');polls++;
    if(polls===1)throw TypeError('network down');if(polls===2)return new Response('<html>timeout</html>',{status:524});
    return Response.json(completed);
  }});
  assert.deepEqual(result,completed);assert.equal(polls,3);
});

test('Failed submission is never automatically resubmitted or polled',async()=>{
  let calls=0;
  await assert.rejects(runBailianImageTask(options,{...fast,fetchImpl:async()=>{calls++;return new Response('<html>',{status:524});}}),/未自动重新提交/);
  assert.equal(calls,1);
});

test('Stopping after acceptance retains a task that resumes without another submission',async()=>{
  const controller=new AbortController();let task,calls=0;
  await assert.rejects(runBailianImageTask({...options,signal:controller.signal,onTask:t=>{task=t;controller.abort();}}, {...fast,fetchImpl:async()=>{calls++;return Response.json({task:{id:'task-1',status:'PENDING'}});}}),{name:'AbortError'});
  assert.ok(canResumeBailianTask(task));assert.equal(calls,1);
  await runBailianImageTask({...options,task}, {...fast,fetchImpl:async path=>{assert.equal(path,'/api/images/qwen/status');calls++;return Response.json(completed);}});
  assert.equal(calls,2);
});

test('Auth errors and terminal task failures stop; credentials never appear in errors',async()=>{
  let calls=0,task;
  await assert.rejects(runBailianImageTask({...options,task:saved},{...fast,fetchImpl:async()=>{calls++;return Response.json({error:{message:'invalid '+secret}},{status:401});}}),error=>!error.message.includes(secret)&&error.message.includes('任务编号已保留'));
  assert.equal(calls,1);
  await assert.rejects(runBailianImageTask({...options,task:saved,onTask:t=>task=t},{...fast,fetchImpl:async()=>Response.json({task:{id:'task-1',status:'FAILED'},error:{message:'任务失败'}})}),/任务失败/);
  assert.equal(canResumeBailianTask(task),false);
});

test('Polling has a bounded wait and bounded consecutive failures, retaining the original task',async()=>{
  let current=0,calls=0;
  await assert.rejects(runBailianImageTask({...options,task:saved},{...fast,maxWaitMs:10,now:()=>current,wait:async()=>{current+=10;},fetchImpl:async()=>{calls++;return Response.json({task:{id:'task-1',status:'RUNNING'}});}}),/继续查询结果/);
  assert.equal(calls,2);
  calls=0;
  await assert.rejects(runBailianImageTask({...options,task:saved},{...fast,fetchImpl:async()=>{calls++;throw Error('offline');}}),/继续查询原任务/);assert.equal(calls,5);
});

test('Stored metadata is validated and credentials discarded',()=>{
  assert.deepEqual(safeBailianTask({...saved,apiKey:secret,body:'private prompt'}),saved);
  for(const patch of [{id:'../x'},{endpoint:'https://evil.test'},{status:'something'},{model:''}])assert.equal(safeBailianTask({...saved,...patch}),null);
});
