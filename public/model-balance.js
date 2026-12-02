export function normalizeDeepSeekBalance(payload) {
  if (!Array.isArray(payload?.balance_infos)) throw Error('DeepSeek 未返回可读取的余额。');
  const balances = payload.balance_infos.filter(item => ['CNY','USD'].includes(item?.currency) &&
    typeof item.total_balance === 'string' && /^-?\d{1,18}(?:\.\d{1,10})?$/u.test(item.total_balance));
  if (!balances.length) throw Error('DeepSeek 未返回可读取的余额。');
  return {
    available: typeof payload.is_available === 'boolean' ? payload.is_available : null,
    balances: balances.map(item => ({ currency: item.currency, amount: item.total_balance }))
  };
}

export async function fetchDeepSeekBalance(key, { signal, fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl('https://api.deepseek.com/user/balance', {
    method: 'GET', signal, credentials: 'omit', redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' }
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('DeepSeek 余额查询失败（HTTP ' + response.status + '）。');
  }
  return normalizeDeepSeekBalance(await response.json());
}

