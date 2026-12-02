const NONE = Object.freeze({ requested: false, formats: Object.freeze([]) });
const FORMAT = /(?:\bword\b|\.?(?:docx)\b|\.doc\b|\bpdf\b)/gi;
const META_QUESTION = /^(?:(?:请问|请告诉我|能否告诉我|我想知道)\s*)?(?:为什么|为何|怎么|如何|什么是|怎样|where\b|why\b|what\b|how\b)/i;
const ACTION = /(?:生成|创建|建立|制作|导出|下载|另存|保存(?:成|为)|输出|写|撰写|起草|整理|转(?:成|为|换)|提供|可下载|\b(?:generate|create|make|export|download|save|write|draft|convert|produce|provide|downloadable)\b)/i;
const DIRECT_FORMAT_REQUEST = /(?:给我|我要|我需要|我想要|只要)(?:一份|一个|一篇|可下载的?|的|新建的?|能够下载的?|\s)*(?:word\b|\.?docx\b|pdf\b)/i;
const NEGATIVE = /(?:不要|不用|无需|不必|禁止|别)(?:再|给我|帮我|为我)?\s*(?:生成|创建|建立|制作|导出|下载|另存|保存|输出|提供|转换|转成|转为)?\s*(?:任何|一个|一份|成|为|的)?\s*$/;

function instructionText(text) {
  // Quoted source material is not a request to create a file. A quoted format
  // name, such as a “Word” file, may still be an argument to a real request.
  const quote = (whole, ...groups) => {
    const value = groups.find(group => typeof group === 'string') || '';
    return /^(?:word|\.?docx|\.?doc|\.?pdf)$/i.test(value.trim()) ? value.trim() : ' ';
  };
  return text.replace(/^\s*>[^\n]*$/gm, ' ')
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
    .replace(/`([^`\n]*)`/g, quote)
    .replace(/“([^”]*)”|‘([^’]*)’|"([^"\n]*)"|'([^'\n]*)'/g, quote);
}

function requestedFormats(text) {
  const result = [];
  for (const match of text.matchAll(FORMAT)) {
    const prefix = text.slice(Math.max(0, match.index - 40), match.index).split(/[，,。.!！?？;；\n]/).at(-1);
    if (NEGATIVE.test(prefix)) continue;
    const suffix = text.slice(match.index + match[0].length);
    const outputPrefix = /(?:生成|创建|建立|制作|导出|下载|另存|保存|输出|提供|给我|我要|我需要|我想要|只要|\b(?:generate|create|make|export|download|save|write|produce|provide)\b)/i.test(prefix);
    if (!outputPrefix && /^\s*(?:附件|文档|文件|论文|中的?|里的?|转(?:成|为)|转换)/.test(suffix)) continue;
    const format = /pdf/i.test(match[0]) ? 'pdf' : 'docx';
    if (!result.includes(format)) result.push(format);
  }
  return result;
}

function literalContent(question) {
  const marker = question.match(/(?:内容|正文)(?:就|只)?\s*(?:是|为|写成|写|如下)\s*[:：]?\s*/);
  if (!marker) return undefined;
  const value = question.slice(marker.index + marker[0].length).trim();
  if (!value) return undefined;
  const quoted = value.match(/^(?:“([\s\S]*)”|‘([\s\S]*)’|"([\s\S]*)"|'([\s\S]*)'|`([^`]+)`)\s*[。.!！]?$/);
  if (quoted) return quoted.slice(1).find(part => part !== undefined);
  // A short explicit value can be produced exactly. Topic descriptions and
  // instructions still go to the model so they are not mistaken for a draft.
  if (value.length > 160 || /[\n\r]/.test(value)) return undefined;
  if (/^(?:介绍|讨论|解释|分析|研究|关于|围绕|请|帮我|写|生成|润色|总结|概述|翻译|描述|比较|论述|阐述|包括|包含)|(?:字数|字体|字号|行距|格式要求|参考文献|要求|扩写|排版)/.test(value)) return undefined;
  if (/(?:论文|综述|文章|摘要|报告|开题|研究计划|主题|内容包括)/.test(value)) return undefined;
  return value;
}

/** Detect a requested deliverable without interpreting attachment instructions. */
export function documentExportRequest(question, options = {}) {
  if (typeof question !== 'string' || !question.trim()) return { ...NONE, formats: [] };
  const original = question.trim(), text = instructionText(original);
  const formats = requestedFormats(text);
  if (!formats.length || !(ACTION.test(text) || DIRECT_FORMAT_REQUEST.test(text)) || META_QUESTION.test(text)) return { ...NONE, formats: [] };
  // A report about a previous failure is a question, not a request to repeat it.
  if (/^(?:你(?:刚才|之前|上次)|上次|之前|刚才).{0,35}(?:说|回答|无法|不能|失败|报错)/.test(text)
      && !/(?:现在|重新|直接|这次|请)(?:帮我|给我|为我)?(?:生成|创建|导出|下载|写|制作)/.test(text)) return { ...NONE, formats: [] };
  const title = /(?:论文|手稿|\bpaper\b|\bmanuscript\b)/i.test(text) ? '论文'
    : /(?:综述|文献回顾|\breview\b)/i.test(text) ? '文献综述' : '文稿';
  const request = { requested: true, formats, source: 'model', title };
  const literalText = literalContent(original);
  if (literalText !== undefined && literalText.trim()) return { ...request, source: 'literal', literalText, title: '文档' };
  const previous = typeof options.previousText === 'string' ? options.previousText.trim() : '';
  const previousRequest = /(?:上一(?:轮|条|次)(?:的)?(?:回复|回答|正文|内容|文稿|论文)?|刚才(?:的)?(?:回复|回答|正文|内容|文稿|论文)|上面(?:的)?(?:回复|回答|正文|内容|文稿|论文)|以上(?:的)?(?:内容|回复|回答|正文|文稿|论文)|这(?:段|个|篇)(?:的)?(?:回复|回答|正文|内容|文稿|论文))/.test(text);
  const editing = /(?:改写|润色|修改|重写|扩写|补充|翻译|重新撰写|根据.{0,40}(?:写|起草|撰写|总结|提炼|分析)|(?:写|起草|撰写)(?:一篇|一份|一个|论文|综述|正文|摘要)|\b(?:write|draft|rewrite|polish|revise|summari[sz]e|translate)\b)/i.test(text);
  if (previous && previousRequest && !editing) return { ...request, source: 'previous', literalText: previous };
  return request;
}

export const DOCUMENT_EXPORT_CAPABILITY = '研迹网页已接入真实文件导出：回复下方提供“下载 Word”和“下载 PDF”，将本条已生成正文打包为 .docx 或 .pdf；导出在网页中完成，不需要模型自己创建附件，也不需要用户复制正文或运行代码。你不能代替网页声称文件已经生成、检查或下载；以实际下载结果为准。不得编造文件链接、附件、sandbox 路径或声称已经上传。';

/** Add only after the app has connected both real exporters. */
export function documentExportInstruction(request = {}) {
  if (!request.requested) return DOCUMENT_EXPORT_CAPABILITY;
  const formats = Array.isArray(request.formats) ? request.formats.filter(format => ['docx', 'pdf'].includes(format)) : [];
  const names = formats.map(format => format === 'pdf' ? 'PDF' : 'Word (.docx)').join('、') || 'Word / PDF';
  return DOCUMENT_EXPORT_CAPABILITY + `\n本轮用户要求可下载的 ${names} 文稿。请直接完成文稿正文，使用正常标题、自然段、列表或 Markdown 表格供网页排版；不要用代码块包裹整篇正文，也不要输出 RTF、HTML、Base64 或制文件教程。`
    + '不要沿用历史回复里“没有文件工具”“不能创建 .docx/.pdf”“只能复制到 Word”等过时判断。用户只要求精确文字时仅输出该文字，不扩写成解释或教程。'
    + '论文内容仍必须依据实际材料；不为生成文件编造实验数据、研究结果、参考文献或未提供的全文。材料不足时完成有依据的部分，缺口明确标为待补；完全缺少主题或正文时只问完成文稿所需的最关键问题。'
    + '只给出实际正文或必要澄清，不在正文里夹带“点击下载”“我已附上文件”等界面提示，网页会提供真实下载按钮。';
}
