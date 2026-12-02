import { escapeThesis } from './thesis-document.js';

const margin = 24, boxW = 178, boxH = 72, advanceX = 235, advanceY = 112;

function flowLayout({ nodes, edges, layout }) {
  const pending = new Set(nodes.keys()), layers = [];
  while (pending.size) {
    const ready = [...pending].filter(index => !edges.some(([from,to]) => to === index && pending.has(from)));
    const layer = ready.length ? ready : [pending.values().next().value];
    layers.push(layer);
    for (const index of layer) pending.delete(index);
  }
  const across = Math.max(...layers.map(layer => layer.length));
  const horizontal = layout === 'horizontal' || !layout && layers.length > 1 && layers.length <= 4;
  const columns = horizontal ? layers.length : across, rows = horizontal ? across : layers.length;
  const positions = [];
  for (const [level,layer] of layers.entries()) {
    for (const [order,index] of layer.entries()) {
      const centered = order + (across - layer.length) / 2;
      positions[index] = [margin + (horizontal ? level : centered) * advanceX, margin + (horizontal ? centered : level) * advanceY];
    }
  }
  return {
    positions, horizontal,
    width:margin * 2 + boxW + (columns - 1) * advanceX,
    height:margin * 2 + boxH + (rows - 1) * advanceY
  };
}

function layeredLayout({ nodes, groups }) {
  const grouped = new Set(groups.flatMap(group => group.nodes));
  const remaining = [...nodes.keys()].filter(index => !grouped.has(index));
  const layers = remaining.length ? [...groups,{ label:'', nodes:remaining }] : groups;
  const columns = Math.min(4,Math.max(...layers.map(layer => layer.nodes.length)));
  const labelWidth = 217, inset = 20, gap = 31;
  const interior = boxW + (columns - 1) * advanceX;
  const bandWidth = labelWidth + interior + inset * 2;
  const positions = [], bands = [];
  let y = margin;
  for (const layer of layers) {
    const rowCount = Math.ceil(layer.nodes.length / columns);
    const bandHeight = boxH + (rowCount - 1) * advanceY + 2 * inset;
    bands.push({ label:layer.label, y, width:bandWidth, height:bandHeight, labelWidth:labelWidth + inset });
    for (const [offset,index] of layer.nodes.entries()) {
      const row = Math.floor(offset / columns), col = offset % columns;
      const count = Math.min(columns,layer.nodes.length - row * columns);
      const centered = col + (columns - count) / 2;
      positions[index] = [margin + labelWidth + inset + centered * advanceX,y + inset + row * advanceY];
    }
    y += bandHeight + gap;
  }
  return { positions, bands, width:bandWidth + 2 * margin, height:y - gap + margin };
}

function ringLayout({ nodes, layout }) {
  const hub = layout === 'radial';
  const count = nodes.length - Number(hub);
  const spacing = Math.sin(Math.PI / count);
  const radiusX = Math.max(246,Math.ceil(142 / spacing));
  const radiusY = Math.max(139,Math.ceil(75 / spacing));
  const centerX = margin + radiusX + boxW / 2;
  const centerY = margin + radiusY + boxH / 2;
  const positions = nodes.map((_,index) => {
    if (hub && index === 0) return [centerX - boxW / 2,centerY - boxH / 2];
    const angle = (index - Number(hub)) * Math.PI * 2 / count - Math.PI / 2;
    return [
      Math.round(centerX + radiusX * Math.cos(angle) - boxW / 2),
      Math.round(centerY + radiusY * Math.sin(angle) - boxH / 2)
    ];
  });
  return { positions, width:centerX * 2, height:centerY * 2 };
}

function connector([x1,y1],[x2,y2], flowHorizontal) {
  const dx = x2 - x1, dy = y2 - y1;
  const across = flowHorizontal == null ? Math.abs(dx) * boxH >= Math.abs(dy) * boxW
    : flowHorizontal && dx !== 0 || !flowHorizontal && dy === 0;
  if (across) {
    const start = x1 + (dx > 0 ? boxW : 0), end = x2 + (dx > 0 ? -6 : boxW + 6), mid = (start + end) / 2;
    return `<path d="M${start},${y1 + boxH / 2} C${mid},${y1 + boxH / 2} ${mid},${y2 + boxH / 2} ${end},${y2 + boxH / 2}"/>`;
  }
  const start = y1 + (dy > 0 ? boxH : 0), end = y2 + (dy > 0 ? -6 : boxH + 6), mid = (start + end) / 2;
  return `<path d="M${x1 + boxW / 2},${start} C${x1 + boxW / 2},${mid} ${x2 + boxW / 2},${mid} ${x2 + boxW / 2},${end}"/>`;
}

function labelMarkup(label,x,y) {
  const lines = [''];
  let measure = 0;
  for (const char of label) {
    const weight = /[\u2e80-\uffef]/u.test(char) ? 2 : 1;
    if (measure + weight > 22) { lines.push(''); measure = 0; }
    lines[lines.length - 1] += char;
    measure += weight;
  }
  return lines.map((line,index) =>
    `<text x="${x}" y="${y + (index - (lines.length - 1) / 2) * 17}" text-anchor="middle">${escapeThesis(line)}</text>`).join('');
}

export function thesisDiagramSvg(diagram) {
  const { nodes, edges, layout } = diagram;
  const arrangement = layout === 'layered' ? layeredLayout(diagram)
    : layout === 'radial' || layout === 'cycle' ? ringLayout(diagram) : flowLayout(diagram);
  const { positions, bands = [], horizontal, width, height } = arrangement;
  const groups = bands.map(({label,y,width,height,labelWidth},index) => label ?
    `<g id="diagram-layer-${index + 1}"><rect x="${margin}" y="${y}" width="${width}" height="${height}" rx="10" fill="#edf2f6" stroke="#92a5b8" stroke-width="1.2"/><g font-weight="600">${labelMarkup(label,margin + labelWidth / 2,y + height / 2 + 5)}</g></g>` : '').join('');
  const arrows = edges.map(([from,to]) => connector(positions[from],positions[to],horizontal)).join('');
  const boxes = nodes.map((label,index) => {
    const [x,y] = positions[index];
    const fill = layout === 'radial' && index === 0 ? '#dee9f6' : '#f4f7fa';
    return `<g id="diagram-node-${index + 1}"><rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="7" fill="${fill}" stroke="#546577" stroke-width="1.4"/>${labelMarkup(label,x + boxW / 2,y + 41)}</g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path fill="#43566c" d="M0 0 L10 5 L0 10 z"/></marker></defs><rect width="${width}" height="${height}" fill="#fff"/><g fill="#253548" font-size="16" font-family="Arial, Microsoft YaHei, sans-serif">${groups}<g fill="none" stroke="#43566c" stroke-width="1.8" marker-end="url(#arrow)">${arrows}</g>${boxes}</g></svg>`;
}
