/** Rebuildable local embeddings, deliberately separate from source documents and backups. */
const DB_NAME = 'yanji-knowledge-vectors-v1';
let databasePromise;

export class SemanticStorageError extends Error {
  constructor() {
    super('本地语义索引无法读取或保存，请检查浏览器存储权限和剩余空间后重试。');
    this.name = 'SemanticStorageError';
  }
}

function check(signal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException('检索已取消。', 'AbortError');
}

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new SemanticStorageError()); return; }
    let request, settled = false;
    const fail = () => { if (!settled) { settled = true; reject(new SemanticStorageError()); } };
    try { request = indexedDB.open(DB_NAME, 1); } catch { fail(); return; }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('vectors')) request.result.createObjectStore('vectors', { keyPath: 'documentId' });
    };
    request.onerror = fail;
    request.onblocked = fail;
    request.onsuccess = () => {
      const db = request.result;
      if (settled) { db.close(); return; }
      settled = true;
      db.onversionchange = () => { db.close(); databasePromise = undefined; };
      db.onclose = () => { databasePromise = undefined; };
      resolve(db);
    };
  }).catch(error => { databasePromise = undefined; throw error; });
  return databasePromise;
}

async function transaction(mode, action, signal) {
  check(signal);
  let tx, onAbort;
  try {
    const db = await openDatabase();
    check(signal);
    tx = db.transaction(['vectors'], mode);
    const completed = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(signal?.aborted ? signal.reason ?? new DOMException('检索已取消。', 'AbortError') : new SemanticStorageError());
      tx.onerror = () => {};
    });
    completed.catch(() => {});
    onAbort = () => { try { tx.abort(); } catch {} };
    signal?.addEventListener('abort', onAbort, { once: true });
    let result;
    try { result = await action(tx.objectStore('vectors')); await completed; }
    catch (error) { try { tx.abort(); } catch {} await completed.catch(() => {}); throw error; }
    check(signal);
    return result;
  } catch (error) {
    check(signal);
    if (error?.name === 'AbortError') throw error;
    throw new SemanticStorageError();
  } finally { if (onAbort) signal?.removeEventListener('abort', onAbort); }
}

const value = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export const semanticVectorStore = Object.freeze({
  get(documentId, { signal } = {}) { return transaction('readonly', store => value(store.get(documentId)), signal); },
  put(record, { signal } = {}) { return transaction('readwrite', store => value(store.put(record)), signal); },
  delete(documentId, { signal } = {}) { return transaction('readwrite', store => value(store.delete(documentId)), signal); },
  clear({ signal } = {}) { return transaction('readwrite', store => value(store.clear()), signal); },
});
