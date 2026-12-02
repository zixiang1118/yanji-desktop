// Original schematic coordinates and interpolation; these are not calculated
// reaction paths, transition-state geometries, energies, or physical times.
export const REACTION_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'sn2', title: 'SN2 亲核取代', subtitle: '羟基取代溴原子',
    equation: 'OH⁻ + CH₃Br → CH₃OH + Br⁻', totalCharge: -1,
    description: '氢氧根离子从溴原子的相反方向接近碳。C–O 成键与 C–Br 断键协同发生，不经过稳定的五配位中间体。',
    note: '甲基碳没有手性；这里用氢原子位置的翻转演示背面进攻的空间变化。虚线表示部分成键，不是稳定化学键。',
    sourceTitle: 'OpenStax · Organic Chemistry 11.2', sourceUrl: 'https://openstax.org/books/organic-chemistry/pages/11-2-the-sn2-reaction',
    steps: [
      { at: 0, title: '分开的反应物', detail: 'OH⁻ 和 CH₃Br 是两个分开的反应粒子。总电荷为 −1。' },
      { at: .25, title: '从背面接近', detail: '氧从 C–Br 键的反方向靠近碳，展示 SN2 所需的进攻方向。' },
      { at: .5, title: '成键与断键同步', detail: '绿色虚线是正在形成的 C–O 键，橙色虚线是正在断开的 C–Br 键。这是过渡态示意，不是可分离中间体。' },
      { at: .76, title: '形成产物', detail: 'C–O 已形成，C–Br 已断开；得到甲醇和溴离子。原子没有增加或消失。' },
      { at: 1, title: '产物分开', detail: '甲醇与 Br⁻ 分开，总电荷仍为 −1。动画中的距离与播放速度仅用于看清过程。' },
    ],
  }),
  Object.freeze({
    id: 'proton-transfer', title: '酸碱质子转移', subtitle: '氨从水中接受一个质子',
    equation: 'NH₃ + H₂O ⇌ NH₄⁺ + OH⁻', totalCharge: 0,
    description: '氨的氮接受水分子上的一个氢，水留下 OH⁻。这里展示可逆反应的正向过程。',
    note: '这是弱碱在水中的可逆平衡，通常多数氨仍未转化。把进度拖到终点只是看完一个示意事件，不代表完全反应或真实转化率。',
    sourceTitle: 'OpenStax · Chemistry 2e 14.1', sourceUrl: 'https://openstax.org/books/chemistry-2e/pages/14-1-bronsted-lowry-acids-and-bases',
    steps: [
      { at: 0, title: '氨和水', detail: '氨与水是两个中性分子，总电荷为 0。将要转移的氢保持同一原子编号。' },
      { at: .25, title: '彼此接近', detail: '水上的一个氢朝氨的氮靠近。模型把关注的原子排开，便于观察。' },
      { at: .5, title: '质子转移', detail: 'N–H 正在形成，原 O–H 正在断开。虚线与 δ 符号只是转移过程示意，不是计算得到的键级或部分电荷。' },
      { at: .76, title: '出现共轭离子', detail: '原来属于水的氢连接到氮，形成 NH₄⁺ 和 OH⁻，正负电荷相抵。' },
      { at: 1, title: '可逆反应的一侧', detail: '两种离子分开，总电荷仍为 0。实际水溶液中也存在反向质子转移。' },
    ],
  }),
]);

const defaults = Object.freeze({ version: 1, templateId: 'sn2', progress: 0, style: 'ball-stick', labels: true, background: 'white', speed: 1 });
export function safeReactionLabState(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('实验平台记录格式无效。');
  const state = { ...defaults };
  for (const key of Object.keys(defaults)) if (Object.hasOwn(value, key)) state[key] = value[key];
  if (state.version !== 1 || !REACTION_TEMPLATES.some(item => item.id === state.templateId)) throw Error('实验平台记录的版本或反应模板不受支持。');
  if (typeof state.progress !== 'number' || !Number.isFinite(state.progress) || state.progress < 0 || state.progress > 1) throw Error('反应演示进度无效。');
  if (!['ball-stick', 'spacefill'].includes(state.style) || !['white', 'dark'].includes(state.background) || typeof state.labels !== 'boolean' || ![.5, 1, 2].includes(state.speed)) throw Error('实验平台显示选项无效。');
  return state;
}
export function reactionTemplate(id) {
  const value = REACTION_TEMPLATES.find(item => item.id === id);
  if (!value) throw Error('未知反应模板。');
  return value;
}
const clamp = x => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = x => { const p = clamp(x); return p * p * (3 - 2 * p); };
const atom = (id, element, x, y, z, charge = 0, chargeLabel = '') => ({ id, element, x, y, z, charge, chargeLabel });
const bond = (from, to, kind = 'stable') => ({ from, to, kind });
function changingBonds(progress, oldPair, newPair) {
  if (progress <= .3) return [bond(...oldPair)];
  if (progress >= .7) return [bond(...newPair, 'formed')];
  return [bond(...oldPair, 'breaking'), bond(...newPair, 'forming')];
}

/** Deterministic atom-mapped educational frame; no chemistry engine is implied. */
export function reactionFrame(templateId, progress) {
  const template = reactionTemplate(templateId);
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1) throw Error('反应进度必须在 0 到 1 之间。');
  const p = progress, approach = ease(p / .3), change = ease((p - .3) / .4), leave = ease((p - .7) / .3);
  const transition = p > .3 && p < .7;
  const finished = p >= .7;
  let atoms, bonds;
  if (templateId === 'sn2') {
    const shift = -leave * .65;
    const ox = p < .3 ? lerp(-4.2, -2.4, approach) : lerp(-2.4, -1.43, change) + shift;
    const br = p < .3 ? 1.94 : lerp(1.94, 3.1, change) + leave * .7;
    atoms = [atom(0, 'C', shift, 0, 0)];
    for (let i = 0; i < 3; i++) { const angle = i * Math.PI * 2 / 3; atoms.push(atom(i + 1, 'H', shift + lerp(-.36, .36, change), 1.03 * Math.cos(angle), 1.03 * Math.sin(angle))); }
    atoms.push(atom(4, 'Br', br, 0, 0, finished ? -1 : transition ? null : 0, finished ? '−' : transition ? 'δ−' : ''));
    atoms.push(atom(5, 'O', ox, 0, 0, finished ? 0 : transition ? null : -1, finished ? '' : transition ? 'δ−' : '−'));
    atoms.push(atom(6, 'H', ox - .32, .89, 0));
    bonds = [bond(0, 1), bond(0, 2), bond(0, 3), bond(5, 6), ...changingBonds(p, [0, 4], [0, 5])];
  } else {
    const nx = -.35 * leave;
    const ox = p < .3 ? lerp(4.4, 2.8, approach) : 2.8 + 1.2 * leave;
    const hx = p < .3 ? ox - .97 : lerp(1.83, 1.02, change) + nx;
    atoms = [atom(0, 'N', nx, 0, 0, finished ? 1 : transition ? null : 0, finished ? '+' : transition ? 'δ+' : '')];
    for (let i = 0; i < 3; i++) { const angle = i * Math.PI * 2 / 3; atoms.push(atom(i + 1, 'H', nx - .34, .96 * Math.cos(angle), .96 * Math.sin(angle))); }
    atoms.push(atom(4, 'O', ox, 0, 0, finished ? -1 : transition ? null : 0, finished ? '−' : transition ? 'δ−' : ''));
    atoms.push(atom(5, 'H', hx, 0, 0));
    atoms.push(atom(6, 'H', ox + .25, .93, 0));
    bonds = [bond(0, 1), bond(0, 2), bond(0, 3), bond(4, 6), ...changingBonds(p, [4, 5], [0, 5])];
  }
  const stepIndex = p < .15 ? 0 : p < .35 ? 1 : p < .7 ? 2 : p < .9 ? 3 : 4;
  return { templateId, progress: p, atoms, bonds, totalCharge: template.totalCharge, transition, stepIndex, step: template.steps[stepIndex] };
}
