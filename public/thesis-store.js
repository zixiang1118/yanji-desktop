const databaseName = 'yanji-graduation-thesis';

function resultOf(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error || Error('文稿保存操作已取消。'));
    transaction.onerror = () => reject(transaction.error || Error('文稿保存失败。'));
  });
}

function fileIds(record) {
  return [...(record?.attachmentIds || []), ...(record?.paper?.materials || []).map(item => item.id)];
}

export async function openThesisStore(owner) {
  const request = indexedDB.open(databaseName, 1);
  request.onupgradeneeded = () => {
    const database = request.result;
    database.createObjectStore('papers', { keyPath: ['owner', 'id'] }).createIndex('owner', 'owner');
    database.createObjectStore('files', { keyPath: ['owner', 'id'] });
  };
  const database = await resultOf(request);
  database.onversionchange = () => database.close();
  return {
    async list() {
      const records = await resultOf(database.transaction('papers').objectStore('papers').index('owner').getAll(owner));
      return records.map(({ paper, version }) => ({ paper, version }));
    },
    async save(paper, version, uploads = []) {
      const transaction = database.transaction(['papers', 'files'], 'readwrite');
      const done = transactionDone(transaction);
      const papers = transaction.objectStore('papers');
      const files = transaction.objectStore('files');
      const existing = papers.get([owner, paper.id]);
      let stale = false;
      existing.onsuccess = () => {
        if ((existing.result?.version || 0) !== version) {
          stale = true;
          transaction.abort();
          return;
        }
        const attachmentIds = [...new Set([...fileIds(existing.result), ...uploads.map(upload => upload.id)])];
        papers.put({ owner, id: paper.id, version: version + 1, paper, attachmentIds });
        for (const { id, blob } of uploads) files.put({ owner, id, blob });
      };
      try { await done; }
      catch (error) {
        if (stale) throw Error('这篇文稿在另一个标签页保存过。请先保存你正在编辑的内容，再刷新打开最新版本。');
        throw error;
      }
      return version + 1;
    },
    async remove(id, version) {
      const transaction = database.transaction(['papers', 'files'], 'readwrite');
      const done = transactionDone(transaction);
      const papers = transaction.objectStore('papers');
      const files = transaction.objectStore('files');
      const request = papers.index('owner').getAll(owner);
      let stale = false;
      request.onsuccess = () => {
        const records = request.result;
        const record = records.find(item => item.id === id);
        if (!record) return;
        if (record.version !== version) {
          stale = true;
          transaction.abort();
          return;
        }
        const usedElsewhere = new Set(records.filter(item => item.id !== id).flatMap(fileIds));
        for (const fileId of new Set(fileIds(record))) {
          if (!usedElsewhere.has(fileId)) files.delete([owner, fileId]);
        }
        papers.delete([owner, id]);
      };
      try { await done; }
      catch (error) {
        if (stale) throw Error('这篇毕设在另一个标签页更新过。请刷新后再删除。');
        throw error;
      }
    },
    async file(id) {
      const record = await resultOf(database.transaction('files').objectStore('files').get([owner, id]));
      return record?.blob || null;
    }
  };
}
