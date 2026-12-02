import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
const origin='https://yanji-research.yanji-research-20261025.workers.dev';
const output=path.resolve('../../outputs/image-editable-20261101'),tag=Date.now();
const hash=b=>createHash('sha256').update(b).digest('hex');
const paths=['app.js','figure-workbench.js','figure-workbench.css','figure-vectorize.js'];
const result={origin,checkedAt:new Date().toISOString(),resources:[],passed:false};
try{
  const checks=await Promise.all(paths.map(async file=>{
    const headers=path.join(output,file+'.headers.txt');
    const {stdout}=await exec('curl.exe',['--fail','--retry','1','--connect-timeout','10','--max-time','30','-sS','-D',headers,origin+'/'+file+'?verify='+tag],{encoding:'buffer',maxBuffer:2*1024*1024});
    const actual=hash(stdout),expected=hash(await fs.readFile(path.join('public',file)));
    if(actual!==expected)throw Error('Source mismatch: '+file);
    const policy=await fs.readFile(headers,'utf8');if(!/cache-control:\s*no-cache/i.test(policy))throw Error('Stale cache policy: '+file);
    return {file,sha256:actual,noCache:true};
  }));
  result.resources=checks;
  const {stdout}=await exec('curl.exe',['--fail','--connect-timeout','10','--max-time','30','-sS',origin+'/api/health'],{encoding:'utf8'});
  result.health=JSON.parse(stdout);if(result.health.literatureDatabase!=='ready')throw Error('D1 health check failed');
  result.passed=true;
}catch(e){result.error=e.message;process.exitCode=1;}
await fs.writeFile(path.join(output,'release-verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
