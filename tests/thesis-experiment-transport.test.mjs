import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,Module} from 'node:module';
import {runAgentTurn} from '../desktop/agent.mjs';
import {experimentStep} from '../public/desktop-text-tools.js';
import {consumeChatCompletion,consumeChatResponse} from '../public/model-client.js';

const endpoint='http://127.0.0.1:18423/v1/chat/completions';
const nonce='fixture-turn';
const event=(delta,finish_reason=null)=>'data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n';
const sse=chunks=>new Response(chunks,{headers:{'Content-Type':'text/event-stream'}});
const tool=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});

test('中断的实验步骤保留既有回执，同一个模型步骤最多重发一次，原生及文本协议均只派发完整调用',async t=>{
  const require=createRequire(import.meta.url),load=Module._load;
  let fetchResponse;
  t.mock.method(Module,'_load',function(id,...args){return id==='electron'?{net:{fetch:(...a)=>fetchResponse(...a)}}:load.call(this,id,...args);});
  const {DesktopHost}=require('../desktop/host.cjs');
  function fixture(compatible=false){
    const host=Object.create(DesktopHost.prototype);
    const turn={sessionId:'experiment',account:'local',model:'devin/swe-2-1',thesisScope:'experiment',abort:new AbortController()};
    host.active=new Map([[turn.sessionId,turn]]);host.models=new Map();
    const requests=[],retries=[];
    host.notify=async(channel,request)=>{
      if(channel==='yanji:event'){retries.push(request);return;}
      requests.push(request);
      try{
        const body={model:turn.model,messages:request.messages,reasoning_effort:'max',stream:false,...(!compatible&&{tools:request.tools})};
        const response=await host.completeModel({sessionId:turn.sessionId,requestId:request.requestId,endpoint,apiKey:'yanji-local-no-key',body},turn.account);
        const message=experimentStep(response.choices[0].message,request.tools,nonce,request.experimentState,{compatible});
        host.modelReply({requestId:request.requestId,message});
      }catch(error){host.modelReply({requestId:request.requestId,error:error.message});}
    };
    return {host,turn,requests,retries};
  }
  for(const compatible of [false,true]){
    const {host,turn,requests,retries}=fixture(compatible),executed=[],bodies=[];
    const suggestion=(name,args)=>compatible?{content:JSON.stringify({protocol:'yanji-file/v1',turn:nonce,kind:'call',name,arguments:args})}
      :{tool_calls:[tool(name,name,args)]};
    fetchResponse=async(_url,options)=>{
      bodies.push(JSON.parse(options.body));
      const finish=compatible?'stop':'tool_calls';
      switch(bodies.length){
        case 1:return sse(event(suggestion('read_file',{path:'numbers.csv'}),finish));
        case 2:return sse(event(suggestion('command_run',{task:'script',path:'partial.cjs',outputPaths:'result.csv'})));
        case 3:return sse(event(suggestion('command_run',{task:'script',path:'measure.cjs',outputPaths:'result.csv'}),finish));
        default:return sse(event({content:'结果已保存。'},'stop'));
      }
    };
    await runAgentTurn({messages:[{role:'user',content:'根据输入运行本轮实验。'}],computer:true,thesisScope:'experiment',
      requestModel:request=>host.requestModel(turn,request),executeTool:async(name,args)=>{
        executed.push([name,args.path]);
        if(name==='command_run')turn.experimentRuns=[{exitCode:0,artifacts:[{id:'result'}]}];
        return name==='read_file'?{text:'value\n4\n'}:{exitCode:0};
      }});
    assert.equal(turn.experimentTransportRetries,1);
    assert.equal(turn.experimentModelRequests,4);
    assert.deepEqual(retries.map(({cause,requestNumber})=>[cause,requestNumber]),[['transport',3]]);
    assert.deepEqual(executed,[['read_file','numbers.csv'],['command_run','measure.cjs']]);
    assert.notEqual(requests[1].requestId,requests[2].requestId);
    assert.deepEqual(bodies[1],bodies[2]);
    assert.ok(bodies[2].messages.some(message=>message.role==='tool'&&message.content.includes('value')));
    assert.equal(host.models.size,0);
  }
  const request={messages:[{role:'user',content:'继续'}],tools:[{type:'function',function:{name:'read_file'}}]};
  for(const [status,count] of [[502,2],[503,2],[504,2],[400,1],[401,1],[403,1],[429,1]]){
    const {host,turn,requests}=fixture();
    fetchResponse=async()=>new Response(null,{status});
    await assert.rejects(host.requestModel(turn,request),new RegExp('HTTP '+status));
    assert.equal(requests.length,count);
  }
  const {host,turn,requests}=fixture();
  fetchResponse=async()=>{turn.abort.abort();return new Response(null,{status:503});};
  await assert.rejects(host.requestModel(turn,request),{name:'AbortError'});
  assert.equal(requests.length,1);
  const capped=fixture();capped.turn.experimentModelRequests=23;
  fetchResponse=async()=>new Response(null,{status:503});
  await assert.rejects(capped.host.requestModel(capped.turn,request),/HTTP 503/);
  assert.equal(capped.requests.length,1);
});

test('真实读取异常、未闭合流事件可识别，格式错误、凭据错误和模型截断可区分',async()=>{
  const opts={apiKey:'fixture',requireStreamEnd:true};
  const interrupted=sse(new ReadableStream({pull(controller){controller.error(new Error('net::ERR_INCOMPLETE_CHUNKED_ENCODING'));}}));
  await assert.rejects(consumeChatResponse(interrupted,opts),{code:'MODEL_STREAM_INTERRUPTED'});
  await assert.rejects(consumeChatCompletion(sse('data: {"choices":[{"delt'),opts),{code:'MODEL_STREAM_INTERRUPTED'});
  await assert.rejects(consumeChatCompletion(sse('data: garbage\n\n'),opts),error=>!error.code&&/格式无效/.test(error.message));
  await assert.rejects(consumeChatResponse(new Response(null,{status:503}),opts),{status:503});
  await assert.rejects(consumeChatResponse(new Response(null,{status:401}),opts),{status:401});
  const result=await consumeChatCompletion(sse(event({content:'部分内容'},'length')),opts);
  assert.equal(result.choices[0].finish_reason,'length');
});
