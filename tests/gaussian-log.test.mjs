import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGaussianLog, compareGaussianResults } from '../public/gaussian-log.js';

// Public regression data used for independent full-file checks:
// https://github.com/cclib/cclib-data/tree/master/Gaussian/Gaussian16
// https://github.com/cclib/cclib/tree/master/data/Gaussian/basicGaussian16
// The compact snippets below exercise the same printed Gaussian sections offline.
const tdRoute = '#p B3LYP/6-31G(d) TD(NStates=10) SCRF=(SMD,Solvent=Water)';
const banner = ' Entering Gaussian System, Link 0=g16';
const normal = ' Normal termination of Gaussian 16 at Mon Jan 01 10:00:00 2024.';
const failed = ' Error termination via Lnk1e in /g16/l9999.exe';
const td = (id, band, method=tdRoute) => [
  banner, ' --------', ' '+method, ' --------', ' YANJI-JOB '+id,
  ' Charge = 0 Multiplicity = 1', ' SCF Done: E(RB3LYP) = -76.0',
  ' Alpha  occ. eigenvalues --  -20.25155  -1.25760  -0.59393  -0.45972  -0.39262',
  ' Alpha virt. eigenvalues --    0.58190   0.69284',
  ' Dipole moment (field-independent basis, Debye):',
  '    X=0 Y=0 Z=1.7093 Tot=1.7093',
  ' Excited State 1: Singlet-A  2.001 eV  619.61 nm  f=0.0000',
  ' Excited State 2: Singlet-A  3.101 eV  '+band+' nm  f=0.4720',
  normal
].join('\n');
const ev = 27.211386245988;
test('reads logged observables with original 1-based references', () => {
  const text = td('candidate-1',399.13).replaceAll('\n','\r\n');
  const r = parseGaussianLog(text);
  assert.equal(r.jobId,'candidate-1');
  assert.deepEqual([r.method,r.basis,r.solvent,r.charge,r.multiplicity],['B3LYP','6-31G(d)','Water',0,1]);
  assert.equal(r.eligible,true);
  assert.equal(r.orbitals.alpha.homoEv,-0.39262*ev);
  assert.equal(r.orbitals.alpha.lumoEv,0.58190*ev);
  assert.deepEqual([r.orbitals.alpha.homoLine,r.orbitals.alpha.lumoLine],[8,9]);
  assert.deepEqual(r.dipole,{debye:1.7093,line:11});
  assert.deepEqual(r.transitions[1],{state:2,ev:3.101,nm:399.13,f:0.472,line:13});
  assert.equal(text.split(/\r?\n/)[r.statusLine-1],normal);
});

test('reference, two candidates and one failed job: only comparable bright bands get a delta', () => {
  const ref = parseGaussianLog(td('ref',390));
  for (const [id,nm] of [['a',405],['b',378]]) {
    const comparison = compareGaussianResults(ref,parseGaussianLog(td(id,nm)),'uv');
    assert.deepEqual(comparison,{comparable:true,reason:'',referenceValue:390,candidateValue:nm,delta:nm-390,unit:'nm'});
  }
  for (const [end,status] of [[failed,'error'],['','incomplete']]) {
    const result = parseGaussianLog(td('bad',690).replace(normal,end));
    assert.equal(result.status,status);
    assert.equal(result.eligible,false);
    assert.equal(compareGaussianResults(ref,result,'uv').delta,null);
  }
  for (const route of [tdRoute.replace('Water','Ethanol'),tdRoute.replace('SMD','PCM'),tdRoute.replace('10','3'),tdRoute.replace('6-31G(d)','Def2SVP')]) {
    assert.equal(compareGaussianResults(ref,parseGaussianLog(td('b',405,route)),'uv').comparable,false);
  }
});

test('retains the two spin channels and the latest electronic population only', () => {
  const text = td('r',391).replace(normal,[
    ' SCF Done: E(UHF) = -77.0',
    ' Alpha  occ. eigenvalues -- -0.41',
    ' Alpha virt. eigenvalues --  0.19',
    ' Beta  occ. eigenvalues -- -0.42',
    ' Beta virt. eigenvalues --  0.17',
    normal].join('\n'));
  const result = parseGaussianLog(text);
  assert.equal(result.dipole,null); assert.equal(result.transitions.length,0);
  assert.equal(result.orbitals.beta.homoEv,-0.42*ev);
  assert.ok(Math.abs(result.orbitals.alpha.gapEv-0.60*ev)<1e-12);
  assert.equal(compareGaussianResults(result,result,'gap').comparable,false);
  const overflow = parseGaussianLog(text.replace(' -0.41',' -0.41*********'));
  assert.equal(overflow.orbitals.alpha.homoEv,null);
});

test('Gaussian internal Opt Freq is linked; a failing frequency step or an imaginary mode excludes the job', () => {
  const first = [banner,' # HF/STO-3G Opt Freq',' YANJI-JOB opt1',' Charge = 0 Multiplicity = 1',' Optimization completed.',normal].join('\n');
  const second = [' Link1:  Proceeding to internal job step number  2.',
    ' #N Geom=AllCheck Guess=TCheck SCRF=Check GenChk RHF/STO-3G Freq',
    ' Charge = 0 Multiplicity = 1',' Low frequencies ---  -50.670   2.322',
    ' Frequencies --   2169.7613              4141.3837              4392.5759',normal].join('\n');
  const full = first+'\n'+second;
  const stable = parseGaussianLog(full);
  assert.deepEqual([stable.status,stable.jobId,stable.segments,stable.optimization,stable.imaginaryCount,stable.eligible],['normal','opt1',2,'completed',0,true]);
  assert.equal(parseGaussianLog(full.replace('2169.7613','-2169.7613')).eligible,false);
  assert.equal(parseGaussianLog(full.replace('Optimization completed.','Optimization stopped.')).eligible,false);
  assert.equal(parseGaussianLog(first+'\n'+second.replace(normal,failed)).status,'error');
  assert.equal(parseGaussianLog(full.replaceAll(normal,'')).status,'incomplete');
  assert.equal(parseGaussianLog(first+'\n'+second.replace(normal,'')).status,'incomplete');
  assert.equal(parseGaussianLog(first).status,'incomplete');
  assert.equal(parseGaussianLog(first+'\n'+second.replace('Freq','SP').replace('Frequencies --','No frequencies')).imaginaryCount,null);
});

test('does not merge separate jobs or invent missing quantities', () => {
  const first=td('one',400), second=td('two',450);
  const result=parseGaussianLog(first+'\n'+second);
  assert.equal(result.jobId,null); assert.deepEqual(result.jobIds,['one','two']);
  assert.equal(result.eligible,false);
  const missing=parseGaussianLog([banner,' # B3LYP/6-31G(d) Opt',' Charge = 0 Multiplicity = 1',normal].join('\n'));
  assert.equal(missing.optimization,'unconfirmed'); assert.equal(missing.orbitals.alpha,null);
  assert.equal(missing.dipole,null); assert.equal(missing.imaginaryCount,null);
  assert.throws(()=>parseGaussianLog('a random CSV file'),/Gaussian/);
});

test('handles Gaussian route wraps, unverified external parameters and orientation tables', () => {
  const text=td('atom-check',400).replace(tdRoute,'#p B3LYP/6-31G(d) TD(NStates=10) SCRF=(SMD,Solvent=Aceto\n nitrile)')
    .replace(' SCF Done:',[
      ' Standard orientation:', ' -------------------',' Center Atomic Atomic Coordinates (Angstroms)',
      ' Number Number Type X Y Z',' -------------------',' 1 8 0 1.0 -0.2 0',' 2 1 0 0.1 0.0 0.0',
      ' -------------------',' SCF Done:'].join('\n'));
  const result=parseGaussianLog(text);
  assert.deepEqual(result.atomicNumbers,[8,1]); assert.equal(result.solvent,'Acetonitrile');
  assert.equal(parseGaussianLog(text.replace('6-31G(d)','GenECP')).eligible,false);
});
