import { hasLocalOnlyScope, redactLiteratureSensitiveText } from './literature-search.js';
import { planCellCatalogQuery } from './literature-query.js';

const catalogNumber = /\b(?:(?:CRM|GFP|LUC)-)?(?:CCL|CRL|HTB|TIB|HB|PCS|SCRC|PTA|TCP|ACS|hTERT|PDM)-\d[\w.-]*\b/i;
const mentionsAtcc = /\bATCC\b/i;
const requestsSearch = /检索|搜索|查找|查询|查一下|搜一下|查一查|找一下|(?:帮我|请|^)[查找搜]|查查|搜搜|\b(?:search|find|look\s*up|retrieve)\b/i;
const localCellScope = /(?:在|从|根据|检索|搜索|查找|查询|查看|只查|仅查)\s*(?:(?:我(?:的|们的?)|自己的|个人|本地|本机|课题组的?|当前|本)\s*)*(?:细胞库|本地(?:条目|记录)|已(?:收录|保存)的?(?:细胞|案例|条目|记录))|(?:我的|我们的|本地|个人|课题组的?)细胞库(?:里|中|内)|\b(?:my|our|local|saved)\s+cell\s+(?:library|collection|records?)\b/i;
const cellSearchTarget = /细胞(?:株|系)?(?:的?(?:条目|目录号|货号|株名|别名|资料))?\s*[。？！?!]?$|细胞(?:株|系)?\s+[A-Za-z0-9][\w /.-]*[。？！?!]?$|\bcell(?:\s+lines?|s)\s*(?:[?!.]|$)/i;

export function isAtccRequest(question) {
  const value = String(question || '').trim();
  if (hasLocalOnlyScope(value) || /(?:不(?:要|用|必)?|别|请勿|避免)(?:在|去|使用|到|查|检索|搜索|查询|\s)*ATCC|\b(?:without|never|do not|don't)\s+(?:(?:use|search|query|in|the)\s+)*ATCC\b/i.test(value)) return false;
  if (/文献|论文|分子|画图|绘制|(?:在|从|根据|检索|搜索|查找)(?:我的|课题组|本地)?(?:知识库|资料库)|\b(?:papers?|publications?|articles?|molecules?|draw)\b/i.test(value)) return false;
  if (localCellScope.test(value)) return false;
  if (requestsSearch.test(value)) {
    if (mentionsAtcc.test(value) || catalogNumber.test(value)) return true;
    // A named cell or a requested cell type can be looked up. Questions about
    // cell biology and laboratory methods belong to normal conversation.
    return cellSearchTarget.test(value) && !/机制|原理|为什么|如何|怎么|怎样|\b(?:how|why|mechanism)\b/i.test(value);
  }
  const bare = value.replace(/^ATCC\s*[:：]?\s*/i, '');
  if (bare.match(catalogNumber)?.[0] === bare) return true;
  return /^ATCC\s*[:：]?\s+[A-Za-z0-9][A-Za-z0-9 .()/-]{0,65}$/i.test(value);
}

export async function resolveAtccQuery(question, options = {}) {
  const value = redactLiteratureSensitiveText(question).normalize('NFKC').replace(/[‐‑–−]/g, '-').trim();
  const catalog = value.match(catalogNumber);
  if (catalog) return catalog[0].toUpperCase();
  const simple = value
    .replace(/\bATCC\b/gi, ' ')
    .replace(/\b(?:please|search(?:\s+for)?|find|look\s*up|in|on|the|cell\s+lines?|cells?|catalog(?:ue)?)\b/gi, ' ')
    .replace(/细胞(?:株|系|库)?|目录号|货号|产品页|信息|资料|原始条目|帮我|请问|请|在|中|的|检索|搜索|查找|查询|查一查|查查|搜搜|[找查搜]|一下/g, ' ')
    .replace(/^[\s:：，,]+|[\s。！？?!，,]+$/g, '').replace(/\s+/g, ' ');
  if (!simple) throw Error('请输入细胞名称、ATCC 目录号或组织关键词。');
  if (/^[a-z0-9][a-z0-9/ +().'-]{0,79}$/i.test(simple) && simple.split(' ').length <= 8) return simple;
  const planned = await planCellCatalogQuery(value, options);
  if (planned.length > 200) throw Error('检索词超过 200 字，请缩短细胞描述后重试。');
  return planned;
}

const line = (value, length) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, length) : '';

function safeCatalogRecord(value) {
  const catalog = line(value?.catalog, 100), name = line(value?.name, 250);
  if (!/^[A-Z0-9][A-Z0-9._-]*$/i.test(catalog) || !name) return null;
  const reference = /^https:\/\/www\.cellosaurus\.org\/(CVCL_[A-Z0-9]+)\/?$/i.exec(line(value.referenceUrl, 160));
  const product = /^https:\/\/www\.atcc\.org\/products\/([A-Z0-9._-]+)\/?$/i.exec(line(value.sourceUrl, 160));
  if (!reference || product?.[1].toUpperCase() !== catalog.toUpperCase()) return null;
  return {
    id: line(value.id, 100) || catalog, catalog, name,
    aliases: Array.isArray(value.aliases) ? value.aliases.slice(0, 20).map(alias => line(alias, 200)).filter(Boolean) : [],
    species: line(value.species, 300), tissue: line(value.tissue, 300),
    sourceUrl: product[0],
    referenceUrl: 'https://www.cellosaurus.org/' + reference[1]
  };
}

export function safeAtccSearch(value) {
  if (!Array.isArray(value?.results) || !line(value.query, 240)) return undefined;
  return {query:line(value.query, 240), results:value.results.slice(0, 20).map(safeCatalogRecord).filter(Boolean)};
}

export async function searchAtcc(query, signal) {
  const response = await fetch('/api/cells/atcc/search?' + new URLSearchParams({q:query}), {
    signal, headers:{Accept:'application/json'}
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw Error(line(payload?.error, 300) || '细胞目录服务暂时不可用，请稍后重试。');
  const search = safeAtccSearch({query, results:payload?.results});
  if (!search || (payload.results.length && !search.results.length)) throw Error('细胞目录返回了无法读取的记录，请重试。');
  return search;
}

export function atccResultsMarkup(value, messageIndex, escapeHtml) {
  const search = safeAtccSearch(value);
  if (!search?.results.length) return '';
  return '<ul class="atcc-results" aria-label="ATCC 检索结果">' + search.results.map((cell, index) => {
    const facts = [cell.species, cell.tissue].filter(Boolean).map(escapeHtml).join(' · ');
    return '<li class="atcc-result"><div class="atcc-result-heading"><strong>' + escapeHtml(cell.name) +
      '</strong><span>ATCC ' + escapeHtml(cell.catalog) + '</span></div>' +
      (facts ? '<p>' + facts + '</p>' : '') + '<div class="atcc-result-actions">' +
      '<a href="' + escapeHtml(cell.sourceUrl) + '" rel="noopener noreferrer" target="_blank">ATCC 产品页 ↗</a>' +
      '<a href="' + escapeHtml(cell.referenceUrl) + '" rel="noopener noreferrer" target="_blank">Cellosaurus 条目 ↗</a>' +
      '<button type="button" class="kb-button" data-action="copy-atcc-case" data-index="' + messageIndex +
      '" data-record="' + index + '">复制案例到细胞库</button></div></li>';
  }).join('') + '</ul><p class="atcc-credit">目录资料摘自 SIB Cellosaurus · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></p>';
}
