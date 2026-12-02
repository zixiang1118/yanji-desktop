import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import files from '../desktop/files.cjs';
import computerFiles from '../desktop/computer-files.cjs';

const {createFileService} = files;
const {createComputerFileService} = computerFiles;
const win = process.platform === 'win32';
const project = fileURLToPath(new URL('../', import.meta.url));
const slash = p => p.replaceAll('\\','/');

async function scratch(t, parent) {
  const canonical = await fs.realpath(parent);
  const dir = await fs.mkdtemp(path.join(canonical,'yanji-synthetic-machine-'));
  t.after(async () => {
    const actual = await fs.realpath(dir);
    assert.equal(path.dirname(actual),canonical);
    assert.match(path.basename(actual),/^yanji-synthetic-machine-[A-Za-z0-9]+$/);
    await fs.rm(actual,{recursive:true,force:true});
  });
  return dir;
}

function localRow(location, serial = '1234ABCD') {
  return {DeviceID:path.parse(location).root.slice(0,2),DriveType:3,VolumeSerialNumber:serial};
}

async function fixture(t) {
  const dir = await scratch(t,os.tmpdir());
  const baseDir = path.join(dir,'课题');
  const privateDir = path.join(dir,'研迹本地状态');
  const stateDir = path.join(privateDir,'account-A');
  await fs.mkdir(baseDir);
  const options = {baseDir,stateDir,protectedPaths:[privateDir],enumerateDisks:async()=>[localRow(dir)]};
  const service = await createComputerFileService(options);
  return {dir,baseDir,privateDir,stateDir,options,service};
}

test('Windows inventory returns connected local volume roots through both directory entry points', {skip:!win}, async t => {
  const dir = await scratch(t,os.tmpdir());
  const service = await createComputerFileService({stateDir:path.join(dir,'journal')});
  const [roots,page] = await Promise.all([service.drives(),service.list({path:'/'})]);
  assert.deepEqual(roots,page);
  assert.ok(roots.drives.includes(slash(path.parse(dir).root)));
  assert.ok(roots.entries.every(e=>/^[A-Z]:\/$/.test(e.path) && e.type==='directory'));
  const file = path.join(dir,'独立笔记.txt');
  await fs.writeFile(file,'无课题也可访问');
  assert.equal((await service.read({path:file})).text,'无课题也可访问');
});

test('absolute and base-relative paths give the same read, search, replace, export and journal across sessions', {skip:!win}, async t => {
  const {dir,baseDir,service,options} = await fixture(t);
  const target = path.join(baseDir,'文稿.md');
  await fs.writeFile(target,'局部段落');
  const read = await service.read({path:target});
  assert.equal(read.path,slash(target));
  assert.equal((await service.read({path:'./文稿.md'})).hash,read.hash);
  assert.equal((await service.list()).entries[0].path,read.path);
  assert.equal((await service.search({query:'文稿'})).matches[0].path,read.path);
  const change = await service.prepare({kind:'replace',path:'文稿.md',oldText:'局部',newText:'调整后',expectedHash:read.hash});
  assert.equal((await service.apply({id:change.id})).path,slash(target));
  const outside = path.join(dir,'新笔记.md');
  const note = await service.prepareExport({path:'../新笔记.md',bytes:Buffer.from('科研笔记')});
  assert.equal((await service.apply({id:note.id})).path,slash(outside));
  service.revoke();
  await assert.rejects(service.drives(),{code:'SCOPE'});
  const restarted = await createComputerFileService({...options,baseDir:dir});
  assert.deepEqual((await restarted.history()).map(row=>row.path).sort(),[slash(target),slash(outside)].sort());
  await restarted.undo({id:change.id});
  assert.equal(await fs.readFile(target,'utf8'),'局部段落');
  await restarted.undo({id:note.id});
  await assert.rejects(fs.stat(outside),{code:'ENOENT'});
  const other = await createComputerFileService({...options,stateDir:path.join(dir,'account-B')});
  assert.deepEqual(await other.history(),[]);
  await assert.rejects(other.undo({id:change.id}),{code:'UNKNOWN'});
});

test('private paths and links stay inaccessible from both services even with a parent folder selected', {skip:!win}, async t => {
  const {dir,stateDir,baseDir,privateDir,service,options} = await fixture(t);
  const privateFile = path.join(privateDir,'permission.txt');
  await fs.writeFile(privateFile,'synthetic permissions');
  const alias = path.join(baseDir,'链接');
  await fs.symlink(privateDir,alias,'junction');
  await fs.link(privateFile,path.join(baseDir,'硬链接.txt'));
  const regular = await createFileService({root:dir,stateDir,protectedPaths:[privateDir]});
  await assert.rejects(createFileService({root:privateDir,stateDir,protectedPaths:[privateDir]}),{code:'SCOPE'});
  for (const api of [regular,service]) {
    const rel = file => api===service ? file : path.relative(dir,file);
    assert.ok(!(await api.list({path:api===service ? dir : ''})).entries.some(row=>row.name===path.basename(privateDir)));
    assert.ok(!(await api.list({path:rel(baseDir)})).entries.some(row=>row.name==='硬链接.txt'||row.name==='链接'));
    assert.equal((await api.search({path:api===service ? dir : '',query:'permission'})).matches.length,0);
    for (const file of [privateFile,path.join(alias,'permission.txt'),path.join(baseDir,'硬链接.txt')]) {
      await assert.rejects(api.read({path:rel(file)}),{code:'SCOPE'});
      await assert.rejects(api.prepare({kind:'write',path:rel(file),content:'blocked'}),{code:'SCOPE'});
    }
  }
  for (const value of ['//server/share/p.txt','\\\\.\\C:\\Windows\\x.txt','\\\\?\\C:\\x.txt','C:x.txt',
    '/Windows/x.txt','abc.txt:stream','NUL.txt','folder./x.txt','bad//path.txt']) {
    await assert.rejects(service.read({path:value}),{code:'SCOPE'});
  }
  const isolated = await createComputerFileService({...options,enumerateDisks: async()=>[{...localRow(dir),DriveType:4}]});
  assert.deepEqual((await isolated.drives()).entries,[]);
  await assert.rejects(isolated.read({path:privateFile}),{code:'SCOPE'});
});

test('same-disk and cross-disk transfers use one journal, check originals, and reverse after a working-folder change', {skip:!win}, async t => {
  const {dir,baseDir,options} = await fixture(t);
  const otherBase = process.env.YANJI_TEST_SECOND_VOLUME_DIR || project;
  const cross = path.parse(dir).root.toUpperCase() !== path.parse(otherBase).root.toUpperCase();
  if (!cross) t.diagnostic('项目与临时目录同盘，跨盘验证可通过 YANJI_TEST_SECOND_VOLUME_DIR 指定另一个可写盘符。');
  const other = await scratch(t,otherBase);
  const rows = [localRow(dir)];
  if (cross) rows.push(localRow(other,'99887766'));
  const conf = {...options,enumerateDisks:async()=>rows};
  const svc = await createComputerFileService(conf);
  const source = path.join(baseDir,'材料.txt');
  await fs.writeFile(source,'源材料');
  for (const [kind,dest] of [['rename',path.join(dir,'更名.txt')],['copy',path.join(other,'复制.txt')],['move',path.join(other,'迁移.txt')]]) {
    const p = await svc.prepare({kind,path:source,to:dest});
    assert.equal(p.before,slash(source));
    assert.equal(p.after,slash(dest));
    const done = await svc.apply({id:p.id});
    assert.equal(done.to,slash(dest));
    assert.equal(await fs.readFile(dest,'utf8'),'源材料');
    if (kind!=='copy') await assert.rejects(fs.stat(source),{code:'ENOENT'});
    const fresh = await createComputerFileService({...conf,baseDir:other});
    assert.ok((await fresh.history()).some(row=>row.id===p.id && row.status==='applied'));
    await fresh.undo({id:p.id});
    assert.equal(await fs.readFile(source,'utf8'),'源材料');
    await assert.rejects(fs.stat(dest),{code:'ENOENT'});
  }
  const taken = path.join(other,'已占.txt');
  const stale = await svc.prepare({kind:'move',path:source,to:taken});
  await fs.writeFile(taken,'外部文件');
  await assert.rejects(svc.apply({id:stale.id}),{code:'CONFLICT'});
  assert.equal(await fs.readFile(source,'utf8'),'源材料');
  assert.equal(await fs.readFile(taken,'utf8'),'外部文件');
  const originalDisk = rows[0].VolumeSerialNumber;
  const proposal = await svc.prepare({kind:'write',path:source,content:'更新'});
  rows[0].VolumeSerialNumber='FEED1234';
  await assert.rejects(svc.apply({id:proposal.id}),{code:'VOLUME_CHANGED'});
  rows[0].VolumeSerialNumber=originalDisk;
  await svc.apply({id:proposal.id});
  rows[0].VolumeSerialNumber='FEED1234';
  await assert.rejects(svc.undo({id:proposal.id}),{code:'VOLUME_CHANGED'});
  assert.equal(await fs.readFile(source,'utf8'),'更新');
});
