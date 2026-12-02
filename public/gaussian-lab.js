import { MAX_SDF_BYTES, MOLECULE_ELEMENTS, parseMoleculeSdf } from './molecule-data.js';
import { savedMolecule, openMoleculeViewer } from './molecule-viewer.js';
import { GAUSSIAN_OPTIONS, GAUSSIAN_DEFAULTS, buildGaussianInput, inspectGaussianStructure } from './gaussian-input.js';
import { parseGaussianLog, compareGaussianResults } from './gaussian-log.js';

const LIMIT_LOG = 16 * 1024 * 1024;
const METRICS = [
  {value:'gap', label:'闭壳层 HOMO–LUMO 能隙（eV）'},
  {value:'dipole', label:'偶极矩（D）'},
  {value:'uv', label:'最强计算跃迁波长（nm）'}
];
const DECISIONS = ['待决定', '优先验证', '暂缓', '已测试'];
const STATUS = {normal:'正常结束', error:'计算失败', incomplete:'日志未完整结束'};
let active = null;
let stylesheetReady;

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const options = (items, selected) => items.map(({value, label}) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('');
const num = (value, digits=3) => Number.isFinite(value) ? value.toFixed(digits) : '—';
const date = value => new Date(value).toLocaleString('zh-CN', {hour12:false});
const uid = () => crypto.randomUUID();
const fresh = () => ({version:1, objective:'', metric:'gap', candidates:[]});
const emptyMeasurement = () => ({uvNm:'', conditions:'', decision:'待决定', note:''});

function download(name, content, type='text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], {type});
  const link = document.createElement('a'), url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name.replace(/[\\/:*?"<>|]/g, '_');
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function activeRecord(candidate) {
  for (const job of candidate?.jobs || []) {
    const log = job.logs.find(item => item.id === candidate.activeLogId);
    if (log) return {job, log};
  }
  return null;
}

function evidenceLines(result, metric) {
  if (metric === 'dipole') return [result.dipole?.line].filter(Boolean);
  if (metric === 'uv') {
    const strongest = result.transitions.reduce((best, t) => best == null || t.f > best.f ? t : best, null);
    return [strongest?.line].filter(Boolean);
  }
  return [...new Set([result.orbitals.alpha?.homoLine, result.orbitals.alpha?.lumoLine].filter(Boolean))];
}

function methodName(value) {
  return String(value || '').toLowerCase().replace(/^([ru]|ro)(?=b3lyp|pbe|cam|wb97|m06|hf)/, '').replace(/[^a-z0-9]/g,'').replace(/^pbe0$/, 'pbe1pbe');
}

function checkAssociation(parsed, candidate, job) {
  if (parsed.jobIds?.length > 1) throw Error('此文件含有多个计算任务的标志，请分开原始日志后再导入。');
  if (parsed.jobId && parsed.jobId !== job.id) throw Error('日志中的 YANJI-JOB 属于另一个任务，请选择该任务后导入。');
  const s = job.settings;
  if (Number.isInteger(parsed.charge) && parsed.charge !== s.charge ||
      Number.isInteger(parsed.multiplicity) && parsed.multiplicity !== s.multiplicity)
    throw Error('日志中的电荷或自旋多重度与此任务不符，请核对输入文件。');
  if (parsed.atomicNumbers?.length) {
    const numbers = parseMoleculeSdf(candidate.structure.sdf, candidate.structure).atoms.map(a => MOLECULE_ELEMENTS.indexOf(a.element) + 1);
    if (numbers.sort((a,b) => a-b).join(',') !== [...parsed.atomicNumbers].sort((a,b) => a-b).join(','))
      throw Error('日志中原子的元素组成与此分子不符。');
  }
  if (parsed.method && methodName(parsed.method) !== methodName(s.method))
    throw Error('日志给出的计算方法与所选任务不符。请核对输入设置。');
  const basisName = v => String(v).toLowerCase().replace(/-/g,'').replace(/^631g\*$/, '631g(d)');
  if (parsed.basis && basisName(parsed.basis) !== basisName(s.basis))
    throw Error('日志给出的基组与所选任务不符。请核对输入设置。');
  const solventName = v => String(v).toLowerCase().replace(/[^a-z]/g,'').replace(/^dmso$/, 'dimethylsulfoxide');
  if (parsed.solvent && solventName(parsed.solvent) !== solventName(s.solvent))
    throw Error('日志给出的溶剂与所选任务不符。');
  if (parsed.route && (parsed.segments === 1 || parsed.eligible)) {
    const has = term => new RegExp('(?:^|\\s)'+term+'(?=[\\s=(]|$)','i').test(parsed.route);
    const kind = has('td') ? 'td' : has('opt') && has('freq') ? 'opt-freq' : 'sp';
    if (kind !== s.task || (kind === 'sp' && (has('opt') || has('freq')))) throw Error('日志给出的作业类型与选定的计算任务不符。');
  }
}

function stateLabel(result) {
  if (!result) return '未读取';
  if (result.status !== 'normal') return STATUS[result.status] || '状态未知';
  if (result.optimization === 'unconfirmed') return '优化未确认收敛';
  if (result.imaginaryCount > 0) return `检出 ${result.imaginaryCount} 个虚频`;
  return '正常结束';
}

function shell(projectName) {
  return `<dialog aria-labelledby="gl-title"><header class="gl-header modal-header">
    <span class="folder-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg></span>
    <div><h2 id="gl-title">量子化学计算</h2><p class="gl-project">${esc(projectName || '当前课题')}</p></div>
    <button type="button" class="icon-button" data-gl="close" aria-label="关闭量子化学计算" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button></header>
    <nav class="tabs" aria-label="量子化学工作区"><button type="button" data-gl="work">结构与计算</button><button type="button" data-gl="compare">候选对照</button></nav>
    <div class="gl-scroll"><div data-gl="body"></div></div>
    <footer><span>Gaussian · 本机课题记录</span><output data-gl="status" role="status" aria-live="polite"></output></footer></dialog>`;
}

function structureForm(models, first) {
  const choices = models.map((model, i) => ({value:String(i), label:model.title || `结构 ${i+1}`}));
  return `<section class="gl-card"><h3>添加分子</h3><form data-form="structure" class="gl-form">
    ${choices.length ? `<label>结构来源<select name="source">${options([{value:'file',label:'本机三维 SDF / MOL 文件'}, ...choices], 'file')}</select></label>` : ''}
    <label data-file-field>结构文件<input type="file" name="structureFile" accept=".sdf,.mol"></label>
    <label>分子名称<input name="name" maxlength="100" placeholder="默认使用结构文件中的名称"></label>
    <label>比较角色<select name="role">${options([{value:'reference',label:'参照物'},{value:'candidate',label:'候选物'}], first ? 'reference' : 'candidate')}</select></label>
    <button class="gl-primary" type="submit">添加到课题</button></form>
    <details><summary>准备氢原子与构象</summary><p>导入含完整显式氢的单个三维 V2000 结构。需要补氢或生成不同构象时，可在安装 RDKit 的工作站运行 <code>python gaussian-prepare.py 分子.sdf</code>，再导入选定构象。</p><a href="${new URL('./gaussian-prepare.py', import.meta.url).href}" download>下载构象准备脚本</a></details></section>`;
}

function settingsForm(candidate, structure) {
  const previous = candidate.jobs.at(-1)?.settings;
  const fields = {...GAUSSIAN_DEFAULTS, charge:structure.formalCharge ?? 0, ...previous};
  const select = (key, label) => `<label>${label}<select name="${key}">${options(GAUSSIAN_OPTIONS[key], fields[key])}</select></label>`;
  return `<section class="gl-card"><h3>准备 Gaussian 输入</h3><form data-form="job" class="gl-form">
    <div class="gl-fields">${select('task','计算任务')}${select('method','方法')}${select('basis','基组')}${select('solvent','溶剂')}
    <label>总电荷<input name="charge" type="number" step="1" required value="${esc(fields.charge)}"></label>
    <label>自旋多重度<input name="multiplicity" type="number" step="1" min="1" required value="${esc(fields.multiplicity)}"></label></div>
    <p class="gl-hint">输入沿用当前结构的坐标。优化后做单点或 TD 计算时，请从已收敛作业导出优化后的三维 SDF，再以该构象建立任务。</p>
    <label class="gl-check"><input type="checkbox" name="reviewed" required><span>我已核对显式氢、构象、电荷与多重度，并确认选用的几何结构适合此任务。</span></label>
    <div><button class="gl-primary" type="submit">生成并下载 .gjf</button></div></form></section>`;
}

function evidenceLink(value, line) {
  return `${num(value)}${line ? ` <button class="gl-line" type="button" data-line="${line}">L${line}</button>` : ''}`;
}

function resultDetails(result, log) {
  if (!result) return '<p class="gl-hint">原日志未能解析，请查看文件。</p>';
  const sourceLine = n => n ? ` <button class="gl-line" type="button" data-line="${n}">L${n}</button>` : '';
  const spin = (name, o) => o ? `<tr><th scope="row">${name}</th><td>${evidenceLink(o.homoEv,o.homoLine)}</td><td>${evidenceLink(o.lumoEv,o.lumoLine)}</td><td>${num(o.gapEv)}</td></tr>` : '';
  return `<div class="gl-result"><p><strong>${esc(stateLabel(result))}</strong>${sourceLine(result.statusLine)} · ${esc(result.method || '方法未识别')} / ${esc(result.basis || '基组未识别')} · ${esc(result.solvent || '溶剂未识别')}${sourceLine(result.routeLine)}</p>
    <p class="gl-hint">${log.manual ? '原日志无任务标志，已由用户核对关联。' : '已核对日志中的任务标志。'} 文件中的行号可打开原始片段。</p>
    ${result.warnings?.length ? `<ul class="gl-warning">${result.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <div class="gl-table-wrap"><table><thead><tr><th>轨道 / eV</th><th>HOMO</th><th>LUMO</th><th>能隙</th></tr></thead><tbody>
    ${spin('α', result.orbitals.alpha)}${spin('β', result.orbitals.beta) || ''}${!result.orbitals.alpha && !result.orbitals.beta ? '<tr><td colspan="4">未提取到前线轨道</td></tr>' : ''}</tbody></table></div>
    <p>偶极矩（D）　${evidenceLink(result.dipole?.debye, result.dipole?.line)}　 ·　 虚频个数　${result.imaginaryCount ?? '—'}</p>
    ${result.frequencyRows?.length ? `<details><summary>振动频率及来源（cm⁻¹）</summary><div class="gl-freq">${result.frequencyRows.map(r=>`<p>${r.values.map(v=>num(v,2)).join('　')}${sourceLine(r.line)}</p>`).join('')}</div></details>` : ''}
    ${result.transitions.length ? `<details><summary>激发态跃迁（${result.transitions.length}）</summary><div class="gl-table-wrap"><table><thead><tr><th>态</th><th>能量 / eV</th><th>波长 / nm</th><th>振子强度 f</th><th>来源</th></tr></thead><tbody>
      ${result.transitions.map(t => `<tr><td>${esc(t.state)}</td><td>${num(t.ev)}</td><td>${num(t.nm,2)}</td><td>${num(t.f,4)}</td><td><button type="button" class="gl-line" data-line="${t.line}">L${t.line}</button></td></tr>`).join('')}</tbody></table></div></details>` : ''}
    <div data-gl="source-lines" class="gl-lines" hidden></div></div>`;
}

function measurementForm(candidate) {
  const m = candidate.measurement;
  return `<section class="gl-card"><h3>实验与合成决定</h3><form data-form="measurement" class="gl-form"><div class="gl-fields">
    <label>实测 UV–Vis 吸收峰（nm）<input name="uvNm" type="number" step="any" min="0.000001" value="${esc(m.uvNm)}"></label>
    <label>验证顺序<select name="decision">${options(DECISIONS.map(x=>({value:x,label:x})),m.decision)}</select></label></div>
    <label>实测条件<input name="conditions" maxlength="300" value="${esc(m.conditions)}" placeholder="例如溶剂、温度和浓度"></label>
    <label>其他实测性质、选择依据或记录编号<textarea name="note" maxlength="1800" rows="2">${esc(m.note)}</textarea></label>
    <div><button type="submit">保存实验记录</button></div></form></section>`;
}

export function openGaussianLab({projectName, models=[], saved, onSave, onExplain}={}) {
  active?.close();
  if (!stylesheetReady) {
    const link = document.createElement('link');
    link.rel='stylesheet'; link.href=new URL('./gaussian-lab.css', import.meta.url).href; link.dataset.gaussianStyle='';
    stylesheetReady=new Promise(resolve=>{
      link.onload=resolve;
      link.onerror=()=>{link.remove(); stylesheetReady=null; resolve();};
    });
    document.head.append(link);
  }
  let state = saved || fresh();
  let tab='work', selected=state.candidates[0]?.id, selectedJob=null, selectedLog=null, showAdd=!selected;
  let busy=false, explaining=false, closed=false, explanation='', pending=null;
  const results=new Map(), errors=new Map(), events=new AbortController();
  const previousFocus=document.activeElement, root=document.createElement('div');
  root.id='gaussian-lab-root'; root.innerHTML=shell(projectName); document.body.append(root);
  const dialog=root.querySelector('dialog'), get=key=>root.querySelector(`[data-gl="${key}"]`);
  const current=()=>state.candidates.find(c=>c.id===selected);
  const jobOf=()=>current()?.jobs.find(j=>j.id===selectedJob) || current()?.jobs.at(-1);
  const logOf=()=>jobOf()?.logs.find(l=>l.id===selectedLog) || jobOf()?.logs.at(-1);

  function status(text, error=false) {
    get('status').textContent=text;
    get('status').classList.toggle('gl-error',error);
  }

  async function run(operation) {
    if (closed || busy) return;
    busy = true;
    // Avoid a second click racing a write, including clicks from another open panel.
    get('body').inert=true;
    try { await operation(); }
    catch (error) { if (!closed && error?.name !== 'AbortError') status(error.message || '操作未完成。',true); }
    finally { busy=false; if (!closed) get('body').inert=false; }
  }

  async function save(change) {
    const next=structuredClone(state);
    change(next);
    if (!onSave) throw Error('当前课题无法保存。');
    await onSave(next);
    state=next; explanation='';
  }

  async function readLog(log) {
    if (!log || results.has(log.id) || errors.has(log.id)) return;
    try {
      const candidate=state.candidates.find(c=>c.jobs.some(job=>job.logs.some(l=>l.id===log.id)));
      const job=candidate.jobs.find(j=>j.logs.some(l=>l.id===log.id));
      const parsed=parseGaussianLog(await log.file.text());
      checkAssociation(parsed,candidate,job);
      if (!parsed.jobId && !log.manual) throw Error('原文件缺少任务标志和人工关联记录，请重新核对导入。');
      results.set(log.id,parsed);
    }
    catch (err) { errors.set(log.id,err.message); }
  }

  function rows() {
    const ref=state.candidates.find(c=>c.role==='reference');
    const reference=results.get(ref?.activeLogId);
    return state.candidates.map(c => {
      const record=activeRecord(c), result=results.get(c.activeLogId);
      let comparison, reason;
      if (!result) reason = errors.get(c.activeLogId) || '尚无可读日志';
      else if (!ref || !reference) reason='需要参照物的计算日志';
      else comparison=compareGaussianResults(reference,result,state.metric);
      return {c, record, result, comparison, reason:reason || comparison?.reason};
    });
  }

  function comparisonPanel() {
    const items=rows(), canExplain=items.some(r=>r.c.role==='candidate' && r.comparison?.comparable);
    const comparable=items.filter(r=>r.c.role==='candidate' && r.comparison?.comparable);
    const uvLead=state.metric==='uv' ? comparable.sort((a,b)=>b.comparison.delta-a.comparison.delta)[0] : null;
    const shift=uvLead?.comparison.delta;
    return `<div class="gl-comparison"><section class="gl-card"><h3>筛选目标</h3><form data-form="objective" class="gl-form">
      <label>希望优先合成或测试什么样的分子？<textarea name="objective" rows="2" maxlength="800" placeholder="例如在相同溶剂中，筛选较参照物吸收红移的同骨架分子">${esc(state.objective)}</textarea></label>
      <div class="gl-inline"><label>比较指标<select name="metric">${options(METRICS,state.metric)}</select></label><button type="submit">应用并保存</button></div></form></section>
      <section class="gl-card"><h3>参照物与候选物</h3><p class="gl-hint">差值为候选减去参照。请结合目标性质、构象和实验条件解释趋势。计算跃迁波长与实测峰值分别记录。</p>
      ${uvLead ? `<p class="gl-trend">${shift>0 ? `${esc(comparable.filter(r=>r.comparison.delta===shift).map(r=>r.c.name).join('、'))} 的最强计算跃迁比参照物长 ${num(shift,2)} nm，在可比候选中向长波移动最多。若筛选目标为红移，可优先验证。` : '在可比候选中，最强计算跃迁均未比参照物向长波移动。'}</p>` : ''}
      <div class="gl-table-wrap"><table class="gl-comparison-table"><thead><tr><th>分子</th><th>比较值</th><th>差值</th><th>实测峰 / nm</th><th>合成决定</th><th>依据</th></tr></thead><tbody>
      ${items.map(({c,record,result,comparison:p,reason}) => `<tr><th scope="row"><button type="button" class="gl-line" data-pick="${esc(c.id)}">${esc(c.name)}</button><small>${c.role==='reference'?'参照物':'候选物'}</small></th>
        <td data-label="比较值">${p?.comparable? num(p.candidateValue)+' '+esc(p.unit) : '—'}</td><td data-label="差值">${p?.comparable && c.role!=='reference' ? num(p.delta)+' '+esc(p.unit) : '—'}</td><td data-label="实测峰 / nm">${esc(c.measurement.uvNm || '—')}</td><td data-label="合成决定">${esc(c.measurement.decision)}</td>
        <td data-label="依据">${p?.comparable ? esc(record?.log.name)+' · '+evidenceLines(result,state.metric).map(n=>'L'+n).join('、') : esc(reason || '尚不可比')}</td></tr>`).join('') || '<tr><td colspan="6">先在“结构与计算”添加一个参照物和候选物。</td></tr>'}</tbody></table></div>
      ${onExplain ? `<div class="gl-explain"><p class="gl-hint">点击后会向当前配置的模型发送筛选目标、分子名称和可比计算摘要。结构文件及原日志保留在本机。</p><button type="button" data-gl="explain"${canExplain && state.objective ? '' : ' disabled'}>AI 解释可比结果</button>${explanation ? `<p class="gl-answer">${esc(explanation)}</p>` : ''}</div>` : ''}</section></div>`;
  }

  function history(candidate, job, log) {
    if (!job) return '';
    const result=results.get(log?.id);
    return `<section class="gl-card"><h3>任务与原始日志</h3><div class="gl-form"><label>计算任务<select data-gl="job-choice">${options(candidate.jobs.map((j,i)=>({value:j.id,label:`${i+1}. ${j.settings.method}/${j.settings.basis} · ${j.settings.task} · ${date(j.createdAt)}`})),job.id)}</select></label>
      <div class="gl-actions"><button type="button" data-gl="download-input">下载此任务 .gjf</button><button type="button" data-gl="remove-job">删除此任务</button></div>
      <div class="gl-drop" data-gl="drop"><label>导入 Gaussian 计算日志<input type="file" data-gl="log-file" accept=".log,.out"></label><span>可拖入 .log 或 .out，最大 16 MiB</span></div>
      ${pending ? `<div class="gl-review"><strong>该日志没有研迹任务标志</strong><p>${esc(pending.name)} · ${esc(pending.result.method || '未知方法')} / ${esc(pending.result.basis || '未知基组')} · 电荷 ${pending.result.charge ?? '—'} · 多重度 ${pending.result.multiplicity ?? '—'}</p><label class="gl-check"><input type="checkbox" data-gl="manual-check"><span>我已对照原始输入、分子构象与计算条件，确认此日志属于当前分子和任务。</span></label><div class="gl-actions"><button type="button" data-gl="confirm-log">确认关联并保存</button><button type="button" data-gl="cancel-log">取消导入</button></div></div>` : ''}
      ${log ? `<label>已导入日志<select data-gl="log-choice">${options(job.logs.map(l=>({value:l.id,label:l.name+' · '+date(l.createdAt)+(candidate.activeLogId===l.id?' · 用于对照':'')})),log.id)}</select></label>
      <div class="gl-actions"><button type="button" data-gl="download-log">下载原始日志</button>${candidate.activeLogId!==log.id ? '<button type="button" data-gl="use-log">使用此日志对照</button>' : '<span class="gl-hint">当前对照使用此日志</span>'}<button type="button" data-gl="remove-log">删除此日志</button></div>
      ${resultDetails(result,log)}${errors.has(log.id) ? `<p class="gl-warning">${esc(errors.get(log.id))}</p>` : ''}` : ''}</div></section>`;
  }

  function render() {
    if (closed) return;
    for (const key of ['work','compare']) get(key).setAttribute('aria-current',key===tab ? 'page':'false');
    if (tab==='compare') {get('body').innerHTML=comparisonPanel(); return;}
    const c=current();
    let main='';
    if (showAdd || !c) main=structureForm(models,!state.candidates.length);
    else {
      const info=inspectGaussianStructure(c.structure), job=jobOf(), log=logOf();
      main=`<section class="gl-summary"><div><span class="gl-hint">${c.role==='reference'?'参照物':'候选物'}</span><h3>${esc(c.name)}</h3><p>${esc(info.formula)} · ${info.atomCount} 个原子 · ${info.hydrogenCount} 个显式氢</p></div>
      <div class="gl-actions"><button type="button" data-gl="view-model">核对三维结构</button>${c.role==='reference'?'':'<button type="button" data-gl="set-reference">设为参照物</button>'}<button type="button" data-gl="remove-candidate">移除分子</button></div></section>
      ${settingsForm(c,info)}${history(c,job,log)}${measurementForm(c)}`;
    }
    get('body').innerHTML=`<div class="gl-grid${state.candidates.length ? '' : ' gl-empty'}"><aside${state.candidates.length ? '' : ' hidden'}><div class="gl-side-head"><h3>课题分子</h3><span>${state.candidates.length}</span></div>
      <button class="gl-add" type="button" data-gl="add">＋ 添加分子</button><div class="gl-candidates">
      ${state.candidates.map(c=>`<button type="button" data-pick="${esc(c.id)}" aria-pressed="${!showAdd && selected===c.id}"><strong>${esc(c.name)}</strong><small>${c.role==='reference'?'参照物':'候选物'} · ${c.jobs.length} 个任务</small></button>`).join('')}</div></aside><div class="gl-main">${main}</div></div>`;
  }

  async function chooseCandidate(id) {
    selected=id; tab='work'; showAdd=false; pending=null;
    const record=activeRecord(current());
    selectedJob=record?.job.id; selectedLog=record?.log.id;
    await readLog(logOf()); render();
  }

  async function keepLog(candidate, job, imported) {
    const id=uid();
    await save(next => {
      const molecule=next.candidates.find(c=>c.id===candidate.id);
      molecule.jobs.find(j=>j.id===job.id).logs.push({
        id, name:imported.name, file:imported.file, manual:!imported.result.jobId, createdAt:new Date().toISOString()
      });
      molecule.activeLogId=id;
    });
    results.set(id,imported.result); selectedJob=job.id; selectedLog=id; pending=null;
    render(); status('已保存原始日志并更新候选对照。');
  }

  async function importFile(file) {
    const c=current(), job=jobOf();
    if (!file || !job) return;
    if (!/\.(log|out)$/i.test(file.name) || !file.size || file.size>LIMIT_LOG) throw Error('请选择 16 MiB 以内的 Gaussian .log 或 .out 文件。');
    if (job.logs.length>=8) throw Error('单个计算任务最多保存 8 份日志。');
    pending=null;
    const result=parseGaussianLog(await file.text());
    checkAssociation(result,c,job);
    const imported={file:file.slice(), name:file.name, result};
    if (!result.jobId) {pending=imported; render(); status('请核对没有任务标志的日志。'); return;}
    await keepLog(c,job,imported);
  }

  function bind(type, fn) {
    root.addEventListener(type,fn,{signal:events.signal});
  }

  bind('submit', event=>{
    const form=event.target;
    if (!form.dataset.form) return;
    event.preventDefault();
    void run(async()=>{
      const data=new FormData(form), text=key=>String(data.get(key) ?? '').trim(), c=current();
      if (form.dataset.form==='structure') {
        if (state.candidates.length>=32) throw Error('每个课题最多保存 32 个分子。');
        const source=text('source'); let model;
        if (source==='' || source==='file') {
          const f=data.get('structureFile');
          if (!f?.size || !/\.(sdf|mol)$/i.test(f.name) || f.size>MAX_SDF_BYTES) throw Error('请选择 256 KiB 以内的三维 V2000 .sdf 或 .mol 文件。');
          model=savedMolecule({sdf:await f.text()});
        } else model=savedMolecule(models[Number(source)]);
        inspectGaussianStructure(model);
        const id=uid(), role=text('role');
        await save(next=>{
          if (role==='reference') next.candidates.forEach(item=>{item.role='candidate';});
          next.candidates.push({id,name:(text('name') || model.title).slice(0,100),role,structure:model,jobs:[],activeLogId:null,measurement:emptyMeasurement()});
        });
        await chooseCandidate(id); status('结构已保存到课题。');
      } else if (form.dataset.form==='job') {
        if (c.jobs.length>=20) throw Error('每个分子最多保存 20 个任务。');
        const settings={...Object.fromEntries(data), charge:Number(data.get('charge')), multiplicity:Number(data.get('multiplicity')), reviewed:data.has('reviewed')};
        const id=uid(), input=buildGaussianInput(c.structure,settings,id);
        await save(next=>next.candidates.find(item=>item.id===c.id).jobs.push({id,input:input.text,filename:input.filename,settings:input.settings,createdAt:new Date().toISOString(),logs:[]}));
        selectedJob=id; selectedLog=null; pending=null;
        download(input.filename,input.text); render(); status('已生成输入文件。请在已获授权的 Gaussian 工作站运行，再导入原始日志。');
      } else if (form.dataset.form==='objective') {
        await save(next=>{next.objective=text('objective'); next.metric=text('metric');});
        render(); status('已保存筛选目标与比较指标。');
      } else if (form.dataset.form==='measurement') {
        await save(next=>{next.candidates.find(item=>item.id===c.id).measurement={uvNm:text('uvNm'), conditions:text('conditions'), decision:text('decision'), note:text('note')};});
        render(); status('已保存实验与合成决定。');
      }
    });
  });

  bind('change', event=>void run(async()=>{
    const el=event.target;
    if (el.name==='source') el.form.querySelector('[data-file-field]').hidden=el.value!=='file';
    if (el.dataset.gl==='log-file') {
      const file=el.files[0]; el.value='';
      await importFile(file);
    }
    if (el.dataset.gl==='job-choice' || el.dataset.gl==='log-choice') {
      if (el.dataset.gl==='job-choice') {selectedJob=el.value; selectedLog=null;}
      else selectedLog=el.value;
      pending=null; await readLog(logOf()); render();
    }
  }));
  bind('dragover',e=>{if(e.target.closest('[data-gl="drop"]')) e.preventDefault();});
  bind('drop',e=>{if(e.target.closest('[data-gl="drop"]')){e.preventDefault(); void run(()=>importFile(e.dataTransfer.files[0]));}});
  bind('click', event=>{
    const b=event.target.closest('button');
    if (!b || b.disabled || b.type==='submit') return;
    if (b.dataset.gl==='close') {if (!busy || explaining) close(); return;}
    void run(async()=>{
      const c=current(), job=jobOf(), log=logOf(), action=b.dataset.gl;
      if (b.dataset.pick) {await chooseCandidate(b.dataset.pick); return;}
      if (b.dataset.line) {
        const n=Number(b.dataset.line), lines=(await log.file.text()).split(/\r\n|\r|\n/);
        const box=get('source-lines');
        box.textContent=lines.slice(Math.max(0,n-3),n+2).map((v,i)=>`${Math.max(1,n-2)+i}　${v}`).join('\n');
        box.hidden=false; box.scrollIntoView({block:'nearest'}); return;
      }
      if (action==='work' || action==='compare') {
        tab=action; pending=null;
        if (tab==='compare') for (const item of state.candidates) await readLog(activeRecord(item)?.log);
        render();
      } else if (action==='add') {showAdd=true; pending=null; render();}
      else if (action==='view-model') openMoleculeViewer({model:c.structure});
      else if (action==='set-reference') {
        await save(next=>next.candidates.forEach(item=>{item.role=item.id===c.id?'reference':'candidate';})); render(); status('已更新参照物。');
      } else if (action==='download-input') download(job.filename,job.input);
      else if (action==='remove-job') {
        if (!window.confirm('删除此任务的输入文件及 '+job.logs.length+' 份原始日志？')) return;
        await save(next=>{
          const m=next.candidates.find(item=>item.id===c.id);
          m.jobs=m.jobs.filter(j=>j.id!==job.id);
          if (job.logs.some(l=>l.id===m.activeLogId)) m.activeLogId=null;
        });
        for (const l of job.logs) {errors.delete(l.id); results.delete(l.id);}
        selectedJob=null; selectedLog=null; pending=null;
        await readLog(logOf()); render(); status('已删除所选计算任务。');
      }
      else if (action==='download-log') download(log.name,log.file);
      else if (action==='remove-log') {
        if (!window.confirm('删除此任务中的原始日志“'+log.name+'”？')) return;
        await save(next=>{
          const m=next.candidates.find(item=>item.id===c.id), j=m.jobs.find(item=>item.id===job.id);
          j.logs=j.logs.filter(l=>l.id!==log.id);
          if (m.activeLogId===log.id) m.activeLogId=null;
        });
        errors.delete(log.id); results.delete(log.id); selectedLog=null; pending=null;
        await readLog(logOf()); render(); status('已删除所选日志。');
      } else if (action==='remove-candidate') {
        if (!window.confirm('移除“'+c.name+'”及其所有计算文件、原始日志与实验记录？')) return;
        await save(next=>{next.candidates=next.candidates.filter(item=>item.id!==c.id);});
        for (const j of c.jobs) for (const l of j.logs) {errors.delete(l.id); results.delete(l.id);}
        selected=state.candidates[0]?.id;
        if (selected) await chooseCandidate(selected);
        else {showAdd=true; pending=null; render();}
        status('已移除该分子。');
      }
      else if (action==='cancel-log') {pending=null; render(); status('已取消本次日志导入。');}
      else if (action==='confirm-log' && pending) {
        if (!get('manual-check').checked) throw Error('请先核对原始输入与日志，并勾选确认。');
        await keepLog(c,job,pending);
      } else if (action==='use-log') {
        await save(next=>{next.candidates.find(item=>item.id===c.id).activeLogId=log.id;}); render(); status('已切换对照使用的日志。');
      } else if (action==='explain') {
        const list=rows().filter(row=>row.comparison?.comparable && evidenceLines(row.result,state.metric).length);
        const summary=({c,record,result,comparison})=>({name:c.name,jobId:record.job.id,logName:record.log.name,value:comparison.candidateValue,
          lines:evidenceLines(result,state.metric),method:result.method,basis:result.basis,solvent:result.solvent,charge:result.charge,multiplicity:result.multiplicity});
        const ref=list.find(row=>row.c.role==='reference'), other=list.filter(row=>row.c.role==='candidate');
        if (!ref || !other.length) throw Error('需有来源可核对的参照物与至少一组可比结果。');
        status('正在请求模型解释… 可关闭窗口取消。'); explaining=true;
        try {
          explanation=await onExplain({objective:state.objective,metric:state.metric,unit:ref.comparison.unit,reference:summary(ref),
            candidates:other.map(row=>({...summary(row),delta:row.comparison.delta}))},{signal:events.signal});
        } finally { explaining=false; }
        if (closed) return;
        render(); status('已生成本次解释。');
      }
    });
  });
  dialog.addEventListener('cancel',event=>{event.preventDefault(); if (!busy || explaining) close();});
  function close() {
    if (closed) return;
    closed=true; events.abort(); dialog.close(); root.remove();
    if (active===controller) active=null;
    if (previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
  }
  const controller={close};
  active=controller; render();
  stylesheetReady.then(()=>{if (!closed) dialog.showModal();});
  if (selected) void run(()=>chooseCandidate(selected));
  return controller;
}
