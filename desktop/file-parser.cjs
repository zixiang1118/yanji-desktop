'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { parentPort, workerData } = require('node:worker_threads');
const vendor = path.join(__dirname, '..', 'public', 'vendor');

// Reject oversized Office archives before the document converter inflates them.
function checkOfficeArchive(bytes) {
  const first = Math.max(0, bytes.length - 65557);
  let end = bytes.length - 22;
  while (end >= first && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < first) throw new Error('文档不是有效的 DOCX 压缩包。');
  const count = bytes.readUInt16LE(end + 10);
  if (count > 3000) throw new Error('文档内文件过多。');
  let pos = bytes.readUInt32LE(end + 16), total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || bytes.readUInt32LE(pos) !== 0x02014b50) throw new Error('DOCX 目录损坏。');
    total += bytes.readUInt32LE(pos + 24);
    if (total > 96 * 1024 * 1024) throw new Error('解压后的文档超过 96 MiB。');
    pos += 46 + bytes.readUInt16LE(pos + 28) + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
  }
}

async function extract({ bytes, ext, limit }) {
  const data = Uint8Array.from(bytes);
  if (ext === '.docx') {
    checkOfficeArchive(Buffer.from(data.buffer));
    const mammoth = require(path.join(vendor, 'mammoth-1.13.0', 'mammoth.browser.js'));
    const { value } = await mammoth.extractRawText({ arrayBuffer: data.buffer }, { externalFileAccess: false });
    return { text: value.slice(0, limit), truncated: value.length > limit };
  }
  // PDF.js 6 also targets newer JavaScript runtimes than Node 22 used in local tests.
  Promise.try ??= (fn, ...args) => new Promise(resolve => resolve(fn(...args)));
  Uint8Array.prototype.toHex ??= function () { return Buffer.from(this).toString('hex'); };
  const dist = path.join(vendor, 'pdfjs-6.4.299');
  const pdf = await import(pathToFileURL(path.join(dist, 'build', 'pdf.mjs')).href);
  pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(dist, 'build', 'pdf.worker.mjs')).href;
  const task = pdf.getDocument({
    data, useWorkerFetch: false, isEvalSupported: false, useSystemFonts: false,
    useWasm: false, disableFontFace: true, verbosity: 0,
    cMapUrl: path.join(dist, 'cmaps').replaceAll('\\','/') + '/', cMapPacked: true,
    standardFontDataUrl: path.join(dist, 'standard_fonts').replaceAll('\\','/') + '/',
  });
  try {
    const doc = await task.promise;
    let text = '';
    for (let pageNumber = 1; pageNumber <= Math.min(doc.numPages, 300); pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const pageData = await page.getTextContent();
      const lines = pageData.items.filter(item => typeof item.str === 'string')
        .map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim();
      text += (text ? '\n\n' : '') + lines;
      page.cleanup();
      if (text.length > limit) return { text: text.slice(0, limit), truncated: true };
    }
    return { text, truncated: doc.numPages > 300 };
  } finally { await task.destroy(); }
}

extract(workerData).then(result => parentPort.postMessage({ result }), err => parentPort.postMessage({ error: err.message }));
