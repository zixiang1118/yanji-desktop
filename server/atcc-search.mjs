const endpoint = 'https://api.cellosaurus.org/search/cell-line';
const resultLimit = 8;
const fields = 'id,sy,ac,ox,derived-from-site,dr';
const catalogPattern = /^(?:(?:CRM|GFP|LUC)-)?(?:CCL|CRL|HTB|TIB|HB|PCS|SCRC|PTA|TCP|ACS|hTERT|PDM)-\d[\w.-]*$/i;

function quote(value) {
  return '"' + value.replace(/["\\]/g, '\\$&') + '"';
}

async function lookup(search, fetchImpl, signal) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ q:search, fields, format:'json', rows:'32' }).toString();
  const response = await fetchImpl(url, { headers:{ Accept:'application/json' }, signal });
  if (!response.ok) throw new Error('Cellosaurus request failed');
  const rows = (await response.json())?.Cellosaurus?.['cell-line-list'];
  if (!Array.isArray(rows)) throw new Error('Invalid Cellosaurus response');
  return rows;
}

function productLink(reference) {
  if (reference.database !== 'ATCC' || !reference.accession || !reference.url ||
      String(reference.discontinued) === 'true') return '';
  try {
    const url = new URL(reference.url);
    const productPath = '/products/' + reference.accession.toLowerCase();
    if (url.origin === 'https://www.atcc.org' && url.pathname.toLowerCase() === productPath) {
      return url.origin + url.pathname;
    }
  } catch { /* Skip incomplete cross-references. */ }
  return '';
}

function resultsFor(rows, query) {
  const results = new Map();
  for (const row of rows) {
    const names = row['name-list'] || [];
    const name = names.find(item => item.type === 'identifier')?.value;
    const accession = row['accession-list']?.find(item => item.type === 'primary')?.value;
    if (!name || !/^CVCL_[A-Z0-9]+$/.test(accession)) continue;
    const aliases = names.filter(item => item.type === 'synonym').map(item => item.value);
    const species = (row['species-list'] || []).map(item => item.label).filter(Boolean).join(' / ');
    const tissue = (row['derived-from-site-list'] || []).map(item => item.site?.value).filter(Boolean).join(' / ');
    for (const reference of row['xref-list'] || []) {
      const sourceUrl = productLink(reference);
      const catalog = reference.accession;
      if (!sourceUrl || results.has(catalog)) continue;
      results.set(catalog, {
        id:catalog, catalog, name, aliases, species, tissue, sourceUrl,
        referenceUrl:'https://www.cellosaurus.org/' + accession
      });
    }
  }
  const values = [...results.values()];
  const term = query.toUpperCase();
  const catalogMatches = values.filter(cell => cell.catalog.toUpperCase() === term);
  if (catalogMatches.length || catalogPattern.test(term)) return catalogMatches;
  const normalized = value => value.toUpperCase().replace(/[\s-]/g, '');
  const searchName = normalized(query);
  const rank = cell => normalized(cell.name) === searchName ? 0 :
    cell.aliases.some(alias => normalized(alias) === searchName) ? 1 : 2;
  return values.sort((a, b) => rank(a) - rank(b)).slice(0, resultLimit);
}

function descriptionQuery(query) {
  // Keep every keyword constrained to biological descriptors in the source.
  // "breast cancer", for instance, can span the tissue and category fields.
  return query.split(/\s+/).map(word => {
    const value = quote(word);
    return `(di:${value} OR derived-from-site:${value} OR ca:${value} OR ox:${value} OR cell-type:${value})`;
  }).join(' ') + ' dr:ATCC';
}

export async function searchAtcc(request, fetchImpl = fetch) {
  if (request.method !== 'GET') {
    return Response.json({ error:'请使用 GET 检索。' }, { status:405, headers:{ Allow:'GET' } });
  }
  const input = new URL(request.url).searchParams.get('q') || '';
  const query = input.normalize('NFKC').trim().replace(/^ATCC(?:[\s:]+|$)/i, '')
    .replace(/[‐‑‒–—−]/g, '-').replace(/\s+/g, ' ').trim();
  if (!query || input.length > 200 || !/[\p{L}\p{N}]/u.test(query)) {
    return Response.json({ error:'请输入细胞株名、ATCC 目录号或英文组织关键词（最多 200 字）。' }, { status:400 });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const catalog = catalogPattern.test(query);
    const crossReference = 'dr:' + quote('ATCC;' + query);
    const identity = catalog ? crossReference : `(idsy:${quote(query)} OR ${crossReference}) dr:ATCC`;
    let results = resultsFor(await lookup(identity, fetchImpl, controller.signal), query);
    if (!results.length && !catalog) {
      results = resultsFor(await lookup(descriptionQuery(query), fetchImpl, controller.signal), query);
    }
    return Response.json({ results });
  } catch {
    return Response.json({ error:controller.signal.aborted
      ? 'Cellosaurus 目录检索超时，请稍后重试。'
      : '暂时无法从 Cellosaurus 检索 ATCC 目录，请稍后重试。' },
    { status:controller.signal.aborted ? 504 : 502 });
  } finally {
    clearTimeout(timer);
  }
}
