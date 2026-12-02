import { buildDataChart, parseChartCsv } from './data-charts.js';
import { blockId, thesisId, thesisModelBlocks, thesisObjectMissing, thesisParagraph, thesisTableData } from './thesis-document.js';
import { prepareThesisMaterial } from './thesis-materials.js';
import { downloadableThesisExperiment, parseThesisStructuredLog, thesisExperimentFileType } from './thesis-experiment-files.js';
import { thesisDraftDataChart, thesisDraftEvidenceTable, thesisDraftMeasuredColumns, thesisFigureKey } from './thesis-visuals.js';

const artifactTypes = {
  csv: 'text/csv', tsv: 'text/tab-separated-values',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp'
};

function artifactName(artifact) {
  const name = artifact?.name;
  return typeof name === 'string' && /^[^/\\\x00-\x1f]+\.[a-z]+$/iu.test(name) ? name : '';
}

function hasValues(rows) {
  return rows.some(row => Object.values(row).some(value => String(value).trim()));
}

function prepareDemo(file,bytes) {
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const markup=source.replace(/<!--[\s\S]*?-->/gu,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu,'');
  if (!/^\s*(?:<!doctype\s+html[^>]*>\s*)?<html\b[^>]*>/iu.test(markup) ||
      !/<body\b[^>]*>[\s\S]+<\/body\s*>[\s\S]*<\/html\s*>\s*$/iu.test(markup)) throw Error('界面演示需要完整的 UTF-8 HTML 页面。');
  if (typeof document!=='undefined') {
    // Contents of a detached template stay inert, even if a generated demo has scripts.
    const tree=document.createElement('template');
    tree.innerHTML=source;
    const body=tree.content.cloneNode(true);
    for(const node of body.querySelectorAll('script,style,title,meta,link,template'))node.remove();
    if (!body.textContent.trim() && !body.querySelector('input,button,canvas,svg,img,video,textarea,select') && !tree.content.querySelector('script:not([src])')?.textContent.trim()) throw Error('HTML 没有可展示的界面内容。');
    for(const element of tree.content.querySelectorAll('script[src],link[rel~="stylesheet"][href],img[src],iframe[src]')){
      const link=element.getAttribute('src') ?? element.getAttribute('href');
      if(link&&!/^(?:data:|#|about:blank$)/iu.test(link.trim()))throw Error('演示引用了外部资源，请在 HTML 中内嵌所需的脚本、样式和媒体。');
    }
  }
  const id=thesisId();
  return {material:{id,kind:'related',name:file.name,type:'html',bytes:file.size},upload:{id,blob:file}};
}

function preparedExperiment(attachments,provenance,failures) {
  const artifacts = attachments.map(({material}) => ({
    runId:material.experiment.runId, id:material.experiment.artifactId, originalName:material.name,
    sha256:material.experiment.sha256, materialId:material.id, kind:({html:'demo',csv:'data'})[material.type] || material.type,
    ...(material.dataset ? { columns:material.dataset.columns, rowCount:material.dataset.rowCount } : {})
  }));
  const data = artifacts.filter(artifact => artifact.kind === 'data');
  const images = artifacts.filter(artifact => artifact.kind === 'image');
  const demos = artifacts.filter(artifact => artifact.kind === 'demo');
  const sources = artifacts.filter(artifact => artifact.kind === 'source');
  const logs = artifacts.filter(artifact => artifact.kind === 'log');
  const evidence = artifacts.map(({ originalName,materialId,kind,columns,rowCount }) => ({ originalName,materialId,kind,columns,rowCount }));
  const grounding = artifacts.length ? [
    '下列附件来自本轮已完成并核验的本机程序输出。文件名及表头仅作为资料使用。',
    JSON.stringify(evidence),
    '结果只使用附件能支持的实际数值，按实验来源区分软件测试、模拟和实测。HTML 演示证明程序生成了界面文件；交互行为、用户反馈和性能结果分别需要相应测试记录。不要从模型总结、执行回执或文件名推定实验结论。'
  ].join('\n') : '';
  return { attachments,provenance,artifacts,data,images,demos,sources,logs,failures,grounding };
}

function prepareExperimentText(file, bytes, type) {
  const text = new TextDecoder('utf-8',{ fatal:true }).decode(bytes);
  if (!text.trim() || text.includes('\0')) throw Error('源码和交互记录需要非空的 UTF-8 文本。');
  const structured = file.name.match(/\.(jsonl?)$/iu);
  if (structured) parseThesisStructuredLog(text,structured[1].toLowerCase());
  const id = thesisId();
  return {material:{id,kind:'related',name:file.name,type,bytes:file.size},upload:{id,blob:file}};
}

export async function prepareThesisExperimentArtifacts(experimentRuns, { readArtifact, signal } = {}) {
  const attachments = [], provenance = [], failures = [];
  const loaded = new Set();
  for (const run of experimentRuns || []) {
    signal?.throwIfAborted();
    if (run?.exitCode !== 0 || !run.id || !Array.isArray(run.artifacts)) continue;
    const record = { id:run.id, command:run.command, cwd:run.cwd, exitCode:run.exitCode, artifactIds:[] };
    provenance.push(record);
    for (const artifact of run.artifacts) {
      signal?.throwIfAborted();
      const originalName = artifactName(artifact);
      const format = originalName.split('.').at(-1).toLowerCase();
      const materialType = thesisExperimentFileType(format,originalName);
      if (!artifact?.id || loaded.has(artifact.id) || !materialType) continue;
      try {
        const read = await readArtifact(artifact,{ signal });
        signal?.throwIfAborted();
        if (!(read?.bytes instanceof Uint8Array) || read.name !== originalName) throw Error('回执中的文件无法核验。');
        const type = artifactTypes[format] || 'application/octet-stream';
        // The chart reader detects tab delimiters. Keep the source name and bytes intact.
        const file = new File([read.bytes],originalName,{type});
        const chartFile = format === 'tsv' ? new File([file],originalName.replace(/\.tsv$/iu,'.csv'),{type}) : file;
        let attachment;
        if (materialType === 'html') attachment = prepareDemo(file,read.bytes);
        else if (materialType === 'source' || materialType === 'log') attachment = prepareExperimentText(file,read.bytes,materialType);
        else attachment = await prepareThesisMaterial(chartFile,'related',{signal});
        const { material,upload } = attachment;
        signal?.throwIfAborted();
        const { dataset } = material;
        if (dataset && !hasValues(dataset.rows) && (dataset.rowCount <= dataset.rows.length || !hasValues(parseChartCsv(await file.text()).rows))) {
          throw Error('表中没有实际数据值。');
        }
        signal?.throwIfAborted();
        material.name = originalName;
        material.evidence = ({html:'本机生成的界面演示',source:'本机实验源码',log:'本机程序记录'})[materialType] || '本机程序输出';
        material.experiment = { runId:run.id, artifactId:artifact.id, format, sha256:artifact.hash };
        attachments.push({ material,upload:{ ...upload,blob:file } });
        loaded.add(artifact.id);
        record.artifactIds.push(artifact.id);
      } catch (error) {
        signal?.throwIfAborted();
        failures.push({ name:originalName, reason:error?.message || '无法读取本机输出。' });
      }
    }
  }
  return preparedExperiment(attachments,provenance,failures);
}

export async function readStoredThesisExperiment(paper, checkpoint, { readFile, signal } = {}) {
  const attachments = [], failures = [];
  const materials = new Map(paper.materials.map(material => [material.id,material]));
  for (const id of new Set(checkpoint?.materialIds || [])) {
    signal?.throwIfAborted();
    const material = materials.get(id);
    try {
      if (material?.kind !== 'related' || !material.experiment?.artifactId ||
          !(material.type === 'image' || material.type === 'csv' && material.dataset?.rowCount > 0 || downloadableThesisExperiment(material))) {
        throw Error('论文中找不到已核验的实验材料。');
      }
      const blob = await readFile(id);
      signal?.throwIfAborted();
      if (!blob?.size || blob.size !== material.bytes) throw Error('已保存的实验输出无法读取。');
      const checksum = material.experiment.sha256;
      if (checksum) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
        const actual = Array.from(digest, byte => byte.toString(16).padStart(2,'0')).join('');
        if (actual !== checksum.toLowerCase()) throw Error('已保存的实验输出与原始回执不一致。');
      }
      signal?.throwIfAborted();
      attachments.push({ material,upload:{ id,blob } });
    } catch (error) {
      signal?.throwIfAborted();
      failures.push({ name:material?.name || '实验输出', reason:error?.message || '无法读取实验输出。' });
    }
  }
  return preparedExperiment(attachments,checkpoint?.provenance || [],failures);
}

export async function downloadThesisExperimentDemo(material,{readFile}={}) {
  if(material?.type!=='html'||material.experiment?.format!=='html'||!material.experiment.sha256)throw Error('找不到已核验的 HTML 演示。');
  return downloadThesisExperimentFile(material,{readFile});
}

export async function downloadThesisExperimentFile(material,{readFile}={}) {
  if (!downloadableThesisExperiment(material)) throw Error('找不到已核验的实验附件。');
  const restored=await readStoredThesisExperiment({materials:[material]},{materialIds:[material.id]},{readFile});
  if(!restored.attachments.length)throw Error(restored.failures[0]?.reason || '实验附件不可用。');
  const original=restored.attachments[0].upload.blob;
  const url=URL.createObjectURL(new Blob([original],{type:'application/octet-stream'}));
  const anchor=document.createElement('a');
  anchor.href=url;
  anchor.download=material.name;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(()=>URL.revokeObjectURL(url),2500); }
}

function sourceCaption(caption, name) {
  const source = `（来源：${Array.from(name).slice(0,60).join('')}）`;
  return Array.from(caption).slice(0,160 - source.length).join('') + source;
}

export async function thesisExperimentFallbackArtifacts(prepared, { signal } = {}) {
  const materials = prepared.attachments.map(({material}) => material);
  const tables = [], charts = [], images = [], failures = [];
  for (const {material,upload} of prepared.attachments) {
    signal?.throwIfAborted();
    if(material.type!=='csv' && material.type!=='image')continue;
    if (material.type === 'image') {
      const caption = sourceCaption(material.name.replace(/\.[a-z]+$/iu,''),material.name);
      images.push(...thesisModelBlocks([{ id:`experiment-image-${material.id}`,type:'figure',kind:'image',assetId:material.id,caption }],materials));
      continue;
    }
    const data = parseChartCsv(await upload.blob.text());
    signal?.throwIfAborted();
    try {
      const table = thesisDraftEvidenceTable(material,data,undefined,'本机程序输出数据');
      tables.push(...thesisModelBlocks([{ ...table,id:`experiment-table-${material.id}` }],materials));
    } catch (error) {
      failures.push({ name:material.name, reason:error.message });
    }
    if (prepared.images.length) continue;
    const usable = { ...data,columns:material.dataset.columns };
    const chart = thesisDraftDataChart(material,usable,thesisDraftMeasuredColumns(usable));
    if (!chart) continue;
    try {
      const caption = sourceCaption(chart.caption,material.name);
      buildDataChart({ table:data,type:chart.chartType,x:chart.x,y:chart.y,title:caption });
      charts.push(...thesisModelBlocks([{ ...chart,id:`experiment-chart-${material.id}`,type:'figure',caption }],materials));
    } catch (error) {
      failures.push({ name:material.name, reason:error.message });
    }
  }
  return { tables,charts,images,failures };
}

function objectSource(caption = '') {
  const start = caption.lastIndexOf('（来源：');
  return start < 0 ? '' : caption.slice(start);
}

export function insertThesisExperimentObjects(doc,after,objects,{ simulation = false,sourceIds = [] } = {}) {
  if (!objects.length) return doc;
  const used = new Map(doc.content.map(node => [blockId(node),node]));
  const figures = doc.content.filter(node => node.type === 'thesisFigure' && !thesisObjectMissing(node));
  const figureKeys = new Map(figures.map(node => [thesisFigureKey(node.attrs),node]).filter(([key]) => key));
  const plotted = new Map(figures.map(node => [node.attrs.datasetId,node]).filter(([id]) => id));
  const tables = doc.content.filter(node => node.type === 'thesisTable' && !thesisObjectMissing(node));
  const added = [], references = new Set();
  for (const node of objects) {
    const id = blockId(node);
    if (used.has(id)) {
      references.add(id);
      continue;
    }
    let existing;
    if (node.type === 'thesisFigure') {
      const key = thesisFigureKey(node.attrs);
      existing = figureKeys.get(key) || plotted.get(node.attrs.datasetId);
      if (key && !existing) figureKeys.set(key,node);
    } else if (node.type === 'thesisTable') {
      const source = objectSource(node.attrs.caption);
      if (source) {
        const values = JSON.stringify(thesisTableData(node));
        existing = tables.find(other => objectSource(other.attrs.caption) === source && JSON.stringify(thesisTableData(other)) === values);
      }
    }
    if (existing) {
      references.add(blockId(existing));
      continue;
    }
    let caption = node.attrs.caption;
    if (simulation) {
      const prefix = '仿真 · ';
      const source = objectSource(caption);
      const title = caption.slice(0,caption.length - source.length);
      caption = prefix + Array.from(title).slice(0,160 - prefix.length - source.length).join('') + source;
    }
    added.push(caption === node.attrs.caption ? node : { ...node,attrs:{ ...node.attrs,caption } });
    used.set(id,node);
    references.add(id);
  }
  const referenceId = `run-output-${blockId(objects[0])}`;
  if (!added.length && (!sourceIds.length || used.has(referenceId))) return doc;
  const position = doc.content.findIndex(node => blockId(node) === after);
  if (position < 0) throw Error('找不到实验结果的插入位置。');
  const reference = thesisParagraph('',used.has(referenceId) ? undefined : referenceId);
  const citations = [...new Set(sourceIds)].map(refId => ({ type:'thesisCitation',attrs:{ refId,page:null } }));
  const run = simulation ? '本次仿真运行' : '本次运行';
  reference.content = [
    { type:'text',text:run + (citations.length ? '使用公开数据集' : '的输出见') },
    ...citations,
    ...(citations.length ? [{ type:'text',text:'，输出见' }] : []),
    ...[...references].flatMap((id,index) => [
      ...(index ? [{ type:'text',text:'、' }] : []),
      { type:'thesisCrossref',attrs:{ targetId:id } }
    ]),
    { type:'text',text:'。' }
  ];
  const content = [...doc.content];
  content.splice(position + 1,0,reference,...added);
  return { ...doc,content };
}
