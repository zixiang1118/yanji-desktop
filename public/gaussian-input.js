import { MOLECULE_ELEMENTS, parseMoleculeSdf } from './molecule-data.js';

const options = pairs => Object.freeze(pairs.map(([value, label = value]) => Object.freeze({ value, label })));
export const GAUSSIAN_OPTIONS = Object.freeze({
  method: options([['B3LYP'], ['PBE1PBE', 'PBE0 (PBE1PBE)'], ['wB97XD', 'ωB97X-D']]),
  basis: options([['6-31G(d)', '6-31G(d) · H–Kr'], ['Def2SVP', 'def2-SVP · H–La、Hf–Rn'], ['Def2TZVP', 'def2-TZVP · H–La、Hf–Rn']]),
  solvent: options([['Gas', '气相'], ['Water', '水 (SMD)'], ['Acetonitrile', '乙腈 (SMD)'],
    ['Methanol', '甲醇 (SMD)'], ['Ethanol', '乙醇 (SMD)'], ['Toluene', '甲苯 (SMD)'], ['DiMethylSulfoxide', '二甲基亚砜 (SMD)']]),
  task: options([['opt-freq', '基态几何优化与频率'], ['sp', '基态单点能'], ['td', 'TD-DFT 垂直激发（10 个态）']]),
});

export const GAUSSIAN_DEFAULTS = Object.freeze({
  method: 'B3LYP', basis: '6-31G(d)', solvent: 'Gas', task: 'opt-freq', charge: 0, multiplicity: 1,
});

const atomicNumbers = new Map(MOLECULE_ELEMENTS.map((element, index) => [element, index + 1]));
const mdlChargeCodes = [0, 3, 2, 1, 0, -1, -2, -3];
const taskKeywords = { 'opt-freq': 'Opt Freq', sp: 'SP', td: 'TD(NStates=10)' };

function integer(value, label) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^[+-]?\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) {
    throw Error(`${label}必须是整数。`);
  }
  return Number(value);
}

function readStructure(source) {
  const model = typeof source === 'string' ? parseMoleculeSdf(source) : parseMoleculeSdf(source?.sdf, source);
  const lines = model.sdf.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const propertyStart = 4 + model.atomCount + model.bondCount;
  const properties = lines.slice(propertyStart, lines.findIndex((line, i) => i >= propertyStart && /^M  END\s*$/.test(line)));
  const charges = Array(model.atomCount).fill(0);
  const isotopes = new Map();
  const hasChargeProperties = properties.some(line => /^M  (CHG|RAD)\s/.test(line));
  for (const [i, atomLine] of lines.slice(4, 4 + model.atomCount).entries()) {
    if (!hasChargeProperties) {
      const chargeCode = Number(atomLine.slice(36, 39).trim());
      if (!Object.hasOwn(mdlChargeCodes, chargeCode)) throw Error('结构文件中的原子电荷编码无效。');
      charges[i] = mdlChargeCodes[chargeCode];
    }
    if (Number(atomLine.slice(34, 36).trim()) !== 0) {
      throw Error('结构使用相对同位素质量编码。请在 SDF 中用 M  ISO 指定同位素质量数后导入。');
    }
  }
  for (const line of properties.filter(line => /^M  (CHG|ISO)\s/.test(line))) {
    const [, kind, count, ...fields] = line.trim().split(/\s+/);
    if (!/^\d+$/.test(count) || fields.length !== 2 * Number(count)) throw Error(`结构中的 ${kind} 记录不完整。`);
    for (let i = 0; i < fields.length; i += 2) {
      const index = integer(fields[i], '原子编号') - 1;
      if (index < 0 || index >= model.atomCount) throw Error(`${kind} 指向不存在的原子。`);
      const value = integer(fields[i + 1], '结构属性');
      if (kind === 'CHG') charges[index] = value;
      else if (value >= atomicNumbers.get(model.atoms[index].element)) isotopes.set(index, value);
      else throw Error('结构中包含无效同位素质量数。');
    }
  }
  const counts = new Map();
  for (const { element } of model.atoms) counts.set(element, (counts.get(element) ?? 0) + 1);
  const symbols = [...counts.keys()].sort();
  const hillOrder = counts.has('C') ? ['C', ...(counts.has('H') ? ['H'] : []), ...symbols.filter(s => s !== 'C' && s !== 'H')] : symbols;
  const formula = hillOrder.map(symbol => symbol + (counts.get(symbol) === 1 ? '' : counts.get(symbol))).join('');
  return { model, formula, isotopes, hydrogenCount: counts.get('H') ?? 0, formalCharge: charges.reduce((sum, n) => sum + n, 0) };
}

export function inspectGaussianStructure(source) {
  const { model, formula, formalCharge, hydrogenCount } = readStructure(source);
  return { title: model.title, source: model.source, atomCount: model.atomCount, formula, formalCharge, hydrogenCount };
}

/** Prepare a Gaussian 16 input from reviewed explicit Cartesian coordinates in angstroms. */
export function buildGaussianInput(source, settings, jobId) {
  if (typeof jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(jobId)) throw Error('计算任务编号无效。');
  if (settings?.reviewed !== true) throw Error('请先核对结构的显式氢、质子化状态、构象和自旋。');
  const { model, formula, formalCharge, isotopes } = readStructure(source);
  const normalized = { ...GAUSSIAN_DEFAULTS, charge: formalCharge, reviewed: true };
  for (const [field, choices] of Object.entries(GAUSSIAN_OPTIONS)) {
    const value = settings[field] ?? normalized[field];
    if (!choices.some(choice => choice.value === value)) throw Error('所选计算设置已不可用，请重新选择。');
    normalized[field] = value;
  }
  const charge = integer(settings.charge ?? formalCharge, '总电荷');
  const multiplicity = integer(settings.multiplicity ?? normalized.multiplicity, '自旋多重度');
  const numbers = model.atoms.map(({ element }) => atomicNumbers.get(element));
  // Gaussian 16's built-in Def2 basis has a narrower element list than the BSE library.
  // https://www.conflex.co.jp/gaussian_support/basissets.php (built-in basis table)
  const usesDef2 = normalized.basis !== '6-31G(d)';
  const unsupported = numbers.some(z => usesDef2 ? (z > 57 && z < 72) || z > 86 : z > 36);
  if (unsupported) throw Error(`${normalized.basis} 内置基组的元素范围为 ${usesDef2 ? 'H–La、Hf–Rn' : 'H–Kr'}，请检查所选元素和基组。`);
  // The named Def2 route supplies its matched ECP for the supported heavy atoms.
  // Use the explicit electrons to bound the maximum possible multiplicity.
  const electrons = numbers.reduce((sum, z) => {
    let core = 0;
    if (usesDef2 && z > 36) core = z <= 54 ? 28 : z <= 57 ? 46 : 60;
    return sum + z - core;
  }, 0) - charge;
  if (electrons < 1 || multiplicity < 1 || multiplicity > electrons + 1 || (electrons - multiplicity + 1) % 2 !== 0) {
    throw Error(`当前基组和总电荷对应 ${electrons} 个电子参与计算，与当前自旋多重度不相容，请核对显式氢、电荷和自旋。`);
  }
  Object.assign(normalized, { charge, multiplicity });
  const { method, basis, solvent, task } = normalized;
  const route = [`#p ${method}/${basis}`, taskKeywords[task]];
  if (solvent !== 'Gas') route.push(`SCRF=(SMD,Solvent=${solvent})`);
  const xyz = model.atoms.map(({ element, x, y, z }, index) => {
    const symbol = isotopes.has(index) ? `${element}(Iso=${isotopes.get(index)})` : element;
    return `${symbol} ${x} ${y} ${z}`;
  });
  const text = [`%chk=yanji-${jobId}.chk`, route.join(' '), '', `YANJI-JOB ${jobId}`, '', `${charge} ${multiplicity}`, ...xyz, '', ''].join('\n');
  return { text, filename: `yanji-${jobId}.gjf`, settings: normalized, atomCount: model.atomCount, formula, route: route.join(' ') };
}
