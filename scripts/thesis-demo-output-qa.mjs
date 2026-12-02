import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createCommandTools } from '../desktop/command-tools.cjs';
import { WorkspaceArtifacts } from '../desktop/workspace-artifacts.cjs';
import { createFileService } from '../desktop/files.cjs';

// Exercise the same restricted script runner, native receipt reader, renderer
// import, and download as a thesis run, then interact with the resulting file.
const root=await mkdtemp(path.join(tmpdir(),'yanji-demo-test-'));
const project=path.join(root,'project'),state=path.join(root,'state');
await mkdir(project);
const service=await createFileService({root:project,stateDir:state});
const command=createCommandTools({baseDir:project});
let browser;
try{
  const leaf='界面演示.html';
  const table='题目,来源数\nReAct,1\n';
  const html='<!doctype html><html lang="zh"><head><title>查看输入</title></head><body><button id="open">查看来源</button><output id="result"></output><script>document.querySelector("button").onclick=()=>document.querySelector("output").textContent="ReAct"</script></body></html>';
  const source=[
    "import {writeFileSync,readFileSync} from 'node:fs';",
    "const input=readFileSync('原始资料.csv','utf8');",
    "if(!input.includes('ReAct'))throw Error('未找到输入');",
    `writeFileSync(${JSON.stringify(leaf)},${JSON.stringify(html)});`,
    "writeFileSync('回读.csv',input);",
  ].join('\n');
  await writeFile(path.join(project,'原始资料.csv'),table);
  const edit=await service.prepare({kind:'put',path:'demo.mjs',content:source},true);
  await service.apply({id:edit.id,artifactProject:'qa:paper'});
  const outputs=new WorkspaceArtifacts(state,[]);
  const watched=await outputs.watch(project,[leaf,'回读.csv']);
  const run=await command.run('command_run',{task:'script',path:'demo.mjs'},{
    signal:new AbortController().signal,granted:true,fullAccess:true,projectScoped:true,fullComputerAccess:true,
  });
  assert.equal(run.exitCode,0,run.stderr);
  const signed=[];
  for(const [file,stamp] of watched){
    const receipt=await outputs.record('qa','qa:paper',project,file,stamp,undefined,false,{experiment:true});
    const data=await outputs.readExperiment(receipt,'qa',project);
    signed.push({receipt,bytes:Array.from(data.bytes)});
  }
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({acceptDownloads:true});
  await page.route('http://127.0.0.1:18768/**',async route=>{
    const name=new URL(route.request().url()).pathname.slice(1);
    if(!name)return route.fulfill({contentType:'text/html',body:'<!doctype html><title>实验文件回读</title>'});
    const file=path.resolve('public',name);
    assert.ok(file.startsWith(path.resolve('public')+path.sep));
    await route.fulfill({contentType:'text/javascript',body:await readFile(file)});
  });
  await page.goto('http://127.0.0.1:18768/');
  const download=page.waitForEvent('download');
  const checked=await page.evaluate(async input=>{
    const {prepareThesisExperimentArtifacts,downloadThesisExperimentDemo,thesisExperimentFallbackArtifacts}=await import('/thesis-experiments.js');
    const records=[{id:'run',exitCode:0,command:'node demo.mjs',artifacts:input.map(item=>item.receipt)}];
    const result=await prepareThesisExperimentArtifacts(records,{readArtifact:async receipt=>({
      name:receipt.name,bytes:new Uint8Array(input.find(item=>item.receipt.id===receipt.id).bytes)})});
    const viz=await thesisExperimentFallbackArtifacts(result);
    const demo=result.attachments.find(item=>item.material.type==='html');
    await downloadThesisExperimentDemo(demo.material,{readFile:async()=>demo.upload.blob});
    return {demos:result.demos.length,data:result.data.length,tables:viz.tables.length,failures:result.failures};
  },signed);
  assert.deepEqual(checked,{demos:1,data:1,tables:1,failures:[]});
  const downloaded=await download;
  assert.equal(downloaded.suggestedFilename(),leaf);
  const saved=path.join(root,leaf);
  await downloaded.saveAs(saved);
  assert.equal(await readFile(saved,'utf8'),html);
  await page.goto(pathToFileURL(saved).href);
  await page.getByRole('button',{name:'查看来源'}).click();
  assert.equal(await page.locator('output').textContent(),'ReAct');
  console.log('PASS saved JavaScript execution, signed HTML + CSV receipts, independent demo download, real Chromium click and data-table preservation.');
}finally{
  await browser?.close();
  await command.dispose();await service.dispose?.();
  await rm(root,{force:true,recursive:true,maxRetries:5});
}
