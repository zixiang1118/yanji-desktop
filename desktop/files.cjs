'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');

const MAX_FILE = 32 * 1024 * 1024, MAX_TEXT = 2 * 1024 * 1024, READ_LIMIT = 96000;
const TEXT = new Set(['.txt', '.md', '.csv', '.tsv', '.markdown']);
const {researchScriptEngine,researchLogFile}=require('./research-scripts.cjs');
const experimentText=file=>Boolean(researchScriptEngine(file)||path.extname(file).toLowerCase()==='.html');
const DOCUMENT = new Set(['.pdf', '.docx']);
const RESERVED = /^\.yanji-txn-/i;
const UID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const locks = new Map();
const fold = p => process.platform === 'win32' ? p.toLowerCase() : p;
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const absent = e => e?.code === 'ENOENT';
const inside = (base, full) => {
  const rel = path.relative(base, full);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
};
function fail(message, code = 'INVALID') { const error = new Error(message); error.code = code; throw error; }
function validateID(id) {
  if (typeof id !== 'string' || !UID.test(id)) fail('未知的变更编号。','UNKNOWN');
  return id;
}
async function readJournalRecord(stateDir,rootKey,id) {
  if (typeof rootKey!=='string' || !/^[0-9a-f]{64}$/.test(rootKey)) fail('无效的文件记录。','UNKNOWN');
  const file=path.join(stateDir,rootKey,validateID(id)+'.json');
  let raw;
  try { raw=await fs.readFile(file,'utf8'); }
  catch (e) { if (absent(e)) fail('找不到此工作区的变更记录。','UNKNOWN'); throw e; }
  const record=JSON.parse(raw);
  if (record.rootKey!==rootKey || record.id!==id) fail('日志不属于当前工作区。','SCOPE');
  return record;
}
async function readArtifactRecord(stateDir,rootKey,id,projectId) {
  const record=await readJournalRecord(stateDir,rootKey,id);
  if (typeof projectId!=='string' || record.artifactProject!==projectId || !path.isAbsolute(record.artifactRoot||'')) {
    fail('这份文件记录不属于当前账号和课题。','SCOPE');
  }
  if (record.status!=='applied') fail('这项文件变更已撤销或尚未完成。','INACTIVE');
  return record;
}
function guardPath(input, rootAllowed = false) {
  if (rootAllowed && (input === '' || input === undefined || input === '.')) return '';
  if (typeof input !== 'string' || input.length > 2048) fail('请输入课题目录内的相对路径。');
  const parts = input.replaceAll('\\', '/').split('/');
  if (parts.some(s => !s || s.length > 255 || s === '.' || s === '..' || /[. ]$|[<>:"|?*\x00-\x1f]/.test(s)
    || /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\s*\.|$)/i.test(s) || RESERVED.test(s))) {
    fail('路径包含越界、保留名称或特殊设备字符。', 'SCOPE');
  }
  return parts.join('/');
}
function textCodec(bytes) {
  let enc = 'utf-8', skip = 0;
  if (bytes.subarray(0, 3).equals(Buffer.from([239,187,191]))) skip = 3;
  else if (bytes.subarray(0, 2).equals(Buffer.from([255,254]))) { enc = 'utf-16le'; skip = 2; }
  else if (bytes.subarray(0, 2).equals(Buffer.from([254,255]))) { enc = 'utf-16be'; skip = 2; }
  let text;
  try { text = new TextDecoder(enc, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(skip)); }
  catch { fail('文本编码无法识别，请另存为 UTF-8 或带 BOM 的 UTF-16。'); }
  if (text.includes('\0')) fail('文件包含二进制内容。');
  return { text, encode(value) {
    if (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > MAX_TEXT) fail('文本内容无效或超过 2 MiB。');
    let out = Buffer.from(value, enc === 'utf-8' ? 'utf8' : 'utf16le');
    if (enc === 'utf-16be') out = out.swap16();
    return Buffer.concat([bytes.subarray(0, skip), out]);
  }};
}
function textChange(before, after) {
  let start = 0, back = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  while (back < before.length - start && back < after.length - start &&
    before[before.length - 1 - back] === after[after.length - 1 - back]) back++;
  const offset = Math.max(0, start - 160, before.lastIndexOf('\n', start - 1) + 1);
  const clip = value => {
    const end = Math.min(value.length, value.length - back + 100);
    return value.slice(offset, Math.min(end, offset + 6000));
  };
  return { before: clip(before), after: clip(after), line: before.slice(0, start).split('\n').length,
    previewTruncated: before.length - back - offset > 6000 || after.length - back - offset > 6000 };
}
async function parser(bytes, ext) {
  const workerDir = __dirname.replace(/([/\\])app\.asar([/\\])/, '$1app.asar.unpacked$2');
  const worker = new Worker(path.join(workerDir, 'file-parser.cjs'), {
    workerData: { bytes, ext, limit: READ_LIMIT }, resourceLimits: { maxOldGenerationSizeMb: 192 },
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error('文档解析超时。')); void worker.terminate(); }, 30000);
    worker.once('message', ({ error, result }) => error ? reject(new Error(error)) : resolve(result));
    worker.once('error', reject);
    worker.once('exit', () => { clearTimeout(timer); reject(new Error('文档解析进程已退出。')); });
  });
}
function serialized(key, fn) {
  const previous = locks.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  locks.set(key, next);
  return next.finally(() => { if (locks.get(key) === next) locks.delete(key); });
}
function statInfo(s) {
  return { dev:s.dev, ino:s.ino, birth:s.birthtimeNs, mtime:s.mtimeNs, ctime:s.ctimeNs,
    size:Number(s.size), nlink:Number(s.nlink), mode:Number(s.mode),
    isDirectory:()=>s.isDirectory(), isFile:()=>s.isFile(), isSymbolicLink:()=>s.isSymbolicLink() };
}
async function lstat(filename) { return statInfo(await fs.lstat(filename,{bigint:true})); }
async function readStat(filename) { try { return await lstat(filename); } catch (e) { if (absent(e)) return null; throw e; } }
// On Windows libuv path-based lstat returns dev 0, while fstat on the open handle supplies the volume serial.
const sameID = (s,t) => s && t && s.ino === t.ino &&
  (s.dev === t.dev || (process.platform === 'win32' && (s.dev === 0n || t.dev === 0n)));
const version = s => [s.dev, s.ino, s.size, s.mtime, s.ctime].join(':');
const identity = s => [s.dev,s.ino].join(':');

async function createFileService({ root, stateDir, protectedPaths = [], mounts }) {
  if (!path.isAbsolute(root) || !path.isAbsolute(stateDir)) fail('工作区与日志目录必须是绝对路径。');
  if (process.platform === 'win32' && /^(?:\\\\|\/\/)/.test(root)) fail('请选择本机磁盘上的目录。', 'SCOPE');
  const selected = await lstat(root);
  if (!selected.isDirectory() || selected.isSymbolicLink()) fail('工作区必须是普通文件夹。', 'SCOPE');
  root = await fs.realpath(root);
  const rootInfo = await lstat(root);
  const hidden = new Set([path.resolve(stateDir)]);
  for (const item of protectedPaths) {
    if (typeof item !== 'string' || !path.isAbsolute(item)) fail('受保护目录必须是绝对路径。');
    hidden.add(path.resolve(item));
    try { hidden.add(await fs.realpath(item)); } catch (e) { if (!absent(e)) throw e; }
  }
  const isHidden = file => [...hidden].some(base => inside(base,file));
  if (isHidden(root)) fail('研迹的私有目录不能用作科研工作区。','SCOPE');
  await fs.mkdir(stateDir, { recursive: true, mode: 0o700 });
  stateDir = await fs.realpath(stateDir);
  hidden.add(stateDir);
  if (isHidden(root)) fail('日志目录不能作为科研工作区。', 'SCOPE');
  const rootKey = hash(mounts ? 'yanji-computer-files-v1' : [fold(root), rootInfo.dev, rootInfo.ino, rootInfo.birth].join('\n'));
  const journal = path.join(stateDir, rootKey);
  await fs.mkdir(journal, { recursive: true, mode: 0o700 });
  const pending = new Map();
  let active = true;
  async function ensureRoot() {
    if (!active) fail('工作区授权已撤销。', 'SCOPE');
    const s = await lstat(root);
    if (!s.isDirectory() || s.isSymbolicLink() || !sameID(s, rootInfo) || fold(await fs.realpath(root)) !== fold(root)) {
      fail('工作区已移动或被替换，请重新选择。', 'SCOPE');
    }
  }
  async function resolve(rel, { allowRoot = false, mayMiss = false } = {}) {
    rel = guardPath(rel, allowRoot);
    await ensureRoot();
    let file = root, stat = rootInfo;
    const parts=rel.split('/').filter(Boolean);
    if (mounts) {
      const volume=mounts.volume(parts.shift());
      file=volume.root; stat=await lstat(file);
      if (!stat.isDirectory() || stat.isSymbolicLink() || fold(await fs.realpath(file))!==fold(file) ||
        [stat.dev,stat.ino,stat.birth].join(':')!==volume.rootStamp || isHidden(file)) {
        fail('磁盘已断开、被替换或受保护。','SCOPE');
      }
    }
    for (const [i, part] of parts.entries()) {
      file = path.join(file, part);
      if (isHidden(file)) fail('研迹私有文件不可访问。', 'SCOPE');
      stat = await readStat(file);
      if (!stat && mayMiss && i === parts.length - 1) break;
      if (!stat) fail('文件或父目录不存在。', 'ENOENT');
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) ||
        (stat.isFile() && stat.nlink !== 1) || fold(await fs.realpath(file)) !== fold(file)) {
        fail('无法访问链接、重解析路径或特殊文件。', 'SCOPE');
      }
      if (!stat.isDirectory() && i < parts.length - 1) fail('父路径不是文件夹。');
    }
    return { rel, file, stat };
  }
  async function snapshot(rel, mayMiss = false) {
    const entry = await resolve(rel, { mayMiss });
    if (!entry.stat) return null;
    if (!entry.stat.isFile() || entry.stat.size > MAX_FILE) fail('仅支持不超过 32 MiB 的普通文件。');
    const handle = await fs.open(entry.file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const start = statInfo(await handle.stat({bigint:true}));
      if (!sameID(start, entry.stat) || !start.isFile() || start.nlink !== 1 || start.size > MAX_FILE) fail('文件已改变。', 'CONFLICT');
      const bytes = Buffer.alloc(start.size);
      let done = 0;
      while (done < bytes.length) {
        const { bytesRead } = await handle.read(bytes, done, bytes.length - done, done);
        if (!bytesRead) fail('读取时文件已改变。', 'CONFLICT');
        done += bytesRead;
      }
      const end = statInfo(await handle.stat({bigint:true}));
      const check = await resolve(rel);
      if (version(start) !== version(end) || !sameID(end, check.stat) || end.nlink !== 1) fail('读取时文件已改变。', 'CONFLICT');
      return { bytes, size: bytes.length, hash: hash(bytes), identity: identity(check.stat), version: version(end), mode: end.mode & 0o777 };
    } finally { await handle.close(); }
  }
  async function list({ path: rel = '' } = {}) {
    const entry = await resolve(rel, { allowRoot: true });
    if (!entry.stat.isDirectory()) fail('所选路径不是文件夹。');
    const entries = [];
    const dir = await fs.opendir(entry.file);
    let examined = 0, truncated = false;
    for await (const item of dir) {
      if (++examined > 1500 || entries.length >= 500) { truncated = true; break; }
      try {
        const child = await resolve([entry.rel, item.name].filter(Boolean).join('/'));
        entries.push({ name: item.name, path: child.rel, type: child.stat.isDirectory() ? 'directory' : 'file', size: child.stat.isFile() ? child.stat.size : 0 });
      } catch (e) { if (!['SCOPE','ENOENT','INVALID','EACCES','EPERM','ENOTDIR'].includes(e.code)) throw e; }
    }
    await resolve(entry.rel, { allowRoot: true });
    entries.sort((a,b) => (b.type === 'directory') - (a.type === 'directory') || a.name.localeCompare(b.name, 'zh-CN'));
    return { path: entry.rel, entries, truncated };
  }
  async function search({ query, path: rel = '', limit = 100 }) {
    if (typeof query !== 'string' || !query.trim() || query.length > 256) fail('请输入 1–256 个字符的文件名。');
    limit = Number.isInteger(limit) ? Math.max(1, Math.min(limit, 100)) : 100;
    const dirs = [guardPath(rel, true)], matches = [], term = query.toLocaleLowerCase();
    let truncated = false, checked = 0;
    while (dirs.length && checked < 2500) {
      const dir = dirs.shift();
      let page;
      try { page = await list({path:dir}); } catch (e) {
        if (checked && ['EACCES','EPERM','ENOENT','SCOPE'].includes(e.code)) { truncated = true; checked++; continue; }
        throw e;
      }
      truncated ||= page.truncated;
      checked++;
      for (const item of page.entries) {
        checked++;
        if (item.name.toLocaleLowerCase().includes(term)) matches.push(item);
        if (matches.length >= limit || checked >= 2500) return { matches, truncated: true };
        if (item.type === 'directory') dirs.push(item.path);
      }
    }
    return { matches, truncated: truncated || !!dirs.length };
  }
  async function read({ path: rel }, researchScripts = false) {
    const ext = path.extname(guardPath(rel)).toLowerCase();
    const isText=TEXT.has(ext) || researchScripts && (experimentText(rel) || researchLogFile(rel));
    if (!isText && !DOCUMENT.has(ext)) fail('支持读取 TXT、MD、CSV、TSV、PDF 和 DOCX。');
    const snap = await snapshot(rel);
    let out;
    if (isText) {
      const value = textCodec(snap.bytes).text;
      out = { text: value.slice(0, READ_LIMIT), truncated: value.length > READ_LIMIT };
    } else out = await parser(snap.bytes, ext);
    await ensureRoot();
    return { path: guardPath(rel), size: snap.size, hash: snap.hash, ...out };
  }
  const recordName = id => path.join(journal, validateID(id) + '.json');
  const blob = (id, side) => path.join(journal, validateID(id) + '.' + side);
  async function save(record) {
    const dest = recordName(record.id), tmp = dest + '.' + crypto.randomUUID() + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    try { await fs.rename(tmp, dest); } finally { await fs.rm(tmp, { force: true }); }
  }
  const load = id => readJournalRecord(stateDir,rootKey,id);
  async function records() {
    const ids = (await fs.readdir(journal)).filter(s => s.endsWith('.json') && UID.test(s.slice(0,-5)));
    return Promise.all(ids.map(name => load(name.slice(0,-5))));
  }
  async function owns(rel, expectedId, actual, expectedHash) {
    if (!actual || actual.hash !== expectedHash || !expectedId) return false;
    if (expectedId === actual.identity) return true;
    // An approved later edit or move can be undone by installing a new inode with
    // the earlier bytes. Follow only restorations actually recorded for this path.
    const history = (await records()).filter(r => r.status === 'undone' && r.reverseIdentity &&
      fold(r.path) === fold(rel) && r.beforeHash === expectedHash);
    const reachable = new Set([expectedId]);
    for (let n = 0; n < history.length; n++) {
      const priorSize = reachable.size;
      for (const r of history) if (reachable.has(r.originalIdentity)) reachable.add(r.reverseIdentity);
      if (reachable.has(actual.identity)) return true;
      if (priorSize === reachable.size) break;
    }
    return false;
  }
  function view(rec) {
    const { id, kind, path, to, line, before, after, previewTruncated, beforeHash, afterHash, size, status, time, error } = rec;
    return { id, kind, path, to, line, before, after, previewTruncated, beforeHash, afterHash, size, status, time, error };
  }
  async function make(args, exportBytes, researchScripts = false) {
    let kind = args.kind;
    const source = guardPath(args.path);
    if (!['create','export','copy','move','rename','write','replace','put'].includes(kind)) fail('不支持此文件操作。');
    const original = await snapshot(source, ['create','export','put'].includes(kind));
    if (kind === 'put') kind = original ? 'write' : 'create';
    const creates = kind === 'create' || kind === 'export', transfers = ['copy','move','rename'].includes(kind);
    if (creates && original) fail('目标文件已存在，请选用新的文件名。', 'CONFLICT');
    if (args.expectedHash !== undefined && args.expectedHash !== original?.hash) fail('源文件内容已经改变，请重新读取。', 'CONFLICT');
    let to, payload, preview, fullReview;
    if (transfers) {
      to = guardPath(args.to);
      if (fold(to) === fold(source)) fail('源路径和目标路径不能相同。');
      if ((await resolve(to, { mayMiss: true })).stat) fail('目标位置已被占用。', 'CONFLICT');
      payload = original.bytes; preview = { before: source, after: to };
    } else if (kind === 'export') {
      const ext = path.extname(source).toLowerCase();
      if (!DOCUMENT.has(ext) && !['.md','.txt'].includes(ext)) fail('导出仅支持新建 PDF、DOCX、Markdown 或 TXT 文件。');
      if (!(Buffer.isBuffer(exportBytes) || exportBytes instanceof Uint8Array) || exportBytes.byteLength > MAX_FILE) fail('导出内容无效或超过 32 MiB。');
      payload = Buffer.from(exportBytes);
      if (ext === '.md' || ext === '.txt') {
        if (payload.length > MAX_TEXT) fail('文本笔记超过 2 MiB。');
        const value = textCodec(payload).text;
        preview = textChange('', value);
        if (preview.previewTruncated) fullReview = {fullBefore:'',fullAfter:value};
      } else preview = { before: '', after: source + ' · ' + payload.length + ' 字节' };
    } else {
      const ext=path.extname(source).toLowerCase();
      if (!TEXT.has(ext) && !(researchScripts && experimentText(source))) fail('只能直接编辑 TXT、MD、CSV 和 TSV 文本。');
      if (original && ['.csv','.tsv'].includes(path.extname(source).toLowerCase())) {
        fail('已有实验表以只读方式引用。要保存派生数据，请新建另一个文件。', 'READ_ONLY');
      }
      if ((original?.size || 0) > MAX_TEXT) fail('仅支持修改 2 MiB 以内的文本。');
      const codec = textCodec(original?.bytes || Buffer.alloc(0));
      let updated = args.content;
      if (kind === 'replace') {
        if (typeof args.oldText !== 'string' || !args.oldText || typeof args.newText !== 'string') fail('局部替换需要非空的原文及新的文本。');
        const at = codec.text.indexOf(args.oldText);
        if (at < 0 || codec.text.indexOf(args.oldText, at + 1) >= 0) fail('原文未找到或匹配多处，请提供唯一的原文。', 'CONFLICT');
        updated = codec.text.slice(0, at) + args.newText + codec.text.slice(at + args.oldText.length);
      }
      if (typeof updated !== 'string') fail('缺少要写入的文本。');
      if (codec.text.includes('\r\n') && !/(?<!\r)\n/.test(codec.text)) updated = updated.replace(/\r?\n/g, '\r\n');
      payload = codec.encode(updated);
      if (original && payload.equals(original.bytes)) fail('内容没有变化。');
      preview = textChange(codec.text, updated);
      if (preview.previewTruncated) fullReview = { fullBefore: codec.text, fullAfter: updated };
    }
    const rec = { id: crypto.randomUUID(), rootKey, kind, path: source, to, status: 'pending', time: new Date().toISOString(),
      beforeHash: original?.hash || null, afterHash: hash(payload), originalVersion: original?.version, originalIdentity: original?.identity,
      size: payload.length, mode: original?.mode ?? 0o600, ...preview };
    if (mounts) rec.volumes = Object.fromEntries([source,to].filter(Boolean).map(rel=>{
      const letter=rel.split('/')[0];
      return [letter,mounts.volume(letter).signature];
    }));
    const used = [...pending.values()].reduce((n, p) => n + p.bytesHeld, 0);
    const bytesHeld = payload.length + (payload === original?.bytes ? 0 : original?.size || 0);
    if (pending.size >= 24 || used + bytesHeld > 96 * 1024 * 1024) fail('待审阅变更占用过多，请先确认或放弃现有变更。');
    pending.set(rec.id, { rec, original, payload, bytesHeld });
    // Full local review material is returned to the caller requesting approval.
    // It is deliberately absent from the history summary and tool completion.
    return { ...view(rec), ...fullReview };
  }
  // New content is first written under a private name in the same directory.
  // Linking that file into its final name is atomic and never replaces an interloper.
  const privatePath = (file, id, tag) => path.join(path.dirname(file), '.yanji-txn-' + id + '-' + hash(fold(file)).slice(0,16) + '.' + tag);
  async function publishExclusive(src, dst) {
    try { await fs.link(src,dst); return 'linked'; } catch (e) {
      // FAT/exFAT do not provide hard links. COPYFILE_EXCL still refuses an
      // existing destination; an interrupted copy is handled as a journal conflict.
      if (!['ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EINVAL'].includes(e.code)) throw e;
      await fs.copyFile(src,dst,constants.COPYFILE_EXCL); return 'copied';
    }
  }
  async function install(rel, bytes, rec, reverse) {
    const dest = await resolve(rel, { mayMiss: true });
    if (dest.stat) fail('目标路径已被占用。', 'CONFLICT');
    const tmp = privatePath(dest.file, rec.id, 'new');
    const owner = reverse ? 'reverseIdentity' : 'destinationIdentity';
    const storedSide = reverse && !rec.to ? 'before' : 'after';
    await fs.copyFile(blob(rec.id,storedSide),tmp,constants.COPYFILE_EXCL);
    try {
      if (hash(await fs.readFile(tmp)) !== hash(bytes)) fail('暂存文件校验失败。', 'CONFLICT');
      rec[owner] = identity(await lstat(tmp));
      await save(rec);
      await resolve(rel, { mayMiss: true });
      if (await publishExclusive(tmp, dest.file) === 'copied') {
        rec[owner] = identity(await lstat(dest.file));
        await save(rec);
      }
    } finally { await fs.rm(tmp, { force: true }); }
  }
  // Preserve the actual old directory entry until the guarded operation finishes.
  async function removeOrReplace(rel, expected, bytes, rec, reverse, expectedIdentity, expectedVersion) {
    const current = await snapshot(rel);
    if (current.hash !== expected || current.identity !== expectedIdentity || (expectedVersion && current.version !== expectedVersion)) {
      fail('文件被其他程序替换或修改，请重新审阅。', 'CONFLICT');
    }
    const dest = await resolve(rel);
    if (identity(dest.stat) !== current.identity) fail('文件在提交期间被替换。', 'CONFLICT');
    const saved = privatePath(dest.file, rec.id, 'old');
    if (await readStat(saved)) fail('存在未完成的同名恢复记录。', 'CONFLICT');
    await fs.rename(dest.file, saved);
    try {
      const parked = await lstat(saved);
      if (!sameID(parked, dest.stat) || !parked.isFile() || parked.nlink !== 1 || parked.size !== current.size ||
        hash(await fs.readFile(saved)) !== expected) fail('文件在提交期间改变。', 'CONFLICT');
      if (bytes !== null) await install(rel, bytes, rec, reverse);
    } catch (e) {
      // A concurrent new target is left untouched. The displaced file stays beside it for recovery.
      if (!(await readStat(dest.file))) { await publishExclusive(saved, dest.file); await fs.unlink(saved); }
      throw e;
    }
    await fs.unlink(saved);
  }
  function moved(rec) { return rec.kind === 'move' || rec.kind === 'rename'; }
  async function restoreParked(rec) {
    // Recover our private directory entry after a process interruption.
    for (const rel of (rec.kind === 'copy' ? [rec.to] : [rec.path, rec.to]).filter(Boolean)) {
      const parent = path.posix.dirname(guardPath(rel));
      const checkedParent = await resolve(parent, { allowRoot: true });
      const file = path.join(checkedParent.file, path.posix.basename(rel));
      // A crash between link and unlink leaves a pair of hard links. Only release our
      // private link after checking both names, the inode, link count, and expected data.
      for (const tag of ['new', 'old']) {
        const privateFile = privatePath(file, rec.id, tag);
        const p = await readStat(privateFile);
        if (!p) continue;
        if (!p.isFile() || p.isSymbolicLink() || p.size > MAX_FILE) fail('恢复文件无效。', 'CONFLICT');
        const s = await readStat(file);
        if (p.nlink === 2 && s?.isFile() && !s.isSymbolicLink() && sameID(p,s)) {
          if (![rec.beforeHash,rec.afterHash].includes(hash(await fs.readFile(privateFile)))) fail('恢复文件内容已变更。', 'CONFLICT');
          await fs.unlink(privateFile);
        } else if (tag === 'new' && p.nlink === 1) {
          // The disposable staged copy may be incomplete. The journal holds the verified payload.
          await fs.unlink(privateFile);
        }
      }
      const dst = await resolve(rel, { mayMiss: true });
      const saved = privatePath(dst.file, rec.id, 'old');
      const stat = await readStat(saved);
      if (!stat) continue;
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE) fail('意外的恢复文件，已暂停。', 'CONFLICT');
      const signature = hash(await fs.readFile(saved));
      if (signature !== rec.beforeHash && signature !== rec.afterHash) fail('恢复文件有外部改动。', 'CONFLICT');
      const completingMove = moved(rec) && ((rec.status === 'applying' && rel === rec.path) ||
        (rec.status === 'undoing' && rel === rec.to));
      if (!dst.stat && completingMove) {
        const forward = rec.status === 'applying';
        const other = await snapshot(forward ? rec.to : rec.path, true);
        if (other && other.hash === rec.afterHash && other.identity === (forward ? rec.destinationIdentity : rec.reverseIdentity)) {
          await fs.unlink(saved); continue;
        }
      }
      if (!dst.stat) { await publishExclusive(saved, dst.file); await fs.unlink(saved); }
      else {
        const snap = await snapshot(rel);
        if (![rec.beforeHash,rec.afterHash].includes(snap.hash) ||
          ![rec.originalIdentity,rec.destinationIdentity,rec.reverseIdentity].includes(snap.identity)) {
          fail('目标文件有外部改动，已保留恢复文件。', 'CONFLICT');
        }
        await fs.unlink(saved);
      }
    }
  }
  async function replay(rec, reverse) {
    await restoreParked(rec);
    const target = rec.to || rec.path;
    const a = reverse && rec.kind === 'copy' ? null : await snapshot(rec.path, true);
    const b = rec.to ? await snapshot(rec.to, true) : a;
    const desired = reverse ? rec.beforeHash : rec.afterHash;
    if (rec.to) {
      if ((a && (a.hash !== rec.beforeHash || ![rec.originalIdentity,rec.reverseIdentity].includes(a.identity))) ||
          (b && !(await owns(target,rec.destinationIdentity,b,rec.afterHash)))) {
        fail('源文件或目标文件发生冲突。', 'CONFLICT');
      }
      if (!reverse) {
        if (!a && (!moved(rec) || !b)) fail('源文件已丢失。', 'CONFLICT');
        if (a && a.version !== rec.originalVersion) fail('源文件自审阅后已变更。', 'CONFLICT');
        if (!b) await install(target, await verifiedBlob(rec,'after'), rec, false);
        if (moved(rec) && a) {
          const installed = await snapshot(target);
          if (installed.hash !== rec.afterHash || installed.identity !== rec.destinationIdentity) fail('目标文件在移动期间已改变。', 'CONFLICT');
          try {
            await removeOrReplace(rec.path, rec.beforeHash, null, rec, false, rec.originalIdentity, rec.originalVersion);
          } catch (e) {
            // Roll back only this attempt's own copy, and only while a source still exists.
            // If an editor also replaced the destination, preserve both entries for recovery.
            if (!b && await snapshot(rec.path,true).catch(()=>null)) {
              try {
                await removeOrReplace(target,rec.afterHash,null,rec,true,rec.destinationIdentity);
                rec.status = 'conflict';
              } catch { /* An ownership/content mismatch must never overwrite an external edit. */ }
            }
            throw e;
          }
        }
      } else {
        if (moved(rec) && !a) await install(rec.path, await verifiedBlob(rec,'after'), rec, true);
        if (b) await removeOrReplace(target, rec.afterHash, null, rec, true, b.identity);
      }
    } else {
      if ((a?.hash || null) === desired) {
        if (a && !(reverse ? [rec.originalIdentity,rec.reverseIdentity] : [rec.destinationIdentity]).includes(a.identity)) {
          fail('目标文件已被另一个同内容文件替换。', 'CONFLICT');
        }
        return;
      }
      const previous = reverse ? rec.afterHash : rec.beforeHash;
      if ((a?.hash || null) !== previous) fail('文件已由其他程序变更，恢复前请先处理冲突。', 'CONFLICT');
      const bytes = desired ? await verifiedBlob(rec, reverse ? 'before' : 'after') : null;
      if (!a) await install(target, bytes, rec, reverse);
      else {
        const owner = reverse ? rec.destinationIdentity : rec.originalIdentity;
        if (!await owns(target,owner,a,previous)) fail('文件已被外部替换或修改。', 'CONFLICT');
        await removeOrReplace(target, previous, bytes, rec, reverse, a.identity);
      }
    }
  }
  async function verifiedBlob(rec, side) {
    const bytes = await fs.readFile(blob(rec.id, side));
    if (hash(bytes) !== rec[side + 'Hash']) fail('恢复快照校验失败。', 'CONFLICT');
    return bytes;
  }
  async function savePayloads(rec, original, payload) {
    const after = blob(rec.id,'after');
    if (!original) { await fs.writeFile(after,payload,{mode:0o600}); return; }
    const prior = rec.to ? after : blob(rec.id,'before');
    try {
      const source = await resolve(rec.path);
      // Native copy preserves the NTFS streams and timestamps that a Buffer round trip loses.
      await fs.copyFile(source.file,prior);
      const check = await snapshot(rec.path);
      if (check.identity !== rec.originalIdentity || check.version !== rec.originalVersion ||
        hash(await fs.readFile(prior)) !== rec.beforeHash) fail('备份期间源文件已变化。','CONFLICT');
      if (!rec.to) {
        await fs.copyFile(prior,after);
        await fs.writeFile(after,payload);
      }
    } catch (e) {
      await fs.rm(prior,{force:true});
      if (prior !== after) await fs.rm(after,{force:true});
      throw e;
    }
  }
  async function runRecord(rec, reverse) {
    try {
      await replay(rec, reverse); rec.status = reverse ? 'undone' : 'applied'; delete rec.error;
    } catch (e) {
      rec.error = e.message; await save(rec); throw e;
    }
    await save(rec);
    return view(rec);
  }
  function checkVolumes(rec) {
    if (!mounts) return;
    const letters=new Set([rec.path,rec.to].filter(Boolean).map(rel=>rel.split('/')[0]));
    for (const letter of letters) if (!rec.volumes?.[letter] ||
      rec.volumes[letter]!==mounts.volume(letter).signature) fail('原磁盘不可用或已被替换。','VOLUME_CHANGED');
  }
  async function apply({ id, artifactProject }) {
    return serialized(rootKey, async () => {
      await ensureRoot();
      const proposal = pending.get(validateID(id));
      if (!proposal) {
        const rec = await load(id);
        checkVolumes(rec);
        if (rec.status === 'applied') return view(rec);
        if (rec.status === 'applying') return runRecord(rec, false);
        fail('此提案的确认已失效。', 'UNKNOWN');
      }
      const { rec, original, payload } = proposal;
      if (artifactProject) {
        rec.artifactProject=artifactProject;
        rec.artifactRoot=root;
      }
      checkVolumes(rec);
      const now = await snapshot(rec.path, true);
      if ((now?.hash || null) !== rec.beforeHash || now?.version !== rec.originalVersion || (rec.to && (await resolve(rec.to, { mayMiss: true })).stat)) {
        fail('文件自预览后已改变，请重新生成提案。', 'CONFLICT');
      }
      await savePayloads(rec,original,payload);
      rec.status = 'applying'; await save(rec);
      pending.delete(id);
      return runRecord(rec, false);
    });
  }
  async function undo({ id }) {
    return serialized(rootKey, async () => {
      await ensureRoot();
      const rec = await load(id);
      checkVolumes(rec);
      if (rec.status === 'undone') return view(rec);
      if (rec.status !== 'applied' && rec.status !== 'undoing' && rec.status !== 'applying') fail('当前记录无法撤销。');
      rec.status = 'undoing'; await save(rec);
      return runRecord(rec, true);
    });
  }
  async function history() {
    await ensureRoot();
    const all = await records();
    return all.sort((a,b) => b.time.localeCompare(a.time)).map(view);
  }
  async function resolveArtifact({id,projectId,journal}) {
    await ensureRoot();
    if (journal!==rootKey) fail('原文件夹已移动或被替换。','SCOPE');
    const record=await readArtifactRecord(stateDir,rootKey,id,projectId);
    const target=record.to || record.path;
    if (mounts) {
      const letter=target.split('/')[0];
      if (record.volumes?.[letter]!==mounts.volume(letter).signature) fail('保存文件的磁盘已被替换。','VOLUME_CHANGED');
    }
    const entry=await resolve(target,{mayMiss:true});
    if (!entry.stat?.isFile()) fail('文件已移动或删除，请检查原保存位置。','ENOENT');
    return entry.file;
  }
  return {
    list, search, read, prepare: (args,researchScripts) => make(args,undefined,researchScripts), prepareExport: args => make({ ...args, kind: 'export' }, args.bytes),
    apply, undo, history, resolveArtifact, journal:rootKey, discard: ({ id }) => pending.delete(validateID(id)),
    revoke: () => { active = false; pending.clear(); },
  };
}
module.exports = { createFileService, readArtifactRecord, validateRelativeFilePath: guardPath };
