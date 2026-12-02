// Chat messages in localStorage carry only the reference. Both the extracted
// text and the original bytes belong to the same IndexedDB transaction.
const databaseName = 'yanji-chat-attachments-v1';
const storeName = 'documents';

// Persist only extraction provenance we understand. File contents and service
// responses may contain arbitrary metadata, URLs or credentials.
export function safeAttachmentConversion(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      value.engine !== 'markitdown' || value.format !== 'markdown' ||
      value.ocr !== false || typeof value.pageMapping !== 'boolean') return undefined;
  const result = {engine:'markitdown', format:'markdown', ocr:false, pageMapping:value.pageMapping};
  for (const key of ['engineVersion','sourceRevision']) {
    if (typeof value[key] === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+\-]{0,79}$/.test(value[key])) result[key] = value[key];
  }
  if (Number.isSafeInteger(value.slideCount) && value.slideCount > 0 && value.slideCount <= 100000) result.slideCount = value.slideCount;
  return result;
}

function safeAttachmentReference(item) {
  const {conversion, ...result} = item;
  const safeConversion = safeAttachmentConversion(conversion);
  if (safeConversion) result.conversion = safeConversion;
  return result;
}

async function transaction(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, {keyPath:'storageId'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      let value;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error || Error('附件存储操作已中止'));
      try { run(tx.objectStore(storeName), result => { value = result; }); }
      catch (error) { tx.abort(); reject(error); }
    });
  } finally { db.close(); }
}

export async function storeChatAttachments(items) {
  if (!items.length) return [];
  const records = items.map(item => {
    if (typeof item.text !== 'string' || (!item.text && !(item.file instanceof Blob))) throw Error('附件正文与原文件均不可用，请重新选择文件。');
    const metadata = {id:item.id || crypto.randomUUID(), name:item.name, type:item.type, size:item.size,
      storageId:crypto.randomUUID(), pages:item.pages, characters:item.text.length, warnings:item.warnings || [], status:'ready'};
    if (item.coverage) metadata.coverage = item.coverage;
    const conversion = safeAttachmentConversion(item.conversion);
    if (conversion) metadata.conversion = conversion;
    return {metadata, text:item.text, file:item.file};
  });
  try {
    await transaction('readwrite', store => {
      for (const {metadata, text, file} of records) store.add({storageId:metadata.storageId, text, file});
    });
  } catch (error) {
    if (error?.name === 'QuotaExceededError') throw Error('浏览器存储空间不足，附件未保存。请释放空间后重试。');
    throw Error('无法在当前浏览器保存附件，请检查站点存储权限和可用空间。');
  }
  return records.map(record => record.metadata);
}

export async function readChatAttachment(item) {
  const reference = safeAttachmentReference(item);
  if (typeof reference.text === 'string') return reference;
  const record = item.storageId && await transaction('readonly', (store, done) => {
    const request = store.get(item.storageId);
    request.onsuccess = () => done(request.result);
  });
  if (!record) throw Error('找不到「' + item.name + '」的文件内容，请重新添加文件或恢复备份。');
  return {...reference, text:record.text, file:record.file};
}

export async function deleteChatAttachments(storageIds) {
  if (!storageIds.length) return;
  await transaction('readwrite', store => {
    for (const id of storageIds) store.delete(id);
  });
}
