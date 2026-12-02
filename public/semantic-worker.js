import { SEMANTIC_MODEL_ID, SEMANTIC_MODEL_REVISION, SEMANTIC_DIMENSIONS } from './semantic-client.js';

const VENDOR = './vendor/transformers-3.8.1/';
const MAX_TOKENS = 128;
let runtimePromise;

/** All source tokens appear exactly once; nothing after the first 128 tokens is lost. */
export function tokenWindows(ids, boundaryTokens, maxTokens = MAX_TOKENS) {
  if (boundaryTokens.length !== 2 || maxTokens < 3) throw new Error('Unsupported tokenizer boundaries');
  const size = maxTokens - boundaryTokens.length;
  const windows = [];
  for (let start = 0; start < ids.length || (start === 0 && !ids.length); start += size) {
    const content = ids.slice(start, start + size);
    windows.push({ ids: [boundaryTokens[0], ...content, boundaryTokens[1]], weight: Math.max(1, content.length) });
  }
  return windows;
}

export function normalizedWeightedMean(vectors, weights) {
  if (!vectors.length || vectors.length !== weights.length) throw new Error('Invalid embedding windows');
  const combined = new Array(vectors[0].length).fill(0);
  for (let index = 0; index < vectors.length; index++) {
    if (vectors[index].length !== combined.length || !(weights[index] > 0)) throw new Error('Invalid embedding window');
    for (let dimension = 0; dimension < combined.length; dimension++) combined[dimension] += vectors[index][dimension] * weights[index];
  }
  const norm = Math.hypot(...combined);
  if (!Number.isFinite(norm) || norm === 0) throw new Error('Invalid embedding norm');
  return combined.map(value => value / norm);
}

async function getRuntime(progress) {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      progress({ phase: 'download', message: '正在加载本地语义模型（首次约 129 MiB，后续复用缓存）' });
      const { AutoTokenizer, AutoModel, Tensor, mean_pooling, env } = await import('./vendor/transformers-3.8.1/transformers.min.js');
      env.allowLocalModels = false;
      env.allowRemoteModels = true;
      env.remoteHost = 'https://huggingface.co/';
      env.remotePathTemplate = '{model}/resolve/{revision}/';
      env.useBrowserCache = typeof caches !== 'undefined';
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.proxy = false;
      env.backends.onnx.wasm.wasmPaths = new URL(VENDOR, import.meta.url).href;
      const downloads = new Map();
      const progress_callback = event => {
        if (event.file && Number.isFinite(event.loaded)) downloads.set(event.file, { loaded: event.loaded, total: event.total || 0 });
        const totals = [...downloads.values()].reduce((sum, entry) => ({ loaded: sum.loaded + entry.loaded, total: sum.total + entry.total }), { loaded: 0, total: 0 });
        const amount = totals.loaded > 0 ? `已加载 ${(totals.loaded / 1024 / 1024).toFixed(1)} MiB` : '首次约 129 MiB，后续复用缓存';
        progress({ phase: 'download', message: `正在加载本地语义模型（${amount}）`, ...totals });
      };
      const options = { revision: SEMANTIC_MODEL_REVISION, progress_callback };
      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(SEMANTIC_MODEL_ID, options),
        AutoModel.from_pretrained(SEMANTIC_MODEL_ID, { ...options, device: 'wasm', dtype: 'q8' }),
      ]);
      return { tokenizer, model, Tensor, mean_pooling };
    })().catch(error => { runtimePromise = undefined; throw error; });
  }
  const runtime = await runtimePromise;
  progress({ phase: 'ready', message: '本地语义模型已就绪' });
  return runtime;
}

/** Used by the worker and by the real-model smoke test; no text is sent over the network. */
export async function embedWithRuntime(texts, runtime, progress = () => {}) {
  const { tokenizer, model, Tensor, mean_pooling } = runtime;
  const boundaryTokens = tokenizer.encode('', { add_special_tokens: true });
  const vectors = [];
  for (let index = 0; index < texts.length; index++) {
    // encode has no truncation; construct bounded tensors ourselves instead of pipeline truncation.
    const ids = tokenizer.encode(texts[index], { add_special_tokens: false });
    const windows = tokenWindows(ids, boundaryTokens);
    const windowVectors = [];
    for (let windowIndex = 0; windowIndex < windows.length; windowIndex++) {
      const window = windows[windowIndex];
      const shape = [1, window.ids.length];
      const inputs = {
        input_ids: new Tensor('int64', BigInt64Array.from(window.ids, BigInt), shape),
        attention_mask: new Tensor('int64', new BigInt64Array(window.ids.length).fill(1n), shape),
        token_type_ids: new Tensor('int64', new BigInt64Array(window.ids.length), shape),
      };
      let outputs, pooled;
      try {
        outputs = await model(inputs);
        pooled = mean_pooling(outputs.last_hidden_state, inputs.attention_mask);
        windowVectors.push(Array.from(pooled.data));
      } finally {
        pooled?.dispose?.();
        for (const tensor of new Set(Object.values(outputs || {}))) tensor?.dispose?.();
        for (const tensor of Object.values(inputs)) tensor.dispose?.();
      }
      progress({ phase: 'embedding', message: `正在本机计算语义向量（第 ${index + 1}/${texts.length} 段，窗口 ${windowIndex + 1}/${windows.length}）`, completed: index, totalItems: texts.length, window: windowIndex + 1, totalWindows: windows.length });
    }
    const vector = normalizedWeightedMean(windowVectors, windows.map(window => window.weight));
    if (vector.length !== SEMANTIC_DIMENSIONS) throw new Error('Unexpected model dimensions');
    vectors.push(vector);
    progress({ phase: 'embedding', message: `正在本机计算语义向量（已完成 ${index + 1}/${texts.length} 段）`, completed: index + 1, totalItems: texts.length });
  }
  return vectors;
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  let running = false;
  globalThis.onmessage = async ({ data }) => {
    if (data?.type !== 'embed') return;
    const { id, texts } = data;
    if (running || !Array.isArray(texts) || texts.some(text => typeof text !== 'string')) {
      globalThis.postMessage({ type: 'error', id }); return;
    }
    running = true;
    const progress = value => globalThis.postMessage({ type: 'progress', id, progress: value });
    try {
      const runtime = await getRuntime(progress);
      const vectors = await embedWithRuntime(texts, runtime, progress);
      globalThis.postMessage({ type: 'result', id, vectors });
    } catch {
      globalThis.postMessage({ type: 'error', id });
    } finally { running = false; }
  };
}
