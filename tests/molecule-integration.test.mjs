import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { workbench } from '../public/figure-workbench.js';
import { savedMolecule } from '../public/molecule-viewer.js';
const sdf = await fs.readFile(new URL('../public/molecules/caffeine-2519.sdf',import.meta.url),'utf8');
const sample = {sdf,title:'咖啡因',source:'pubchem',cid:2519};

test('molecule chat and backup preserve original coordinates and canonical provenance',()=>{
  const original=savedMolecule({...sample,sourceUrl:'https://untrusted.invalid'});
  const roundtrip=workbench.safeMetadata(JSON.parse(JSON.stringify({moleculeModel:original})));
  assert.equal(roundtrip.moleculeModel.sdf,sdf);
  assert.deepEqual(roundtrip.moleculeModel,original);
  const html=workbench.outputMarkup(roundtrip,2,()=>{throw Error('Molecule should use its own card');});
  assert.match(html,/24 个原子 · 25 条键/);
  assert.match(html,/https:\/\/pubchem\.ncbi\.nlm\.nih\.gov\/compound\/2519/);
  assert.match(html,/data-action="fw-open-molecule"/);
  assert.match(html,/data-action="fw-download-molecule"/);
  assert.doesNotMatch(html,/untrusted|figure-check|figure-refine-actions|fw-feedback/);
});

test('molecule titles cannot inject markup and broken backup data is not accepted',()=>{
  const model={...sample,title:'<img src=x onerror=alert(1)>'};
  const html=workbench.outputMarkup({moleculeModel:model},0,()=> 'fallback');
  assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img src=x/);
  assert.throws(()=>workbench.safeMetadata({moleculeModel:{...sample,sdf:'invalid'}}));
  const invalid=workbench.outputMarkup({moleculeModel:{sdf:'invalid'}},0,()=> 'fallback');
  assert.match(invalid,/记录不完整/);assert.doesNotMatch(invalid,/fw-open-molecule/);
});

test('saving a molecule rolls back chat insertion if browser persistence fails',async()=>{
  const source=await fs.readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const from=source.indexOf('function insertMolecule(model){'),to=source.indexOf('\nworkbench.init(',from);
  assert.ok(from>=0&&to>from);
  const make=new Function('data','save',`const currentProject='',activePaperMetadata=()=>({}),uid=()=> 'new-chat',today=()=> '2026-10-25',go=()=>{},scrollConversation=()=>{};${source.slice(from,to)};return insertMolecule;`);
  const data={currentChat:'previous',chats:[]};
  assert.throws(()=>make(data,()=>false)(sample),/无法保存/);
  assert.deepEqual(data,{currentChat:'previous',chats:[]});
  const existing={id:'previous',messages:[{role:'user',text:'existing draft'}]};data.chats.push(existing);
  assert.throws(()=>make(data,()=>false)(sample),/无法保存/);
  assert.equal(existing.messages.length,1);
  make(data,()=>true)(sample);
  assert.equal(existing.messages.length,3);assert.equal(existing.messages.at(-1).moleculeModel.sdf,sdf);
});
