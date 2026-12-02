import {IMAGE_PROTOCOLS,QWEN_IMAGE_PRESET,resolveImageProtocol,buildFigureImageRequest,extractFigureImageResult} from './figure-image-adapter.js';
import {bailianImageEndpoint,bailianNativeImageBody} from './bailian-endpoints.js';
import {runBailianImageTask,safeBailianTask} from './bailian-tasks.js';
// Dedicated image capabilities and local binary assets. API keys never enter backups.
const SETTINGS = 'yanji-drawing-service-v1';
const KEY = 'yanji-drawing-key-session-v1';
const DATABASE = 'yanji-figure-media-v1';
const STORE = 'media';
const MiB = 1024 * 1024;
const MAX_REFERENCE = 8 * MiB;
const MAX_IMAGE = 20 * MiB;
const MAX_BACKUP = 30 * MiB;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const SIZES = new Set(['auto', '1024x1024', '1536x1024', '1024x1536', '2048x2048', '2848x1600', '1728x2304', '2560x1440']);
const QUALITIES = new Set(['auto', 'low', 'medium', 'high']);
const DEFAULTS = { ...QWEN_IMAGE_PRESET, enabled: false, visionModelId: '' };
let config = { ...DEFAULTS }, key = '', databasePromise;
const objectUrls = new Map();

function safeBase(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('请填写完整的图片服务 API 地址。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('图片服务地址必须使用 HTTPS；本机 localhost 服务可以使用 HTTP。');
  if (url.username || url.password || url.search || url.hash) throw new Error('图片服务地址中不能包含账号、密码、查询参数或片段。');
  return url.href.replace(/\/+$/, '');
}

function cleanConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('图片服务配置无效。');
  const model = String(value.model || '').trim(), visionModelId = String(value.visionModelId || '').trim(), enabled = value.enabled === true;
  if ((enabled && !model) || model.length > 200 || /[\u0000-\u001f\u007f]/.test(model + visionModelId) || visionModelId.length > 200) throw new Error('请填写有效的图片模型 ID。');
  if (!QUALITIES.has(value.quality || 'auto') || !SIZES.has(value.size || 'auto')) throw new Error('图片质量或尺寸选项无效。');
  const base = String(value.baseUrl || '').trim(), baseUrl = (base || enabled) ? safeBase(base) : '';
  return { protocol:IMAGE_PROTOCOLS.includes(value.protocol)?value.protocol:'auto', baseUrl, model, visionModelId, quality: value.quality || 'auto', size: value.size || 'auto', enabled };
}

try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS) || 'null');
  if (saved) {
    const previous = cleanConfig(saved);
    // Fill in the preset for legacy empty settings without enabling the service.
    config = !previous.baseUrl && !previous.model ? { ...DEFAULTS, visionModelId: previous.visionModelId } : previous;
  }
} catch { /* Invalid stored settings leave the optional image service disabled. */ }
try { key = sessionStorage.getItem(KEY) || ''; } catch { /* Session-only fallback stays in memory. */ }

export function getDrawingService() { return { ...config }; }
export function getDrawingKey() { return key; }
export function clearDrawingKey() { key = ''; try { sessionStorage.removeItem(KEY); } catch { /* Memory is already cleared. */ } }
export function saveDrawingService(value, apiKey) {
  const next = cleanConfig(value);
  const secret = apiKey === undefined ? key : String(apiKey || '').trim();
  if (secret.length > 4096 || /[\r\n]/.test(secret)) throw new Error('图片服务 API Key 格式无效。');
  try { localStorage.setItem(SETTINGS, JSON.stringify(next)); } catch { throw new Error('浏览器无法保存图片服务配置，请检查存储权限。'); }
  try { if (secret) sessionStorage.setItem(KEY, secret); else sessionStorage.removeItem(KEY); } catch { /* Do not fall back to localStorage for credentials. */ }
  config = next; key = secret;
  return getDrawingService();
}

function cancelled(signal, error) {
  if (signal?.aborted || error?.name === 'AbortError') throw new DOMException('图片请求已取消。', 'AbortError');
}

function endpoint(base, edit) {
  const url = new URL(safeBase(base));
  const path = url.pathname.replace(/\/+$/, '').replace(/\/images\/(?:generations|edits)$/i, '');
  url.pathname = `${path}/images/${edit ? 'edits' : 'generations'}`;
  return url.href;
}

function statusHint(status) {
  if (status === 401) return '身份验证失败，请检查图片服务的 API Key。';
  if (status === 403) return '图片服务拒绝访问，请检查密钥权限。';
  if (status === 404) return '找不到图片接口或模型，请检查图片服务地址与模型 ID。';
  if (status === 413) return '图片或提示词过大，请缩小参考图或简化绘图要求。';
  if (status === 429) return '图片服务请求过于频繁或额度不足，请检查额度后重试。';
  if (status >= 500) return '图片服务暂时不可用，请稍后重试。';
  return '图片服务拒绝了请求，请检查模型是否支持所选尺寸、质量和参考图。';
}

async function boundedBytes(response, limit, signal) {
  cancelled(signal);
  const length = Number(response.headers.get('content-length'));
  if (length > limit) throw new Error('图片服务返回的数据过大，请降低图片尺寸或质量。');
  if (!response.body) throw new Error('图片服务返回了空数据。');
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  try {
    while (true) {
      cancelled(signal);
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); throw new Error('图片服务返回的数据过大，请降低图片尺寸或质量。'); }
      parts.push(result.value);
    }
  } finally { reader.releaseLock(); }
  cancelled(signal);
  const bytes = new Uint8Array(size);
  let position = 0;
  for (const part of parts) { bytes.set(part, position); position += part.byteLength; }
  return bytes;
}

function sniff(bytes) {
  if (bytes.length >= 24 && [137,80,78,71,13,10,26,10].every((v, i) => bytes[i] === v)) return 'image/png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 20 && String.fromCharCode(...bytes.subarray(0,4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8,12)) === 'WEBP') return 'image/webp';
  throw new Error('只支持原始 PNG、JPEG 或 WebP 图片，不能使用 SVG、网页或伪装图片。');
}

function dimensionsInHeader(bytes, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'image/png') return { width: view.getUint32(16), height: view.getUint32(20) };
  if (type === 'image/webp') {
    const format = String.fromCharCode(...bytes.subarray(12,16));
    if (format === 'VP8X' && bytes.length >= 30) return { width: 1 + bytes[24] + (bytes[25]<<8) + (bytes[26]<<16), height: 1 + bytes[27] + (bytes[28]<<8) + (bytes[29]<<16) };
    if (format === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) return { width: 1 + bytes[21] + ((bytes[22]&0x3f)<<8), height: 1 + ((bytes[22]&0xc0)>>6) + (bytes[23]<<2) + ((bytes[24]&0xf)<<10) };
    if (format === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) return { width: view.getUint16(26,true)&0x3fff, height: view.getUint16(28,true)&0x3fff };
  }
  if (type === 'image/jpeg') {
    let pos = 2;
    while (pos + 3 < bytes.length) {
      if (bytes[pos++] !== 0xff) break;
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 2 > bytes.length) break;
      const length = view.getUint16(pos);
      if (length < 2 || pos + length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 7) return { width: view.getUint16(pos+5), height: view.getUint16(pos+3) };
      pos += length;
    }
  }
  throw new Error('图片结构无效或格式不受支持，请重新导出为 PNG、JPEG 或 WebP。');
}

function safeDimensions({ width, height }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 16384 || height > 16384 || width * height > 50 * 1000 * 1000) throw new Error('图片像素尺寸超出限制，请缩小图片后重试。');
}

async function verifiedImage(blob, { maxBytes = MAX_IMAGE, signal } = {}) {
  cancelled(signal);
  if (!(blob instanceof Blob) || blob.size < 1 || blob.size > maxBytes) throw new Error(`图片不能为空，且每张不能超过 ${Math.floor(maxBytes / MiB)} MB。`);
  const declared = (blob.type || '').split(';')[0].toLowerCase().trim();
  if (!TYPES.has(declared)) throw new Error('仅接受 PNG、JPEG 或 WebP 图片。');
  const bytes = new Uint8Array(await blob.arrayBuffer()), type = sniff(bytes);
  if (type !== declared) throw new Error('图片内容与文件类型不一致，请重新导出图片。');
  const header = dimensionsInHeader(bytes, type);
  safeDimensions(header); cancelled(signal);
  let image;
  try { image = await createImageBitmap(blob); } catch { cancelled(signal); throw new Error('图片无法解码，请重新导出图片。'); }
  const actual = { width: image.width, height: image.height };
  image.close(); safeDimensions(actual); cancelled(signal);
  return { blob, type, size: blob.size, ...actual };
}

// Reduce only the transmitted copy; retain the uploaded original in IndexedDB.
// PNG preserves fine scientific lines and transparent backgrounds without crops.
export async function prepareQwenReference(blob,{signal}={}) {
  const original=await verifiedImage(blob,{maxBytes:MAX_REFERENCE,signal});
  const {width,height}=original;
  if(Math.max(width,height)/Math.min(width,height)>10)throw Error('千问参考图的长宽比不能超过 10:1，请拆分过长的科研图片。');
  if(Math.max(width,height)<=2048)return original;
  const scale=2048/Math.max(width,height),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
  const bitmap=await createImageBitmap(blob);
  try{
    cancelled(signal);
    const context=canvas.getContext('2d');
    if(!context)throw Error('当前浏览器无法处理参考图片，请缩小图片后再试。');
    context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const resized=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!resized)throw Error('参考图片处理失败，请重新导出为 PNG 后再试。');
    return await verifiedImage(resized,{maxBytes:MAX_REFERENCE,signal});
  }finally{bitmap.close();canvas.width=canvas.height=0;}
}

function decodedBase64(value, maximum = MAX_IMAGE) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maximum / 3) * 4 + 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('图片服务返回的图片编码无效或过大。');
  let raw;
  try { raw = atob(value); } catch { throw new Error('图片服务返回的图片编码无效。'); }
  if (!raw.length || raw.length > maximum) throw new Error('图片服务返回的图片为空或超过 20 MB。');
  const bytes = Uint8Array.from(raw, character => character.charCodeAt(0));
  return new Blob([bytes], { type: sniff(bytes) });
}

async function relayError(response,secret='') {
  let message=statusHint(response.status);
  try {
    const payload=JSON.parse(new TextDecoder().decode(await boundedBytes(response,16384)));
    if(typeof payload?.error?.message==='string')message=payload.error.message.slice(0,1000);
  } catch {}
  return new Error(`图片请求失败（HTTP ${response.status}）：${secret?message.split(secret).join('[密钥已隐藏]'):message}`);
}

export async function checkDrawingConnection(service=getDrawingService(),secret=getDrawingKey()) {
  const endpoint=bailianImageEndpoint(service.baseUrl),key=String(secret||'').trim();
  if(!endpoint)throw Error('连接检查仅支持百炼北京地域的官方 Images 兼容地址。');
  if(!key||key.length>4096||/[\r\n]/.test(key))throw Error('请先填写本人的百炼 API Key。');
  const response=await fetch('/api/images/qwen/check',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`,'X-Yanji-Bailian-Endpoint':endpoint},body:JSON.stringify({model:service.model}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)}).catch(()=>{throw Error('无法连接研迹后端，请检查网络后再试。');});
  if(!response.ok)throw await relayError(response,key);
  return JSON.parse(new TextDecoder().decode(await boundedBytes(response,16384)));
}

async function resultFromUrl(value, signal, relay=false) {
  let url;
  try { url = new URL(value); } catch { throw new Error('图片服务返回的下载地址无效。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) throw new Error('图片服务返回了不安全的下载地址。');
  let response;
  try { response = await fetch(relay?'/api/images/qwen/download':url.href, { signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', ...(relay?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:url.href})}:{headers:{Accept:'image/png, image/jpeg, image/webp'}}) }); }
  catch (error) { cancelled(signal, error); throw new Error(relay?'百炼已生成图片，但从研迹后端下载失败；请勿反复提交生图。':'无法下载生成图片，请检查网络和图片下载地址的跨域设置。'); }
  if (!response.ok) {if(relay)throw await relayError(response);throw new Error('生成图片的下载失败，请重试。');}
  const type = (response.headers.get('content-type') || '').split(';')[0].toLowerCase().trim();
  if (!TYPES.has(type)) throw new Error('图片下载地址未返回 PNG、JPEG 或 WebP 图片。');
  return new Blob([await boundedBytes(response, MAX_IMAGE, signal)], { type });
}

/** A real image request. This function never falls back to chat text or fabricated artwork. */
export async function generateDrawingImage({ prompt, referenceBlobs = [], signal, size, quality, ratio, onTask, onStage } = {}) {
  cancelled(signal);
  const service = getDrawingService(), secret = getDrawingKey();
  if (!service.enabled || !service.baseUrl || !service.model) throw new Error('请先在模型菜单中配置并启用图片生成服务。');
  if (!secret) throw new Error('请先填写图片服务的 API Key；密钥仅保存在当前浏览器会话。');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 32000) throw new Error('请填写绘图要求，且不超过 32000 字符。');
  if (!Array.isArray(referenceBlobs) || referenceBlobs.length > 3) throw new Error('参考图最多上传 3 张。');
  const selectedSize = size || service.size, selectedQuality = quality || service.quality;
  if (!SIZES.has(selectedSize) || !QUALITIES.has(selectedQuality)) throw new Error('图片质量或尺寸选项无效。');
  const refs = [];
  const qwen=resolveImageProtocol(service)==='qwen'||!!bailianImageEndpoint(service.baseUrl);
  if(qwen&&referenceBlobs.length)onStage?.('正在准备参考图片，保留完整构图');
  for (const blob of referenceBlobs) refs.push(qwen?await prepareQwenReference(blob,{signal}):await verifiedImage(blob, { maxBytes: MAX_REFERENCE, signal }));
  const headers = { Accept: 'application/json', Authorization: `Bearer ${secret}` };
  const request=await buildFigureImageRequest(service,{prompt:prompt.trim(),refs:refs.map(r=>r.blob),size:selectedSize,quality:selectedQuality,ratio});
  const relayEndpoint=request.json?bailianImageEndpoint(request.url):null;
  if(relayEndpoint)headers['X-Yanji-Bailian-Endpoint']=relayEndpoint;
  if(request.json)headers['Content-Type']='application/json';
  if(request.nativeGemini&&new URL(request.url).hostname==='generativelanguage.googleapis.com'){delete headers.Authorization;headers['x-goog-api-key']=secret;}
  cancelled(signal);
  if(relayEndpoint){
    const payload=await runBailianImageTask({endpoint:relayEndpoint,secret,model:service.model,body:bailianNativeImageBody(request.body),signal,onTask,onStage});
    return verifiedImage(await resultFromUrl(payload.data[0].url,signal,true),{signal});
  }
  let response;
  try { response = await fetch(relayEndpoint?'/api/images/qwen':request.url, { method: 'POST', headers, body:relayEndpoint?bailianNativeImageBody(request.body):request.body, signal, credentials: 'omit', redirect: 'error' }); }
  catch (error) { cancelled(signal, error); throw new Error(relayEndpoint?'无法连接研迹图片转发服务，请检查网络后使用「检查百炼连接」。':'无法连接图片服务，请检查 API 地址、网络或服务跨域（CORS）设置。'); }
  cancelled(signal);
  if (!response.ok) {if(relayEndpoint)throw await relayError(response,secret);throw new Error(`图片请求失败（HTTP ${response.status}）：${statusHint(response.status)}`);}
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (contentType && contentType !== 'application/json' && !contentType.endsWith('+json')) throw new Error('图片接口未返回 JSON 数据，请检查图片服务地址。');
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(await boundedBytes(response, 28 * MiB, signal))); }
  catch (error) { cancelled(signal, error); if (error instanceof SyntaxError) throw new Error('图片服务返回的 JSON 格式无效。'); throw error; }
  if (payload?.error) throw new Error('图片服务返回错误，请检查模型、额度与绘图要求后重试。');
  const result = extractFigureImageResult(payload,request.nativeGemini);
  if (!result || (typeof result.b64_json !== 'string' && typeof result.url !== 'string')) throw new Error('图片服务没有返回可用图片，请确认所选模型支持图片生成接口。');
  const blob = typeof result.b64_json === 'string' ? decodedBase64(result.b64_json) : await resultFromUrl(result.url, signal,!!relayEndpoint);
  const image = await verifiedImage(blob, { signal });
  const revisedPrompt = typeof result.revised_prompt === 'string' ? result.revised_prompt.split(secret).join('[密钥已隐藏]').slice(0, 32000) : undefined;
  return { blob: image.blob, width: image.width, height: image.height, ...(revisedPrompt ? { revisedPrompt } : {}) };
}

export async function resumeDrawingImage({task,signal,onTask,onStage}={}){
  const saved=safeBailianTask(task);
  if(!saved)throw Error('已保存的图片任务无效。');
  const payload=await runBailianImageTask({task:saved,secret:getDrawingKey(),signal,onTask,onStage});
  return verifiedImage(await resultFromUrl(payload.data[0].url,signal,true),{signal});
}

function database() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('当前浏览器不支持本地图片存储。'));
  if (!databasePromise) databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' }); };
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); databasePromise = undefined; }; resolve(db); };
    request.onerror = () => { databasePromise = undefined; reject(new Error('无法打开本地图片存储，请检查浏览器存储权限。')); };
    request.onblocked = () => { databasePromise = undefined; reject(new Error('本地图片存储正在被其他页面使用，请关闭旧页面后重试。')); };
  });
  return databasePromise;
}

async function transact(mode, action) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode), store = tx.objectStore(STORE);
    let result;
    try { result = action(store); } catch { tx.abort(); reject(new Error('本地图片操作失败。')); return; }
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = tx.onerror = () => reject(new Error('本地图片保存失败，浏览器空间可能不足。'));
  });
}

function safeName(value) { return String(value || '科研图片').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) || '科研图片'; }
function safeRole(value) { return ['reference', 'generated', 'edited'].includes(value) ? value : 'reference'; }
function validId(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value); }
function metadata(record) { const { blob, ...meta } = record; return meta; }

export async function saveFigureMedia(blob, { name, role = 'reference' } = {}) {
  const savedRole = safeRole(role);
  const image = await verifiedImage(blob, { maxBytes: savedRole === 'reference' ? MAX_REFERENCE : MAX_IMAGE });
  const record = { id: crypto.randomUUID(), name: safeName(name), role: savedRole, type: image.type, size: image.size, width: image.width, height: image.height, blob: image.blob };
  await transact('readwrite', store => store.put(record));
  return metadata(record);
}

export async function getFigureMedia(id) {
  if (!validId(id)) return null;
  return await transact('readonly', store => store.get(id)) || null;
}

export async function removeFigureMedia(id) {
  if (!validId(id)) return;
  await transact('readwrite', store => store.delete(id));
  const url = objectUrls.get(id); if (url) { URL.revokeObjectURL(url); objectUrls.delete(id); }
}

function blobDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取本地图片。'));
    reader.readAsDataURL(blob);
  });
}

export async function mediaToDataUrl(id) { const record = await getFigureMedia(id); return record ? blobDataUrl(record.blob) : ''; }
export async function getFigureMediaObjectUrl(id) {
  if (objectUrls.has(id)) return objectUrls.get(id);
  const record = await getFigureMedia(id);
  if (!record) return '';
  if (!objectUrls.has(id)) objectUrls.set(id, URL.createObjectURL(record.blob));
  return objectUrls.get(id);
}
export function releaseFigureMediaUrls() { for (const url of objectUrls.values()) URL.revokeObjectURL(url); objectUrls.clear(); }

export async function exportFigureMedia(ids) {
  if (!Array.isArray(ids) || ids.length > 300) throw new Error('图片备份数量过多，请分批导出。');
  const records = [], seen = new Set(); let bytes = 0, characters = 0;
  for (const id of ids) {
    if (!validId(id) || seen.has(id)) continue;
    seen.add(id);
    const record = await getFigureMedia(id);
    if (!record) continue;
    bytes += record.size;
    if (bytes > MAX_BACKUP) throw new Error('图片备份超过 30 MB，请分批导出。');
    const dataUrl = await blobDataUrl(record.blob);
    characters += dataUrl.length;
    if (characters > MAX_BACKUP) throw new Error('图片备份超过 30 MB，请分批导出。');
    records.push({ ...metadata(record), mime: record.type, dataUrl });
  }
  return records;
}

/** Validate every entry before a single transaction, so a bad backup cannot partially import. */
export async function importFigureMedia(items) {
  if (!Array.isArray(items) || items.length > 300) throw new Error('图片备份格式无效或数量过多。');
  const prepared = [], seen = new Set(); let bytes = 0, characters = 0;
  for (const item of items) {
    if (!item || !validId(item.id) || seen.has(item.id) || typeof item.dataUrl !== 'string') throw new Error('图片备份包含无效或重复的图片 ID。');
    seen.add(item.id); characters += item.dataUrl.length;
    if (characters > MAX_BACKUP) throw new Error('图片备份超过 30 MB，请分批导入。');
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(item.dataUrl);
    if (!match || (item.mime && item.mime !== match[1]) || (item.type && item.type !== match[1])) throw new Error('图片备份仅接受 PNG、JPEG 或 WebP 原图。');
    const blob = decodedBase64(match[2]);
    if (blob.type !== match[1]) throw new Error('图片备份的图片类型与内容不一致。');
    const role = safeRole(item.role), image = await verifiedImage(blob, { maxBytes: role === 'reference' ? MAX_REFERENCE : MAX_IMAGE });
    bytes += image.size;
    if (bytes > MAX_BACKUP) throw new Error('图片备份超过 30 MB，请分批导入。');
    prepared.push({ id: item.id, name: safeName(item.name), role, type: image.type, size: image.size, width: image.width, height: image.height, blob: image.blob });
  }
  await transact('readwrite', store => { for (const record of prepared) store.put(record); });
  for (const record of prepared) { const url = objectUrls.get(record.id); if (url) { URL.revokeObjectURL(url); objectUrls.delete(record.id); } }
  return prepared.map(metadata);
}
