import {openComposerPicker} from './composer-picker.js';

const modes = {
  ask:{label:'逐次确认',description:'由研迹在执行需要授权的电脑操作前询问你。'},
  full:{label:'完全访问电脑',description:'允许模型以当前 Windows 用户身份操作整台电脑，包括运行程序、查看整个屏幕和使用鼠标键盘。所有对话共用，研迹无需逐次确认。'}
};
const capabilities = {files:'本机文件',command:'研究命令',browser:'研迹浏览器',desktop:'桌面应用'};
let grants=null, fullComputerAccess=null;
export const desktopFullAccessEnabled=()=>fullComputerAccess===true;
export function readDesktopGrants(value){
  if(!value?.capabilities||typeof value.capabilities!=='object')return null;
  return Object.fromEntries(Object.keys(capabilities).map(key=>[key,value.capabilities[key]===true]));
}
const shield = '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6.2v5c0 4.5 3.2 7.8 7.5 10 4.3-2.2 7.5-5.5 7.5-10v-5L12 3Z"/><path class="desktop-access-check" d="m8.7 11.7 2.2 2.2 4.5-4.5"/></svg>';
const bridge = () => globalThis.window?.yanjiDesktop;
const hasAccessToggle = () => typeof bridge()?.onAccessToggle === 'function';
export const desktopAccessAvailable = () => typeof bridge()?.getAccessMode === 'function' && (hasAccessToggle() || typeof bridge()?.setAccessMode === 'function');
let mode=null, updating=false, version=0, installed=false;
let notify, hint;
function appearance(){
  if(fullComputerAccess===true)return 'full';
  if(!grants)return mode||'unknown';
  if(fullComputerAccess===null && Object.values(grants).every(Boolean))return 'full';
  return Object.values(grants).some(Boolean)?'partial':'ask';
}
const modeLabel = () => {
  const state=appearance();
  if(state==='unknown')return '正在读取电脑操作权限';
  const status=state==='full'?'完全访问电脑已开启':state==='ask'?'完全访问电脑未开启':'部分电脑操作已授权';
  if(fullComputerAccess===true)return status+'\n可运行程序、查看整个屏幕并使用鼠标键盘。\n当前账号所有对话免确认。';
  if(!grants)return status;
  const details=Object.entries(capabilities).map(([key,label])=>label+' · '+(grants[key]?'已授权':'逐次确认'));
  return [state==='full'?status+'，所有对话中的电脑操作无需逐次确认':status,...details].join('\n');
};
const pressed = state => state==='partial'?'mixed':String(state==='full');
const hintText = () => modeLabel()+(hasAccessToggle()?(appearance()==='full'?'\n点击关闭完全访问':'\n点击开启整台电脑的完全访问'):'');

export function desktopAccessButtonMarkup(){
  if(!desktopAccessAvailable())return '';
  const state=appearance();
  const attributes=hasAccessToggle()
    ? 'aria-label="电脑操作权限" aria-pressed="'+pressed(state)+'" aria-busy="'+updating+'"'
    : 'aria-label="'+modeLabel()+'" aria-haspopup="menu" aria-expanded="false"'+(updating?' disabled':'');
  return '<button type="button" class="desktop-access-button" data-desktop-access data-mode="'+state+'" '+attributes+'>'+shield+'</button>';
}
function renderButtons(){
  const state=appearance();
  for(const button of document.querySelectorAll('[data-desktop-access]')){
    button.dataset.mode=state;
    if(hasAccessToggle()){
      button.setAttribute('aria-pressed',pressed(state));
      button.setAttribute('aria-busy',String(updating));
    }else{
      button.disabled=updating;
      button.setAttribute('aria-label',modeLabel());
    }
  }
  if(hint)hint.textContent=hintText();
}
function hideHint(){
  if(!hint)return;
  hint.remove();
  hint=null;
}
function showHint(button){
  if(!button || button.disabled || button.getAttribute('aria-expanded')==='true')return;
  if(hint?.previousElementSibling===button)return;
  hideHint();
  hint=document.createElement('span');
  hint.className='desktop-access-hint';
  hint.setAttribute('role','tooltip');
  hint.setAttribute('popover','manual');
  hint.textContent=hintText();
  // Attach to this toolbar so a workspace rerender removes its tooltip as well.
  // The popover top layer keeps it visible above clipped composers and dialogs.
  button.after(hint);
  hint.showPopover();
  const rect=button.getBoundingClientRect(), width=hint.offsetWidth, height=hint.offsetHeight;
  hint.style.left=Math.max(6,Math.min(innerWidth-width-6,rect.left+(rect.width-width)/2))+'px';
  hint.style.top=(rect.top-height-6>=6?rect.top-height-6:rect.bottom+6)+'px';
}
function accept(value){
  if(!Object.hasOwn(modes,value?.mode))throw Error('无法读取电脑操作权限。');
  const previous=JSON.stringify([mode,grants,fullComputerAccess]);
  mode=value.mode;grants=readDesktopGrants(value);
  fullComputerAccess=typeof value.fullComputerAccess==='boolean'?value.fullComputerAccess:null;
  renderButtons();
  if(previous!==JSON.stringify([mode,grants,fullComputerAccess])){
    window.dispatchEvent(new CustomEvent('yanji-desktop-access-changed',{detail:{mode,capabilities:grants,fullComputerAccess}}));
  }
}
async function readMode(){
  const request=++version;
  try{
    const value=await bridge().getAccessMode();
    if(request===version&&!updating)accept(value);
  }catch(error){
    if(request===version&&!updating){mode=null;grants=null;fullComputerAccess=null;renderButtons();throw error;}
  }
}
async function selectMode(next){
  if(updating||next===appearance()||!Object.hasOwn(modes,next))return;
  updating=true;++version;renderButtons();
  try{accept(await bridge().setAccessMode({mode:next}));}
  catch(error){notify?.(error.message || '权限切换未完成');}
  finally{updating=false;renderButtons();}
}
export function initializeDesktopAccess(toast){
  if(installed||!desktopAccessAvailable())return;
  installed=true;notify=toast;
  const refresh=()=>{if(!updating)void readMode().catch(()=>{});};
  refresh();
  const unsubscribe=bridge().onAccessModeChanged?.(value=>{
    if(Object.hasOwn(modes,value?.mode)){++version;accept(value);}
  });
  if(typeof unsubscribe==='function')window.addEventListener('pagehide',unsubscribe,{once:true});
  const unsubscribeToggle=bridge().onAccessToggle?.(({pending,state,error})=>{
    ++version;
    updating=pending;
    if(state)accept(state);else renderButtons();
    if(error)notify?.('电脑权限切换失败，请重试。');
  });
  if(typeof unsubscribeToggle==='function')window.addEventListener('pagehide',unsubscribeToggle,{once:true});
  window.addEventListener('focus',refresh);
  const trigger=target=>target?.closest?.('[data-desktop-access]');
  document.addEventListener('pointerover',event=>{const button=trigger(event.target);if(button)showHint(button);});
  document.addEventListener('pointerout',event=>{
    const button=trigger(event.target);
    if(button && !button.contains(event.relatedTarget) && !button.matches(':focus-visible'))hideHint();
  });
  document.addEventListener('focusin',event=>{const button=trigger(event.target);if(button?.matches(':focus-visible'))showHint(button);});
  document.addEventListener('focusout',event=>{if(trigger(event.target))hideHint();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')hideHint();});
  window.addEventListener('resize',hideHint);
  window.addEventListener('scroll',hideHint,true);
  document.addEventListener('click',async event=>{
    const button=event.target.closest?.('[data-desktop-access]');
    if(!button)return;
    hideHint();
    if(hasAccessToggle()||updating)return;
    if(!mode){
      try{await readMode();}catch(error){notify?.(error.message||'无法读取电脑操作权限。');return;}
    }
    if(!button.isConnected||!mode)return;
    openComposerPicker({anchor:button,title:'电脑操作权限',selectedValue:appearance(),
      items:Object.entries(modes).map(([value,details])=>({value,...details})),onSelect:selectMode});
  });
}
