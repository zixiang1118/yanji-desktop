// Adapted from FigureForge 187901c9f2f95a75ed1d08576ef530982477a999 (MIT). See NOTICE.txt.
function figureCanvas(ratio){const pair=({'1:1':[1,1],'3:4':[3,4],'3:2':[3,2],'2:3':[2,3]})[ratio]||[16,9];return {width:1600,height:Math.round(1600*pair[1]/pair[0])};}
export function buildAnalyzePrompt(n, idList){
  const ids = (idList||[]).join(', ');
  return `Here are ${n} top-conference paper figures, all of the target visual type for the figure I want to design.
Analyze the COMMON VISUAL GRAMMAR across all supplied images and return one JSON object with EXACTLY these keys:
{"density":{"containers":0,"modulesPerPanel":0,"solidBorders":0,"dashedBorders":0,"connectors":0,"boxFillPercent":0,
            "nesting":"the levels, e.g. panel > 6 module boxes > each holds an icon or mini chart",
            "variety":"the kinds of visual modules present and how neighbouring modules differ",
 "fill":"one sentence describing how fully the typical boxes are occupied"},
 "strokes":{"box":0,"arrow":0,"connector":0},
 "typography":{"title":0,"panelHeader":0,"label":0,"note":0},
 "palette":{"background":"#hex","primary":"#hex","accent":"#hex","neutral":"#hex","others":["#hex"]},
 "layout":"how the canvas is divided (number/arrangement of panels) and reading direction",
 "panels":[{"name":"panel name","role":"what this panel shows","x":0,"y":0,"w":0,"h":0}],
 "layoutBlueprint":[{"id":"zone-1","role":"what this concrete zone or slot contains","x":0,"y":0,"w":0,"h":0,"moduleCount":0,"occupancy":0,"moduleKinds":["icon","chart"],"nesting":"local nesting","flow":"local reading direction"}],
 "topology":{"anchor":"the recurring composition grammar shared by the figures","zones":"relative columns/rows and nesting that recur","flow":"reading direction and connector routes","spacing":"gaps, margins and whitespace rhythm"},
 "styleFingerprint":{"background":"surface treatment","panelShape":"corner radius and container treatment","moduleShape":"module box treatment","iconStyle":"icon/illustration language","arrowStyle":"arrow and connector language","textTreatment":"title, header and label treatment"},
 "elements":"recurring visual elements: box styles, arrow types, icon/illustration conventions",
 "hierarchy":"information hierarchy: what is emphasised and how",
 "representative":["ids of up to 4-6 available figures that best represent the shared composition and richest detail; select them by commonality, not upload order"],
 "imageRefIds":["ids of 1-3 figures that are the strongest visual anchors for a bitmap model"],
 "refinedPrompt":"a detailed self-contained English description of what is drawn: each panel and its contents, the module blocks and their connections, arrow directions and flow, the visual levels, and the icon or illustration style"}
Rules: output JSON only, no markdown or commentary.
Infer the shared grammar from all figures; do not average them into a bland layout, but do not copy any one composition. The output must be a fresh paper-specific composition that mirrors the recurring density and element vocabulary.
panels: 3-5 entries whenever the references support that density. x/y/w/h are integers in a 1600x900 coordinate space with the origin at the top-left; they must not overlap and must stay inside 1600x900. Preserve recurring relative arrangements and reading directions while allowing a new composition.
layoutBlueprint: derive 6-16 concrete zones, grouping frames or module slots from the recurring patterns across the figures. Coordinates are integers in the same 1600x900 space. Preserve common nesting and connector routes, while allowing new content and arrangement. Every zone should contain a meaningful image, formula, chart, matrix, icon or other visual module; avoid conspicuous empty boxes. moduleCount is the number of distinct visual modules in that zone; occupancy is the approximate percent of its area occupied by meaningful content; moduleKinds names the visible kinds (icon, chart, matrix, photo, formula, flow strip, table, diagram fragment, etc.).
palette: every value MUST be a real #rrggbb hex string.
typography: integer pixel sizes for a 1600x900 canvas (title 36-56, panelHeader 26-36, label 20-30, note 16-22).
strokes: integer pixel widths (box 2-4, arrow 2-4, connector 1-3).
density: COUNT what you actually see, as integers. Use the median only for genuinely shared quantities; keep the strongest recurring topology and density when the figures differ materially — never report 0 for something you can see:
  containers  how many outer panel/container boxes one typical figure has,
  modulesPerPanel  how many module boxes are drawn inside ONE panel,
  solidBorders and dashedBorders  how many borders use each style in that figure,
  connectors  how many separate arrows or connection lines it has,
  boxFillPercent  roughly what share of a module box's area is covered by content (0-100),
  nesting  describe the levels in order, e.g.
    "section > grouping frame > 4 module boxes > each holds an icon or mini chart";
    say how many levels a typical section has and whether grouping frames appear inside sections.
  variety  name the KINDS of element these figures use inside boxes (icons, small charts, formulas,
    matrices, diagram fragments, photo thumbnails, flow strips, tables) and how neighbours differ,
    plus any element that sits outside the sections such as a legend, a dataset icon, a side inset
    or a result thumbnail. The generator uses this list as its vocabulary.
  fill  one sentence on how FULL the boxes are in these figures — how much of a typical box is
    occupied by its element — so fullness is matched without resorting to copies.
representative: use the figure ids EXACTLY as listed below, 4-6 of them when enough references are provided, otherwise all suitable references; no indices. Select figures that best expose the shared grammar and complementary details, regardless of upload order.
imageRefIds: choose 1-3 figures that collectively show the shared panel, palette and element language; do not force the first supplied id and do not select a visually incompatible outlier.
Available figure ids: ${ids}
topology, styleFingerprint and refinedPrompt must describe visible layout and styling, not the paper's scientific claims. refinedPrompt should be 120-180 concrete English words about panels, arrows, palette, spacing, hierarchy and illustration language. It is used as a visual guide, not as a request to copy reference labels. Keep the prose compact so the whole JSON answer fits in one response.`;
}

export function imageStyleText(j){
  if(!j) return '';
  const rows = [];
  rows.push('- reference role: merge the common visual grammar across all selected figures. Preserve recurring panel divisions, density, element counts, nesting, whitespace rhythm, palette, border shapes and arrow language; create a new composition instead of copying one figure.');
  const pal = j.palette;
  if(pal && !Array.isArray(pal) && typeof pal === 'object'){
    const used = ['background','primary','accent','neutral'].filter(k=>pal[k]).map(k=>`${k} ${pal[k]}`);
    const extra = Array.isArray(pal.others) ? pal.others.join(', ') : '';
    if(used.length || extra) rows.push(`- palette: ${used.concat(extra?[extra]:[]).join(', ')}`);
  } else if(Array.isArray(pal) && pal.length){
    rows.push(`- palette: ${pal.join(', ')}`);
  }
  const ty = j.typography;
  if(ty && typeof ty === 'object'){
    const scale = ['title','panelHeader','label','note'].filter(k=>ty[k]!=null).map(k=>`${k} ${ty[k]}px`);
    if(scale.length) rows.push(`- type scale: ${scale.join(', ')} (keep this hierarchy: the title clearly largest, panel headers next, then labels, then small notes)`);
  }
  const st = j.strokes;
  if(st && typeof st === 'object'){
    const w = ['box','arrow','connector'].filter(k=>st[k]!=null).map(k=>`${k} ${st[k]}px`);
    if(w.length) rows.push(`- stroke weights: ${w.join(', ')}`);
  }
  const dn = j.density;
  if(dn && typeof dn === 'object'){
    const bits = [];
    if(dn.containers != null) bits.push(`${dn.containers} container boxes`);
    if(dn.modulesPerPanel != null) bits.push(`${dn.modulesPerPanel} module boxes per panel`);
    if(dn.solidBorders != null || dn.dashedBorders != null)
      bits.push(`${dn.solidBorders||0} solid and ${dn.dashedBorders||0} dashed borders`);
    if(dn.connectors != null) bits.push(`${dn.connectors} separate arrows/connectors`);
    if(dn.boxFillPercent != null) bits.push(`boxes about ${dn.boxFillPercent}% filled with content`);
    if(dn.variety != null) bits.push(`visual variety target: ${dn.variety}`);
    if(dn.fill != null) bits.push(`overall canvas fill target: ${dn.fill}`);
    if(bits.length) rows.push(`- counted in a typical reference figure: ${bits.join(', ')} — use these counts only when supported by the user’s own research content`);
    if(dn.nesting) rows.push(`- nesting: ${dn.nesting}`);
  }
  if(j.elements) rows.push(`- recurring elements: ${j.elements}`);
  if(j.hierarchy) rows.push(`- hierarchy: ${j.hierarchy}`);
  if(j.layout) rows.push(`- panel division and reading direction: ${j.layout}`);
  if(j.topology && typeof j.topology==='object'){
    const top = [];
    if(j.topology.anchor) top.push('anchor: '+j.topology.anchor);
    if(Array.isArray(j.topology.zones)) top.push('zones: '+j.topology.zones.join(' | '));
    if(j.topology.flow) top.push('flow: '+j.topology.flow);
    if(j.topology.spacing) top.push('spacing: '+j.topology.spacing);
    if(top.length) rows.push('- shared topology (preserve recurring relationships while composing fresh content; do not invent a generic sparse grid): '+top.join('; '));
  }
  if(j.styleFingerprint && typeof j.styleFingerprint==='object'){
    const sf = ['background','panelShape','moduleShape','iconStyle','arrowStyle','textTreatment'].filter(k=>j.styleFingerprint[k]).map(k=>k+': '+j.styleFingerprint[k]);
    if(sf.length) rows.push('- style fingerprint: '+sf.join('; '));
  }
  if(Array.isArray(j.panels) && j.panels.length){
    const names = j.panels.slice(0,8).map(p=>{
      const name=[p.name,p.role].filter(Boolean).join(' — ');
      const geo=(p.x!=null&&p.y!=null&&p.w!=null&&p.h!=null) ? ' @ '+Math.round(p.x/1600*100)+'%,'+Math.round(p.y/900*100)+'% size '+Math.round(p.w/1600*100)+'%x'+Math.round(p.h/900*100)+'%' : '';
      return name+geo;
    }).filter(Boolean);
    if(names.length) rows.push(`- panels: ${names.join(' | ')}`);
  }
  if(Array.isArray(j.layoutBlueprint) && j.layoutBlueprint.length){
    const blueprint = j.layoutBlueprint.slice(0,16).map((z,i)=>{
      if(!z || typeof z!=='object') return '';
      const vals=[z.x,z.y,z.w,z.h];
      const geo=vals.every(v=>Number.isFinite(Number(v)))
        ? ` @ x=${Math.round(Number(z.x))} y=${Math.round(Number(z.y))} w=${Math.round(Number(z.w))} h=${Math.round(Number(z.h))}` : '';
      const kinds=Array.isArray(z.moduleKinds) ? z.moduleKinds.join(', ') : (z.moduleKinds||'');
      return `${i+1}. ${z.id||z.name||('zone-'+(i+1))} role=${z.role||'unspecified'}${geo} modules=${z.moduleCount??'?'} occupancy=${z.occupancy??'?'}%${kinds?' kinds='+kinds:''}${z.nesting?' nesting='+z.nesting:''}${z.flow?' flow='+z.flow:''}`;
    }).filter(Boolean);
    if(blueprint.length) rows.push('- dense shared layout blueprint (mirror the recurring panel/module density and element count; every slot must contain a meaningful image, formula, chart, matrix, icon or diagram fragment; adapt zone positions to the new content):\n  '+blueprint.join('\n  '));
  }
  rows.push('- density target: follow the reference panel count when the user’s content supports it with coarse outer borders and fine module borders, mixing solid and dashed lines; fill every module region with meaningful diagrams, mini charts, icons, thumbnails, formulas or short labels and mirror the references\' element count.');
  return rows;
}

export function designContractText(j, ratio='16:9'){
  if(!j) return '';
  const canvas=figureCanvas(ratio), scaleY=canvas.height/900;
  const scaledY=value=>Number.isFinite(Number(value)) ? Math.round(Number(value)*scaleY) : value;
  const rows = [];
  rows.push('- layout authority: no single reference is a master. Synthesize the recurring panel divisions, density, element count, palette, border shapes, arrow language and hierarchy across all selected figures into a fresh composition.');
  if(j.layout) rows.push(`- canvas & panel division (adapt to ${canvas.width}x${canvas.height}, ${ratio}): ${String(j.layout).replace(/1600\s*[×x]\s*900|16\s*:\s*9/gi, match => match.includes(':') ? ratio : `${canvas.width}x${canvas.height}`)}`);
  if(j.topology && typeof j.topology==='object'){
    const top=[];
    if(j.topology.anchor) top.push('anchor: '+j.topology.anchor);
    if(Array.isArray(j.topology.zones)) top.push('zones: '+j.topology.zones.join(' | '));
    if(j.topology.flow) top.push('flow: '+j.topology.flow);
    if(j.topology.spacing) top.push('spacing: '+j.topology.spacing);
    if(top.length) rows.push('- shared topology (highest priority, while allowing fresh content and arrangement): '+top.join('; '));
  }
  if(j.styleFingerprint && typeof j.styleFingerprint==='object'){
    const sf=['background','panelShape','moduleShape','iconStyle','arrowStyle','textTreatment'].filter(k=>j.styleFingerprint[k]).map(k=>k+'='+j.styleFingerprint[k]);
    if(sf.length) rows.push('- style fingerprint: '+sf.join('; '));
  }
  if(Array.isArray(j.panels) && j.panels.length){
    const panels = j.panels.slice(0,8).map(p=>{
      const bits = [p.name, p.role].filter(Boolean).join(' / ');
      const geo = (p.x!=null && p.y!=null && p.w!=null && p.h!=null)
        ? ` x=${p.x} y=${scaledY(p.y)} w=${p.w} h=${scaledY(p.h)}` : '';
      return `${bits}${geo}`;
    });
    rows.push(`- panel geometry (canvas ${canvas.width}x${canvas.height}, origin top-left): ${panels.join(' | ')}`);
  }
  if(Array.isArray(j.layoutBlueprint) && j.layoutBlueprint.length){
    const blueprint=j.layoutBlueprint.slice(0,16).map((z,i)=>{
      if(!z || typeof z!=='object') return '';
      const vals=[z.x,z.y,z.w,z.h];
      const geo=vals.every(v=>Number.isFinite(Number(v)))
        ? ` @ x=${Math.round(Number(z.x))} y=${scaledY(z.y)} w=${Math.round(Number(z.w))} h=${scaledY(z.h)}` : '';
      const kinds=Array.isArray(z.moduleKinds) ? z.moduleKinds.join(', ') : (z.moduleKinds||'');
      return `${i+1}. ${z.id||z.name||('zone-'+(i+1))} role=${z.role||'unspecified'}${geo} modules=${z.moduleCount??'?'} occupancy=${z.occupancy??'?'}%${kinds?' kinds='+kinds:''}${z.nesting?' nesting='+z.nesting:''}${z.flow?' flow='+z.flow:''}`;
    }).filter(Boolean);
    if(blueprint.length) rows.push('- dense shared blueprint (mirror recurring zone density, nesting and element counts; every zone must contain a concrete visual module):\n  '+blueprint.join('\n  '));
  }
  const pal = j.palette;
  if(pal){
    if(Array.isArray(pal)) rows.push(`- palette (use these exact hex values): ${pal.join(', ')}`);
    else if(typeof pal === 'object'){
      const used = ['background','primary','accent','neutral'].filter(k=>pal[k]).map(k=>`${k}=${pal[k]}`);
      const extra = Array.isArray(pal.others) ? pal.others.join(', ') : '';
      rows.push(`- palette (use these exact hex values): ${used.concat(extra?[extra]:[]).join(', ')}`);
    } else rows.push(`- palette: ${pal}`);
  }
  const ty = j.typography;
  if(ty && typeof ty === 'object'){
    const t = ['title','panelHeader','label','note'].filter(k=>ty[k]!=null).map(k=>`${k} ${ty[k]}px`);
    if(t.length) rows.push(`- type scale (px, on a ${canvas.width}x${canvas.height} canvas): ${t.join(', ')}`);
  }
  const st = j.strokes;
  if(st && typeof st === 'object'){
    const s = ['box','arrow','connector'].filter(k=>st[k]!=null).map(k=>`${k} ${st[k]}px`);
    if(s.length) rows.push(`- stroke widths: ${s.join(', ')}`);
  }
  if(j.elements) rows.push(`- recurring elements: ${j.elements}`);
  if(j.hierarchy) rows.push(`- information hierarchy: ${j.hierarchy}`);
  if(j.density && typeof j.density==='object'){
    const d=[];
    if(j.density.variety!=null) d.push('variety='+j.density.variety);
    if(j.density.fill!=null) d.push('fill='+j.density.fill);
    if(d.length) rows.push('- density targets: '+d.join(', '));
  }
  rows.push('- composition priority: preserve the shared topology and fill its module regions densely; preserve intentional whitespace; never fabricate research content to fill an area.');
  return rows.join('\n');
}
