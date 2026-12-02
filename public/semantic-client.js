// The key versions every input affecting a cached embedding, including long-text pooling.
export const SEMANTIC_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const SEMANTIC_MODEL_REVISION = '2c4055b12046f11709e9df2c122e59ffbdc2f900';
export const SEMANTIC_MODEL_KEY = `${SEMANTIC_MODEL_ID}@${SEMANTIC_MODEL_REVISION}/q8/mean/l2/token-window-128-v1/transformers-3.8.1`;
export const SEMANTIC_DIMENSIONS = 384;

const failure = message => Object.assign(new Error(message), { name: 'SemanticModelError' });
const aborted = signal => signal?.reason ?? new DOMException('本地语义检索已停止', 'AbortError');

/** A single worker is shared safely: only the running request owns its lifetime. */
export function createSemanticClient({
  WorkerClass = globalThis.Worker,
  workerUrl = new URL('./semantic-worker.js', import.meta.url),
  timeoutMs = 120_000,
  maxDurationMs = 900_000,
  idleTimeoutMs = 300_000,
} = {}) {
  let worker = null, active = null, nextId = 0, idleTimer = null;
  const queue = [];

  function terminateWorker() {
    clearTimeout(idleTimer); idleTimer = null;
    if (worker) { worker.terminate(); worker = null; }
  }

  function finish(job, error, value, terminate = false) {
    if (job.done) return;
    job.done = true;
    clearTimeout(job.timer); clearTimeout(job.deadline);
    job.signal?.removeEventListener('abort', job.abort);
    if (active === job) {
      active = null;
      if (terminate) terminateWorker();
    } else {
      const index = queue.indexOf(job);
      if (index !== -1) queue.splice(index, 1);
    }
    if (error) job.reject(error); else job.resolve(value);
    queueMicrotask(pump);
  }

  function resetTimeout(job) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => finish(job, failure('本地语义模型等待超时，请检查网络后重试'), null, true), timeoutMs);
  }

  function pump() {
    if (active) return;
    const job = queue.shift();
    if (!job) {
      if (worker && !idleTimer) idleTimer = setTimeout(terminateWorker, idleTimeoutMs);
      return;
    }
    if (job.done) { queueMicrotask(pump); return; }
    if (job.signal?.aborted) { finish(job, aborted(job.signal)); return; }
    active = job;
    clearTimeout(idleTimer); idleTimer = null;
    resetTimeout(job);
    job.deadline = setTimeout(() => finish(job, failure('本地语义检索耗时过长，已停止；可减少资料范围后重试'), null, true), maxDurationMs);
    try {
      if (!worker) {
        if (typeof WorkerClass !== 'function') throw failure('此浏览器不支持本地语义模型');
        const currentWorker = worker = new WorkerClass(workerUrl, { type: 'module', name: 'yanji-local-embeddings' });
        currentWorker.onmessage = ({ data }) => {
          if (currentWorker !== worker || !active || data?.id !== active.id) return;
          const request = active;
          if (data.type === 'progress') {
            resetTimeout(request);
            try { request.onProgress?.(data.progress); } catch { /* Progress UI cannot break inference. */ }
          } else if (data.type === 'result') {
            const vectors = data.vectors;
            if (!Array.isArray(vectors) || vectors.length !== request.texts.length || vectors.some(vector =>
              !Array.isArray(vector) || vector.length !== SEMANTIC_DIMENSIONS ||
              vector.some(value => !Number.isFinite(value)) ||
              Math.abs(Math.hypot(...vector) - 1) > 0.01)) {
              finish(request, failure('本地语义模型返回了无效向量，请重试'), null, true);
            } else finish(request, null, vectors);
          } else if (data.type === 'error') {
            // Never surface runtime messages which can contain input text or local paths.
            finish(request, failure('本地语义模型加载或运行失败，请检查网络及浏览器可用内存后重试'), null, true);
          }
        };
        currentWorker.onerror = event => {
          event.preventDefault?.();
          if (currentWorker === worker && active) finish(active, failure('本地语义模型启动失败，请刷新或更换浏览器后重试'), null, true);
        };
        currentWorker.onmessageerror = () => {
          if (currentWorker === worker && active) finish(active, failure('本地语义模型通信失败，请重试'), null, true);
        };
      }
      worker.postMessage({ type: 'embed', id: job.id, texts: job.texts });
    } catch {
      finish(job, failure('本地语义模型无法启动，请使用支持 Web Worker 和 WebAssembly 的浏览器'), null, true);
    }
  }

  function embedTexts(texts, { signal, onProgress } = {}) {
    if (signal?.aborted) return Promise.reject(aborted(signal));
    if (!Array.isArray(texts) || texts.some(text => typeof text !== 'string')) return Promise.reject(new TypeError('语义检索输入必须是文本数组'));
    if (!texts.length) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      const job = { id: ++nextId, texts: [...texts], signal, onProgress, resolve, reject, done: false };
      job.abort = () => finish(job, aborted(signal), null, active === job);
      signal?.addEventListener('abort', job.abort, { once: true });
      queue.push(job);
      pump();
    });
  }

  function dispose() {
    const pending = [...queue];
    if (active) pending.unshift(active);
    terminateWorker();
    for (const job of pending) finish(job, new DOMException('本地语义模型已释放', 'AbortError'));
  }

  return { embedTexts, dispose };
}

let defaultClient;
export function embedTexts(texts, options) {
  defaultClient ??= createSemanticClient();
  return defaultClient.embedTexts(texts, options);
}
export function disposeSemanticModel() {
  defaultClient?.dispose(); defaultClient = undefined;
}
