/** Deterministic charts from supplied CSV data. No model, sampling, or invented values. */
export const DATA_CHART_LIMITS = Object.freeze({bytes: 5 * 1024 * 1024, rows: 50000, columns: 256, points: 2000, bars: 100});
const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const xmlText = value => String(value ?? '').replace(XML_INVALID, '').replace(/[&<>]/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;'}[ch]));
const esc = value => String(value ?? '').replace(XML_INVALID, '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
export { numeric as chartNumber };
const numeric = value => typeof value === 'number' ? (Number.isFinite(value) ? value : null) : (typeof value === 'string' && NUMERIC.test(value.trim()) && Number.isFinite(Number(value.trim())) ? Number(value.trim()) : null);

function detectDelimiter(text) {
  const counts = {',': 0, '\t': 0, ';': 0};
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && (ch === '\r' || ch === '\n')) break;
    else if (!quoted && Object.hasOwn(counts, ch)) counts[ch]++;
  }
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
}

/** Values remain text, including leading zeroes and empty cells. Numeric validation happens at plotting. */
export function parseChartCsv(input) {
  if (typeof input !== 'string') throw new Error('请提供 CSV 文本。');
  if (new TextEncoder().encode(input).byteLength > DATA_CHART_LIMITS.bytes) throw new Error('数据文件不能超过 5 MB。请先筛选需要绘制的列与行。');
  const text = input.replace(/^\uFEFF/, '');
  if (!text.trim()) throw new Error('CSV 文件为空。首行应为列名。');
  const delimiter = detectDelimiter(text);
  const records = [];
  const recordLines = [];
  let record = [], field = '', quoted = false, afterQuote = false, line = 1, recordLine = 1, blankRecords = 0;
  const finishField = () => { record.push(field); field = ''; afterQuote = false; };
  const finishRecord = () => {
    finishField();
    if (record.length > 1 || record.some(cell => cell.trim() !== '')) {
      records.push(record);
      recordLines.push(recordLine);
      if (records.length > DATA_CHART_LIMITS.rows + 1) throw new Error('最多读取 50,000 行数据。请先筛选数据后重试，系统不会自动截断。');
      if (record.length > DATA_CHART_LIMITS.columns) throw new Error('最多读取 256 列数据。');
    } else blankRecords++;
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; afterQuote = true; }
      } else {
        if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          field += '\n'; line++;
        } else { field += ch; if (ch === '\n') line++; }
      }
      continue;
    }
    if (ch === delimiter) { finishField(); continue; }
    if (ch === '\r' || ch === '\n') {
      finishRecord();
      if (ch === '\r' && text[i + 1] === '\n') i++;
      line++; recordLine = line;
      continue;
    }
    if (afterQuote) {
      if (/^[ \t]$/.test(ch)) continue;
      throw new Error(`第 ${line} 行的引号闭合后出现多余字符，请检查 CSV 格式。`);
    }
    if (ch === '"') {
      if (field !== '') throw new Error(`第 ${line} 行的引号位置有误，请用双引号包围整个单元格。`);
      quoted = true;
    } else field += ch;
  }
  if (quoted) throw new Error(`第 ${recordLine} 行有未闭合的引号。`);
  if (field !== '' || record.length || afterQuote) finishRecord();
  if (!records.length) throw new Error('CSV 文件没有可读取的列名。');
  const warnings = [];
  const columns = records.shift().map((value, i) => {
    const name = value.trim();
    if (name) return name;
    warnings.push(`第 ${i + 1} 列没有列名，暂命名为“未命名列 ${i + 1}”。`);
    return `未命名列 ${i + 1}`;
  });
  recordLines.shift();
  if (new Set(columns).size !== columns.length) throw new Error('CSV 列名重复。请为每一列设置不同的列名，避免覆盖数据。');
  let shortRows = 0;
  const rows = records.map((values, i) => {
    if (values.length > columns.length) throw new Error(`第 ${recordLines[i]} 行有 ${values.length} 个单元格，但表头只有 ${columns.length} 列。请检查分隔符或引号。`);
    if (values.length < columns.length) shortRows++;
    // Define properties explicitly: a column named __proto__ remains ordinary data.
    return Object.fromEntries(columns.map((column, j) => [column, values[j] ?? '']));
  });
  if (!rows.length) throw new Error('CSV 只有表头，没有数据行。');
  if (shortRows) warnings.push(`${shortRows} 行缺少末尾单元格，已保留为空值；空值不会按 0 绘制。`);
  if (blankRecords) warnings.push(`已忽略 ${blankRecords} 个空白行。`);
  if (delimiter !== ',') warnings.push(`已按${delimiter === '\t' ? '制表符' : '分号'}分隔读取。`);
  return {columns, rows, warnings, rowNumbers: recordLines, delimiter};
}

function extent(values, includeZero = false) {
  let min = includeZero ? 0 : Infinity;
  let max = includeZero ? 0 : -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  if (min === max) {
    const padding = min === 0 ? 1 : Math.abs(min) * .08 || Number.MIN_VALUE;
    min -= padding; max += padding;
  } else {
    const padding = (max - min) * .07;
    if (!includeZero || min < 0) min -= padding;
    if (!includeZero || max > 0) max += padding;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(max - min) || !(max > min)) {
    throw new Error('所选数值的数量级或跨度超出可绘制范围。请先统一单位、缩放数值后重试。');
  }
  return [min, max];
}

const coord = value => Number(value.toFixed(3));
const numberLabel = value => {
  if (value === 0) return '0';
  return String(Number(value.toPrecision(5)));
};
const ticks = domain => Array.from({length: 6}, (_, i) => domain[0] * (1 - i / 5) + domain[1] * (i / 5));
function publicationTicks(domain, offset, minimum) {
  const low = minimum >= 0 && !offset ? Math.max(0,domain[0]) : domain[0] - offset;
  const high = domain[1] - offset;
  const interval = (high - low) / 5;
  const base = 10 ** Math.floor(Math.log10(interval));
  const step = [1,2,2.5,5,10].map(factor => factor * base).find(value => value >= interval);
  if (!step || !Number.isFinite(step)) return ticks(domain);
  const first = Math.ceil(low / step - 1e-10), last = Math.floor(high / step + 1e-10);
  const count = last - first + 1;
  return count < 2 || count > 8 ? ticks(domain) : Array.from({ length:count }, (_, index) => offset + (first + index) * step);
}
function compact(value, max, warnings) {
  const characters = Array.from(String(value));
  if (characters.length <= max) return String(value);
  if (!warnings.includes('部分较长的显示标签已缩短；完整标签保留在 SVG 元数据与悬停提示中。')) warnings.push('部分较长的显示标签已缩短；完整标签保留在 SVG 元数据与悬停提示中。');
  return `${characters.slice(0, max - 1).join('')}…`;
}
const label = (id, value, attributes, max, warnings) => `<text id="${id}" ${attributes}>${esc(compact(value, max, warnings))}<title>${esc(value)}</title></text>`;

/**
 * error may be a column name or {column, definition}; definition is user supplied,
 * never interpreted as SD/SE/CI. Source metadata and exact plotted values travel in SVG.
 */
export function buildDataChart(options = {}) {
  const {table, type = 'line', x, y} = options;
  if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) throw new Error('请先读取 CSV 数据。');
  if (!['line', 'bar', 'scatter'].includes(type)) throw new Error('请选择折线图、柱状图或散点图。');
  if (!table.columns.includes(x) || !table.columns.includes(y)) throw new Error('请选择有效的 X 列与 Y 列。');
  if (table.rows.length > DATA_CHART_LIMITS.rows) throw new Error('最多读取 50,000 行数据，请先筛选后重试。');
  const errorColumn = typeof options.error === 'string' ? options.error : options.error?.column;
  if (errorColumn && !table.columns.includes(errorColumn)) throw new Error('误差列不存在，请重新选择。');
  const errorDefinition = String(options.error?.definition || options.errorDefinition || '用户提供的对称误差');
  const warnings = [...(table.warnings || [])];
  const points = [], rejected = [], reasons = new Map();
  let segment = 0;
  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const rowNumber = table.rowNumbers?.[i] ?? i + 2;
    const vx = type === 'bar' ? String(row?.[x] ?? '').trim() : numeric(row?.[x]);
    const vy = numeric(row?.[y]);
    const ve = errorColumn ? numeric(row?.[errorColumn]) : undefined;
    const reason = (vx === null || vx === '') ? 'X 值为空或非有效数值' : vy === null ? 'Y 值为空或非有效数值' : errorColumn && (ve === null || ve < 0) ? '误差为空、非数值或小于 0' : errorColumn && (!Number.isFinite(vy + ve) || !Number.isFinite(vy - ve)) ? '误差范围超出可绘制数值范围' : '';
    if (reason) {
      rejected.push(rowNumber);
      reasons.set(reason, (reasons.get(reason) || 0) + 1);
      segment++;
      continue;
    }
    points.push({row: rowNumber, x: vx, y: vy, ...(errorColumn ? {error: ve} : {}), segment});
  }
  if (!points.length) throw new Error('没有可绘制的有效数据行。请检查数值列；空白、NaN、Infinity 和带单位的文本不会自动转为数值。');
  const limit = type === 'bar' ? DATA_CHART_LIMITS.bars : DATA_CHART_LIMITS.points;
  if (points.length > limit) throw new Error(`${type === 'bar' ? '柱状图' : '此图'}最多绘制 ${limit} ${type === 'bar' ? '根柱' : '个点'}；当前有 ${points.length} 行有效数据。请先筛选或自行汇总，系统不会截断、抽样或汇总数据。`);
  if (rejected.length) warnings.push(`跳过 ${rejected.length} 行（${[...reasons].map(([reason, count]) => `${reason}：${count} 行`).join('；')}）。原始行号：${rejected.slice(0, 12).join('、')}${rejected.length > 12 ? ' 等，完整行号见图表摘要' : ''}。`);
  if (type === 'line' && points.some((point, i) => i && point.x < points[i - 1].x)) warnings.push('X 值未按升序排列，折线按原始行顺序连接；请确认该顺序符合实验含义。');
  if (type === 'line' && rejected.length) warnings.push('无效行处已断开折线，未跨越缺失数据连线。');
  if (new Set(points.map(point => point.x)).size !== points.length) warnings.push(type === 'bar' ? '分类名称重复，已按各行分别绘制，未自动汇总。' : '存在重复的 X 值，所有有效点均按原值保留。');
  const source = String(options.source || table.source || '用户提供的 CSV 数据');
  const title = String(options.title || `${y} / ${x}`);
  const xLabel = String(options.xLabel || x), yLabel = String(options.yLabel || y);
  const english = options.language === 'en';
  const names = english ? {line:'Line chart', bar:'Bar chart', scatter:'Scatter plot'} : {line:'折线图', bar:'柱状图', scatter:'散点图'};
  let color = options.color || '#3568bd';
  if (!/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color)) { color = '#3568bd'; warnings.push('配色格式无效，已使用默认蓝色。'); }
  const publication = options.presentation === 'publication';
  const canvasHeight = publication ? 700 : 750;
  const box = {left: 160, right: 1100, top: publication ? 54 : 130, bottom: 570};
  const height = box.bottom - box.top, width = box.right - box.left;
  const yValues = points.flatMap(point => errorColumn ? [point.y - point.error, point.y + point.error] : [point.y]);
  const yDomain = extent(yValues, type === 'bar');
  const xDomain = type === 'bar' ? null : extent(points.map(point => point.x));
  // Shared offsets prevent distinct small differences around a large baseline
  // from collapsing to identical rounded tick labels. Raw data stay unchanged.
  const axisOffset = (domain, reference) => Math.abs(reference) > (domain[1] - domain[0]) * 1000 ? reference : 0;
  const xOffset = xDomain ? axisOffset(xDomain, points[0].x) : 0;
  const yOffset = type === 'bar' ? 0 : axisOffset(yDomain, points[0].y);
  const xAxisLabel = xOffset ? `${xLabel} (${english ? 'ticks' : '刻度值'} + ${xOffset})` : xLabel;
  const yAxisLabel = yOffset ? `${yLabel} (${english ? 'ticks' : '刻度值'} + ${yOffset})` : yLabel;
  const yPos = value => box.bottom - ((value - yDomain[0]) / (yDomain[1] - yDomain[0])) * height;
  const xPos = (point, index) => type === 'bar' ? box.left + (index + .5) * width / points.length : box.left + ((point.x - xDomain[0]) / (xDomain[1] - xDomain[0])) * width;
  const summary = {rowsUsed: points.length, rowsSkipped: rejected.length, rowsTotal: table.rows.length, type, x, y, error: errorColumn || null, ...(errorColumn ? {errorDefinition} : {}), source, skippedRowNumbers: rejected, xDomain, yDomain, axisOffsets:{x:xOffset,y:yOffset}, order: 'source-row', aggregation: 'none', points: points.map(({segment: ignored, ...point}) => point)};
  const {points: usedPoints, ...metadataSummary} = summary;
  const metadata = {schema: 'yanji-data-chart-v1', summary: metadataSummary, labels: {title, xLabel, yLabel}, data: usedPoints};
  const yTicks = publication ? publicationTicks(yDomain,yOffset,Math.min(...yValues)) : ticks(yDomain);
  const grid = yTicks.map((tick, i) => `<g id="chart-y-tick-${i}"><line x1="${box.left}" y1="${coord(yPos(tick))}" x2="${box.right}" y2="${coord(yPos(tick))}" stroke="#e4e8ef" stroke-width="1"/><text x="${box.left - 16}" y="${coord(yPos(tick) + 6)}" text-anchor="end" font-size="18" fill="#52627b">${esc(numberLabel(tick-yOffset))}</text></g>`).join('');
  const xTicks = type === 'bar'
    ? [...new Set(Array.from({length: Math.min(points.length, 6)}, (_, i) => Math.round(i * (points.length - 1) / Math.max(1, Math.min(points.length, 6) - 1))))].map(index => ({value: points[index].x, position: xPos(points[index], index), index}))
    : (publication ? publicationTicks(xDomain,xOffset,Math.min(...points.map(point => point.x))) : ticks(xDomain))
      .map((value,index) => ({ value:numberLabel(value-xOffset), position:publication ? xPos({ x:value }) : box.left + index / 5 * width, index }));
  if (type === 'bar' && points.length > 6) warnings.push('为保持可读性，X 轴显示部分分类标签；全部柱、完整分类和数值均保留，可悬停或查看 SVG 元数据。');
  const xAxis = xTicks.map(({value, position, index}) => `<g id="chart-x-tick-${index}"><line x1="${coord(position)}" y1="${box.bottom}" x2="${coord(position)}" y2="${box.bottom + 7}" stroke="#8693a6"/>${label(`chart-x-label-${index}`, value, `x="${coord(position)}" y="${box.bottom + 34}" text-anchor="middle" font-size="18" fill="#52627b"`, type === 'bar' ? 13 : 20, warnings)}</g>`).join('');
  let marks = '';
  if (type === 'line') {
    const segments = new Map();
    points.forEach((point, i) => {
      if (!segments.has(point.segment)) segments.set(point.segment, []);
      segments.get(point.segment).push(`${coord(xPos(point, i))},${coord(yPos(point.y))}`);
    });
    const path = [...segments.values()].filter(values => values.length > 1).map(values => `M${values.join('L')}`).join('');
    if (path) marks += `<path id="chart-line-path" d="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/>`;
  }
  marks += points.map((point, i) => {
    const px = xPos(point, i), py = yPos(point.y);
    const tooltip = `${english ? 'Row' : '行'} ${point.row}: (${point.x}, ${point.y})${errorColumn ? ` ±${point.error}` : ''}`;
    let shape;
    if (type === 'bar') {
      const barWidth = Math.max(1, Math.min(100, width / points.length * .65));
      const zero = yPos(0);
      shape = `<rect id="chart-bar-${i}" x="${coord(px - barWidth / 2)}" y="${coord(Math.min(py, zero))}" width="${coord(barWidth)}" height="${coord(Math.abs(zero - py))}" fill="${color}"><title>${esc(tooltip)}</title></rect>`;
    } else shape = `<circle id="chart-point-${i}" cx="${coord(px)}" cy="${coord(py)}" r="${type === 'scatter' ? 4.5 : points.length > 300 ? 2 : 4}"><title>${esc(tooltip)}</title></circle>`;
    return shape;
  }).join('');
  if (errorColumn) {
    const path = points.map((point, i) => {
      const px = coord(xPos(point, i)), low = coord(yPos(point.y - point.error)), high = coord(yPos(point.y + point.error));
      return `M${px},${low}V${high}M${coord(px - 5)},${low}H${coord(px + 5)}M${coord(px - 5)},${high}H${coord(px + 5)}`;
    }).join('');
    marks += `<g id="chart-error-bars"><path id="chart-errors-path" d="${path}" fill="none" stroke="#35445a" stroke-width="1.6"/></g>`;
  }
  const caption = english
    ? `${names[type]} of ${y} against ${x}. Source: ${source}. ${points.length} rows plotted; ${rejected.length} rows excluded. No aggregation, fitting or resampling.${errorColumn ? ` Symmetric error bars use column ${errorColumn}: ${errorDefinition}; no statistical definition is inferred.` : ''}${type === 'line' ? ' Lines follow source row order and break at invalid rows.' : ''}`
    : `${names[type]}：${y} 与 ${x}。数据来源：${source}。实际绘制 ${points.length} 行，跳过 ${rejected.length} 行；未进行汇总、拟合或抽样。${errorColumn ? `对称误差线来自“${errorColumn}”列，定义：${errorDefinition}；未推定其为标准差、标准误或置信区间。` : ''}${type === 'line' ? '折线按原始行顺序连接，并在无效行处断开。' : ''}`;
  const titleLabel = publication ? '' : label('chart-heading', title, 'x="600" y="52" text-anchor="middle" font-size="27" font-weight="600" fill="#24364e"', 47, warnings);
  const legend = publication ? '' : `<g id="chart-legend" font-family="Arial, Helvetica, Microsoft YaHei, sans-serif"><rect x="${box.left}" y="85" width="18" height="5" fill="${color}"/>${label('chart-series-label', y, `x="${box.left + 28}" y="94" font-size="18" fill="#52627b"`, 62, warnings)}<text id="chart-provenance" x="600" y="714" text-anchor="middle" font-size="15" fill="#738198">${esc(english ? `${points.length} source observations · ${rejected.length} excluded · no aggregation` : `${points.length} 行真实输入 · 跳过 ${rejected.length} 行 · 未汇总、拟合或抽样`)}</text></g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 ${canvasHeight}" width="1200" height="${canvasHeight}" role="img" aria-labelledby="chart-title chart-description"><title id="chart-title">${esc(title)}</title><desc id="chart-description">${esc(caption)}</desc><metadata id="data-chart-metadata">${xmlText(JSON.stringify(metadata))}</metadata><g id="chart-background"><rect x="0" y="0" width="1200" height="${canvasHeight}" fill="#ffffff"/></g><g id="chart-labels" font-family="Arial, Helvetica, Microsoft YaHei, sans-serif">${titleLabel}${label('chart-x-axis-title', xAxisLabel, 'x="630" y="656" text-anchor="middle" font-size="22" fill="#24364e"', 60, warnings)}${label('chart-y-axis-title', yAxisLabel, 'x="36" y="350" transform="rotate(-90 36 350)" text-anchor="middle" font-size="22" fill="#24364e"', 26, warnings)}</g><g id="chart-grid" font-family="Arial, Helvetica, Microsoft YaHei, sans-serif">${grid}</g><g id="chart-axes" font-family="Arial, Helvetica, Microsoft YaHei, sans-serif"><line x1="${box.left}" y1="${box.top}" x2="${box.left}" y2="${box.bottom}" stroke="#8693a6" stroke-width="1.4"/><line x1="${box.left}" y1="${box.bottom}" x2="${box.right}" y2="${box.bottom}" stroke="#8693a6" stroke-width="1.4"/>${type === 'bar' && yDomain[0] < 0 ? `<line id="chart-zero-line" x1="${box.left}" y1="${coord(yPos(0))}" x2="${box.right}" y2="${coord(yPos(0))}" stroke="#8693a6" stroke-width="1.2"/>` : ''}${xAxis}</g><g id="chart-data-series" fill="${color}" stroke="#ffffff" stroke-width="1">${marks}</g>${legend}</svg>`;
  return {svg, caption, summary, warnings};
}

/** Optional plain form controls; the caller owns event binding and file reading. */
export function chartFormMarkup(table, options = {}) {
  const columns = table?.columns || [];
  const columnOptions = selected => columns.map(column => `<option value="${esc(column)}"${column === selected ? ' selected' : ''}>${esc(column)}</option>`).join('');
  return `<div class="data-chart-controls"><label>图表类型<select name="chartType"><option value="line"${options.type === 'line' ? ' selected' : ''}>折线图</option><option value="bar"${options.type === 'bar' ? ' selected' : ''}>柱状图</option><option value="scatter"${options.type === 'scatter' ? ' selected' : ''}>散点图</option></select></label><label>X 列<select name="chartX">${columnOptions(options.x || columns[0])}</select></label><label>Y 列<select name="chartY">${columnOptions(options.y || columns[1] || columns[0])}</select></label><label>对称误差列（可选）<select name="chartError"><option value="">无误差线</option>${columnOptions(options.error || '')}</select></label><label>误差定义<input name="chartErrorDefinition" value="${esc(options.errorDefinition || '')}" placeholder="例如：标准差（由你提供）" maxlength="160"></label><label>图标题<input name="chartTitle" value="${esc(options.title || '')}" maxlength="160" placeholder="留空使用列名"></label><label>系列颜色<input name="chartColor" type="color" value="${/^#[0-9a-f]{6}$/i.test(options.color || '') ? options.color : '#3568bd'}"></label></div>`;
}
