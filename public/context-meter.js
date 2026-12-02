// Token counts are estimates, not provider billing or tokenizer measurements.
// Official limits are an exact endpoint/model snapshot, never applied to proxies.
const DEEPSEEK_SOURCE = 'https://api-docs.deepseek.com/api/list-models/';
// Pricing footnote (1) explicitly routes both legacy Flash IDs to the current
// Flash model: https://api-docs.deepseek.com/quick_start/pricing/
export const CONTEXT_LIMITS_REVIEWED_AT = '2026-11-15';
const DEEPSEEK_IDS = new Set(['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp']);
const OFFICIAL_PATHS = new Set(['', '/v1', '/chat/completions', '/v1/chat/completions']);
const number = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const formatted = value => Math.round(value).toLocaleString('zh-CN');
const compactTokens = value => new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1}).format(value);

/** A custom window wins. An unrecognized endpoint/model has no invented limit. */
export function resolveModelContextWindow(model = {}) {
  if (number(model?.contextWindow) !== null && model.contextWindow >= 1024) {
    return {contextTokens:model.contextWindow, source:'custom', label:'模型设置中的自定义上限'};
  }
  try {
    const endpoint = new URL(model?.baseUrl);
    const path = endpoint.pathname.replace(/\/+$/, '');
    if (endpoint.protocol === 'https:' && endpoint.hostname === 'api.deepseek.com' && !endpoint.port
      && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash
      && OFFICIAL_PATHS.has(path) && DEEPSEEK_IDS.has(model?.model)) {
      return {contextTokens:1048576, source:'official', label:'DeepSeek 官方接口说明', sourceUrl:DEEPSEEK_SOURCE,
        sourceUrls:[DEEPSEEK_SOURCE,'https://api-docs.deepseek.com/quick_start/pricing/'], reviewedAt:CONTEXT_LIMITS_REVIEWED_AT};
    }
  } catch {/* An unset/invalid address cannot identify an official model. */}
  return {contextTokens:null, source:'unknown', label:'服务未提供可确认的上下文上限'};
}

const estimates = new Map();
let cachedCharacters = 0;
/** Approximate mixed CJK, Latin, code, punctuation and emoji without a tokenizer. */
export function estimateTextTokens(input) {
  const text = typeof input === 'string' ? input : '';
  if (!text) return 0;
  if (estimates.has(text)) return estimates.get(text);
  let cjk = 0, latin = 0, spaces = 0, punctuation = 0, other = 0;
  for (const character of text) {
    const point = character.codePointAt(0);
    if ((point >= 0x3400 && point <= 0x9fff) || (point >= 0x20000 && point <= 0x323af)
      || (point >= 0x3040 && point <= 0x30ff) || (point >= 0xac00 && point <= 0xd7af)) cjk++;
    else if ((point >= 48 && point <= 57) || (point >= 65 && point <= 90) || (point >= 97 && point <= 122)) latin++;
    else if (/\s/u.test(character)) spaces++;
    else if ((point >= 0x21 && point <= 0x7e) || (point >= 0x2000 && point <= 0x206f) || (point >= 0x3000 && point <= 0x303f)) punctuation++;
    else other += point > 0xffff ? 3 : 1.5;
  }
  const result = Math.max(1, Math.ceil(cjk * 1.3 + latin / 4 + spaces / 6 + punctuation * 0.7 + other));
  if (text.length >= 512 && text.length <= 2_000_000) {
    while (cachedCharacters + text.length > 4_000_000 || estimates.size >= 64) {
      const first = estimates.keys().next().value;
      if (first === undefined) break;
      estimates.delete(first); cachedCharacters -= first.length;
    }
    estimates.set(text, result); cachedCharacters += text.length;
  }
  return result;
}

function messageEstimate(messages) {
  let tokens = 0, imageCount = 0, count = 0;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object' || message.error) continue;
    const content = message.content ?? message.text;
    if (typeof content === 'string') tokens += estimateTextTokens(content);
    else if (Array.isArray(content)) for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      if (['text','input_text','output_text'].includes(part.type) && typeof part.text === 'string') tokens += estimateTextTokens(part.text);
      if (['image_url','input_image','image'].includes(part.type)) imageCount++;
    }
    // Wrapper costs vary by provider and model; these are part of the estimate.
    tokens += 4; count++;
  }
  return {tokens:count ? tokens + 3 : 0, imageCount};
}
export function estimateMessagesTokens(messages) { return messageEstimate(messages).tokens; }

/** Draft previews and actual outgoing payloads are deliberately labelled apart. */
export function buildContextUsage(options = {}) {
  const request = options.request && typeof options.request === 'object' ? options.request : null;
  const source = request || options.source === 'request' ? 'request' : 'draft';
  const messages = request?.messages ?? options.messages;
  const estimate = messageEstimate(messages);
  let inputTokens = estimate.tokens, imageCount = estimate.imageCount;
  const attachments = Array.isArray(options.attachments) ? options.attachments : [];
  if (source === 'draft') {
    if (typeof options.draft === 'string' && options.draft) inputTokens += estimateTextTokens(options.draft) + 4;
    for (const attachment of attachments) {
      if (typeof attachment?.text === 'string') inputTokens += estimateTextTokens(attachment.text);
      else if (typeof attachment?.content === 'string') inputTokens += estimateTextTokens(attachment.content);
      if (String(attachment?.type || '').startsWith('image/') || attachment?.type === 'image') imageCount++;
    }
  }
  const reserve = number(request?.maxOutputTokens ?? options.maxOutputTokens);
  const outputReserveKnown = reserve !== null && reserve > 0;
  const outputReserve = outputReserveKnown ? reserve : 0;
  const limit = resolveModelContextWindow(options.model);
  const totalTokens = inputTokens + outputReserve;
  const ratio = limit.contextTokens === null ? null : totalTokens / limit.contextTokens;
  const status = ratio === null ? 'unknown' : ratio >= 1 ? 'exceeded' : ratio >= .8 || imageCount ? 'warning' : 'safe';
  const omittedMessages = number(request?.omittedMessages ?? options.omittedMessages) ?? 0;
  const attachmentSummary = (request?.attachmentSummary ?? options.attachmentSummary) === true;
  const notes = [source === 'request'
    ? '按本轮准备提交的模型请求估算，包含系统提示与传入资料。'
    : '这是当前聊天文字与草稿的预估；系统提示、检索资料会在发送准备后计入。'];
  if (source === 'draft' && attachments.length) notes.push('待发送附件按可提取文字预估，实际发送前可能分段或摘要，原文长度不等于单次请求占用。');
  if (imageCount) notes.push(`含 ${imageCount} 张图片；图像占用取决于模型和尺寸，本次文字估算未计图像 tokens。`);
  if (omittedMessages) notes.push(`本次发送已省略 ${omittedMessages} 条较早消息；完整历史仍保留在聊天记录中。`);
  if (attachmentSummary) notes.push('附件按当次实际传入的摘要或分段计入，并非将全部原件一次发送。');
  notes.push('未使用服务端 tokenizer；估算可能有偏差，实际限制以模型服务为准。');
  return {version:1, estimated:true, source, inputTokens, outputReserve, outputReserveKnown,
    contextTokens:limit.contextTokens, totalTokens, ratio,
    remainingTokens:limit.contextTokens === null ? null : limit.contextTokens - totalTokens,
    status, limitSource:limit.source, limitLabel:limit.label,
    modelLabel:String(options.model?.name || options.model?.model || '未选择模型').slice(0,160),
    omittedMessages, attachmentCount:attachments.length, attachmentSummary, imageCount, notes};
}

export function contextMeterMarkup(usage = buildContextUsage(), options = {}) {
  const id = String(options.id || 'chat-context-meter').replace(/[^a-zA-Z0-9_-]/g, '-') || 'chat-context-meter';
  const source = usage.source === 'request' ? 'request' : 'draft';
  const input = number(usage.inputTokens) ?? 0, output = number(usage.outputReserve) ?? 0;
  const limit = number(usage.contextTokens);
  // "Used" is the prepared input; a future output allocation is not usage.
  const ratio = limit ? input / limit : null;
  const state = ratio === null ? 'unknown' : ratio >= 1 ? 'exceeded' : ratio >= .8 ? 'warning' : 'safe';
  const percent = ratio === null ? null : (ratio * 100).toFixed(1);
  const progress = ratio === null ? 0 : Math.max(0, Math.min(100, ratio * 100));
  const summary = `${percent === null ? '' : percent + '% · '}${compactTokens(input)} / ${limit ? compactTokens(limit) : '未知'} 上下文已使用`;
  const label = `${summary}（估算）。${source === 'request' ? '本轮准备提交的模型请求' : '当前聊天与草稿'}，文字输入约 ${formatted(input)} tokens。${limit ? '上下文上限 '+formatted(limit)+' tokens。' : '上下文上限未知，可在模型设置填写。'}${usage.outputReserveKnown ? '另预留输出 '+formatted(output)+' tokens，未计入已使用。' : '输出预留由服务端决定。'}${usage.imageCount ? '图像用量未包含在文字估算中。' : ''}`;
  return `<div class="context-meter" id="${id}" data-context-status="${state}" data-context-source="${source}">
    <button type="button" class="context-meter-trigger" data-action="context-usage" data-context-status="${state}" data-context-source="${source}" aria-label="${escape(label)}" aria-expanded="false" aria-controls="${id}-details" aria-describedby="${id}-details">
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><circle class="context-meter-track" cx="16" cy="16" r="10"/><circle class="context-meter-fill" cx="16" cy="16" r="10" pathLength="100" style="stroke-dasharray:${progress.toFixed(2)} 100"/></svg>
    </button>
    <div class="context-meter-popover" id="${id}-details" role="tooltip" popover="manual" hidden>
      <span class="context-meter-summary">${escape(summary)}<span class="context-meter-estimate">（估算）</span></span>
    </div>
  </div>`;
}

function placePopover(meter) {
  const button = meter.querySelector('.context-meter-trigger'), panel = meter.querySelector('.context-meter-popover');
  const view = meter.ownerDocument.defaultView;
  if (!button || !panel || !view || panel.hidden) return;
  const viewportWidth = view.innerWidth, viewportHeight = view.innerHeight;
  panel.style.width = 'max-content';
  panel.style.maxWidth = Math.max(0,viewportWidth - 24) + 'px';
  const rect = button.getBoundingClientRect();
  const {width,height} = panel.getBoundingClientRect();
  const center = (rect.left + rect.right) / 2;
  const left = Math.max(12, Math.min(viewportWidth - width - 12, center - width / 2));
  panel.style.left = left + 'px';
  panel.style.setProperty('--context-tooltip-arrow-x', Math.max(10,Math.min(width-10,center-left))+'px');
  const above = rect.top - height - 12 >= 12;
  panel.dataset.contextPlacement = above ? 'top' : 'bottom';
  const top = above ? rect.top - height - 12 : Math.min(viewportHeight - height - 12, rect.bottom + 12);
  panel.style.top = Math.max(12, top) + 'px';
}
function setOpen(meter, open, pinned = false) {
  const panel = meter.querySelector('.context-meter-popover'), trigger = meter.querySelector('.context-meter-trigger');
  if (!panel || !trigger) return;
  panel.hidden = !open; trigger.setAttribute('aria-expanded', String(open));
  meter.dataset.contextPinned = String(open && pinned);
  // The native top layer avoids clipping by the composer's rounded overflow
  // and transformed ancestors. Older browsers retain the fixed-position path.
  if (typeof panel.showPopover === 'function') {
    try {
      if (open && !panel.matches(':popover-open')) panel.showPopover();
      else if (!open && panel.matches(':popover-open')) panel.hidePopover();
    } catch {/* Detached widgets can be replaced while an update is in flight. */}
  } else panel.removeAttribute('popover');
  if (open) placePopover(meter);
}
const installed = new WeakMap();
/** Hover, keyboard focus and phone taps all use the same delegated interaction. */
export function installContextMeterInteractions(root = document) {
  if (installed.has(root)) return installed.get(root);
  const closest = target => target?.closest?.('.context-meter');
  const meters = () => root.querySelectorAll('.context-meter');
  const closeOthers = except => { for (const meter of meters()) if (meter !== except) setOpen(meter, false); };
  const click = event => {
    const trigger = event.target?.closest?.('.context-meter-trigger');
    if (trigger) {
      const meter = closest(trigger), pinned = meter.dataset.contextPinned === 'true';
      closeOthers(meter); setOpen(meter, !pinned, !pinned);
      event.preventDefault(); event.stopPropagation(); return;
    }
    if (!closest(event.target)) closeOthers();
  };
  const over = event => {
    const meter = closest(event.target);
    if (!meter || event.pointerType === 'touch' || meter.contains(event.relatedTarget)) return;
    closeOthers(meter); setOpen(meter, true, meter.dataset.contextPinned === 'true');
  };
  const out = event => {
    const meter = closest(event.target);
    if (!meter || meter.contains(event.relatedTarget) || meter.dataset.contextPinned === 'true' || meter.contains(meter.ownerDocument.activeElement)) return;
    setOpen(meter, false);
  };
  const focus = event => {
    const meter = closest(event.target);
    if (!meter || meter.dataset.contextSuppressFocus === 'true') return;
    closeOthers(meter); setOpen(meter, true, meter.dataset.contextPinned === 'true');
  };
  const blur = event => {
    const meter = closest(event.target);
    if (meter && !meter.contains(event.relatedTarget) && meter.dataset.contextPinned !== 'true') setOpen(meter, false);
  };
  const key = event => {
    if (event.key !== 'Escape') return;
    for (const meter of meters()) {
      const trigger = meter.querySelector('.context-meter-trigger');
      if (trigger?.getAttribute('aria-expanded') !== 'true') continue;
      setOpen(meter, false); meter.dataset.contextSuppressFocus = 'true';
      trigger.focus(); delete meter.dataset.contextSuppressFocus;
      event.preventDefault(); event.stopPropagation();
    }
  };
  const resize = () => { for (const meter of meters()) placePopover(meter); };
  const view = root.defaultView || root.ownerDocument?.defaultView;
  const listeners = [['click',click,true],['pointerover',over,false],['pointerout',out,false],['focusin',focus,false],['focusout',blur,false],['keydown',key,true]];
  for (const args of listeners) root.addEventListener(...args);
  view?.addEventListener('resize',resize);
  const cleanup = () => { for (const args of listeners) root.removeEventListener(...args); view?.removeEventListener('resize',resize); installed.delete(root); };
  installed.set(root,cleanup); return cleanup;
}

/** Replace one widget while retaining an open/pinned tooltip during request updates. */
export function updateContextMeter(element, usage) {
  if (!element?.ownerDocument) return null;
  const document = element.ownerDocument, id = element.id || 'chat-context-meter';
  const open = element.querySelector('.context-meter-trigger')?.getAttribute('aria-expanded') === 'true';
  const pinned = element.dataset.contextPinned === 'true';
  const focused = element.contains(document.activeElement);
  const holder = document.createElement('div'); holder.innerHTML = contextMeterMarkup(usage,{id});
  const next = holder.firstElementChild; element.replaceWith(next);
  if (open) setOpen(next,true,pinned);
  if (focused) next.querySelector('.context-meter-trigger')?.focus();
  return next;
}
