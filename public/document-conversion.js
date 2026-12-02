/** Same-origin document conversion client. Returned Markdown remains untrusted text. */
export const DOCUMENT_CONVERSION_TYPES = Object.freeze(['pdf', 'docx', 'doc', 'pptx', 'ppt', 'xlsx']);
const KNOWLEDGE_BYTES = 15 * 1024 * 1024;
const KNOWLEDGE_CHARACTERS = 500000;
const SERVICE_TIMEOUT_MS = 300000;
const plainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').trim();
const safeNote = value => clean(value).slice(0, 900);
const unavailable = '文档转换服务未启动或尚未配置。请运行研迹本地文档转换服务；在线站点请联系管理员配置转换服务。PPT/PPTX 可先另存为 PDF，XLSX 可先另存为 CSV 后上传。';

// Knowledge records retain provenance in their existing warnings field.
export function isConvertedMarkdown(document) {
  return document?.conversion?.engine === 'markitdown' && document.conversion.format === 'markdown' &&
    document.conversion.ocr === false && typeof document.conversion.pageMapping === 'boolean' ||
    Array.isArray(document?.warnings) && document.warnings.some(note => typeof note === 'string' && note.startsWith('转换来源：MarkItDown（Markdown）；'));
}

export class DocumentConversionError extends Error {
  constructor(message, { code = 'CONVERSION_FAILED', fallbackAllowed = true } = {}) {
    super(message); this.name = 'DocumentConversionError'; this.code = code; this.fallbackAllowed = fallbackAllowed;
  }
}
function invalid(message = '文档转换服务返回了无效结果，请重试或联系管理员。') { throw new DocumentConversionError(message, {code:'INVALID_RESPONSE'}); }
function limited(message) { throw new DocumentConversionError(message, {code:'DOCUMENT_LIMIT', fallbackAllowed:false}); }

export function validateDocumentConversion(value, { profile = 'chat', type } = {}) {
  if (!plainObject(value) || value.version !== 1 || value.engine !== 'markitdown' || value.format !== 'markdown' ||
      typeof value.text !== 'string' || (value.markdown !== undefined && value.markdown !== value.text) ||
      !Array.isArray(value.warnings) || value.warnings.some(note => typeof note !== 'string') ||
      !plainObject(value.metadata) || value.metadata.ocr !== false || typeof value.metadata.pageMapping !== 'boolean') invalid();
  const original = value.text, text = clean(original), inputCoverage = value.coverage;
  if (!plainObject(inputCoverage) || inputCoverage.profile !== profile || typeof inputCoverage.truncated !== 'boolean' ||
      !count(inputCoverage.extractedCharacters) || inputCoverage.extractedCharacters !== original.length) invalid();
  if (inputCoverage.sourceCharacters !== undefined && (!count(inputCoverage.sourceCharacters) ||
      (!inputCoverage.truncated && inputCoverage.sourceCharacters !== original.length) ||
      (inputCoverage.truncated && inputCoverage.sourceCharacters < original.length))) invalid();
  const coverage = {profile, truncated:inputCoverage.truncated, extractedCharacters:text.length};
  if (inputCoverage.sourceCharacters !== undefined) coverage.sourceCharacters = inputCoverage.truncated ? inputCoverage.sourceCharacters : text.length;
  const conversion = {engine:'markitdown', format:'markdown', ocr:false, pageMapping:value.metadata.pageMapping};
  for (const key of ['engineVersion', 'sourceRevision']) {
    if (value.metadata[key] !== undefined) {
      if (typeof value.metadata[key] !== 'string' || value.metadata[key].length > 256) invalid();
      const safe = clean(value.metadata[key]);
      if (/^[A-Za-z0-9][A-Za-z0-9._+\-]{0,79}$/.test(safe)) conversion[key] = safe;
    }
  }
  if (value.metadata.slideCount !== undefined) {
    if (!count(value.metadata.slideCount) || value.metadata.slideCount < 1 || value.metadata.slideCount > 100000 || !['ppt','pptx'].includes(type)) invalid();
    conversion.slideCount = value.metadata.slideCount;
  }
  let pages;
  const hasPageCounts = ['totalPages','pagesRead','pagesWithText'].some(key => inputCoverage[key] !== undefined);
  if (type === 'pdf' && conversion.pageMapping) {
    pages = value.pages;
    if (!count(pages) || pages < 1 || inputCoverage.totalPages !== pages ||
        !count(inputCoverage.pagesRead) || inputCoverage.pagesRead > pages ||
        !count(inputCoverage.pagesWithText) || inputCoverage.pagesWithText > inputCoverage.pagesRead ||
        (!coverage.truncated && inputCoverage.pagesRead !== pages)) invalid();
    if (profile === 'knowledge' && pages > 500) limited(`PDF 共 ${pages} 页，知识库最多支持 500 页，请拆分后上传。`);
    const markers = [...text.matchAll(/\[第 (\d+) 页\]/g)].map(match => Number(match[1]));
    if ((text && inputCoverage.pagesWithText > 0 && !markers.length) ||
        markers.some((page, index) => page < 1 || page > pages || (index > 0 && page <= markers[index - 1]))) invalid('转换结果缺少可靠的 PDF 页码标记，请重试或改用浏览器提取。');
    Object.assign(coverage, {totalPages:pages, pagesRead:inputCoverage.pagesRead, pagesWithText:inputCoverage.pagesWithText});
  } else if (value.pages !== undefined || hasPageCounts || conversion.pageMapping) invalid('转换结果中的页码映射无效，未保存不可靠的页数。');
  const warnings = [...new Set(value.warnings.map(safeNote).filter(Boolean))].slice(0, 27);
  warnings.unshift('转换来源：MarkItDown（Markdown）；未执行 OCR。');
  if (type === 'pdf' && !conversion.pageMapping) warnings.push('此转换结果没有逐页映射，无法按原 PDF 页码精确定位。');
  if (!text) warnings.push(type === 'pdf' ? '未提取到正文文字；扫描或图片 PDF 请先做 OCR 后重新上传。' : '文档没有可提取的正文文字，请检查原文件。');
  let canonical = text;
  if (profile === 'knowledge') {
    coverage.maxCharacters = KNOWLEDGE_CHARACTERS;
    if (inputCoverage.maxCharacters !== undefined && inputCoverage.maxCharacters !== KNOWLEDGE_CHARACTERS) invalid();
    if (text.length > KNOWLEDGE_CHARACTERS) {
      const marker = '\n\n[文字已截断：文件内容超过 500000 字符，仅保留前部内容。]';
      canonical = text.slice(0, KNOWLEDGE_CHARACTERS - marker.length).replace(/[\ud800-\udbff]$/, '') + marker;
      coverage.sourceCharacters = Math.max(coverage.sourceCharacters || 0, text.length);
      coverage.extractedCharacters = canonical.length; coverage.truncated = true;
      warnings.push('知识库提取文字超过 500000 字符，仅保存前部内容。');
    }
  }
  return {text:canonical, warnings:[...new Set(warnings)].slice(0, 30), coverage, conversion, ...(pages ? {pages} : {})};
}

export async function convertDocument(file, {profile = 'chat', signal, onProgress, timeoutMs = SERVICE_TIMEOUT_MS, fetchImpl = globalThis.fetch} = {}) {
  if (!['chat','knowledge'].includes(profile)) throw new DocumentConversionError('文档解析模式无效。', {fallbackAllowed:false});
  const type = String(file?.name || '').split('.').pop().toLowerCase();
  if (!file || !DOCUMENT_CONVERSION_TYPES.includes(type) || !Number.isFinite(file.size) || file.size < 1) throw new DocumentConversionError('请选择有效的 PDF、Word、PPT 或 XLSX 文件。', {fallbackAllowed:false});
  if (type === 'doc' && profile !== 'chat') throw new DocumentConversionError('知识库请将旧版 DOC 另存为 DOCX 后上传。', {fallbackAllowed:false});
  if (profile === 'knowledge' && file.size > KNOWLEDGE_BYTES) limited('知识库单个文件不能超过 15 MB，请压缩或拆分后上传。');
  signal?.throwIfAborted();
  if (typeof fetchImpl !== 'function') throw new DocumentConversionError(unavailable, {code:'SERVICE_UNAVAILABLE'});
  const controller = new AbortController();
  let timer, abort, rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const cancel = reason => { controller.abort(reason); rejectAbort(reason); };
  abort = () => cancel(signal.reason || new DOMException('已取消文档转换。', 'AbortError'));
  signal?.addEventListener('abort', abort, {once:true});
  timer = setTimeout(() => cancel(new DocumentConversionError('文档转换等待超过 5 分钟，已停止。请拆分文件或检查转换服务后重试。', {code:'CONVERSION_TIMEOUT'})), timeoutMs);
  try {
    try { onProgress?.('正在使用文档转换服务提取 Markdown…'); } catch {}
    const operation = async () => {
      let response;
      try {
        response = await fetchImpl(`/api/documents/convert?filename=${encodeURIComponent(file.name)}&profile=${profile}`, {
          method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/octet-stream','Accept':'application/json'}, body:file, signal:controller.signal
        });
      } catch (error) {
        if (controller.signal.aborted) throw controller.signal.reason;
        throw new DocumentConversionError(unavailable, {code:'SERVICE_UNAVAILABLE'});
      }
      if (response.status === 404 || response.status === 502 || response.status === 503) throw new DocumentConversionError(unavailable, {code:'SERVICE_UNAVAILABLE'});
      if (!response.headers?.get('content-type')?.includes('application/json')) invalid('文档转换接口未返回 JSON。请确认转换服务和站点代理已启动。');
      let result;
      try { result = await response.json(); } catch { invalid(); }
      if (!response.ok) {
        const detail = typeof result?.error === 'string' ? safeNote(result.error) : typeof result?.error?.message === 'string' ? safeNote(result.error.message) : '';
        throw new DocumentConversionError(detail || `文档转换失败（HTTP ${response.status}），请检查文件或转换服务。`);
      }
      return validateDocumentConversion(result, {profile, type});
    };
    const result = await Promise.race([operation(), aborted]);
    signal?.throwIfAborted();
    try { onProgress?.('Markdown 提取完成'); } catch {}
    return result;
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
