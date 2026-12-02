const DEFAULT_PAGE = {
  width:595.3,height:841.9,top:72,right:72,bottom:72,left:72,columns:1,columnGap:36,header:35.4,footer:35.4,
};

const BODY_STYLE = {
  font:'Times New Roman',eastAsiaFont:'宋体',size:12,bold:false,italic:false,color:'000000',align:'left',
  before:0,after:6,firstIndent:0,leftIndent:0,rightIndent:0,lineHeight:1.5,lineRule:'auto',
};
const ROLE_STYLE = {
  body:{},
  title:{size:18,bold:true,align:'center',after:12},
  heading1:{size:15,bold:true,eastAsiaFont:'黑体',before:12},
  heading2:{size:13,bold:true,eastAsiaFont:'黑体',before:12},
  heading3:{bold:true,eastAsiaFont:'黑体',before:12},
};

const ABSTRACT_INDENT = {leftIndent:36,rightIndent:36};

export const DEFAULT_ACADEMIC_PDF_LAYOUT = {
  page:{width:612,height:792,top:62,right:108,bottom:72,left:108,columns:1,header:39,footer:33},
  pageNumbers:true,numberHeadings:true,threeLineTable:true,
  styles:{
    body:{size:10,font:'Times New Roman',eastAsiaFont:'宋体',align:'justify',lineHeight:11.5,lineRule:'exact',after:6},
    title:{size:18,bold:true,align:'left',lineHeight:21,lineRule:'exact',after:19},
    authors:{size:10,align:'center',after:3},
    affiliation:{size:10,align:'center',after:2},
    team:{size:10,align:'center',after:3},
    abstractLabel:{size:11,bold:true,align:'center',before:12,after:7},
    abstract:{...ABSTRACT_INDENT,align:'justify',lineHeight:11.5,lineRule:'exact',after:6},
    keywordsLabel:{...ABSTRACT_INDENT,size:9,bold:true,before:3,after:2},
    keywords:{...ABSTRACT_INDENT,size:9,lineHeight:11,lineRule:'exact',after:6},
    heading1:{size:11.5,bold:true,eastAsiaFont:'宋体',before:13,after:6},
    heading2:{size:10.5,bold:true,eastAsiaFont:'宋体',before:7,after:4},
    heading3:{size:10,bold:true,eastAsiaFont:'宋体',before:5,after:3},
    referencesHeading:{size:11.5,bold:true,before:13,after:6},
    reference:{size:9.5,lineHeight:11,lineRule:'exact',after:4},
    figureCaption:{size:9,lineHeight:11,lineRule:'exact',before:4,after:7},
    tableCaption:{size:9,lineHeight:11,lineRule:'exact',before:4,after:4},
    tableText:{size:9,lineHeight:11,lineRule:'exact'},
  },
};

export function templatePage(page) {
  const geometry = {...DEFAULT_PAGE,...page};
  const fitMargins = (first,second,dimension) => {
    const total = geometry[first] + geometry[second];
    if (total <= dimension - 54) return;
    const scale = (dimension - 54) / total;
    geometry[first] *= scale;
    geometry[second] *= scale;
  };
  fitMargins('left','right',geometry.width);
  fitMargins('top','bottom',geometry.height);
  const available = geometry.width - geometry.left - geometry.right;
  if (available < geometry.columns * 65) geometry.columns = 1;
  if (geometry.columns > 1) geometry.columnGap = Math.min(geometry.columnGap,(available - geometry.columns * 65) / (geometry.columns - 1));
  return {...geometry,columnWidth:(available - geometry.columnGap * (geometry.columns - 1)) / geometry.columns};
}

export function templateParagraphStyle(styles, role) {
  const body = {...BODY_STYLE,...styles?.body};
  if (role === 'body') return body;
  return {...body,align:'left',firstIndent:0,firstIndentChars:undefined,leftIndent:0,rightIndent:0,lineHeight:1.25,lineRule:'auto',
    ...ROLE_STYLE[role],...styles?.[role]};
}

const SECTION_NAMES = [
  [/^(?:abstract|摘要)$/i,['abstract']],
  [/^(?:introduction|background|引言|前言|绪论|研究背景)$/i,['introduction']],
  [/^(?:(?:materials?\s+and\s+)?methods?|methodology|(?:research|experimental|study)\s+(?:design|methods?)|材料(?:与|和)方法|方法|研究方法|实验方法|实验设计|研究设计)$/i,['methods']],
  [/^(?:(?:results?|findings?)\s+(?:and|&)\s+discussion|结果(?:与|和|及)讨论)$/i,['results','discussion']],
  [/^(?:results?|findings?|experimental results|结果|实验结果|研究结果)$/i,['results']],
  [/^(?:discussion|讨论|分析与讨论)$/i,['discussion']],
  [/^(?:conclusions?|conclusions? and future work|结论|总结|结论与展望)$/i,['conclusion']],
  [/^(?:references|bibliography|参考资料|参考文献)$/i,['references']],
];

function chapterKey(text) {
  const label = text.replace(/^(?:section\s+)?(?:\d+(?:\.\d+)*|[IVXLCDM]+)(?:[.、:：)）]\s*|\s+)(?=\S)/i,'')
    .replace(/^(?:第[一二三四五六七八九十\d]+[章节]|[一二三四五六七八九十]+[、.．])\s*/u,'')
    .replace(/[：:。.]$/u,'').trim();
  return SECTION_NAMES.find(([pattern]) => pattern.test(label))?.[1];
}

export function templateChapterHeadings(reference) {
  if (!reference) return [];
  const labels = reference.layout?.headings?.length ? reference.layout.headings : reference.text.split('\n').flatMap(line => {
    const heading = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) return [{text:heading[2],level:heading[1].length}];
    const text = line.trim();
    return text.length <= 100 && chapterKey(text) ? [{text,level:reference.layout?.styles ? 1 : 2}] : [];
  });
  const seen = new Set();
  return labels.flatMap(({text,level}) => {
    const ids = chapterKey(text);
    if (!ids || ids.some(id => seen.has(id))) return [];
    ids.forEach(id => seen.add(id));
    return [{ids,text,level:Math.min(3,Math.max(1,level))}];
  });
}

export function orderTemplateChapters(ids, headings) {
  const matched = headings.flatMap(heading => {
    const present = heading.ids.filter(id => ids.includes(id));
    return present.length ? [{...heading,ids:present}] : [];
  });
  const assigned = new Set(matched.flatMap(heading => heading.ids));
  let index = 0, skip = 0;
  return ids.flatMap(id => {
    if (!assigned.has(id)) return [{ids:[id]}];
    if (skip) { skip--; return []; }
    const match = matched[index++];
    skip = match.ids.length - 1;
    return [match];
  });
}
