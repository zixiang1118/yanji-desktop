import {XMLParser, XMLValidator} from 'fast-xml-parser';
import {fetchPmcFigure, pmcReferenceFigures} from './literature-figures.mjs';
import {abortError, array, clean, readText} from './literature-providers.mjs';

export const LITERATURE_PDF_MAX_BYTES = 10 * 1024 * 1024;
const XML_MAX_BYTES = 4 * 1024 * 1024;
const XML_MAX_TEXT = 500_000;
const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v[1-9]\d{0,3})?$/i;
const PMC_ID = /^PMC[1-9]\d{0,9}$/i;
const PMID = /^[1-9]\d{0,9}$/;
const PMC_PUBLIC_DATA = 'https://pmc-oa-opendata.s3.amazonaws.com';
const PMC_METADATA_MAX_BYTES = 32 * 1024;
const PDF_MAGIC = [0x25,0x50,0x44,0x46,0x2d];
const responseHeaders = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};

function unavailable(status, message = '此条记录没有可读取的开放全文。') {
  return Response.json({error:message},{status,headers:responseHeaders});
}

async function boundedPdf(body, signal) {
  const reader = body?.getReader();
  if (!reader) return null;
  const parts = [];
  let length = 0;
  const abort = () => reader.cancel().catch(() => {});
  signal.addEventListener('abort',abort,{once:true});
  try {
    while (true) {
      if (signal.aborted) throw abortError();
      const {done,value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > LITERATURE_PDF_MAX_BYTES) { await reader.cancel(); return null; }
      parts.push(value);
    }
    if (signal.aborted) throw abortError();
  } finally {
    signal.removeEventListener('abort',abort);
    reader.releaseLock();
  }
  const blob = new Blob(parts,{type:'application/pdf'});
  const leading = new Uint8Array(await blob.slice(0,PDF_MAGIC.length).arrayBuffer());
  return PDF_MAGIC.every((byte,index) => leading[index] === byte) ? blob : null;
}

function parseOpenArticle(xml, id) {
  // JATS often includes an external-only DTD. Strip it without resolving it.
  xml = xml.replace(/<!DOCTYPE\s+article\s+(?:PUBLIC\s+"[^"\[\]<>]*"\s+"[^"\[\]<>]*"|SYSTEM\s+"[^"\[\]<>]*")\s*>/i,'');
  if (/<!\s*(?:ENTITY|DOCTYPE)\b/i.test(xml) || XMLValidator.validate(xml) !== true) return '';
  const parser = new XMLParser({preserveOrder:true,ignoreAttributes:false,removeNSPrefix:true,processEntities:false,parseTagValue:false,trimValues:false});
  const document = parser.parse(xml);
  const children = (nodes, tag) => array(nodes).filter(node => Object.hasOwn(node,tag));
  const child = (nodes, tag) => children(nodes,tag)[0]?.[tag] || [];
  const plain = nodes => array(nodes).map(node => Object.entries(node).map(([key,value]) =>
    key === '#text' ? value : key === ':@' ? '' : plain(value)).join('')).join('');
  const article = child(document,'article');
  const metadata = child(child(article,'front'),'article-meta');
  const pmcid = children(metadata,'article-id').filter(node => ['pmc','pmcid'].includes(node[':@']?.['@_pub-id-type']))
    .map(node => clean(plain(node['article-id']),30)).find(Boolean);
  if (!pmcid || `PMC${pmcid.replace(/^PMC/i,'')}` !== id) return '';
  const parts = [];
  const append = (nodes, depth = 0) => {
    for (const node of nodes) {
      if (depth > 40) break;
      const paragraph = node.p || node.title || node['disp-quote'] || node['table-wrap-foot'];
      if (node.tr) {
        const cells = node.tr.flatMap(cell => cell.td || cell.th ? [clean(plain(cell.td || cell.th),XML_MAX_BYTES)] : []);
        if (cells.some(Boolean)) parts.push(cells.join(' | '));
      } else if (paragraph) {
        const value = clean(plain(paragraph),XML_MAX_BYTES);
        if (value) parts.push(value);
      } else {
        for (const tag of ['sec','list','list-item','boxed-text','fig','caption','table-wrap','table','thead','tbody','tfoot','supplementary-material']) {
          if (node[tag]) append(node[tag],depth + 1);
        }
      }
    }
  };
  append(child(article,'body'));
  const body = parts.join('\n\n');
  return body && {text:body.slice(0,XML_MAX_TEXT), ...(body.length > XML_MAX_TEXT && {truncated:true}), ...pmcReferenceFigures(article,metadata,id)};
}

async function getPmcMetadata(fetchPublicData, url, type, signal) {
  const response = await fetchPublicData(url, type);
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const accepted = contentType.includes(type) || type === 'json' && /^(?:binary|application)\/octet-stream\b/.test(contentType);
  if (!response.ok || !accepted ||
      Number(response.headers.get('content-length')) > PMC_METADATA_MAX_BYTES) {
    await response.body?.cancel();
    return '';
  }
  return readText(response.body,PMC_METADATA_MAX_BYTES,signal);
}

async function verifyPmcVersion(version, id, pmid, fetchPublicData, signal, format) {
  try {
    const json = await getPmcMetadata(fetchPublicData,`${PMC_PUBLIC_DATA}/metadata/${version}.json`,'json',signal);
    const metadata = JSON.parse(json);
    if (metadata?.pmcid !== id || (format === 'pdf' && String(metadata.pmid) !== pmid) ||
        Number(metadata.version) !== Number(version.split('.').at(-1)) ||
        metadata.is_pmc_openaccess !== true || (format === 'pdf' && metadata.is_manuscript !== false) ||
        metadata.is_retracted !== false || metadata.is_historical_ocr !== false) return '';
    const key = `${version}/${version}.${format}`;
    const registered = metadata[format + '_url'];
    if (typeof registered !== 'string' || registered.split('?')[0] !== 's3://pmc-oa-opendata/' + key) return '';
    return `${PMC_PUBLIC_DATA}/${key}`;
  } catch { return ''; }
}

async function findPmcOpenFile(id, pmid, fetchPublicData, signal, format) {
  // Most PMC articles have one version. Verify its metadata before downloading
  // and check additional versions when the first deposit is unsuitable.
  // https://pmc.ncbi.nlm.nih.gov/tools/pmcaws/
  const first = id + '.1';
  const primary = await verifyPmcVersion(first,id,pmid,fetchPublicData,signal,format);
  if (primary || signal.aborted) return primary;
  const listing = new URL(PMC_PUBLIC_DATA);
  listing.search = new URLSearchParams({'list-type':'2',prefix:id + '.',delimiter:'/','max-keys':'8'});
  const xml = await getPmcMetadata(fetchPublicData,listing.href,'xml',signal);
  if (!xml || /<!\s*(?:ENTITY|DOCTYPE)\b/i.test(xml) || XMLValidator.validate(xml) !== true) return '';
  const parsed = new XMLParser({processEntities:false}).parse(xml)?.ListBucketResult;
  if (parsed?.Prefix !== id + '.' || parsed.IsTruncated === true) return '';
  const versionPrefix = new RegExp('^' + id + '\\.[1-9]\\d{0,3}/$');
  const versions = array(parsed.CommonPrefixes).map(entry => entry?.Prefix)
    .filter(prefix => typeof prefix === 'string' && versionPrefix.test(prefix))
    .map(prefix => prefix.slice(0,-1))
    .filter(version => version !== first)
    .sort((a,b) => Number(b.split('.').at(-1)) - Number(a.split('.').at(-1))).slice(0,4);
  const candidates = await Promise.all(versions.map(version => verifyPmcVersion(version,id,pmid,fetchPublicData,signal,format)));
  return candidates.find(Boolean) || '';
}

export function createLiteratureFulltextHandler({fetchImpl = globalThis.fetch, timeoutMs = 25_000} = {}) {
  return async function fulltext(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    if ((origin && origin !== url.origin) || request.headers.get('sec-fetch-site') === 'cross-site') return unavailable(403);
    if (request.method !== 'GET') return unavailable(405);
    const provider = url.searchParams.get('provider');
    const id = url.searchParams.get('id') || '';
    const arxiv = provider === 'arxiv' && ARXIV_ID.test(id) && id.length <= 80;
    const pmc = provider === 'pmc' && PMC_ID.test(id);
    const format = url.searchParams.get('format');
    const pmid = url.searchParams.get('pmid') || '';
    const pmcPdf = pmc && format === 'pdf' && PMID.test(pmid);
    const pmcFigure = pmc && format === 'figure';
    if ((!arxiv && !pmc) || (format !== null && !pmcPdf && !pmcFigure)) return unavailable(400,'开放全文编号无效。');
    const pdf = arxiv || pmcPdf;
    const canonicalPmcId = pmc ? id.toUpperCase() : '';
    const controller = new AbortController();
    const cancel = () => controller.abort();
    request.signal.addEventListener('abort',cancel,{once:true});
    if (request.signal.aborted) cancel();
    const timer = setTimeout(cancel,timeoutMs);
    try {
      if (controller.signal.aborted) throw abortError();
      if (pmcFigure) return await fetchPmcFigure(canonicalPmcId,url.searchParams.get('file'),fetchImpl,controller.signal,url.searchParams.get('version')) || unavailable(404,'此图的原文件不可用。');
      const fetchPublicData = (href,accept,signal = controller.signal) => fetchImpl(href,{method:'GET',redirect:'manual',signal,
        headers:{Accept:accept.includes('/') ? accept : 'application/' + accept,'User-Agent':'YanjiResearch/1.0'}});
      if (pmc && !pdf) {
        const readArticle = async (href,signal,fromArchive) => {
          const response = await fetchPublicData(href,'xml',signal);
          const contentType = response.headers.get('content-type') || '';
          const accepted = /^(?:application|text)\/(?:xml|jats\+xml)\b/i.test(contentType) ||
            fromArchive && /^(?:binary|application)\/octet-stream\b/i.test(contentType);
          if (!response.ok || !accepted || Number(response.headers.get('content-length')) > XML_MAX_BYTES) {
            await response.body?.cancel();
            return null;
          }
          const article = parseOpenArticle(await readText(response.body,XML_MAX_BYTES,signal),canonicalPmcId);
          if (fromArchive && article?.referenceFigures) {
            const version = href.match(/\.(\d+)\.xml$/)?.[1];
            for (const figure of article.referenceFigures) figure.version = version;
          }
          return article;
        };
        const ebi = `https://www.ebi.ac.uk/europepmc/webservices/rest/${canonicalPmcId}/fullTextXML`;
        const primarySignal = AbortSignal.any([controller.signal,AbortSignal.timeout(6000)]);
        let article;
        try { article = await readArticle(ebi,primarySignal,false); }
        catch { controller.signal.throwIfAborted(); }
        if (!article) {
          try {
            const fallback = await findPmcOpenFile(canonicalPmcId,'',fetchPublicData,controller.signal,'xml');
            if (fallback) article = await readArticle(fallback,controller.signal,true);
          } catch { controller.signal.throwIfAborted(); }
        }
        return article ? Response.json(article,{headers:responseHeaders}) : unavailable(404);
      }
      const upstream = arxiv ? 'https://arxiv.org/pdf/' + id :
        await findPmcOpenFile(canonicalPmcId,pmid,fetchPublicData,controller.signal,'pdf');
      if (controller.signal.aborted) throw abortError();
      if (!upstream) return unavailable(404);
      const response = await fetchPublicData(upstream,'pdf');
      const contentType = response.headers.get('content-type') || '';
      const validType = /^application\/pdf\b/i.test(contentType) || pmcPdf && /^(?:binary|application)\/octet-stream\b/i.test(contentType);
      if (!response.ok || !validType || Number(response.headers.get('content-length')) > LITERATURE_PDF_MAX_BYTES) {
        await response.body?.cancel();
        return unavailable(response.status === 429 ? 429 : 404);
      }
      const blob = await boundedPdf(response.body,controller.signal);
      return blob ? new Response(blob,{headers:{...responseHeaders,'Content-Type':'application/pdf',
        'Content-Disposition':`attachment; filename="${arxiv ? 'arxiv-' + id.replace('/','-') : canonicalPmcId}.pdf"`}}) : unavailable(404);
    } catch {
      return unavailable(request.signal.aborted ? 499 : controller.signal.aborted ? 504 : 502);
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener('abort',cancel);
    }
  };
}
