import {bailianNativeImageBody} from '../public/bailian-endpoints.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const exec=promisify(execFile),origin=process.argv[2];
if(!origin||new URL(origin).protocol!=='https:')throw Error('Provide the HTTPS preview or production origin.');
const output='../../outputs/qwen-proxy-20261101',results=[];
await fs.mkdir(output,{recursive:true});
for(const [name,path,body]of [
  ['models','/api/images/qwen/check',{model:'qwen-image-3.0-pro'}],
  ['generation','/api/images/qwen',{model:'qwen-image-3.0-pro',prompt:'Connectivity probe using deliberately invalid credentials.',size:'1024x1024',n:1}]
]){
  const bodyFile=output+'/probe-'+name+'.json';await fs.writeFile(bodyFile,name==='generation'?bailianNativeImageBody(JSON.stringify(body)):JSON.stringify(body));
  const start=Date.now();
  const {stdout}=await exec('curl.exe',['--ipv4','--silent','--show-error','--connect-timeout','10','--max-time','35','-X','POST',origin+path,'-H','Origin: '+origin,'-H','Content-Type: application/json','-H','Authorization: Bearer yanji-connectivity-check-invalid-key','-H','X-Yanji-Bailian-Endpoint: https://dashscope.aliyuncs.com/compatible-mode/v1/images/generations','--data-binary','@'+bodyFile,'-w','\n%{http_code}'],{encoding:'utf8',maxBuffer:65536});
  const split=stdout.lastIndexOf('\n'),status=Number(stdout.slice(split+1)),payload=JSON.parse(stdout.slice(0,split));
  const result={name,status,code:payload.error?.code,message:payload.error?.message,elapsedMs:Date.now()-start};results.push(result);
  console.log(JSON.stringify(result));
  assert.equal(status,401,'Expected a genuine authentication rejection from Bailian, not a network failure.');
  assert.match(result.message,/已连接百炼/);assert.notEqual(result.code,'MISSING_KEY');
}
const report={passed:true,origin,results,credential:'deliberately invalid synthetic key',proves:'Cloudflare can reach the real Bailian models and image endpoints over HTTPS and receive authentication responses',doesNotProve:'valid user key, model access, quota, or actual image generation'};
await fs.writeFile(output+(origin==='https://yanji-research.yanji-research-20261025.workers.dev'?'/production-connectivity.json':'/preview-connectivity.json'),JSON.stringify(report,null,2));
console.log('Real Bailian connectivity verified without using a user key or generating a billable image.');
