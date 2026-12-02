// Compare prose by words and Han characters, retaining every separator and line ending.
const TEXT_TOKENS = /\p{Script=Han}\p{M}*|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_])+(?:['’](?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_])+)*|[^\S\r\n]+|\r\n|[\s\S]/gu;
const MAX_EDIT_DISTANCE = 384;
const MAX_TOKEN_COMPARISONS = 1_000_000;

function append(parts, type, text) {
  if (!text) return;
  const last = parts.at(-1);
  if (last?.type === type) last.text += text;
  else parts.push({type, text});
}

function previousDiagonal(frontier, offset, diagonal, distance) {
  const insert = diagonal === -distance || (diagonal !== distance &&
    frontier[offset + diagonal - 1] < frontier[offset + diagonal + 1]);
  return diagonal + (insert ? 1 : -1);
}

function editTrace(before, after) {
  const limit = Math.min(MAX_EDIT_DISTANCE, before.length + after.length);
  if (Math.abs(before.length - after.length) > limit) return null;
  const offset = limit + 1;
  const frontier = new Int32Array(2 * offset + 1);
  const trace = [];
  let comparisons = 0;

  // Myers's shortest edit path searches in order of increasing edit distance.
  // Both limits keep a full-text rewrite from blocking the editor.
  for (let distance = 0; distance <= limit; distance++) {
    const previous = frontier.slice();
    trace.push(previous);
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const from = previousDiagonal(previous, offset, diagonal, distance);
      let oldIndex = previous[offset + from] + (from < diagonal ? 1 : 0);
      let newIndex = oldIndex - diagonal;
      while (oldIndex < before.length && newIndex < after.length) {
        if (++comparisons > MAX_TOKEN_COMPARISONS) return null;
        if (before[oldIndex] !== after[newIndex]) break;
        oldIndex++;
        newIndex++;
      }
      frontier[offset + diagonal] = oldIndex;
      if (oldIndex === before.length && newIndex === after.length) return {trace, offset};
    }
  }
  return null;
}

function diffEdits(before, after, {trace, offset}) {
  const edits = [];
  let oldIndex = before.length;
  let newIndex = after.length;
  for (let distance = trace.length - 1; distance > 0; distance--) {
    const diagonal = oldIndex - newIndex;
    const previous = trace[distance];
    const from = previousDiagonal(previous, offset, diagonal, distance);
    const previousOld = previous[offset + from];
    const previousNew = previousOld - from;
    const insert = from > diagonal;
    const equalStart = previousOld + (insert ? 0 : 1);
    if (equalStart < oldIndex) edits.push({type:'equal', text:before.slice(equalStart, oldIndex).join('')});
    edits.push(insert ? {type:'insert', text:after[previousNew]} : {type:'delete', text:before[previousOld]});
    oldIndex = previousOld;
    newIndex = previousNew;
  }
  if (oldIndex) edits.push({type:'equal', text:before.slice(0, oldIndex).join('')});
  return edits.reverse();
}

export function academicTextDiff(before = '', after = '') {
  if (before === after) return before ? [{type:'equal', text:before}] : [];
  const oldTokens = before.match(TEXT_TOKENS) || [];
  const newTokens = after.match(TEXT_TOKENS) || [];
  let start = 0;
  let oldEnd = oldTokens.length;
  let newEnd = newTokens.length;
  while (start < oldEnd && start < newEnd && oldTokens[start] === newTokens[start]) start++;
  while (oldEnd > start && newEnd > start && oldTokens[oldEnd - 1] === newTokens[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  const parts = [];
  append(parts, 'equal', oldTokens.slice(0, start).join(''));
  const oldMiddle = oldTokens.slice(start, oldEnd);
  const newMiddle = newTokens.slice(start, newEnd);
  const path = oldMiddle.length && newMiddle.length ? editTrace(oldMiddle, newMiddle) : null;
  if (path) {
    for (const {type, text} of diffEdits(oldMiddle, newMiddle, path)) append(parts, type, text);
  } else {
    append(parts, 'delete', oldMiddle.join(''));
    append(parts, 'insert', newMiddle.join(''));
  }
  append(parts, 'equal', oldTokens.slice(oldEnd).join(''));
  return parts;
}
