import { parseMoleculeSdf } from './molecule-data.js';
import { buildGaussianInput, inspectGaussianStructure } from './gaussian-input.js';

const STORE = 'projects';
const LOG_LIMIT = 16 * 1024 * 1024;
const fail = reason => { throw new Error('量子化学备份无效：' + reason); };

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('yanji-gaussian-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'projectId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, run) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let result;
      let failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error('量子化学记录未能保存。'));
      run(tx.objectStore(STORE), value => { result = value; }, error => { failure = error; tx.abort(); });
    });
  } finally {
    db.close();
  }
}

export function readGaussianProject(projectId) {
  return transaction('readonly', (store, done) => {
    const req = store.get(projectId);
    req.onsuccess = () => done(req.result || { projectId, revision: null, snapshot: null });
  });
}

// A single write contains the settings, evidence links and original files together.
export function writeGaussianProject(projectId, expectedRevision, snapshot) {
  return transaction('readwrite', (store, done, abort) => {
    const get = store.get(projectId);
    get.onsuccess = () => {
      if ((get.result?.revision ?? null) !== expectedRevision) {
        abort(new Error('这个课题已在其他页面更新。请关闭并重新打开量子化学计算，再重试。'));
        return;
      }
      const revision = crypto.randomUUID();
      store.put({ projectId, revision, snapshot });
      done(revision);
    };
  });
}

function logFiles(snapshot) {
  return snapshot.candidates.flatMap(candidate => candidate.jobs.flatMap(job => job.logs));
}

async function encodeFile(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const parts = [];
  // A multiple of three keeps every intermediate base64 chunk unpadded.
  for (let start = 0; start < bytes.length; start += 24576) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(start, start + 24576))));
  }
  return parts.join('');
}

export async function exportGaussianProjects(projects) {
  const allowed = new Set(projects.map(project => project.id));
  const records = await transaction('readonly', (store, done) => {
    const request = store.getAll();
    request.onsuccess = () => done(request.result.filter(record => allowed.has(record.projectId)));
  });
  for (const record of records) {
    for (const log of logFiles(record.snapshot)) log.file = await encodeFile(log.file);
    delete record.revision;
  }
  return records;
}

function decodeFile(encoded) {
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > 4 * Math.ceil(LOG_LIMIT / 3)) fail('原始日志缺失或超过 16 MiB。');
  if (encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded)) fail('原始日志编码错误。');
  const parts = [];
  try {
    for (let offset = 0; offset < encoded.length; offset += 32768) {
      const block = atob(encoded.slice(offset, offset + 32768));
      const bytes = new Uint8Array(block.length);
      for (let i = 0; i < block.length; i++) bytes[i] = block.charCodeAt(i);
      parts.push(bytes);
    }
  } catch { fail('原始日志编码错误。'); }
  const file = new Blob(parts, { type: 'application/octet-stream' });
  if (!file.size || file.size > LOG_LIMIT) fail('原始日志大小无效。');
  return file;
}

function list(value, maximum) {
  if (!Array.isArray(value) || value.length > maximum) fail('记录列表无效或过长。');
  return value;
}

function string(value, maximum) {
  if (typeof value !== 'string' || value.length > maximum) fail('字段缺失或过长。');
  return value;
}

function uniqueId(value, ids) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value) || ids.has(value)) fail('记录编号无效或重复。');
  ids.add(value);
  return value;
}

function timestamp(value) {
  if (!Number.isFinite(Date.parse(string(value, 40)))) fail('记录时间无效。');
  return value;
}

function decodeSnapshot(raw) {
  if (raw?.version !== 1 || !['gap', 'uv', 'dipole'].includes(raw.metric)) fail('不支持的版本或比较指标。');
  const ids = new Set();
  const candidates = list(raw.candidates, 32).map(candidate => {
    const id = uniqueId(candidate.id, ids);
    if (!['reference', 'candidate'].includes(candidate.role)) fail('候选分子角色无效。');
    const { sdf, title, source, cid, editLog } = parseMoleculeSdf(candidate.structure?.sdf, candidate.structure);
    const structure = { sdf, title, source, ...(cid ? { cid } : {}), ...(editLog ? { editLog } : {}) };
    inspectGaussianStructure(structure);
    const logIds = new Set();
    const jobs = list(candidate.jobs, 20).map(job => {
      const jobId = uniqueId(job.id, ids);
      const settings = job.settings || {};
      const built = buildGaussianInput(structure, { ...settings, reviewed: true }, jobId);
      if (built.text !== job.input) fail('作业输入与保存的结构或参数不一致。');
      const logs = list(job.logs, 8).map(log => {
        const logId = uniqueId(log.id, ids);
        logIds.add(logId);
        if (typeof log.manual !== 'boolean') fail('日志关联状态无效。');
        return { id: logId, name: string(log.name, 255), file: decodeFile(log.file), createdAt: timestamp(log.createdAt), manual: log.manual };
      });
      return { id: jobId, input: built.text, filename: built.filename, settings: built.settings, createdAt: timestamp(job.createdAt), logs };
    });
    if (candidate.activeLogId != null && !logIds.has(candidate.activeLogId)) fail('活动日志未关联到此分子。');
    const measurement = {};
    for (const field of ['uvNm', 'conditions', 'decision', 'note']) measurement[field] = string(candidate.measurement?.[field], 8000);
    return { id, name: string(candidate.name, 240), role: candidate.role, structure, jobs, activeLogId: candidate.activeLogId ?? null, measurement };
  });
  if (candidates.filter(candidate => candidate.role === 'reference').length > 1) fail('存在多个参照物。');
  return { version: 1, objective: string(raw.objective, 8000), metric: raw.metric, candidates };
}

export function prepareGaussianRestore(records, incomingProjects, existingProjects) {
  if (!Array.isArray(records)) fail('课题列表无效。');
  const incoming = new Map(incomingProjects.map(p => [p.id, p]));
  const existing = new Map(existingProjects.map(p => [p.id, p]));
  const seen = new Set();
  const decoded = [];
  for (const record of records) {
    const id = record?.projectId;
    if (!incoming.has(id) || seen.has(id)) fail('课题不存在或重复。');
    seen.add(id);
    const old = existing.get(id);
    const project = incoming.get(id);
    if (!old || (old.demo && !project.demo) || (old.name === project.name && old.created === project.created)) {
      decoded.push({ projectId: id, snapshot: decodeSnapshot(record.snapshot) });
    }
  }
  return decoded;
}

export function restoreGaussianProjects(records) {
  // Existing research always wins, including changes made during an import.
  return transaction('readwrite', (store) => {
    for (const record of records) {
      const request = store.getKey(record.projectId);
      request.onsuccess = () => {
        if (request.result === undefined) store.add({ ...record, revision: crypto.randomUUID() });
      };
    }
  });
}
