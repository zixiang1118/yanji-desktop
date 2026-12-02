// Gaussian's printed orbital eigenvalues are in hartree; TD transition energies are already in eV.
const EV_PER_HARTREE = 27.211386245988;
const numberSource = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[DE][+-]?\\d+)?';
const numeric = text => Number(text.replace(/d/i, 'e'));
const eigenLine = /^\s*(Alpha|Beta)\s+(occ|virt)\.\s+eigenvalues\s*--(.*)$/i;
const transitionLine = new RegExp('^\\s*Excited State\\s+(\\d+)\\s*:.+?('+numberSource+')\\s+eV\\s+('+numberSource+')\\s+nm\\s+f=\\s*('+numberSource+')', 'i');
const dipoleTotal = new RegExp('\\bTot=\\s*('+numberSource+')', 'i');
const normalEnd = /^\s*Normal termination of Gaussian\b/i;
const errorEnd = /^\s*Error termination\b/i;
const dash = /^\s*-{3,}\s*$/;
const routeStart = /^\s*#[pnt]?(?:\s|$)/i;
const routeHas = (route, word) => new RegExp('(?:^|[\\s#])'+word+'(?=\\s|$|[=(])','i').test(route);

function spectrum(lines, first, end) {
  const channels = {alpha:null, beta:null};
  for (let i=first; i<end; i++) {
    const match = lines[i].match(eigenLine);
    const spin = match[1].toLowerCase();
    const occupied = match[2].toLowerCase() === 'occ';
    const channel = channels[spin] ||= {homoEv:null, lumoEv:null, gapEv:null, homoLine:null, lumoLine:null};
    // Gaussian prints a fixed-width numeric field (F10.5). Adjacent negative
    // entries can lack separating whitespace. Preserve overflows at the edge.
    const tokens = match[3].match(new RegExp(numberSource+'|\\*+', 'gi')) || [];
    if (occupied) {
      const value = tokens.length ? numeric(tokens.at(-1)) : NaN;
      channel.homoEv = Number.isFinite(value) ? value * EV_PER_HARTREE : null;
      channel.homoLine = i + 1;
    } else if (channel.lumoLine === null) {
      const value = tokens.length ? numeric(tokens[0]) : NaN;
      channel.lumoEv = Number.isFinite(value) ? value * EV_PER_HARTREE : null;
      channel.lumoLine = i + 1;
    }
  }
  for (const channel of Object.values(channels)) {
    if (channel && channel.homoEv !== null && channel.lumoEv !== null) channel.gapEv = channel.lumoEv - channel.homoEv;
  }
  return channels;
}

function routeAt(lines, start) {
  let route = lines[start].trimStart();
  // The real output wraps a route at 70 columns, even in the middle of a keyword.
  // Each continuation starts with one printing margin character.
  if (start > 0 && dash.test(lines[start-1])) {
    for (let i=start+1; i<Math.min(start+64,lines.length); i++) {
      if (dash.test(lines[i])) break;
      if (!lines[i].startsWith(' ') || !lines[i].trim() || /^(?:\s*Charge\s*=|\s*\d+\/)/i.test(lines[i])) break;
      route += lines[i].slice(1);
    }
  }
  return route.trim();
}

function orientationAt(lines, start, end) {
  const values = [];
  let delimiters = 0;
  for (let i=start+1; i<end; i++) {
    if (dash.test(lines[i])) {
      if (++delimiters === 3) return values;
    } else if (delimiters === 2) {
      const atom = lines[i].match(/^\s*\d+\s+(-?\d+)\s+-?\d+\s+/);
      if (!atom) break;
      values.push(Number(atom[1]));
    } else if (i > start+5) break;
  }
  return [];
}

function parseSegment(lines, start, end) {
  const segment = {
    status:'incomplete',statusLine:null, route:'', routeLine:null, jobId:null, charge:null, multiplicity:null,
    orbitals:{alpha:null,beta:null},dipole:null,transitions:[],atomicNumbers:[],frequencyRows:[],
    optDone:false, optFailed:false, solventOutput:'', standardBasis:'', frequencyInvalid:false,
  };
  for (let i=start; i<end; i++) {
    const line = lines[i];
    if (routeStart.test(line) && !segment.route) {
      segment.route = routeAt(lines,i);
      segment.routeLine = i+1;
    } else if (/^\s*YANJI-JOB\s/i.test(line)) {
      const id = line.trim().match(/^YANJI-JOB\s+([a-zA-Z0-9_-]{1,48})$/);
      if (id) segment.jobId = id[1];
    } else if (/^\s*Charge\s*=\s*[+-]?\d+\s+Multiplicity\s*=/i.test(line)) {
      const match = line.match(/Charge\s*=\s*([+-]?\d+)\s+Multiplicity\s*=\s*(\d+)/i);
      if (match) { segment.charge = Number(match[1]); segment.multiplicity = Number(match[2]); }
    } else if (normalEnd.test(line) || errorEnd.test(line)) {
      segment.status = normalEnd.test(line) ? 'normal' : 'error';
      segment.statusLine = i+1;
    } else if (/^\s*Optimization completed\b/i.test(line)) {
      segment.optDone = true;
    } else if (/^\s*(?:Optimization stopped|Number of steps exceeded|Convergence failure)\b/i.test(line)) {
      segment.optFailed = true;
    } else if (/^\s*SCF Done:/i.test(line)) {
      // Start a new electronic calculation. Never use an older geometry's MO
      // or dipole if the last population analysis is incomplete.
      segment.orbitals = {alpha:null,beta:null}; segment.dipole = null; segment.transitions = [];
    } else if (eigenLine.test(line)) {
      let next = i+1;
      while (next<end && eigenLine.test(lines[next])) next++;
      // Very large UHF jobs print other sections between the alpha and beta MOs.
      const block = spectrum(lines,i,next);
      if (block.alpha) segment.orbitals = block;
      else if (block.beta) segment.orbitals.beta = block.beta;
      i = next-1;
    } else if (/^\s*Dipole moment\s*\(field-independent basis,\s*Debye\)/i.test(line)) {
      const total = (lines[i+1]||'').match(dipoleTotal);
      segment.dipole = total && Number.isFinite(numeric(total[1])) ? {debye:numeric(total[1]),line:i+2} : null;
    } else if (/^\s*Excited State\s+\d+\s*:/i.test(line)) {
      const match = line.match(transitionLine);
      if (match) {
        const [state,ev,nm,f] = match.slice(1).map(numeric);
        if (state === 1) segment.transitions = [];
        if (ev > 0 && nm > 0 && f >= 0 && [ev,nm,f].every(Number.isFinite)) segment.transitions.push({state,ev,nm,f,line:i+1});
      }
    } else if (/^\s*Frequencies\s+--(?!-)/i.test(line)) {
      const values = line.split('--')[1].trim().split(/\s+/).map(numeric);
      if (!values.every(Number.isFinite)) segment.frequencyInvalid = true;
      else segment.frequencyRows.push({values,line:i+1});
    } else if (/^\s*(?:Standard|Input) orientation:\s*$/i.test(line)) {
      const atoms = orientationAt(lines,i,end);
      if (atoms.length) segment.atomicNumbers = atoms;
    } else if (/^\s*Solvent\s*:/i.test(line)) {
      segment.solventOutput = line.split(':')[1].split(',')[0].trim();
    } else if (/^\s*Standard basis\s*:/i.test(line)) {
      segment.standardBasis = line.split(':')[1].trim();
    }
  }
  return segment;
}

function segmentBounds(lines) {
  const starts = [0];
  let seenRoute = false, terminated = false;
  for (let i=0; i<lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:Link1:\s+Proceeding to internal job step|--Link1--)/i.test(line) ||
       (terminated && /^\s*Entering Gaussian System/i.test(line)) || (seenRoute && routeStart.test(line))) {
      starts.push(i); seenRoute = false; terminated = false;
    }
    if (routeStart.test(line)) seenRoute = true;
    if (normalEnd.test(line) || errorEnd.test(line)) terminated = true;
  }
  return starts;
}

function routeConditions(route, solventOutput) {
  const methodBasis = route.match(/(?:^|\s)([a-z][\w+*.-]*(?:\([a-z,0-9-]+\))?)\/([a-z0-9][\w+*(),.-]*)/i);
  const solvent = route.match(/\bsolvent\s*=\s*([\w-]+)/i)?.[1] || solventOutput;
  return {
    method:methodBasis?.[1] || '', basis:methodBasis?.[2] || '',
    solvent:solvent || (route && !/\bscrf\b/i.test(route) ? 'Gas' : ''),
  };
}

/** Read one Gaussian output. All source lines are 1-based and refer to the unmodified text. */
export function parseGaussianLog(text) {
  if (typeof text !== 'string' || text.includes('\0') || !/(?:Entering Gaussian System|Gaussian\s+(?:0?[39]|16)\s*[:,]|(?:Normal|Error) termination (?:of|via).*?(?:Gaussian|g\d{2}|[lL]\d+\.exe))/i.test(text)) {
    throw Error('未识别 Gaussian 文本输出，请选择原始 .log 或 .out 文件。');
  }
  const lines = text.replace(/^\uFEFF/,'').split(/\r\n|\n|\r/);
  const starts = segmentBounds(lines);
  const segments = starts.map((start,i)=>parseSegment(lines,start,starts[i+1]??lines.length));
  const first = segments[0], last = segments.at(-1);
  const jobIds = [...new Set(segments.map(s=>s.jobId).filter(Boolean))];
  const internalFreq = segments.length === 2 && routeHas(first.route,'opt') && routeHas(first.route,'freq') &&
    /\bGeom=AllCheck\b/i.test(last.route) && /\bGenChk\b/i.test(last.route) && /\bGuess=TCheck\b/i.test(last.route) && routeHas(last.route,'freq');
  const conditionsSegment = internalFreq ? first : last;
  const {method,basis,solvent} = routeConditions(conditionsSegment.route,conditionsSegment.solventOutput);
  const badSegment = segments.find(s=>s.status==='error') || segments.find(s=>s.status!=='normal');
  const optSegments = segments.filter(s=>routeHas(s.route,'opt'));
  const optimization = optSegments.length ? (optSegments.every(s=>s.optDone && !s.optFailed) ? 'completed' : 'unconfirmed') : 'not-requested';
  const frequencyRows = last.frequencyRows;
  const imaginaryCount = frequencyRows.length && !last.frequencyInvalid ?
    frequencyRows.reduce((count,row)=>count+row.values.filter(value=>value<0).length,0) : null;
  // Gaussian can print a normal termination for the geometry step before it
  // starts the requested frequency job. A file cut at that point is partial.
  const missingFrequency = routeHas(conditionsSegment.route,'freq') && imaginaryCount===null;
  const warnings = [];
  if (badSegment) warnings.push(badSegment.status==='error'?'计算异常终止。':'未找到完整的正常终止标记。');
  if (optimization==='unconfirmed') warnings.push('几何优化未确认收敛。');
  if (segments.some(s=>s.optFailed) && optimization!=='unconfirmed') warnings.push('日志报告收敛失败。');
  if (missingFrequency) warnings.push('频率任务缺少可读的振动频率。');
  if (imaginaryCount>0) warnings.push('存在虚频，请核查振动模式及结构。');
  if (segments.length>1 && !internalFreq) warnings.push('含多个独立计算步骤。此处只展示末步结果，请分步导入后比较。');
  if (jobIds.length>1) warnings.push('日志中存在多个任务标识。');
  if (!method || !basis || !solvent || last.charge===null || !(last.multiplicity>0)) warnings.push('日志中的计算条件不完整。');
  // Gen/GenECP and external input cards can change the Hamiltonian or solvent
  // without changing the printed route. Do not compare these automatically.
  if (/^(?:gen(?:ecp)?|chkbasis)$/i.test(basis) || /\b(?:oniom|external|pseudo\s*=|read(?:radii|isotopes)?\b|solvent\s*=\s*generic)\b/i.test(conditionsSegment.route.replace(/\bguess\s*=\s*read\b/ig,''))) warnings.push('包含需人工核对的外部参数。');
  const key = warnings.length ? null : JSON.stringify([
    conditionsSegment.route.replace(/^\s*#[pnt]?/i,'').replace(/\s+/g,'').toLowerCase(),
    conditionsSegment.standardBasis.toLowerCase(),solvent.toLowerCase(),last.charge,last.multiplicity,
  ]);
  return {
    status:badSegment?.status || (missingFrequency ? 'incomplete' : 'normal'), statusLine:badSegment ? badSegment.statusLine : last.statusLine,
    jobId:jobIds.length === 1 ? jobIds[0] : null, jobIds, segments:segments.length, route:conditionsSegment.route,
    routeLine:conditionsSegment.routeLine, method,basis,solvent,charge:last.charge,multiplicity:last.multiplicity,
    optimization,imaginaryCount,frequencyRows,orbitals:last.orbitals,dipole:last.dipole,transitions:last.transitions,
    atomicNumbers:last.atomicNumbers,warnings,comparisonKey:key,eligible:Boolean(key),
  };
}

/** Compare only complete, same-protocol jobs; the delta is candidate minus reference. */
export function compareGaussianResults(reference,candidate,metric='gap') {
  const unit = ({gap:'eV',dipole:'D',uv:'nm'})[metric] || '';
  const fail = reason=>({comparable:false,reason,referenceValue:null,candidateValue:null,delta:null,unit});
  if (!unit) return fail('未知比较指标。');
  if (!reference || !candidate) return fail('需提供参照物与候选的日志。');
  if (!reference.eligible || !candidate.eligible) return fail((!reference.eligible ? reference : candidate).warnings?.[0] || '作业待核查。');
  if (!reference.comparisonKey || reference.comparisonKey!==candidate.comparisonKey) return fail('方法、基组、溶剂、电荷、自旋或作业设置不一致。');
  function value(result) {
    if (metric==='dipole') return result.dipole?.debye;
    if (metric==='gap') return result.multiplicity===1 && !result.orbitals.beta && !/^U/i.test(result.method) ? result.orbitals.alpha?.gapEv : null;
    const strongest = result.transitions.reduce((best,row)=>row.f>0 && (!best || row.f>best.f) ? row : best,null);
    return strongest?.nm;
  }
  const referenceValue=value(reference), candidateValue=value(candidate);
  if (!Number.isFinite(referenceValue) || !Number.isFinite(candidateValue)) return fail(({gap:'需有可读的闭壳层轨道能隙。',dipole:'缺少偶极矩。',uv:'缺少振子强度大于零的激发态。'})[metric]);
  return {comparable:true,reason:'',referenceValue,candidateValue,delta:candidateValue-referenceValue,unit};
}
