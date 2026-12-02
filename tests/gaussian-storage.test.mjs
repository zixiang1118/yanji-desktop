import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
import { buildGaussianInput, GAUSSIAN_DEFAULTS } from '../public/gaussian-input.js';
import { readGaussianProject, writeGaussianProject, exportGaussianProjects, prepareGaussianRestore, restoreGaussianProjects } from '../public/gaussian-store.js';

test('quantum jobs, original bytes, and experiment survive backup while stale edits and ID collisions preserve existing work', async () => {
  const project = { id: 'storage-project', name: '候选组', created: '2026-11-09', demo: false };
  const sdf = await readFile(new URL('../public/molecules/caffeine-2519.sdf', import.meta.url), 'utf8');
  const structure = { sdf, source: 'file', title: '参照物' };
  const settings = { ...GAUSSIAN_DEFAULTS, reviewed: true };
  const input = buildGaussianInput(structure, settings, 'job-a');
  // Byte-level equality matters for original files, including non-ASCII bytes and CRLF.
  const bytes = Uint8Array.from({ length: 32771 }, (_, index) => index % 256);
  const createdAt = new Date().toISOString();
  const record = {
    version: 1, objective: '比较长波位移', metric: 'uv',
    candidates: [{ id: 'ref', name: '参照物', role: 'reference', structure, activeLogId: 'result',
      jobs: [{ id: 'job-a', input: input.text, filename: input.filename, settings, createdAt,
        logs: [{ id: 'result', name: 'example.log', manual: false, createdAt, file: new Blob([bytes]) }] }],
      measurement: { uvNm: '280', conditions: '水', decision: '已测量', note: '' }
    }]
  };
  assert.equal((await readGaussianProject(project.id)).revision, null);
  const revision = await writeGaussianProject(project.id, null, record);
  await assert.rejects(writeGaussianProject(project.id, null, { ...record, objective: 'stale' }), /其他页面更新/);
  const exported = await exportGaussianProjects([project]);
  assert.equal(exported.length, 1);
  const portable = JSON.parse(JSON.stringify(exported));
  const [decoded] = prepareGaussianRestore(portable, [project], []);
  const decodedLog = decoded.snapshot.candidates[0].jobs[0].logs[0];
  assert.deepEqual(new Uint8Array(await decodedLog.file.arrayBuffer()), bytes);
  assert.equal(decoded.snapshot.candidates[0].measurement.uvNm, '280');
  const destination = 'restored-project';
  await restoreGaussianProjects([{ ...decoded, projectId: destination }]);
  assert.equal((await readGaussianProject(destination)).snapshot.objective, record.objective);
  await restoreGaussianProjects([{ projectId: project.id, snapshot: { ...record, objective: 'overwrite' } }]);
  assert.equal((await readGaussianProject(project.id)).revision, revision);
  assert.deepEqual(prepareGaussianRestore(portable, [project], [{ ...project, name: '不同课题' }]), []);
  portable[0].snapshot.candidates[0].jobs[0].input += 'unrelated geometry';
  assert.throws(() => prepareGaussianRestore(portable, [project], []), /不一致/);
  assert.deepEqual(await exportGaussianProjects([]), []);
});
