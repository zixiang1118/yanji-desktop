import test from 'node:test';
import assert from 'node:assert/strict';
import { REACTION_TEMPLATES, reactionFrame, safeReactionLabState } from '../public/reaction-data.js';

test('reaction records retain atom identity and element counts throughout each schematic path',()=>{
  for(const template of REACTION_TEMPLATES){
    const initial=reactionFrame(template.id,0),identity=initial.atoms.map(atom=>[atom.id,atom.element]);
    for(let i=0;i<=100;i++){
      const frame=reactionFrame(template.id,i/100);
      assert.deepEqual(frame.atoms.map(atom=>[atom.id,atom.element]),identity);
      assert.equal(frame.totalCharge,template.totalCharge);
      const seen=new Set();
      for(const atom of frame.atoms)for(const axis of ['x','y','z'])assert.ok(Number.isFinite(atom[axis]));
      for(const bond of frame.bonds){assert.ok(frame.atoms[bond.from]&&frame.atoms[bond.to]);assert.notEqual(bond.from,bond.to);const key=[bond.from,bond.to].sort().join(':');assert.equal(seen.has(key),false);seen.add(key);}
    }
    for(const endpoint of [0,1]){
      const frame=reactionFrame(template.id,endpoint);
      assert.equal(frame.atoms.reduce((sum,atom)=>sum+atom.charge,0),template.totalCharge);
      assert.equal(frame.transition,false);
      assert.ok(frame.bonds.every(bond=>['stable','formed'].includes(bond.kind)));
    }
  }
});
test('SN2 replaces C–Br with C–O in one transition region, without a stable five-coordinate intermediate',()=>{
  const start=reactionFrame('sn2',0),middle=reactionFrame('sn2',.5),end=reactionFrame('sn2',1);
  assert.ok(start.bonds.some(bond=>bond.from===0&&bond.to===4));assert.equal(start.bonds.some(bond=>bond.to===5),false);
  assert.ok(end.bonds.some(bond=>bond.from===0&&bond.to===5));assert.equal(end.bonds.some(bond=>bond.to===4),false);
  assert.equal(middle.bonds.filter(bond=>bond.from===0&&bond.kind==='stable').length,3);
  assert.deepEqual(middle.bonds.filter(bond=>bond.kind!=='stable').map(bond=>bond.kind),['breaking','forming']);
  assert.equal(start.atoms[5].charge,-1);assert.equal(end.atoms[4].charge,-1);
});
test('proton transfer moves the same hydrogen from O to N and conserves total charge',()=>{
  const start=reactionFrame('proton-transfer',0),end=reactionFrame('proton-transfer',1);
  assert.equal(start.atoms[5].element,'H');assert.equal(end.atoms[5].element,'H');
  assert.ok(start.bonds.some(bond=>bond.from===4&&bond.to===5));assert.ok(end.bonds.some(bond=>bond.from===0&&bond.to===5));
  assert.equal(end.atoms[0].charge,1);assert.equal(end.atoms[4].charge,-1);
  assert.match(REACTION_TEMPLATES[1].equation,/⇌/);assert.match(REACTION_TEMPLATES[1].note,/多数氨仍未转化/);
});
test('saved lab data has a small fixed schema and rejects malformed or executable configuration',()=>{
  const state=safeReactionLabState({version:1,templateId:'proton-transfer',progress:.45,speed:2,labels:false,background:'dark',style:'spacefill',url:'https://bad.invalid',playing:true,script:'alert(1)'});
  assert.deepEqual(Object.keys(state).sort(),['background','labels','progress','speed','style','templateId','version']);
  assert.equal(state.progress,.45);assert.equal(state.speed,2);assert.equal(state.playing,undefined);
  for(const value of [null,[],{version:2},{templateId:'javascript:bad'},{progress:NaN},{progress:-.1},{progress:1.01},{speed:100},{labels:'yes'},{style:'custom'},{background:'url(x)'}])assert.throws(()=>safeReactionLabState(value));
  assert.throws(()=>reactionFrame('unknown',0));assert.throws(()=>reactionFrame('sn2',NaN));
});
