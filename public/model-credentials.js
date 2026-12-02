import {endpointFor,sendChatRequest} from './model-client.js';
import {isOfficialDeepSeekEndpoint} from './model-identity.js';
import {fetchDeepSeekBalance} from './model-balance.js';
import {initTeam, teamState} from './team-client.js';

const prefix = 'yanji-credential:', guest = 'guest';
const usesCloudVault = subject => subject !== guest &&
  !(teamState.localWorkspace === true && subject === teamState.user?.id);
const encoder = new TextEncoder();
let opening, owner, endpoints = [], references = new Map();
const sessionKeys = new Map();

function database() {
  if (!opening) opening = new Promise((resolve,reject) => {
    const req = indexedDB.open('yanji-private-model-credentials-v1', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('keys');
      req.result.createObjectStore('records', {keyPath:['owner','id']}).createIndex('owner','owner');
    };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opening = undefined; }; resolve(req.result); };
    req.onerror = () => reject(Error('浏览器无法打开加密存储，请允许本站保存数据。'));
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}

async function transaction(store, mode, callback) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(store,mode);
    const req = callback(tx.objectStore(Array.isArray(store)?store[0]:store),tx);
    tx.oncomplete = () => resolve(req?.result);
    tx.onabort = tx.onerror = () => reject(Error('设备加密存储操作失败，请检查浏览器存储权限。'));
  });
}

async function deviceKey(subject) {
  const stored = await transaction('keys','readonly',store => store.get(subject));
  if (stored) return stored;
  const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  const candidate = {key,version:crypto.randomUUID()};
  // Two tabs creating the first key must both use whichever key won the transaction.
  await transaction('keys','readwrite',store => {
    const current = store.get(subject);
    current.onsuccess = () => { if (!current.result) store.add(candidate,subject); };
    return current;
  });
  return transaction('keys','readonly',store => store.get(subject));
}

async function vault(subject, path = '', method = 'GET', body, signal) {
  const response = await fetch('/api/model-vault'+path, {method,signal,credentials:'same-origin',redirect:'error',cache:'no-store',
    headers:{'X-Yanji-User':subject, ...(body ? {'Content-Type':'application/json'} : {})}, ...(body ? {body:JSON.stringify(body)} : {})});
  let value;
  try { value = await response.json(); } catch { throw Error('个人模型凭据服务未就绪，请刷新后重试。'); }
  if (!response.ok) throw Error(value?.error?.message || '模型凭据请求失败，请重新登录后再试。');
  return value;
}

function currentOwner() {
  if (!owner || owner !== (teamState.user?.id || guest)) throw Error('请刷新并确认当前登录账号后使用已保存的模型。');
  return owner;
}
const metadata = ({id,model,endpoint},kind) => ({id,model,endpoint,kind});
const aad = record => encoder.encode(JSON.stringify(['private-model-v1',record.owner,record.id,record.model,record.endpoint]));
const algorithm = (iv,record) => ({name:'AES-GCM',iv,additionalData:aad(record)});
const newIv = () => crypto.getRandomValues(new Uint8Array(12));
async function accountKey(subject) {
  // The outer encryption key is available exclusively to the authenticated owner.
  // It is never written to IndexedDB, localStorage, or sessionStorage.
  const {binding} = await vault(subject,'/device','POST');
  if (!/^[a-f0-9]{64}$/.test(binding)) throw Error('账号凭据无法解锁，请重新登录。');
  return crypto.subtle.importKey('raw', Uint8Array.from(binding.match(/../g),v => parseInt(v,16)), 'AES-GCM', false, ['encrypt','decrypt']);
}

async function writeDevice(record, secret) {
  if(globalThis.window?.yanjiDesktop?.sealCredential)secret=await window.yanjiDesktop.sealCredential({value:secret});
  const device = await deviceKey(record.owner);
  record.iv = newIv();
  let bytes = await crypto.subtle.encrypt(algorithm(record.iv,record),device.key,encoder.encode(secret));
  if (usesCloudVault(record.owner)) {
    const account = await accountKey(record.owner);
    record.outerIv = newIv();
    bytes = await crypto.subtle.encrypt(algorithm(record.outerIv,record),account,bytes);
  }
  record.ciphertext = bytes;
  // Forgetting keys in another tab while this encryption is pending must never
  // commit a credential sealed with a device key which has since been erased.
  await transaction(['records','keys'],'readwrite',(store,tx) => {
    const req=tx.objectStore('keys').get(record.owner);
    req.onsuccess=()=>{ if(req.result?.version === device.version) store.put(record); else tx.abort(); };
    return req;
  });
}

async function readDevice(subject,id,endpoint,model) {
  const record = await transaction('records','readonly',store => store.get([subject,id]));
  if (!record || record.endpoint !== endpoint || record.model !== model) throw Error('模型或地址已变更，请重新填写 API Key。');
  let bytes = record.ciphertext;
  if (usesCloudVault(subject)) {
    const account = await accountKey(subject);
    bytes = await crypto.subtle.decrypt(algorithm(record.outerIv,record),account,bytes);
  }
  const key = await transaction('keys','readonly',store => store.get(subject));
  if (!key) throw Error('设备凭据已清除，请重新配置模型。');
  const value=new TextDecoder().decode(await crypto.subtle.decrypt(algorithm(record.iv,record),key.key,bytes));
  if (value.startsWith('yanji-dpapi:v1:')) {
    if (!globalThis.window?.yanjiDesktop?.openCredential) throw Error('请在保存此凭证的 Windows 桌面版中使用。');
    return window.yanjiDesktop.openCredential({value});
  }
  return value;
}

export async function loadCredentials() {
  const team = await initTeam(), subject = team.user?.id || guest;
  const server = usesCloudVault(subject) ? await vault(subject) : {models:[],endpoints:[]};
  let devices = [];
  try { devices = await transaction('records','readonly',store => store.index('owner').getAll(subject)); }
  catch { /* Account-saved models still work if local device storage is unavailable. */ }
  const records = new Map();
  for (const d of devices) records.set(d.id,metadata(d,'device'));
  for (const d of server.models) if (!records.has(d.id) || server.endpoints.includes(d.endpoint)) records.set(d.id,metadata(d,'saved'));
  owner = subject; references = records; endpoints = server.endpoints;
  return {owner,records:[...records.values()]};
}

export function credentialFor(config) {
  if (!config || owner !== (teamState.user?.id || guest)) return null;
  const ref = references.get(config.id);
  if (!ref || ref.model !== config.model) return null;
  try { return ref.endpoint === endpointFor(config.baseUrl) ? ref : null; } catch { return null; }
}
export const handleFor = ref => prefix + owner + ':' + ref.id;

export function rememberSessionCredential(config,secret) {
  const subject = currentOwner(), endpoint = endpointFor(config.baseUrl);
  const record = {id:config.id,model:config.model,endpoint,kind:'session'};
  sessionKeys.set(prefix+subject+':'+record.id,{...record,secret});
  references.set(record.id,record);
}
export function forgetSessionCredentials() {
  sessionKeys.clear();
  for (const [id,record] of references) if (record.kind === 'session') references.delete(id);
}

export async function persistCredential(config,secret) {
  const subject = currentOwner(), endpoint = endpointFor(config.baseUrl);
  const record = {owner:subject,id:config.id,model:config.model,endpoint};
  if (typeof secret !== 'string' || !/^[\x21-\x7e]{1,5000}$/.test(secret) || secret.startsWith(prefix)) throw Error('请输入有效的 API Key。');
  let kind;
  if (usesCloudVault(subject) && endpoints.includes(endpoint)) {
    await vault(subject,'/models/'+encodeURIComponent(record.id),'PUT',{model:record.model,endpoint,apiKey:secret});
    kind = 'saved';
    if (references.get(record.id)?.kind === 'device') await transaction('records','readwrite',store => store.delete([subject,record.id]));
  } else {
    await writeDevice(record,secret);
    if (references.get(record.id)?.kind === 'saved') await vault(subject,'/models/'+encodeURIComponent(record.id),'DELETE');
    kind = 'device';
  }
  references.set(record.id,metadata(record,kind));
  sessionKeys.delete(prefix+subject+':'+record.id);
}

function boundCredential(handle,endpoint,model) {
  const subject = currentOwner(), id = handle.slice((prefix+subject+':').length);
  const ref = references.get(id);
  if (handle !== prefix+subject+':'+id || ref?.endpoint !== endpoint || ref?.model !== model) throw Error('已保存凭据与当前账号、模型或服务地址不匹配。');
  return { subject, ref };
}

function localCredentialKey(subject,ref,handle) {
  if (ref.kind === 'session') {
    const temp = sessionKeys.get(handle);
    if (!temp || ref.endpoint !== temp.endpoint || ref.model !== temp.model) throw Error('临时模型凭据已失效。');
    return temp.secret;
  }
  return readDevice(subject,ref.id,ref.endpoint,ref.model);
}

export async function requestWithCredential(handle,endpoint,model,body,{signal,onText,onMeta,requireStreamEnd}) {
  const { subject, ref } = boundCredential(handle,endpoint,model);
  if (JSON.parse(body)?.model !== model) throw Error('请求模型与已保存的凭据不符。');
  if (ref.kind === 'saved') return sendChatRequest('/api/model-vault/models/'+encodeURIComponent(ref.id)+'/chat',{body,key:handle,owner:subject,signal,onText,onMeta,requireStreamEnd});
  const key = await localCredentialKey(subject,ref,handle);
  return sendChatRequest(ref.endpoint,{body,key,signal,onText,onMeta,requireStreamEnd});
}

export async function queryModelBalance(model, apiKey, { signal } = {}) {
  if (!isOfficialDeepSeekEndpoint(model?.baseUrl)) throw Error('当前服务未接入余额查询。');
  const keyOrHandle = apiKey?.trim();
  if (!keyOrHandle) throw Error('请先配置当前模型的 API Key。');
  if (!keyOrHandle.startsWith(prefix)) return fetchDeepSeekBalance(keyOrHandle, { signal });
  const { subject, ref } = boundCredential(keyOrHandle,endpointFor(model.baseUrl),model.model);
  if (ref.kind === 'saved') return vault(subject,'/models/'+encodeURIComponent(ref.id)+'/balance','GET',undefined,signal);
  return fetchDeepSeekBalance(await localCredentialKey(subject,ref,keyOrHandle), { signal });
}

// Resolve the same owner, endpoint and model binding as web requests. The delegate
// passes a key directly to the native HTTPS transport for this authenticated turn.
export async function requestDesktopCredential(handle, endpoint, model, complete) {
  const subject = currentOwner(), id = handle.slice((prefix+subject+':').length);
  const ref = references.get(id);
  if (handle !== prefix+subject+':'+id || ref?.endpoint !== endpoint || ref.model !== model) {
    throw Error('已保存凭据与当前账号、模型或服务地址不匹配。');
  }
  if (ref.kind === 'saved') throw Error('账号代理只支持普通对话。请为文件工具添加设备或仅本次会话的模型凭证。');
  if (ref.kind === 'session') {
    const temp = sessionKeys.get(handle);
    if (!temp || temp.model !== model || temp.endpoint !== endpoint) throw Error('本次会话的模型凭证已失效。');
    return complete(temp.secret);
  }
  return complete(await readDevice(subject,id,endpoint,model));
}

export async function eraseCredential(id) {
  const subject = currentOwner();
  if (usesCloudVault(subject)) await vault(subject,'/models/'+encodeURIComponent(id),'DELETE');
  await transaction('records','readwrite',store => store.delete([subject,id]));
  references.delete(id);
  sessionKeys.delete(prefix+subject+':'+id);
}
export async function eraseAllCredentials() {
  const subject = currentOwner();
  if (usesCloudVault(subject)) await vault(subject,'','DELETE');
  await transaction(['records','keys'],'readwrite',(store,tx) => {
    tx.objectStore('keys').delete(subject);
    const req = store.index('owner').openCursor(subject);
    req.onsuccess = () => { const cursor=req.result; if (cursor) { cursor.delete(); cursor.continue(); } };
    return req;
  });
  references.clear();
  sessionKeys.clear();
}
