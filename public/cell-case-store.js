import { initTeam } from './team-client.js';

const limit = (value, max) => {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max) throw Error('细胞案例的字段格式有误或内容过长。');
  return value.trim();
};

function sourceLink(value) {
  const text = limit(value, 2000);
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch {}
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw Error('请填写完整的 http 或 https 来源链接。');
  }
  return url.href;
}

function normalizeCase(input) {
  if (!input || typeof input !== 'object') throw Error('细胞案例格式有误。');
  const name = limit(input.name, 300);
  if (!name) throw Error('请填写细胞株名称。');
  const catalog = limit(input.catalog, 100).normalize('NFKC')
    .replace(/^ATCC\s*[:：]?\s*/i, '').replace(/[‐‑‒–—−]/g, '-').trim();
  if (catalog && !/^[A-Z0-9]+(?:[._-][A-Z0-9]+)*$/i.test(catalog)) throw Error('请核对 ATCC 目录号，例如 CRL-3216。');
  const id = catalog.toUpperCase() || 'local:' + name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
  const aliases = input.aliases ?? [];
  if (!Array.isArray(aliases) || aliases.length > 200) throw Error('细胞别名格式有误或数量过多。');
  const record = {
    id, catalog, name, aliases: [...new Set(aliases.map(value => limit(value, 300)).filter(Boolean))],
    species: limit(input.species, 1000), tissue: limit(input.tissue, 1000),
    medium: limit(input.medium, 4000), morphology: limit(input.morphology, 4000),
    passage: limit(input.passage, 6000), notes: limit(input.notes, 8000),
    sourceUrl: sourceLink(input.sourceUrl), referenceUrl: sourceLink(input.referenceUrl),
    origin: input.origin === 'manual' ? 'manual' : 'atcc',
  };
  if (record.origin === 'atcc') {
    if (!catalog || record.sourceUrl.toLowerCase() !== 'https://www.atcc.org/products/' + catalog.toLowerCase()) {
      throw Error('检索案例缺少与目录号匹配的 ATCC 产品链接。');
    }
  }
  if (record.referenceUrl && !/^https:\/\/(?:www\.)?cellosaurus\.org\/CVCL_[A-Z0-9]+\/?$/i.test(record.referenceUrl)) {
    throw Error('案例的 Cellosaurus 来源链接无效。');
  }
  return record;
}

async function openDatabase() {
  let session;
  try { session = await initTeam(); }
  catch { throw Error('暂时无法确认当前账号，请联网后重试。'); }
  const scope = session.user ? 'user:' + session.user.id : 'guest';
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('yanji-cell-cases-v1:' + scope, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('cases', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('无法打开本机细胞库，请检查浏览器存储权限。'));
  });
}

async function transact(mode, run) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('cases', mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(Error('细胞库读写失败，请检查浏览器存储空间后重试。'));
      run(transaction.objectStore('cases'), value => { result = value; });
    });
  } finally { db.close(); }
}

export function listCellCases() {
  return transact('readonly', (store, done) => {
    const read = store.getAll();
    read.onsuccess = () => done(read.result);
  });
}

export function saveCellCaseRecord(input) {
  const record = normalizeCase(input);
  return transact('readwrite', (store, done) => {
    const read = store.get(record.id);
    read.onsuccess = () => {
      if (!read.result) store.add(record);
      done({ record: read.result || record, created: !read.result });
    };
  });
}

export const personalCellFields = ['medium', 'morphology', 'passage', 'notes'];

export async function updateCellCaseNotes(original, values) {
  const candidate = { ...original };
  for (const field of personalCellFields) candidate[field] = values[field];
  const validated = normalizeCase(candidate);
  const edited = personalCellFields.filter(field => validated[field] !== original[field]);
  const result = await transact('readwrite', (store, done) => {
    const read = store.get(original.id);
    read.onsuccess = () => {
      const current = read.result;
      if (!current || edited.some(field => current[field] !== original[field] && current[field] !== validated[field])) {
        done(null);
        return;
      }
      for (const field of edited) current[field] = validated[field];
      if (edited.length) store.put(current);
      done(current);
    };
  });
  if (!result) throw Error('相同字段已在另一个页面更新。请保留当前输入并刷新页面，再核对修改。');
  return result;
}

export function restoreCellCases(records) {
  if (!Array.isArray(records)) throw Error('备份中的细胞案例清单无效。');
  const cases = new Map(records.map(raw => {
    const record = normalizeCase(raw);
    return [record.id, record];
  }));
  return transact('readwrite', (store, done) => {
    let added = 0;
    done(added);
    for (const record of cases.values()) {
      const read = store.getKey(record.id);
      read.onsuccess = () => {
        if (read.result === undefined) {
          store.add(record);
          done(++added);
        }
      };
    }
  });
}
