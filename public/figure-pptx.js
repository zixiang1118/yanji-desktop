import { sanitizeFigureSvg } from './figure-output.js';
import { buildNativePptx, parseEditablePath, transformEditablePath } from './vendor/figureforge-340fd10/editable-native.mjs';
import { zipSync } from './vendor/fflate-0.8.2/esm/browser.js';

const ns = 'http://www.w3.org/2000/svg';
const drawable = new Set(['rect','circle','ellipse','line','polyline','polygon','path','text']);
const round = n => +n.toFixed(5);
const numbers = s => (String(s || '').match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi) || []).map(Number);
const attr = (e,k,d=0) => Number(e.getAttribute(k) ?? d);
const point = (m,x,y) => ({x:round(m.a*x+m.c*y+m.e),y:round(m.b*x+m.d*y+m.f)});
const pair = p => `${p.x} ${p.y}`;
function color(value) {
  if (!value || value === 'none' || value === 'transparent') return 'none';
  if (/^#[\da-f]{6}$/i.test(value)) return value;
  const values = numbers(value);
  if (/^rgba?\(/.test(value) && values.length >= 3) return '#'+values.slice(0,3).map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
  throw Error('此图包含未能解析的颜色，请在编辑器改为纯色后导出 PPT。');
}
function alpha(value) { const parts=numbers(value);return /^rgba/.test(value)&&parts.length===4?parts[3]:1; }
function transformedPath(d,m) {
  const paths=parseEditablePath(d);
  if(!paths.length)throw Error('有一条路径无法转换，请简化该路径后导出 PPT。');
  return paths.map(p=>`M ${pair(point(m,p.start.x,p.start.y))} `+p.commands.map(c=>c.type==='cubic'?`C ${[c.c1,c.c2,c.end].map(p=>pair(point(m,p.x,p.y))).join(' ')}`:`L ${pair(point(m,c.end.x,c.end.y))}`).join(' ')+(p.closed?' Z':'')).join(' ');
}
function shapePath(e) {
  const tag=e.localName,x=attr(e,'x'),y=attr(e,'y'),w=attr(e,'width'),h=attr(e,'height');
  if(tag==='path')return e.getAttribute('d');
  if(tag==='line')return `M ${attr(e,'x1')} ${attr(e,'y1')} L ${attr(e,'x2')} ${attr(e,'y2')}`;
  if(tag==='polyline'||tag==='polygon'){const values=numbers(e.getAttribute('points'));return values.length>=4?`M ${values[0]} ${values[1]} L ${values.slice(2).join(' ')}${tag==='polygon'?' Z':''}`:'';}
  if(tag==='circle'||tag==='ellipse'){const cx=attr(e,'cx'),cy=attr(e,'cy'),rx=attr(e,tag==='circle'?'r':'rx'),ry=attr(e,tag==='circle'?'r':'ry');return `M ${cx-rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx+rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx-rx} ${cy} Z`;}
  const rx=Math.min(w/2,attr(e,'rx',attr(e,'ry'))),ry=Math.min(h/2,attr(e,'ry',rx));
  return rx&&ry?`M ${x+rx} ${y} H ${x+w-rx} A ${rx} ${ry} 0 0 1 ${x+w} ${y+ry} V ${y+h-ry} A ${rx} ${ry} 0 0 1 ${x+w-rx} ${y+h} H ${x+rx} A ${rx} ${ry} 0 0 1 ${x} ${y+h-ry} V ${y+ry} A ${rx} ${ry} 0 0 1 ${x+rx} ${y} Z`:`M ${x} ${y} H ${x+w} V ${y+h} H ${x} Z`;
}
function markerKind(value,root) {
  if(!value||value==='none')return '';
  const id=value.match(/#([^\s"')]+)/)?.[1],marker=id&&root.querySelector(`[id="${CSS.escape(id)}"]`);
  if(!marker||marker.localName!=='marker')throw Error('连线的箭头定义不完整，请先修复 SVG。');
  if(marker.querySelector('circle,ellipse'))return 'oval';
  const geometry=marker.querySelector('path,polygon,polyline');
  if(!geometry)throw Error('当前箭头样式尚不能导出 PPT，请改用三角箭头。');
  return 'triangle';
}
function styleOf(e,root,m) {
  const s=getComputedStyle(e),scale=Math.sqrt(Math.abs(m.a*m.d-m.b*m.c));
  let opacity=1;for(let p=e;p&&p.namespaceURI===ns;p=p.parentElement)opacity*=Number(getComputedStyle(p).opacity);
  const paint=value=>value.startsWith('url(')?null:color(value);
  const fill=paint(s.fill),stroke=paint(s.stroke);
  if(fill===null||stroke===null)throw Error('当前 PPT 导出暂不支持渐变填充或渐变描边，请先在编辑器改为纯色，或下载 SVG 保留原效果。');
  return {fill,stroke,strokeWidth:parseFloat(s.strokeWidth)*scale,opacity,fillOpacity:Number(s.fillOpacity)*alpha(s.fill),strokeOpacity:Number(s.strokeOpacity)*alpha(s.stroke),dash:s.strokeDasharray==='none'?false:numbers(s.strokeDasharray).map(v=>v*scale),arrow:markerKind(s.markerEnd,root),arrowStart:markerKind(s.markerStart,root)};
}

/** Derive one editable scene from the CURRENT sanitized SVG, including all editor transforms. */
export async function svgToEditableScene(input) {
  const svg=sanitizeFigureSvg(input),doc=new DOMParser().parseFromString(svg,'image/svg+xml');
  const host=document.createElement('div');host.inert=true;host.setAttribute('aria-hidden','true');
  host.style.cssText='position:fixed;left:-40000px;top:0;pointer-events:none;opacity:0;';
  const root=document.importNode(doc.documentElement,true);host.append(root);document.body.append(host);
  try {
    if(document.fonts?.ready)await Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,1500))]);
    const [vx,vy,width,height]=numbers(root.getAttribute('viewBox'));
    const rootMatrix=root.getCTM().inverse(),shift=new DOMMatrix().translate(-vx,-vy),nodes=[];
    for(const e of root.querySelectorAll('*')) {
      if(!drawable.has(e.localName)||e.closest('defs,marker,clipPath,mask'))continue;
      let hidden=false;
      for(let p=e;p&&p!==host;p=p.parentElement){const s=getComputedStyle(p);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0)hidden=true;if((s.clipPath&&s.clipPath!=='none')||(s.maskImage&&s.maskImage!=='none'))throw Error('此图含裁剪或蒙版，暂不能无损导出 PPT。请简化相关效果，或使用 SVG 导出。');}
      if(hidden)continue;
      const m=shift.multiply(rootMatrix).multiply(e.getCTM()),base={id:e.id||`object-${nodes.length+1}`,groupPath:[],...styleOf(e,root,m)};
      for(let p=e.parentElement;p&&p!==root;p=p.parentElement)if(p.localName==='g')base.groupPath.unshift(p.id||`group-${Array.from(root.querySelectorAll('g')).indexOf(p)}`);
      if(e.localName==='text') {
        const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);let textNode,run=0;
        while((textNode=walker.nextNode())) {
          let value=textNode.textContent.replace(/\s+/g,' ');if(!value.trim())continue;
          const owner=textNode.parentElement,s=getComputedStyle(owner),font=parseFloat(s.fontSize);
          // A tspan's character indices are local to that tspan. Whitespace
          // between pretty-printed tspans still occupies indices in the parent.
          const range=document.createRange();range.setStart(owner,0);range.setEnd(textNode,0);
          const prefix=range.toString().replace(/\s+/g,' ').trimStart(),charIndex=prefix.length;
          if(!prefix)value=value.trimStart();
          if(charIndex+value.length>owner.getNumberOfChars())value=value.trimEnd();
          const count=value.length;
          // SVG character APIs give the actual baseline and anchor after tspan x/dx/dy layout.
          if(charIndex+count>owner.getNumberOfChars())throw Error('此图包含无法定位的复杂文字，请把标签拆为独立 text 后导出。');
          const pos=owner.getStartPositionOfChar(charIndex),length=owner.getSubStringLength(charIndex,count);
          const sx=Math.hypot(m.a,m.b),sy=Math.hypot(m.c,m.d),dot=m.a*m.c+m.b*m.d;
          if(Math.abs(dot)>0.001||Math.abs(sx-sy)>0.01*Math.max(sx,sy)||m.a*m.d-m.b*m.c<0)throw Error('倾斜、镜像或非等比缩放文字暂不能无损导出 PPT，请在编辑器恢复文字变换。');
          const w=Math.max(length,1)*sx+1,h=font*sy*1.3,rotation=Math.atan2(m.b,m.a)*180/Math.PI;
          const center=point(m,pos.x+(w/sx)/2,pos.y-font*.92+(h/sy)/2);
          nodes.push({...base,id:`${base.id}-${run++}`,type:'text',text:value,x:center.x-w/2,y:center.y-h/2,w,h,fontSize:font*sy,fontFamily:s.fontFamily,bold:Number(s.fontWeight)>=600||s.fontWeight==='bold',italic:s.fontStyle==='italic',fill:color(s.fill),stroke:'none',rotation,rotationBounds:'layout',anchor:'start',verticalAlign:'top'});
        }
      } else {
        const d=shapePath(e);if(!d)continue;
        const axisAligned=Math.abs(m.b)<1e-7&&Math.abs(m.c)<1e-7&&m.a>0&&m.d>0;
        let geometry;
        if(axisAligned&&['rect','circle','ellipse'].includes(e.localName)){
          const box=e.getBBox(),p=point(m,box.x,box.y);
          geometry={type:e.localName==='rect'?'rect':'ellipse',x:p.x,y:p.y,w:box.width*m.a,h:box.height*m.d,radius:attr(e,'rx',attr(e,'ry'))*Math.min(m.a,m.d)};
        } else geometry={type:'path',d:transformedPath(d,m)};
        nodes.push({...base,...geometry});
      }
    }
    if(!nodes.length)throw Error('没有可导出的图形对象。');
    if(nodes.length>5000)throw Error('图形对象过多，请拆分为多张图后导出。');
    return {version:1,canvas:{width,height},nodes,counts:{texts:nodes.filter(n=>n.type==='text').length,arrows:nodes.filter(n=>n.arrow||n.arrowStart).length,shapes:nodes.filter(n=>n.type!=='text').length}};
  } finally {host.remove();}
}

export function fitPptxScene(scene,layout='original') {
  if(layout!=='wide')return scene;
  const {width,height}=scene.canvas,w=Math.max(width,height*16/9),h=Math.max(height,width*9/16),dx=(w-width)/2,dy=(h-height)/2;
  return {...scene,canvas:{width:w,height:h},nodes:scene.nodes.map(n=>({...n,...(n.type==='path'?{d:transformEditablePath(n.d,1,1,dx,dy)}:{x:n.x+dx,y:n.y+dy})}))};
}
export async function createFigurePptx(svg,{layout='original'}={}) {
  const scene=fitPptxScene(await svgToEditableScene(svg),layout);
  const blob=await buildNativePptx(scene,files=>new Blob([zipSync(Object.fromEntries(files.map(f=>[f.name,f.data])),{level:0})]));
  return {blob,scene};
}

export async function downloadFigurePptx(svg,filename='研迹-可编辑科研图') {
  let layout='original';try{layout=JSON.parse(localStorage.getItem('yanji-figure-brief-v1')||'{}').pptxLayout;}catch{}
  const {blob,scene}=await createFigurePptx(svg,{layout}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,100)+'.pptx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  return scene.counts;
}
