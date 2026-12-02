import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { docx, cjkPdf } from './fixtures/desktop-documents.mjs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { createFileService } = require('../desktop/files.cjs');

async function fixture(t) {
  const temp = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(temp, 'yanji-synthetic-files-'));
  t.after(async () => {
    assert.equal(path.dirname(await fs.realpath(dir)),temp);
    assert.ok(path.basename(dir).startsWith('yanji-synthetic-files-'));
    await fs.rm(dir, { recursive:true, force:true });
  });
  const root = path.join(dir,'研究'), stateDir = path.join(dir,'journal');
  await fs.mkdir(root);
  const service = await createFileService({root,stateDir});
  return { root, dir, stateDir, service, file: rel => path.join(root,rel) };
}

test('a replacement is a single pending proposal, preserves UTF-16 BOM/CRLF, and supports persistent idempotent undo', async t => {
  const {service,root,stateDir,file} = await fixture(t);
  const source = Buffer.concat([Buffer.from([255,254]),Buffer.from('标题\r\n旧的结果\r\n','utf16le')]);
  await fs.writeFile(file('草稿.md'),source);
  const read = await service.read({path:'草稿.md'});
  const p = await service.prepare({kind:'replace',path:'草稿.md',oldText:'旧的结果',newText:'新的结果\n附注',expectedHash:read.hash});
  assert.equal(p.line,2); assert.match(p.after,/新的结果/);
  assert.deepEqual(await fs.readFile(file('草稿.md')),source);
  const second = await createFileService({root,stateDir});
  await assert.rejects(second.apply({id:p.id}),{code:'UNKNOWN'});
  const results = await Promise.all([service.apply({id:p.id}),service.apply({id:p.id})]);
  assert.ok(results.every(r=>r.status==='applied'));
  assert.equal((await service.read({path:'草稿.md'})).text,'标题\r\n新的结果\r\n附注\r\n');
  assert.equal((await second.history())[0].id,p.id);
  await second.undo({id:p.id});
  await second.undo({id:p.id});
  assert.deepEqual(await fs.readFile(file('草稿.md')),source);
});

test('rejects ambiguity, stale previews and external changes made before undo', async t => {
  const {service,file} = await fixture(t);
  await fs.writeFile(file('文稿.txt'),'a a');
  await assert.rejects(service.prepare({kind:'replace',path:'文稿.txt',oldText:'a',newText:'b'}),{code:'CONFLICT'});
  const p = await service.prepare({kind:'write',path:'文稿.txt',content:'new'});
  await fs.writeFile(file('文稿.txt'),'other');
  await assert.rejects(service.apply({id:p.id}),{code:'CONFLICT'});
  assert.equal(await fs.readFile(file('文稿.txt'),'utf8'),'other');
  const p2 = await service.prepare({kind:'write',path:'文稿.txt',content:'applied'});
  await service.apply({id:p2.id});
  await fs.writeFile(file('文稿.txt'),'external');
  await assert.rejects(service.undo({id:p2.id}),{code:'CONFLICT'});
  assert.equal(await fs.readFile(file('文稿.txt'),'utf8'),'external');
  await fs.writeFile(file('文稿.txt'),'applied');
  await service.undo({id:p2.id});
  assert.equal(await fs.readFile(file('文稿.txt'),'utf8'),'other');
});

test('new files, transfers, binary export and discard honor the review boundary', async t => {
  const {service,file} = await fixture(t);
  await fs.mkdir(file('结果')); await fs.mkdir(file('归档'));
  const written = await service.prepare({kind:'create',path:'结果/test.csv',content:'值\n42'});
  assert.equal((await service.search({query:'test'})).matches.length,0);
  await service.apply({id:written.id});
  const targets = {copy:'归档/copy.csv',move:'归档/move.csv',rename:'结果/new.csv'};
  for (const kind of Object.keys(targets)) {
    const p = await service.prepare({kind,path:'结果/test.csv',to:targets[kind]});
    await service.apply({id:p.id});
    assert.equal((await fs.readFile(file(targets[kind]))).toString(),'值\n42');
    if (kind !== 'copy') await assert.rejects(fs.stat(file('结果/test.csv')),{code:'ENOENT'});
    await service.undo({id:p.id});
    await assert.rejects(fs.stat(file(targets[kind])),{code:'ENOENT'});
    assert.equal((await service.read({path:'结果/test.csv'})).text,'值\n42');
  }
  const p = await service.prepareExport({path:'归档/报告.pdf',bytes:Uint8Array.from([37,80,68,70])});
  await assert.rejects(fs.stat(file('归档/报告.pdf')),{code:'ENOENT'});
  await service.apply({id:p.id}); assert.equal((await fs.readFile(file('归档/报告.pdf'))).toString(),'%PDF');
  await service.undo({id:p.id});
  const abandoned = await service.prepare({kind:'create',path:'放弃.txt',content:'nothing'});
  assert.equal(service.discard({id:abandoned.id}),true);
  await assert.rejects(service.apply({id:abandoned.id}),{code:'UNKNOWN'});
  await service.undo({id:written.id});
  assert.deepEqual((await service.list({path:'结果'})).entries,[]);
});

test('existing experimental tables are read-only references, derivations use new files and exports use document formats', async t => {
  const {service,file} = await fixture(t);
  for (const ext of ['csv','tsv']) {
    const source = 'raw.'+ext;
    await fs.writeFile(file(source),'original result');
    for (const kind of ['put','write','replace']) {
      await assert.rejects(service.prepare({kind,path:source,content:'changed',oldText:'original',newText:'updated'}),{code:'READ_ONLY'});
    }
    assert.equal((await service.read({path:source})).text,'original result');
    const derived=await service.prepare({kind:'put',path:'derived.'+ext,content:'derived result'});
    await service.apply({id:derived.id}); assert.equal(await fs.readFile(file('derived.'+ext),'utf8'),'derived result');
  }
  await assert.rejects(service.prepareExport({path:'script.exe',bytes:Buffer.from('x')}),/PDF/);
  for (const ext of ['md','txt']) {
    const name='回复.'+ext;
    const p=await service.prepareExport({path:name,bytes:Buffer.from('只保存本轮回复')});
    assert.equal(p.after,'只保存本轮回复');
    await service.apply({id:p.id});
    assert.equal((await service.read({path:name})).text,'只保存本轮回复');
    await assert.rejects(service.prepareExport({path:name,bytes:Buffer.from('改写')}),{code:'CONFLICT'});
    await assert.rejects(service.prepareExport({path:'无效.'+ext,bytes:Buffer.from([255,254,255])}),/编码/);
  }
});

test('denies scope escapes, junctions, hard links, cross-root records and revoked sessions', async t => {
  const {service,root,dir,stateDir,file} = await fixture(t);
  const outside = path.join(dir,'outside'); await fs.mkdir(outside);
  await fs.writeFile(path.join(outside,'secret.txt'),'unrelated synthetic data');
  await fs.symlink(outside,file('linkdir'),process.platform==='win32'?'junction':'dir');
  await fs.link(path.join(outside,'secret.txt'),file('hard.txt'));
  for (const rel of ['../outside/secret.txt','linkdir/secret.txt','hard.txt','x:y.txt','NUL.txt','a../b','\\\\server\\share\\x.txt','C:/x.txt']) {
    await assert.rejects(service.read({path:rel}));
  }
  assert.equal((await service.list()).entries.length,0);
  const p = await service.prepare({kind:'create',path:'safe.txt',content:'safe'}); await service.apply({id:p.id});
  const other = await createFileService({root:outside,stateDir});
  await assert.rejects(other.undo({id:p.id}),{code:'UNKNOWN'});
  assert.deepEqual(await other.history(),[]);
  const fresh = await service.prepare({kind:'create',path:'pending.txt',content:'pending'});
  service.revoke();
  await assert.rejects(service.apply({id:fresh.id}),{code:'SCOPE'});
  const again = await createFileService({root,stateDir});
  await assert.rejects(again.apply({id:fresh.id}),{code:'UNKNOWN'});
});

test('extracts real text from synthetic PDF and DOCX in an isolated offline worker', async t => {
  const {service,file} = await fixture(t);
  await fs.writeFile(file('sample.docx'),docx());
  const word = await service.read({path:'sample.docx'});
  assert.match(word.text,/Synthetic evidence/);
  const { PDFDocument } = await import('../public/vendor/reply-pdf/pdf-lib-1.17.1.esm.min.js');
  const pdf = await PDFDocument.create();pdf.addPage().drawText('Sample PDF text');
  await fs.writeFile(file('sample.pdf'),await pdf.save());
  assert.match((await service.read({path:'sample.pdf'})).text,/Sample PDF text/);
  await fs.writeFile(file('CJK.pdf'),cjkPdf());
  assert.equal((await service.read({path:'CJK.pdf'})).text,'研迹离线');
});

test('a parent replaced by a junction between preview and confirmation cannot redirect a write', async t => {
  const {service,file,dir} = await fixture(t);
  const outside = path.join(dir,'other-project');
  await fs.mkdir(outside); await fs.mkdir(file('drafts'));
  await fs.writeFile(file('drafts/a.txt'),'original');
  await fs.writeFile(path.join(outside,'a.txt'),'other project');
  const p = await service.prepare({kind:'write',path:'drafts/a.txt',content:'proposed'});
  await fs.rename(file('drafts'),file('real-drafts'));
  await fs.symlink(outside,file('drafts'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(service.apply({id:p.id}),{code:'SCOPE'});
  assert.equal(await fs.readFile(path.join(outside,'a.txt'),'utf8'),'other project');
  assert.equal(await fs.readFile(file('real-drafts/a.txt'),'utf8'),'original');
});

test('long changes are reviewable in full locally, but those fields do not enter history', async t => {
  const {service,file} = await fixture(t);
  const before = '第一段\n' + '旧'.repeat(8500) + '\n结束', after = '第一段\n' + '新'.repeat(8500) + '\n结束';
  await fs.writeFile(file('长文本.md'),before);
  const p = await service.prepare({kind:'put',path:'长文本.md',content:after});
  assert.ok(p.previewTruncated);
  assert.equal(p.fullBefore,before);assert.equal(p.fullAfter,after);
  const response = await service.apply({id:p.id});
  assert.equal('fullBefore' in response,false);
  assert.equal('fullAfter' in (await service.history())[0],false);
  await service.undo({id:p.id});
  assert.equal(await fs.readFile(file('长文本.md'),'utf8'),before);
});

test('identical-byte foreign files do not inherit the original approval or ownership of a copy', async t => {
  const {service,file} = await fixture(t);
  await fs.writeFile(file('source.md'),'identical');
  const stale = await service.prepare({kind:'move',path:'source.md',to:'moved.md'});
  await fs.rename(file('source.md'),file('previous.md'));
  await fs.writeFile(file('source.md'),'identical');
  await assert.rejects(service.apply({id:stale.id}),{code:'CONFLICT'});
  await assert.rejects(fs.stat(file('moved.md')),{code:'ENOENT'});
  const copy = await service.prepare({kind:'copy',path:'source.md',to:'copy.md'});
  await service.apply({id:copy.id});
  await fs.rename(file('copy.md'),file('original-copy.md'));
  await fs.writeFile(file('copy.md'),'identical');
  await assert.rejects(service.undo({id:copy.id}),{code:'CONFLICT'});
  assert.equal(await fs.readFile(file('copy.md'),'utf8'),'identical');
  await fs.unlink(file('copy.md'));await fs.rename(file('original-copy.md'),file('copy.md'));
  await fs.writeFile(file('source.md'),'edited after copying');
  await service.undo({id:copy.id});
  assert.equal(await fs.readFile(file('source.md'),'utf8'),'edited after copying');
});

test('the move rechecks the source identity after publishing and rolls back only its own destination', async t => {
  const {file,root,stateDir,service} = await fixture(t);
  await fs.writeFile(file('source.md'),'approved bytes');
  const script = `
    const [modulePath,root,stateDir] = process.argv.slice(1);
    const fs = require('node:fs/promises'), path = require('node:path');
    const originalLink = fs.link.bind(fs);
    fs.link = async (a,b) => {
      await originalLink(a,b);
      if(b === path.join(root,'target.md')){
        const source=path.join(root,'source.md');
        await fs.rename(source,path.join(root,'old.md')); await fs.writeFile(source,'approved bytes');
      }
    };
    (async()=>{
      const svc=await require(modulePath).createFileService({root,stateDir});
      const p=await svc.prepare({kind:'move',path:'source.md',to:'target.md'});
      await svc.apply({id:p.id});
    })().catch(e=>{if(e.code==='CONFLICT')process.exitCode=85;else{console.error(e);process.exitCode=1;}});
  `;
  const child=spawnSync(process.execPath,['-e',script,require.resolve('../desktop/files.cjs'),root,stateDir],{encoding:'utf8'});
  assert.equal(child.status,85,child.stderr);
  assert.equal((await service.history())[0].status,'conflict');
  assert.deepEqual((await fs.readdir(root)).sort(),['old.md','source.md']);
});

test('Windows native transfer preserves named streams and timestamps through move and undo', {skip:process.platform!=='win32'}, async t => {
  const {service,file} = await fixture(t);
  await fs.writeFile(file('raw.txt'),'sample');
  await fs.writeFile(file('raw.txt')+':synthetic-metadata','provenance');
  const fixed=new Date('2020-05-01T06:00:00Z');
  await fs.utimes(file('raw.txt'),fixed,fixed);
  const proposal=await service.prepare({kind:'move',path:'raw.txt',to:'archived.txt'});
  await service.apply({id:proposal.id});
  assert.equal(await fs.readFile(file('archived.txt')+':synthetic-metadata','utf8'),'provenance');
  assert.equal((await fs.stat(file('archived.txt'))).mtimeMs,fixed.getTime());
  await service.undo({id:proposal.id});
  assert.equal(await fs.readFile(file('raw.txt')+':synthetic-metadata','utf8'),'provenance');
  assert.equal((await fs.stat(file('raw.txt'))).mtimeMs,fixed.getTime());
});

for (const interruption of ['parked','linked']) {
  test('resumes a confirmed change after a process exits with its file '+interruption, async t => {
    const {service,file,root,stateDir} = await fixture(t);
    await fs.writeFile(file('test.txt'),'original');
    const script = `
      const [modulePath, root, stateDir, phase] = process.argv.slice(1);
      const fs = require('node:fs/promises');
      const op = phase === 'parked' ? 'rename' : 'link';
      const actual = fs[op].bind(fs);
      fs[op] = async (a,b,...args) => {
        const result = await actual(a,b,...args);
        if (phase === 'parked' ? b.endsWith('.old') : a.endsWith('.new')) process.exit(86);
        return result;
      };
      (async () => {
        const svc = await require(modulePath).createFileService({root,stateDir});
        const p = await svc.prepare({kind:'write',path:'test.txt',content:'changed'});
        await svc.apply({id:p.id});
      })().catch(e=>{console.error(e);process.exitCode=1});`;
    const child = spawnSync(process.execPath,['-e',script,require.resolve('../desktop/files.cjs'),root,stateDir,interruption],{encoding:'utf8'});
    assert.equal(child.status,86,child.stderr);
    const [entry] = await service.history();
    assert.equal(entry.status,'applying');
    await service.apply({id:entry.id});
    assert.equal((await service.read({path:'test.txt'})).text,'changed');
    assert.deepEqual(await fs.readdir(root),['test.txt']);
    await service.undo({id:entry.id});
    assert.equal((await service.read({path:'test.txt'})).text,'original');
  });
}
