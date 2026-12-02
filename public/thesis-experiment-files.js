const fileTypes = {
  csv:'csv', tsv:'csv', png:'image', jpg:'image', jpeg:'image', webp:'image', html:'html',
  py:'source', r:'source', js:'source', mjs:'source', cjs:'source', txt:'log', log:'log', json:'log', jsonl:'log'
};

export function thesisExperimentFileType(format, name) {
  if (format === 'txt' && /\.(?:py|r|js|mjs|cjs)\.txt$/iu.test(name || '')) return 'source';
  return Object.hasOwn(fileTypes,format) ? fileTypes[format] : '';
}

export function downloadableThesisExperiment(material) {
  const type = thesisExperimentFileType(material?.experiment?.format,material?.name);
  return Boolean(material?.experiment?.sha256 && ['source','log','html'].includes(type) && type === material.type);
}

export function parseThesisStructuredLog(text, format) {
  if (format === 'json') {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object') throw Error('JSON 验证记录需要对象或数组。');
    return value;
  }
  if (format !== 'jsonl') throw Error('不支持的结构化日志格式。');
  // Validate every nonempty line, retaining only a bounded sample for review.
  const records = [];
  for (const [line] of text.matchAll(/[^\n]+/gu)) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw Error('JSONL 的每个非空行都需要一个对象。');
    if (records.length < 12) records.push(record);
  }
  if (!records.length) throw Error('JSONL 验证记录没有数据行。');
  return records;
}
