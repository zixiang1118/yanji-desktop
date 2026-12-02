import {desktopAccessButtonMarkup} from './desktop-access.js';
import {modelReasoningOptions,supportsDeepSeekThinking} from './model-reasoning.js';
import {resolveModelContextWindow} from './context-meter.js';
import {getModelVersion,modelSourceLabel} from './model-identity.js';
import { MAX_FIGURE_REFERENCES, selectGenerationReferences, REFERENCE_ROLES, referenceRole, referenceRoleLabel, parseStyleResponse, referenceAnalysisPrompt, buildReferenceStylePrompt, parseStyleReview, styleReviewPrompt } from './figure-reference-style.js';
import { normalizeFigureBrief, detectFigureTask, resolveReferenceFigureTask, resolveFigureServiceTask, buildFigureBriefPrompt, buildBudgetedMessages, inspectFigureSvg, buildFigureRepairPrompt, svgToDataUrl } from './figure-workflow.js';
import { extractFigureSvg, sanitizeFigureSvg } from './figure-output.js';
import { requestChat } from './model-client.js';
import { renderChatMarkdown, hasInteractiveCode } from './chat-markdown.js';
import { getModels, getSelectedModel, getModelKey } from './model-store.js';
import { getDrawingService, saveDrawingService, getDrawingKey, clearDrawingKey, generateDrawingImage, saveFigureMedia, getFigureMedia, mediaToDataUrl, getFigureMediaObjectUrl, exportFigureMedia, importFigureMedia } from './drawing-services.js';
import {QWEN_IMAGE_PRESET,ZHIPU_IMAGE_PRESET,OPENAI_IMAGE_PRESET,resolveImageProtocol} from './figure-image-adapter.js';
import {buildScientificImagePrompt} from './figure-image-prompt.js';
import {checkDrawingConnection} from './drawing-services.js';
import { parseChartCsv, buildDataChart } from './data-charts.js';
import { parseMoleculeSdf } from './molecule-data.js';
import { openMoleculeViewer, savedMolecule, downloadMolecule } from './molecule-viewer.js';
import { hydrateInlineMolecules, previewInlineMolecule, disposeInlineMolecule } from './molecule-inline.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let config, brief = normalizeFigureBrief({}), references = [], referenceBusy = false, pendingRevision = null, chartTable = null, chartSource = '', chartOptions = {}, chartResult = null;
let vectorization = null;
try { brief = normalizeFigureBrief(JSON.parse(localStorage.getItem('yanji-figure-brief-v1') || '{}')); } catch {}
try { references = JSON.parse(sessionStorage.getItem('yanji-reference-draft-v1') || '[]').filter(r => r && typeof r.id === 'string').slice(0, MAX_FIGURE_REFERENCES); } catch {}
const svgIcon = name => config?.icon(name) || '';
const button = (action, label, extra = '') => `<button type="button" class="figure-work-button" data-action="fw-${action}" ${extra}>${label}</button>`;
const select = (name, label, items, value) => `<label class="figure-work-field"><span>${label}</span><select name="${name}" id="fw-${name}">${items.map(([id, text]) => `<option value="${esc(id)}" ${value === id ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
const input = (name, label, value = '', extra = '') => `<label class="figure-work-field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${extra}></label>`;
const area = (name, label, value = '', placeholder = '') => `<label class="figure-work-field"><span>${label}</span><textarea name="${name}" rows="3" maxlength="2500" placeholder="${placeholder}">${esc(value)}</textarea></label>`;
function persistReferences() { try { sessionStorage.setItem('yanji-reference-draft-v1', JSON.stringify(references)); } catch {} }
function setError(form, message) { const node = form.querySelector('[role="alert"]'); if (node) node.textContent = message; else config.toast(message); }
function currentMessage(index) { return config.getChat()?.messages?.[Number(index)]; }
function briefDialog() {
  config.modal('绘图要求', '明确内容、用途和需要保持的部分。简单任务可以保持自动。', 'layers', `<form id="fw-brief-form"><div class="figure-work-grid">${select('paperMode','绘图模式',[['false','常规绘图'],['true','论文主图 · 参考图归纳与精细构图']],String(brief.paperMode))}${select('referenceStrategy','参考方式',[['synthesis','归纳多图共性'],['single','以第一张样式图为主']],brief.referenceStrategy)}${select('type', '绘图类型', [['auto','自动判断'],['diagram','流程 / 架构 / 机制示意'],['chart','真实数据图'],['illustration','科研插画 / 图形摘要']], brief.type)}${select('purpose','使用场景',[['paper','论文配图'],['presentation','答辩 / 汇报'],['overview','阅读与研究梳理']],brief.purpose || 'paper')}${select('language','图内语言',[['zh','中文'],['en','英文']],brief.language)}${select('ratio','画面比例',[['landscape','横向'],['portrait','纵向'],['square','方形']],brief.ratio)}</div>${area('required','必须包含的模块、标签或关系',brief.required,'每行写一项。不要填入尚无依据的结论。')}${area('preserve','必须保留 / 不允许改变的内容',brief.preserve,'例如：模块名称、数据值、箭头方向保持不变')}${select('pptxLayout','PPT 导出比例',[['original','保持原图比例'],['wide','16:9 汇报页面（居中留白）']],brief.pptxLayout)}${select('referenceFidelity','参考样式贴合程度',[['close','尽量贴近参考图'],['balanced','参考风格，灵活调整布局']],brief.referenceFidelity)}${input('style','配色、布局或参考样式',brief.style,'maxlength="500" placeholder="例如：白底蓝灰配色、分层结构、标签简短"')}<p class="figure-work-note">要求会用于后续绘图。资料不足时先补关键材料；纯文字任务仍按文字完成。</p><div role="alert" class="form-error"></div><div class="modal-footer">${button('reset-brief','恢复自动')}<button type="button" class="secondary-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">保存要求</button></div></form>`, '', true);
}
function serviceDialog() {
  const service = getDrawingService();
  config.modal('绘图与看图服务', '默认使用当前对话模型，也可以单独配置图片生成和图片理解服务。', 'settings', `<form id="fw-service-form"><div class="figure-work-options">${button('qwen-preset','百炼中国内地 · 千问 3.0 Pro')}${button('zhipu-preset','智谱 AI · CogView-4')}${button('openai-preset','OpenAI · GPT Image')}</div><div class="figure-work-note">默认由当前对话模型生成可预览的 SVG 图片。启用专用图片服务并填写会话 Key 后，可生成或编辑位图。千问模板使用百炼北京 Key。百炼北京图片服务通过研迹后端转发；Key、绘图要求和参考图仅用于本次请求，后端不保存。其他服务继续由浏览器直接调用，需允许跨域。Key 仅保存在当前标签页，不进入备份。</div><label class="figure-work-checkbox"><input type="checkbox" name="enabled" ${service.enabled ? 'checked' : ''}>启用专用图片模型生成和编辑位图</label>${input('baseUrl','图片服务 Base URL',service.baseUrl,'type="url" placeholder="https://api.openai.com/v1" maxlength="2000"')}${input('model','图片模型 ID',service.model,'placeholder="填写图片服务提供的模型 ID" maxlength="200"')}${select('protocol','图片接口',[['auto','自动匹配（千问 / Seedream / Images）'],['qwen','千问（百炼官方接口）'],['zhipu','智谱 CogView（仅文字生图）'],['multipart','Images 编辑接口（文件上传）'],['json','Images 生成接口（JSON 参考图）'],['gemini','Gemini 原生图片接口']],service.protocol)}<p id="fw-zhipu-note" class="figure-work-note" hidden>CogView-4 仅支持文字生图，不能使用参考图或修改原图。其他厂商模型的能力与尺寸限制请以其文档为准。</p><p id="fw-qwen-note" class="figure-work-note" hidden>千问 3.0 Pro 支持文字生图和最多 3 张参考图。自动尺寸使用约 2K 输出，质量由模型决定。每位用户填写自己的百炼北京 Key，费用由该 Key 所属账户承担。可将地址替换为本人的北京业务空间兼容地址。</p>${input('apiKey','图片服务 API Key',getDrawingKey(),'type="password" autocomplete="off" maxlength="5000"')}<div>${button('check-bailian','检查百炼连接（不生图）')}</div><p id="fw-connection-status" class="figure-work-note" role="status" aria-live="polite"></p><div class="figure-work-grid">${select('quality','生成质量',[['auto','自动'],['low','快速草稿'],['medium','标准'],['high','高质量']],service.quality)}${select('size','输出尺寸',[['auto','自动'],['1536x1024','横向 1536 × 1024'],['1024x1536','纵向 1024 × 1536'],['1024x1024','方形 1024 × 1024'],['2560x1440','横向 2560 × 1440 · 千问'],['2848x1600','横向 2K · Seedream'],['1728x2304','纵向 1728 × 2304'],['2048x2048','方形 2K']],service.size)}</div>${select('visionModelId','参考图片理解 / 图形重建模型',[['','参考图片使用当前对话模型'],...getModels().map(model => [model.id,modelSourceLabel(model)])],service.visionModelId)}<p class="figure-work-note">参考图片默认发送给当前对话模型，模型需支持图片输入。也可另选看图模型并填写它的会话 Key；另选后还用于生成图片的图形重建与辅助复核。在线编辑与可编辑 PPT 重建需要模型支持图片输入和 SVG 文本输出。图片编辑可能影响参考图其他区域，请核对修改结果。</p><div role="alert" class="form-error"></div><div class="modal-footer">${button('clear-service-key','清除图片 Key')}<button type="button" class="secondary-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">保存配置</button></div></form>`, '', true);
  updateImageServiceForm();
}
function updateImageServiceForm(form=document.querySelector('#fw-service-form')) {
  if(!form)return;
  const values=Object.fromEntries(new FormData(form)),protocol=resolveImageProtocol(values),qwen=protocol==='qwen',zhipu=protocol==='zhipu';
  form.querySelector('#fw-qwen-note').hidden=!qwen;form.querySelector('#fw-zhipu-note').hidden=!zhipu;
  const quality=form.elements.namedItem('quality');quality.disabled=qwen||zhipu;if(qwen||zhipu)quality.value='auto';
}
function toolbarMarkup(busy = false) {
  const changed = brief.paperMode || brief.type !== 'auto' || brief.required || brief.preserve || brief.style;
  return `<button type="button" class="figure-work-launch ${changed ? 'active' : ''}" data-action="fw-menu" aria-label="绘图要求、参考图片与数据绘图" title="绘图要求、参考图片与真实数据图" ${busy ? 'disabled' : ''}>${svgIcon('target')}<span>绘图</span></button><input id="fw-reference-files" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden>`;
}
function referenceMarkup() {
  if (!references.length && !referenceBusy && !pendingRevision) return '';
  return `<div class="figure-reference-tray">${pendingRevision ? `<span class="figure-reference-chip">基于原图修改${button('cancel-revision','×','aria-label="取消原图修改"')}</span>` : ''}${references.map((ref, i) => `<span class="figure-reference-chip"><button type="button" class="reference-open" data-action="fw-view-reference" data-id="${esc(ref.id)}" aria-label="查看参考图 ${esc(ref.name)}"><img class="figure-reference-thumb" data-figure-media="${esc(ref.id)}" alt="${esc(ref.name)}"></button><span>${esc(ref.name)}</span><select aria-label="参考图片用途：${esc(ref.name)}" data-reference-index="${i}">${REFERENCE_ROLES.map(([id,label])=>`<option value="${id}" ${referenceRole(ref.role)===id?'selected':''}>${label}</option>`).join('')}</select>${button('remove-reference','×',`data-id="${esc(ref.id)}" aria-label="移除参考图片：${esc(ref.name)}"`)}</span>`).join('')}${referenceBusy ? '<span class="figure-work-note" role="status">正在读取参考图片…</span>' : ''}</div>`;
}
function menuDialog() {
  config.modal('科研绘图', '先明确科学内容，再生成、检查和修改图片。', 'layers', `<div class="figure-work-options">${button('paper-mode',svgIcon('layers')+'论文主图 · 多图归纳与精细构图')}${button('brief',svgIcon('edit')+'绘图要求 · 类型、语言、必含内容')}${button('gallery',svgIcon('layers')+'科研参考图库 · 10 张论文样图 + 36 张模板')}${button('choose-reference',svgIcon('attach')+'上传参考图片 · PNG / JPEG / WebP')}${button('molecule',svgIcon('layers')+'分子 3D · 旋转、缩放与导出')}${button('chart',svgIcon('layers')+'真实数据绘图 · 上传 CSV')}${button('service',svgIcon('settings')+'绘图与看图服务')}${button('metrics',svgIcon('check')+'查看绘图反馈与检查记录')}</div><p class="figure-work-note">直接在对话中描述要画的图片或图表，当前对话模型会生成可预览的图形。也可手动上传 CSV 绘图，或配置专用图片模型生成位图。</p>`, `<div class="modal-footer"><button type="button" class="primary-button" data-action="close-modal">关闭</button></div>`, true);
}
async function addReferences(files) {
  if (referenceBusy) return;
  referenceBusy = true; config.render();
  try {
    for (const file of Array.from(files)) {
      if (references.length >= MAX_FIGURE_REFERENCES) { config.toast('最多同时使用 10 张参考图片'); break; }
      const meta = await saveFigureMedia(file, {name:file.name,role:'reference'}); references.push({...meta,role:'style'}); persistReferences();
    }
    config.toast('参考图片已保存在本地；发送时按配置用于看图或图片编辑');
  } catch (error) { config.toast(error.message); }
  finally { referenceBusy = false; config.render(); }
}
async function galleryDialog() {
  const {openFigureGallery}=await import('./figure-gallery.js');
  openFigureGallery({modal:config.modal,getReferences:()=>references,
    async onSelect(item,asset){
      if(referenceBusy)throw Error('正在读取参考图，请稍后再试。');
      if(references.length>=MAX_FIGURE_REFERENCES)throw Error('已选 10 张参考图，请先在输入框上方移除一张。');
      if(references.some(r=>r.galleryId===item.id))return;
      referenceBusy=true;
      try{
        const blob=asset instanceof Blob?asset:await (await fetch(await svgToDataUrl(asset,{maxSize:1600}))).blob();
        const extension=blob.type==='image/jpeg'?'jpg':blob.type==='image/webp'?'webp':'png';
        const media=await saveFigureMedia(blob,{name:item.title+'.'+extension,role:'reference'});
        references.push({...media,role:'style',galleryId:item.id});persistReferences();config.render();
        config.toast('已加入参考；发送绘图要求时会一同分析样式');
      }finally{referenceBusy=false;config.render();}
    },
    async onTemplate(item,svg){
      const {openFigureEditor}=await import('./figure-editor.js');config.closeModal();
      openFigureEditor({svg,onSave(value){config.insertFigure({text:'基于“'+item.title+'”的可编辑示意模板。请替换示例标签与关系为自己的研究内容。\n```svg\n'+value+'\n```',source:'科研参考图库 · 原创模板',figureTask:{isFigure:true,kind:'diagram',format:'svg'},figureBrief:{...brief}});}});
    }
  });
}
function rememberVersion(message, label = '修改前') {
  const original = extractFigureSvg(message.editedSvg || message.text || '');
  const version = {id:crypto.randomUUID(),label,at:new Date().toISOString(),svg:original || '',media:message.figureMedia ? {...message.figureMedia} : null};
  message.figureVersions = [...(message.figureVersions || []),version].slice(-5);
}
function applySvg(message, svg, label) { rememberVersion(message,label); message.editedSvg = sanitizeFigureSvg(svg); message.figureEditedAt = new Date().toISOString(); message.figureReport = null; }
function recolorDialog(index) {
  config.modal('只调整配色', '模块、连线、文字与数据值保持不变。', 'edit', `<div class="figure-work-options">${[['blue','蓝灰配色'],['green','青绿配色'],['gray','黑白灰配色']].map(([palette,label])=>button('apply-palette',label,`data-index="${index}" data-palette="${palette}"`)).join('')}</div>`);
}
function recolor(svg, palette) {
  const palettes={blue:['#285fd8','#eaf1ff','#496585','#8ea8cf'],green:['#168477','#e7f5f1','#3d6660','#83afa4'],gray:['#333333','#f2f2f2','#666666','#aaaaaa']};
  const colors=palettes[palette] || palettes.blue, document=new DOMParser().parseFromString(sanitizeFigureSvg(svg),'image/svg+xml'), mapping=new Map();
  for (const node of document.querySelectorAll('*')) for (const attribute of ['fill','stroke','stop-color']) {
    const value=node.getAttribute(attribute);if(!value || /^(none|transparent|white|black|#fff(?:fff)?|#000(?:000)?|url\()/i.test(value))continue;
    if(!mapping.has(value))mapping.set(value,colors[mapping.size%colors.length]);node.setAttribute(attribute,mapping.get(value));
  }
  return sanitizeFigureSvg(new XMLSerializer().serializeToString(document));
}
function revisionDialog(index) {
  const message=currentMessage(index), svg=message&&extractFigureSvg(message.editedSvg||message.text||'');
  if(!message || (!svg&&!message.figureMedia))return;
  const document=svg?new DOMParser().parseFromString(svg,'image/svg+xml'):null;
  const groups=document?[...document.querySelectorAll('g[id]')].slice(0,100).map(group=>[group.id,group.id+' · '+(group.querySelector('text')?.textContent||'图形组').slice(0,35)]):[];
  config.modal('描述这次修改', svg?'原图会保留为版本，选定模块之外的部分保持不变。':'原图会保留为版本；图片编辑后请核对未要求更改的区域。', 'edit', `<form id="fw-revision-form" data-index="${index}">${svg?select('target','修改范围',[['','整图布局（保留原文与科学关系）'],...groups],''):''}${area('instruction','修改要求','','例如：把这个模块里的文字缩短，保留其余内容')}<div role="alert" class="form-error"></div><div class="modal-footer">${desktopAccessButtonMarkup()}<button type="button" class="secondary-button" data-action="close-modal">取消</button><button type="submit" class="primary-button">带入对话修改</button></div></form>`, '', true);
}
function patchTarget(original, candidate, target) {
  if(!target)return candidate;
  const before=new DOMParser().parseFromString(sanitizeFigureSvg(original),'image/svg+xml'),after=new DOMParser().parseFromString(sanitizeFigureSvg(candidate),'image/svg+xml');
  const find=(doc,id)=>[...doc.querySelectorAll('[id]')].find(node=>node.id===id);
  const old=find(before,target),replacement=find(after,target);if(!old||!replacement)throw Error('模型没有返回选定模块，原图已保留，请重新描述修改。');
  if(replacement.tagName.toLowerCase()!=='g')throw Error('修改结果不是有效的模块分组');
  const outside=new Set([...before.querySelectorAll('[id]')].filter(node=>node!==old&&!old.contains(node)).map(node=>node.id));
  if([replacement,...replacement.querySelectorAll('[id]')].some(node=>node.id&&outside.has(node.id)))throw Error('修改模块与原图其他元素编号冲突，原图未替换。');
  old.replaceWith(before.importNode(replacement,true));return sanitizeFigureSvg(new XMLSerializer().serializeToString(before));
}
function versionsDialog(index) {
  const message=currentMessage(index), versions=message?.figureVersions||[];
  config.modal('图片版本', '恢复只更改当前图形，原始模型回复仍保留。', 'restore', `<div class="figure-work-options">${versions.length?versions.map((version,i)=>button('restore-version',esc(version.label||'历史版本')+' · '+esc(new Date(version.at).toLocaleString('zh-CN')),`data-index="${index}" data-version="${i}"`)).join(''):'<p class="figure-work-note">尚无修改记录。编辑图片后会保留最多 5 个历史版本。</p>'}</div>`, `<div class="modal-footer"><button type="button" class="primary-button" data-action="close-modal">关闭</button></div>`,true);
}
function chartDialog(reset=false) {
  if(reset){chartTable=null;chartOptions={};chartResult=null;chartSource='';}
  const columns=chartTable?.columns||[],opts=chartOptions;
  config.modal('真实数据绘图', '依据上传的数据在浏览器绘制，不补造数值或显著性。', 'layers', `<form id="fw-chart-form"><label class="figure-work-field"><span>CSV 数据文件</span><input type="file" id="fw-chart-file" accept=".csv,text/csv"></label><div class="figure-work-grid">${select('chartType','图形',[['line','折线图'],['bar','柱状图'],['scatter','散点图']],opts.chartType||'line')}${select('x','X 列',columns.map(c=>[c,c]),opts.x||columns[0])}${select('y','Y 列',columns.map(c=>[c,c]),opts.y||columns[1])}${select('error','对称误差列（可选）',[['','不使用误差条'],...columns.map(c=>[c,c])],opts.error||'')}</div>${input('title','图标题',opts.title||'','maxlength="150"')}${input('errorDefinition','误差定义（使用误差条时填写）',opts.errorDefinition||'','maxlength="150" placeholder="例如：标准差；请按实际数据填写"')}<div class="figure-work-note">${chartTable?`${esc(chartSource)} · ${chartTable.rows.length.toLocaleString()} 行。请选择实际列名；空值与无效数值不会当作 0。`:'支持带表头的 CSV。折线和散点图需要数值 X；分类 X 可选择柱状图。'}</div><div id="fw-chart-preview" class="data-chart-preview"></div><div role="alert" class="form-error"></div><div class="modal-footer"><button type="button" class="secondary-button" data-action="close-modal">取消</button><button type="submit" class="primary-button" ${chartTable?'':'disabled'}>生成并加入对话</button></div></form>`, '', true);
  if(chartTable)updateChartPreview();
}
function updateChartPreview() {
  const form=document.querySelector('#fw-chart-form');if(!form||!chartTable)return;
  chartOptions=Object.fromEntries(new FormData(form));chartResult=null;
  try { chartResult=buildDataChart({table:chartTable,type:chartOptions.chartType,x:chartOptions.x,y:chartOptions.y,error:chartOptions.error?{column:chartOptions.error,definition:chartOptions.errorDefinition}:undefined,title:chartOptions.title,source:chartSource});
    form.querySelector('#fw-chart-preview').innerHTML=`<img src="data:image/svg+xml;charset=utf-8,${esc(encodeURIComponent(sanitizeFigureSvg(chartResult.svg)))}" alt="真实数据图预览"><p>${esc(chartResult.caption)}</p>`;form.querySelector('[role="alert"]').textContent='';
  }catch(error){form.querySelector('#fw-chart-preview').innerHTML='';setError(form,error.message);}
}
function metricsDialog() {
  const messages=config.getData().chats.flatMap(chat=>chat.messages||[]).filter(message=>message.figureTask?.isFigure||message.figureReport||message.figureMedia),rated=messages.filter(message=>message.figureFeedback),good=rated.filter(message=>message.figureFeedback==='good');
  config.modal('绘图检查与反馈', '只统计此浏览器的绘图记录和你明确给出的反馈。', 'check', `<div class="figure-work-metrics"><div><strong>${messages.length}</strong><span>次图形任务</span></div><div><strong>${messages.filter(m=>m.figureReport?.status==='passed').length}</strong><span>次本地排版检查通过</span></div><div><strong>${rated.length?Math.round(good.length/rated.length*100)+'%':'—'}</strong><span>已反馈结果中符合预期</span></div></div><p class="figure-work-note">已反馈 ${rated.length} 次；未反馈的结果不计入满意比例。排版检查通过不代表科学结论已验证。</p>`);
}
function safeMoleculeChoices(items){return Array.isArray(items)?items.slice(0,6).filter(item=>item&&Number.isSafeInteger(item.cid)&&item.cid>0&&item.cid<1e12&&typeof item.title==='string').map(item=>({cid:item.cid,title:item.title.slice(0,160),englishName:String(item.englishName||'').slice(0,160),description:String(item.description||'').slice(0,240)})):[];}
function referenceStyleMarkup(message){
  const style=message.referenceStyle;if(!style)return '';
  const design=style.design;
  const status=style.status==='analyzed'?'已归纳 '+(style.analyzedCount||message.referenceImages?.length||0)+' 张参考图，选用 '+(style.usedCount||message.referenceImages?.length||0)+' 张代表图。':'参考归纳未完成，本次直接使用附带图片。';
  const palette=design?Object.values(design.palette||{}).flat().filter(x=>/^#[\da-f]{6}$/i.test(x)):[];
  return '<details class="figure-design-summary"><summary>'+esc(status)+' 查看构图方案</summary>'+(design?'<p>'+esc(design.layout||'')+'</p><p>主次层级：'+esc(design.hierarchy||design.topology?.flow||'按研究内容组织')+'</p><p>面板：'+design.panels.map(p=>esc(p.name||p.role)).join(' · ')+'</p><div class="figure-design-colors">'+palette.map(c=>'<span><i style="background:'+c+'"></i>'+c+'</span>').join('')+'</div>':'<p>'+esc(style.synthesis||'可调整参考图或看图模型后重试。')+'</p>')+(style.issues?.length?'<p>样式检查：'+style.issues.map(esc).join('；')+'</p>':'')+(style.refinement==='applied'?'<p>已完成一次样式修正，原有标签保持不变。</p>':'')+'</details>';
}
function originalComparison(message) {
  const svg=extractFigureSvg(message.editedSvg||message.text||''),media=message.figureOriginalMedia;
  if(!media||!svg)return;
  config.modal('原图与可编辑图', '重建后可分别修改文字、形状和连线；请对照核对标签、位置与连接关系。', 'layers', `<div class="figure-compare"><figure><figcaption>生成原图</figcaption><img data-figure-media="${esc(media.id)}" alt="生成原图"></figure><figure><figcaption>当前可编辑图</figcaption><img src="data:image/svg+xml;charset=utf-8,${esc(encodeURIComponent(svg))}" alt="当前可编辑图"></figure></div>`, `<div class="modal-footer">${button('download-media','下载原图',`data-id="${esc(media.id)}"`)}<button type="button" class="primary-button" data-action="close-modal">关闭</button></div>`, true);
  hydrate(document.querySelector('#modal-root'));
}
async function useEditableFigure(message,intent,chat) {
  const svg=extractFigureSvg(message.editedSvg||message.text||'');
  if(!svg)throw Error('当前结果没有可编辑的矢量图。');
  if(intent==='pptx'){
    const {downloadFigurePptx}=await import('./figure-pptx.js');
    const counts=await downloadFigurePptx(svg);
    config.toast(`PPT 已导出：${counts.texts} 个文字框、${counts.shapes} 个图形（含 ${counts.arrows} 条箭头）`);
  }else{
    const {openFigureEditor}=await import('./figure-editor.js');
    openFigureEditor({svg,onSave(updated){
      if(!config.getData().chats.includes(chat)||chat.deleted||!chat.messages.includes(message)){config.toast('原对话已删除，未写入修改。请先在编辑器下载 SVG。');return;}
      applySvg(message,updated,'手动编辑前');config.save();config.render();config.toast('图形修改已保存');
    }});
  }
}
async function makeImageEditable(index,intent) {
  const chat=config.getChat(),message=chat?.messages?.[index];
  if(!message?.figureMedia)return;
  if(vectorization){config.toast('正在重建图形，请等待完成或取消。');return;}
  const service=getDrawingService(),model=service.visionModelId?getModels().find(m=>m.id===service.visionModelId):getSelectedModel(),apiKey=model&&getModelKey(model.id);
  if(!model||!apiKey){
    config.modal('配置图形重建模型', '生成图片与识别图形使用不同的能力。', 'settings', '<p class="figure-work-note">请在「模型与 API Key 设置」添加支持图片输入的对话模型并填写它的 Key，再到「绘图与看图服务」选择该看图模型。配置好后，重新点击图片下的「在线编辑」或「导出可编辑 PPT」。</p>', '<div class="modal-footer"><button type="button" class="primary-button" data-action="model-settings">模型与 API Key 设置</button>'+button('service','绘图与看图服务')+'</div>',true);
    return;
  }
  const media={...message.figureMedia},controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]);
  const job={controller,chat,message};vectorization=job;
  config.modal('正在准备可编辑图', '首次编辑或导出会重建图形，完成后可继续修改同一版本。', 'layers', `<div class="figure-vectorize-progress"><p id="fw-vectorize-status" role="status" aria-live="polite">正在读取原图…</p><p>使用 ${esc(modelSourceLabel(model))}</p><p>将原图发送给此看图模型，识别文字、形状和连线。复杂插画可能简化，原图会保留供对照。</p></div>`, '<div class="modal-footer">'+button('cancel-vectorize','取消')+'</div>',true);
  const status=document.querySelector('#fw-vectorize-status');
  const observer=new MutationObserver(()=>{if(!status.isConnected)controller.abort();});
  observer.observe(document.querySelector('#modal-root'),{childList:true,subtree:true});
  let result,error;
  try{
    const {reconstructFigure}=await import('./figure-vectorize.js');
    result=await reconstructFigure({imageUrl:await mediaToDataUrl(media.id),media,model,apiKey,signal,onStage(stage){if(status.isConnected)status.textContent=stage+'…';}});
    signal.throwIfAborted();
    if(!config.getData().chats.includes(chat)||chat.deleted||!chat.messages.includes(message)||message.figureMedia?.id!==media.id)throw Error('原对话或图片已改变，本次结果未覆盖原图。');
    rememberVersion(message,'转换前原图');
    message.figureOriginalMedia=media;message.editedSvg=result.svg;delete message.figureMedia;
    message.figureReconstruction={version:1,model:model.model,at:new Date().toISOString(),counts:result.counts};
    message.figureTask={isFigure:true,kind:'diagram',format:'svg'};message.figureEditedAt=new Date().toISOString();message.figureReport=result.report;
    config.save();
  }catch(caught){error=caught;}
  finally{observer.disconnect();if(vectorization===job)vectorization=null;if(status.isConnected)config.closeModal();}
  if(error){
    if(controller.signal.aborted){config.toast('已取消图形重建，原图已保留。');return;}
    const detail=signal.aborted?'图形重建等待超时，原图已保留。请稍后重试或更换看图模型。':error.message;
    config.modal('图形重建未完成', '原图已保留，可以重新尝试。', 'layers', `<p class="figure-work-note" role="alert">${esc(detail)}</p>`, '<div class="modal-footer">'+(config.getChat()===chat?button(intent==='pptx'?'export-image-pptx':'edit-image','重试',`data-index="${index}"`):'')+button('service','检查看图模型')+'<button type="button" class="secondary-button" data-action="close-modal">关闭</button></div>',true);
    return;
  }
  config.render();
  if(config.getChat()===chat)await useEditableFigure(message,intent,chat);
  else config.toast('可编辑图已保存到原对话。');
}
function outputMarkup(message,index,fallback) {
  if(message.moleculeChoices?.length)return `${fallback()}<div class="molecule-chat-choices">${safeMoleculeChoices(message.moleculeChoices).map((choice,i)=>button('choose-molecule',`<strong>${esc(choice.title)}</strong><span>${esc(choice.englishName)} · CID ${choice.cid}</span>${choice.description?`<small>${esc(choice.description)}</small>`:''}`,`data-index="${index}" data-choice="${i}"`)).join('')}</div>`;
  if(message.moleculeModel){try{const model=parseMoleculeSdf(message.moleculeModel.sdf,message.moleculeModel);return `<div class="molecule-card"><span class="molecule-card-badge">交互式 3D 分子${model.source==='edited'?' · 编辑草稿':''}</span><h3 class="molecule-card-title">${esc(model.title)}</h3>${message.text?`<p class="molecule-reply-note">${esc(message.text)}</p>`:''}<p class="molecule-card-meta">${model.atomCount} 个原子 · ${model.bondCount} 条键 · ${model.source==='pubchem'?'PubChem 计算构象':model.source==='edited'?'手动编辑 · 未优化几何或验证结构':'本地三维结构'}${model.sourceUrl?` · <a href="${esc(model.sourceUrl)}" target="_blank" rel="noopener noreferrer">查看来源</a>`:''}</p><div class="molecule-inline-preview" data-molecule-preview="${index}"><p class="molecule-inline-note">点击“查看这个版本”打开三维预览</p></div><div class="molecule-card-actions">${button('preview-molecule','查看这个版本',`data-index="${index}"`)}${button('open-molecule','打开与编辑',`data-index="${index}"`)}${button('download-molecule','下载 SDF',`data-index="${index}"`)}</div></div>`;}catch{return '<p class="figure-work-note">此分子结构记录不完整，请重新导入结构文件。</p>';}}
  if(message.figureMedia) return `<figure class="figure-output figure-raster"><div class="figure-preview"><img data-figure-media="${esc(message.figureMedia.id)}" alt="${esc(message.figureMedia.name||'生成的科研插画')}" loading="lazy"></div><figcaption class="figure-caption"><span>生成图片 · ${esc(message.figureMedia.width||'')} × ${esc(message.figureMedia.height||'')}</span><div class="figure-actions">${button('edit-image','在线编辑',`data-index="${index}"`)}${button('export-image-pptx','导出可编辑 PPT',`data-index="${index}"`)}${button('download-media','下载图片',`data-id="${esc(message.figureMedia.id)}"`)}</div></figcaption></figure><p class="figure-style-note">首次编辑或导出 PPT 时，会将原图重建为可分别修改的文字、形状与连线。</p>${message.text?`<div class="figure-raster-caption">${renderChatMarkdown(message.text)}</div>`:''}<div class="figure-work-options">${button('revise','继续修改',`data-index="${index}"`)}${message.figureVersions?.length?button('versions','历史版本',`data-index="${index}"`):''}</div>${referenceStyleMarkup(message)}`;
  if(hasInteractiveCode(message.text))return fallback();
  if(message.figureReport?.status==='failed'&&!extractFigureSvg(message.editedSvg||message.text||''))return `<p class="figure-work-note" role="status">图形暂时无法显示，请重新生成或修复。</p>${button('retry','重新生成 / 修复')}<details class="figure-source-toggle"><summary>查看未完成的原始回复</summary><pre>${esc(message.text)}</pre></details>`;
  const rebuilt=message.figureOriginalMedia&&extractFigureSvg(message.editedSvg||message.text||'');
  return fallback()+(rebuilt?`<div class="figure-refine-actions">${button('compare-original','对照生成原图',`data-index="${index}"`)}${button('versions','历史版本',`data-index="${index}"`)}</div><p class="figure-style-note">已重建为可编辑图形。请对照原图核对文字和连线；修改后导出会使用当前版本。</p>`:'')+chartDataMarkup(message,index)+referenceStyleMarkup(message);
}
function chartDataMarkup(message,index) {
  if(!message.chartSummary||!extractFigureSvg(message.editedSvg||message.text||''))return '';
  return `<div class="figure-code-download">${button('download-chart-data','下载用图数据',`data-index="${index}"`)}</div>`;
}
async function hydrate(root=document) {
  hydrateInlineMolecules(root,config?.getChat()?.messages||[]);
  for(const image of root.querySelectorAll('img[data-figure-media]:not([src])')) {
    try{const url=await getFigureMediaObjectUrl(image.dataset.figureMedia);if(url&&image.isConnected)image.src=url;else if(image.isConnected)image.alt='图片原件不在此浏览器，请导入包含媒体的备份';}catch{if(image.isConnected)image.alt='图片读取失败，请重试';}
  }
}
function availableDrawingService() {
  const service = getDrawingService();
  return { ...service, enabled: service.enabled && Boolean(service.baseUrl && service.model && getDrawingKey()) };
}
function chatConnection(model,key,refs) {
  const visionId=refs.length&&getDrawingService().visionModelId;
  if(!visionId)return {model,key};
  const vision=getModels().find(item=>item.id===visionId),visionKey=getModelKey(visionId);
  if(!vision||!visionKey)throw Error('所选看图模型不可用或缺少会话 Key，请在「绘图与看图服务」更新配置，或改为使用当前对话模型。');
  return {model:vision,key:visionKey};
}
function modelIdentityInstruction(model) {
  const id=model.model.trim(),version=getModelVersion(model);
  if(version)return `用户询问你是什么模型或当前版本时，按本轮请求直接回答：本轮使用 ${version}，DeepSeek 官方 API 模型 ID 为 ${id}。`;
  // Only identifier-like values from custom configurations belong in a system message.
  if(/^[\p{L}\p{N}][\p{L}\p{N}_./:@+~-]{0,199}$/u.test(id))return `用户询问你是什么模型时，说明本轮请求的 API 模型 ID 为 ${JSON.stringify(id)}。仅凭此 ID 无法确认服务商实际部署的版本。`;
  return '用户询问你是什么模型时，说明本轮使用所配置的对话接口，模型 ID 可在模型菜单查看，底层版本尚未核实。';
}
async function prepareMessages(messages,refs,{model,key}) {
  const output=messages.map(message=>({...message}));const last=output.findLast(message=>message.role==='user');
  if(refs.length&&last){const content=typeof last.content==='string'?last.content:'';last.content=[{type:'text',text:content+'\n参考图片用途：'+refs.map((ref,i)=>`${i+1}. ${ref.name}：${ref.role==='content'?'参考科学内容（需结合资料核对）':referenceRoleLabel(ref.role)+'，不移植科学结论'}`).join('；')}];for(const ref of refs){const url=await mediaToDataUrl(ref.id);if(!url)throw Error('参考图片已不在当前浏览器，请重新添加或导入绘图备份。');last.content.push({type:'image_url',image_url:{url}});}}
  const budgeted=buildBudgetedMessages(output,{maxChars:100000});
  return {messages:budgeted.messages,omittedMessages:budgeted.omitted,model,key};
}
function parsePlan(raw) { const text=String(raw).replace(/^```(?:json)?\s*/i,'').replace(/```\s*$/,'').trim();try{const plan=JSON.parse(text);return plan&&typeof plan==='object'?plan:null;}catch{return null;} }
const styleCache=new Map();
async function analyzeReferenceStyle(prepared,refs,snapshot,signal,onStage) {
  if(!refs.some(ref=>ref.role!=='content'))return null;
  const model=prepared.model,key=prepared.key;
  if(!model||!key)return {status:'direct'};
  const cacheKey=JSON.stringify([model.baseUrl,model.model,refs.map(r=>[r.id,r.role]),snapshot.referenceFidelity,snapshot.referenceStrategy]);
  if(styleCache.has(cacheKey))return structuredClone(styleCache.get(cacheKey));
  const imageParts=prepared.messages.findLast(m=>m.role==='user'&&Array.isArray(m.content))?.content;
  if(!Array.isArray(imageParts))return null;
  onStage?.('正在提炼参考图的布局、配色与图形语言');
  try{
    const visualPositions=refs.map((r,i)=>r.role==='content'?-1:i).filter(i=>i>=0),visualRefs=visualPositions.map(i=>refs[i]),images=imageParts.filter(p=>p.type==='image_url');
    const analysisSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000);
    const raw=await requestChat({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey:key,model:model.model,messages:[{role:'system',content:referenceAnalysisPrompt(visualRefs,snapshot)},{role:'user',content:[{type:'text',text:'按图片顺序提取可落实的视觉样式。'},...visualPositions.map(i=>images[i]).filter(Boolean)]}],maxOutputTokens:6500,signal:analysisSignal});
    const style=parseStyleResponse(raw)||{status:'direct'};
    style.analyzedCount=style.status==='analyzed'?visualRefs.length:0;
    if(style.status==='analyzed'){style.imageRefIds=style.imageRefIds.map(i=>visualPositions[i-1]+1).filter(Number.isFinite);style.representative=style.representative.map(i=>visualPositions[i-1]+1).filter(Number.isFinite);}
    if(snapshot.referenceStrategy==='single'){const first=refs.findIndex(r=>r.role!=='content')+1;style.imageRefIds=[first];style.representative=[first];}
    if(style.status==='analyzed'){if(styleCache.size>=12)styleCache.delete(styleCache.keys().next().value);styleCache.set(cacheKey,structuredClone(style));}
    return style;
  }catch(error){if(signal?.aborted)throw error;onStage?.('样式分析未完成，继续直接参照原图绘制');return {status:'direct'};}
}
function sameFigureLabels(before,after) {
  const labels=svg=>Array.from(new DOMParser().parseFromString(svg,'image/svg+xml').querySelectorAll('text')).map(n=>n.textContent.replace(/\s+/g,' ').trim()).sort();
  return JSON.stringify(labels(before))===JSON.stringify(labels(after));
}
async function matchReferenceStyle({svg,report,prepared,refs,snapshot,style,question,signal,onStage}) {
  const model=prepared.model,apiKey=prepared.key,parts=prepared.messages.findLast(m=>m.role==='user'&&Array.isArray(m.content))?.content;
  if(!model||!apiKey||!Array.isArray(parts)||!refs.some(r=>r.role!=='content'))return {svg,report};
  try{
    onStage?.('正在对照参考图检查样式');
    const preview=await svgToDataUrl(svg),review=parseStyleReview(await requestChat({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey,model:model.model,maxOutputTokens:1600,signal,messages:[{role:'system',content:styleReviewPrompt},{role:'user',content:[{type:'text',text:buildReferenceStylePrompt(style,refs,snapshot).slice(0,12000)},...parts.filter(p=>p.type==='image_url'),{type:'image_url',image_url:{url:preview}}]}]}));
    if(!review){style.review='unavailable';return {svg,report};}
    style.review=review.matches?'matched':'differences';
    if(review.matches||!review.issues.length||snapshot.referenceFidelity==='balanced')return {svg,report};
    onStage?.('正在贴近参考图修正排版与样式');
    const instruction='只修正下列视觉差异，返回完整SVG。逐字保留当前所有文字、科学内容、数字、箭头关系和语义id；不新增标签。保留各标签独立text。\n'+review.issues.join('\n')+'\n当前SVG：\n'+svg;
    const response=await requestChat({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey,model:model.model,signal,maxOutputTokens:14000,messages:[...prepared.messages,{role:'assistant',content:'```svg\n'+svg+'\n```'},{role:'user',content:instruction}]});
    const candidate=extractFigureSvg(response);
    if(!candidate||!sameFigureLabels(svg,candidate))return {svg,report};
    const check=await inspectFigureSvg(candidate,{requiredLabels:snapshot.required.split(/\n/).filter(Boolean)});
    if(check.status==='failed'||check.issues.length>report.issues.length)return {svg,report};
    style.refinement='applied';return {svg:candidate,report:check};
  }catch(error){style.review=signal?.aborted?'stopped':'unavailable';return {svg,report};}
}
async function reviewFigure(url, question, briefPrompt, signal, report, onStage) {
  const service=getDrawingService(),vision=getModels().find(item=>item.id===service.visionModelId);
  if(!url||!vision||!getModelKey(vision.id))return;
  onStage?.('正在视觉复核');
  signal=signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000);
  try{report.vision=(await requestChat({...modelReasoningOptions(vision),baseUrl:vision.baseUrl,apiKey:getModelKey(vision.id),model:vision.model,messages:[{role:'system',content:'检查科研图片是否符合用户要求。只报告可观察的标签、箭头、布局、缺漏与不确定点；不能宣称验证未提供的科学事实。用不超过150字中文回答。'},{role:'user',content:[{type:'text',text:(question+'\n'+briefPrompt).slice(0,12000)},{type:'image_url',image_url:{url}}]}],maxOutputTokens:500,signal})).slice(0,2000);}
  catch(error){report.vision=signal?.aborted?'视觉复核已停止，生成的图片已保留。':'视觉复核未完成：'+error.message;}
}
async function execute({textOnly=false,requestForeground=requestChat,question,messages,model=getSelectedModel(),apiKey=model?getModelKey(model.id):'',skillIds=[],outputPreference='auto',referenceImages=[],revision=null,sourceMessages=[],signal,onText,onStage,onImageTask}) {
  const service=availableDrawingService();
  const task=textOnly?{isFigure:false,kind:'text',format:'text',reason:'按本轮文字写作处理'}:resolveReferenceFigureTask(question,detectFigureTask(question,brief,skillIds),referenceImages,service), snapshot={...brief}, result={figureBrief:snapshot,figureTask:task};
  const htmlAnimation=task.format==='html';
  if(htmlAnimation||(task.kind==='text'&&task.reason.startsWith('按本轮文字')))revision=null;
  if(!htmlAnimation&&!revision&&task.isFigure&&/(?:改|调|缩|放大|重绘|美化|换|移动)/.test(question)&&/(?:这张图|此图|上一版|图中|模块|配色|布局|箭头|字体)/.test(question)){const sourceIndex=sourceMessages.findLastIndex(message=>message.role==='assistant'&&(message.figureMedia||extractFigureSvg(message.editedSvg||message.text||'')));if(sourceIndex>=0)revision={sourceIndex,target:'',instruction:question};}
  const source=revision?sourceMessages[revision.sourceIndex]:null,sourceSvg=source&&extractFigureSvg(source.editedSvg||source.text||'');
  if(revision&&sourceSvg&&!referenceImages.length&&source.referenceImages?.length)referenceImages=source.referenceImages.slice(0,MAX_FIGURE_REFERENCES);
  if((!task.isFigure||htmlAnimation)&&!referenceImages.length&&/(?:这张图|此图|图中|上一张|上图)/.test(question)){
    const prior=sourceMessages.findLast(message=>message.figureMedia||htmlAnimation&&message.role==='assistant'&&
      (message.figureTask?.isFigure||hasInteractiveCode(message.text)||extractFigureSvg(message.editedSvg||message.text||'')));
    if(prior?.figureMedia)referenceImages=[{...prior.figureMedia,role:'content'}];
  }
  if(task.isFigure&&referenceImages.length)result.referenceImages=referenceImages.map(ref=>({...ref}));
  if(revision&&source){task.isFigure=true;task.kind=source.figureMedia?'illustration':source.figureTask?.kind==='chart'?'chart':'diagram';task.format=source.figureMedia?'image':'svg';}
  Object.assign(task,resolveFigureServiceTask(task,service,{question,outputPreference,preserveSvg:!!sourceSvg}));
  if(source?.figureMedia&&task.format!=='image'&&!referenceImages.some(ref=>ref.id===source.figureMedia.id))referenceImages=[{...source.figureMedia,role:'content'},...referenceImages];
  const briefPrompt=buildFigureBriefPrompt(snapshot,task),requestMessages=messages.map(message=>({...message}));
  requestMessages[0]={...requestMessages[0],content:String(requestMessages[0]?.content||'')+'\n\n'+briefPrompt};
  if(revision&&sourceSvg){const last=requestMessages.findLast(message=>message.role==='user');last.content=String(last.content)+'\n本次修改基于下方原图，保留科学内容、全部标签与稳定元素 id。'+(revision.target?'只修改 id="'+revision.target+'" 的 g 模块；仍返回含此模块的完整 SVG，其他部分由程序保持原样。':'只改变明确要求的视觉部分。')+'\n```svg\n'+sourceSvg+'\n```';}
  if(task.format==='image'){
    const canvasRatio=/gemini/i.test(service.model)?({landscape:'16:9',portrait:'3:4',square:'1:1'}[snapshot.ratio]):({'1536x1024':'3:2','1024x1536':'2:3','1024x1024':'1:1','2048x2048':'1:1','2848x1600':'16:9','2560x1440':'16:9','1728x2304':'3:4'}[service.size]||(snapshot.ratio==='square'?'1:1':(/seedream/i.test(service.model)||resolveImageProtocol(service)==='qwen')?(snapshot.ratio==='portrait'?'3:4':'16:9'):(snapshot.ratio==='portrait'?'2:3':'3:2')));
    const imageBrief={...snapshot,canvasRatio};
    let referencePrepared;
    if(referenceImages.length)result.referenceStyle={status:'direct'};
    if(referenceImages.some(r=>r.role!=='content')&&(model||getDrawingService().visionModelId)){
      try{referencePrepared=await prepareMessages(requestMessages,referenceImages,chatConnection(model,apiKey,referenceImages));const style=await analyzeReferenceStyle(referencePrepared,referenceImages,snapshot,signal,onStage);if(style)result.referenceStyle=style;}
      catch(error){if(signal?.aborted)throw error;result.referenceStyle={status:'direct'};}
    }
    // The requested primary reference must not depend on a separate vision model.
    if(snapshot.referenceStrategy==='single'&&result.referenceStyle){const first=referenceImages.findIndex(r=>r.role!=='content')+1;if(first)result.referenceStyle.imageRefIds=[first];}
    const generationRefs=selectGenerationReferences(result.referenceStyle,referenceImages,source?.figureMedia?2:3);
    if(result.referenceStyle){result.referenceStyle.usedReferenceIds=generationRefs.map(r=>r.id);result.referenceStyle.usedCount=generationRefs.length;}
    const blobs=[];
    if(source?.figureMedia){const media=await getFigureMedia(source.figureMedia.id);if(!media)throw Error('待修改的原图已不在此浏览器');blobs.push(media.blob);}
    for(const ref of generationRefs){const media=await getFigureMedia(ref.id);if(!media)throw Error('参考图片已不在当前浏览器，请重新添加或导入绘图备份。');blobs.push(media.blob);}
    onStage?.('正在使用 '+service.model+' 结合绘图要求'+(generationRefs.length?'与 '+generationRefs.length+' 张代表图':'')+'生成图片');
    const prompt=buildScientificImagePrompt({question,brief:imageBrief,references:generationRefs,revision:!!source?.figureMedia,style:result.referenceStyle,messages});
    if(revision&&source)result.figureVersions=[...(source.figureVersions||[]),{id:crypto.randomUUID(),label:'修改前原图',at:new Date().toISOString(),svg:sourceSvg||'',media:source.figureMedia||null}].slice(-5);
    const generated=await generateDrawingImage({prompt,referenceBlobs:blobs,signal,onStage,onTask:task=>onImageTask?.(task,{...result}),size:service.size==='auto'&&resolveImageProtocol(service)!=='qwen'&&!/seedream|gemini/i.test(service.model)?({landscape:'1536x1024',portrait:'1024x1536',square:'1024x1024'}[brief.ratio]):service.size,ratio:snapshot.ratio});
    const extension=generated.blob.type==='image/jpeg'?'jpg':generated.blob.type==='image/webp'?'webp':'png';
    const media=await saveFigureMedia(generated.blob,{name:'科研插画-'+new Date().toISOString().slice(0,10)+'.'+extension,role:revision?'edited':'generated'});
    result.figureMedia=media;result.source='图片模型 · '+service.model;result.text='已按本轮绘图要求生成图片。请核对科学内容、标签和参考图保持情况。';result.figureReport={status:'warning',summary:'图片已生成并校验文件，可进行下载和继续编辑。',issues:[{severity:'warning',message:'尚需结合研究资料核对机制、文字与局部编辑的保持情况。'}],checkedAt:new Date().toISOString()};
    if(revision&&source)result.figureVersions=[...(source.figureVersions||[]),{id:crypto.randomUUID(),label:'修改前原图',at:new Date().toISOString(),svg:sourceSvg||'',media:source.figureMedia||null}].slice(-5);
    if(result.referenceStyle?.status==='analyzed'&&referencePrepared?.model&&referencePrepared?.key){
      try{onStage?.('正在对照参考图检查生成结果');const parts=await Promise.all(generationRefs.map(async ref=>({type:'image_url',image_url:{url:await mediaToDataUrl(ref.id)}})));
        const reviewSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000);
        const review=parseStyleReview(await requestChat({...modelReasoningOptions(referencePrepared.model),baseUrl:referencePrepared.model.baseUrl,apiKey:referencePrepared.key,model:referencePrepared.model.model,signal:reviewSignal,maxOutputTokens:1600,messages:[{role:'system',content:styleReviewPrompt},{role:'user',content:[{type:'text',text:buildReferenceStylePrompt(result.referenceStyle,generationRefs,imageBrief,'image').slice(0,14000)},...parts,{type:'image_url',image_url:{url:await mediaToDataUrl(media.id)}}]}]}));
        result.referenceStyle.review=review?(review.matches?'matched':'differences'):'unavailable';result.referenceStyle.issues=review?.issues||[];
      }catch{result.referenceStyle.review=signal?.aborted?'stopped':'unavailable';}
    }else await reviewFigure(await mediaToDataUrl(media.id),question,briefPrompt,signal,result.figureReport,onStage);
    return result;
  }
  const connection=chatConnection(model,apiKey,referenceImages);
  let prepared=await prepareMessages(requestMessages,referenceImages,connection);
  model=connection.model;apiKey=connection.key;
  if(!model||!apiKey)throw Error('请先选择对话模型并填写会话 Key。');
  result.source=modelSourceLabel(model);
  if(htmlAnimation||!task.isFigure||task.format==='text'||outputPreference==='text'){
    if(htmlAnimation)onStage?.('正在编写 HTML 动画');
    prepared.messages[0].content+='\n'+modelIdentityInstruction(model);
    const reasoning=modelReasoningOptions(model),officialBudget=supportsDeepSeekThinking(model)?({low:16384,high:32768,max:64000}[reasoning.reasoningEffort]||8192):undefined;
    let streamed='';
    for(let attempt=0;attempt<2;attempt++){
      try{
        result.text=await requestForeground({...reasoning,baseUrl:model.baseUrl,apiKey,model:model.model,messages:prepared.messages,signal,
          ...(officialBudget?{maxOutputTokens:Math.min(128000,officialBudget*(attempt+1))}:{}),
          contextWindowTokens:resolveModelContextWindow(model).contextTokens,maxContinuations:'auto',
          onRequest:payload=>config?.onModelRequest?.(payload,model,{omittedMessages:prepared.omittedMessages||0}),
          onText:text=>{streamed=text;onText?.(text);},onContinuation:({continuation})=>onStage?.('正在自动接续回复 · 第 '+continuation+' 次')},model);
        break;
      }catch(error){
        if(attempt||!officialBudget||error?.name!=='ModelTruncatedError'||error.partialText?.trim()||streamed)throw error;
        onStage?.('模型尚未输出正文，正在增加本次输出预算');
      }
    }
    return result;
  }
  if(outputPreference==='python'){task.format='python';prepared.messages[0].content+='\n用户选择 Python。请提供基于真实数据的完整可运行绘图代码，明确网页未执行，不生成虚构预览。';}
  else if(task.format==='svg')prepared.messages[0].content+='\n本轮输出完整 SVG。所选 Skill 用于辅助绘制与检查。';
  if(task.format==='svg'&&referenceImages.some(r=>r.role!=='content')){
    result.referenceStyle=await analyzeReferenceStyle(prepared,referenceImages,snapshot,signal,onStage);
    const chosen=selectGenerationReferences(result.referenceStyle,referenceImages,6);
    if(result.referenceStyle){result.referenceStyle.usedReferenceIds=chosen.map(r=>r.id);result.referenceStyle.usedCount=chosen.length;}
    if(chosen.length<referenceImages.length){const system=prepared.messages[0].content;prepared=await prepareMessages(requestMessages,chosen,connection);prepared.messages[0].content=system;}
    prepared.messages[0].content+='\n'+buildReferenceStylePrompt(result.referenceStyle,referenceImages,snapshot)+'\n本次附图依次对应原参考编号：'+chosen.map(ref=>referenceImages.indexOf(ref)+1).join('、');
  }
  let plan=null;
  if(task.format==='svg'&&task.kind==='diagram'&&!revision){onStage?.('正在整理科学内容与图形结构');const planning=[...prepared.messages,{role:'user',content:'先规划本图，暂不出图。仅输出 JSON：{"ready":true,"title":"图题","entities":[{"id":"语义编号","label":"简短标签"}],"relations":[{"from":"编号","to":"编号","label":"关系","evidence":"用户资料中的依据或明确的概念流程"}],"missing":[],"layout":"布局说明"}。仅在缺失信息将迫使你编造核心科学内容时 ready=false 并列出不超过2个关键问题。简单流程且已给组件时直接 ready=true。不补造数据、机制、来源。'}];
    plan=parsePlan(await requestForeground({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey,model:model.model,messages:buildBudgetedMessages(planning,{maxChars:100000}).messages,signal},model));
    if(plan?.ready===false&&Array.isArray(plan.missing)&&plan.missing.length){result.text='为了准确绘图，还需要确认：\n'+plan.missing.slice(0,2).map((item,i)=>`${i+1}. ${String(item)}`).join('\n');result.figurePlan=plan;result.figureTask={...task,needsInput:true};return result;}
    if(plan){result.figurePlan=plan;prepared.messages.push({role:'user',content:'按以下已整理的科学内容与布局绘图；仅使用研究资料支持的内容，返回独立完整 SVG：\n'+JSON.stringify(plan).slice(0,16000)});}
  }
  onStage?.(task.format==='python'?'正在编写可复现绘图代码':'正在绘制可编辑图形');
  const svgRepairMessages=instruction=>task.kind==='chart'
    ? [...prepared.messages,{role:'user',content:instruction}]
    : [prepared.messages[0],{role:'user',content:question+'\n'+briefPrompt+'\n'+instruction}];
  let text='',repairUsed=false;
  try{text=await requestForeground({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey,model:model.model,messages:buildBudgetedMessages(prepared.messages,{maxChars:100000}).messages,signal,onText},model);}
  catch(error){if(error.name!=='ModelTruncatedError'||task.format!=='svg')throw error;repairUsed=true;onStage?.('回复被截断，正在补全图形');text=await requestChat({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey,model:model.model,messages:svgRepairMessages('下方图形被截断。返回完整、紧凑、可渲染的 SVG，不要省略闭合标签，不添加新科学内容：\n'+String(error.partialText||'').slice(0,40000)),signal,onText});}
  result.text=text;
  if(task.format==='python')return result;
  if(hasInteractiveCode(text))return result;
  // A chart request can require a conversational clarification when actual data is missing.
  if(task.kind==='chart'&&text.trim()&&!/```(?:svg|xml)\b|<svg(?:[\s>]|$)/i.test(text)){
    task.needsInput=!/```(?:py|python)\b/i.test(text);
    return result;
  }
  onStage?.('正在实际渲染并检查排版');let svg=extractFigureSvg(text),report=svg?await inspectFigureSvg(svg,{requiredLabels:brief.required.split(/\n/).map(s=>s.trim()).filter(Boolean)}):{status:'failed',summary:'未找到完整可渲染的 SVG。',issues:[{severity:'error',code:'missing-svg',message:'回复缺少完整有效的 SVG 图形。'}],checkedAt:new Date().toISOString()};
  if((report.status==='failed'||report.issues.some(issue=>['text-overlap','text-outside'].includes(issue.code)))&&!repairUsed){onStage?.('正在定向修复图形');repairUsed=true;text=await requestChat({...modelReasoningOptions(model),baseUrl:model.baseUrl,apiKey,model:model.model,messages:svgRepairMessages('原始产物：\n'+result.text.slice(0,50000)+'\n'+buildFigureRepairPrompt(report)),signal,onText});svg=extractFigureSvg(text);report=svg?await inspectFigureSvg(svg,{requiredLabels:snapshot.required.split(/\n/).map(s=>s.trim()).filter(Boolean)}):report;result.text=text;}
  if(svg&&revision&&sourceSvg){svg=patchTarget(sourceSvg,svg,revision.target);result.text=(revision.target?'已基于原图修改，保留未选定模块。':'已按要求调整整图，请核对标签与关系。')+'\n```svg\n'+svg+'\n```';report=await inspectFigureSvg(svg,{requiredLabels:snapshot.required.split(/\n/).map(s=>s.trim()).filter(Boolean)});}
  if(svg&&report.status!=='failed'&&result.referenceStyle&&!signal?.aborted&&!revision){const matched=await matchReferenceStyle({svg,report,prepared,refs:(result.referenceStyle.usedReferenceIds||[]).map(id=>referenceImages.find(r=>r.id===id)).filter(Boolean),snapshot,style:result.referenceStyle,question,signal,onStage});if(matched.svg!==svg){svg=matched.svg;report=matched.report;result.text='已结合研究内容和参考样式生成可编辑科研图。\n```svg\n'+svg+'\n```';}}
  if(svg&&report.status!=='failed'&&!result.referenceStyle){try{await reviewFigure(await svgToDataUrl(svg),question,briefPrompt,signal,report,onStage);}catch(error){report.vision='视觉复核预览未完成：'+error.message;}}
  result.figureReport=report;result.figureRepairCount=repairUsed?1:0;
  if(revision&&source){result.figureVersions=[...(source.figureVersions||[]),{id:crypto.randomUUID(),label:'修改前原图',at:new Date().toISOString(),svg:sourceSvg||'',media:source.figureMedia||null}].slice(-5);}
  return result;
}
async function handleAction(action,element) {
  if(!action?.startsWith('fw-'))return false;const index=Number(element.dataset.index),message=currentMessage(index);
  if(action==='fw-cancel-vectorize'){vectorization?.controller.abort();config.closeModal();return true;}
  if(vectorization&&!['fw-download-media','fw-view-reference'].includes(action)){config.toast('正在重建图形，请等待完成或取消。');return true;}
  if(config.isGenerating?.()&&!['fw-download-media','fw-view-reference','fw-versions'].includes(action)){config.toast('请等待当前生成结束，或先停止生成');return true;}
  try{
    if(action==='fw-molecule'||action==='fw-open-molecule'){disposeInlineMolecule();config.closeModal();openMoleculeViewer({model:action==='fw-open-molecule'?message?.moleculeModel:undefined,onSave:config.insertMolecule});return true;}
    if(action==='fw-preview-molecule'&&message?.moleculeModel){const host=el.closest('.molecule-card')?.querySelector('[data-molecule-preview]');if(host)previewInlineMolecule(host,message.moleculeModel);return true;}
    if(action==='fw-choose-molecule'){await config.chooseMolecule?.(el.dataset.index,el.dataset.choice);return true;}
    if(action==='fw-download-molecule'&&message?.moleculeModel){downloadMolecule(message.moleculeModel);return true;}
    if(action==='fw-retry')config.retry();else if(action==='fw-menu')menuDialog();else if(action==='fw-brief')briefDialog();else if(action==='fw-service')serviceDialog();else if(action==='fw-reset-brief'){brief=normalizeFigureBrief({});localStorage.removeItem('yanji-figure-brief-v1');briefDialog();}
    else if(action==='fw-paper-mode'){brief={...brief,paperMode:true,purpose:'paper'};briefDialog();}
    else if(['fw-qwen-preset','fw-zhipu-preset','fw-openai-preset'].includes(action)){
      const form=element.closest('form'),preset=action==='fw-qwen-preset'?QWEN_IMAGE_PRESET:action==='fw-zhipu-preset'?ZHIPU_IMAGE_PRESET:OPENAI_IMAGE_PRESET;
      for(const [name,value] of Object.entries(preset)){const field=form.elements.namedItem(name);if(field.type==='checkbox')field.checked=value;else field.value=value;}
      form.elements.namedItem('apiKey').value='';updateImageServiceForm(form);form.elements.namedItem('apiKey').focus();
      config.toast('请填写对应厂商的 API Key');
    }
    else if(action==='fw-check-bailian'){
      const form=element.closest('form'),status=form.querySelector('#fw-connection-status');
      element.disabled=true;status.textContent='正在通过研迹后端检查百炼连接…';
      try{const values=Object.fromEntries(new FormData(form));const result=await checkDrawingConnection(values,values.apiKey);status.textContent=result.message;}
      catch(error){status.textContent=error.message;}
      finally{element.disabled=false;}
    }
    else if(action==='fw-gallery')await galleryDialog();
    else if(action==='fw-edit-image'||action==='fw-export-image-pptx')await makeImageEditable(index,action==='fw-edit-image'?'editor':'pptx');
    else if(action==='fw-compare-original'&&message)originalComparison(message);
    else if(action==='fw-export-pptx'&&message){const svg=extractFigureSvg(message.editedSvg||message.text||'');if(!svg)throw Error('当前结果没有可编辑的矢量图。');element.disabled=true;try{config.toast('正在生成可编辑 PPT');const {downloadFigurePptx}=await import('./figure-pptx.js');const counts=await downloadFigurePptx(svg);config.toast(`PPT 已导出：${counts.texts} 个文字框、${counts.shapes} 个图形（含 ${counts.arrows} 条箭头）`);}finally{element.disabled=false;}}
    else if(action==='fw-choose-reference'){config.closeModal();document.querySelector('#fw-reference-files')?.click();}
    else if(action==='fw-remove-reference'){references=references.filter(ref=>ref.id!==element.dataset.id);persistReferences();config.render();}
    else if(action==='fw-clear-service-key'){clearDrawingKey();serviceDialog();}
    else if(action==='fw-download-chart-data'&&message?.chartSummary)config.download('科研图-使用数据.json',JSON.stringify(message.chartSummary,null,2),'application/json');
    else if(action==='fw-chart')chartDialog(true);else if(action==='fw-metrics')metricsDialog();
    else if(action==='fw-palette'&&message)recolorDialog(index);
    else if(action==='fw-apply-palette'&&message){const svg=extractFigureSvg(message.editedSvg||message.text||'');if(svg){applySvg(message,recolor(svg,element.dataset.palette),'配色调整前');message.figureReport=await inspectFigureSvg(message.editedSvg);config.save();config.closeModal();config.render();}}
    else if(action==='fw-revise')revisionDialog(index);
    else if(action==='fw-alternative'&&message){pendingRevision={sourceIndex:index,target:'',instruction:'在保留全部科学内容、标签、数据和关系的前提下，换一种清晰布局。'};config.setDraft(pendingRevision.instruction);config.toast('已带入原图和修改要求，发送即可生成另一版。');}
    else if(action==='fw-cancel-revision'){pendingRevision=null;config.render();}
    else if(action==='fw-versions')versionsDialog(index);
    else if(action==='fw-restore-version'&&message){const version=message.figureVersions?.[Number(element.dataset.version)];if(version){rememberVersion(message,'恢复前');if(version.svg){message.editedSvg=sanitizeFigureSvg(version.svg);delete message.figureMedia;message.figureTask={isFigure:true,kind:'diagram',format:'svg'};}else if(version.media){message.figureMedia={...version.media};delete message.editedSvg;message.figureTask={isFigure:true,kind:'illustration',format:'image'};}message.figureReport=null;config.save();config.closeModal();config.render();}}
    else if(action==='fw-check'&&message){const svg=extractFigureSvg(message.editedSvg||message.text||'');if(svg){config.toast('正在渲染并检查');message.figureReport=await inspectFigureSvg(svg);config.save();config.render();}}
    else if(action==='fw-feedback'&&message){message.figureFeedback=element.dataset.value==='good'?'good':'improve';config.save();config.render();config.toast('已记录本地反馈');}
    else if(action==='fw-download-media'){const media=await getFigureMedia(element.dataset.id);if(!media)throw Error('图片原件不在此浏览器，请导入包含图片的备份。');config.download(media.name||'科研插画.png',media.blob,media.blob.type);}
    else if(action==='fw-view-reference'){const media=await getFigureMedia(element.dataset.id);if(!media)throw Error('参考图片不在当前浏览器，请导入包含图片的备份');config.modal('参考图片',esc(media.name),'document',`<div class="figure-preview"><img src="${esc(await getFigureMediaObjectUrl(media.id))}" alt="${esc(media.name)}"></div>`,'',true);}
  }catch(error){config.toast(error.message||'绘图操作失败');}return true;
}
async function handleChange(target) {
  if(target.closest('#fw-service-form')){updateImageServiceForm(target.closest('form'));return true;}
  if(target.id==='fw-reference-files'){const files=Array.from(target.files||[]);target.value='';await addReferences(files);return true;}
  if(target.dataset.referenceIndex!==undefined){const reference=references[Number(target.dataset.referenceIndex)];if(reference){reference.role=referenceRole(target.value);persistReferences();}return true;}
  if(target.id==='fw-chart-file'){const file=target.files?.[0];if(file){try{if(file.size>5*1024*1024)throw Error('CSV 不能超过 5 MB');chartTable=parseChartCsv(await file.text());chartSource=file.name;chartDialog();}catch(error){setError(target.closest('form'),error.message);}}return true;}
  if(target.closest('#fw-chart-form')){updateChartPreview();return true;}return false;
}
async function handleSubmit(form) {
  try{
    const values=Object.fromEntries(new FormData(form));
    if(form.id==='fw-brief-form'){brief=normalizeFigureBrief(values);localStorage.setItem('yanji-figure-brief-v1',JSON.stringify(brief));config.closeModal();config.render();config.toast('绘图要求已保存');}
    else if(form.id==='fw-service-form'){saveDrawingService({...values,enabled:values.enabled==='on'},values.apiKey);config.closeModal();config.render();config.toast('绘图服务配置已保存；会话 Key 不会导出');}
    else if(form.id==='fw-revision-form'){if(!values.instruction?.trim())throw Error('请描述需要修改的内容');pendingRevision={sourceIndex:Number(form.dataset.index),target:values.target||'',instruction:values.instruction.trim()};config.closeModal();config.setDraft(values.instruction.trim());config.toast('已带入原图与修改范围，发送即可修改');}
    else if(form.id==='fw-chart-form'){updateChartPreview();if(!chartResult)throw Error('请先修正数据列或无效数值');const report=await inspectFigureSvg(chartResult.svg);config.insertFigure({text:chartResult.caption+'\n```svg\n'+sanitizeFigureSvg(chartResult.svg)+'\n```',source:'本地真实数据绘图',figureTask:{isFigure:true,kind:'chart',format:'svg'},figureReport:report,chartSummary:chartResult.summary,figureBrief:{...brief}});config.closeModal();}
  }catch(error){setError(form,error.message||'保存失败');}
}
function mediaIds(data) { const ids=new Set();for(const chat of data.chats||[])for(const message of chat.messages||[]){if(message.figureMedia?.id)ids.add(message.figureMedia.id);if(message.figureOriginalMedia?.id)ids.add(message.figureOriginalMedia.id);for(const ref of message.referenceImages||[])if(ref.id)ids.add(ref.id);for(const version of message.figureVersions||[])if(version.media?.id)ids.add(version.media.id);}for(const ref of references)ids.add(ref.id);return [...ids]; }
function safeMetadata(message) {
  const output={};
  if(message.moleculeModel)output.moleculeModel=savedMolecule(message.moleculeModel);
  if(message.moleculeChoices)output.moleculeChoices=safeMoleculeChoices(message.moleculeChoices);
  if(message.figureTask&&typeof message.figureTask==='object')output.figureTask={isFigure:message.figureTask.isFigure===true,kind:['diagram','chart','illustration','animation','text'].includes(message.figureTask.kind)?message.figureTask.kind:'text',format:['svg','python','image','html','text'].includes(message.figureTask.format)?message.figureTask.format:'text',needsInput:message.figureTask.needsInput===true};
  if(message.figureBrief)output.figureBrief=normalizeFigureBrief(message.figureBrief);
  if(message.referenceStyle){const style=parseStyleResponse(JSON.stringify(message.referenceStyle));if(style)output.referenceStyle={...style,refinement:message.referenceStyle.refinement==='applied'?'applied':undefined,review:['unavailable','matched','differences'].includes(message.referenceStyle.review)?message.referenceStyle.review:undefined,analyzedCount:Math.min(10,Number(message.referenceStyle.analyzedCount)||0),usedCount:Math.min(6,Number(message.referenceStyle.usedCount)||0),usedReferenceIds:Array.isArray(message.referenceStyle.usedReferenceIds)?message.referenceStyle.usedReferenceIds.filter(x=>typeof x==='string').slice(0,6):[],issues:Array.isArray(message.referenceStyle.issues)?message.referenceStyle.issues.map(x=>String(x).slice(0,600)).slice(0,5):[]};}
  if(message.figureRevision&&Number.isInteger(message.figureRevision.sourceIndex)&&message.figureRevision.sourceIndex>=0)output.figureRevision={sourceIndex:message.figureRevision.sourceIndex,target:String(message.figureRevision.target||'').slice(0,160),instruction:String(message.figureRevision.instruction||'').slice(0,2500)};
  if(message.chartSummary){
    const raw=message.chartSummary,finite=value=>typeof value==='number'&&Number.isFinite(value),count=value=>Number.isInteger(value)&&value>=0&&value<=50000;
    if(!['line','bar','scatter'].includes(raw.type)||!Array.isArray(raw.points)||raw.points.length>2000||!count(raw.rowsUsed)||!count(raw.rowsSkipped)||!count(raw.rowsTotal)||raw.rowsUsed!==raw.points.length||raw.rowsUsed+raw.rowsSkipped!==raw.rowsTotal)throw Error('数据图备份的行数或类型无效');
    const points=raw.points.map(point=>{if(!point||!Number.isInteger(point.row)||point.row<2||!Number.isSafeInteger(point.row)||!finite(point.y)||!(finite(point.x)||typeof point.x==='string'&&point.x.length<=2000)||point.error!==undefined&&(!finite(point.error)||point.error<0))throw Error('数据图备份含无效观测值');return {row:point.row,x:point.x,y:point.y,...(point.error!==undefined?{error:point.error}:{})};});
    const domain=value=>Array.isArray(value)&&value.length===2&&value.every(finite)?[...value]:[];
    output.chartSummary={rowsUsed:raw.rowsUsed,rowsSkipped:raw.rowsSkipped,rowsTotal:raw.rowsTotal,type:raw.type,x:String(raw.x||'').slice(0,500),y:String(raw.y||'').slice(0,500),error:raw.error?String(raw.error).slice(0,500):null,errorDefinition:String(raw.errorDefinition||'').slice(0,500),source:String(raw.source||'').slice(0,500),skippedRowNumbers:Array.isArray(raw.skippedRowNumbers)?raw.skippedRowNumbers.filter(n=>Number.isInteger(n)&&n>=2&&Number.isSafeInteger(n)).slice(0,50000):[],xDomain:domain(raw.xDomain),yDomain:domain(raw.yDomain),order:'source-row',aggregation:'none',axisOffsets:{x:finite(raw.axisOffsets?.x)?raw.axisOffsets.x:0,y:finite(raw.axisOffsets?.y)?raw.axisOffsets.y:0},points};
  }
  const safeMedia=item=>item&&typeof item.id==='string'?{id:item.id.slice(0,160),name:String(item.name||'图片').slice(0,240),type:String(item.type||''),width:Number(item.width)||0,height:Number(item.height)||0,role:item.role==='generated'?'generated':referenceRole(item.role),galleryId:typeof item.galleryId==='string'?item.galleryId.slice(0,100):undefined}:null;
  if(message.figureMedia)output.figureMedia=safeMedia(message.figureMedia);
  if(message.figureOriginalMedia)output.figureOriginalMedia=safeMedia(message.figureOriginalMedia);
  if(message.figureReconstruction){const r=message.figureReconstruction,count=n=>Number.isInteger(n)&&n>=0?Math.min(n,5000):0;output.figureReconstruction={version:1,model:String(r.model||'').slice(0,200),at:String(r.at||'').slice(0,100),counts:{texts:count(r.counts?.texts),shapes:count(r.counts?.shapes),arrows:count(r.counts?.arrows)}};}
  output.referenceImages=Array.isArray(message.referenceImages)?message.referenceImages.slice(0,MAX_FIGURE_REFERENCES).map(safeMedia).filter(Boolean):[];
  output.figureVersions=Array.isArray(message.figureVersions)?message.figureVersions.slice(-5).map(version=>{let svg='';try{if(version.svg)svg=sanitizeFigureSvg(version.svg);}catch{}return {id:String(version.id||''),at:String(version.at||''),label:String(version.label||'历史版本').slice(0,100),svg,media:safeMedia(version.media)};}):[];
  if(message.figureFeedback)output.figureFeedback=message.figureFeedback==='good'?'good':'improve';
  if(message.figureReport&&typeof message.figureReport==='object')output.figureReport={status:['passed','warning','failed'].includes(message.figureReport.status)?message.figureReport.status:'warning',summary:String(message.figureReport.summary||'').slice(0,1000),issues:Array.isArray(message.figureReport.issues)?message.figureReport.issues.slice(0,30).map(issue=>({severity:issue.severity==='error'?'error':'warning',message:String(issue.message||'').slice(0,1000)})):[],vision:String(message.figureReport.vision||'').slice(0,2000),checkedAt:String(message.figureReport.checkedAt||'')};
  return output;
}
export const workbench={
  imageSource:()=> '图片模型 · '+getDrawingService().model,
  ensureImageReady(){const service=getDrawingService();if(service.enabled&&service.baseUrl&&service.model&&getDrawingKey())return true;serviceDialog();config.toast('请填写图片模型的 API Key，保存后发送即可生成科研图片');return false;},
  init(options){config=options;},toolbarMarkup,referenceMarkup,handleAction,handleChange,handleSubmit,outputMarkup,hydrate,execute,
  getTask(question,skillIds=[],revision=null,refs=references,outputPreference='auto'){
    const service=availableDrawingService(),task=resolveReferenceFigureTask(question,detectFigureTask(question,brief,skillIds),refs,service);
    if(task.format==='html')return task;
    const messages=config.getChat()?.messages||[];
    if(task.kind==='text'&&task.reason.startsWith('按本轮文字'))revision=null;
    let source=revision?messages[revision.sourceIndex]:null;
    if(!source&&task.isFigure&&/(?:改|调|缩|放大|重绘|美化|换|移动)/.test(question)&&/(?:这张图|此图|上一版|图中|模块|配色|布局|箭头|字体)/.test(question))source=messages.findLast(message=>message.role==='assistant'&&(message.figureMedia||extractFigureSvg(message.editedSvg||message.text||'')));
    if(source){task.isFigure=true;task.kind=source.figureMedia?'illustration':source.figureTask?.kind==='chart'?'chart':'diagram';task.format=source.figureMedia?'image':'svg';}
    return resolveFigureServiceTask(task,service,{question,outputPreference,preserveSvg:!!(source&&!source.figureMedia)});
  },
  hasVisionFor(question,refs=[],revision=null){const service=getDrawingService(),model=getModels().find(item=>item.id===service.visionModelId),messages=config.getChat()?.messages||[];return !!(model&&getModelKey(model.id)&&(refs.length||revision&&messages[revision.sourceIndex]?.figureMedia||/(?:这张图|此图|图中|上一张|上图)/.test(question)&&messages.some(message=>message.figureMedia)));},
  sentReferencesMarkup(message){return message.referenceImages?.length?`<div class="sent-attachments">${message.referenceImages.map(ref=>`<button type="button" class="sent-attachment" data-action="fw-view-reference" data-id="${esc(ref.id)}">${svgIcon('document')}<span>${esc(ref.name)}</span><small>${referenceRoleLabel(ref.role)}</small></button>`).join('')}</div>`:'';},
  isBusy:()=>referenceBusy||!!vectorization,
  isReconstructing:()=>!!vectorization,
  getRequest(){return {referenceImages:references.map(ref=>({...ref})),revision:pendingRevision?{...pendingRevision}:null};},
  clearPending(){references=[];pendingRevision=null;persistReferences();},
  setBrief(value){brief=normalizeFigureBrief(value);},
  safeMetadata,safeMoleculeChoices,
  saveEditedSvg(message,svg){applySvg(message,svg,'手动编辑前');},
  async backup(data){return {brief:{...brief},media:await exportFigureMedia(mediaIds(data))};},
  async restore(input){if(!input||typeof input!=='object')throw Error('绘图备份格式无效');await importFigureMedia(input.media||[]);if(input.brief){brief=normalizeFigureBrief(input.brief);localStorage.setItem('yanji-figure-brief-v1',JSON.stringify(brief));}},
};
