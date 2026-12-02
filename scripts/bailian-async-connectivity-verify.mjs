import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const exec=promisify(execFile),origin=process.argv[2];
if(!origin||new URL(origin).protocol!=='https:')throw Error('Provide the HTTPS preview or production origin.');
const output='../../outputs/qwen-async-20261101';await fs.mkdir(output,{recursive:true});
const results=[];
for(const [name,path,body] of [
  ['models','/api/images/qwen/check',{model:'qwen-image-3.0-pro'}],
  ['submit','/api/images/qwen/tasks',{model:'qwen-image-3.0-pro',input:{messages:[{role:'user',content:[{text:'Invalid credential connectivity probe.'}]}]},parameters:{n:1,size:'1024*1024'}}],
  ['status','/api/images/qwen/status',{task_id:'00000000-0000-0000-0000-000000000000'}]
]){
  const file=output+'/probe-'+name+'.json';await fs.writeFile(file,JSON.stringify(body));
  const start=Date.now();
  const {stdout}=await exec('curl.exe',['--ipv4','--silent','--show-error','--connect-timeout','10','--max-time','35','-X','POST',origin+path,'-H','Origin: '+origin,'-H','Content-Type: application/json','-H','Authorization: Bearer yanji-async-probe-deliberately-invalid-key','-H','X-Yanji-Bailian-Endpoint: https://dashscope.aliyuncs.com/compatible-mode/v1/images/generations','--data-binary','@'+file,'-w','\n%{http_code}'],{encoding:'utf8',maxBuffer:65536});
  const split=stdout.lastIndexOf('\n'),status=Number(stdout.slice(split+1)),payload=JSON.parse(stdout.slice(0,split));
  const result={name,status,code:payload.error?.code,message:payload.error?.message,elapsedMs:Date.now()-start};results.push(result);console.log(JSON.stringify(result));
  assert.equal(status,401,'The real provider must reject the synthetic key, not fail at the proxy.');assert.match(result.message,/已连接百炼/);assert.notEqual(result.code,'MISSING_KEY');
}
const report={passed:true,origin,results,credential:'deliberately invalid synthetic key',proves:'Async submission and task-query routes reach the real provider and receive authentication responses',doesNotProve:'valid user credentials, model access, generation success or image quality',billableImageGenerated:false};
await fs.writeFile(output+(origin==='https://yanji-research.yanji-research-20261025.workers.dev'?'/production-connectivity.json':'/preview-connectivity.json'),JSON.stringify(report,null,2));
