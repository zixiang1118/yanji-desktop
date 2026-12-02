import { clean, readText } from './literature-providers.mjs';

const bucket = 'https://pmc-oa-opendata.s3.amazonaws.com';
const mediaFile = /^[a-z0-9][\w.-]{0,170}$/i;
const figureId = /^[a-z0-9][\w.-]{0,79}$/i;
const maxImage = 8 * 1024 * 1024;
const children = (nodes, name) => nodes.filter(node => Object.hasOwn(node,name));
const child = (nodes, name) => children(nodes,name)[0]?.[name] || [];
const plain = nodes => nodes.map(node => Object.entries(node).map(([key,value]) =>
  key === '#text' ? value : Array.isArray(value) ? plain(value) : '').join('')).join('');

function reuseLicense(permissions) {
  for (const license of children(permissions,'license')) {
    const link = [license[':@']?.['@_href'],plain(license.license)].join(' ');
    const matches = [...link.matchAll(/https?:\/\/creativecommons\.org\/(licenses\/[a-z-]+|publicdomain\/zero)\/(\d\.\d)\/?/gi)];
    if (!matches.length || matches.some(match => !['licenses/by','publicdomain/zero'].includes(match[1]))) continue;
    return 'https://creativecommons.org/' + matches[0][1] + '/' + matches[0][2] + '/';
  }
  return '';
}

export function pmcReferenceFigures(article, metadata, id) {
  const license = reuseLicense(child(metadata,'permissions'));
  const referenceFigures = [];
  const visit = nodes => {
    for (const node of nodes) {
      if (referenceFigures.length >= 18) return;
      if (node.fig) {
        const key = node[':@']?.['@_id'] || '';
        const label = clean(plain(child(node.fig,'label')),90);
        const fullCaption = plain(child(node.fig,'caption'));
        const caption = clean(fullCaption,700);
        const own = children(node.fig,'permissions');
        const licenseUrl = own.length ? reuseLicense(own[0].permissions) : license;
        // A credit or permission notice can exclude a figure from the article license.
        if (!licenseUrl || !figureId.test(key) || !label || !caption || child(node.fig,'attrib').length ||
            /(?:reprinted|reproduced) from|(?:with|by) permission|courtesy of|all rights reserved|©|copyright/i.test(fullCaption)) continue;
        const graphics = children(node.fig,'graphic');
        const filename = graphics[0]?.[':@']?.['@_href'] || '';
        if (graphics.length !== 1 || !mediaFile.test(filename) || /\.\./.test(filename)) continue;
        referenceFigures.push({id:key,pmcid:id,filename,label,caption,licenseUrl});
      } else {
        for (const [key,value] of Object.entries(node)) {
          if (Array.isArray(value) && !['sub-article','response'].includes(key)) visit(value);
        }
      }
    }
  };
  visit([...child(article,'body'),...child(article,'floats-group')]);
  return referenceFigures.length ? {referenceFigures} : {};
}

// Only serve raster objects listed in the PMC article-version manifest.
export async function fetchPmcFigure(id, filename, fetchImpl, signal, number = '1') {
  number ||= '1';
  if (!/^PMC[1-9]\d{0,9}$/.test(id) || !mediaFile.test(filename || '') || filename.includes('..') || !/^[1-9]\d{0,3}$/.test(number)) return null;
  const version = id + '.' + number;
  const get = href => fetchImpl(href,{redirect:'error',signal});
  const response = await get(`${bucket}/metadata/${version}.json`);
  if (!response.ok) { await response.body?.cancel(); return null; }
  const metadata = JSON.parse(await readText(response.body,256 * 1024,signal));
  if (metadata.pmcid !== id || metadata.version !== Number(number) || metadata.is_pmc_openaccess !== true ||
      metadata.is_retracted !== false || !Array.isArray(metadata.media_urls)) return null;
  const prefix = `s3://pmc-oa-opendata/${version}/`;
  const files = metadata.media_urls.filter(key => typeof key === 'string' && key.startsWith(prefix))
    .map(key => key.slice(prefix.length).split('?')[0])
    .filter(file => mediaFile.test(file) && /\.(?:jpe?g|png)$/i.test(file) &&
      (file === filename || file.replace(/\.(?:jpe?g|png)$/i,'') === filename));
  if (files.length !== 1) return null;
  const image = await get(`${bucket}/${version}/${files[0]}`);
  if (!image.ok || Number(image.headers.get('content-length')) > maxImage || !image.body) {
    await image.body?.cancel();
    return null;
  }
  const reader = image.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxImage) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const blob = new Blob(chunks);
  const header = new Uint8Array(await blob.slice(0,8).arrayBuffer());
  const mime = [255,216,255].every((n,i) => header[i] === n) ? 'image/jpeg'
    : [137,80,78,71,13,10,26,10].every((n,i) => header[i] === n) ? 'image/png' : '';
  return mime ? new Response(blob,{headers:{'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=86400'}}) : null;
}
