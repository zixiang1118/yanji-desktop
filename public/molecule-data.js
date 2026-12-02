// PubChem PUG REST: https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest
// This module reads existing coordinates; it never invents or optimizes a conformation.
import { hasChineseName, resolveChineseMolecule, MoleculeNameError } from './molecule-names.js';
export const MAX_SDF_BYTES = 256 * 1024;
export const MAX_MOLECULE_ATOMS = 999;
const MAX_BONDS = 999;
const API = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';
const ELEMENTS = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(' '));
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;
export const MOLECULE_ELEMENTS = Object.freeze([...ELEMENTS]);
const bytes = value => new TextEncoder().encode(value).byteLength;
const cleanTitle = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
const cidValue = value => {
  const text = String(value ?? '').trim();
  if (!/^[1-9]\d{0,11}$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
};
export class MoleculeDataError extends Error {
  constructor(message, code = 'INVALID_STRUCTURE', extra = {}) { super(message); this.name = 'MoleculeDataError'; this.code = code; Object.assign(this, extra); }
}
const reject = (message, code, extra) => { throw new MoleculeDataError(message, code, extra); };
const abortError = () => new DOMException('分子结构加载已取消。', 'AbortError');
function cancelled(signal) { if (signal?.aborted) throw abortError(); }

function fieldInteger(line, start, end, label) {
  const field = line.slice(start, end).trim();
  if (!/^\d+$/.test(field)) reject(label + '无效，请使用完整的 V2000 结构文件。');
  return Number(field);
}
function coordinate(line, start) {
  const value = line.slice(start, start + 10).trim();
  if (!NUMBER.test(value)) reject('结构文件包含无效原子坐标。');
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > 10000) reject('原子坐标超出可显示范围。');
  return number;
}

/** Validate one existing 3D MOL/SDF V2000 record without rewriting its science data. */
export function parseMoleculeSdf(sdf, metadata = {}) {
  if (typeof sdf !== 'string' || !sdf.trim()) reject('结构文件为空，请选择含三维坐标的 MOL 或 SDF 文件。');
  if (bytes(sdf) > MAX_SDF_BYTES) reject('结构文件超过 256 KB，请选择较小的单分子文件。', 'TOO_LARGE');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(sdf)) reject('结构文件包含无法读取的控制字符。');
  const source = metadata.source === undefined ? 'file' : metadata.source;
  if (!['file', 'pubchem', 'edited'].includes(source)) reject('分子结构来源无效。');
  const cid = source === 'pubchem' ? cidValue(metadata.cid) : null;
  if (source === 'pubchem' && !cid) reject('PubChem 结构缺少有效 CID，无法确认来源。');
  // Ignore a BOM for parsing only; the original input is retained for export.
  const text = sdf.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records = text.split(/^\$\$\$\$[ \t]*$/m);
  if (records.length > 2 || records.length === 2 && records[1].trim()) reject('文件包含多个分子。请导出其中一个分子后再导入。', 'MULTIPLE_MOLECULES');
  const lines = records[0].split('\n');
  const recordCid = /^>[^\n]*<PUBCHEM_COMPOUND_CID>[^\n]*\n\s*(\d+)\s*$/m.exec(records[0])?.[1];
  if (source === 'pubchem' && recordCid && cidValue(recordCid) !== cid) reject('结构记录中的 CID 与所选分子不一致。', 'CID_MISMATCH');
  if (lines.length < 5) reject('结构文件不完整，请使用含三维坐标的 MOL 或 SDF 文件。');
  if (/V3000/.test(lines[3])) reject('暂不支持 V3000，请将单个分子另存为 V2000 的三维 MOL/SDF 文件。', 'UNSUPPORTED_FORMAT');
  if (!/V2000\s*$/.test(lines[3])) reject('暂只支持 V2000 格式的 MOL/SDF 结构文件。', 'UNSUPPORTED_FORMAT');
  const atomCount = fieldInteger(lines[3], 0, 3, '原子数量');
  const bondCount = fieldInteger(lines[3], 3, 6, '化学键数量');
  if (!atomCount || atomCount > MAX_MOLECULE_ATOMS || bondCount > MAX_BONDS) reject('请选择含 1–999 个原子、最多 999 条键的单分子结构。', 'TOO_LARGE');
  const endOfBonds = 4 + atomCount + bondCount;
  if (lines.length <= endOfBonds || !lines.slice(endOfBonds).some(line => /^M  END\s*$/.test(line))) reject('原子、化学键或结束标记缺失，结构文件不完整。');
  const atoms = [], occupied = new Set();
  for (let i = 0; i < atomCount; i++) {
    const line = lines[4 + i];
    if (line.length < 34) reject('原子记录不完整。');
    const x = coordinate(line, 0), y = coordinate(line, 10), z = coordinate(line, 20), element = line.slice(31, 34).trim();
    if (!ELEMENTS.has(element)) reject('结构包含未知元素或查询占位原子，暂不能作为具体分子显示。');
    const location = [x, y, z].join(',');
    if (occupied.has(location)) reject('多个原子使用完全相同的坐标，无法确认有效的三维结构。', 'INVALID_COORDINATES');
    occupied.add(location); atoms.push({ x, y, z, element });
  }
  const header = lines[1];
  const declared2D = /2D\b/i.test(header), declared3D = /3D\b/i.test(header);
  const zValues = atoms.map(atom => atom.z);
  if (declared2D || !declared3D && Math.max(...zValues) - Math.min(...zValues) < 1e-7) reject('该文件没有可确认的三维坐标。请导入标记为 3D 的结构文件；这里不会把二维图自动当作三维构象。', 'NOT_3D');
  const bonds = [], pairs = new Set();
  for (let i = 0; i < bondCount; i++) {
    const line = lines[4 + atomCount + i];
    const from = fieldInteger(line, 0, 3, '化学键原子编号') - 1, to = fieldInteger(line, 3, 6, '化学键原子编号') - 1, order = fieldInteger(line, 6, 9, '化学键类型');
    if (from < 0 || to < 0 || from >= atomCount || to >= atomCount || from === to) reject('化学键指向不存在或重复的原子。');
    if (![1, 2, 3, 4].includes(order)) reject('结构包含不确定的查询键，暂只支持单键、双键、三键和芳香键。');
    const pair = [Math.min(from, to), Math.max(from, to)].join(':');
    if (pairs.has(pair)) reject('同一对原子出现重复的化学键。');
    pairs.add(pair); bonds.push({ from, to, order });
  }
  let editLog;
  if (source === 'edited' && metadata.editLog !== undefined) {
    if (!Array.isArray(metadata.editLog) || metadata.editLog.length > 50) reject('分子编辑记录无效。');
    editLog = metadata.editLog.map(item => {
      if (!item || !Number.isInteger(item.atomIndex) || item.atomIndex < 0 || item.atomIndex >= atomCount || !ELEMENTS.has(item.from) || !ELEMENTS.has(item.to)) reject('分子编辑记录包含无效原子。');
      return { atomIndex:item.atomIndex, from:item.from, to:item.to };
    });
  }
  // Provenance from imports/backups is untrusted. Never retain an arbitrary URL.
  return { sdf, title: cleanTitle(metadata.title) || cleanTitle(lines[0]) || (cid ? 'PubChem CID ' + cid : '导入的分子'), atoms, bonds, atomCount, bondCount, source,
    ...(cid ? { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid } : {}), ...(editLog ? { editLog } : {}) };
}

function withSignal(promise, signal) {
  cancelled(signal);
  return new Promise((resolve, rejectPromise) => {
    const abort = () => rejectPromise(abortError());
    signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(resolve, rejectPromise).finally(() => signal?.removeEventListener('abort', abort));
  });
}
async function readBoundedText(response, signal) {
  if (Number(response.headers.get('content-length')) > MAX_SDF_BYTES) {
    await response.body?.cancel().catch(() => {});
    reject('数据库返回的结构超过 256 KB。', 'TOO_LARGE');
  }
  if (!response.body?.getReader) {
    const text = await withSignal(response.text(), signal);
    if (bytes(text) > MAX_SDF_BYTES) reject('数据库返回的结构超过 256 KB。', 'TOO_LARGE');
    return text;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let total = 0, text = '';
  const abort = () => { reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    while (true) {
      cancelled(signal);
      const chunk = await withSignal(reader.read(), signal);
      cancelled(signal);
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > MAX_SDF_BYTES) { await reader.cancel(); reject('数据库返回的结构超过 256 KB。', 'TOO_LARGE'); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally { signal?.removeEventListener('abort', abort); reader.releaseLock(); }
}

/** Load a deposited PubChem 3D record by a complete name or a single CID. */
export async function fetchPubChem3D(query, { signal, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  cancelled(signal);
  if (typeof query !== 'string' && typeof query !== 'number') reject('请输入分子名称或 PubChem CID。', 'INVALID_QUERY');
  const value = String(query).trim();
  if (!value || value.length > 200 || /[\u0000-\u001f\u007f]|https?:\/\/|@|\bBearer\b|\bsk-[a-z0-9_-]{12,}/i.test(value)) reject('请输入单个分子的名称或 PubChem CID，不要粘贴网址、密钥或文档内容。', 'INVALID_QUERY');
  const explicitCid = /^(?:PubChem\s*)?CID\s*[:：]?\s*(.*)$/i.exec(value);
  let cid = cidValue(explicitCid ? explicitCid[1] : value), resolvedName;
  if (explicitCid && !cid || /^\d+$/.test(value) && !cid) reject('PubChem CID 需为有效的正整数。', 'INVALID_QUERY');
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, Math.min(45000, Number(timeoutMs) || 20000)));
  async function request(path, stage) {
    cancelled(controller.signal);
    // Every path is composed locally; callers cannot supply an upstream URL.
    const response = await withSignal(fetchImpl(API + path, { method: 'GET', headers: { Accept: stage === 'name' ? 'application/json' : 'chemical/x-mdl-sdfile' }, credentials: 'omit', redirect: 'error', signal: controller.signal }), controller.signal);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 404) reject(stage === 'name' ? '未找到这个名称对应的分子，请改用英文名称或 PubChem CID。' : 'PubChem 未返回该 CID 的三维构象。可导入你已有的三维 MOL/SDF 文件。', stage === 'name' ? 'NOT_FOUND' : 'NO_3D');
      if ([429, 503].includes(response.status)) reject('PubChem 当前繁忙或正在限流，请稍后再试。', 'RATE_LIMITED', { retryAfter: Math.min(120, Math.max(1, Number(response.headers.get('retry-after')) || 5)) });
      reject('PubChem 暂时无法提供分子结构，请稍后再试。', 'UPSTREAM_ERROR');
    }
    return readBoundedText(response, controller.signal);
  }
  try {
    if (!cid && hasChineseName(value)) {
      resolvedName = await resolveChineseMolecule(value, { signal: controller.signal, fetchImpl, timeoutMs });
      cid = cidValue(resolvedName.cid);
      if (!cid) reject('中文名称未能对应到有效的分子编号，请补充完整名称或使用 CID。', 'INVALID_RESPONSE');
    }
    if (!cid) {
      const json = await request('/compound/name/' + encodeURIComponent(value) + '/cids/JSON?name_type=complete', 'name');
      let payload; try { payload = JSON.parse(json); } catch { reject('PubChem 返回了无法读取的分子编号。', 'INVALID_RESPONSE'); }
      const raw = payload?.IdentifierList?.CID;
      if (!Array.isArray(raw) || !raw.length || raw.some(item => !cidValue(item))) reject('PubChem 未返回有效的分子编号，请改用明确的 CID。', 'INVALID_RESPONSE');
      const ids = [...new Set(raw.map(cidValue))];
      if (ids.length !== 1) reject('该名称对应多个分子，请在 PubChem 确认目标后输入具体 CID。', 'AMBIGUOUS_NAME');
      cid = ids[0];
    }
    const sdf = await request('/compound/cid/' + cid + '/record/SDF?record_type=3d', 'structure');
    cancelled(controller.signal);
    return parseMoleculeSdf(sdf, { title: resolvedName?.title || (explicitCid || /^\d+$/.test(value) ? 'PubChem CID ' + cid : value), source: 'pubchem', cid });
  } catch (error) {
    cancelled(signal);
    if (timedOut) throw new MoleculeDataError('分子查询响应超时，请稍后重试或导入本地结构文件。', 'TIMEOUT');
    if (error instanceof MoleculeDataError || error instanceof MoleculeNameError || error?.name === 'AbortError') throw error;
    throw new MoleculeDataError('无法连接 PubChem，请检查网络，或导入本地 MOL/SDF 文件。', 'NETWORK_ERROR');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
