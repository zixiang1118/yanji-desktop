// Accept the plain and Markdown label forms produced by both writing workflows.
export function manuscriptKeywordPrefix(text) {
  const match = /^([ \t　]*)(\*\*|__)?(关[ \t　]*键[ \t　]*[词字]|key[ \t]*words|index[ \t]+terms)(\*\*|__)?([ \t　]*[:：—–-])(\*\*|__)?/i.exec(text);
  if (!match || (match[4] && match[6])) return null;
  const wholeLine = match[2] && !match[4] && !match[6] && text.trimEnd().endsWith(match[2]);
  if (!wholeLine && match[2] !== (match[4] || match[6])) return null;
  const termsEnd = wholeLine ? text.trimEnd().length - match[2].length : text.length;
  return {start:match[1].length,end:match[0].length,termsEnd,label:match[3]+match[5],english:/^[a-z]/i.test(match[3])};
}

function formatLine(nodes) {
  const line = nodes.map(node => node.type === 'text' ? node.text : '\uFFFC').join('');
  const prefix = manuscriptKeywordPrefix(line);
  if (!prefix) return nodes;
  let offset = 0;
  return nodes.flatMap(node => {
    const start = offset;
    offset += node.type === 'text' ? node.text.length : 1;
    if (node.type !== 'text') return [node];
    const run = (from,to,bold) => {
      let text = node.text.slice(Math.max(0,from-start),Math.max(0,to-start));
      if (bold) text = text.replace(/[*_]/g,'');
      if (!text) return [];
      const marks = (node.marks || []).filter(mark => mark.type !== 'bold');
      if (bold) marks.push({type:'bold'});
      return [{type:'text',text,...(marks.length && {marks})}];
    };
    return [...run(start,prefix.start,false),...run(prefix.start,prefix.end,true),...run(prefix.end,prefix.termsEnd,false)];
  });
}

export function formatManuscriptKeywordParagraph(node) {
  if (node.type !== 'paragraph' || node.attrs?.keywordFormatted || !node.content?.length) return node;
  const content = [], line = [];
  for (const child of node.content) {
    if (child.type !== 'hardBreak') line.push(child);
    else {
      content.push(...formatLine(line),child);
      line.length = 0;
    }
  }
  content.push(...formatLine(line));
  if (content.length === node.content.length && content.every((child,index) => child === node.content[index])) return node;
  // After the initial formatting, user changes to these runs take precedence.
  return {...node,attrs:{...node.attrs,keywordFormatted:true},content};
}

export function formatManuscriptKeywords(doc) {
  if (!doc?.content) return doc;
  return {...doc,content:doc.content.map(formatManuscriptKeywordParagraph)};
}
