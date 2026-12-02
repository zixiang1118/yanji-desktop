import {session} from './team-auth.mjs';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const FORMATS = new Set(['pdf', 'docx', 'doc', 'pptx', 'ppt', 'xlsx']);
const MAX_REQUEST = 32 * 1024 * 1024;
const MAX_RESPONSE = 32 * 1024 * 1024;
const OFFICE_LAYOUT_TYPES = new Map([
  ['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['pdf','application/pdf'],
]);
const responseHeaders = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer'};
const fail = (status, error, code) => Response.json({error, code}, {status, headers:responseHeaders});

async function boundedBody(body, maximum, signal) {
  if (!body) return new Uint8Array();
  const reader = body.getReader(), chunks = [];
  let length = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > maximum) { await reader.cancel(); const error = new Error('Body too large'); error.tooLarge = true; throw error; }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function converterEndpoint(request, env) {
  const local = LOCAL_HOSTS.has(new URL(request.url).hostname);
  const configured = env.DOCUMENT_CONVERTER_URL;
  if (!configured && !local) return null;
  let base;
  try { base = new URL(configured || 'http://127.0.0.1:8795'); } catch { return null; }
  if (base.username || base.password || base.search || base.hash) return null;
  if (base.protocol !== 'https:' && !(local && base.protocol === 'http:' && LOCAL_HOSTS.has(base.hostname))) return null;
  return {base, local};
}

function isOfficeLayoutBytes(format, bytes) {
  if (format === 'pdf') return new TextDecoder().decode(bytes.subarray(0,5)) === '%PDF-';
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
}

// Only an operator-controlled endpoint receives bytes. No browser cookies,
// model credentials, arbitrary URLs or file-system paths are forwarded.
export function createDocumentConversionHandler({fetchImpl = globalThis.fetch, authorize = session, timeoutMs = 300000} = {}) {
  return async (request, env = {}) => {
    const url = new URL(request.url), health = url.pathname.endsWith('/health');
    const officeLayout = url.pathname.endsWith('/office-layout');
    if (request.method !== (health ? 'GET' : 'POST')) return fail(405, health ? '请使用 GET 请求。' : '请使用 POST 上传文件。', 'method_not_allowed');
    if (request.headers.get('sec-fetch-site') === 'cross-site' || (!health && request.headers.get('origin') !== url.origin)) {
      return fail(403, '请从研迹页面上传文件。', 'invalid_origin');
    }
    const target = converterEndpoint(request, env);
    if (officeLayout && (!target?.local || !LOCAL_HOSTS.has(target.base.hostname))) {
      return fail(503, '旧版 Word 版式转换需要研迹本机服务。', 'local_layout_converter_required');
    }
    if (!target) return fail(503, '文档转换服务尚未配置。PDF 和 Word 可尝试浏览器解析，PPT 请先启动或配置 MarkItDown 服务。', 'converter_not_configured');
    if (!target.local) {
      if (!env.DB) return fail(503, '账号服务未就绪，暂时不能转换文档。', 'account_not_ready');
      try { await authorize(request, env.DB); }
      catch { return fail(401, '请先登录研迹账号，再使用文档转换服务。', 'login_required'); }
    }
    const format = officeLayout && url.searchParams.get('format');
    const outputType = OFFICE_LAYOUT_TYPES.get(format);
    if (officeLayout && (!outputType || Array.from(url.searchParams).length !== 1)) {
      return fail(400, '请选择有效的 Word 版式转换格式。', 'invalid_layout_format');
    }
    let filename, profile;
    if (!health) {
      if (!officeLayout) {
        filename = url.searchParams.get('filename') || '';
        profile = url.searchParams.get('profile') || 'chat';
        if (!filename || filename.length > 240 || /[\\/\x00-\x1f\x7f]/.test(filename) || filename === '.' || filename === '..') return fail(400, '文件名无效，请重新选择文件。', 'invalid_filename');
        if (!FORMATS.has(filename.split('.').pop().toLowerCase())) return fail(415, '此转换接口支持 PDF、Word、PPT 和 XLSX。', 'unsupported_format');
        if (!['chat', 'knowledge'].includes(profile)) return fail(400, '文档解析模式无效。', 'invalid_profile');
      }
      const type = request.headers.get('content-type') || '';
      if (!/^application\/[a-z0-9.+-]+(?:\s*;.*)?$/i.test(type)) return fail(415, '请直接上传原始文件内容。', 'invalid_content_type');
      const declared = request.headers.get('content-length');
      if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_REQUEST)) return fail(413, '转换接口单文件最多 32 MB；PDF 或 Word 可尝试浏览器解析。', 'file_too_large');
      if (profile === 'knowledge' && Number(declared) > 15 * 1024 * 1024) return fail(413, '知识库单个文件不能超过 15 MB。', 'file_too_large');
    }
    const controller = new AbortController();
    const abort = () => controller.abort(request.signal.reason);
    request.signal.addEventListener('abort', abort, {once:true});
    if (request.signal.aborted) abort();
    const timer = setTimeout(() => controller.abort(new Error('Conversion timed out')), timeoutMs);
    try {
      controller.signal.throwIfAborted();
      const destination = new URL(health ? '/health' : officeLayout ? '/v1/office-layout' : '/v1/convert', target.base);
      const headers = {Accept:outputType || 'application/json'};
      if (env.DOCUMENT_CONVERTER_TOKEN && !officeLayout) headers.Authorization = 'Bearer ' + env.DOCUMENT_CONVERTER_TOKEN;
      let body;
      if (!health) {
        const maximum = profile === 'knowledge' ? 15 * 1024 * 1024 : MAX_REQUEST;
        try { body = await boundedBody(request.body, maximum, controller.signal); }
        catch (error) { if (error.tooLarge) return fail(413, '文件超出文档转换大小限制。', 'file_too_large'); throw error; }
        if (!body.byteLength) return fail(400, '文件为空，请重新选择。', 'empty_file');
        if (officeLayout) destination.searchParams.set('format', format);
        else {
          destination.searchParams.set('filename', filename);
          destination.searchParams.set('profile', profile);
        }
        headers['Content-Type'] = 'application/octet-stream';
      }
      const fetchOptions = {method:health ? 'GET' : 'POST', headers, ...(body ? {body} : {}), redirect:'manual', credentials:'omit', signal:controller.signal};
      let upstream = await fetchImpl(destination.href,fetchOptions);
      // An earlier preview may still have its Markdown-only converter running.
      // Use the local companion layout service without interrupting that preview.
      if (officeLayout && upstream.status === 404 && !env.DOCUMENT_CONVERTER_URL) {
        await upstream.body?.cancel();
        const companion = new URL(destination.pathname + destination.search,'http://127.0.0.1:8811');
        upstream = await fetchImpl(companion.href,fetchOptions);
      }
      if (upstream.status >= 300 && upstream.status < 400) { await upstream.body?.cancel(); return fail(502, '文档转换服务返回了重定向，请检查服务配置。', 'invalid_converter_response'); }
      if (!upstream.ok) {
        await upstream.body?.cancel();
        const messages = {
          400:'文件或转换参数无效，请重新选择。', 413:'文件超出转换服务处理上限。',
          415:'转换服务不支持此文件格式；旧版 PPT/Word 需要本机 LibreOffice。',
          422:'此文件无法完成转换，可能已损坏、加密或包含无法读取的内容。',
          429:'转换任务较多，请稍后重试。', 503:'文档转换服务繁忙或尚未启动，请稍后重试。',
          504:'文档转换超时，请拆分文件或稍后重试。'
        };
        const status = messages[upstream.status] ? upstream.status : 502;
        return fail(status, messages[status] || '文档转换服务未完成请求。', 'conversion_failed');
      }
      if (officeLayout) {
        if (upstream.headers.get('content-type')?.split(';')[0] !== outputType) {
          await upstream.body?.cancel();
          return fail(502, '本机 Office 转换结果的格式无效。', 'invalid_converter_response');
        }
        let bytes;
        try { bytes = await boundedBody(upstream.body,MAX_RESPONSE,controller.signal); }
        catch (error) {
          if (controller.signal.aborted) throw error;
          return fail(502, '本机 Office 转换结果过大或格式无效。', 'invalid_converter_response');
        }
        if (!isOfficeLayoutBytes(format,bytes)) return fail(502, '本机 Office 转换结果的格式无效。', 'invalid_converter_response');
        return new Response(bytes,{headers:{...responseHeaders,'Content-Type':outputType}});
      }
      if (!/^application\/json(?:;|$)/i.test(upstream.headers.get('content-type') || '')) { await upstream.body?.cancel(); return fail(502, '文档转换服务返回格式无效。', 'invalid_converter_response'); }
      let payload;
      try { payload = JSON.parse(new TextDecoder().decode(await boundedBody(upstream.body, MAX_RESPONSE, controller.signal))); }
      catch (error) { if (controller.signal.aborted) throw error; return fail(502, '文档转换结果过大或格式无效。', 'invalid_converter_response'); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail(502, '文档转换服务返回结果无效。', 'invalid_converter_response');
      if (health) {
        const version = payload.engineVersion || payload.version;
        return Response.json({status:payload.status === 'ok' || payload.ok === true ? 'ok' : 'unavailable', engine:'markitdown', ...(typeof version === 'string' ? {version:version.slice(0,40)} : {})}, {headers:responseHeaders});
      }
      if (payload.engine !== 'markitdown' || payload.format !== 'markdown' || typeof payload.text !== 'string') return fail(502, '文档转换结果缺少 Markdown 正文。', 'invalid_converter_response');
      // Do not spread a server response into the client object: service internals,
      // paths or credentials must not become user-facing metadata.
      const result = {version:1, engine:'markitdown', format:'markdown', text:payload.text, markdown:payload.text,
        warnings:Array.isArray(payload.warnings) ? payload.warnings.filter(x => typeof x === 'string').slice(0,30).map(x => x.slice(0,1000)) : []};
      if (Number.isSafeInteger(payload.pages) && payload.pages > 0) result.pages = payload.pages;
      const coverage = payload.coverage || {};
      result.coverage = {profile, extractedCharacters:payload.text.length, truncated:coverage.truncated === true};
      for (const key of ['totalPages', 'pagesRead', 'pagesWithText', 'sourceCharacters', 'maxCharacters']) {
        if (Number.isSafeInteger(coverage[key]) && coverage[key] >= 0) result.coverage[key] = coverage[key];
      }
      for (const key of ['pageLimitReached', 'characterLimitReached']) if (typeof coverage[key] === 'boolean') result.coverage[key] = coverage[key];
      const metadata = payload.metadata || {};
      result.metadata = {ocr:false, pageMapping:metadata.pageMapping === true};
      for (const key of ['engineVersion', 'sourceRevision']) if (typeof metadata[key] === 'string') result.metadata[key] = metadata[key].slice(0,100);
      if (Number.isSafeInteger(metadata.slideCount) && metadata.slideCount > 0) result.metadata.slideCount = metadata.slideCount;
      return Response.json(result, {headers:responseHeaders});
    } catch {
      if (request.signal.aborted) return fail(499, '文档转换已取消。', 'cancelled');
      if (controller.signal.aborted) return fail(504, '文档转换超时，请拆分文件后重试。', 'conversion_timeout');
      return fail(503, '无法连接 MarkItDown 文档转换服务。请启动研迹文档转换服务后重试。', 'converter_unavailable');
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener('abort', abort);
    }
  };
}
