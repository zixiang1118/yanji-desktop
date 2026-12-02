import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { blockId, thesisModelText, thesisParagraph, thesisTableData } from '../public/thesis-document.js';
import { insertThesisExperimentObjects, prepareThesisExperimentArtifacts, readStoredThesisExperiment, thesisExperimentFallbackArtifacts } from '../public/thesis-experiments.js';

const sha256 = 'a'.repeat(64);
const artifact = (id,name) => ({ id,name,hash:sha256,receipt:`receipt-${id}` });
const run = (id,artifacts,exitCode = 0) => ({ id,command:'python run.py',cwd:'D:/project',exitCode,artifacts });
const bytes = value => new TextEncoder().encode(value);

test('signed CSV and TSV output preserves original bytes, source names and result rows',async()=>{
  const csv = artifact('csv','测量.csv');
  const tsv = artifact('tsv','分组.tsv');
  const outputs = new Map([
    [csv.receipt,'组别,数值\n甲,003\n乙,4\n'],
    [tsv.receipt,'组别\t数值\n丙\t-1\n丁\t5\n']
  ]);
  const result = await prepareThesisExperimentArtifacts([run('run-1',[csv,tsv])],{
    readArtifact:async ({name,receipt})=>({ name,bytes:bytes(outputs.get(receipt)) })
  });
  assert.deepEqual(result.provenance,[{ id:'run-1',command:'python run.py',cwd:'D:/project',exitCode:0,artifactIds:['csv','tsv'] }]);
  assert.deepEqual(result.data.map(item=>[item.kind,item.originalName,item.rowCount,item.sha256]),[
    ['data','测量.csv',2,sha256],['data','分组.tsv',2,sha256]
  ]);
  assert.equal(result.failures.length,0);
  for (const [index,{material,upload}] of result.attachments.entries()) {
    assert.equal(material.id,upload.id);
    assert.equal(upload.id,result.data[index].materialId);
    assert.equal(material.type,'csv');
    assert.equal(upload.blob.name,result.data[index].originalName);
    assert.deepEqual(material.dataset.columns,['组别','数值']);
    assert.equal(await upload.blob.text(),[...outputs.values()][index]);
  }
  assert.match(result.grounding,/分组.tsv/);
  assert.doesNotMatch(result.grounding,/python run.py|D:\/project|receipt-csv/u);

  const visual = await thesisExperimentFallbackArtifacts(result);
  assert.equal(visual.images.length,0);
  assert.equal(visual.failures.length,0);
  assert.deepEqual(visual.tables.map(table=>thesisTableData(table).rows.map(row=>row.数值)),[['003','4'],['-1','5']]);
  assert.deepEqual(visual.charts.map(({attrs})=>[attrs.chartType,attrs.x,attrs.y,attrs.datasetId]),result.data.map(({materialId})=>[
    'bar','组别','数值',materialId
  ]));
  assert.match(visual.charts[1].attrs.caption,/来源：分组.tsv/u);
});

test('only successful verified outputs with actual values can ground a results edit',async()=>{
  const read = [];
  const results = await prepareThesisExperimentArtifacts([
    run('bad-run',[artifact('failed','失败.csv')],1),
    run('good-run',[artifact('bad-receipt','改名.csv'),artifact('empty-data','空.csv'),artifact('ignored','报告.md')])
  ],{readArtifact:async ({id,name})=>{
    read.push(id);
    if (id === 'bad-receipt') return { name:'其它.csv',bytes:bytes('组别,数值\n甲,3') };
    return { name,bytes:bytes('组别,数值\n,\n,\n') };
  }});
  assert.deepEqual(read,['bad-receipt','empty-data']);
  assert.deepEqual(results.failures.map(item=>item.name),['改名.csv','空.csv']);
  assert.deepEqual(results.attachments,[]);
  assert.deepEqual(results.data,[]);
  assert.equal(results.grounding,'');
});

test('an independent HTML demo is retained across reopen as a demo instead of a data row or measured result',async()=>{
  const source='<!doctype html><html lang="zh"><head><title>演示</title></head><body><details><summary>显示来源</summary>已知资料</details></body></html>';
  const signed={...artifact('demo','界面演示.html'),hash:createHash('sha256').update(source).digest('hex')};
  const result=await prepareThesisExperimentArtifacts([run('run-demo',[signed,artifact('invalid','错误.html')])],{
    readArtifact:async a=>({name:a.name,bytes:bytes(a.id==='demo'?source:'这不是 HTML 文件')})
  });
  assert.deepEqual(result.data,[]);assert.deepEqual(result.images,[]);assert.equal(result.demos.length,1);
  const [{material,upload}]=result.attachments;
  assert.equal(material.evidence,'本机生成的界面演示');assert.equal(material.type,'html');
  assert.equal(await upload.blob.text(),source);assert.equal(upload.blob.type,'application/octet-stream');
  assert.deepEqual(result.provenance[0].artifactIds,['demo']);assert.equal(result.failures[0].name,'错误.html');
  assert.deepEqual(await thesisExperimentFallbackArtifacts(result),{tables:[],charts:[],images:[],failures:[]});
  const stored=await readStoredThesisExperiment({materials:[material]},{materialIds:[material.id]},{readFile:async()=>upload.blob});
  assert.deepEqual(stored.demos,result.demos);assert.deepEqual(stored.data,[]);
});

test('a verified result image retains its bytes and is preferred to a generated chart',async t=>{
  const png = Uint8Array.from([137,80,78,71,13,10,26,10]);
  const originalBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async file=>{
    assert.equal(file.type,'image/png');
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()),png);
    return { close() {} };
  };
  t.after(()=>{
    if (originalBitmap) globalThis.createImageBitmap = originalBitmap;
    else delete globalThis.createImageBitmap;
  });
  const output = await prepareThesisExperimentArtifacts([run('data-run',[artifact('csv','结果.csv')]),run('plot-run',[artifact('image','结果.png')])],{
    readArtifact:async ({id,name})=>({ name,bytes:id === 'image' ? png : bytes('组别,数值\n甲,10\n乙,20') })
  });
  const visual = await thesisExperimentFallbackArtifacts(output);
  assert.equal(output.data.length,1);
  assert.equal(output.images[0].runId,'plot-run');
  assert.equal(visual.tables.length,1);
  assert.equal(visual.charts.length,0);
  assert.equal(visual.images[0].attrs.assetId,output.images[0].materialId);
  assert.match(visual.images[0].attrs.caption,/来源：结果.png/u);
  assert.deepEqual(new Uint8Array(await output.attachments[1].upload.blob.arrayBuffer()),png);
});

test('reopening a stored experiment validates data integrity and recreates stable object IDs',async()=>{
  const raw = '组别,数值\n甲,10\n乙,20';
  const source = { ...artifact('data','留存.csv'), hash:createHash('sha256').update(raw).digest('hex') };
  const prepared = await prepareThesisExperimentArtifacts([run('run',[source])],{
    readArtifact:async ({name})=>({ name,bytes:bytes(raw) })
  });
  const [{material,upload}] = prepared.attachments;
  const paper = { materials:[material] };
  const checkpoint = { materialIds:[material.id,material.id],provenance:prepared.provenance };
  const restored = await readStoredThesisExperiment(paper,checkpoint,{readFile:async()=>upload.blob});
  assert.deepEqual(restored.artifacts,prepared.artifacts);
  assert.equal(restored.grounding,prepared.grounding);
  const original = await thesisExperimentFallbackArtifacts(prepared);
  const recovered = await thesisExperimentFallbackArtifacts(restored);
  assert.deepEqual(recovered.tables.map(blockId),original.tables.map(blockId));
  assert.deepEqual(recovered.tables.map(thesisTableData),original.tables.map(thesisTableData));
  assert.deepEqual(recovered.charts,original.charts);

  const changed = await readStoredThesisExperiment(paper,checkpoint,{readFile:async()=>new Blob([raw.replace('20','21')])});
  assert.deepEqual(changed.data,[]);
  assert.match(changed.failures[0].reason,/回执不一致/u);
});

test('draft experiment placement adds source citations and crossrefs once, with simulation labels',async()=>{
  const prepared = await prepareThesisExperimentArtifacts([run('run',[artifact('csv','输出.csv')])],{
    readArtifact:async ({name})=>({ name,bytes:bytes('组别,数值\n甲,10\n乙,20') })
  });
  const {tables,charts} = await thesisExperimentFallbackArtifacts(prepared);
  const objects = [...tables,...charts];
  const doc = { type:'doc',content:[thesisParagraph('正文','anchor') ] };
  const options = { simulation:true,sourceIds:['data-citation','data-citation'] };
  const updated = insertThesisExperimentObjects(doc,'anchor',objects,options);
  assert.equal(updated.content.length,4);
  assert.equal(thesisModelText(updated.content[1]),`本次仿真运行使用公开数据集[[cite:data-citation]]，输出见[[ref:${blockId(tables[0])}]]、[[ref:${blockId(charts[0])}]]。`);
  assert.ok(updated.content.slice(2).every(({attrs})=>attrs.caption.startsWith('仿真 · ') && attrs.caption.endsWith('（来源：输出.csv）')));
  assert.equal(insertThesisExperimentObjects(updated,'anchor',objects,options),updated);

  const authored = { type:'doc',content:[doc.content[0],
    { ...tables[0],attrs:{ ...tables[0].attrs,thesisId:'authored-table',caption:'既有数据表（来源：输出.csv）' } },
    { ...charts[0],attrs:{ ...charts[0].attrs,thesisId:'authored-chart' } }
  ] };
  assert.equal(insertThesisExperimentObjects(authored,'anchor',objects),authored);
  const cited = insertThesisExperimentObjects(authored,'anchor',objects,options);
  assert.equal(cited.content.length,4);
  assert.match(thesisModelText(cited.content[1]),/\[\[cite:data-citation\]\].*\[\[ref:authored-table\]\].*\[\[ref:authored-chart\]\]/u);
  assert.equal(insertThesisExperimentObjects(cited,'anchor',objects,options),cited);
});
