import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const origin='https://yanji-research.yanji-research-20261025.workers.dev';
const output=path.resolve(process.argv[2]||'../../outputs/team-knowledge-release-20261101');
await fs.mkdir(output,{recursive:true});
const paths=['index.html','app.js','knowledge-store.js','knowledge-local-store.js','knowledge-remote-store.js','knowledge-analysis-store.js','knowledge-local-analysis-store.js','knowledge-ui.js','knowledge-analysis-ui.js','knowledge-overview.js','research-sources.js','team-client.js','team-ui.js','team.css','knowledge-analysis.js','knowledge-retrieval.js','model-reasoning.js','figure-vectorize.js'];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const result={origin,checkedAt:new Date().toISOString(),resources:[],passed:false};
try{
 for(let index=0;index<paths.length;index+=4){
  result.resources.push(...await Promise.all(paths.slice(index,index+4).map(async file=>{
   const headers=path.join(output,file+'.headers.txt');
   const {stdout}=await exec('curl.exe',['--fail','--retry','1','--connect-timeout','10','--max-time','45','-sS','-D',headers,origin+'/'+(file==='index.html'?'':file)+'?verify='+Date.now()],{encoding:'buffer',maxBuffer:2*1024*1024});
   if(hash(stdout)!==hash(await fs.readFile(path.join('public',file))))throw Error('Source mismatch: '+file);
   if(!/cache-control:\s*no-cache/i.test(await fs.readFile(headers,'utf8')))throw Error('Cache policy: '+file);
   return {file,sha256:hash(stdout),noCache:true};
  })));
 }
 const {stdout}=await exec('curl.exe',['--fail','--retry','1','--connect-timeout','10','--max-time','45','-sS',origin+'/api/health']);
 result.health=JSON.parse(stdout);
 if(result.health.teamKnowledgeDatabase!=='ready'||result.health.knowledgeFiles!=='bound')throw Error('Knowledge storage bindings are not ready');
 result.passed=true;
}catch(error){result.error=error.message;process.exitCode=1;}
await fs.writeFile(path.join(output,'release-verification.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({passed:result.passed,resources:result.resources.length,health:result.health,error:result.error},null,2));
