// Official API IDs are routing names. Versions come from DeepSeek's model table:
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ (checked 2026-11-10).
export const DEEPSEEK_FLASH = Object.freeze({id:'deepseek-flash', version:'DeepSeek-V4.1-Flash-1017'});
export const DEEPSEEK_PRO = Object.freeze({id:'deepseek-v4-pro', version:'DeepSeek-V4-Pro-0813'});

const versions = new Map([
  [DEEPSEEK_FLASH.id, DEEPSEEK_FLASH.version],
  ['deepseek-v4-flash', DEEPSEEK_FLASH.version],
  ['deepseek-v4-flash-vision-exp', DEEPSEEK_FLASH.version],
  [DEEPSEEK_PRO.id, DEEPSEEK_PRO.version],
]);

export function isOfficialDeepSeekEndpoint(baseUrl) {
  try {
    const url = new URL(baseUrl);
    return url.origin === 'https://api.deepseek.com' && !url.username && !url.password && !url.search && !url.hash
      && ['', '/v1', '/chat/completions', '/v1/chat/completions'].includes(url.pathname.replace(/\/+$/, ''));
  } catch {
    return false;
  }
}

export function getModelVersion(model) {
  return isOfficialDeepSeekEndpoint(model?.baseUrl) ? versions.get(model.model?.trim()) || '' : '';
}

// DeepSeek Chat Completions documents 384 Ki tokens for these official routes.
// https://api-docs.deepseek.com/api/create-chat-completion/
export function modelOutputLimit(model) {
  return getModelVersion(model) ? 393_216 : null;
}

export function modelDisplayLabel(model) {
  return getModelVersion(model) || model?.model || '';
}

export function modelSourceLabel(model) {
  const version = getModelVersion(model);
  return [version || model.name, model.model].filter(Boolean).join(' · ');
}
