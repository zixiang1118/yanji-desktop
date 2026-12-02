import {supportsReasoningControl,normalizeReasoningEffort,modelReasoningLevels,REASONING_LEVELS} from './model-reasoning.js';
import {endpointFor} from './model-client.js';
import {loadCredentials,credentialFor,handleFor,persistCredential,eraseCredential,eraseAllCredentials,rememberSessionCredential,forgetSessionCredentials} from './model-credentials.js';

const SETTINGS='yanji-model-settings-v1', KEYS='yanji-model-keys-session-v1';
const inBrowser = typeof window !== 'undefined';
let configs=[], selected='', keys={}, settingsScope=SETTINGS, initializing;

const validLevels=new Set(REASONING_LEVELS.map(level=>level.value).filter(value=>value!=='default'));
function reasoningMetadata(source) {
  const result={};
  if(typeof source?.desktopTextTools==='boolean')result.desktopTextTools=source.desktopTextTools;
  if(typeof source?.supportsVision==='boolean')result.supportsVision=source.supportsVision;
  if (typeof source?.reasoningSupported==='boolean') result.reasoningSupported=source.reasoningSupported;
  if (Array.isArray(source?.reasoningLevels)) result.reasoningLevels=[...new Set(source.reasoningLevels.filter(level=>typeof level==='string'&&validLevels.has(level)))];
  return result;
}

function contextMetadata(source) {
  const value=source?.contextWindow;
  return Number.isSafeInteger(value)&&value>=1024&&value<=16777216?{contextWindow:value}:{};
}

function cleanSettings(saved) {
  configs=Array.isArray(saved?.models) ? saved.models.filter(m=>m && ['id','name','model','baseUrl'].every(k=>typeof m[k]==='string'))
    .map(({id,name,model,baseUrl,reasoningEffort,...metadata})=>{
      const result={id,name,model,baseUrl,...reasoningMetadata(metadata),...contextMetadata(metadata)};
      return {...result,reasoningEffort:normalizeReasoningEffort(reasoningEffort,result)};
    }) : [];
  selected=configs.some(m=>m.id===saved?.selected) ? saved.selected : configs[0]?.id||'';
}
try { cleanSettings(JSON.parse(localStorage.getItem(SETTINGS)||'{}')); } catch {}
// Previous browser versions did not bind plaintext session keys to an account
// or endpoint. Never adopt such a key under the next person who opens the page.
try {
  if (inBrowser) sessionStorage.removeItem(KEYS);
  else keys=JSON.parse(sessionStorage.getItem(KEYS)||'{}');
} catch {}

function persist() {
  try { localStorage.setItem(settingsScope,JSON.stringify({models:configs,selected})); }
  catch { throw Error('浏览器无法保存模型配置，请检查存储权限。'); }
  if (!inBrowser) try { sessionStorage.setItem(KEYS,JSON.stringify(keys)); } catch {}
}

export function initializeModelCredentials() {
  if (initializing) return initializing;
  initializing = loadCredentials().then(({owner,records})=>{
    settingsScope=SETTINGS+':'+owner;
    const scoped=localStorage.getItem(settingsScope);
    if (scoped) cleanSettings(JSON.parse(scoped));
    for (const record of records) {
      const local=configs.find(m=>m.id===record.id);
      if (!local) configs.push({id:record.id,name:record.model,model:record.model,baseUrl:record.endpoint});
      else if (local.model!==record.model || endpointFor(local.baseUrl)!==record.endpoint) {
        Object.assign(local,{model:record.model,baseUrl:record.endpoint});
        delete local.reasoningLevels; delete local.reasoningSupported; delete local.reasoningEffort; delete local.contextWindow; delete local.supportsVision;
      }
    }
    if (!configs.some(m=>m.id===selected)) selected=configs[0]?.id||'';
    persist();
  }).catch(error=>{initializing=undefined;throw error;});
  return initializing;
}

export const getModels=()=>configs.map(m=>({...m,...(m.reasoningLevels?{reasoningLevels:[...m.reasoningLevels]}:{})}));
export const getSelectedModel=()=>{const m=configs.find(m=>m.id===selected);return m?{...m,...(m.reasoningLevels?{reasoningLevels:[...m.reasoningLevels]}:{})}:null;};
export const getModelKeyState=id=>credentialFor(configs.find(m=>m.id===id))?.kind || (typeof keys[id]==='string' && keys[id] ? 'session' : '');
export function getModelKey(id) {
  const ref=credentialFor(configs.find(m=>m.id===id));
  return ref ? handleFor(ref) : typeof keys[id]==='string' ? keys[id] : '';
}
export function selectModel(id){if(!configs.some(m=>m.id===id))return;selected=id;persist();}
export function setModelReasoningEffort(id,value){
  const model=configs.find(m=>m.id===id);
  if(!model||!supportsReasoningControl(model))throw Error('当前模型暂未接入推理强度选择。');
  if(!modelReasoningLevels(model).some(item=>item.value===value))throw Error('请选择当前模型支持的有效推理强度。');
  const previous=configs;
  configs=configs.map(m=>m.id===id?{...m,reasoningEffort:value}:m);
  try{persist();}catch(error){configs=previous;throw error;}
  return {...configs.find(m=>m.id===id)};
}

function normalized(config) {
  const name=String(config.name||'').trim(), model=String(config.model||'').trim(), base=String(config.baseUrl||'').trim();
  if (!name || !model || !base) throw Error('请填写显示名称、模型 ID 和 API 地址。');
  endpointFor(base);
  const id=config.id||crypto.randomUUID(), url=new URL(base);
  if (!/^[\w-]{1,100}$/.test(id)) throw Error('模型记录 ID 无效。');
  const baseUrl=url.href.replace(/\/+$/,''), previous=configs.find(m=>m.id===id);
  const sameModel=previous?.model===model && previous?.baseUrl===baseUrl;
  const metadata={...(sameModel?reasoningMetadata(previous):{}),...reasoningMetadata(config)};
  const contextValue=Object.prototype.hasOwnProperty.call(config,'contextWindow')?config.contextWindow:sameModel?previous.contextWindow:undefined;
  if(contextValue!==undefined&&contextValue!==null&&contextValue!==''){
    const contextWindow=typeof contextValue==='string'?Number(contextValue):contextValue;
    if(!Number.isSafeInteger(contextWindow)||contextWindow<1024||contextWindow>16777216)throw Error('上下文窗口需要填写 1024 到 16777216 的整数 tokens，或留空自动识别。');
    metadata.contextWindow=contextWindow;
  }
  const saved={id,name,model,baseUrl,...metadata};
  if(supportsReasoningControl(saved)) saved.reasoningEffort=normalizeReasoningEffort(config.reasoningEffort??(sameModel?previous.reasoningEffort:undefined),saved);
  return saved;
}

function selectSaved(saved,activate=true) {
  configs=configs.some(m=>m.id===saved.id) ? configs.map(m=>m.id===saved.id?saved:m) : [...configs,saved];
  if (activate || !configs.some(m=>m.id===selected)) selected=saved.id;
  persist();return saved;
}
// Session-only callers (including older integrations) keep the original
// synchronous contract. The settings form uses the encrypted async path below.
export function saveModel(config,apiKey) {
  const saved=normalized(config), secret=String(apiKey||'').trim();
  if (!secret) throw Error('请输入对应模型的 API Key。');
  if (inBrowser) rememberSessionCredential(saved,secret);
  else keys[saved.id]=secret;
  return selectSaved(saved);
}
export async function saveConfiguredModel(config,apiKey,{activate=true}={}) {
  await initializeModelCredentials();
  const saved=normalized(config), secret=String(apiKey||'').trim();
  if (secret) await persistCredential(saved,secret);
  else if (!credentialFor(saved)) throw Error('请为此模型和服务地址输入 API Key。');
  delete keys[saved.id];
  return selectSaved(saved,activate);
}
export function removeModel(id) {
  configs=configs.filter(m=>m.id!==id);delete keys[id];
  if(selected===id) selected=configs[0]?.id||'';
  persist();
}
export async function deleteConfiguredModel(id) {
  await initializeModelCredentials();await eraseCredential(id);removeModel(id);
}
export function clearModelKeys(){keys={};forgetSessionCredentials();try{sessionStorage.removeItem(KEYS);}catch{}}
export async function forgetConfiguredKeys(){await initializeModelCredentials();await eraseAllCredentials();clearModelKeys();}
