import { FIGURE_GALLERY, FIGURE_GALLERY_CATEGORIES, getFigureGalleryItem, searchFigureGallery } from './figure-gallery-data.js';
import { sanitizeFigureSvg } from './figure-output.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let favorites=[];try{favorites=JSON.parse(localStorage.getItem('yanji-figure-favorites-v1')||'[]').filter(id=>getFigureGalleryItem(id));}catch{}
let query='',category='all',sourceKind='all',onlyFavorites=false;
const isPaper=item=>item.source.kind==='paper';
function sourceMarkup(item,full=false) {
  const source=item.source;
  if(!isPaper(item))return `<span>${esc(source.label)} · ${esc(source.license)}</span>`;
  return `<div class="fg-source"><span class="fg-source-badge">论文样图 · ${esc(source.label)}</span>${full?`<p class="fg-paper-title">${esc(source.paperTitle)}</p><p>作者：${esc(source.authors.join('、'))}</p>`:''}<a href="${esc(source.paperUrl)}" target="_blank" rel="noopener noreferrer">查看原论文 ↗</a><span> · </span><a href="${esc(source.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(source.license)}</a>${full?`<p>图片版权归原作者。<a href="${esc(source.galleryUrl)}" target="_blank" rel="noopener noreferrer">图库来源 ↗</a> · 沿用图库裁图，研迹未修改。</p>`:''}</div>`;
}
export async function loadGallerySvg(id) {
  const item=getFigureGalleryItem(id);if(!item)throw Error('参考图不存在。');
  if(isPaper(item))throw Error('论文样图用于视觉参考，不是可直接编辑的 SVG 模板。');
  const response=await fetch(new URL(item.src,import.meta.url));if(!response.ok)throw Error('参考图加载失败，请稍后重试。');
  return {item,svg:sanitizeFigureSvg(await response.text())};
}
export async function loadGalleryReference(id) {
  const item=getFigureGalleryItem(id);if(!item)throw Error('参考图不存在。');
  if(!isPaper(item))return loadGallerySvg(id);
  const response=await fetch(new URL(item.src,import.meta.url));if(!response.ok)throw Error('论文样图加载失败，请稍后重试。');
  const blob=await response.blob();
  if(!['image/jpeg','image/png','image/webp'].includes(blob.type))throw Error('论文样图格式无效。');
  return {item,blob};
}
export function openFigureGallery(options) {
  const paperCount=FIGURE_GALLERY.filter(isPaper).length;
  options.modal('科研参考图库','借鉴布局、配色与表达；科学内容以你的研究材料为准。','layers',`<div class="figure-gallery-view"><div class="fg-intro"><strong>${paperCount} 张论文样图 · ${FIGURE_GALLERY.length-paperCount} 张原创模板</strong><span>论文样图保留作者与原文来源；原创模板可直接编辑。可与上传参考图混用，最多 10 张；多图先归纳，再挑选代表图生成。</span></div><div class="fg-sources" role="group" aria-label="参考图来源">${[['all','全部参考'],['paper','论文样图'],['original','原创模板']].map(([id,label])=>`<button type="button" data-fg-source="${id}" aria-pressed="${sourceKind===id}">${label}</button>`).join('')}</div><div class="fg-tools"><input id="fg-query" type="search" placeholder="搜索：论文、作者、framework、双分支…" aria-label="搜索参考图" value="${esc(query)}"><select id="fg-category" aria-label="参考图分类"><option value="all">全部类型</option>${FIGURE_GALLERY_CATEGORIES.map(c=>`<option value="${esc(c.id)}" ${category===c.id?'selected':''}>${esc(c.label)}</option>`).join('')}</select><label><input id="fg-favorites" type="checkbox" ${onlyFavorites?'checked':''}>只看收藏</label></div><div id="fg-summary" role="status"></div><div id="fg-grid" class="fg-grid"></div><div id="fg-error" role="alert"></div></div>`,`<div class="modal-footer"><button class="secondary-button" type="button" data-action="fw-choose-reference">上传自己的参考图</button><button class="primary-button" type="button" data-action="close-modal">完成选择</button></div>`,true);
  const view=document.querySelector('.figure-gallery-view');
  const update=()=>{
    const list=searchFigureGallery({query,category,sourceKind,favorites,onlyFavorites}),selected=options.getReferences();
    view.querySelectorAll('[data-fg-source]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.fgSource===sourceKind)));
    view.querySelector('#fg-summary').textContent=`${list.length} 张参考图 · 已选 ${selected.length}/10 张（含上传图片）`;
    view.querySelector('#fg-grid').innerHTML=list.length?list.map(item=>{const chosen=selected.some(r=>r.galleryId===item.id);return `<article class="fg-card ${chosen?'selected':''}" data-source="${item.source.kind}"><button class="fg-preview" type="button" data-fg="preview" data-id="${esc(item.id)}" aria-label="放大查看 ${esc(item.title)}"><img src="${esc(item.src)}" alt="${esc(item.title)}" loading="lazy"></button><div class="fg-card-body"><div class="fg-title"><strong>${esc(item.title)}</strong><button type="button" data-fg="favorite" data-id="${esc(item.id)}" aria-label="收藏 ${esc(item.title)}" aria-pressed="${favorites.includes(item.id)}">${favorites.includes(item.id)?'★':'☆'}</button></div><p>${esc(item.description)}</p><div class="fg-attribution">${sourceMarkup(item)}</div><div class="fg-actions"><button type="button" data-fg="select" data-id="${esc(item.id)}" ${chosen?'disabled':''}>${chosen?'已选参考':'用作参考'}</button><button type="button" data-fg="${isPaper(item)?'preview':'template'}" data-id="${esc(item.id)}">${isPaper(item)?'查看大图与来源':'打开模板'}</button></div></div></article>`;}).join(''):'<p class="figure-work-note">没有匹配的参考图，可以换个关键词或上传自己的图片。</p>';
  };
  view.querySelector('#fg-query').addEventListener('input',e=>{query=e.target.value;update();});
  view.querySelector('#fg-category').addEventListener('change',e=>{category=e.target.value;update();});
  view.querySelector('#fg-favorites').addEventListener('change',e=>{onlyFavorites=e.target.checked;update();});
  view.addEventListener('click',async e=>{
    const sourceButton=e.target.closest('[data-fg-source]');if(sourceButton){sourceKind=sourceButton.dataset.fgSource;update();return;}
    const button=e.target.closest('[data-fg]');if(!button)return;e.stopPropagation();
    const item=getFigureGalleryItem(button.dataset.id);if(!item)return;
    const error=view.querySelector('#fg-error');error.textContent='';
    try{
      if(button.dataset.fg==='favorite'){favorites=favorites.includes(item.id)?favorites.filter(id=>id!==item.id):[...favorites,item.id];localStorage.setItem('yanji-figure-favorites-v1',JSON.stringify(favorites));update();return;}
      if(button.dataset.fg==='preview'){
        options.modal(item.title,item.description,'layers',`<div class="fg-large"><img src="${esc(item.src)}" alt="${esc(item.title)}">${sourceMarkup(item,true)}<p>布局：${esc(item.style.layout)}</p><p>配色：${esc(item.style.palette)} · ${esc(item.style.connectors)}</p></div>`,`<div class="modal-footer"><button type="button" class="primary-button" data-action="fw-gallery">返回图库</button></div>`,true);return;
      }
      button.disabled=true;
      if(button.dataset.fg==='select'){const {svg,blob}=await loadGalleryReference(item.id);await options.onSelect(item,blob||svg);if(view.isConnected)update();}
      else {const {svg}=await loadGallerySvg(item.id);await options.onTemplate(item,svg);}
    }catch(reason){error.textContent=reason.message;button.disabled=false;}
  });
  update();
}
