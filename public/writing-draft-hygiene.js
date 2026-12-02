const REASONING_TAG = /(?<![\\`])<(\/?)(think|thinking|analysis|reasoning)(?:[ \t][^<>\r\n]*)?>(?!`)/gi;
const FINAL_SECTION = /(?:^|\r?\n)[ \t]*(?:#{1,6}[ \t]+(?:abstract|introduction|摘要|引言)[ \t]*(?=\r?$)|(?:final answer|final draft|最终正文|论文正文)[ \t]*[:：][ \t]*)/im;
const JSON_STRING = /"(?:[^"\\\r\n]|\\[^\r\n])*"/g;
const EDITORIAL_HEADING = /^(?:#{1,6}\s+)?(?:\*\*)?(?:writing (?:process|plan|notes)|drafting (?:process|plan|notes)|thought process|assistant notes|revision notes|notes for the author|how I (?:wrote|drafted|searched)|写作(?:过程|思路|计划|备注)|撰写(?:过程|思路)|答复思路|思考过程|模型思考|作者待办|给作者的备注|编辑备注)(?:\*\*)?(?:\s*[:：](?:\*\*)?[ \t]*(.*))?\s*$/i;
const SECTION_LINE = /^#{1,6}\s+|^(?:\*\*)?(?:abstract|introduction|(?:review )?methods?|results?|discussion|conclusions?|references|摘要|引言|研究方法|综述方法|结果|讨论|结论|参考文献)(?:\*\*)?\s*[:：]?$/i;
const EDITORIAL_INTRO = /^(?:here (?:is|are)|below (?:is|are))\s+(?:the|a|an|your)\s+(?:revised |updated |draft |polished )*(?:abstract|manuscript|draft|section|paragraph|paper)\s*[:：][ \t]*|^(?:以下|下面)(?:是|为)(?:修改后|修订后|改写后|润色后|更新后|拟写)的(?:摘要|正文|引言|稿件|段落|本节)\s*[:：][ \t]*/i;
const WRITING_ACTION = '(?:draft|write|rewrite|revise|polish|edit|structure|outline|organize|compose|generate|prepare|answer)';
const WRITING_TARGET = '(?:(?:this|the|your|an?) (?:abstract|draft|manuscript|paper|section|paragraph|response|answer|question|request))';
const ENGLISH_DRAFTING = new RegExp(`^(?:first,\\s*)?I (?:will|would|can|need to|plan to|am going to|should) (?:first )?${WRITING_ACTION}\\b.{0,100}\\b${WRITING_TARGET}\\b`, 'i');
const ENGLISH_SEARCH_NOTE = new RegExp(`^(?:first,\\s*)?I (?:first )?(?:searched|looked for|looked up|checked|reviewed|read|found)\\b.*\\b(?:to|before I|in order to) ${WRITING_ACTION}\\b.{0,60}\\b${WRITING_TARGET}\\b`, 'i');
const CHINESE_DRAFTING = /^(?:首先[，、 ]*)?我(?:会|将|先|打算|计划|需要|应当|要|准备)(?:先|再)?(?:起草|撰写|写出|改写|重写|润色|梳理|组织|完善|补写|给出).{0,24}(?:摘要|论文|稿件|正文|引言|本节|章节|段落|答复|回答)/;
const CHINESE_SEARCH_NOTE = /^(?:首先[，、 ]*)?我(?:先|刚才|已经|刚刚)?(?:在.{1,35}?)?(?:查找|查阅|搜集|找到|搜索|检索|筛选|看了|读了).*(?:以便|为了|用于|用来|再来|来)(?:起草|撰写|写出|改写|润色|完善|补充|回答).{0,18}(?:摘要|论文|稿件|正文|引言|本节|章节|段落|问题)/;
const CHINESE_SEARCH_PURPOSE = /^为了(?:起草|撰写|改写|润色|完善|补充|回答).{0,18}(?:摘要|论文|稿件|正文|引言|本节|章节|段落|问题)[，、 ]*我(?:先|刚才|已经|刚刚)?(?:在.{1,35}?)?(?:查找|查阅|搜集|找到|搜索|检索|筛选|看了|读了)/;
const PENDING = /\[(?:(?:待补(?:充)?|待核实(?:来源)?|待验证)(?=\s*[:：\]])|TODO\b)[^\]\r\n]*\]/gi;
const CITATION = /\[来源[:：][^\]\r\n]+\]/gi;
const TOKEN = new RegExp(`(?:${PENDING.source}|${CITATION.source})`, 'gi');
const CITATION_COMPLEMENT = /(?:\b(?:report(?:s|ed)?|find(?:s|ing)?|found|show(?:s|ed)?|demonstrat(?:e|es|ed)|suggest(?:s|ed)?|stat(?:e|es|ed)|conclud(?:e|es|ed)|indicat(?:e|es|ed)|argu(?:e|es|ed)|not(?:e|es|ed))\s+that|\bdescrib(?:e|es|ed)\s+as|报告称|结果表明|研究发现|研究显示|指出|描述为|分别为|具体为)\s*[:：]?\s*$/i;
const PENDING_COMPLEMENT = /(?:\b(?:is|are|was|were|be|for|of|from|to|between|with|by|equals?|included|enrolled|recruited|defined as|at least|at most)|为|共|纳入|招募|包含|等于|超过|不少于|不超过)\s*$/i;
const CLAUSE_END = /^\s*(?:$|[,.!?;:，。！？；：、)]|(?:and|but|or|whereas|although|while|with|under|respectively)\b|但是|而|并且|且|不过)/i;
const sentences = new Intl.Segmenter('en', {granularity:'sentence'});

function removeReasoning(text, notes, searchable = text) {
  const blocks = [];
  const active = [];
  let start = 0;
  for (const tag of searchable.matchAll(REASONING_TAG)) {
    const name = tag[2].toLowerCase();
    if (!tag[1]) {
      if (!active.length) start = tag.index;
      active.push(name);
    } else if (active.at(-1) === name) {
      active.pop();
      if (!active.length) blocks.push([start, tag.index + tag[0].length]);
    }
  }
  if (active.length) {
    const openEnd = text.indexOf('>', start) + 1;
    const trailing = text.slice(openEnd);
    const final = FINAL_SECTION.exec(trailing);
    blocks.push([start, final ? openEnd + final.index + (final[0].includes('#') ? 0 : final[0].length) : text.length]);
  }
  if (!blocks.length) return text;
  notes?.push({kind:'reasoning', text:'已移出模型推理标签内的内容，请核对正文是否完整。'});
  for (const [from, to] of blocks.reverse()) text = text.slice(0, from) + text.slice(to);
  return text;
}

function removeEditorialSections(text, notes) {
  const lines = text.split('\n');
  const output = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const heading = EDITORIAL_HEADING.exec(line.trim());
    if (!heading) {
      output.push(line);
      continue;
    }
    const markdown = /^\s*#{1,6}\s+/.test(line);
    const note = [heading[1] || line.trim()];
    let boundary = index + 1;
    while (boundary < lines.length && !SECTION_LINE.test(lines[boundary].trim())) boundary++;
    if (boundary < lines.length) {
      note.push(...lines.slice(index + 1,boundary));
      index = boundary - 1;
    } else if (markdown || output.some(line => line.trim() && !SECTION_LINE.test(line.trim()))) {
      note.push(...lines.slice(index + 1));
      index = lines.length - 1;
    } else if (!heading[1]) {
      while (index + 1 < lines.length && lines[index + 1].trim()) note.push(lines[++index]);
    }
    notes.push({kind:'editorial', text:note.join('\n').trim()});
  }
  return output.join('\n');
}

function removePendingMarkers(text) {
  return text.replace(new RegExp(`[ \\t]*(${PENDING.source})[ \\t]*`, 'gi'), (match, marker, offset, input) => {
    const prefix = input[offset - 1];
    const suffix = input[offset + match.length];
    const touchesSpace = match.length !== marker.length;
    return touchesSpace && prefix && suffix && /[\p{L}\p{N}\])]/u.test(prefix) && /[\p{L}\p{N}[(]/u.test(suffix) ? ' ' : '';
  });
}

function cleanProseBlock(block, notes, removePending) {
  const masked = block.replace(TOKEN, match => 'x'.repeat(match.length));
  let next = '';
  for (const {index, segment} of sentences.segment(masked)) {
    const sentence = block.slice(index, index + segment.length);
    const raw = sentence.trim();
    const intro = EDITORIAL_INTRO.exec(raw)?.[0];
    if (intro) notes.push({kind:'editorial', text:intro.trim()});
    const prose = intro ? sentence.replace(intro, '') : sentence;
    const visible = prose.trim();
    if ([ENGLISH_DRAFTING, ENGLISH_SEARCH_NOTE, CHINESE_DRAFTING, CHINESE_SEARCH_NOTE, CHINESE_SEARCH_PURPOSE].some(rule => rule.test(visible))) {
      notes.push({kind:'editorial', text:visible});
      continue;
    }
    const pending = [...prose.matchAll(PENDING)];
    for (const marker of pending) notes.push({kind:'pending', text:marker[0]});
    const orphan = [...prose.matchAll(CITATION)].some(marker => {
      const before = prose.slice(0, marker.index);
      const after = prose.slice(marker.index + marker[0].length);
      return CITATION_COMPLEMENT.test(before) && CLAUSE_END.test(after);
    });
    const missing = removePending && pending.some(marker => {
      const before = prose.slice(0, marker.index);
      return CITATION_COMPLEMENT.test(before) || PENDING_COMPLEMENT.test(before);
    });
    if (orphan || missing) {
      notes.push({kind:'incomplete', text:visible});
      continue;
    }
    if (removePending && pending.length) {
      const cleaned = removePendingMarkers(prose);
      if (/[\p{L}\p{N}]/u.test(cleaned)) next += cleaned;
    } else next += prose;
  }
  return next;
}

/** Strip explicit thinking blocks before parsing a structured model response. */
export function stripWritingReasoning(value) {
  const source = typeof value === 'string' ? value : '';
  const searchable = source.replace(JSON_STRING, literal => 'x'.repeat(literal.length));
  return removeReasoning(source, undefined, searchable).trim();
}

/** Keep research prose and return drafting commentary for the manuscript review. */
export function cleanWritingDraft(value, {removePending = false} = {}) {
  const notes = [];
  const source = typeof value === 'string' ? value.replace(/\r\n?/g,'\n') : '';
  const text = removeEditorialSections(removeReasoning(source, notes), notes)
    .split(/\n[ \t]*\n/)
    .map(block => cleanProseBlock(block, notes, removePending).trim())
    .filter(Boolean).join('\n\n');
  return {text, notes};
}
