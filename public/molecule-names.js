// Chinese aliases identify compounds; molecular coordinates still come from PubChem.
// P662: https://www.wikidata.org/wiki/Property:P662
// Search API: https://www.wikidata.org/w/api.php?action=help&modules=wbsearchentities
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_CANDIDATES = 6;
const LANGUAGES = ['zh', 'zh-hans', 'zh-hant', 'en'];
const normalize = value => String(value).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const text = (value, max = 180) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const validCid = value => typeof value === 'string' && /^[1-9]\d{0,11}$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const validEntity = value => typeof value === 'string' && /^Q[1-9]\d{0,11}$/.test(value);
const abortError = () => new DOMException('中文分子名称查询已取消。', 'AbortError');
const checkAbort = signal => { if (signal?.aborted) throw abortError(); };

// Exact aliases only. Keep stereochemical prefixes, salts and mixtures distinct.
// Each CID links to its primary compound record; values are not model-generated.
// Verified P662 sources: Q60235, Q18216, Q153, Q2270, Q49546, Q47512,
// Q14982, Q37129, Q48318 (https://www.wikidata.org/wiki/<ID>).
const COMMON_NAMES = [
  [2519, '咖啡因', ['咖啡因', '咖啡碱', '咖啡鹼']],
  [2244, '阿司匹林', ['阿司匹林', '阿斯匹林', '阿司匹靈', '阿斯匹靈', '乙酰水杨酸', '乙醯水楊酸']],
  [702, '乙醇', ['乙醇', '酒精']],
  [241, '苯', ['苯']],
  [180, '丙酮', ['丙酮']],
  [176, '乙酸', ['乙酸', '醋酸']],
  [887, '甲醇', ['甲醇']],
  [297, '甲烷', ['甲烷']],
  [1176, '尿素', ['尿素']],
  [5793, 'D-葡萄糖', ['D-葡萄糖']],
  [2724488, 'L-葡萄糖', ['L-葡萄糖']],
];
const aliases = new Map(COMMON_NAMES.flatMap(([cid, title, names]) => names.map(name => [normalize(name), { cid, title }])));
// These everyday names do not specify a stereoisomer. Even a single database
// match must be shown for review instead of silently selecting D/L or an anomer.
// https://pubchem.ncbi.nlm.nih.gov/compound/5793
// https://pubchem.ncbi.nlm.nih.gov/compound/2724488
const GLUCOSE_CHOICES = [
  { cid: 5793, title: 'D-葡萄糖', englishName: 'D-Glucose', formula: 'C6H12O6', description: 'D 型；环状结构的 α / β 异头构型需另行指定。' },
  { cid: 2724488, title: 'L-葡萄糖', englishName: 'L-Glucose', formula: 'C6H12O6', description: 'L 型；环状结构的 α / β 异头构型需另行指定。' },
];

export class MoleculeNameError extends Error {
  constructor(message, code, extra = {}) { super(message); this.name = 'MoleculeNameError'; this.code = code; Object.assign(this, extra); }
}
export function hasChineseName(query) { return typeof query === 'string' && /\p{Script=Han}/u.test(query); }

function withSignal(promise, signal) {
  checkAbort(signal);
  return new Promise((resolve, reject) => {
    const abort = () => reject(abortError());
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function boundedJSON(response, signal) {
  const tooLarge = () => { throw new MoleculeNameError('中文名称服务返回的数据过大，请改用更具体的名称或 PubChem 编号。', 'INVALID_NAME_RESPONSE'); };
  if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    response.body?.cancel().catch(() => {}); tooLarge();
  }
  let body = '';
  if (!response.body?.getReader) {
    body = await withSignal(response.text(), signal);
    if (new TextEncoder().encode(body).byteLength > MAX_RESPONSE_BYTES) tooLarge();
  } else {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let size = 0;
    const abort = () => { reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      while (true) {
        const chunk = await withSignal(reader.read(), signal);
        checkAbort(signal);
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > MAX_RESPONSE_BYTES) { reader.cancel().catch(() => {}); tooLarge(); }
        body += decoder.decode(chunk.value, { stream: true });
      }
      body += decoder.decode();
    } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
  }
  try { return JSON.parse(body); }
  catch { throw new MoleculeNameError('中文名称服务返回了无法读取的数据，请稍后重试。', 'INVALID_NAME_RESPONSE'); }
}

function valueClaims(entity, property) {
  const statements = entity?.claims?.[property];
  if (!Array.isArray(statements)) return [];
  return statements.filter(statement => statement?.rank !== 'deprecated' && statement?.mainsnak?.snaktype === 'value')
    .map(statement => statement.mainsnak.datavalue?.value);
}
function languageText(values, max = 180) {
  for (const language of LANGUAGES) { const value = text(values?.[language]?.value, max); if (value) return value; }
  return '';
}

/** Resolve one Chinese name to a CID or offer explicitly selectable candidates. */
export async function resolveChineseMolecule(query, { signal, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  checkAbort(signal);
  if (!hasChineseName(query) || query.length > 200 || /[\u0000-\u001f\u007f]|https?:\/\/|@|\bBearer\b|\bsk-[a-z0-9_-]{12,}/i.test(query)) {
    throw new MoleculeNameError('请输入单个中文分子名称，不要粘贴网址、密钥或文档内容。', 'INVALID_QUERY');
  }
  const wanted = normalize(query), known = aliases.get(wanted);
  if (known) return { ...known };
  if (wanted === '葡萄糖') throw new MoleculeNameError('葡萄糖有不同立体构型，请选择 D 型或 L 型；需要特定 α / β 构型时请输入完整名称或 CID。', 'AMBIGUOUS_NAME', { candidates: GLUCOSE_CHOICES.map(candidate => ({ ...candidate })) });
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, Math.min(45000, Number(timeoutMs) || 20000)));
  async function request(parameters) {
    checkAbort(controller.signal);
    const url = new URL(WIKIDATA_API);
    url.search = new URLSearchParams({ format: 'json', origin: '*', ...parameters }).toString();
    const response = await withSignal(fetchImpl(url.href, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error', signal: controller.signal }), controller.signal);
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      throw new MoleculeNameError('中文名称查询服务暂时不可用，请稍后重试，或使用英文名称 / PubChem 编号。', 'NAME_LOOKUP_UNAVAILABLE');
    }
    const payload = await boundedJSON(response, controller.signal);
    if (payload?.error) throw new MoleculeNameError('中文名称查询服务暂时不可用，请稍后重试。', 'NAME_LOOKUP_UNAVAILABLE');
    return payload;
  }
  try {
    const search = await request({ action: 'wbsearchentities', search: query.trim(), language: 'zh', uselang: 'zh', type: 'item', limit: '8' });
    if (!Array.isArray(search?.search)) throw new MoleculeNameError('中文名称服务返回了无效的检索结果。', 'INVALID_NAME_RESPONSE');
    const hits = search.search.filter(hit => validEntity(hit?.id)).slice(0, 8);
    if (!hits.length) throw new MoleculeNameError('暂未识别这个中文名称，请补充分子全名、英文名称或 PubChem 编号。', 'NOT_FOUND');
    const ids = [...new Set(hits.map(hit => hit.id))];
    // Full claims include publication references and may exceed megabytes for a
    // common compound. Fetch small labels first, then only the CID property.
    const payload = await request({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|descriptions', languages: LANGUAGES.join('|') });
    if (!payload?.entities || typeof payload.entities !== 'object' || Array.isArray(payload.entities)) throw new MoleculeNameError('中文名称服务未返回有效的化合物条目。', 'INVALID_NAME_RESPONSE');
    const records = [];
    for (const id of ids) {
      const entity = payload.entities[id];
      if (!entity || entity.id !== id || entity.missing !== undefined) continue;
      const hit = hits.find(item => item.id === id);
      const matchingNames = [hit?.label, hit?.match?.text,
        ...LANGUAGES.flatMap(language => [entity.labels?.[language]?.value, ...(Array.isArray(entity.aliases?.[language]) ? entity.aliases[language].map(alias => alias?.value) : [])])];
      records.push({ id, entity, hit, exact: matchingNames.some(value => typeof value === 'string' && normalize(value) === wanted) });
    }
    async function cidRecords(group) {
      const results = new Array(group.length); let next = 0;
      async function worker() {
        while (next < group.length) {
          const index = next++, record = group[index];
          const properties = await request({ action: 'wbgetclaims', entity: record.id, property: 'P662' });
          if (!properties?.claims || typeof properties.claims !== 'object' || Array.isArray(properties.claims)) throw new MoleculeNameError('中文名称服务未返回有效的分子编号。', 'INVALID_NAME_RESPONSE');
          results[index] = { ...record, cids: new Set(valueClaims(properties, 'P662').map(validCid).filter(Boolean)) };
        }
      }
      await Promise.all(Array.from({ length: Math.min(2, group.length) }, () => worker()));
      return results;
    }
    // Resolve exact names first. Only inspect approximate entities when no exact
    // entry has a usable identifier, and never automatically accept a near match.
    let resolved = await cidRecords(records.filter(record => record.exact));
    if (!resolved.some(record => record.cids.size)) resolved = await cidRecords(records.filter(record => !record.exact));
    const byCid = new Map();
    for (const { id, entity, hit, exact, cids } of resolved) {
      const title = languageText(entity.labels) || text(hit?.label) || id;
      const description = languageText(entity.descriptions, 240);
      const englishName = text(entity.labels?.en?.value);
      if (exact && cids.size > 1) throw new MoleculeNameError('这个中文条目对应多个 PubChem 编号，尚不能确定具体构型。请输入带立体构型的完整名称，或直接输入 CID。', 'AMBIGUOUS_NAME');
      // One label attached to several identifiers cannot explain which isomer
      // each identifier represents. Do not offer identical, misleading choices.
      if (cids.size > 1) continue;
      for (const cid of cids) {
        const candidate = { cid, title, ...(description ? { description } : {}), ...(englishName ? { englishName } : {}), entityId: id };
        const previous = byCid.get(cid);
        if (!previous || exact && !previous.exact) byCid.set(cid, { candidate, exact });
      }
    }
    const matches = [...byCid.values()], exact = matches.filter(match => match.exact);
    if (exact.length === 1 && search['search-continue'] === undefined) return { cid: exact[0].candidate.cid, title: exact[0].candidate.title };
    const choices = (exact.length ? exact : matches).slice(0, MAX_CANDIDATES).map(match => match.candidate);
    if (!choices.length) throw new MoleculeNameError('这个名称暂未找到可核对的 PubChem 编号。请使用更具体的名称、英文名称或 CID。', 'NOT_FOUND');
    throw new MoleculeNameError(exact.length > 1 ? '这个名称对应多个化合物，请选择你要查看的分子。' : '找到以下名称候选，请核对后选择要查看的分子。', 'AMBIGUOUS_NAME', { candidates: choices });
  } catch (error) {
    checkAbort(signal);
    if (timedOut) throw new MoleculeNameError('中文名称查询超时，请重试，或使用英文名称 / PubChem 编号。', 'NAME_LOOKUP_UNAVAILABLE');
    if (error instanceof MoleculeNameError || error?.name === 'AbortError') throw error;
    throw new MoleculeNameError('无法连接中文名称查询服务，请检查网络，或使用英文名称 / PubChem 编号。', 'NAME_LOOKUP_UNAVAILABLE');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort(); }
}
