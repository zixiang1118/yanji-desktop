import { parseChartCsv } from './data-charts.js';
import { blockId, thesisDocumentIndex, thesisModelText } from './thesis-document.js';
import { rankChunks } from './knowledge-local-store.js';

const normalize = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const excerptSize = 1600;

export function thesisBlockEntries(doc) {
  let chapter = '';
  return doc.content.map(node => {
    const id = blockId(node);
    if (node.type === 'heading') chapter = id;
    return { id, chapter, node };
  });
}

export function indexedThesisBlocks(paper) {
  const { chapters, objects, bibliographyBlocks } = thesisDocumentIndex(paper.doc,paper.materials);
  return { chapters, objects, bibliographyBlocks, entries:thesisBlockEntries(paper.doc) };
}

export function findThesisAnchors(paper, question) {
  const { entries } = indexedThesisBlocks(paper);
  const scope = new Map(entries.map(entry => [entry.id,entry]));
  const query = question.length > 1400 ? question.slice(0,850) + '\n' + question.slice(-550) : question;
  const documents = entries.filter(entry => ['paragraph','blockquote','bulletList','orderedList','heading'].includes(entry.node.type))
    .map(({ id,node }) => ({ id,text:thesisModelText(node) }));
  return rankChunks(query,documents,{ limit:5,maxChars:2700 }).map(hit => ({
    id:hit.documentId, chapter:scope.get(hit.documentId).chapter, text:hit.text
  }));
}

export function thesisBudgetedRows(rows, count, budget) {
  const kept = [];
  for (const row of rows.slice(0,count)) {
    budget -= JSON.stringify(row).length + 1;
    if (budget < 0) break;
    kept.push(row);
  }
  return kept;
}

function readBlock({ id, chapter, node }, quote, limit = excerptSize) {
  const text = thesisModelText(node);
  const from = quote ? Math.max(0,text.indexOf(quote) - 140) : 0;
  const { caption, missing } = node.attrs || {};
  return { id, chapter, type:node.type, text:text.slice(from,from + limit), partial:from > 0 || text.length > limit,
    ...(caption ? { caption } : {}), ...(missing ? { missing } : {}) };
}

function readBlocks(paper, { blockIds, quote, chapterRanges }) {
  const { entries, chapters, bibliographyBlocks } = indexedThesisBlocks(paper);
  const ids = new Set(Array.isArray(blockIds) ? blockIds.filter(id => typeof id === 'string').slice(0,4) : []);
  const sought = typeof quote === 'string' ? normalize(quote.slice(0,400)) : '';
  const matches = [];
  if (sought.length >= 3) {
    for (const { id, node } of entries) {
      if (normalize(thesisModelText(node)).includes(sought)) matches.push(id);
    }
  }
  const selected = new Set([...ids,...matches.slice(0,4)]);
  const blocks = new Map(entries.filter(entry => selected.has(entry.id)).slice(0,4)
    .map(entry => [entry.id,readBlock(entry,sought ? quote : '')]));
  const chapterReads = [];
  for (const range of (Array.isArray(chapterRanges) ? chapterRanges.slice(0,4) : [])) {
    const { id, start = 1, count = 5 } = range || {};
    const chapter = chapters.find(item => item.id === id);
    if (!chapter || !Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(count) || count < 1) {
      chapterReads.push({ id, status:'unavailable' });
      continue;
    }
    const current = entries.filter(entry => entry.chapter === id && entry.id && entry.node.type !== 'heading' &&
      !bibliographyBlocks.has(entry.id) && !(entry.node.type === 'thesisPending' && entry.node.attrs?.suggested));
    const slice = current.slice(start - 1,start - 1 + Math.min(6,count));
    for (const entry of slice) {
      if (!blocks.has(entry.id)) blocks.set(entry.id,readBlock(entry,'',600));
    }
    chapterReads.push({ id, title:chapter.title, number:chapter.number, start, total:current.length, blockIds:slice.map(entry => entry.id) });
  }
  return { blocks:[...blocks.values()], quoteMatches:matches.length, missingBlockIds:[...ids].filter(id => !entries.some(entry => entry.id === id)),
    ...(chapterReads.length ? { chapters:chapterReads } : {}) };
}

async function sourceRows(material, readFile, cache, signal) {
  if (!cache.has(material.id)) {
    const file = await readFile?.(material.id);
    signal?.throwIfAborted();
    const source = file ? parseChartCsv(await file.text()) : material.dataset;
    cache.set(material.id,source);
  }
  return cache.get(material.id);
}

function readRows(source, range) {
  const { start, count = 1 } = range;
  const needle = typeof range.match === 'string' ? normalize(range.match.slice(0,160)) : '';
  const columns = Array.isArray(range.columns) ? [...new Set(range.columns)].filter(column => source.columns.includes(column)).slice(0,32) : null;
  if (columns && !columns.length) return { rows:[], detail:'列名需与原文件表头一致。', available:source.rows.length, partial:false };
  const limit = Math.min(count,12);
  const indexes = [];
  for (let index = start - 1; index < source.rows.length; index++) {
    if (!needle || Object.values(source.rows[index]).some(value => normalize(value) === needle)) indexes.push(index);
    if (indexes.length >= limit + (needle ? 1 : 0)) break;
  }
  const rows = indexes.slice(0,limit).map(index => ({
    row:index + 1, line:source.rowNumbers?.[index],
    values:columns ? Object.fromEntries(columns.map(column => [column,source.rows[index][column]])) : source.rows[index]
  }));
  const kept = thesisBudgetedRows(rows,12,3200);
  return { rows:kept, available:source.rows.length, partial:kept.length < indexes.length || count > limit };
}

function sourceText(material, unit, start, count, match) {
  const text = material.text || '';
  if (unit === 'text') {
    if (typeof match === 'string' && match.trim()) {
      const hits = rankChunks(match.trim().slice(0,200),[{id:material.id,text}],{limit:count,maxChars:3000});
      const passages = hits.map(hit => ({
        text:hit.text,...(hit.page && {page:hit.page}),
        ...(text.includes(hit.text) && {start:Math.floor(text.indexOf(hit.text)/excerptSize) + 1})
      }));
      return {passages,available:Math.ceil(text.length/excerptSize)};
    }
    const excerpt = text.slice((start - 1) * excerptSize,(start - 1 + count) * excerptSize);
    return { text:excerpt.slice(0,3200), partial:excerpt.length > 3200, available:Math.ceil(text.length / excerptSize) };
  }
  const markers = [...text.matchAll(/^\[第\s*(\d+)\s*页\][ \t]*\r?$/gm)];
  const pages = markers.flatMap((marker,index) => {
    const page = Number(marker[1]);
    if (page < start || page >= start + count) return [];
    return [{ page, text:text.slice(marker.index + marker[0].length,markers[index + 1]?.index ?? text.length).trim() }];
  });
  return {
    pages:pages.map(({ page,text }) => ({ page, text:text.slice(0,excerptSize), partial:text.length > excerptSize })),
    available:markers.at(-1) ? Number(markers.at(-1)[1]) : 0
  };
}

export async function inspectThesisContext(paper, request, { readFile, cache = new Map(), signal } = {}) {
  const observation = readBlocks(paper,request);
  const ranges = Array.isArray(request.sourceRanges) ? request.sourceRanges.slice(0,2) : [];
  const sources = [];
  for (const range of ranges) {
    signal?.throwIfAborted();
    const { id, unit, count = 1 } = range || {};
    const start = range?.start ?? (unit === 'text' && typeof range?.match === 'string' && range.match.trim() ? 1 : undefined);
    const material = paper.materials.find(item => item.id === id);
    if (!material || !['row','page','text'].includes(unit) || !Number.isSafeInteger(start) || start < 1 ||
        !Number.isSafeInteger(count) || count < 1 || start > 500000) {
      sources.push({ status:'unavailable', detail:'请使用本论文资料中的 ID、明确的起始位置和读取长度。' });
      continue;
    }
    const result = { id, name:material.name, unit, start };
    if (unit !== 'row') {
      const section = sourceText(material,unit,start,Math.min(count,2),range.match);
      const found = section.text || section.pages?.length || section.passages?.length;
      sources.push({ ...result, ...section, status:found ? 'available' : 'unavailable' });
      continue;
    }
    if (!material.dataset) {
      sources.push({ ...result, status:'unavailable', detail:'此资料没有可读的 CSV 数据行。' });
      continue;
    }
    try {
      const source = await sourceRows(material,readFile,cache,signal);
      signal?.throwIfAborted();
      const selected = readRows(source,range);
      const previewOnly = selected.available < material.dataset.rowCount;
      sources.push({ ...result, ...selected, previewOnly, status:selected.rows.length ? 'available' : 'unavailable' });
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.name === 'AbortError') throw error;
      sources.push({ ...result, status:'unavailable', detail:'CSV 原文件暂时无法读取。' });
    }
  }
  return { ...observation, sources };
}

export function refreshThesisObservations(paper, observations) {
  if (!observations?.length) return observations;
  const manuscript = new Map(thesisBlockEntries(paper.doc).map(entry => [entry.id,entry]));
  const materialIds = new Set(paper.materials.map(item => item.id));
  return observations.map(observation => {
    const missing = new Set(observation.missingBlockIds || []);
    let changed = false;
    const blocks = (observation.blocks || []).flatMap(previous => {
      const current = manuscript.get(previous.id);
      if (!current) {
        missing.add(previous.id);
        changed = true;
        return [];
      }
      const text = thesisModelText(current.node);
      const sameText = previous.partial ? text.includes(previous.text) : text === previous.text;
      if (current.chapter === previous.chapter && current.node.type === previous.type && sameText) return [previous];
      changed = true;
      return [{ id:current.id, chapter:current.chapter, type:current.node.type, text:text.slice(0,excerptSize), partial:text.length > excerptSize }];
    });
    const sources = (observation.sources || []).filter(source => !source.id || materialIds.has(source.id));
    return { ...observation, blocks, sources, missingBlockIds:[...missing], ...(changed ? { quoteMatches:undefined } : {}) };
  });
}
