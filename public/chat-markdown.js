/**
 * Small, display-only Markdown renderer for model replies.
 * Every source character is escaped; only fixed tags generated here reach HTML.
 * Raw HTML and remote images are never interpreted. The stored reply stays raw.
 */
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const isEscaped = (text, index) => { let count = 0; while (index > 0 && text[--index] === '\\') count++; return count % 2 === 1; };

function safeUrl(value) {
  if (!/^https?:\/\//i.test(value) || /[\s\u0000-\u001f\u007f]/.test(value)) return null;
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : null; } catch { return null; }
}

function linkAt(text, start) {
  const image = text.startsWith('![', start), open = start + (image ? 1 : 0);
  if (text[open] !== '[') return null;
  // Bound speculative scanning of incomplete streamed labels and URLs.
  const candidate = text.indexOf('](', open + 1);
  if (candidate < 0 || candidate - open > 2048) return null;
  let bracketDepth = 1, close = open + 1;
  for (; close < Math.min(text.length, open + 2049); close++) {
    if (isEscaped(text, close)) continue;
    if (text[close] === '[') bracketDepth++;
    if (text[close] === ']' && --bracketDepth === 0) break;
  }
  if (text.slice(close, close + 2) !== '](') return null;
  let parentheses = 1, end = close + 2;
  for (; end < Math.min(text.length, close + 8192); end++) {
    if (isEscaped(text, end)) continue;
    if (text[end] === '(') parentheses++;
    if (text[end] === ')' && --parentheses === 0) break;
  }
  if (parentheses) return null;
  let destination = text.slice(close + 2, end).trim();
  if (destination.startsWith('<') && destination.endsWith('>')) destination = destination.slice(1, -1);
  return { label: text.slice(open + 1, close), url: safeUrl(destination), end: end + 1, image };
}

function mathAt(text, start) {
  const open = ['\\(', '\\[', '$$', '$'].find(token => text.startsWith(token, start));
  if (!open || (open === '$' && /\s/.test(text[start + 1] || ' '))) return null;
  const close = ({ '\\(': '\\)', '\\[': '\\]', '$$': '$$', '$': '$' })[open];
  const end = text.indexOf(close, start + open.length);
  if (end < 0 || (open === '$' && /\s/.test(text[end - 1]))) return null;
  return { raw: text.slice(start, end + close.length), end: end + close.length };
}

function inline(text, depth = 0, allowLinks = true, citations) {
  if (depth > 8) return escapeHtml(text);
  const output = [];
  for (let index = 0; index < text.length;) {
    const character = text[index];
    if (character === '`') {
      const marker = /^`+/.exec(text.slice(index))[0];
      let end = text.indexOf(marker, index + marker.length);
      while (end >= 0 && (text[end - 1] === '`' || text[end + marker.length] === '`')) end = text.indexOf(marker, end + marker.length);
      if (end >= 0) { output.push('<code>' + escapeHtml(text.slice(index + marker.length, end)) + '</code>'); index = end + marker.length; continue; }
      output.push(marker); index += marker.length; continue;
    }
    if (character === '$' || character === '\\') {
      const math = mathAt(text, index);
      if (math) { output.push('<span class="chat-math-source">' + escapeHtml(math.raw) + '</span>'); index = math.end; continue; }
    }
    // Preserve unfinished LaTeX delimiters during streaming as well.
    if (character === '\\' && /[\[\]]/.test(text[index + 1] || '')) { output.push(escapeHtml(text.slice(index, index + 2))); index += 2; continue; }
    if (character === '\\' && /[\\`*_<>#!|]/.test(text[index + 1] || '')) { output.push(escapeHtml(text[index + 1])); index += 2; continue; }
    if (allowLinks && (character === '[' || text.startsWith('![', index))) {
      const link = linkAt(text, index);
      if (link) {
        if (link.url) output.push('<a href="' + escapeHtml(link.url) + '" target="_blank" rel="noopener noreferrer">' + (link.image ? '图片：' : '') + inline(link.label || link.url, depth + 1, false) + '</a>');
        else output.push(escapeHtml(text.slice(index, link.end)));
        index = link.end; continue;
      }
      const marker = character === '[' ? citations?.renderInlineMarker?.(text,index) : null;
      if (marker) { output.push(marker.html); index = marker.end; continue; }
      if (citations?.hits && text.startsWith('[知识库',index)) {
        const reference=/^\[知识库\s*([1-9]\d?)\]/.exec(text.slice(index,index+12));
        if (reference && citations.hits[Number(reference[1])-1]?.documentId) {
          output.push('<button type="button" class="kb-inline-citation" data-action="kb-chat-source" data-hit="'+(Number(reference[1])-1)+'" data-message="'+citations.messageIndex+'">'+escapeHtml(reference[0])+'</button>');
          index+=reference[0].length;continue;
        }
      }
    }
    if (allowLinks && character === '<') {
      const end = text.indexOf('>', index + 1), candidate = end >= 0 ? text.slice(index + 1, end) : '', url = safeUrl(candidate);
      if (url) { output.push('<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(candidate) + '</a>'); index = end + 1; continue; }
    }
    if (character === '*' || character === '_') {
      const marker = text.startsWith(character.repeat(2), index) ? character.repeat(2) : character;
      const before = text[index - 1] || '', after = text[index + marker.length] || '';
      if (after && !/\s/.test(after) && !(character === '_' && /[\p{L}\p{N}]/u.test(before))) {
        let end = text.indexOf(marker, index + marker.length);
        while (end >= 0 && (isEscaped(text, end) || /\s/.test(text[end - 1]) || (character === '_' && /[\p{L}\p{N}]/u.test(text[end + marker.length] || '')))) end = text.indexOf(marker, end + marker.length);
        if (end > index + marker.length) {
          const tag = marker.length === 2 ? 'strong' : 'em';
          output.push('<' + tag + '>' + inline(text.slice(index + marker.length, end), depth + 1, allowLinks, citations) + '</' + tag + '>'); index = end + marker.length; continue;
        }
      }
    }
    output.push(escapeHtml(character)); index++;
  }
  return output.join('');
}

function tableCells(line) {
  const cells = []; let cell = '', codeMarker = '';
  const text = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '`' && !isEscaped(text, index)) {
      const marker = /^`+/.exec(text.slice(index))[0];
      if (!codeMarker) codeMarker = marker; else if (marker === codeMarker) codeMarker = '';
      cell += marker; index += marker.length - 1;
    } else if (character === '|' && !codeMarker && !isEscaped(text, index)) { cells.push(cell.trim()); cell = ''; }
    else cell += character;
  }
  cells.push(cell.trim()); return cells;
}

function tableAt(lines, index) {
  if (!lines[index]?.includes('|') || !lines[index + 1]?.includes('|')) return null;
  const headers = tableCells(lines[index]), separators = tableCells(lines[index + 1]);
  if (headers.length < 2 || headers.length !== separators.length || !separators.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
  return { headers, align: separators.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left') };
}

const fenceAt = line => /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
const htmlStart = line => /^ {0,3}(?:<!doctype\s+html\b|<html[\s>])/i.test(line);
const animatedSvg = source => /(?:<animate(?:Transform|Motion|Color)?\b|<set\b|<script\b|@keyframes|animation(?:-[\w-]+)?\s*:)/i.test(source);
const svgDocument = source => /^\s*(?:<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(source);
const previewLimit = 300_000;

function htmlDocumentAt(lines, index) {
  if (!htmlStart(lines[index])) return null;
  let length = 0;
  for (let end = index; end < lines.length; end++) {
    length += lines[end].length + 1;
    if (length > previewLimit || (end > index && fenceAt(lines[end]))) break;
    if (/<\/html\s*>[\t ]*$/i.test(lines[end])) return {source:lines.slice(index, end + 1).join('\n'), end:end + 1};
  }
  return null;
}

function previewMarkup(source, language) {
  const label = language.toUpperCase();
  return '<section class="chat-code-preview" data-preview-language="' + language + '" aria-label="' + label + ' 预览">' +
    '<div class="chat-code-preview-actions"><span>' + label + ' 预览</span>' +
    '<button type="button" data-chat-preview="toggle" aria-pressed="true">暂停预览</button>' +
    '<button type="button" data-chat-preview="download">下载 ' + label + '</button></div>' +
    '<div class="chat-code-preview-output"></div>' +
    '<details class="chat-code-preview-source"><summary>查看源码</summary><pre><code>' + escapeHtml(source) +
    '</code></pre></details></section>';
}

export function hasInteractiveCode(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (htmlDocumentAt(lines, index)) return true;
    const fence = fenceAt(lines[index]);
    if (!fence) continue;
    const language = fence[2].trim().split(/\s+/)[0].toLowerCase();
    const closing = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
    const body = [];
    while (++index < lines.length && !closing.test(lines[index])) body.push(lines[index]);
    if (index >= lines.length) return false;
    if (language === 'html') return true;
    const source = body.join('\n');
    if ((language === 'svg' || (language === 'xml' && svgDocument(source))) && animatedSvg(source)) return true;
  }
  return false;
}
const headingAt = line => {
  const match = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line);
  if (match) match[2] = match[2].replace(/[ \t]+#+[ \t]*$/, '').trimEnd();
  return match;
};
const listAt = line => /^( {0,3})([-+*]|\d{1,9}[.)])[ \t]+(.*)$/.exec(line);
const isRule = line => /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);
const startsBlock = (lines, index) => fenceAt(lines[index]) || htmlStart(lines[index]) || headingAt(lines[index]) || listAt(lines[index]) || /^ {0,3}>/.test(lines[index]) || isRule(lines[index]) || tableAt(lines, index);

function blocks(lines, depth, citations, previews) {
  const format=value=>inline(value,0,true,citations);
  if (depth > 8) return '<p>' + format(lines.join('\n')) + '</p>';
  const output = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    const document = previews && htmlDocumentAt(lines, index);
    if (document) {
      output.push(previewMarkup(document.source, 'html'));
      index = document.end;
      continue;
    }
    const fence = fenceAt(line);
    if (fence) {
      const content = []; let closed = false; index++;
      const closing = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      while (index < lines.length) { if (closing.test(lines[index])) { closed = true; index++; break; } content.push(lines[index++]); }
      // Keep code whitespace and the final newline before a closing fence.
      const source = content.join('\n') + (closed && content.length ? '\n' : '');
      const language = fence[2].trim().split(/\s+/)[0].toLowerCase();
      const type = language === 'xml' && svgDocument(source) ? 'svg' : language;
      if (closed && source.trim() && source.length <= previewLimit && previews && (type === 'html' || type === 'svg')) {
        output.push(previewMarkup(source, type));
      } else output.push('<pre><code>' + escapeHtml(source) + '</code></pre>');
      continue;
    }
    const heading = headingAt(line);
    if (heading) { const level = Math.min(heading[1].length + 1, 4); output.push('<h' + level + '>' + format(heading[2]) + '</h' + level + '>'); index++; continue; }
    if (isRule(line)) { output.push('<hr>'); index++; continue; }
    const table = tableAt(lines, index);
    if (table) {
      const cell = (value, column, tag) => '<' + tag + ' class="chat-align-' + (table.align[column] || 'left') + '"' + (tag === 'th' ? ' scope="col"' : '') + '>' + format(value || '') + '</' + tag + '>';
      const rows = []; index += 2;
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        const values = tableCells(lines[index++]);
        rows.push('<tr>' + Array.from({ length: Math.max(table.headers.length, values.length) }, (_, column) => cell(values[column], column, 'td')).join('') + '</tr>');
      }
      output.push('<div class="chat-table-scroll" role="region" aria-label="回复表格" tabindex="0"><table><thead><tr>' + table.headers.map((value, column) => cell(value, column, 'th')).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'); continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const quoted = [];
      while (index < lines.length && /^ {0,3}>/.test(lines[index])) quoted.push(lines[index++].replace(/^ {0,3}> ?/, ''));
      output.push('<blockquote>' + blocks(quoted, depth + 1, citations, previews) + '</blockquote>'); continue;
    }
    const list = listAt(line);
    if (list) {
      const ordered = /^\d/.test(list[2]), tag = ordered ? 'ol' : 'ul', items = [], indent = list[1].length;
      const start = ordered ? Number.parseInt(list[2], 10) : 1;
      while (index < lines.length) {
        const item = listAt(lines[index]);
        if (!item || item[1].length !== indent || /^\d/.test(item[2]) !== ordered) break;
        const content = [item[3]], contentIndent = item[0].length - item[3].length; index++;
        while (index < lines.length) {
          const next = lines[index], nextItem = listAt(next);
          if (nextItem && nextItem[1].length === indent) break;
          if (next.trim() && (next.match(/^ */)[0].length < contentIndent)) break;
          if (!next.trim() && (!lines[index + 1] || lines[index + 1].match(/^ */)[0].length < contentIndent)) break;
          content.push(next.slice(contentIndent)); index++;
        }
        items.push('<li>' + blocks(content, depth + 1, citations, previews) + '</li>');
      }
      output.push('<' + tag + (ordered && start !== 1 ? ' start="' + start + '"' : '') + '>' + items.join('') + '</' + tag + '>'); continue;
    }
    const paragraph = [line]; index++;
    while (index < lines.length && lines[index].trim() && !startsBlock(lines, index)) paragraph.push(lines[index++]);
    output.push('<p>' + format(paragraph.join('\n')) + '</p>');
  }
  return output.join('');
}

export function renderChatMarkdown(text, hits, messageIndex, options = {}) {
  const citations=Array.isArray(hits) && hits.length && Number.isSafeInteger(messageIndex) && messageIndex>=0 ? {hits,messageIndex} : {};
  if (options.renderInlineMarker) citations.renderInlineMarker = options.renderInlineMarker;
  return '<div class="chat-markdown">' + blocks(String(text ?? '').replace(/\r\n?/g, '\n').split('\n'),0,citations,options.previews !== false) + '</div>';
}
