import test from 'node:test';
import assert from 'node:assert/strict';
import { GAUSSIAN_DEFAULTS, GAUSSIAN_OPTIONS, buildGaussianInput, inspectGaussianStructure } from '../public/gaussian-input.js';

const reviewed = { ...GAUSSIAN_DEFAULTS, reviewed: true };
const job = 'e17de528-9793-4a57-a2ac-69193b0b417b';
const oxygen = ['O', 0, 0, 0], h1 = ['H', 0, 0, 0.958], h2 = ['H', 0.926, 0, -0.24];
function structure(atoms = [oxygen, h1, h2], { title = 'Water', properties = [], bonds = [] } = {}) {
  const field = n => String(n).padStart(3);
  const xyz = atoms.map(([element, x, y, z, code = 0, mass = 0]) =>
    [x, y, z].map(n => n.toFixed(4).padStart(10)).join('') + ' ' + element.padEnd(3) + String(mass).padStart(2) + field(code) + '  0  0  0  0');
  return [title, '  YanJi3D', '', field(atoms.length) + field(bonds.length) + '  0     0  0  0  0  0999 V2000',
    ...xyz, ...bonds.map(b => b.map(field).join('')), ...properties, 'M  END', '$$$$', ''].join('\n');
}

test('preserves reviewed xyz, unique job title and complete Gaussian blank line delimiters', () => {
  const sdf = structure(undefined, { title: '#this should never be an instruction' });
  const input = buildGaussianInput({ sdf, title: '测试', source: 'file' }, reviewed, job);
  assert.equal(input.text, [
    '%chk=yanji-' + job + '.chk', '#p B3LYP/6-31G(d) Opt Freq', '', 'YANJI-JOB ' + job,
    '', '0 1', 'O 0 0 0', 'H 0 0 0.958', 'H 0.926 0 -0.24', '', '',
  ].join('\n'));
  assert.equal(input.filename, 'yanji-' + job + '.gjf');
  assert.deepEqual(inspectGaussianStructure(sdf), { title: '#this should never be an instruction',
    source: 'file', formula: 'H2O', atomCount: 3, hydrogenCount: 2, formalCharge: 0 });
});

test('ionic and open-shell states validate charge, multiplicity and electron parity', () => {
  const radical = structure([oxygen, h1]);
  assert.throws(() => buildGaussianInput(radical, reviewed, job), /9 个电子/);
  assert.match(buildGaussianInput(radical, { ...reviewed, multiplicity: '2' }, job).text, /\n0 2\n/);
  for (const charge of ['', false, NaN, 0.5, '0\n#p', 99]) {
    assert.throws(() => buildGaussianInput(radical, { ...reviewed, charge }, job));
  }
  for (const multiplicity of [-1, 0, 12, 1.5]) {
    assert.throws(() => buildGaussianInput(radical, { ...reviewed, multiplicity }, job));
  }
  const ion = structure([oxygen, h1], { properties: ['M  CHG  1   1  -1'] });
  assert.equal(inspectGaussianStructure(ion).formalCharge, -1);
  assert.match(buildGaussianInput(ion, { reviewed: true }, job).text, /\n-1 1\n/);
});

test('V2000 charge overrides, isotope notation and element coverage remain explicit', () => {
  const positiveO = ['O', 0, 0, 0, 3];
  assert.equal(inspectGaussianStructure(structure([positiveO, h1])).formalCharge, 1);
  assert.equal(inspectGaussianStructure(structure([positiveO, h1], { properties: ['M  CHG  1   1  -1'] })).formalCharge, -1);
  const heavy = structure(undefined, { properties: ['M  ISO  1   2   2'] });
  assert.match(buildGaussianInput(heavy, reviewed, job).text, /\nH\(Iso=2\) 0 0 0.958\n/);
  assert.throws(() => buildGaussianInput(structure([['C',0,0,0,0,1]]), reviewed, job), /同位素/);
  assert.throws(() => inspectGaussianStructure(structure(undefined, { properties: ['M  CHG  2   1   1'] })), /不完整/);
  assert.throws(() => inspectGaussianStructure(structure(undefined, { properties: ['M  ISO  1   4  20'] })), /不存在/);
  const hi = structure([['I',0,0,0], h1]);
  assert.throws(() => buildGaussianInput(hi, reviewed, job), /基组/);
  assert.match(buildGaussianInput(hi, { ...reviewed, basis: 'Def2SVP' }, job).text, /B3LYP\/Def2SVP/);
  assert.throws(() => buildGaussianInput(hi, { ...reviewed, basis: 'Def2SVP', multiplicity: 29 }, job), /多重度/);
  for (const element of ['Ce', 'Lu', 'U']) {
    assert.throws(() => buildGaussianInput(structure([[element,0,0,0]]), { ...reviewed, basis: 'Def2TZVP' }, job), /H–La、Hf–Rn/);
  }
  for (const [element, multiplicity] of [['K',2], ['Zn',1], ['Kr',1]]) {
    assert.match(buildGaussianInput(structure([[element,0,0,0]]), { ...reviewed, multiplicity, task: 'sp' }, job).route, /6-31G\(d\)/);
  }
});

test('each menu option exports only a whitelisted route and basis for supported elements', () => {
  for (const [key, choices] of Object.entries(GAUSSIAN_OPTIONS)) {
    for (const { value } of choices) assert.ok(buildGaussianInput(structure(), { ...reviewed, [key]: value }, job).route);
    assert.throws(() => buildGaussianInput(structure(), { ...reviewed, [key]: 'Opt\n--Link1--' }, job));
  }
  const td = buildGaussianInput(structure(), { ...reviewed, task:'td', solvent:'Water' }, job);
  assert.equal(td.route, '#p B3LYP/6-31G(d) TD(NStates=10) SCRF=(SMD,Solvent=Water)');
  assert.doesNotMatch(td.route, /\bOpt\b/);
});

test('requires review, validates real SDF rather than caller-supplied atoms and rejects unsafe IDs', () => {
  assert.throws(() => buildGaussianInput(structure(), GAUSSIAN_DEFAULTS, job), /核对/);
  for (const id of [undefined, '', '../H', 'a b', '#p', 'X\n%chk=x']) {
    assert.throws(() => buildGaussianInput(structure(), reviewed, id));
  }
  assert.throws(() => buildGaussianInput({ atoms: [oxygen], sdf: 'bad' }, reviewed, job));
  assert.throws(() => buildGaussianInput(structure().replace('YanJi3D','YanJi2D'), reviewed, job), /三维/);
});
