import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile),before=process.argv.includes('--before');
const output=path.resolve('../../outputs/figureforge-integration-20261031'),origin='https://yanji-research.yanji-research-20261025.workers.dev';
const paths=before?['app.js','index.html','figure-pptx.js','figure-output.js','figure-editor.js','model-client.js']:JSON.parse(await fs.readFile(path.join(output,'release-files.json'),'utf8'));
const checks=[],tag=String(Date.now()),report={origin,verifiedAt:new Date().toISOString(),checks};
const hash=b=>createHash('sha256').update(b).digest('hex');
async function download(p){const {stdout}=await exec('curl.exe',['--fail','--retry','1','--connect-timeout','8','--max-time','25','-sS',origin+p+(p.includes('?')?'&':'?')+'verify='+tag],{encoding:'buffer',maxBuffer:4*1024*1024});return stdout;}
try{
  for(let i=0;i<paths.length;i+=4){await Promise.all(paths.slice(i,i+4).map(async p=>{const actual=hash(await download(p==='index.html'?'/':'/'+p)),expected=hash(await fs.readFile(path.join('public',p)));if(actual!==expected)throw Error('Content mismatch: '+p);checks.push({path:p,sha256:actual});}));console.log(`Verified ${checks.length}/${paths.length} resources`);}
  if(!before){const health=JSON.parse((await download('/api/health')).toString());if(health.literatureDatabase!=='ready')throw Error('D1 not ready');report.health='ready';if(!(await download('/')).toString().includes('研迹'))throw Error('Home not available');report.home='passed';}
  report.passed=true;
}catch(error){report.passed=false;report.error=error.message;process.exitCode=1;console.error(error.message);}
await fs.writeFile(path.join(output,before?'production-baseline.json':'production-release.json'),JSON.stringify(report,null,2));
console.log(`${before?'BASELINE':'RELEASE'} ${report.passed?'PASSED':'INCOMPLETE'}`);
