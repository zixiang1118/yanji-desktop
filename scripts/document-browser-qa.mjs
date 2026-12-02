import { chromium, firefox, webkit } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { pdfFixture, docxFixture } from '../tests/fixtures/document-files.mjs';

const origin = process.env.QA_ORIGIN || 'http://127.0.0.1:8787';
const baseline = process.argv.includes('--baseline');
const output = new URL('../../../outputs/pdf-mac-fix-20261101/', import.meta.url);
await fs.mkdir(output, { recursive: true });
const report = [];
const engines = { chromium, firefox, webkit };
// Allow an alternate Playwright runtime when a downloaded browser cannot
// launch on the host OS; keep the browser and its driver versions paired.
if (process.env.QA_FIREFOX_MODULE) engines.firefox = (await import(pathToFileURL(process.env.QA_FIREFOX_MODULE).href)).firefox;
for (const name of (process.env.QA_ENGINES || 'chromium,firefox,webkit').split(',')) {
  const browser = name === 'webkit' ? null : await engines[name].launch(name === 'chromium' ? { channel: 'msedge', headless: true } : { headless: true });
  try {
    for (const limited of [false, true]) {
      // WebKit's Windows port cannot store Blob/File values in ephemeral IDB.
      // A fresh disk profile exercises the normal browser storage path.
      const profile = name === 'webkit' ? await fs.mkdtemp(path.join(os.tmpdir(), 'yanji-pdf-qa-')) : null;
      const context = profile ? await engines[name].launchPersistentContext(profile, { headless: true }) : await browser.newContext();
      try {
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(60000);
      const errors = [], requests = [];
      page.on('pageerror', error => errors.push(error.message));
      if (process.env.QA_DEBUG) page.on('console', message => console.log(message.type(), message.text()));
      if (process.env.QA_DEBUG) page.on('requestfailed', request => console.log('requestfailed', request.url(), request.failure()));
      if (process.env.QA_DEBUG) await context.route('**/knowledge-store.js', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('function storageError(error) {', "function storageError(error) { console.warn('qa-storage-error', error?.name, error?.message, error?.stack);") });
      });
      context.on('request', request => requests.push({ url: request.url(), method: request.method() }));
      // Remove APIs in the actual parsing Worker, not just on the page. This
      // exercises the legacy build instead of impersonating a browser via UA.
      if (limited) await context.route('**/document-attachments.js*', async route => {
        const response = await route.fetch();
        const prefix = `if (typeof document === 'undefined') {
          delete Promise.withResolvers; delete Promise.try; delete URL.parse;
          delete Map.prototype.getOrInsert; delete Map.prototype.getOrInsertComputed;
          delete WeakMap.prototype.getOrInsert; delete WeakMap.prototype.getOrInsertComputed;
          delete Uint8Array.prototype.toHex; delete Uint8Array.prototype.toBase64;
          delete Uint8Array.fromHex; delete Uint8Array.fromBase64;
          delete Response.prototype.bytes; delete Blob.prototype.bytes;
        }\n`;
        let body = await response.text();
        if (process.env.QA_DEBUG) body = body.replace("if (error?.name === 'PasswordException')", "console.warn('qa-pdf-error', error?.stack); if (error?.name === 'PasswordException')");
        await route.fulfill({ response, body: prefix + body });
      });
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      await page.locator('#question').waitFor();
      async function parse(buffer, filename, mime = '', profile = 'knowledge') {
        if (process.env.QA_DEBUG) console.log('parse', name, limited, filename);
        return page.evaluate(async ({ bytes, filename, mime, profile }) => {
          const { parseAttachment } = await import('/document-attachments.js');
          try {
            const result = await parseAttachment(new File([new Uint8Array(bytes)], filename, { type: mime }), { profile });
            return { ok: true, ...result };
          } catch (error) { return { ok: false, error: error.message }; }
        }, { bytes: [...buffer], filename, mime, profile });
      }
      const result = await parse(pdfFixture(), '跨浏览器.PDF');
      const row = { origin, engine: name, version: (browser || context.browser()).version(), limited, pdf: result, errors };
      report.push(row);
      if (!baseline) {
        assert.equal(result.ok, true, `${name} limited=${limited}: ${result.error}`);
        assert.match(result.text, /Cross browser PDF text - page 2/);
        assert.match(result.text, /跨浏览器知识库测试/);
        assert.equal(result.coverage.pagesRead, 2);
        assert.equal(result.coverage.truncated, false);
        const chat = await parse(pdfFixture(), 'chat.pdf', 'application/octet-stream', 'chat');
        assert.equal(chat.ok, true, chat.error);
        assert.match(chat.text, /page 2/);
        const word = await parse(docxFixture(), 'word.docx');
        assert.equal(word.ok, true, word.error);
        assert.match(word.text, /Word 跨浏览器回归测试/);
        const text = await parse(Buffer.from('纯文本导入测试'), 'text.txt', 'text/plain');
        assert.equal(text.text, '纯文本导入测试');
        const invalid = await parse(Buffer.from('%PDF-1.7\ninvalid\n%%EOF'), 'invalid.pdf');
        assert.equal(invalid.ok, false);
        assert.match(invalid.error, /损坏|无效/);
        const blank = await parse(pdfFixture({ blank: true }), 'scan.pdf');
        assert.equal(blank.ok, true, blank.error);
        assert.equal(blank.text, '');
        assert.ok(blank.warnings.some(warning => warning.includes('OCR')));
        // The real knowledge-library UI must save extracted text and its file,
        // then restore both from IndexedDB after a reload.
        await page.goto(origin + '/#knowledge');
        await page.locator('#kb-files').waitFor({ state: 'attached' });
        await page.locator('#kb-files').setInputFiles([
          { name: '跨浏览器.PDF', mimeType: '', buffer: pdfFixture() },
          { name: 'word.docx', mimeType: 'application/octet-stream', buffer: docxFixture() }
        ]);
        await page.waitForFunction(() => {
          const rows = [...document.querySelectorAll('.kb-upload-status .kb-progress')];
          return rows.length === 2 && rows.every(row => row.classList.contains('error') || row.textContent.includes('已入库'));
        }, null, { timeout: 60000 });
        const queue = await page.locator('.kb-upload-status').innerText();
        assert.equal((queue.match(/已入库/g) || []).length, 2, queue);
        await page.reload();
        await page.locator('#kb-files').waitFor({ state: 'attached' });
        const saved = await page.evaluate(async () => {
          const store = await import('/knowledge-store.js');
          const docs = (await store.listKnowledgeDocuments()).filter(doc => ['跨浏览器.PDF', 'word.docx'].includes(doc.name));
          return Promise.all(docs.map(async doc => {
            const full = await store.getKnowledgeDocument(doc.id);
            return { name: full.name, text: full.text, originalSize: full.originalFile?.size };
          }));
        });
        assert.equal(saved.length, 2);
        assert.ok(saved.every(doc => doc.text.length > 0 && doc.originalSize > 0));
        assert.ok(saved.some(doc => doc.text.includes('跨浏览器知识库测试')));
        assert.deepEqual(errors, []);
        const offOrigin = requests.filter(request => !request.url.startsWith(origin + '/') || request.method !== 'GET');
        assert.deepEqual(offOrigin, [], 'Local parsing must not upload files or contact third-party services');
        assert.ok(requests.some(request => request.url.includes('/cmaps/UniGB-UCS2-H.bcmap')), 'CJK maps must load inside the parsing Worker');
        row.regression = ['PDF bilingual/multipage', 'PDF chat profile', 'DOCX', 'TXT', 'corrupt PDF', 'scan/OCR notice', 'knowledge upload + reload + original file', 'same-origin GET-only'];
      }
      console.log(JSON.stringify({ engine: name, limited, pdf: result.ok, error: result.error, regression: row.regression }));
      } finally {
      await context.close();
      if (profile && path.dirname(profile) === os.tmpdir() && path.basename(profile).startsWith('yanji-pdf-qa-')) await fs.rm(profile, { recursive: true, force: true });
      }
    }
  } finally { await browser?.close(); }
}
await fs.writeFile(new URL(baseline ? 'browser-baseline.json' : 'browser-qa.json', output), JSON.stringify(report, null, 2));
