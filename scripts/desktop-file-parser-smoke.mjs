// Run with no arguments against win-unpacked, or with --dev against the Electron development build.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { _electron as electron } from 'playwright-core';
import { docx, cjkPdf } from '../tests/fixtures/desktop-documents.mjs';
import { PDFDocument } from '../public/vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js';

const require = createRequire(import.meta.url);
const project = fileURLToPath(new URL('../',import.meta.url));
const dev = process.argv[2] === '--dev';
const executablePath = dev ? require('electron') : path.resolve(process.argv[2] || path.join(project,'release','win-unpacked','研迹.exe'));
await fs.access(executablePath);
const tmp = await fs.realpath(os.tmpdir());
const fixture = await fs.mkdtemp(path.join(tmp,'yanji-synthetic-parser-app-'));
const root = path.join(fixture,'合成课题'), profile = path.join(fixture,'profile'), stateDir = path.join(fixture,'journal');
let instance;
try {
  await fs.mkdir(root); await fs.mkdir(profile);
  await fs.writeFile(path.join(root,'示例.docx'),docx());
  await fs.writeFile(path.join(root,'中文.pdf'),cjkPdf());
  const pdf = await PDFDocument.create(); pdf.addPage().drawText('Packaged standard-font example');
  await fs.writeFile(path.join(root,'Latin.pdf'),await pdf.save());
  const args = [
    '--user-data-dir='+profile, '--disable-background-networking', '--start-minimized',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', '--disable-gpu',
  ];
  if (dev) args.unshift('.');
  const env={...process.env}; delete env.ELECTRON_RUN_AS_NODE;
  instance = await electron.launch({executablePath,args,cwd:project,env,timeout:45000});
  const result = await instance.evaluate(async ({app,BrowserWindow}, dirs) => {
    BrowserWindow.getAllWindows().forEach(w => w.hide());
    const require = process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
    const path = require('node:path'), fs = require('node:fs/promises');
    if (path.resolve(app.getPath('userData')) !== path.resolve(dirs.profile)) throw Error('独立测试配置未生效。');
    const svc = await require('./desktop/files.cjs').createFileService(dirs);
    const text = {};
    for (const name of ['示例.docx','中文.pdf','Latin.pdf']) text[name]=(await svc.read({path:name})).text.trim();
    const base = app.isPackaged ? app.getAppPath()+'.unpacked' : app.getAppPath();
    const bundled = ['desktop/file-parser.cjs','public/vendor/mammoth-1.13.0/mammoth.browser.js',
      'public/vendor/pdfjs-6.4.299/cmaps/UniGB-UCS2-H.bcmap','public/vendor/pdfjs-6.4.299/cmaps/Adobe-GB1-UCS2.bcmap',
      'public/vendor/pdfjs-6.4.299/standard_fonts/LiberationSans-Regular.ttf'];
    for (const rel of bundled) await fs.access(path.join(base,rel));
    return {isPackaged:app.isPackaged,appPath:app.getAppPath(),electron:process.versions.electron,text};
  },{root,stateDir,profile});
  assert.equal(result.isPackaged,!dev);
  assert.equal(result.text['中文.pdf'],'研迹离线');
  assert.equal(result.text['Latin.pdf'],'Packaged standard-font example');
  assert.equal(result.text['示例.docx'],'Synthetic evidence · 离线文稿');
  console.log(JSON.stringify(result,null,2));
} finally {
  try { await instance?.close(); } finally {
    assert.equal(path.dirname(await fs.realpath(fixture)),tmp);
    assert.ok(path.basename(fixture).startsWith('yanji-synthetic-parser-app-'));
    await fs.rm(fixture,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
