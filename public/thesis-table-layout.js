const number = /^[+\-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][+\-−]?\d+|[×x]\s*10\s*\^?[+\-−]?\d+|[:：/]\s*\d+(?:\.\d+)?)?%?$/u;
const blank = /^(?:[—–-]|N\/?A|待填|待补|待核实)?$/iu;
const cellWidth = value => [...String(value ?? '').split('\n').reduce((max,line) => line.length > max.length ? line : max,'')]
  .reduce((width,char) => width + (/[\u2e80-\uffef]/u.test(char) ? 1 : 0.58),0);

export function thesisTableLayout(rows) {
  const alignments = [], columnWeights = [];
  for (const [column, heading] of (rows[0] || []).entries()) {
    const values = rows.slice(1).map(row => String(row[column] ?? '').trim().normalize('NFKC')).filter(value => !blank.test(value));
    const numeric = values.length > 0 && values.every(value => number.test(value) ||
      value.includes('±') && value.split('±').length === 2 && value.split('±').every(term => number.test(term.trim())));
    const widths = values.map(cellWidth).sort((a,b) => a - b);
    const typical = widths[Math.floor(Math.max(0,widths.length - 1) * 0.85)] || 0;
    const preferred = Math.max(cellWidth(heading), numeric ? widths.at(-1) || 0 : typical);
    alignments.push(numeric ? 'right' : 'left');
    columnWeights.push(Math.max(6,Math.min(numeric ? 16 : 28,preferred + 2)));
  }
  return { alignments, columnWeights };
}
