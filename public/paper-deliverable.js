// Only explicit, complete output boundaries (or an author's confirmed edit) are
// safe to export. Historical heading extraction is a suggestion, never consent.
const SECTIONS = Object.freeze({abstract:'摘要',introduction:'引言',methods:'方法',results:'结果',discussion:'讨论',conclusion:'结论'});
const MAX_DRAFT_CHARACTERS = 400000;
const BODY_END = '[/YANJI_PAPER_BODY]';
const NOTES_START = '[YANJI_PAPER_NOTES]';
const NOTES_END = '[/YANJI_PAPER_NOTES]';
const aliases = Object.freeze({
  abstract:['摘要','abstract'],
  introduction:['引言','绪论','前言','introduction'],
  methods:['方法','研究方法','材料与方法','实验方法','methods','methodology','materials and methods'],
  results:['结果','研究结果','results'],
  discussion:['讨论','discussion'],
  conclusion:['结论','conclusion','conclusions'],
});
const sectionValid = value => typeof value === 'string' && Object.hasOwn(SECTIONS,value);
const result = (body='',notes='',complete=false,source='none',needsConfirmation=false) => ({body,notes,complete,source,needsConfirmation});
const textValue = value => typeof value === 'string' ? value.replace(/\r\n?/g,'\n').trim() : '';
const markerLines = section => [`[YANJI_PAPER_BODY:${section}]`,BODY_END,NOTES_START,NOTES_END];

/** A short transport contract: the reader sees prose; the app owns packaging. */
export function paperOutputInstruction(sectionId) {
  if(!sectionValid(sectionId))return '';
  return `论文正文与说明的输出约定（本轮${SECTIONS[sectionId]}）：\n` +
    `1. 仅把用户所要的${SECTIONS[sectionId]}正文放在下列独立行标记之间，最多一个正文块；标记内容必须原样使用：\n[YANJI_PAPER_BODY:${sectionId}]\n这里直接写可用于论文的章节正文\n${BODY_END}\n` +
    `2. 需要说明修改理由、提醒待补信息、提出问题或回答关于写作方法的咨询时，另放在可选的说明块中：\n${NOTES_START}\n这里写说明或问题\n${NOTES_END}\n` +
    '3. 正文块内不放“下面是…”“我为你…”等对话开场，不放修改说明、写作建议、待办清单、下载提示或对用户的追问。正文必要的事实缺口可保留明确占位，不编造事实。\n' +
    '4. 只有咨询、追问或尚无可写正文时，仅输出说明块，不能为填充正文块而生成示例数据或把建议伪装成论文。\n' +
    '5. 不用代码围栏包裹上述标记或整段文稿，不输出 JSON。网页与导出文档会提供章节总标题，正文块内不重复“摘要”“引言”等章节总标题；保留结构式摘要的目的、方法、结果、结论等必要小标题，以及用户需要的公式、表格和引用。标记不是论文内容，网页会分开展示正文与说明，并只导出正文。';
}

function linesWithFenceState(text) {
  let fence=null;
  return text.split('\n').map((line,index)=>{
    const before=!!fence,match=line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if(match){
      if(!fence)fence={character:match[1][0],length:match[1].length};
      else if(match[1][0]===fence.character&&match[1].length>=fence.length&&!match[2].trim())fence=null;
    }
    return {line,index,inFence:before||!!match};
  });
}

function removeMarkers(text,{streaming=false,sectionId='abstract'}={}) {
  const lines=text.split('\n').filter(line=>!/^\s*\[\/?YANJI_PAPER_[^\n\]]*\]\s*$/.test(line));
  if(streaming&&lines.length){
    const tail=lines.at(-1).trim();
    if(tail&&markerLines(sectionId).some(marker=>marker.startsWith(tail)))lines.pop();
    else if(/^\s*\[\/?YANJI_PAPER_[^\]\n]*$/.test(lines.at(-1)))lines.pop();
  }
  return lines.join('\n').trim();
}

function protocolReply(text,sectionId,streaming) {
  const records=linesWithFenceState(text),start=`[YANJI_PAPER_BODY:${sectionId}]`;
  const bodyStarts=records.filter(item=>/^\[YANJI_PAPER_BODY:[a-z]+\]$/.test(item.line.trim()));
  const bodyEnds=records.filter(item=>item.line.trim()===BODY_END);
  const notesStarts=records.filter(item=>item.line.trim()===NOTES_START);
  const notesEnds=records.filter(item=>item.line.trim()===NOTES_END);
  const validTokens=new Set(markerLines(sectionId));
  const protocolRecords=records.filter(item=>item.line.includes('YANJI_PAPER_')||item.line.trim()&&markerLines(sectionId).some(marker=>marker.startsWith(item.line.trim())));
  const invalid=protocolRecords.some(item=>item.inFence||!validTokens.has(item.line.trim()));
  const bodyStart=bodyStarts[0],bodyEnd=bodyEnds[0],notesStart=notesStarts[0],notesEnd=notesEnds[0];
  const singleBody=bodyStarts.length===1&&bodyStart.line.trim()===start&&!bodyStart.inFence;
  const validNotes=notesStarts.length===notesEnds.length&&notesStarts.length<=1&&(!notesStart||notesStart.index<notesEnd.index);
  const notesOutsideBody=!notesStart||!bodyStart||!bodyEnd||notesEnd?.index<bodyStart.index||notesStart.index>bodyEnd.index;
  if(!invalid&&singleBody&&bodyEnds.length===1&&bodyStart.index<bodyEnd.index&&validNotes&&notesOutsideBody){
    const body=records.slice(bodyStart.index+1,bodyEnd.index).map(item=>item.line).join('\n').trim();
    const notes=removeMarkers(records.filter(item=>item.index<bodyStart.index||item.index>bodyEnd.index).map(item=>item.line).join('\n'),{sectionId,streaming});
    if(body)return result(body,notes,!streaming,'marked',false);
    return result('',notes,false,'none',false);
  }
  // A notes-only answer is deliberately not a manuscript. Never fall back to
  // headings inside that block, even when the answer discusses an abstract.
  if(!invalid&&!bodyStarts.length&&!bodyEnds.length&&notesStarts.length===1&&validNotes){
    return result('',removeMarkers(text,{sectionId,streaming}),!streaming,'none',false);
  }
  // During a live stream, reveal only the provisional body after its exact
  // opening boundary; incomplete/faulty output never becomes exportable.
  const candidateEnd=bodyEnd?.index??notesStart?.index??records.length;
  const candidateTokens=records.slice(bodyStart?.index+1||0,candidateEnd).filter(item=>item.line.includes('YANJI_PAPER_'));
  const onlyPartialTail=candidateTokens.every(item=>streaming&&item.index===records.length-1&&markerLines(sectionId).some(marker=>marker.startsWith(item.line.trim())));
  if(singleBody&&bodyEnds.length<=1&&(!bodyEnd||bodyEnd.index>bodyStart.index)&&notesStarts.length<=1&&notesEnds.length<=1&&notesOutsideBody&&onlyPartialTail){
    const body=removeMarkers(records.slice(bodyStart.index+1,candidateEnd).map(item=>item.line).join('\n'),{sectionId,streaming});
    const outside=records.filter(item=>item.index<bodyStart.index||item.index>=candidateEnd).map(item=>item.line).join('\n');
    return result(body,removeMarkers(outside,{sectionId,streaming}),false,'marked',!streaming&&!!(body||outside.trim()));
  }
  return result('',removeMarkers(text,{sectionId,streaming}),false,'unconfirmed',!streaming&&!!text);
}

function normalizedLabel(value) {
  return value.trim().replace(/[:：]\s*$/,'').replace(/\s+/g,' ')
    .replace(/^(?:(?:第[一二三四五六七八九十\d]+章)|(?:[一二三四五六七八九十]+|\d+(?:\.\d+)*)(?:[.、．)）]|\s))\s*/,'')
    .replace(/\s*[（(](?:正文|草稿|修订稿|修改稿|draft|revised)[)）]\s*$/i,'')
    .replace(/(?:正文|草稿|修订稿|修改稿)$/,'').trim().toLowerCase();
}
function labelSection(label) {
  const normalized=normalizedLabel(label);
  return Object.keys(aliases).find(id=>aliases[id].includes(normalized))||'';
}
const NOTE_LABELS = /^(?:修改说明|修改建议|修改理由|写作说明|写作建议|补充说明|说明|备注|注释|温馨提示|提示|待补(?:充)?(?:信息|材料|内容|项)?|需要补充(?:的信息|的材料)?|后续建议|下一步|参考文献|关键词|notes?|explanations?|writing notes?|revision notes?|editorial notes?|comments?|suggestions?|missing information|references|key ?words)$/i;
const STRUCTURED_ABSTRACT = /^(?:背景|目的|研究目的|方法|结果|结论|background|objectives?|aims?|purpose|methods?|results?|conclusions?)$/i;
const STRUCTURE_START = /^(?:背景|目的|研究目的|background|objectives?|aims?|purpose)$/i;

function heading(line) {
  const raw=line.trim();
  let match=raw.match(/^(#{1,6})\s+(.+?)\s*#*$/);
  if(match)return {label:match[2],level:match[1].length,remainder:'',kind:'markdown'};
  match=raw.match(/^(\*\*|__)(.+?)\1\s*[:：]?\s*(.*)$/);
  if(match)return {label:match[2],level:2,remainder:match[3],kind:'bold'};
  match=raw.match(/^([^:：]{1,80})[:：]\s*(.*)$/);
  if(match&&(labelSection(match[1])||NOTE_LABELS.test(normalizedLabel(match[1]))||STRUCTURED_ABSTRACT.test(normalizedLabel(match[1]))))return {label:match[1],level:2,remainder:match[2],kind:'label'};
  if(labelSection(raw)||NOTE_LABELS.test(normalizedLabel(raw)))return {label:raw,level:1,remainder:'',kind:'plain'};
  return null;
}

function historicalReply(text,sectionId,streaming) {
  const records=linesWithFenceState(text),candidates=[];
  for(const item of records){
    if(item.inFence)continue;
    const found=heading(item.line);
    if(found&&labelSection(found.label)===sectionId)candidates.push({...item,heading:found});
  }
  if(candidates.length!==1)return result('',text,!streaming,'unconfirmed',!streaming&&!!text);
  const start=candidates[0],prefix=start.heading.remainder?[start.heading.remainder]:[];
  let end=records.length,structured=false,contentStarted=!!prefix.length;
  for(let index=start.index+1;index<records.length;index++){
    const item=records[index];if(item.inFence)continue;
    const found=heading(item.line),label=found&&normalizedLabel(found.label);
    if(found&&NOTE_LABELS.test(label)){end=index;break;}
    if(found&&sectionId==='abstract'&&STRUCTURED_ABSTRACT.test(label)){
      if(!contentStarted&&STRUCTURE_START.test(label))structured=true;
      // Colon labels are part of structured prose. Same-level headings need
      // a preceding purpose/background heading; otherwise they may be a new
      // full-paper section and must end the proposed abstract.
      if(found.kind==='label'||structured){contentStarted=true;continue;}
    }
    if(found&&(found.level<=start.heading.level||labelSection(found.label))){end=index;break;}
    if(item.line.trim())contentStarted=true;
  }
  const body=[...prefix,...records.slice(start.index+1,end).map(item=>item.line)].join('\n').trim();
  const notes=[...records.slice(0,start.index),...records.slice(end)].map(item=>item.line).join('\n').trim();
  if(!body)return result('',text,!streaming,'unconfirmed',!streaming&&!!text);
  return result(body,notes,!streaming,'heading',!streaming);
}

/** Parse model text without executing HTML or inferring prose intent. */
export function parsePaperReply(value,sectionId,{streaming=false}={}) {
  const text=textValue(value);
  if(!sectionValid(sectionId)||!text)return result('',text,false,'none',false);
  const tail=text.split('\n').at(-1).trim();
  const partial=streaming&&tail&&markerLines(sectionId).some(marker=>marker.startsWith(tail));
  if(text.includes('YANJI_PAPER_')||partial)return protocolReply(text,sectionId,streaming);
  return historicalReply(text,sectionId,streaming);
}

/** Preserve only an explicit, nonempty author-confirmed draft for this turn. */
export function safePaperDraft(value,sectionId) {
  if(!sectionValid(sectionId)||!value||typeof value!=='object'||Array.isArray(value))return undefined;
  if(!['sectionId','text','confirmed'].every(key=>Object.hasOwn(value,key))||value.sectionId!==sectionId||value.confirmed!==true||typeof value.text!=='string'||value.text.length>MAX_DRAFT_CHARACTERS)return undefined;
  const text=textValue(value.text);
  return text?{sectionId,text,confirmed:true}:undefined;
}

/** Use the saved message section, never the composer's current selection. */
export function resolvePaperDeliverable(message) {
  if(!message||typeof message!=='object'||!Object.hasOwn(message,'workspace')||message.workspace!=='paper'||!Object.hasOwn(message,'paperSection')||!sectionValid(message.paperSection)||message.role&&message.role!=='assistant')return result();
  const streaming=message.status==='generating',draft=safePaperDraft(message.paperDraft,message.paperSection);
  if(draft)return result(draft.text,textValue(message.text)===draft.text?'':parsePaperReply(message.text,message.paperSection,{streaming}).notes,!streaming,'confirmed',false);
  if(message.documentExport?.source==='literal'&&message.documentExport.plain===true){
    const body=textValue(message.text);return result(body,'',!!body&&!streaming,'literal',false);
  }
  return parsePaperReply(message.text,message.paperSection,{streaming});
}
