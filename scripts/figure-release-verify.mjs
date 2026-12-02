import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile),before=process.argv.includes('--before');
const origin='https://yanji-research.yanji-research-20261025.workers.dev';
const output=path.resolve('../../outputs/figure-upgrade-20261031');
const baseline=path.join(output,'baseline/public');
const changed=['app.js','figure-workbench.js','figure-workflow.js','figure-output.js','figure-editor.js','figure-workbench.css'];
const paths=before?changed:[...changed,'figure-gallery.js','figure-gallery-data.js','figure-reference-style.js','figure-pptx.js','third-party-notices.txt',...(await fs.readdir('public/figure-gallery')).map(p=>'figure-gallery/'+p),...(await fs.readdir('public/vendor/figureforge-340fd10')).map(p=>'vendor/figureforge-340fd10/'+p)];
const hash=b=>createHash('sha256').update(b).digest('hex');
const checks=[];
async function download(url){const {stdout}=await exec('curl.exe',['--fail','--retry','1','--max-time','25','-sS',url],{encoding:'buffer',maxBuffer:4*1024*1024});return stdout;}
for(let i=0;i<paths.length;i+=5){await Promise.all(paths.slice(i,i+5).map(async p=>{const actual=hash(await download(origin+'/'+p)),expected=hash(await fs.readFile(path.join(before?baseline:'public',p)));if(actual!==expected)throw Error('Content mismatch: '+p);checks.push({path:p,sha256:actual});}));}
if(!before){const health=JSON.parse((await download(origin+'/api/health')).toString());if(health.literatureDatabase!=='ready')throw Error('Production D1 not ready');checks.push({health:'ready'});const html=(await download(origin+'/')).toString();if(!html.includes('研迹'))throw Error('Production home unavailable');}
await fs.writeFile(path.join(output,before?'production-baseline.json':'production-release.json'),JSON.stringify({origin,verifiedAt:new Date().toISOString(),checks},null,2));
console.log(`${before?'BASELINE':'RELEASE'} VERIFIED: ${paths.length} assets${before?'':', home and D1 health'}`);
