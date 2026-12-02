'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createFileService, validateRelativeFilePath } = require('./files.cjs');

const run = promisify(execFile);
const win = path.win32;
const localTypes = new Set([2, 3, 5, 6]);
const inventoryQuery = "$ErrorActionPreference='Stop'; " +
  'Get-CimInstance -ClassName Win32_LogicalDisk -Property DeviceID,DriveType,VolumeSerialNumber ' +
  '| Select-Object DeviceID,DriveType,VolumeSerialNumber | ConvertTo-Json -Compress';

function unavailable(message) {
  throw Object.assign(new Error(message), { code: 'SCOPE' });
}

// The executable, command and arguments are fixed. A file request cannot supply any of them.
async function windowsDiskInventory() {
  if (process.platform !== 'win32') unavailable('本机磁盘访问需要 Windows。');
  const powershell = win.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', inventoryQuery],
    { windowsHide: true, timeout: 10000, maxBuffer: 32768 });
  const json = stdout.replace(/^\uFEFF/, '').trim();
  return json ? [].concat(JSON.parse(json)) : [];
}

async function volumeMap(rows) {
  const volumes = new Map();
  for (const row of rows) {
    if (!localTypes.has(row.DriveType) || !/^[A-Z]:$/i.test(row.DeviceID) ||
      !/^[0-9A-F]{1,16}$/i.test(row.VolumeSerialNumber || '')) continue;
    const letter = row.DeviceID[0].toUpperCase();
    const root = letter + ':\\';
    try {
      const [canonical, stat] = await Promise.all([fs.realpath(root), fs.lstat(root, { bigint: true })]);
      if (win.normalize(canonical).toUpperCase() !== root || !stat.isDirectory() || stat.isSymbolicLink()) continue;
      const rootStamp = [stat.dev, stat.ino, stat.birthtimeNs].join(':');
      volumes.set(letter, { root, rootStamp, signature: row.VolumeSerialNumber.toUpperCase() + ':' + rootStamp });
    } catch (err) {
      if (!['ENOENT','EACCES','EPERM','EBUSY','ENODEV','EIO','UNKNOWN'].includes(err.code)) throw err;
    }
  }
  return volumes;
}

function absolutePath(input, base) {
  if (typeof input !== 'string' || input.length > 2048) unavailable('请输入本机磁盘上的文件路径。');
  const value = input.replaceAll('\\', '/');
  // A leading slash, a drive-relative name (D:notes), UNC and device paths have no local-file meaning here.
  const absolute = /^[a-z]:\//i.test(value);
  if (value.startsWith('/') || (!absolute && /^[a-z]:/i.test(value))) unavailable('仅支持本机磁盘上的绝对路径或普通相对路径。');
  let tail = absolute ? value.slice(3) : value;
  if (tail.endsWith('/')) tail = tail.slice(0,-1);
  const parts = tail ? tail.split('/') : [];
  for (const part of parts) {
    if (part !== '.' && part !== '..') validateRelativeFilePath(part);
  }
  const resolved = win.resolve(base, value || '.').replaceAll('\\', '/');
  if (!/^[a-z]:\//i.test(resolved)) unavailable('此路径不在本机磁盘。');
  const rest = resolved.slice(3);
  const letter = resolved[0].toUpperCase();
  return rest ? letter + '/' + validateRelativeFilePath(rest) : letter;
}

function publicPath(key) {
  return key[0] + ':/' + key.slice(2);
}

function presentRecord(record) {
  if (!record) return record;
  const out = { ...record, path: publicPath(record.path) };
  if (record.to) {
    out.to = publicPath(record.to);
    out.before = out.path;
    out.after = out.to;
  } else if (record.kind === 'export' && /\.(pdf|docx)$/i.test(record.path)) {
    out.after = out.path + ' · ' + record.size + ' 字节';
  }
  return out;
}

async function createComputerFileService({ baseDir = os.homedir(), stateDir, protectedPaths = [],
  enumerateDisks = windowsDiskInventory }) {
  if (process.platform !== 'win32') unavailable('本机磁盘访问需要 Windows。');
  if (!/^[a-z]:[/\\]/i.test(baseDir) || !/^[a-z]:[/\\]/i.test(stateDir || '')) unavailable('工作目录与日志必须位于本机磁盘。');
  const context = new AsyncLocalStorage();
  let active = true;
  let inFlight;
  function checkActive() {
    if (!active) unavailable('完全访问授权已撤销。');
  }
  async function withVolumes(fn) {
    checkActive();
    // Concurrent calls may share an inventory probe. Every later call gets fresh drive identities.
    if (!inFlight) inFlight = Promise.resolve().then(enumerateDisks).then(volumeMap).finally(() => { inFlight = null; });
    return inFlight.then(volumes => {
      checkActive();
      return context.run(volumes, () => fn(volumes));
    });
  }
  const mounts = { volume(letter) {
    const entry = context.getStore()?.get(letter);
    if (!entry) unavailable('此磁盘未连接、属于网络位置或不在本机可用磁盘中。');
    return entry;
  }};
  const service = await createFileService({root: win.parse(stateDir).root, stateDir, protectedPaths, mounts});
  const key = input => absolutePath(input, baseDir);
  const entryView = entry => ({ ...entry, path: publicPath(entry.path) });
  const drivePaths = volumes => [...volumes.keys()].sort().map(publicPath);
  function driveList(volumes) {
    const drives = drivePaths(volumes);
    return { path: '/', drives,
      entries: drives.map(p => ({ name: p.slice(0,2), path: p, type: 'directory', size: 0 })), truncated: false };
  }
  return {
    journal:service.journal,
    resolveArtifact: args => withVolumes(() => service.resolveArtifact(args)),
    drives: () => withVolumes(driveList),
    list: (args = {}) => withVolumes(async volumes => {
      if (args.path === '/') return driveList(volumes);
      const page = await service.list({ path: key(args.path ?? '') });
      return { ...page, path: publicPath(page.path), entries: page.entries.map(entryView), drives: drivePaths(volumes) };
    }),
    search: args => withVolumes(async () => {
      const page = await service.search({ ...args, path: key(args.path ?? '') });
      return { ...page, matches: page.matches.map(entryView) };
    }),
    read: (args,researchScripts) => withVolumes(async () => entryView(await service.read({ path: key(args.path) },researchScripts))),
    prepare: (args,researchScripts) => withVolumes(async () => {
      const mapped = { ...args, path: key(args.path) };
      if (['copy','move','rename'].includes(args.kind)) mapped.to = key(args.to);
      return presentRecord(await service.prepare(mapped,researchScripts));
    }),
    prepareExport: args => withVolumes(async () => presentRecord(await service.prepareExport({ ...args, path: key(args.path) }))),
    apply: args => withVolumes(async () => presentRecord(await service.apply(args))),
    undo: args => withVolumes(async () => presentRecord(await service.undo(args))),
    history: async () => (await service.history()).map(presentRecord),
    discard: args => service.discard(args),
    revoke() { active = false; service.revoke(); },
  };
}

module.exports = { createComputerFileService };
