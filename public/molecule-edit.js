import { parseMoleculeSdf, MOLECULE_ELEMENTS } from './molecule-data.js';

const allowed = new Set(MOLECULE_ELEMENTS);
const valences = { H:[1], B:[3], C:[4], N:[3], O:[2], F:[1], Si:[4], P:[3,5], S:[2,4,6], Cl:[1], Br:[1], I:[1] };
const baseNote = '编辑草稿：保留原坐标与化学键，未补氢、优化几何或验证稳定性。';

/** A conservative topology check, never a chemistry validity certificate. */
export function moleculeEditWarnings(value, atomIndex) {
  const model = value?.atoms ? value : parseMoleculeSdf(value.sdf, value);
  const atom = model.atoms[atomIndex];
  if (!atom) return [baseNote];
  const bonds = model.bonds.filter(bond => bond.from === atomIndex || bond.to === atomIndex);
  if (bonds.some(bond => bond.order === 4)) return [baseNote, `原子 #${atomIndex+1} 位于芳香键环境，请检查芳香性和价态。`];
  const order = bonds.reduce((sum,bond)=>sum+bond.order,0), expected = valences[atom.element];
  const note = expected && !expected.includes(order)
    ? `原子 #${atomIndex+1} ${atom.element} 的键级总和为 ${order}，与常见中性价态 ${expected.join(' / ')} 不一致；请核对电荷、氢原子及成键。`
    : `原子 #${atomIndex+1} ${atom.element} 的键级总和为 ${order}；仍需核对电荷、构型与化学合理性。`;
  return [baseNote, note];
}

function removeAtomProperty(line, atomNumber) {
  // V2000 CHG/ISO/RAD lists use atom/value pairs. Keep other atoms unchanged.
  const match = /^M  (CHG|ISO|RAD)\s+(\d+)(.*)$/.exec(line);
  if (!match) return line;
  const values = match[3].trim().split(/\s+/).filter(Boolean).map(Number);
  if (values.length !== Number(match[2])*2 || values.some(value=>!Number.isInteger(value))) throw Error('结构中的电荷或同位素记录无效，无法安全替换原子。');
  const pairs=[];
  for(let i=0;i<values.length;i+=2)if(values[i]!==atomNumber)pairs.push([values[i],values[i+1]]);
  return pairs.length ? 'M  '+match[1]+String(pairs.length).padStart(3)+pairs.map(([index,value])=>String(index).padStart(4)+String(value).padStart(4)).join('') : null;
}

/** Replace exactly one atom without changing its coordinates or any bonds. */
export function replaceMoleculeAtom(value, atomIndex, element) {
  const model = parseMoleculeSdf(value?.sdf, value);
  if(!Number.isInteger(atomIndex)||atomIndex<0||atomIndex>=model.atomCount)throw Error('请选择一个有效的原子编号。');
  if(typeof element!=='string'||!allowed.has(element))throw Error('请选择有效的化学元素。');
  const previous=model.atoms[atomIndex].element;
  if(previous===element)return model;
  const lines=model.sdf.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n');
  const atomLine=lines[4+atomIndex].padEnd(69,' ');
  // Clear isotope mass difference, atom charge/radical, atom parity, explicit
  // hydrogen/valence hints at the changed atom; its topology and position stay.
  lines[4+atomIndex]=atomLine.slice(0,31)+element.padEnd(3)+' 0'+'  0'.repeat(5)+atomLine.slice(51);
  // Replacing an element may change stereochemical priorities. Do not preserve
  // an old global chiral assertion as a validation of this edited draft.
  lines[3]=lines[3].slice(0,12)+'  0'+lines[3].slice(15);
  const end=lines.findIndex((line,index)=>index>=4+model.atomCount+model.bondCount&&/^M  END\s*$/.test(line));
  if(end<0)throw Error('结构缺少结束标记。');
  const mol=lines.slice(0,end+1).map((line,index)=>index>=4+model.atomCount+model.bondCount?removeAtomProperty(line,atomIndex+1):line).filter(line=>line!==null);
  const title=(model.title.replace(/（已编辑）$/,'').slice(0,145)||'分子')+'（已编辑）';
  mol[0]=title;mol[1]='  Yanji edited draft 3D';mol[2]='User-edited draft; coordinates and bonds retained; not geometry optimized.';
  // All old SDF property blocks (CID, formula, SMILES, names, computed scores)
  // describe the original molecule and must not travel with the altered graph.
  const sdf=mol.join('\n')+'\n$$$$\n';
  const editLog=[...(model.editLog||[]),{atomIndex,from:previous,to:element}].slice(-50);
  return parseMoleculeSdf(sdf,{title,source:'edited',editLog});
}
