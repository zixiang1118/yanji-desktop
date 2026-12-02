import { sanitizeFigureSvg } from './figure-output.js';

const oneLine = (value, limit = 6000) => (Array.isArray(value) ? value.join('；') : typeof value === 'string' ? value : '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, limit);

/** Small, serializable author requirements. These remain preferences, never evidence. */
export function normalizeFigureBrief(input = {}) {
  const value = input && typeof input === 'object' ? input : {};
  return {
    type: ['diagram', 'chart', 'illustration'].includes(value.type) ? value.type : 'auto',
    purpose: oneLine(value.purpose, 1000),
    language: value.language === 'en' ? 'en' : 'zh',
    ratio: ['portrait', 'square'].includes(value.ratio) ? value.ratio : 'landscape',
    paperMode: value.paperMode === true || value.paperMode === 'true',
    referenceStrategy: value.referenceStrategy === 'single' ? 'single' : 'synthesis',
    referenceFidelity: value.referenceFidelity === 'balanced' ? 'balanced' : 'close',
    pptxLayout: value.pptxLayout === 'wide' ? 'wide' : 'original',
    required: oneLine(value.required), preserve: oneLine(value.preserve), style: oneLine(value.style, 2000)
  };
}

function animationFormat(question) {
  const motion = /动画|动效|动起来|会动的|动态(?:图|演示|流程|可视化)|\b(?:animate|animated|animating|animations?|motion graphics)\b/i;
  if (!motion.test(question)) return null;
  const explanation = /^(?:(?:请|帮我|请你|能否|给我)\s*)*(?:解释|讲解|说明|分析|介绍|比较|讨论|总结|为什么|怎么|如何|什么是|想了解)|^(?:(?:please|can you|could you)\s+)*(?:explain|describe|review|why|what|how)\b|(?:动画|HTML|CSS|SMIL).{0,18}(?:实现原理|怎么写|如何实现)/i;
  if (explanation.test(question)) return 'text';
  const noMotion = /(?:不要|无需|不用|不需要)\s*(?:做|加|生成|播放)?\s*(?:任何)?(?:动画|动效)|\b(?:no animations?|without animation|do not animate)\b/i;
  const otherOutput = /(?:输出|导出|交付|下载|保存为|另存为|生成|画|绘制|做|保留)\s*(?:为\s*)?(?:一[张幅份版个]\s*)?静态(?:的)?\s*(?:SVG|图|插画|示意图)|(?:输出|导出|交付|下载|保存为|另存为)\s*(?:为\s*)?(?:SVG|PNG|JPE?G|GIF|MP4|PPTX?|Python)\b|(?:使用|用)\s*Python\b|\b(?:export|output|deliver|save)\s+(?:as\s+)?(?:SVG|PNG|JPE?G|GIF|MP4|PPTX?|Python)\b/i;
  return noMotion.test(question) || otherOutput.test(question) ? null : 'html';
}

/** The user's task wins over stored preferences and selected methods. */
export function detectFigureTask(question = '', brief = {}, skillIds = []) {
  const q = String(question || '').trim();
  const b = normalizeFigureBrief(brief);
  const result = (kind, format, reason) => ({ isFigure: kind !== 'text', kind, format, reason });
  const drawingVerb = /(?:绘制|画出|画一|画个|绘图|出图|作图|做一.{0,5}图|生成.{0,16}(?:图片|图像|插画|示意图|结构图|流程图|图形摘要|海报|曲线图|柱状图|统计图)|(?:draw|render|generate|create|make)\b[^.!?\n]{0,65}\b(?:image|photo|illustration|diagram|figure|chart|plot)|用.{0,12}(?:生成|画))/i.test(q);
  const textTask = /(?:润色|改写|撰写|审稿|预审|评审|翻译|统计解释|核对引用|引用核对|文献梳理|写一|写个|写出|帮我写|写作|总结|摘要|解释|分析|比较|评价|检查|审查|如何|怎么|为什么|建议|讨论|谈谈|讲解|说明|列出|polish|rewrite|review|translate|summari[sz]e|explain|critique)/i.test(q);
  const onlyText = /(?:不要|无需|不用|不需要).{0,5}(?:绘图|画图|出图|图片|SVG|代码|修改|改动|编辑|调整)|(?:只|仅).{0,4}(?:文字|文本|润色|改写|审稿|翻译)|(?:写|编写|润色|改写|翻译|生成).{0,40}(?:提示词|\bprompt\b)|\b(?:text only|do not (?:draw|edit|change|modify)|no images?)\b/i.test(q);
  const motionFormat = animationFormat(q);
  if (!onlyText && motionFormat === 'html') return result('animation', 'html', '使用对话模型生成可在回复中预览的 HTML 动画。');
  if (onlyText || motionFormat === 'text' || (textTask && !drawingVerb)) return result('text', 'text', '按本轮文字任务处理，所选绘图 Skill 只辅助内容核对。');
  const imageRequest = /(?:照片|摄影|写实|插画|插图|图像生成|图片生成|生图|文生图|真实图片|图像模型|生图模型|生成图片|生成图像|生成一张图|画一张图|photoreal|\bphoto\b|\billustration\b|\bimage\b)/i.test(q);
  const explicitImage = /(?:生成|绘制|画|制作|输出).{0,18}(?:照片|写实|插画|PNG|JPEG|位图|真实图片|图片|图像)|(?:图片|图像|生图)模型.{0,10}(?:生成|画)|(?:generate|render|create|make)\b[^.!?\n]{0,40}\b(?:image|photo|illustration)\b/i.test(q);
  const diagram = /(?:流程图|结构图|架构图|概念图|关系图|机制图|示意图|矢量|\bSVG\b|diagram|flowchart|schematic|architecture)/i.test(q);
  const chart = /(?:曲线|柱状|折线|散点|箱线|误差棒|误差条|热图|热力图|统计图|数据图|结果图|趋势图|饼图|面积图|直方图|小提琴|\bchart\b|\bplot\b)/i.test(q)
    || drawingVerb && /\b(?:matplotlib|seaborn|Python)\b/i.test(q);
  const editFigure = /(?:配色|布局|模块|箭头|字体|图中|图内|标签|上一版|参考图|这张图|此图|这幅图|插图)/.test(q) && /(?:改|调|保留|修改|缩|放大|重绘|编辑|美化|换|移动|edit|change)/i.test(q);
  const asksFigure = drawingVerb || imageRequest || editFigure || diagram || chart;
  if (!asksFigure) return result('text', 'text', '本轮没有明确绘图请求，直接完成当前研究任务。');
  if (chart) {
    const python = /\b(?:matplotlib|seaborn)\b|(?:用|使用|提供|输出|编写|给出)\s*Python\b|\bPython\s*(?:代码|脚本|code\b|script\b)|\b(?:in|with|using)\s+Python\b/i.test(q);
    return result('chart', python ? 'python' : 'svg', '使用对话模型按所给数据绘制图表。');
  }
  if (/(?:可编辑|editable).{0,16}(?:pptx?|powerpoint)|(?:pptx?|powerpoint).{0,16}(?:可编辑|editable)/i.test(q)) return result('diagram', 'svg', '先生成可编辑矢量图，再导出原生 PPT 对象。');
  if (b.paperMode) return result('illustration', 'image', '论文主图模式，结合研究内容与参考图生成。');
  if (explicitImage || (imageRequest && !diagram)) return result('illustration', 'image', '本轮要求图片或插画。');
  if (diagram) return result('diagram', 'svg', '结构与关系采用可编辑 SVG。');
  if (b.type === 'illustration') return result('illustration', 'image', '按绘图要求生成科研插画。');
  if (b.type === 'chart' || skillIds.includes('matplotlib') || skillIds.includes('scientific-visualization')) return result('chart', 'svg', '使用对话模型按所给数据绘制图表。');
  return result('diagram', 'svg', '采用可编辑 SVG 表达模块与关系。');
}

export function isChartDataFollowup(question, reply, attachments = []) {
  if (reply?.role !== 'assistant' || reply.figureTask?.kind !== 'chart' || !reply.figureTask.needsInput) return false;
  const text = String(question || '').trim();
  const hasTable = attachments.some(item => ['csv', 'xlsx'].includes(item.type));
  if (!text) return hasTable;
  if (hasTable && /^(?:(?:请)?(?:就用|使用|用|按|根据|见|详见|这是)\s*)?(?:这[份个])?(?:附件|表格|文件|数据|CSV|XLSX)[。.!！]?$/i.test(text)) return true;
  const task = detectFigureTask(text);
  if (task.isFigure || task.reason.startsWith('按本轮文字')) return false;
  if (/^(?:就|请)?用?(?:一组)?示例数据(?:就行|即可|吧)?[。.!！]?$/.test(text)) return true;
  if ((text.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g)?.length || 0) < 2) return false;
  return /^[\d\s.+\-−%,，、;；:：()[\]{}|]+$/u.test(text)
    || /^(?:数据|数值|测量值|时间|读数|[xy](?:轴|值)?)\s*[:：=]/i.test(text)
    || /^第\s*\d+\s*(?:天|周|月|次|年|组)\s*[:：为]?\s*[+-]?\d/.test(text)
    || text.includes('\n') && /(?:^|\n)\s*\|?[^,\n\t|]{1,40}[,\t|]\s*[+-]?\d/.test(text);
}

/** A configured and enabled image service can supply raster artwork. */
export function resolveFigureServiceTask(task, service = {}, { question = '', outputPreference = 'auto', preserveSvg = false } = {}) {
  if (!task.isFigure || task.format === 'html') return task;
  if (task.kind === 'chart') return ['svg', 'python', 'text'].includes(outputPreference) ? { ...task, format: outputPreference } : task;
  const explicitVector = /(?:\bSVG\b|矢量|(?:可编辑|editable).{0,16}(?:pptx?|powerpoint)|(?:pptx?|powerpoint).{0,16}(?:可编辑|editable))/i.test(question);
  if (['svg', 'python', 'text'].includes(outputPreference)) return { ...task, kind: 'diagram', format: outputPreference };
  if (explicitVector || preserveSvg) return { ...task, kind: 'diagram', format: 'svg' };
  if (task.format === 'svg' && service.enabled === true) return { ...task, kind: 'illustration', format: 'image', reason: '科研示意图使用已配置的图片模型，结合绘图要求与参考图生成。' };
  if ((task.format === 'image' || task.kind === 'illustration') && service.enabled !== true) {
    return { ...task, format: 'svg', reason: '使用对话模型生成可预览的 SVG 图片。' };
  }
  return task;
}

/** Attached references make generic drawing requests actionable; explicit media/text choices win. */
export function resolveReferenceFigureTask(question,task,refs=[],service={}) {
  if(task.format==='html'||task.reason?.startsWith('论文主图模式'))return task;
  if(!refs.length||task.kind==='chart'||task.reason?.startsWith('按本轮文字'))return task;
  const q=String(question||'');
  if(/(?:写实|照片|摄影|位图|\bPNG\b|\bJPEG\b|photoreal|photograph)/i.test(q))return task;
  if(service.enabled&&task.format==='image')return task;
  if(task.isFigure||/(?:绘制|生成|画|重绘|制作|\bdraw\b|\bcreate\b|\bgenerate\b)/i.test(q))return {...task,isFigure:true,kind:'diagram',format:'svg',reason:'结合参考图片生成可编辑科研图。'};
  return task;
}

export function buildFigureBriefPrompt(brief = {}, task = {}) {
  const b = normalizeFigureBrief(brief);
  if (!task.isFigure) return '';
  if (task.format === 'html') return [
    '本轮交付完整的独立 HTML 动画。HTML 是本轮交付格式，绘图 Skill 可辅助内容和布局。',
    '将从 <!doctype html> 到 </html> 的文档放入一个标记为 html 的 Markdown 围栏。图形使用内联 SVG 或 HTML 元素，动画使用同一文档内的 CSS @keyframes 或 SVG SMIL。',
    '让动画打开即可播放，在不同宽度的预览区内保持完整可读。所有样式与图形都包含在文件中，无需 JavaScript、外部图片、样式表、字体或网络请求。',
    '用持续可见的移动、旋转或形态变化体现用户要求的动作。使用资料支持的关系与数值，缺少数据时用示意表现，保持原图已明确的内容和标签。'
  ].join('\n');
  if (task.kind === 'chart') return [
    `本轮图表要求：按用户指定的图形表达数据。图内语言为${b.language === 'en' ? '英文' : '中文'}，画面为${{ landscape: '横向', portrait: '纵向', square: '正方形' }[b.ratio]}。`,
    b.purpose && `用途：${b.purpose}。`,
    b.required && `必须包含：${b.required}。`,
    b.preserve && `必须保留：${b.preserve}。`,
    b.style && `视觉参考：${b.style}。`,
    '优先使用用户消息、附件或对话已有的数据，保留数值、顺序和单位。数学曲线可按用户提供的函数计算。使用与数据匹配的坐标刻度，标清轴名、单位及必要的图例。不要补造实测值、误差或统计结果。',
    '需要实际数据而材料未提供时，用普通文字在对话中询问所需数据，用户可以直接粘贴数值或表格。用户只指定图形类型且未要求使用实际数据时，可以直接绘制示例，并在图中标注“示例数据”。用户明确要求模拟时，标注“模拟数据”。',
    task.format === 'svg' ? '在数据足以绘图时，直接在一个标记为 svg 的 Markdown 围栏中返回完整、可渲染的 SVG。根节点带 xmlns、width、height、viewBox，不使用脚本、嵌入图像或外部资源。' : task.format === 'python' ? '按要求提供完整的可运行 Python 绘图脚本，明确数据来源和单位。只有实际执行后才可声称完成计算或生成图像。' : '按用户要求用文字说明图表结构、数据含义或仍需补充的内容。'
  ].filter(Boolean).join('\n');
  const kind = { diagram: '结构/流程/机制示意图', illustration: '图片/插画' }[task.kind] || '科研图';
  return [
    `本次绘图要求：${kind}。先从用户本轮问题、附件与已给证据中确定科学实体、关系、数值及依据，再排版。`,
    ...(task.kind === 'illustration' && task.format === 'svg' ? ['直接把完整图片放在一个标记为 svg 的 Markdown 围栏中。用 SVG 路径、形状、填色和渐变画出用户描述的主体与场景；按要求绘制场景和风格，图注可放在围栏外。'] : []),
    `用途：${b.purpose || '按本轮需求，优先清楚传达科学内容'}；图内语言：${b.language === 'en' ? '英文' : '中文'}；画面：${{ landscape: '横向', portrait: '纵向', square: '正方形' }[b.ratio]}。`,
    b.required ? `必须包含：${b.required}` : '必须包含：用户明确要求的实体和关系；资料不足时只询问影响科学含义的关键缺口。',
    b.preserve ? `必须保留：${b.preserve}` : '编辑既有图时保留已经正确的科学内容、模块对应关系与术语。',
    b.style ? `视觉参考：${b.style}。风格参考只影响呈现，不能据此补造科学结论。` : '视觉要求：统一字体、色觉友好配色、充分留白；按最终使用尺寸检查可读性。',
    '证据约束：把材料明确支持的事实、合理推断和待确认内容分开。缺少数据时不得虚构实验结果、误差、样本量或机制；不要声称看过未实际传入的图片。',
    task.format === 'svg' ? 'SVG 交付：完整且可独立渲染，根节点带 xmlns、width、height、viewBox。逻辑模块使用稳定语义 id（如 module-input、module-method、label-output、connector-method-output），模块边框与标签放在同一 g 中。局部修改沿用原有 id，只改被要求的部分。不得使用外部资源、script、foreignObject 或 image。文字独立可编辑，不转路径。避免文字重叠、越界、连线穿字；附对应图注。' : task.format === 'python' ? '定量交付：只用用户给出的真实数据。代码应完整可运行，显式声明数据文件、列名、单位、统计与误差定义，并导出图像。只有获得实际运行结果后才可声称已完成计算或已出图；无数据先列必要缺口。' : task.format === 'text' ? '对话模型交付：根据用户本轮要求提供构图方案、说明或可编辑的 SVG / 绘图代码。本轮按文字或代码交付，不调用图片生成接口；不得声称已调用图片生成接口、生成位图或修改原始图片。若提供代码，明确尚未执行；可按模型实际能力说明限制。' : '图片交付：使用实际生图/图片编辑能力，参考图与用途一起传入。编辑时明确列出保持不变的内容和本次唯一修改目标。标签与箭头优先单独成层，检查文字、科学关系和裁切；不要用文本或 SVG 假装已调用生图。',
    '交付前自查：要求是否齐全，事实与图注是否一致；只陈述实际完成的检查，科学正确性仍需结合原文核对。'
  ].join('\n');
}

const messageChars = message => {
  try { return JSON.stringify(message).length; } catch { return 0; }
};

/** Drop whole old user/assistant turns; never slice a live attachment, SVG or image part. */
export function buildBudgetedMessages(messages, { maxChars = 100000 } = {}) {
  if (!Array.isArray(messages)) return { messages: [], omitted: 0, estimatedChars: 0 };
  const budget = Number.isFinite(maxChars) && maxChars > 0 ? maxChars : 100000;
  const valid = messages.filter(message => message && typeof message.role === 'string');
  const systems = valid.filter(message => ['system', 'developer'].includes(message.role));
  const turns = [];
  for (const message of valid) {
    if (['system', 'developer'].includes(message.role)) continue;
    if (message.role === 'user') turns.push([message]);
    else if (turns.length) turns.at(-1).push(message);
  }
  if (!turns.length) return { messages: systems, omitted: valid.length - systems.length, estimatedChars: systems.reduce((n, m) => n + messageChars(m), 0) };
  const kept = [turns.at(-1)];
  let estimatedChars = [...systems, ...kept[0]].reduce((n, m) => n + messageChars(m), 0);
  for (let i = turns.length - 2; i >= 0; i--) {
    const cost = turns[i].reduce((n, m) => n + messageChars(m), 0);
    if (estimatedChars + cost > budget) break;
    kept.unshift(turns[i]);
    estimatedChars += cost;
  }
  const output = [...systems, ...kept.flat()];
  return { messages: output, omitted: valid.length - output.length, estimatedChars };
}

function labelOf(element) { return oneLine(element.textContent, 80).replace(/\s+/g, ' '); }
function timed(promise, milliseconds, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); })]).finally(() => clearTimeout(timer));
}
async function loadImage(svg) {
  const image = new Image();
  try {
    await timed(new Promise((resolve, reject) => {
      image.onload = resolve; image.onerror = () => reject(new Error('SVG 无法在浏览器中渲染。'));
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    }), 6000, 'SVG 渲染检查超时。');
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('SVG 渲染尺寸无效。');
    return image;
  } catch (error) { image.src = ''; throw error; }
}

/** Actual isolated image rendering, then a separate inert SVG tree for text metrics. */
export async function inspectFigureSvg(svg, { requiredLabels = [] } = {}) {
  const issues = [];
  const issue = (severity, code, message) => { if (!issues.some(item => item.code === code && item.message === message)) issues.push({ severity, code, message }); };
  let host;
  try {
    const clean = sanitizeFigureSvg(svg);
    const parsed = new DOMParser().parseFromString(clean, 'image/svg+xml');
    const root = parsed.documentElement;
    const [minX, minY, width, height] = root.getAttribute('viewBox').split(/\s+/).map(Number);
    const content = labelOf(root).toLowerCase();
    for (const label of Array.isArray(requiredLabels) ? requiredLabels : [requiredLabels]) {
      const value = oneLine(label, 1000);
      if (value && !content.includes(value.toLowerCase())) issue('warning', 'required-label', `未找到必需标签“${value}”，请核对图中内容。`);
    }
    const image = await loadImage(clean);
    // Drawing confirms canvas compatibility. No unsanitized markup is ever mounted.
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1200 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) issue('warning', 'canvas-unavailable', '浏览器未提供画布，已检查图像加载，未完成像素检查。');
    else {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let visible = false;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) { visible = true; break; }
      if (!visible) issue('error', 'empty-render', 'SVG 可加载，但渲染结果没有可见内容。');
    }
    canvas.width = 0; canvas.height = 0; image.src = '';
    host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true'); host.inert = true;
    host.style.cssText = 'position:fixed;left:-30000px;top:0;opacity:0;pointer-events:none;contain:layout style;z-index:-2147483648;';
    const measured = document.importNode(root, true);
    host.append(measured); document.body.append(host);
    if (document.fonts?.ready) await timed(document.fonts.ready, 1500, '字体加载超时。').catch(() => issue('warning', 'font-timeout', '字体尚未加载完成，文字尺寸检查可能需要刷新重试。'));
    measured.getBoundingClientRect();
    const texts = Array.from(measured.querySelectorAll('text')).filter(node => !node.closest('defs,clipPath,marker,mask') && labelOf(node));
    const boxes = [];
    for (const node of texts.slice(0, 400)) {
      let box;
      try {
        const local = node.getBBox();
        const nodeTransform = node.getCTM(), rootTransform = measured.getCTM();
        const transform = nodeTransform && rootTransform ? rootTransform.inverse().multiply(nodeTransform) : null;
        if (!transform || local.width <= 0 || local.height <= 0) continue;
        const points = [[local.x, local.y], [local.x + local.width, local.y], [local.x, local.y + local.height], [local.x + local.width, local.y + local.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(transform));
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        box = { node, label: labelOf(node), x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys), area: (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)), rotated: Math.abs(transform.b) > 0.001 || Math.abs(transform.c) > 0.001 };
      } catch { issue('warning', 'metrics-unavailable', '部分文字无法测量，请在预览中核对排版。'); continue; }
      const tolerance = Math.max(2, Math.min(width, height) * 0.003);
      if (box.x < minX - tolerance || box.y < minY - tolerance || box.right > minX + width + tolerance || box.bottom > minY + height + tolerance) issue('warning', 'text-outside', `文字“${box.label}”可能超出画布。`);
      boxes.push(box);
    }
    if (texts.length > 400) issue('warning', 'metrics-limit', '文字超过 400 个，仅检查前 400 个，建议简化图面。');
    // Aggregate each <text>, never compare its own tspans. Rotated boxes and
    // deliberate identical shadow/halo labels are too ambiguous for this check.
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.rotated || b.rotated || a.label === b.label || a.node.contains(b.node) || b.node.contains(a.node)) continue;
      const overlapX = Math.min(a.right, b.right) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
      if (overlapX > 2 && overlapY > 3 && overlapX * overlapY / Math.min(a.area, b.area) > 0.32) issue('warning', 'text-overlap', `文字“${a.label}”与“${b.label}”可能重叠，请核对排版。`);
      if (issues.filter(item => item.code === 'text-overlap').length >= 12) break;
    }
  } catch (error) {
    issue('error', 'render-failed', `图形检查失败：${oneLine(error?.message || 'SVG 不可渲染。', 300)}`);
  } finally { host?.remove(); }
  const status = issues.some(item => item.severity === 'error') ? 'failed' : issues.length ? 'warning' : 'passed';
  return { status, issues, summary: status === 'passed' ? '已通过 SVG 渲染、画布与文字排版检查；科学内容仍需结合原文核对。' : status === 'warning' ? `已完成渲染检查，有 ${issues.length} 项需要核对。` : '图形未通过渲染检查，请修复后使用。', checkedAt: new Date().toISOString() };
}

export function buildFigureRepairPrompt(report = {}) {
  const issues = Array.isArray(report.issues) ? report.issues : [];
  return [
    '请修复上一版图形中下列具体问题，返回一份完整可独立渲染的 SVG 代码块。保留所有已经正确的科学实体、数值、关系、文字和稳定语义 id。只改与缺陷相关的排版或语法，不添加新事实，不重新设计其他部分。',
    ...issues.map((issue, index) => `${index + 1}. ${oneLine(issue.message, 1000)}`),
    '重叠检查是保守提示：先判断是否为实际遮挡；若确有问题，优先增加间距或调整模块/标签位置。原文不足时保留并标记待核对，不编造内容。不要声称已通过浏览器检查，后续由系统重新验收。'
  ].join('\n');
}

/** Render a sanitized SVG into a bounded PNG data URL for optional vision review. */
export async function svgToDataUrl(svg, { maxSize = 1600 } = {}) {
  const cleaned = sanitizeFigureSvg(svg);
  const image = await loadImage(cleaned);
  const limit = Math.max(128, Math.min(2400, Number(maxSize) || 1600));
  const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器不支持图像渲染。');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally { image.src = ''; canvas.width = 0; canvas.height = 0; }
}
