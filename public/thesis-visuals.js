import { buildDataChart, chartNumber, DATA_CHART_LIMITS, parseChartCsv } from './data-charts.js';
import { blockId, thesisHasFigure, thesisModelBlocks, thesisModelText, thesisObjectCaption, thesisObjectMissing, thesisPendingBlockKey, thesisTableData, thesisTableHasData, thesisTaskKey } from './thesis-document.js';
import { thesisFigureMedia } from './thesis-materials.js';

export function thesisReferenceFigureCandidates(materials) {
  const found = new Map();
  for (const source of materials) {
    if (source.kind !== 'reference' || !Array.isArray(source.referenceFigures)) continue;
    for (const figure of source.referenceFigures) {
      if (!figure || !/^PMC[1-9]\d{0,9}$/.test(figure.pmcid) || !/^[\w.-]{1,80}$/.test(figure.id) ||
          !figure.label || !figure.caption || !/^https:\/\/creativecommons\.org\/(?:licenses\/by|publicdomain\/zero)\/\d\.\d\/$/.test(figure.licenseUrl)) continue;
      const key = figure.pmcid + '-' + figure.id;
      if (!found.has(key)) found.set(key,{source,figure});
    }
  }
  return found;
}

export async function readThesisReferenceFigure({source,figure}, fetchImpl, signal) {
  const query = new URLSearchParams({provider:'pmc',id:figure.pmcid,format:'figure',file:figure.filename});
  if (figure.version) query.set('version',figure.version);
  const response = await fetchImpl('/api/literature/fulltext?' + query,{signal,credentials:'same-origin'});
  if (!response.ok || !/^image\/(png|jpeg)\b/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    throw Error('无法读取文献原图。');
  }
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  bitmap.close();
  const authors = source.bibliography?.authors || [];
  const author = authors.length > 2 ? authors[0] + ' 等' : authors.join('、') || source.name;
  const license = figure.licenseUrl.includes('/licenses/by/') ? 'CC BY' : 'CC0';
  const origin = `https://pmc.ncbi.nlm.nih.gov/articles/${figure.pmcid}/#${figure.id}`;
  const sourceCredit = `原图来源：${[author,source.bibliography?.year,figure.label].filter(Boolean).join('，')}（${origin}）。许可：${license} ${figure.licenseUrl.split('/').at(-2)}（${figure.licenseUrl}）。`;
  return {blob,sourceCredit};
}

export async function verifyThesisFigureChanges(paper, doc, readFile) {
  const originals = new Map(paper.doc.content.map(node => [blockId(node),node]));
  const live = new Map(doc.content.map(node => [blockId(node),node]));
  for (const node of doc.content) {
    if (node.type !== 'thesisFigure' || !thesisHasFigure(node.attrs)) continue;
    const previous = originals.get(blockId(node));
    const { tableId } = node.attrs;
    if (node === previous && (!tableId || originals.get(tableId) === live.get(tableId))) continue;
    try {
      if (!await thesisFigureMedia(node.attrs,{ ...paper, doc },readFile)) throw Error('缺少可以绘制的材料。');
    } catch (error) {
      throw Error('「' + (node.attrs.caption || '插图') + '」无法按当前资料成图。' + error.message);
    }
  }
}

export function thesisFigureKey(attrs) {
  if (attrs.kind === 'image' && attrs.sourceFigureId) return 'reference:' + attrs.sourceFigureId;
  if (attrs.kind === 'chart' && (attrs.datasetId || attrs.tableId)) return ['chart',attrs.datasetId || attrs.tableId,attrs.x,attrs.y,attrs.chartType].join('\u001f');
  if (attrs.kind === 'image' && attrs.assetId) return 'image:' + attrs.assetId;
  const diagram = attrs.diagram;
  if (!diagram || attrs.svg) return '';
  const labels = diagram.nodes.map(label => label.normalize('NFKC').replace(/\s+/gu,'').toLowerCase());
  const edges = diagram.edges.map(([from,to]) => [labels[from],labels[to]].join('\u001f')).sort();
  const groups = (diagram.groups || []).map(group => [group.label,...group.nodes.map(index => labels[index]).sort()]).sort();
  const family = ['layered','radial','cycle'].includes(diagram.layout) ? diagram.layout : 'flow';
  return JSON.stringify([family,labels.toSorted(),edges,groups]);
}

function redirectThesisObject(node, duplicates) {
  const target = node.type === 'thesisCrossref' ? 'targetId' : node.type === 'thesisFigure' ? 'tableId' : '';
  const replacement = target && duplicates.get(node.attrs?.[target]);
  const attrs = replacement ? { ...node.attrs, [target]:replacement } : node.attrs;
  const content = node.content?.map(child => redirectThesisObject(child,duplicates));
  if (attrs === node.attrs && !content?.some((child,index) => child !== node.content[index])) return node;
  return { ...node, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) };
}

function evidenceObjectKey(node) {
  const caption = thesisObjectCaption(node.attrs?.caption).normalize('NFKC').replace(/\s+/gu,' ');
  if (!caption || thesisObjectMissing(node)) return '';
  if (node.type === 'thesisFigure') {
    const key = thesisFigureKey(node.attrs);
    return key ? JSON.stringify(['figure',caption,key,node.attrs.xLabel || '',node.attrs.yLabel || '']) : '';
  }
  if ((node.type === 'thesisTable' || node.type === 'table') && thesisTableHasData(node)) {
    const table = node.type === 'table' ? node : node.content[0];
    const rows = table.content.map(row => row.content.map(cell =>
      [cell.type,cell.attrs?.rowspan || 1,cell.attrs?.colspan || 1,thesisModelText(cell).trim()]));
    return JSON.stringify(['table',caption,rows]);
  }
  return '';
}

export function compactThesisEvidenceArtifacts(doc, original, chapters) {
  const scope = new Set(chapters), previous = new Set(original.content.map(blockId));
  const groups = new Map(), duplicates = new Map(), changed = new Set();
  let section, root, level = 1;
  for (const node of doc.content) {
    const id = blockId(node);
    if (node.type === 'heading') {
      section = id;
      level = Number(node.attrs?.level) || 1;
      if (level === 1 || !root) root = id;
      continue;
    }
    if (!id || !section || !['thesisFigure','thesisTable','table'].includes(node.type)) continue;
    const key = evidenceObjectKey(node);
    if (!key) continue;
    const groupKey = JSON.stringify([root,key]);
    if (!groups.has(groupKey)) groups.set(groupKey,[]);
    groups.get(groupKey).push({ id,level,scoped:scope.has(section),existing:previous.has(id) });
  }
  for (const group of groups.values()) {
    if (group.length < 2 || !group.some(item => item.scoped)) continue;
    const [keep,...copies] = group.toSorted((a,b) =>
      Number(b.existing) - Number(a.existing) || Number(b.scoped) - Number(a.scoped) || b.level - a.level);
    changed.add(keep.id);
    for (const copy of copies) {
      duplicates.set(copy.id,keep.id);
      changed.add(copy.id);
    }
  }
  if (!duplicates.size) return { doc, changedIds:[] };
  const content = doc.content.filter(node => !duplicates.has(blockId(node))).map(node => {
    const updated = redirectThesisObject(node,duplicates);
    if (updated !== node) changed.add(blockId(node));
    return updated;
  });
  return { doc:{ ...doc,content }, changedIds:[...changed].filter(Boolean) };
}

export function compactThesisDraftBlocks(blocks, existing, openTasks) {
  const figures = new Map(), duplicates = new Map();
  const tasks = new Set(openTasks.map(thesisTaskKey));
  const keepFigure = node => {
    const key = thesisFigureKey(node.attrs);
    if (!key) return true;
    if (figures.has(key)) {
      if (blockId(node) !== figures.get(key)) duplicates.set(blockId(node),figures.get(key));
      return false;
    }
    figures.set(key,blockId(node));
    return true;
  };
  for (const node of existing) if (node.type === 'thesisFigure') keepFigure(node);
  const filtered = blocks.filter(node => {
    if (node.type === 'thesisFigure') return keepFigure(node);
    const key = thesisPendingBlockKey(node);
    if (!key) return true;
    if (tasks.has(key)) return false;
    tasks.add(key);
    return true;
  });
  if (!duplicates.size) return filtered;
  return filtered.map(node => redirectThesisObject(node,duplicates));
}

function measuredComparison(material) {
  const table = material?.dataset;
  if (material?.kind !== 'related' || material.type !== 'csv' || !table?.columns?.length ||
      table.rowCount < 2 || table.rowCount > DATA_CHART_LIMITS.bars || table.rows?.length !== table.rowCount) return null;
  const categories = [], measures = [];
  for (const column of table.columns) {
    const values = table.rows.map(row => String(row[column] ?? '').trim());
    if (values.some(value => !value)) continue;
    const numbers = values.map(chartNumber);
    if (numbers.every(number => number !== null) && new Set(numbers).size > 1) measures.push(column);
    if (numbers.every(number => number === null) && new Set(values).size === values.length &&
        values.every(value => value.length <= 28)) categories.push(column);
  }
  const rates = measures.filter(column => column.normalize('NFKC').includes('%'));
  const metrics = rates.length === 1 ? rates : measures;
  if (categories.length !== 1 || metrics.length !== 1) return null;
  return { type:'figure', kind:'chart', chartType:'bar', datasetId:material.id, x:categories[0], y:metrics[0],
    caption:categories[0] + '的' + metrics[0] + '对比' };
}

export function thesisEvidenceChart(materials, sourceIds, existing) {
  const plotted = new Set(existing.filter(node => node.type === 'thesisFigure').map(node => node.attrs.datasetId).filter(Boolean));
  const candidates = materials.filter(source => sourceIds.includes(source.id) && !plotted.has(source.id)).map(measuredComparison).filter(Boolean);
  if (candidates.length !== 1) return null;
  const chart = candidates[0];
  try {
    buildDataChart({ table:materials.find(source => source.id === chart.datasetId).dataset, type:chart.chartType, x:chart.x, y:chart.y });
    return thesisModelBlocks([chart],materials)[0];
  } catch { return null; }
}

const tableRowLimit = 150;
const tableColumnLimit = 10;
const visibleValue = value => String(value ?? '').trim().slice(0,1200);
const resultAxis = /时间|日期|批次|轮次|序号|编号|步数|迭代|样本号|年度|月份|\b(?:time|date|year|month|batch|trial|step|iteration|index|id)\b/iu;
const percentageUnit = /[%％]|百分比|百分率|percentage|percent/iu;

export function thesisCsvSourceReader(materials, readFile, signal) {
  const sources = new Map(materials.filter(item => item.kind === 'related' && item.type === 'csv').map(item => [item.id,item]));
  const loaded = new Map();
  return {
    sources,
    async read(id) {
      if (!sources.has(id) || !readFile) throw Error('未找到该表或图的原始 CSV 附件。');
      if (!loaded.has(id)) {
        const file = await readFile(id);
        signal?.throwIfAborted();
        if (!file) throw Error('原始 CSV 附件无法读取，请重新上传。');
        loaded.set(id,parseChartCsv(await file.text()));
      }
      return loaded.get(id);
    }
  };
}

export function thesisDraftVisualPolicy(requirements, request) {
  const preferences = [requirements,request].filter(Boolean).join('\n');
  const textOnly = /(?:只|仅)(?:生成|输出|写|要|用|保留|需要|提供)?(?:纯文本|纯文字|文字|正文|文本)(?!\s*(?:和|与|及|加|配|[、+]))|纯(?:文本|文字)(?:稿|输出|版)|\b(?:text[- ]only|only text|plain text only|prose only)\b/iu.test(preferences);
  const tablesOnly = /(?:只|仅)(?:生成|输出|写|保留|需要|提供|要)?(?:(?:文字|正文)(?:和|与|及|加|[、+]))?表格|\b(?:tables? only|only tables?)\b/iu.test(preferences);
  const without = (chinese,english) => new RegExp(
    `(?:不(?:要|用|必|需要|添加|生成|插入|提供|包含|使用)|无需|排除)[^，。；、\\n]{0,10}(?:${chinese})|\\b(?:no|without)\\s+(?:any\\s+)?(?:${english})\\b`,'iu'
  ).test(preferences);
  const both = without('图表|图和表|图与表|图及表','(?:figures?|charts?)\\s+(?:or|and)\\s+tables?');
  const noFigures = without('插图|图片|配图|示意图|绘图|画图|图形|图示|图(?=[，。；、\\n\\s]|$)','figures?|illustrations?|images?');
  const noCharts = without('数据图|统计图|趋势图|柱状图|折线图|散点图|图(?=[，。；、\\n\\s]|$)','figures?|charts?|plots?');
  return {
    figures: !(textOnly || tablesOnly || both || noFigures || /不(?:绘图|画图|配图)/u.test(preferences)),
    charts: !(textOnly || tablesOnly || both || noCharts || /不(?:绘图|画图)/u.test(preferences)),
    tables: !(textOnly || both || without('表格|建表|制表|表(?=[，。；、\\n\\s]|$)','tables?') || /不(?:建表|制表)/u.test(preferences))
  };
}

export function matchingThesisEvidenceTable(nodes, table, columns) {
  return nodes.find(node => {
    if (!['table','thesisTable'].includes(node.type) || thesisObjectMissing(node)) return false;
    const existing = thesisTableData(node);
    if (!existing?.rows.length || existing.rows.length > table.rows.length) return false;
    const comparable = existing.columns.filter(column => (columns || table.columns).includes(column));
    if (comparable.length < (columns?.length || Math.min(2,table.columns.length))) return false;
    return thesisCsvRowsMatch(table,existing,comparable);
  });
}

export function thesisCsvRowsMatch(source, table, columns) {
  const key = row => JSON.stringify(columns.map(column => visibleValue(row[column])));
  const available = new Map();
  for (const row of source.rows) {
    const signature = key(row);
    available.set(signature,(available.get(signature) || 0) + 1);
  }
  return table.rows.length > 0 && table.rows.every(row => {
    const signature = key(row);
    const count = available.get(signature);
    if (!count) return false;
    available.set(signature,count - 1);
    return true;
  });
}

function evidenceTableCaption(caption, source, rowCount, columnCount, totalRows, totalColumns) {
  const scope = [rowCount < totalRows && `前 ${rowCount}/${totalRows} 条`,columnCount < totalColumns && `所选 ${columnCount}/${totalColumns} 列`]
    .filter(Boolean).join('，');
  const provenance = `（来源：${Array.from(source.name || 'CSV 附件').slice(0,60).join('')}${scope ? `，${scope}` : ''}）`;
  return Array.from(caption).slice(0,Math.max(0,160 - provenance.length)).join('') + provenance;
}

export function thesisDraftEvidenceTable(source, table, selectedColumns, caption = '实测数据记录') {
  const columns = selectedColumns || table.columns.slice(0,tableColumnLimit);
  if (!Array.isArray(columns) || !columns.length || columns.length > tableColumnLimit ||
      new Set(columns).size !== columns.length || columns.some(column => !table.columns.includes(column))) {
    throw Error('表格列需使用原 CSV 中的列名，最多选择 10 列。');
  }
  const rows = table.rows.slice(0,tableRowLimit).map(row => columns.map(column => row[column] ?? ''));
  if ([columns,...rows].some(row => row.some(value => String(value).length > 1200))) {
    throw Error('CSV 单元格文字超过文稿表格容量，请先选择合适的列或缩短原始文本。');
  }
  return { type:'table', caption:evidenceTableCaption(caption,source,rows.length,columns.length,table.rows.length,table.columns.length), rows:[columns,...rows] };
}

export function thesisDraftMeasuredColumns(table) {
  return table.columns.filter(column => table.rows.some(row => visibleValue(row[column]) !== '') &&
    table.rows.every(row => visibleValue(row[column]) === '' || chartNumber(row[column]) !== null));
}

export function thesisDraftDataChart(source, table, numeric) {
  if (table.rows.length < 2 || table.rows.length > DATA_CHART_LIMITS.points) return null;
  const axes = numeric.filter(column => resultAxis.test(column));
  const measures = numeric.filter(column => !axes.includes(column));
  const rates = measures.filter(column => percentageUnit.test(column));
  const metrics = rates.length === 1 ? rates : measures;
  const categories = table.columns.filter(column => !numeric.includes(column) && table.rows.length <= DATA_CHART_LIMITS.bars &&
    table.rows.every(row => visibleValue(row[column]).length > 0 && visibleValue(row[column]).length <= 28) &&
    new Set(table.rows.map(row => visibleValue(row[column]))).size === table.rows.length);
  let x, y, chartType;
  if (metrics.length === 1 && axes.length === 1) {
    [x] = axes;
    [y] = metrics;
    chartType = 'line';
  } else if (metrics.length === 1 && categories.length === 1) {
    [x] = categories;
    [y] = metrics;
    chartType = 'bar';
  } else if (table.columns.length === 2 && numeric.length === 2) {
    [x,y] = numeric;
    chartType = 'scatter';
  } else return null;
  if (table.rows.filter(row => visibleValue(row[x]) !== '' && chartNumber(row[y]) !== null &&
      (chartType === 'bar' || chartNumber(row[x]) !== null)).length < 2) return null;
  return { kind:'chart', chartType, datasetId:source.id, x, y, caption:`${y}随${x}的${chartType === 'line' ? '变化' : '分布'}` };
}

