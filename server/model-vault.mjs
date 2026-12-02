import {deny, field, first, jsonBody, originCheck, randomToken, reply, rows, run, session, TeamError} from './team-auth.mjs';
import {consumeChatResponse, endpointFor} from '../public/model-client.js';
import {isOfficialDeepSeekEndpoint} from '../public/model-identity.js';
import {fetchDeepSeekBalance} from '../public/model-balance.js';

const encoder = new TextEncoder();
const asBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const standardBases = [
  'https://api.deepseek.com', 'https://api.deepseek.com/v1', 'https://api.openai.com/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'https://open.bigmodel.cn/api/paas/v4'
];
const sessionGuard = 'EXISTS(SELECT 1 FROM team_sessions WHERE token_hash=? AND user_id=? AND expires>?)';
const guardValues = user => [user.token_hash, user.id, Date.now()];

function approvedEndpoints(env) {
  const bases = [...standardBases, ...(env.MODEL_VAULT_BASE_URLS || '').split(',').map(s => s.trim()).filter(Boolean)];
  return [...new Set(bases.map(endpointFor).filter(s => s.startsWith('https://')))];
}

async function cipherKey(env) {
  let bytes;
  try { bytes = fromBase64(env.MODEL_VAULT_KEY || ''); } catch {}
  if (bytes?.length !== 32) return null;
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt','decrypt']);
}

function cipherParameters(userId, id, model, endpoint, iv) {
  return {name:'AES-GCM', iv, additionalData:encoder.encode(JSON.stringify(['personal-model-v1', userId, id, model, endpoint]))};
}

function publicError(status) {
  return reply({error:{message: status === 401 || status === 403 ? '模型服务未接受当前凭据。' : '模型服务未完成本次请求。'}}, status);
}

// Parse upstream messages into a new stream. Upstream headers, errors, arbitrary
// JSON fields and even a secret echoed across content deltas never reach clients.
function relayChat(upstream, key, signal, abortUpstream) {
  let cancelled = false;
  const body = new ReadableStream({
    async start(controller) {
      const send = value => { if (!signal.aborted) controller.enqueue(encoder.encode('data: ' + JSON.stringify(value) + '\n\n')); };
      let delivered = 0, usage;
      try {
        await consumeChatResponse(upstream, {
          apiKey:key, signal,
          onText(text) {
            send({choices:[{index:0, delta:{content:text.slice(delivered)}}]});
            delivered = text.length;
          },
          onMeta(meta) {
            if (meta.usage) usage = Object.fromEntries(['prompt_tokens','completion_tokens','total_tokens']
              .filter(k => Number.isSafeInteger(meta.usage[k])).map(k => [k, meta.usage[k]]));
          }
        });
        send({choices:[{index:0, delta:{}, finish_reason:'stop'}], ...(usage ? {usage} : {})});
      } catch (error) {
        if (error.name === 'ModelTruncatedError' || error.name === 'ModelContentFilterError') {
          send({choices:[{index:0, delta:{}, finish_reason:error.name === 'ModelTruncatedError' ? 'length' : 'content_filter'}], ...(usage ? {usage} : {})});
        } else send({error:{message:'模型回复未完成，请稍后重试。'}});
      } finally {
        if (!cancelled) {
          if (!signal.aborted) controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        }
      }
    },
    cancel() { cancelled = true; abortUpstream.abort(); }
  });
  return new Response(body, {headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}

export async function handleModelVault(request, env, fetchImpl = globalThis.fetch) {
  try {
    originCheck(request);
    if (!env.DB) deny('模型凭据存储尚未就绪。', 503);
    const db = env.DB, user = await session(request, db);
    if (request.headers.get('X-Yanji-User') !== user.id) deny('请刷新登录状态后重试。', 409);
    const path = new URL(request.url).pathname, method = request.method;
    if (path === '/api/model-vault/device' && method === 'POST') {
      await run(db, 'INSERT OR IGNORE INTO personal_device_bindings(user_id,binding) SELECT ?,? WHERE ' + sessionGuard, user.id, randomToken(), ...guardValues(user));
      const row = await first(db, 'SELECT binding FROM personal_device_bindings WHERE user_id=? AND ' + sessionGuard, user.id, ...guardValues(user));
      if (!row) deny('请重新登录。', 401);
      return reply({binding:row.binding});
    }
    if (path === '/api/model-vault' && method === 'DELETE') {
      await run(db, 'DELETE FROM personal_model_credentials WHERE user_id=? AND ' + sessionGuard, user.id, ...guardValues(user));
      return reply({ok:true});
    }
    const cipher = await cipherKey(env), endpoints = cipher ? approvedEndpoints(env) : [];
    if (path === '/api/model-vault' && method === 'GET') {
      return reply({endpoints, models:await rows(db, 'SELECT model_id AS id,model_name AS model,endpoint FROM personal_model_credentials WHERE user_id=?', user.id)});
    }
    const match = path.match(/^\/api\/model-vault\/models\/([\w-]{1,100})(?:\/(chat|balance))?$/);
    if (!match) deny('模型凭据接口不存在。', 404);
    const [, id, action] = match;
    if (!action && method === 'DELETE') {
      await run(db, 'DELETE FROM personal_model_credentials WHERE user_id=? AND model_id=? AND ' + sessionGuard, user.id, id, ...guardValues(user));
      return reply({ok:true});
    }
    if (!cipher) deny('账号模型保险库尚未配置加密密钥。', 503);
    if (!action && method === 'PUT') {
      const {apiKey, endpoint, model} = await jsonBody(request, 16384);
      const name = field(model, '模型 ID', 200);
      if (!endpoints.includes(endpoint)) deny('此地址仅支持设备加密保存。');
      if (typeof apiKey !== 'string' || !/^[\x21-\x7e]{1,5000}$/.test(apiKey) || apiKey.startsWith('yanji-credential:')) deny('请输入有效的 API Key。');
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt(cipherParameters(user.id,id,name,endpoint,iv), cipher, encoder.encode(apiKey));
      const result = await first(db, 'INSERT INTO personal_model_credentials(user_id,model_id,model_name,endpoint,iv,ciphertext) SELECT ?,?,?,?,?,? WHERE ' + sessionGuard +
        ' ON CONFLICT(user_id,model_id) DO UPDATE SET model_name=excluded.model_name,endpoint=excluded.endpoint,iv=excluded.iv,ciphertext=excluded.ciphertext RETURNING model_id',
        user.id,id,name,endpoint,asBase64(iv),asBase64(encrypted),...guardValues(user));
      if (!result) deny('请重新登录后保存。', 401);
      return reply({ok:true});
    }
    async function readCredential(model) {
      const row = await first(db, 'SELECT model_name,endpoint,iv,ciphertext FROM personal_model_credentials WHERE user_id=? AND model_id=? AND '+sessionGuard,user.id,id,...guardValues(user));
      if (!row) deny('找不到本人已保存的模型凭据。', 404);
      if (!endpoints.includes(row.endpoint) || action === 'chat' && model !== row.model_name) deny('模型或地址与保存凭据时不一致。', 409);
      if (action === 'balance' && !isOfficialDeepSeekEndpoint(row.endpoint)) deny('当前服务未接入余额查询。', 422);
      const plain = await crypto.subtle.decrypt(cipherParameters(user.id,id,row.model_name,row.endpoint,fromBase64(row.iv)), cipher, fromBase64(row.ciphertext));
      return { row, key:new TextDecoder().decode(plain) };
    }
    if (action === 'balance' && method === 'GET') {
      const { key } = await readCredential();
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
      return reply(await fetchDeepSeekBalance(key, { signal, fetchImpl }));
    }
    if (action === 'chat' && method === 'POST') {
      const body = await jsonBody(request, 35000000);
      const { row, key } = await readCredential(body.model);
      if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 2000) deny('模型消息无效。');
      const payload = {model:row.model_name, messages:body.messages, stream:true};
      for (const k of ['max_tokens','thinking','reasoning_effort']) if (body[k] !== undefined) payload[k] = body[k];
      const abortUpstream = new AbortController(), signal = AbortSignal.any([request.signal,abortUpstream.signal]);
      const upstream = await fetchImpl(row.endpoint, {method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+key,Accept:'text/event-stream, application/json'},
        body:JSON.stringify(payload), redirect:'manual', credentials:'omit', signal});
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return publicError(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502);
      }
      return relayChat(upstream,key,signal,abortUpstream);
    }
    deny('请求方式不正确。', 405);
  } catch (error) {
    if (error instanceof TeamError) return reply({error:{message:error.message}},error.status);
    return reply({error:{message:'个人模型凭据服务暂时不可用。'}},503);
  }
}
