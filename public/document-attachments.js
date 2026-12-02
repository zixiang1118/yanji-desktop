const PARSE_PROFILES = Object.freeze({
  chat: Object.freeze({}),
  knowledge: Object.freeze({ maxFileBytes: 15 * 1024 * 1024, maxTextChars: 500000, maxPdfPages: 500 }),
  manuscript: Object.freeze({ maxFileBytes: 15 * 1024 * 1024 })
});
const WORKER_IDLE_TIMEOUT_MS = 180000;
const MAX_ZIP_ENTRY_BYTES = 30 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5000;
const vendorUrl = path => new URL(`./vendor/${path}`, import.meta.url).href;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

class AttachmentError extends Error {
  constructor(message) { super(message); this.name = 'AttachmentError'; }
}

function parseProfile(value = 'chat') {
  if (!Object.hasOwn(PARSE_PROFILES, value)) throw new AttachmentError('文档解析模式无效，请重新选择文件。');
  return { profile: value, ...PARSE_PROFILES[value] };
}

function attachmentType(name, profile) {
  const extension = String(name || '').split('.').pop().toLowerCase();
  if (profile === 'manuscript' && extension !== 'docx') throw new AttachmentError('请选择 .docx 格式的 Word 文档。');
  if (extension === 'doc') {
    if (profile === 'chat') return extension;
    throw new AttachmentError('课题组知识库需使用 .docx，请用 Word 或 WPS 另存后上传。');
  }
  if (!['pdf', 'docx', 'pptx', 'ppt', 'xlsx', 'txt', 'md', 'csv'].includes(extension)) {
    throw new AttachmentError('支持 PDF、Word、PPT/PPTX、XLSX、TXT、Markdown 和 CSV 文件。');
  }
  return extension;
}

function validateFile(file, limits) {
  if (!file || typeof file.name !== 'string' || typeof file.arrayBuffer !== 'function') {
    throw new AttachmentError('未读取到有效文件，请重新选择。');
  }
  if (!Number.isFinite(file.size) || file.size < 1) throw new AttachmentError('文件为空，无法提取文字。');
  if (limits.maxFileBytes && file.size > limits.maxFileBytes) {
    throw new AttachmentError(limits.profile === 'manuscript'
      ? 'Word 原稿不能超过 15 MB，请按章节拆分后导入。'
      : '知识库单个文件不能超过 15 MB，请压缩或拆分后上传。');
  }
  return attachmentType(file.name, limits.profile);
}

/** Prefer same-origin conversion for office/PDF documents; browser fallback stays isolated. */
export async function parseAttachment(file, { onProgress, profile = 'chat', signal, templateLayout = false } = {}) {
  const limits = parseProfile(profile);
  const type = validateFile(file, limits);
  const capturePdfLayout = type === 'pdf' && templateLayout === true;
  const parseTemplateLocally = templateLayout === true && ['pdf','docx'].includes(type);
  signal?.throwIfAborted();
  const notify = message => { if (typeof onProgress === 'function') { try { onProgress(message); } catch {} } };
  const id = globalThis.crypto?.randomUUID?.() || `attachment-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let conversionWarning;
  // This module is also its own Worker entry. Do not import the network client
  // there: the Worker deliberately allows only bundled parser resources.
  if (profile !== 'manuscript' && !parseTemplateLocally && typeof document !== 'undefined' && !inAttachmentWorker && ['pdf','docx','doc','pptx','ppt','xlsx'].includes(type)) {
    try {
      const {convertDocument} = await import('./document-conversion.js');
      signal?.throwIfAborted();
      const converted = await convertDocument(file, {profile, signal, onProgress:notify});
      return {id, name:file.name, type, size:file.size, ...converted};
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError' || error?.fallbackAllowed === false) throw error;
      if (['ppt','pptx','xlsx'].includes(type)) throw new AttachmentError((error?.message || '文档转换失败。') + ' 此格式需要文档转换服务；PPT 可另存为 PDF，XLSX 可另存为 CSV 后重试。');
      conversionWarning = '文档转换服务未完成：' + String(error?.message || '服务不可用').slice(0, 650) + '；已改用浏览器本机提取原文。';
      notify('转换服务暂不可用，正在改用浏览器本机解析…');
    }
  } else if (['ppt','pptx','xlsx'].includes(type)) {
    throw new AttachmentError('此格式需要在研迹页面启动文档转换服务；PPT 可另存为 PDF，XLSX 可另存为 CSV 后上传。');
  }
  notify('正在读取文件…');
  let buffer;
  try { buffer = await file.arrayBuffer(); } catch { throw new AttachmentError('文件读取失败，请重新选择。'); }
  signal?.throwIfAborted();
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== file.size) {
    throw new AttachmentError('文件大小异常，已停止读取。');
  }
  if (typeof Worker === 'undefined') throw new AttachmentError('当前浏览器不支持安全文档解析，请更新浏览器后重试。');
  return new Promise((resolve, reject) => {
    let worker, timer, settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker?.terminate();
      if (error) reject(error);
      else { notify('文字提取完成'); resolve({ id, name: file.name, type, size: file.size, ...result,
        warnings:conversionWarning ? [conversionWarning, ...(result.warnings || [])].slice(0, 30) : (result.warnings || []) }); }
    };
    const abort = () => finish(signal.reason || new DOMException('已取消解析。', 'AbortError'));
    const keepAlive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(new AttachmentError('文档解析长时间没有响应，已停止。可重新选择文件再试。')), WORKER_IDLE_TIMEOUT_MS);
    };
    try {
      worker = new Worker(new URL('./document-attachments.js', import.meta.url), { type: 'module', name: 'yanji-document-text' });
      signal?.addEventListener('abort', abort, { once: true });
      keepAlive();
      worker.onmessage = event => {
        const message = event.data;
        if (message?.kind === 'progress') { keepAlive(); notify(String(message.message)); }
        else if (message?.kind === 'done') finish(null, message.result);
        else if (message?.kind === 'error') finish(new AttachmentError(message.message || '文档解析失败，请重新选择文件。'));
      };
      worker.onerror = event => {
        event.preventDefault?.();
        finish(new AttachmentError('文档解析组件加载失败，请刷新页面，并确认浏览器允许本站运行 Worker。'));
      };
      worker.onmessageerror = () => finish(new AttachmentError('文档解析结果读取失败，请重试。'));
      // Only the named profile and PDF layout flag cross the Worker boundary.
      worker.postMessage({ kind: 'parse', buffer, type, profile: limits.profile, templateLayout:capturePdfLayout }, [buffer]);
    } catch {
      finish(new AttachmentError('无法启动安全文档解析，请使用 HTTPS 或本机预览地址打开网页。'));
    }
  });
}

/** The tray and the conversation both use metadata-only chips. */
export function attachmentsMarkup(items = [], messageIndex) {
  if (!Array.isArray(items) || !items.length) return '';
  const sent = Number.isInteger(messageIndex);
  return `<div class="attachment-chips ${sent ? 'sent-attachments' : 'attachment-list'}" role="list" aria-label="对话附件">${items.map((item, index) => {
    const name = escapeHtml(item.name || '未命名文件');
    const type = String(item.type || String(item.name || '').split('.').pop() || '文档').toUpperCase();
    const word = type === 'DOC' || type === 'DOCX', slides = type === 'PPT' || type === 'PPTX';
    const status = item.status === 'parsing' || item.status === 'error' ? item.status : 'ready';
    const characters = item.characters ?? item.text?.length;
    const note = status === 'parsing' ? (item.progress || '正在读取…') : status === 'error' ? '读取失败' :
      characters === 0 ? ((item.warnings || []).some(w => /OCR/i.test(w)) ? '需要 OCR' : '无可读文字') : '';
    const action = sent ? `data-action="view-attachment" data-index="${messageIndex}" data-attachment="${index}"` :
      `data-action="view-draft-attachment" data-id="${escapeHtml(item.id)}"`;
    return `<div role="listitem" class="attachment-card attachment-${status}"><button type="button" class="attachment-open${sent ? ' sent-attachment' : ''}" ${action} ${status === 'parsing' ? 'disabled' : ''} aria-label="查看附件：${name}" title="${name}">
      <span class="attachment-file-icon ${word ? 'file-word' : slides ? 'file-ppt' : type === 'XLSX' ? 'file-sheet' : type === 'PDF' ? 'file-pdf' : 'file-text'}" aria-hidden="true">${escapeHtml(type)}</span>
      <span class="attachment-info"><span class="attachment-name">${name}</span>${note ? `<span class="attachment-status">${escapeHtml(note)}</span>` : ''}</span>
    </button>${sent ? '' : `<button type="button" class="attachment-remove" data-action="remove-attachment" data-id="${escapeHtml(item.id)}" aria-label="移除附件：${name}" title="移除附件"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M7 17 17 7"/></svg></button>`}</div>`;
  }).join('')}</div>`;
}

function cleanText(text) {
  return String(text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').trim();
}

function extractedText(source, warnings, limits, pageInfo, stoppedEarly = false) {
  let text = cleanText(source);
  const sourceCharacters = text.length;
  const truncated = stoppedEarly || Boolean(limits.maxTextChars && text.length > limits.maxTextChars);
  if (truncated) {
    const marker = `\n\n[文字已截断：文件内容超过 ${limits.maxTextChars} 字符，仅保留前部内容。]`;
    warnings.push(`知识库提取文字超过 ${limits.maxTextChars} 字符，仅保存前部内容。`);
    const prefix = text.slice(0, limits.maxTextChars - marker.length).replace(/[\ud800-\udbff]$/, '');
    text = prefix + marker;
  }
  return { text, warnings, coverage: {
    profile: limits.profile, ...(limits.maxTextChars ? {maxCharacters:limits.maxTextChars} : {}),
    truncated, extractedCharacters:text.length, ...(pageInfo || {sourceCharacters})
  }};
}

function guardWorkerNetwork() {
  const nativeFetch = globalThis.fetch?.bind(globalThis);
  const allowed = new URL('./vendor/', import.meta.url);
  globalThis.fetch = (input, options = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, import.meta.url);
    if (!nativeFetch || url.origin !== allowed.origin || !url.pathname.startsWith(allowed.pathname)) {
      return Promise.reject(new AttachmentError('文档外部资源访问已被阻止。'));
    }
    return nativeFetch(input, { ...options, credentials: 'omit' });
  };
  globalThis.XMLHttpRequest = class { constructor() { throw new AttachmentError('文档外部资源访问已被阻止。'); } };
}

async function parsePdf(buffer, progress, limits = parseProfile(), captureLayout = false) {
  const header = new TextDecoder('latin1').decode(buffer.slice(0, 1024));
  if (!header.includes('%PDF-')) throw new AttachmentError('文件不是有效 PDF，或文件已经损坏。');
  progress('正在加载 PDF 文字解析器…');
  let pdfjs;
  try {
    // The legacy release still assumes this 2024 API. Supply it only when
    // absent, and only in this disposable parsing Worker (never on the page).
    if (typeof Promise.withResolvers !== 'function') {
      Object.defineProperty(Promise, 'withResolvers', {
        configurable: true, writable: true,
        value: function withResolvers() {
          let resolve, reject;
          const promise = new this((res, rej) => { resolve = res; reject = rej; });
          return { promise, resolve, reject };
        }
      });
    }
    // Mozilla's legacy build includes the language/API compatibility layer.
    // Load it inside the parsing Worker so its polyfills reach the realm that
    // actually needs them. Keep the API and core Worker on the same release.
    pdfjs = await import(vendorUrl('pdfjs-6.4.299/legacy/build/pdf.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = vendorUrl('pdfjs-6.4.299/legacy/build/pdf.worker.mjs');
    // Reuse our isolated, network-guarded Worker instead of spawning another.
    await import(vendorUrl('pdfjs-6.4.299/legacy/build/pdf.worker.mjs'));
  } catch {
    throw new AttachmentError('PDF 解析组件未能加载，请刷新页面并检查网络；若仍失败，请更新浏览器后重试。');
  }
  let task;
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      // The DOM resource loader requires document.baseURI, which is absent in
      // a Worker. Core fetches stay behind guardWorkerNetwork and can load CJK
      // character maps and standard fonts from the same-origin vendor folder.
      useWorkerFetch: true,
      useWasm: false,
      enableXfa: false,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      maxImageSize: 0,
      disableRange: true,
      disableStream: true,
      disableAutoFetch: true,
      cMapUrl: vendorUrl('pdfjs-6.4.299/cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: vendorUrl('pdfjs-6.4.299/standard_fonts/'),
      verbosity: 0
    });
    const pdf = await task.promise;
    if (limits.maxPdfPages && pdf.numPages > limits.maxPdfPages) throw new AttachmentError(`PDF 共 ${pdf.numPages} 页，知识库最多支持 ${limits.maxPdfPages} 页，请拆分后上传。`);
    const warnings = ['仅提取 PDF 文字；图片、公式及表格布局可能无法完整保留。'];
    const pages = [], layoutSamples = [];
    let characters = 0, truncated = false, textPages = 0, pagesRead = 0;
    for (let number = 1; number <= pdf.numPages && !truncated; number++) {
      progress(`正在提取 PDF 文字（${number}/${pdf.numPages} 页）…`);
      const page = await pdf.getPage(number);
      const viewport = captureLayout && number <= 4 ? page.getViewport({scale:1}) : null;
      const layoutSample = viewport ? {width:viewport.width,height:viewport.height,runs:[]} : null;
      if (layoutSample) layoutSamples.push(layoutSample);
      const reader = page.streamTextContent({ includeMarkedContent: false, disableNormalization: false }).getReader();
      const runs = [];
      let lastY;
      const layoutFonts = viewport ? new Map() : null;
      try {
        while (!truncated) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (layoutFonts) for (const [id,value] of Object.entries(chunk.value.styles || {})) layoutFonts.set(id,value.fontFamily);
          for (const item of chunk.value.items || []) {
            if (typeof item.str !== 'string' || !item.str.trim()) continue;
            if (layoutSample && layoutSample.runs.length < 1500 && item.transform) {
              const [a,b,c,d,x,baseline] = pdfjs.Util.transform(viewport.transform,item.transform);
              const size = Math.hypot(c,d);
              // Layout samples are meant for horizontal prose; the ordinary
              // text extraction still reads vertical text and rotated labels.
              if (Math.abs(b) < Math.abs(a) * .2 && Math.abs(c) < Math.abs(d) * .2) {
                layoutSample.runs.push({text:item.str.trim().slice(0,1000),x,y:baseline,
                  width:item.width * (page.userUnit || 1),size,font:layoutFonts.get(item.fontName)});
              }
            }
            if (!runs.length) {
              const marker = `\n\n[第 ${number} 页]\n`;
              runs.push(marker); characters += marker.length; textPages++;
            }
            const y = item.transform?.[5];
            if (Number.isFinite(y) && Number.isFinite(lastY) && Math.abs(y - lastY) > 2 && !runs.at(-1).endsWith('\n')) {
              runs.push('\n'); characters++;
            }
            runs.push(item.str, item.hasEOL ? '\n' : ' ');
            characters += item.str.length + 1;
            lastY = y;
            if (limits.maxTextChars && characters > limits.maxTextChars) { truncated = true; break; }
          }
        }
      } finally {
        try { await reader.cancel(); } catch {}
        reader.releaseLock();
        page.cleanup();
      }
      pages.push(runs.join(''));
      pagesRead++;
    }
    if (!textPages) warnings.push('未检测到可提取文字，可能是扫描件或图片 PDF。请先进行 OCR 文字识别后再上传；本网页未执行 OCR。');
    else if (textPages < pagesRead) warnings.push('部分页面没有可提取文字，可能是扫描页或空白页；扫描页需要先进行 OCR。');
    let templateLayout = null;
    if (captureLayout) {
      try {
        const {describePdfTemplateLayout} = await import('./academic-template-layout.js');
        templateLayout = describePdfTemplateLayout(layoutSamples);
      } catch { /* A layout sample may be incomplete; keep the extracted text. */ }
    }
    return { pages: pdf.numPages, ...(templateLayout ? {templateLayout} : {}), ...extractedText(pages.join(''), warnings, limits, {
      totalPages: pdf.numPages, pagesRead, pagesWithText:textPages
    }, truncated) };
  } catch (error) {
    if (error?.name === 'PasswordException') throw new AttachmentError('PDF 已加密或需要密码，请先解密并另存为普通 PDF 后上传。');
    if (error instanceof AttachmentError) throw error;
    if (error?.name === 'InvalidPDFException') throw new AttachmentError('PDF 文件无效或已损坏，请确认能在本机打开，或另存为新的 PDF 后重试。');
    if (/Setting up fake worker failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(error?.message || '')) {
      throw new AttachmentError('PDF 解析组件加载失败，请刷新页面并检查网络后重试。');
    }
    if (['TypeError', 'ReferenceError', 'SyntaxError'].includes(error?.name)) {
      throw new AttachmentError('PDF 解析器遇到浏览器兼容性问题，请更新浏览器后重试。');
    }
    throw new AttachmentError('PDF 文字提取未完成，请重试；若仍失败，可将文件另存为新的 PDF 后重新导入。');
  } finally { try { await task?.destroy(); } catch {} }
}

function inspectZip(buffer, limits) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  // For chat, bound extra bytes created by inflation. A large stored image
  // should not use the same expansion allowance as highly compressed XML.
  const chatFile = limits.profile === 'chat';
  const totalBudget = MAX_ZIP_TOTAL_BYTES + (chatFile ? bytes.length : 0);
  const invalid = () => { throw new AttachmentError('DOCX 压缩结构无效或不受支持，请用 Word 或 WPS 重新另存为 .docx。'); };
  const fits = (offset, length, end = bytes.length) => Number.isInteger(offset) && offset >= 0 && length >= 0 && offset + length <= end;
  const u16 = offset => view.getUint16(offset, true), u32 = offset => view.getUint32(offset, true);
  if (bytes.length < 22 || u32(0) !== 0x04034b50) invalid();
  let eocd = -1;
  for (let offset = bytes.length - 4; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (u32(offset) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0 || !fits(eocd, 22) || eocd + 22 + u16(eocd + 20) !== bytes.length || u16(eocd + 4) || u16(eocd + 6)) invalid();
  const count = u16(eocd + 10), cdSize = u32(eocd + 12), cdStart = u32(eocd + 16), cdEnd = cdStart + cdSize;
  if (!count || count > MAX_ZIP_ENTRIES || count === 0xffff || u16(eocd + 8) !== count || cdEnd !== eocd || !fits(cdStart, cdSize)) invalid();
  let cursor = cdStart, total = 0;
  const entries = [], names = new Set();
  const checkExtra = (offset, length) => {
    const end = offset + length;
    while (offset < end) {
      if (!fits(offset, 4, end)) invalid();
      const tag = u16(offset), size = u16(offset + 2);
      if (!fits(offset + 4, size, end) || tag === 0x0001 || tag === 0x7075) invalid();
      offset += 4 + size;
    }
  };
  for (let index = 0; index < count; index++) {
    if (!fits(cursor, 46, cdEnd) || u32(cursor) !== 0x02014b50) invalid();
    const flags = u16(cursor + 8), method = u16(cursor + 10), crc = u32(cursor + 16);
    const compressed = u32(cursor + 20), uncompressed = u32(cursor + 24), nameLength = u16(cursor + 28);
    const extraLength = u16(cursor + 30), commentLength = u16(cursor + 32), local = u32(cursor + 42);
    if ((flags & ~0x080e) || ![0, 8].includes(method) || u16(cursor + 34) || compressed === 0xffffffff || uncompressed === 0xffffffff || local === 0xffffffff ||
      !nameLength || !fits(cursor + 46, nameLength + extraLength + commentLength, cdEnd)) invalid();
    if (uncompressed > MAX_ZIP_ENTRY_BYTES + (chatFile ? compressed : 0)) throw new AttachmentError('DOCX 中单个内容项解压后过大，已停止解析。');
    total += uncompressed;
    if (total > totalBudget) throw new AttachmentError('DOCX 解压后的数据超过安全范围，已停止解析。');
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    let name;
    try {
      if (!(flags & 0x0800) && nameBytes.some(byte => byte > 0x7f)) invalid();
      name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    } catch { invalid(); }
    const directory = name.endsWith('/'), normalized = directory ? name.slice(0, -1) : name;
    if (!normalized || /[\\:\u0000]/.test(name) || name.startsWith('/') || normalized.split('/').some(part => !part || part === '.' || part === '..') || names.has(normalized)) invalid();
    names.add(normalized);
    if ((directory && (compressed || uncompressed)) || (method === 0 && compressed !== uncompressed)) invalid();
    checkExtra(cursor + 46 + nameLength, extraLength);
    if (!fits(local, 30, cdStart) || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method || u16(local + 26) !== nameLength) invalid();
    const localExtra = u16(local + 28), dataStart = local + 30 + nameLength + localExtra;
    if (!fits(local + 30, nameLength + localExtra, cdStart) || !fits(dataStart, compressed, cdStart)) invalid();
    for (let byte = 0; byte < nameLength; byte++) if (bytes[local + 30 + byte] !== nameBytes[byte]) invalid();
    checkExtra(local + 30 + nameLength, localExtra);
    let end = dataStart + compressed;
    if (!(flags & 8)) {
      if (u32(local + 14) !== crc || u32(local + 18) !== compressed || u32(local + 22) !== uncompressed) invalid();
    } else {
      if ((u32(local + 14) && u32(local + 14) !== crc) || (u32(local + 18) && u32(local + 18) !== compressed) || (u32(local + 22) && u32(local + 22) !== uncompressed)) invalid();
      if (!fits(end, 12, cdStart)) invalid();
      if (u32(end) === 0x08074b50) end += 4;
      if (!fits(end, 12, cdStart) || u32(end) !== crc || u32(end + 4) !== compressed || u32(end + 8) !== uncompressed) invalid();
      end += 12;
    }
    entries.push({ name, method, crc, compressed, uncompressed, local, dataStart, end });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== cdEnd || !names.has('[Content_Types].xml') || !names.has('word/document.xml')) invalid();
  const physical = entries.slice().sort((a, b) => a.local - b.local);
  const fileNames = new Set(entries.filter(entry => !entry.name.endsWith('/')).map(entry => entry.name));
  for (let index = 0; index < physical.length; index++) {
    if ((index === 0 && physical[index].local !== 0) || (index && physical[index].local !== physical[index - 1].end)) invalid();
    const parts = physical[index].name.replace(/\/$/, '').split('/');
    for (let part = 1; part < parts.length; part++) {
      const prefix = parts.slice(0, part).join('/');
      if (fileNames.has(prefix)) invalid();
    }
  }
  if (physical.at(-1).end !== cdStart) invalid();
  return entries;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc >>> 0;
});

async function checkActualZipSizes(buffer, entries, progress) {
  const { Inflate } = await import(vendorUrl('fflate-0.8.2/esm/browser.js'));
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    let actual = 0, crc = 0xffffffff;
    const consume = chunk => {
      actual += chunk.length;
      // inspectZip has already bounded every declared entry and their sum.
      if (actual > entry.uncompressed) {
        throw new AttachmentError('DOCX 实际展开大小超过安全范围或与目录声明不符，已停止解析。');
      }
      for (const byte of chunk) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
    };
    if (entry.method === 0) consume(bytes.subarray(entry.dataStart, entry.dataStart + entry.compressed));
    else {
      const inflate = new Inflate(consume);
      const end = entry.dataStart + entry.compressed;
      for (let offset = entry.dataStart; offset < end; offset += 1024) {
        inflate.push(bytes.subarray(offset, Math.min(offset + 1024, end)), offset + 1024 >= end);
      }
    }
    if (actual !== entry.uncompressed || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) {
      throw new AttachmentError('DOCX 内容校验失败，文件可能已损坏，请另存后重试。');
    }
    if (index % 20 === 0) progress(`正在检查 Word 文档安全范围（${index + 1}/${entries.length} 项）…`);
  }
}

async function parseDocx(buffer, progress, limits = parseProfile()) {
  progress('正在检查 Word 文档安全范围…');
  const entries = inspectZip(buffer, limits);
  await checkActualZipSizes(buffer, entries, progress);
  progress('正在提取 Word 正文文字…');
  await import(vendorUrl('mammoth-1.13.0/mammoth.browser.js'));
  const mammoth = globalThis.mammoth;
  if (!mammoth?.extractRawText) throw new AttachmentError('Word 解析组件加载失败，请刷新页面后重试。');
  if (limits.profile === 'manuscript') {
    let images = 0;
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer }, {
      externalFileAccess: false,
      includeEmbeddedStyleMap: false,
      styleMap: ["p.Title => p.thesis-import-title:fresh", "p[style-name='标题'] => p.thesis-import-title:fresh"],
      convertImage: mammoth.images.imgElement(async () => { images++; return {}; })
    });
    if (result.value.length > 4_000_000) throw new AttachmentError('Word 的可编辑内容过多，请按章节拆分后导入。');
    const warnings = [];
    if (images) warnings.push(`原稿有 ${images} 张图片。导入后可在文稿页重新插入。`);
    if (result.messages?.length) warnings.push('部分 Word 元素未能转换，请对照原稿核对。');
    return { html: result.value, warnings };
  }
  const result = await mammoth.extractRawText({ arrayBuffer: buffer }, { externalFileAccess: false });
  const warnings = ['仅提取 Word 原始文字；图片、公式、文本框和排版可能无法完整保留。'];
  if (result.messages?.length) warnings.push('部分 Word 元素未能转换为文字，请核对原文。');
  const extracted = extractedText(result.value, warnings, limits);
  if (!extracted.text) warnings.push('未检测到可提取文字；文档可能仅包含图片，图片内容需要先进行 OCR。');
  return extracted;
}

async function parseBinaryWord(buffer, progress, limits) {
  progress('正在提取 Word 97–2003 文档文字…');
  await import(vendorUrl('jsdoc-511b912/docToText.js'));
  const sections = globalThis.docToText.sections(buffer);
  if (!sections) throw new AttachmentError('无法读取此 .doc 文件。请用 Word 或 WPS 打开，解除密码保护后另存为 .docx。');
  const parts = [sections.body];
  const labels = {footnotes:'脚注', endnotes:'尾注', headers:'页眉和页脚', annotations:'批注', textboxes:'文本框', headerTextboxes:'页眉文本框'};
  for (const [section, label] of Object.entries(labels)) {
    if (sections[section]?.trim()) parts.push('[' + label + ']\n' + sections[section]);
  }
  const warnings = ['已提取 Word 文字；图片、公式和版式请查看原文件。'];
  const extracted = extractedText(parts.join('\n\n'), warnings, limits);
  if (!extracted.text) warnings.push('未检测到可提取文字；图片内容需要 OCR。');
  return extracted;
}

function parsePlainText(buffer, limits = parseProfile()) {
  const bytes = new Uint8Array(buffer), warnings = [];
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch {
      try { text = new TextDecoder('gb18030', { fatal: true }).decode(bytes); }
      catch { throw new AttachmentError('无法识别文本编码，请另存为 UTF-8 文本后上传。'); }
      warnings.push('文件按 GB18030 编码读取，请核对文字；建议使用 UTF-8。');
    }
  }
  if (text.includes('\u0000')) throw new AttachmentError('该文件可能不是纯文本，请确认文件类型或另存为 UTF-8。');
  const extracted = extractedText(text, warnings, limits);
  if (!extracted.text) warnings.push('文件没有可提取的正文文字。');
  return extracted;
}

const inAttachmentWorker = typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope;
if (inAttachmentWorker) {
  guardWorkerNetwork();
  globalThis.onmessage = async event => {
    if (event.data?.kind !== 'parse') return;
    const progress = message => globalThis.postMessage({ kind: 'progress', message });
    try {
      const { buffer, type } = event.data, limits = parseProfile(event.data.profile);
      if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || (limits.maxFileBytes && buffer.byteLength > limits.maxFileBytes)) {
        throw new AttachmentError('文件大小异常，已停止读取。');
      }
      let result;
      if (type === 'pdf') result = await parsePdf(buffer, progress, limits, event.data.templateLayout === true);
      else if (type === 'docx') result = await parseDocx(buffer, progress, limits);
      else if (type === 'doc' && limits.profile === 'chat') result = await parseBinaryWord(buffer, progress, limits);
      else if (['txt','md','csv'].includes(type)) result = parsePlainText(buffer, limits);
      else throw new AttachmentError('文档类型无效，已停止解析。');
      globalThis.postMessage({ kind: 'done', result });
    } catch (error) {
      globalThis.postMessage({ kind: 'error', message: error instanceof AttachmentError ? error.message : '文档文字提取失败，请确认文件未损坏，或另存为新文件后重试。' });
    }
  };
}
