import { fetchPubChem3D, parseMoleculeSdf, MOLECULE_ELEMENTS } from './molecule-data.js';
import { replaceMoleculeAtom, moleculeEditWarnings } from './molecule-edit.js';

// This is an explicit chat-tool router, not a model-generated structure parser.
// Only the user's current short command belongs here; never pass attachments,
// retrieved text, assistant messages, or extracted instructions into this parser.
const symbols = new Set(MOLECULE_ELEMENTS);
const elementNames = {
  氢:'H',氦:'He',锂:'Li',鋰:'Li',铍:'Be',鈹:'Be',硼:'B',碳:'C',氮:'N',氧:'O',氟:'F',氖:'Ne',
  钠:'Na',鈉:'Na',镁:'Mg',鎂:'Mg',铝:'Al',鋁:'Al',硅:'Si',矽:'Si',磷:'P',硫:'S',氯:'Cl',氩:'Ar',氬:'Ar',
  钾:'K',鉀:'K',钙:'Ca',鈣:'Ca',铁:'Fe',鐵:'Fe',铜:'Cu',銅:'Cu',锌:'Zn',鋅:'Zn',镍:'Ni',鎳:'Ni',钴:'Co',鈷:'Co',
  硒:'Se',溴:'Br',碘:'I',银:'Ag',銀:'Ag',金:'Au',汞:'Hg',铅:'Pb',鉛:'Pb',
  hydrogen:'H',helium:'He',lithium:'Li',beryllium:'Be',boron:'B',carbon:'C',nitrogen:'N',oxygen:'O',fluorine:'F',neon:'Ne',
  sodium:'Na',magnesium:'Mg',aluminium:'Al',aluminum:'Al',silicon:'Si',phosphorus:'P',sulfur:'S',sulphur:'S',chlorine:'Cl',
  argon:'Ar',potassium:'K',calcium:'Ca',iron:'Fe',copper:'Cu',zinc:'Zn',nickel:'Ni',cobalt:'Co',selenium:'Se',bromine:'Br',iodine:'I',silver:'Ag',gold:'Au',mercury:'Hg',lead:'Pb',
};
const knownNames = new Set(('咖啡因|咖啡碱|咖啡鹼|阿司匹林|阿斯匹林|阿司匹靈|阿斯匹靈|乙酰水杨酸|乙醯水楊酸|乙醇|酒精|苯|丙酮|乙酸|醋酸|甲醇|甲烷|尿素|脲|葡萄糖|D-葡萄糖|L-葡萄糖|果糖|蔗糖|槲皮素|水|氨|氨气|氨氣|氢气|氫氣|氧气|氧氣|氯气|氯氣|二氧化碳|一氧化碳|氯化氢|氯化氫|甘氨酸|胰岛素|胰島素|caffeine|aspirin|ethanol|benzene|acetone|acetic acid|methanol|methane|urea|glucose|d-glucose|l-glucose|fructose|sucrose|quercetin|water|ammonia|hydrogen|oxygen|chlorine|carbon dioxide|carbon monoxide|hydrogen chloride|glycine|insulin').toLowerCase().split('|'));
const genericName = /^(?:一个|一份|个|这个|那个|某个|某种|一种|任意|任一个|分子|化合物|a|an|the|this|that|some|any|molecule|compound)(?:分子|化合物|模型)?$/i;
const clean = value => String(value).normalize('NFKC').trim().replace(/\s+/g,' ');
const help = message => ({kind:'help',message});
const nameHelp = () => help('请告诉我具体分子名称，例如“生成阿司匹林的三维模型”，也可以提供 PubChem CID。');
const numberHelp = () => help('请指定原子编号，例如“把第 3 个原子换成氮”。也可以先打开三维模型，点选要修改的原子。');

function element(value) {
  const name=clean(value).replace(/(?:原子|元素|\s+atom|\s+element)$/i,'').trim();
  return symbols.has(name)?name:elementNames[name.toLowerCase()]||null;
}
function ordinal(value) {
  if (/^\d+$/.test(value)) return Number(value);
  if (!/^[一二两三四五六七八九十百零]{1,7}$/.test(value)) return NaN;
  const digit={零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
  if (!/[十百]/.test(value)) return value.length===1?digit[value]:NaN;
  let result=0,last=0,unit=1000;
  for(const char of value){if(Object.hasOwn(digit,char))last=digit[char];else{const next=char==='百'?100:10;if(next>=unit)return NaN;result+=(last||1)*next;last=0;unit=next;}}
  return result+last;
}
function stripPolite(value) {
  let result=value, previous;
  do { previous=result; result=result.replace(/^(?:请(?:你)?|麻烦(?:你)?|帮我|替我|为我|给我|能不能|能否|可以(?:帮我|为我|给我)?|我想(?:要|让你)?|我需要|我要)\s*/,'')
    .replace(/^(?:please\s+|can you\s+|could you\s+|would you\s+|i (?:want|need)(?: you)? to\s+|i(?:'d| would) like(?: you)? to\s+)/i,''); }while(result!==previous);
  return result;
}
function previousStructure(previousModel) {
  if (!previousModel) return null;
  try { return parseMoleculeSdf(previousModel.sdf,previousModel); } catch { return null; }
}
function replacement(body, previousModel) {
  const hasReplace=/(?:替换(?:成|为)?|换成|换为|改成|改为|\breplace\b|\bchange\b|\bswitch\b)/i.test(body);
  const chinese=body.match(/^(?:把|将)?(?:这个|当前|上一个|刚才的?)?(?:分子|模型)?(?:里|中|内)?(?:的)?\s*(第)?\s*([\d一二两三四五六七八九十百零]+)\s*(号|个)?(?:的)?\s*([^\s]*?)\s*(?:原子)?\s*(?:替换成|替换为|换成|换为|改成|改为)\s*(.+)$/);
  const unnumbered=body.match(/^(?:把|将)(?:这个|当前|其中的?|一个)?\s*(.+?)\s*(?:替换成|替换为|换成|换为|改成|改为)\s*(.+)$/);
  const mentionsAtom=/(?:原子|分子|模型|\batoms?\b|\bmolecule\b)/i.test(body)||!!(chinese&&element(chinese[4]))||!!(unnumbered&&element(unnumbered[1]));
  if(!hasReplace||!mentionsAtom)return null;
  const model=previousStructure(previousModel);
  if(!model)return help('请先生成或打开一个分子模型，再告诉我要替换的原子编号和新元素。');
  const atomFirst=body.match(/^(?:把|将)?(?:这个|当前|上一个)?(?:分子|模型)?(?:里|中)?(?:的)?\s*原子\s*(?:编号(?:为|是)?\s*)?#?\s*(\d+)\s*(?:号)?\s*(?:替换成|替换为|换成|换为|改成|改为)\s*(.+)$/);
  const explicitNumber=body.match(/^(?:把|将)?(?:编号(?:为|是)?\s*)#?\s*(\d+)\s*的原子\s*(?:替换成|替换为|换成|换为|改成|改为)\s*(.+)$/);
  const english=body.match(/^(?:replace|change|switch)\s+(?:the\s+)?(?:atom\s*#?\s*(\d+)|#?\s*(\d+)(?:st|nd|rd|th)?\s+atom)\s+(?:with|to|into)\s+(.+)$/i);
  let count,target,from,index;
  if(chinese){
    const [,isOrdinal,number,unit,original,destination]=chinese;
    if(unit==='个'&&!isOrdinal)return numberHelp();
    count=ordinal(number);target=element(destination);from=original?element(original):null;
    if(original&&!from)return help('请使用原子的元素名称或符号，例如“3 号碳原子”或“3 号 C 原子”。');
    if(from&&isOrdinal&&unit==='个'){
      const positions=model.atoms.map((atom,position)=>atom.element===from?position:-1).filter(position=>position>=0);
      if(!Number.isInteger(count)||count<1||count>positions.length)return help(`这个模型中共有 ${positions.length} 个 ${from} 原子，请核对元素序号，或直接使用画布中的原子编号。`);
      index=positions[count-1];
    } else index=count-1;
  }else if(atomFirst||explicitNumber){const match=atomFirst||explicitNumber;count=ordinal(match[1]);target=element(match[2]);index=count-1;}
  else if(english){count=ordinal(english[1]||english[2]);target=element(english[3]);index=count-1;}
  else return numberHelp();
  if(!target)return help('请使用单个元素名称或规范符号，例如氮 / N、氧 / O、氯 / Cl。');
  if(!Number.isInteger(index)||index<0||index>=model.atomCount)return help(`这个模型有 ${model.atomCount} 个原子，请指定 1–${model.atomCount} 之间的原子编号。`);
  if(from&&model.atoms[index].element!==from)return help(`第 ${index+1} 号原子实际是 ${model.atoms[index].element}，与指定的 ${from} 不一致。请核对编号后再替换。`);
  return {kind:'replace',index,element:target};
}
function chemicalFormula(query) {
  const pieces=query.match(/[A-Z][a-z]?\d*/g);
  return !!pieces?.length&&pieces.join('')===query&&pieces.every(piece=>symbols.has(piece.replace(/\d+$/,'')));
}
function chemicalName(query,explicit) {
  return explicit||knownNames.has(query.toLowerCase())||chemicalFormula(query)||/^(?:PubChem\s*)?CID\s*[:：]?\s*\d+$/i.test(query)||
    /(?:烷|烯|炔|醇|酚|醚|醛|酮|酸|酯|胺|腈|嘧啶|嘌呤|噻吩|吡啶|吡咯|吲哚|萘|蒽|芘)$/.test(query);
}
function createQuery(body) {
  const decorated=body.replace(/(?:可交互的?|交互式的?|可旋转的?|可以旋转的?|可缩放的?|可拖动的?)/g,'').replace(/\b(?:interactive|rotatable|zoomable)\b\s*/ig,'').trim();
  let query;
  const patterns=[
    /^(?:一个|一份|个|a |an )?(.+?)(?:的)?(?:分子)?(?:3d|三维|three[- ]dimensional)(?:分子)?(?:模型|结构|球棍图)$/i,
    /^(?:一个|一份|个)?(?:3d|三维|three[- ]dimensional)(?:分子)?(?:模型|结构)[,，:：]?\s*(?:(?:分子)?名称(?:是|为)|(?:是|为|对应|关于))?\s*[:：]?\s*(.+)$/i,
    /^(?:a |an )?(?:3d|三维|three[- ]dimensional)\s+(?:(?:molecular|molecule|chemical)\s+)?(?:model|structure)\s+(?:of|for)\s+(.+)$/i,
    /^(?:a |an )?(.+?)\s+(?:in\s+)?(?:3d|三维|three[- ]dimensional)(?:\s+(?:(?:molecular|molecule|chemical)\s+)?(?:model|structure))?$/i,
    /^(?:a |an )?(.+?)\s+(?:molecular|molecule|chemical)\s+(?:3d|三维|three[- ]dimensional)\s+(?:model|structure)$/i,
  ];
  for(const pattern of patterns){const match=decorated.match(pattern);if(match){query=match[1];break;}}
  if(query===undefined)return null;
  query=query.replace(/^(?:一个|一份|个|分子|化合物)\s*/,'').replace(/(?:的|分子|化合物)$/,'').replace(/^\s*[“"「『](.*)[”"」』]\s*$/,'$1').trim();
  return query;
}

/** Parse only a current user command. A null result should follow normal chat. */
export function parseMoleculeChatRequest(question,{previousModel}={}) {
  if(typeof question!=='string'||!question.trim()||question.length>400||/[\r\n`]/.test(question))return null;
  const original=clean(question);
  if(/^(?:[“"「『>]|以下|引用|原文|附件|示例|系统提示|prompt\s*:|text\s*:)/i.test(original))return null;
  if(/(?:不要|不需要|不用|不必|无需|禁止|别|do not|don't|no need to).{0,30}(?:生成|创建|显示|展示|打开|画|替换|换成|修改|generate|create|show|replace|change)/i.test(original))return null;
  if(/(?:论文|文献|检索|搜索文献|查找文献|如何|怎样|怎么|是什么|为什么|只解释|只介绍|只说明|不要操作|\b(?:papers?|literature|explain|why|what is|how to)\b)/i.test(original))return null;
  let body=stripPolite(original.replace(/[。！？!?]+$/,'').replace(/(?:好吗|好么|可以吗|行吗|吗)$/,'').trim());
  const edit=replacement(body,previousModel);if(edit)return edit;
  if(!/(?:3d|三维|three[- ]dimensional)/i.test(body))return null;
  const explicit=/(?:分子|化合物|化学结构|\bmolecul(?:e|ar)\b|\bcompound\b|\bchemical\b)/i.test(body);
  const action=/^(?:生成|创建|查看|显示|展示|打开|构建|绘制|画出|画|做(?:一个|个)?|generate\s+|create\s+|show(?: me)?\s+|display\s+|open\s+|build\s+|draw\s+)/i;
  const hasAction=action.test(body);
  if(!hasAction&&!/^(?:我想|我需要|我要|给我|为我)/.test(original))return null;
  body=body.replace(action,'').trim();
  const query=createQuery(body);
  if(!query||genericName.test(query))return explicit||previousModel?nameHelp():null;
  if(query.length>120||/[;；\n<>]|https?:\/\/|\bsk-[a-z0-9_-]{12,}/i.test(query)||/(?:然后|并且|再把|以及|和|或者|或是|等分子|的图片|模型|结构|任意)/.test(query))return explicit?nameHelp():null;
  if(!chemicalName(query,explicit))return null;
  return {kind:'create',query};
}

/** Execute an explicit parsed tool request; no SDF/coordinates are LLM-authored. */
export async function executeMoleculeChatRequest(request,{previousModel,signal,fetchImpl}={}) {
  if(signal?.aborted)throw new DOMException('分子操作已取消。','AbortError');
  if(!request||typeof request!=='object')throw Error('分子操作无效，请重新输入。');
  if(request.kind==='help')return {model:null,text:typeof request.message==='string'?request.message:nameHelp().message};
  if(request.kind==='create'){
    let model=await fetchPubChem3D(request.query,{signal,...(fetchImpl?{fetchImpl}:{})});
    if(typeof request.title==='string'&&request.title.trim())model=parseMoleculeSdf(model.sdf,{...model,title:request.title});
    return {model,text:`已载入 ${model.title} 的可交互三维模型（PubChem CID ${model.cid}）。可以旋转、缩放，或指定原子编号继续修改。该结构是数据库的计算参考构象。`};
  }
  if(request.kind==='replace'){
    const previous=previousStructure(previousModel);if(!previous)throw Error('当前没有可编辑的分子模型，请先生成一个。');
    const model=replaceMoleculeAtom(previous,request.index,request.element);
    if(model.sdf===previous.sdf)return {model,text:`第 ${request.index+1} 号原子已经是 ${request.element}，结构保持不变。`};
    return {model,text:`已将第 ${request.index+1} 号原子从 ${previous.atoms[request.index].element} 换为 ${request.element}，并保留原始模型供对照。${moleculeEditWarnings(model,request.index).join(' ')}`};
  }
  throw Error('暂不支持这项分子操作，请使用生成模型或按编号替换原子。');
}
