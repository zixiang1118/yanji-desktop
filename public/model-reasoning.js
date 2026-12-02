import {isOfficialDeepSeekEndpoint} from './model-identity.js';

export const REASONING_LEVELS=Object.freeze([
  {value:'default',label:'服务默认',short:'默认',description:'使用模型服务的默认设置，不发送推理强度参数'},
  {value:'none',label:'关闭思考',short:'关',description:'请求关闭思考，实际效果取决于模型服务'},
  {value:'low',label:'低',short:'低',description:'适合较简单的任务'},
  {value:'medium',label:'中',short:'中',description:'适合一般分析任务'},
  {value:'high',label:'高',short:'高',description:'适合研究分析和多步任务'},
  {value:'xhigh',label:'更高',short:'更高',description:'适合复杂推理，可能需要更多时间'},
  {value:'max',label:'最高',short:'最高',description:'适合复杂推理，可能消耗更多 tokens'},
  {value:'ultra',label:'极高',short:'极高',description:'适合复杂推理，可能消耗更多 tokens'}
]);
const LEVELS = new Map(REASONING_LEVELS.map(level=>[level.value,level]));
const DEEPSEEK_MODELS=new Set(['deepseek-flash','deepseek-v4-pro','deepseek-v4-flash','deepseek-v4-flash-vision-exp']);
const GATEWAY_REASONING=new Map([
  ['devin/swe-2',['medium','high','max']],
  ['devin/swe-2-flash',['medium','high','max']],
  ['devin/swe-2-medium-lightning',[]],
  ['devin/swe-2-high-lightning',[]],
  ['devin/swe-2-max-lightning',[]]
]);

function knownLocalGatewayLevels(model) {
  try {
    const url=new URL(model.baseUrl);
    if (url.protocol!=='http:' || url.hostname!=='127.0.0.1' || url.port!=='18423' || url.username || url.password || url.search || url.hash || !['/v1','/v1/chat/completions'].includes(url.pathname.replace(/\/+$/,''))) return undefined;
    return GATEWAY_REASONING.get(model.model.trim());
  } catch { return undefined; }
}

// Only these official models accept DeepSeek's vendor-specific thinking switch.
export function supportsDeepSeekThinking(model){
  return isOfficialDeepSeekEndpoint(model?.baseUrl) && DEEPSEEK_MODELS.has(model?.model?.trim());
}

// A control is also shown for unknown models; its safe default sends nothing.
export function supportsReasoningControl(model){
  return !!(typeof model?.model==='string' && model.model.trim() && typeof model?.baseUrl==='string' && model.baseUrl.trim());
}

export function modelReasoningLevels(model){
  if (!supportsReasoningControl(model)) return [];
  if (supportsDeepSeekThinking(model)) return ['none','low','high','max'].map(id=>LEVELS.get(id));
  if (model.reasoningSupported===false) return [LEVELS.get('default')];
  const knownLevels=knownLocalGatewayLevels(model);
  if (Array.isArray(model.reasoningLevels) || knownLevels) {
    const seen=new Set(['default']);
    const levels=Array.isArray(model.reasoningLevels)?model.reasoningLevels:knownLevels;
    return [LEVELS.get('default'), ...levels.filter(id=>LEVELS.has(id)&&!seen.has(id)&&!!seen.add(id)).map(id=>LEVELS.get(id))];
  }
  // Unknown compatible providers may reject optional settings. The UI must
  // explain this; choosing the default sends no reasoning parameter.
  return REASONING_LEVELS;
}

export function normalizeReasoningEffort(value,model){
  if (!model) return REASONING_LEVELS.some(level=>level.value===value)?value:'high';
  const levels=modelReasoningLevels(model);
  return levels.some(level=>level.value===value)?value:(supportsDeepSeekThinking(model)?'high':'default');
}

export function modelReasoningOptions(model){
  if (!supportsReasoningControl(model)) return {};
  const effort=normalizeReasoningEffort(model.reasoningEffort,model);
  if (supportsDeepSeekThinking(model)) return effort==='none'?{thinking:'disabled'}:{thinking:'enabled',reasoningEffort:effort};
  return effort==='default'?{}:{reasoningEffort:effort};
}
