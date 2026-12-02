import { doiValue, readText } from '../server/literature-providers.mjs';
import network from './browser-network.cjs';
import files from './files.cjs';

const metadataLimit = 1024 * 1024;
const datasetLimit = 8 * 1024 * 1024;
const sensitiveQuery = /^(?:token|api[_-]?key|password|secret|signature|x-amz-.+|access_token)$/i;
const tableExtension = /\.(csv|tsv)$/i;
const headers = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' };
const reject = (status,error) => Response.json({error},{status,headers});

function publicFileUrl(policy,value) {
  const url = policy.url(value);
  if (url.protocol !== 'https:' || [...url.searchParams.keys()].some(key => sensitiveQuery.test(key))) {
    throw Error('数据地址不是公开 HTTPS 链接。');
  }
  url.hash = '';
  return url;
}

function tableName(name) {
  if (typeof name !== 'string' || name.length > 180 || /[\\/]/.test(name) || !tableExtension.test(name)) return '';
  try { return files.validateRelativeFilePath(name); }
  catch { return ''; }
}

function directFiles(meta,policy) {
  return Array.isArray(meta.contentUrl) ? meta.contentUrl.slice(0,32).flatMap(value => {
    try {
      const url = publicFileUrl(policy,value);
      const name = tableName(decodeURIComponent(url.pathname.split('/').at(-1)));
      return name ? [{ name, url:url.href }] : [];
    } catch { return []; }
  }) : [];
}

function zenodoFiles(record,id,doi,policy) {
  const explicitlyPublic = record.access?.record === 'public' && record.access?.files === 'public';
  const legacyOpen = !record.access && record.metadata?.access_right === 'open';
  if (String(record.id) !== id || doiValue(record.doi || record.metadata?.doi)?.toLowerCase() !== doi ||
    record.is_published === false || !(explicitlyPublic || legacyOpen) || !Array.isArray(record.files)) return [];
  const recordPrefix = '/api/records/' + id + '/files/';
  return record.files.slice(0,64).flatMap(file => {
    const name = tableName(file?.key);
    if (!name || Number(file.size) > datasetLimit) return [];
    try {
      const url = publicFileUrl(policy,file.links?.content || file.links?.self);
      if (url.origin !== 'https://zenodo.org' ||
        !(url.pathname.startsWith(recordPrefix) || url.pathname.startsWith('/records/' + id + '/files/'))) return [];
      return [{ name, url:url.href }];
    } catch { return []; }
  });
}

function looksLikeTable(bytes,contentType) {
  if (!bytes?.length || bytes.byteLength > datasetLimit ||
    /(?:html|xml|json)/i.test(contentType || '')) return false;
  try {
    const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    return !text.includes('\0') && !/^\s*(?:<!|<html|<\?xml)/i.test(text) && /\S[^\S\r\n]*\r?\n[\s\S]*\S/.test(text);
  } catch { return false; }
}

export function createThesisDatasetFileHandler({ fetchFile = network.fetchDocument, policy = network.createPolicy() } = {}) {
  const fetch = (url,signal,maxBytes,origin = '') => fetchFile({
    destination(value) {
      const target = publicFileUrl(policy,value);
      if (origin && target.origin !== origin) throw Error('数据仓储元数据来源发生变化。');
      return policy.destination(target.href);
    }
  },url,{
    signal,cookiesFor:async () => '',maxBytes
  });
  const metadata = async (url,signal) => {
    const result = await fetch(url,signal,metadataLimit,new URL(url).origin);
    return JSON.parse(new TextDecoder().decode(result.bytes));
  };
  return async request => {
    if (request.method !== 'POST') return reject(405,'请使用 POST 请求。');
    let doi;
    try {
      const input = JSON.parse(await readText(request.body,1024,request.signal));
      doi = doiValue(input?.doi)?.toLowerCase();
      if (!doi || doi.split('/').some(part => !part || part === '.' || part === '..')) throw Error('DOI 无效。');
    } catch { return reject(400,'请选择带有效 DOI 的公开实验数据集。'); }
    const signal = AbortSignal.any([request.signal,AbortSignal.timeout(24000)]);
    try {
      const encoded = doi.split('/').map(encodeURIComponent).join('/');
      const {data} = await metadata('https://api.datacite.org/dois/' + encoded,signal);
      const meta = data?.attributes;
      if (doiValue(meta?.doi)?.toLowerCase() !== doi || meta.types?.resourceTypeGeneral !== 'Dataset') {
        return reject(404,'该 DOI 没有对应的公开数据集元数据。');
      }
      let candidates = directFiles(meta,policy);
      let license = Array.isArray(meta.rightsList) ? meta.rightsList.find(right => right?.rightsUri || right?.rightsIdentifier) : null;
      license = license?.rightsUri || license?.rightsIdentifier;
      const zenodo = /^10\.5281\/zenodo\.(\d+)$/.exec(doi);
      if (!candidates.length && zenodo) {
        const record = await metadata('https://zenodo.org/api/records/' + zenodo[1],signal);
        candidates = zenodoFiles(record,zenodo[1],doi,policy);
        license ||= record.metadata?.license?.id;
      }
      for (const {name,url} of candidates.slice(0,3)) {
        try {
          const deadline = AbortSignal.any([signal,AbortSignal.timeout(8500)]);
          const result = await fetch(url,deadline,datasetLimit);
          const finalUrl = publicFileUrl(policy,result.url);
          if (!looksLikeTable(result.bytes,result.headers?.['content-type'])) continue;
          return new Response(new Uint8Array(result.bytes),{ headers:{
            ...headers, 'Content-Type':'application/octet-stream',
            'X-Yanji-Dataset-Filename':encodeURIComponent(name),
            'X-Yanji-Dataset-URL':encodeURIComponent(finalUrl.href),
            ...(typeof license === 'string' && license.trim() && {'X-Yanji-Dataset-License':encodeURIComponent(license.trim().slice(0,500))})
          } });
        } catch { signal.throwIfAborted(); }
      }
      return reject(404,'数据仓储未提供可直接读取的公开 CSV 或 TSV 文件。');
    } catch {
      return signal.aborted ? reject(499,'公开数据文件读取已停止或超时。') : reject(502,'未能读取公开数据仓储。');
    }
  };
}
