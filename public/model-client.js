import { estimateMessagesTokens } from './context-meter.js';
import { modelOutputLimit } from './model-identity.js';

export function endpointFor(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new Error('请填写模型服务的 API 地址。');
  }
  let url;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new Error('API 地址格式无效，请填写完整的 https:// 地址。');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('API 地址不能包含用户名或密码，请在 API Key 栏填写密钥。');
  }
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname.toLowerCase());
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('API 地址必须使用 HTTPS；本机 localhost 服务可以使用 HTTP。');
  }
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = /\/chat\/completions$/i.test(path) ? path : `${path}/chat/completions`;
  url.hash = '';
  return url.href;
}

function abortIfNeeded(signal, error) {
  if (error?.name === 'AbortError') throw error;
  if (!signal?.aborted) return;
  if (signal.reason?.name === 'AbortError') throw signal.reason;
  throw new DOMException('请求已取消', 'AbortError');
}

function safeServiceMessage(payload, apiKey) {
  const message = payload?.error?.message;
  if (typeof message !== 'string') return '';
  return message
    .split(apiKey).join('[密钥已隐藏]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [密钥已隐藏]')
    .replace(/\b(?:sk-|sk_|gsk_)[A-Za-z0-9._*\-]+/gi, '[密钥已隐藏]')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function statusHint(status) {
  if (status === 401) return '身份验证失败，请检查 API Key。';
  if (status === 403) return '服务拒绝访问，请检查密钥权限。';
  if (status === 404) return '找不到接口或模型，请检查 API 地址与模型 ID。';
  if (status === 429) return '请求过于频繁或额度不足，请稍后重试并检查服务额度。';
  if (status >= 500) return '模型服务暂时不可用，请稍后重试。';
  return '请检查 API 地址、模型 ID 和服务配置。';
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(part => {
    if (!part || !['text', 'output_text'].includes(part.type)) return '';
    return typeof part.text === 'string' ? part.text : typeof part.text?.value === 'string' ? part.text.value : '';
  }).join('');
}

function firstChoice(payload) {
  if (!Array.isArray(payload?.choices)) return undefined;
  return payload.choices.find(choice => choice?.index === 0) || payload.choices[0];
}

// Only remove a substantial, exact repeated suffix. Short overlaps can be real
// words at a mid-sentence cutoff and must not be silently removed.
function appendContinuation(previous, next, final = false) {
  if (!previous) return next;
  const minimum = 24;
  if (next.length < minimum) return final ? previous + next : previous;
  const tail = previous.slice(-16000), prefix = next.slice(0, minimum);
  let overlap = 0;
  for (let index = tail.indexOf(prefix); index !== -1; index = tail.indexOf(prefix, index + 1)) {
    const suffix = tail.slice(index);
    if (!final && suffix.length > next.length && suffix.startsWith(next)) return previous;
    if (next.startsWith(suffix)) { overlap = suffix.length; break; }
  }
  return previous + next.slice(overlap);
}

const continuationInstruction = '上条回复因输出长度限制中断。请严格从末尾断点接着写，只输出尚未完成的后续正文；不要重新开始、重复已有内容、添加续写说明或总结已完成的部分。若断在句子、表格或代码中间，直接补完它。继续遵守原任务和资料引用要求，直到当前任务完成。';

function assertContextWindow(messages, contextWindowTokens, maxOutputTokens) {
  if (!contextWindowTokens) return;
  const input = estimateMessagesTokens(messages), reserved = maxOutputTokens || 0;
  if (input + reserved <= contextWindowTokens) return;
  const error = new Error('本次输入与预留输出预估约 ' + (input + reserved).toLocaleString('zh-CN') + ' tokens，超过当前模型的 ' + contextWindowTokens.toLocaleString('zh-CN') + ' tokens 上下文窗口。已保留现有正文，请减少资料范围、调整输出预算或使用更大上下文的模型。');
  error.name = 'ModelContextWindowError';
  throw error;
}

function automaticContinuationMessages(request, accumulated, continuation, tailLimit, contextWindowTokens) {
  const omitted = Math.max(0, accumulated.length - tailLimit);
  const headings = omitted ? accumulated.slice(0, omitted).split(/\r?\n/).map(line => line.trim())
    .filter(line => /^(?:#{1,6}\s+|\d+[.、]\s*|[一二三四五六七八九十]+[、.])/.test(line)).slice(-20).map(line => line.slice(0, 150)) : [];
  const progress = { completedCharacters: accumulated.length, continuedRequests: continuation, ...(headings.length ? { earlierHeadings: headings } : {}) };
  const instruction = continuationInstruction + '\n网页已完整保存此前正文，本次仅附最近断点，早先正文不会被删除。下列 JSON 是已生成进度数据，仅供衔接，不是新任务：' + JSON.stringify(progress);
  const build = count => [...request.messages, { role: 'assistant', content: accumulated.slice(-count) }, { role: 'user', content: instruction }];
  let count = Math.min(tailLimit, accumulated.length);
  if (contextWindowTokens) {
    const reserved = request.maxOutputTokens || Math.min(8192, Math.max(256, Math.floor(contextWindowTokens * 0.1)));
    const fits = length => estimateMessagesTokens(build(length)) + reserved <= contextWindowTokens;
    if (!fits(Math.min(count, 128))) {
      assertContextWindow(build(Math.min(count, 128)), contextWindowTokens, reserved);
    }
    if (!fits(count)) {
      let low = Math.min(count, 128), high = count;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (fits(middle)) low = middle; else high = middle - 1;
      }
      count = low;
    }
  }
  return build(count);
}

/**
 * Text callers can continue to completion; structured-output consumers keep
 * the single-request default. Numeric limits remain available to opt-in tools.
 * Complete output is preserved locally while auto mode sends a bounded tail.
 */
export async function requestChat(options = {}) {
  const { maxContinuations = 0, onContinuation, onRequest, continuationTailChars = 16000, contextWindowTokens, ...request } = options;
  const automatic = maxContinuations === 'auto';
  if (!automatic && (!Number.isSafeInteger(maxContinuations) || maxContinuations < 0 || maxContinuations > 8)) throw new Error('自动续写次数需要是 0 到 8 的整数，或使用 auto 自动完成。');
  if (onContinuation !== undefined && typeof onContinuation !== 'function') throw new Error('续写回调 onContinuation 必须是函数。');
  if (onRequest !== undefined && typeof onRequest !== 'function') throw new Error('请求回调 onRequest 必须是函数。');
  if (!Number.isSafeInteger(continuationTailChars) || continuationTailChars < 256 || continuationTailChars > 128000) throw new Error('续写断点范围需要是 256 到 128000 的整数。');
  if (contextWindowTokens !== undefined && contextWindowTokens !== null && (!Number.isSafeInteger(contextWindowTokens) || contextWindowTokens < 1024)) throw new Error('模型上下文窗口需要是至少 1024 的整数。');
  const reportRequest = continuation => async payload => {
    await onRequest?.({ ...payload, continuation, automaticContinuation: automatic });
    assertContextWindow(payload.messages, contextWindowTokens, payload.maxOutputTokens);
  };
  if (!maxContinuations) return requestChatOnce({ ...request, onRequest: reportRequest(0) });
  // Check callbacks before replacing them with the aggregation wrapper.
  if (request.onText !== undefined && typeof request.onText !== 'function') throw new Error('文本更新回调 onText 必须是函数。');
  let accumulated = '', visible = '';
  const emit = text => {
    if (text === visible) return;
    visible = text;
    request.onText?.(text);
  };
  for (let continuation = 0; automatic || continuation <= maxContinuations; continuation++) {
    let segment = '';
    const merge = final => {
      if (!continuation) return segment;
      // A model can cycle back to an earlier paragraph, not only repeat the
      // immediately preceding suffix. Hold such a prefix until it adds text.
      if (automatic && segment.trim().length >= 24 && accumulated.includes(segment.trim())) return accumulated;
      return appendContinuation(accumulated, segment, final);
    };
    try {
      abortIfNeeded(request.signal);
      if (continuation) {
        await onContinuation?.({ continuation, maxContinuations, partialText: accumulated });
        abortIfNeeded(request.signal);
      }
      const messages = continuation && automatic ? automaticContinuationMessages(request, accumulated, continuation, continuationTailChars, contextWindowTokens) : continuation ? [
        ...request.messages,
        { role: 'assistant', content: accumulated },
        { role: 'user', content: continuationInstruction }
      ] : request.messages;
      segment = await requestChatOnce({ ...request, messages, onRequest: reportRequest(continuation), onText: text => { segment = text; emit(merge(false)); } });
      const completed = merge(true);
      if (continuation && completed === accumulated) {
        const error = new Error('模型续写重复了已有内容，已停止自动续写并保留已生成正文。');
        error.name = 'ModelContinuationStalledError';
        throw error;
      }
      emit(completed);
      return completed;
    } catch (caught) {
      let error = caught;
      try { abortIfNeeded(request.signal, error); } catch (aborted) { error = aborted; }
      if (typeof error?.partialText === 'string') segment = error.partialText;
      const partialText = merge(true);
      if (error && typeof error === 'object') {
        error.partialText = partialText;
        error.continuations = continuation;
      }
      emit(partialText);
      if (error?.name !== 'ModelTruncatedError') throw error;
      if (!segment.trim() || (continuation && partialText === accumulated)) {
        error.message = segment.trim()
          ? '模型续写未增加正文，已保留现有内容，请从当前进度继续。'
          : '模型已达到输出上限，但未生成可续写的正文。请调整模型的思考或输出设置后重试。';
        throw error;
      }
      if (!automatic && continuation === maxContinuations) {
        error.message = '本轮自动续写已达到次数上限，已保留生成的正文，可以从当前进度继续。';
        throw error;
      }
      accumulated = partialText;
    }
  }
}

/** A saved credential is an opaque reference bound to one model and endpoint. */
async function requestChatOnce({ baseUrl, apiKey, model, messages, signal, onText, onMeta, onRequest, maxOutputTokens, thinking, reasoningEffort, requireStreamEnd=false } = {}) {
  const endpoint = endpointFor(baseUrl);
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('请填写对应模型服务的 API Key。');
  if (typeof model !== 'string' || !model.trim()) throw new Error('请填写模型 ID，名称需与模型服务提供的一致。');
  if (!Array.isArray(messages) || !messages.length || messages.some(message => (
    !message || typeof message.role !== 'string' || !message.role.trim() ||
    !(typeof message.content === 'string' || Array.isArray(message.content) || message.content === null)
  ))) throw new Error('对话消息不能为空，每条消息都需要有效的 role 和 content。');
  if (onText !== undefined && typeof onText !== 'function') throw new Error('文本更新回调 onText 必须是函数。');
  if (onMeta !== undefined && typeof onMeta !== 'function') throw new Error('元数据回调 onMeta 必须是函数。');
  if (maxOutputTokens !== undefined) {
    if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1) throw new Error('回复长度需要是正整数。');
    const limit = modelOutputLimit({ baseUrl, model });
    if (limit && maxOutputTokens > limit) throw new Error(`该模型的单次回复上限为 ${limit} tokens。`);
  }
  if (thinking !== undefined && !['enabled', 'disabled'].includes(thinking)) throw new Error('思考模式需要为 enabled 或 disabled。');
  if (reasoningEffort !== undefined && !['none','low','medium','high','xhigh','max','ultra'].includes(reasoningEffort)) throw new Error('请选择有效的推理强度。');
  if (thinking === 'disabled' && reasoningEffort !== undefined) throw new Error('关闭思考时不能同时指定推理强度。');
  if (onRequest !== undefined && typeof onRequest !== 'function') throw new Error('请求回调 onRequest 必须是函数。');
  abortIfNeeded(signal);
  await onRequest?.({ messages, maxOutputTokens, model, baseUrl });
  abortIfNeeded(signal);
  const key = apiKey.trim();
  const body = JSON.stringify({ model: model.trim(), messages, stream: true, ...(maxOutputTokens === undefined ? {} : { max_tokens: maxOutputTokens }), ...(thinking === undefined ? {} : { thinking: { type: thinking } }), ...(reasoningEffort === undefined ? {} : { reasoning_effort: reasoningEffort }) });
  if (key.startsWith('yanji-credential:')) {
    const { requestWithCredential } = await import('./model-credentials.js');
    return requestWithCredential(key, endpoint, model.trim(), body, {signal,onText,onMeta,requireStreamEnd});
  }
  return sendChatRequest(endpoint, {body,key,signal,onText,onMeta,requireStreamEnd});
}

export async function sendChatRequest(target,{body,key,owner,signal,onText,onMeta,requireStreamEnd=false}) {
  abortIfNeeded(signal);
  const headers = {'Content-Type':'application/json', Accept:'text/event-stream, application/json'};
  if (owner) headers['X-Yanji-User'] = owner;
  else headers.Authorization = `Bearer ${key}`;
  let response;
  try {
    // Only the exact official endpoint is proxied; all custom endpoints keep
    // their existing direct or account-vault path.
    const destination = !owner && target === 'https://open.bigmodel.cn/api/paas/v4/chat/completions' ? '/api/models/zhipu/chat' : target;
    response = await fetch(destination, {
      method: 'POST',
      headers,
      body,
      signal,
      credentials: owner ? 'same-origin' : 'omit',
      redirect: 'error'
    });
  } catch (error) {
    abortIfNeeded(signal, error);
    throw new Error('无法连接模型服务，请检查 API 地址、网络连接或服务的跨域（CORS）设置。');
  }
  return consumeChatResponse(response, {apiKey:key, signal, onText, onMeta,requireStreamEnd});
}

export async function consumeChatResponse(response, {apiKey:key, signal, onText, onMeta, onChoice, hasToolCalls, stopOnFinish=false,requireStreamEnd=false}) {
  abortIfNeeded(signal);

  if (!response.ok) {
    let payload;
    try {
      payload = JSON.parse(await response.text());
    } catch (error) {
      abortIfNeeded(signal, error);
    }
    const detail = safeServiceMessage(payload, key);
    const error=new Error(`模型请求失败（HTTP ${response.status}）：${statusHint(response.status)}${detail ? ` 服务信息：${detail}` : ''}`);
    error.status=response.status;
    throw error;
  }

  const http = `HTTP ${response.status}`;
  let finishReason = null;
  const acceptPayload = payload => {
    if (payload?.error) {
      const detail = safeServiceMessage(payload, key);
      throw new Error(`模型服务返回错误（${http}）：${detail || '服务未提供可用的错误说明。'}`);
    }
    const choice = firstChoice(payload);
    if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason;
    onChoice?.(choice);
    if (payload?.usage || choice?.finish_reason) onMeta?.({ finishReason, ...(payload.usage ? { usage: payload.usage } : {}) });
    return choice;
  };
  let text = '', pending = '';
  function flush(final) {
    // Hold a possible prefix across SSE deltas so even a split echoed key is hidden.
    pending = pending.split(key).join('[密钥已隐藏]');
    let boundary = pending.length;
    if (!final) {
      for (let i = Math.max(0, pending.length - key.length + 1); i < pending.length; i++) {
        if (pending[i] === key[0] && key.startsWith(pending.slice(i))) { boundary = i; break; }
      }
    }
    if (boundary) {
      text += pending.slice(0, boundary);
      pending = pending.slice(boundary);
      onText?.(text);
    }
  }
  const append = delta => {
    if (!delta) return;
    abortIfNeeded(signal);
    pending += delta;
    flush(false);
  };
  const finish = () => {
    abortIfNeeded(signal);
    flush(true);
    if (finishReason === 'length' || finishReason === 'max_tokens') {
      const error = new Error('模型本次输出达到长度上限，回复尚未完成。请重试；若仍失败，可把任务拆分后发送。');
      error.name = 'ModelTruncatedError';
      // A provider may echo credentials in generated text; never attach those to an error.
      error.partialText = text.split(key).join('[密钥已隐藏]');
      error.finishReason = finishReason;
      throw error;
    }
    if (finishReason === 'content_filter') {
      const error = new Error('模型服务因内容过滤停止回复，本次内容尚未完整生成，请调整请求后重试。');
      error.name = 'ModelContentFilterError';
      error.finishReason = finishReason;
      throw error;
    }
    if (!text.trim() && !hasToolCalls?.()) throw Object.assign(new Error(`模型返回了空回复（${http}），请检查模型是否支持文本对话。`), { name:'ModelEmptyReplyError' });
    return text;
  };
  const readJson = raw => {
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error(`模型服务返回的 JSON 格式无效（${http}），请检查 API 地址是否为对话接口。`);
    }
    const choice = acceptPayload(payload);
    append(contentText(choice?.message?.content) || contentText(choice?.message?.refusal));
  };

  if (!response.body) return finish();
  const type = response.headers.get('content-type') || '';
  let format = type.includes('text/event-stream') ? 'sse' : type.includes('json') ? 'json' : '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventData = [];
  let done = false;

  const dispatchEvent = (atEnd=false) => {
    if (!eventData.length) return;
    const raw = eventData.join('\n').trim();
    eventData = [];
    if (!raw) return;
    if (raw === '[DONE]') {
      done = true;
      return;
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      if(atEnd&&requireStreamEnd)throw Object.assign(new Error('模型回复传输中断，最后一条流事件不完整。'),{code:'MODEL_STREAM_INTERRUPTED'});
      throw new Error(`模型服务返回的流式数据格式无效（${http}），请检查接口兼容性。`);
    }
    const choice = acceptPayload(payload);
    append(contentText(choice?.delta?.content) || contentText(choice?.delta?.refusal) ||
      (!choice?.delta ? contentText(choice?.message?.content) : ''));
    if ((stopOnFinish||requireStreamEnd) && finishReason) done = true;
  };
  const processLine = line => {
    if (!line) return dispatchEvent();
    if (!line.startsWith('data:')) return;
    const value = line.slice(5);
    eventData.push(value.startsWith(' ') ? value.slice(1) : value);
  };
  const consume = (chunk, final = false) => {
    buffer += chunk;
    if (!format) {
      const leading = buffer.trimStart();
      if (!leading) return;
      format = leading.startsWith('{') || leading.startsWith('[') ? 'json' : 'sse';
    }
    if (format === 'json') return;
    while (!done) {
      const newline = /\r\n|\r|\n/.exec(buffer);
      if (!newline || (!final && newline[0] === '\r' && newline.index === buffer.length - 1)) break;
      const line = buffer.slice(0, newline.index);
      buffer = buffer.slice(newline.index + newline[0].length);
      processLine(line);
    }
    if (final && !done) {
      if (buffer) processLine(buffer);
      buffer = '';
      dispatchEvent(true);
    }
  };

  try {
    while (!done) {
      abortIfNeeded(signal);
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        abortIfNeeded(signal, error);
        throw Object.assign(new Error(`模型回复传输中断（${http}），请检查网络后重试。`),{code:'MODEL_STREAM_INTERRUPTED'});
      }
      abortIfNeeded(signal);
      if (chunk.done) {
        consume(decoder.decode(), true);
        if(requireStreamEnd&&format==='sse'&&!done&&!finishReason)throw Object.assign(new Error('模型回复传输中断，尚未收到本轮结束标记。'),{code:'MODEL_STREAM_INTERRUPTED'});
        break;
      }
      consume(decoder.decode(chunk.value, { stream: true }));
    }
    if (format === 'json') readJson(buffer);
    return finish();
  } finally {
    try { await reader.cancel(); } catch { /* Preserve the original response or cancellation error. */ }
    reader.releaseLock();
  }
}

/** Rebuild the native desktop reply from JSON or Chat Completions deltas. */
export async function consumeChatCompletion(response, {apiKey, signal,requireStreamEnd=false}) {
  const calls = new Map();
  let content, reasoning = '', finishReason = null;
  function captureChoice(choice) {
    const message = choice?.delta ?? choice?.message;
    if (typeof message?.reasoning_content === 'string') reasoning += message.reasoning_content;
    if (message?.tool_calls == null) return;
    if (!Array.isArray(message.tool_calls)) throw new Error('模型返回的工具调用格式无效。');
    for (const [offset, part] of message.tool_calls.entries()) {
      const index = part?.index ?? offset;
      if (!part || !Number.isInteger(index) || index < 0 || index >= 16 || (part.type && part.type !== 'function')) {
        throw new Error('模型返回的工具调用超过上限或格式无效。');
      }
      const call = calls.get(index) ?? {id:'',type:'function',function:{name:'',arguments:''}};
      if (typeof part.id === 'string' && part.id !== call.id) call.id += part.id;
      if (typeof part.function?.name === 'string' && part.function.name !== call.function.name) call.function.name += part.function.name;
      if (typeof part.function?.arguments === 'string') call.function.arguments += part.function.arguments;
      if (call.id.length > 512 || call.function.name.length > 100 || call.function.arguments.length > 2*1024*1024) {
        throw new Error('模型返回的工具调用超过长度上限。');
      }
      calls.set(index, call);
    }
  }
  try {
    content = await consumeChatResponse(response, {apiKey, signal, stopOnFinish:true,requireStreamEnd,
      onChoice:captureChoice, hasToolCalls:()=>calls.size>0,
      onMeta:meta=>{if(meta.finishReason)finishReason=meta.finishReason;}});
  } catch (error) {
    if (error.name !== 'ModelTruncatedError') throw error;
    content = error.partialText;
    finishReason = 'length';
  }
  const message = {role:'assistant',content:content||null};
  if (reasoning) message.reasoning_content = reasoning;
  if (calls.size && finishReason !== 'length') {
    if (!['tool_calls','stop'].includes(finishReason)) throw Object.assign(new Error('模型的工具调用在传输结束前未完成。'),{code:'MODEL_STREAM_INTERRUPTED'});
    message.tool_calls = [...calls.keys()].sort((a,b)=>a-b).map(index=>calls.get(index));
    if (message.tool_calls.some(call=>!call.id||!call.function.name)) throw new Error('模型返回了不完整的工具调用。');
  }
  if (finishReason === 'tool_calls' && !calls.size) throw new Error('模型返回的工具调用为空。');
  return {choices:[{message,finish_reason:finishReason||'stop'}]};
}
