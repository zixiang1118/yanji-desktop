import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseMoleculeSdf} from '../public/molecule-data.js';
import {replaceMoleculeAtom,moleculeEditWarnings} from '../public/molecule-edit.js';
import {savedMolecule} from '../public/molecule-viewer.js';

const sdf=readFileSync(new URL('../public/molecules/caffeine-2519.sdf',import.meta.url),'utf8');
const original={sdf,title:'咖啡因',source:'pubchem',cid:2519};

test('atom replacement changes one element while preserving coordinates and bonds',()=>{
  const before=parseMoleculeSdf(sdf,original),index=before.atoms.findIndex(atom=>atom.element==='H');
  const edited=replaceMoleculeAtom(original,index,'F');
  assert.equal(edited.atoms[index].element,'F');
  assert.deepEqual(edited.atoms.map(({x,y,z})=>({x,y,z})),before.atoms.map(({x,y,z})=>({x,y,z})));
  assert.deepEqual(edited.bonds,before.bonds);
  assert.deepEqual(edited.atoms.filter((_,i)=>i!==index),before.atoms.filter((_,i)=>i!==index));
  assert.equal(edited.source,'edited');assert.equal(edited.cid,undefined);assert.equal(edited.sourceUrl,undefined);
  assert.equal(edited.title,'咖啡因（已编辑）');assert.doesNotMatch(edited.sdf,/>\s*<|PUBCHEM|SMILES/);
  assert.deepEqual(edited.editLog,[{atomIndex:index,from:'H',to:'F'}]);
  assert.equal(original.sdf,sdf);
});

test('changed atoms lose old charge, isotope, radical and local valence hints while other atoms keep theirs',()=>{
  const lines=sdf.split('\n');
  const old=lines[4].padEnd(69,' ');
  lines[4]=old.slice(0,34)+' 2'+'  3  1  2  1  4'+old.slice(51);
  const input=lines.join('\n').replace('M  END','M  CHG  2   1   1   2  -1\nM  ISO  2   1  18   2  13\nM  RAD  2   1   2   2   1\nM  END');
  const model=parseMoleculeSdf(input,{source:'file',title:'Isotopes'});
  const edited=replaceMoleculeAtom(model,0,model.atoms[0].element==='N'?'O':'N');
  assert.match(edited.sdf,/M  CHG  1   2  -1/);assert.match(edited.sdf,/M  ISO  1   2  13/);assert.match(edited.sdf,/M  RAD  1   2   1/);
  assert.equal(edited.sdf.split('\n')[4].slice(34,51),' 0'+'  0'.repeat(5));
});

test('edited drafts and bounded edit logs survive save/backup validation without old provenance',()=>{
  const edited=replaceMoleculeAtom(original,0,'C');
  const saved=savedMolecule(edited),restored=parseMoleculeSdf(saved.sdf,JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored.editLog,edited.editLog);assert.equal(restored.source,'edited');assert.equal(restored.cid,undefined);
  assert.throws(()=>parseMoleculeSdf(saved.sdf,{...saved,editLog:[{atomIndex:9999,from:'O',to:'C'}]}));
  assert.throws(()=>parseMoleculeSdf(saved.sdf,{...saved,editLog:new Array(51).fill({atomIndex:0,from:'O',to:'C'})}));
});

test('invalid selections and elements fail without edits, while same element is a no-op',()=>{
  const before=parseMoleculeSdf(sdf,original);
  for(const index of [-1,0.5,9999,'0'])assert.throws(()=>replaceMoleculeAtom(original,index,'F'));
  for(const element of ['Xx','',null,'<script>'])assert.throws(()=>replaceMoleculeAtom(original,0,element));
  const unchanged=replaceMoleculeAtom(original,0,before.atoms[0].element);
  assert.equal(unchanged.sdf,sdf);assert.equal(unchanged.source,'pubchem');assert.equal(unchanged.cid,2519);
});

test('topology hints flag common valence mismatch without claiming chemical validation',()=>{
  const before=parseMoleculeSdf(sdf,original),index=before.atoms.findIndex(atom=>atom.element==='C');
  const edited=replaceMoleculeAtom(original,index,'H'),notes=moleculeEditWarnings(edited,index).join(' ');
  assert.match(notes,/草稿/);assert.match(notes,/键级总和/);assert.match(notes,/不一致|芳香/);
});
