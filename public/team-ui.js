import {teamState,teamSessionStatus,initTeam,accountRequest,teamRequest,selectTeam,reloadTeam} from './team-client.js';
import {migrateLocalKnowledge} from './knowledge-remote-store.js';
import {mountAuthArt} from './auth-art.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let config,busy=false,profileMenu,profileMenuOpen=false;
const button=(name,label)=>`<button type="button" class="secondary-button" data-team-action="${name}">${label}</button>`;
const identityLabel=role=>role==='mentor'?'导师':role==='student'?'学生':'待补选身份';
const avatarLabel=name=>Array.from(name.trim())[0]?.toLocaleUpperCase()||'研';
const profileMenuId='profile-menu';
const nativePopover=typeof HTMLElement!=='undefined'&&typeof HTMLElement.prototype.showPopover==='function';
const profileTrigger=()=>document.querySelector('[data-profile-trigger]');
const hasProfileMenu=()=>teamState.localWorkspace||teamState.user?.academicRole;
const canSwitchToLocal=()=>teamState.localWorkspace===false;
export function teamProfileMarkup(){
 const {user,activeTeam,localWorkspace}=teamState;
 const loading=teamSessionStatus==='loading',failed=teamSessionStatus==='error';
 const name=user?(user.displayName||user.username):loading?'正在同步账号…':failed?'账号暂不可用':'登录 / 注册';
 const identity=localWorkspace?'无需登录':user?[identityLabel(user.academicRole),activeTeam?(activeTeam.role==='admin'?'管理员':'组成员'):''].filter(Boolean).join(' · '):loading?'读取登录信息':failed?'点击重试':'登录后共享课题组资料';
 const team=user&&!localWorkspace?(activeTeam?.name||'尚未加入课题组'):'';
 const avatar=user?avatarLabel(name):'研';
 const label=localWorkspace?name:user?`个人账号：${name}，${identity}，${team}`:loading?'正在读取登录信息':failed?'重新读取账号信息':'登录或注册课题组账号';
 const menu=hasProfileMenu()?`data-profile-trigger aria-controls="${profileMenuId}" aria-expanded="${profileMenuOpen}" ${nativePopover?`popovertarget="${profileMenuId}"`:''}`:'';
 return `<button type="button" class="profile-account" data-team-action="profile" data-session-status="${teamSessionStatus}" aria-label="${esc(label)}" title="${esc([name,identity,team].filter(Boolean).join(' · '))}" ${loading?'disabled aria-busy="true"':''} ${menu}><span class="avatar" aria-hidden="true">${esc(avatar)}</span><span class="profile-info"><span class="profile-name">${esc(name)}</span><span class="profile-status">${esc(identity)}</span>${team?`<span class="profile-team">${esc(team)}</span>`:''}</span>${menu?config.icon('down','profile-indicator'):''}</button>`;
}
function syncTeamProfile(){
 const profile=document.querySelector('.profile-account');
 if(!profile)return;
 if(!profileMenu&&hasProfileMenu())initProfileMenu();
 const template=document.createElement('template');
 template.innerHTML=teamProfileMarkup();
 const updated=template.content.firstElementChild;
 if(profile.isEqualNode(updated))return;
 const focused=document.activeElement===profile;
 profile.replaceWith(updated);
 if(focused)updated.focus({preventScroll:true});
}
const welcomeKey='yanji-auth-welcome';
function queueWelcome(){
 if(globalThis.window?.yanjiDesktop)return;
 try{sessionStorage.setItem(welcomeKey,String(Date.now()));}catch{}
}
function consumeWelcome(){
 try{
  const queued=Number(sessionStorage.getItem(welcomeKey));
  if(!queued)return false;
  sessionStorage.removeItem(welcomeKey);
  const age=Date.now()-queued;
  return age>=0&&age<60_000;
 }catch{return false;}
}
const canInvite=()=>teamState.user?.academicRole==='mentor'&&teamState.activeTeam?.role==='admin';

function profileSummary(user){
 const name=user.displayName||user.username;
 const local=teamState.localWorkspace;
 return `<div class="profile-summary"><span class="profile-summary-avatar" aria-hidden="true">${esc(avatarLabel(name))}</span><div class="profile-summary-text"><strong>${esc(name)}</strong>${local?'':`<small>@${esc(user.username)}</small>`}</div>${local?'':`<span class="profile-identity">${identityLabel(user.academicRole)}</span>`}</div>`;
}

function profileMenuRow(icon,label,action,{team=false,signout=false}={}){
 return `<button type="button" class="profile-menu-row${signout?' is-signout':''}" ${team?'data-team-action':'data-action'}="${action}"><span class="profile-menu-icon">${config.icon(icon)}</span><span class="profile-menu-text">${label}</span>${signout?'':config.icon('chevron','profile-menu-chevron')}</button>`;
}

function profileMenuMarkup(){
 const {user,activeTeam,localWorkspace}=teamState;
 const accountMenu=localWorkspace?profileMenuRow('user','登录 / 注册云端账号','login',{team:true}):
   `${profileMenuRow('user','个人资料','profile-details',{team:true})}
     ${profileMenuRow('folder','课题组管理','account',{team:true})}
     ${canInvite()?profileMenuRow('plus','邀请成员','invite',{team:true}):''}`;
 return `<div class="profile-popover-main">
   ${profileSummary(user)}
   ${localWorkspace?'':`<p class="profile-summary-team">${config.icon('folder')}<span>${esc(activeTeam?.name||'尚未加入课题组')}</span></p>`}
   <div class="profile-menu-group" role="group" aria-label="账号与课题组">
     ${accountMenu}
   </div>
   <div class="profile-menu-group" role="group" aria-label="工作台">
     ${profileMenuRow('sparkle','模型设置','model-settings')}
     ${profileMenuRow('settings','数据与设置','settings')}
     ${profileMenuRow('help','关于研迹','about')}
   </div>
   ${localWorkspace?'':`<div class="profile-menu-group">
     ${canSwitchToLocal()?profileMenuRow('folder','使用本机工作台','local-workspace',{team:true}):''}
     ${profileMenuRow('arrow','退出登录','logout',{team:true,signout:true})}
   </div>`}
 </div>`;
}

function placeProfileMenu(){
 const bounds=profileTrigger()?.getBoundingClientRect();
 if(!bounds)return;
 profileMenu.style.setProperty('--profile-anchor-width',`${bounds.width}px`);
 profileMenu.style.setProperty('--profile-left',`${bounds.left}px`);
 profileMenu.style.setProperty('--profile-bottom',`${window.innerHeight-bounds.top+8}px`);
}

function setProfileMenuOpen(open){
 profileMenuOpen=open;
 profileTrigger()?.setAttribute('aria-expanded',String(open));
 if(open){
  profileMenu.innerHTML=profileMenuMarkup();
  profileMenu.querySelector('.profile-menu-row')?.setAttribute('autofocus','');
  placeProfileMenu();
 }
}

function closeProfileMenu(restoreFocus=false){
 if(!profileMenuOpen)return;
 if(nativePopover)profileMenu.hidePopover();
 else{profileMenu.hidden=true;setProfileMenuOpen(false);}
 if(restoreFocus)profileTrigger()?.focus({preventScroll:true});
}

function initProfileMenu(){
 profileMenu=document.createElement('section');
 profileMenu.id=profileMenuId;
 profileMenu.className='profile-popover';
 profileMenu.setAttribute('aria-label','个人账号菜单');
 if(nativePopover){
  profileMenu.setAttribute('popover','auto');
  profileMenu.addEventListener('beforetoggle',event=>setProfileMenuOpen(event.newState==='open'));
 }else profileMenu.hidden=true;
 document.body.append(profileMenu);
 profileMenu.addEventListener('click',event=>{
  if(event.target.closest('.profile-menu-row'))closeProfileMenu(true);
 });
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!profileMenuOpen)return;
  event.preventDefault();
  event.stopPropagation();
  closeProfileMenu(true);
 },true);
 window.addEventListener('resize',()=>{if(profileMenuOpen)placeProfileMenu();});
 document.addEventListener('scroll',event=>{
  if(profileMenuOpen&&event.target.contains(profileTrigger()))placeProfileMenu();
 },{capture:true,passive:true});
}

function profileDetails(){
 const {user,activeTeam}=teamState;
 if(!user)return authForm();
 const rows=[['姓名',user.displayName||user.username],['账号',user.username],['身份',identityLabel(user.academicRole)],
  ['当前课题组',activeTeam?.name||'尚未加入课题组']];
 const details=rows.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('');
 config.modal('个人资料','查看你的账号与课题组信息。','user',
  `<div class="profile-details">${profileSummary(user)}<dl class="profile-details-list">${details}</dl></div>`,
  `<div class="modal-footer profile-details-footer">${button('password','修改密码')}</div>`,false,
  {focusSelector:'[data-action="close-modal"]',preventFocusScroll:true});
}

export function teamMarkup(){
 const {user,activeTeam,localWorkspace}=teamState;
 const details=localWorkspace?'登录云端账号后，可与课题组成员共享资料、全文和文献卡。':
   user?`${esc(user.displayName)} · ${identityLabel(user.academicRole)} · ${activeTeam?(activeTeam.role==='admin'?'管理员':'组成员'):'尚未加入课题组'}`:'登录后，与课题组成员共享资料、全文和文献卡。';
 const label=localWorkspace?'登录 / 注册云端账号':user?'账号与课题组':'登录 / 注册';
 return `<section class="team-panel" aria-label="课题组共享"><div><strong>${activeTeam?esc(activeTeam.name):'课题组知识库'}</strong><p>${details}</p></div><div class="team-actions">${button('account',label)}${activeTeam?button('migrate','迁移本机资料')+button('refresh','刷新共享资料'):''}</div></section>`;
}
export function initTeamUI(options){
 config=options;
 const welcomeQueued=consumeWelcome()&&!globalThis.window?.yanjiDesktop;
 initTeam().then(state=>{
  syncTeamProfile();
  if(!state.user){
   authForm();
  }else if(welcomeQueued){
   import('./welcome-intro.js').then(({playWelcomeIntro})=>playWelcomeIntro()).catch(()=>{});
  }
 },syncTeamProfile);
 document.addEventListener('click',async event=>{
  const element=event.target.closest('[data-team-action]');
  if(element?.hasAttribute('data-profile-trigger')){
   if(!profileMenu)initProfileMenu();
   if(nativePopover)return;
   if(profileMenuOpen)closeProfileMenu(true);
   else{
    setProfileMenuOpen(true);
    profileMenu.hidden=false;
    profileMenu.querySelector('[autofocus]')?.focus({preventScroll:true});
   }
   return;
  }
  if(!nativePopover&&profileMenuOpen&&!profileMenu.contains(event.target))closeProfileMenu();
  if(!element)return;
  event.preventDefault();
  if(busy)return;
  try{await action(element.dataset.teamAction,element);}catch(error){showError(error);}finally{syncTeamProfile();}
 });
 document.addEventListener('submit',async event=>{if(!event.target.matches('[data-team-form]'))return;event.preventDefault();if(busy)return;const form=event.target;if(!form.reportValidity())return;const values=Object.fromEntries(new FormData(form)),submit=form.querySelector('[type=submit]');busy=true;submit.disabled=true;try{await submitForm(form.dataset.teamForm,values);}catch(error){showError(error);}finally{busy=false;if(submit.isConnected)submit.disabled=false;}});
}
function showError(error){const output=document.querySelector('#team-error');if(output)output.textContent=error.message;else config.toast(error.message);}
const footer='<p id="team-error" class="form-error" role="alert"></p>';
function formMarkup(kind,fields,label){return `<form data-team-form="${kind}">${fields}<button type="submit" class="primary-button">${label}</button></form>`;}
const input=(name,label,type='text',extra='')=>`<div class="form-field"><label for="team-${name}">${label}</label><input id="team-${name}" name="${name}" type="${type}" required ${extra}></div>`;
function identityFields(){
 return `<fieldset class="team-identity"><legend>身份 <span class="required">*</span></legend><div class="team-identity-options">${[['mentor','导师','管理课题组并邀请成员'],['student','学生','通过邀请码加入课题组']].map(([value,label,description])=>`<label class="team-role-option"><input id="team-role-${value}" type="radio" name="academicRole" value="${value}" required><span><strong>${label}</strong><small>${description}</small></span></label>`).join('')}</div><p class="team-identity-note">仅导师且为本组管理员时，可以生成邀请码。</p></fieldset>`;
}
function authForm(register=false){
 const kind=register?'register':'login';
 if(document.querySelector(`.team-auth-branded [data-team-form="${kind}"]`))return;
 const fields=input('username','账号','text',`minlength="3" maxlength="64" pattern="[a-zA-Z0-9_.\\-]+" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="${register?'设置账号（英文、数字、_、- 或 .）':'请输入你的账号'}"`)
  +(register?input('displayName','姓名','text','maxlength="60" autocomplete="name" placeholder="填写你的姓名"'):'')
  +input('password','密码','password',`minlength="10" maxlength="128" autocomplete="${register?'new-password':'current-password'}" placeholder="${register?'设置 10–128 位密码':'输入你的密码'}"`)
  +(register?identityFields():'');
 const tabs=`<div class="auth-tabs" role="group" aria-label="选择登录或注册"><button type="button" class="auth-tab ${register?'':'active'}" data-team-action="login" aria-pressed="${!register}">账号登录</button><button type="button" class="auth-tab ${register?'active':''}" data-team-action="register" aria-pressed="${register}">注册账号</button></div>`;
 config.modal('欢迎使用研迹 Science',register?'创建个人账号，开启你的科研旅程':'登录账号，继续你的科研旅程','user',
  `<form class="team-auth-form" data-team-form="${kind}">${tabs}${fields}${footer}<button type="submit" class="primary-button">${register?'注册并登录':'登 录'}</button></form>`,
  '<p class="auth-footnote">文献阅读 · 论文写作 · 课题组协作</p>');
 const dialog=document.querySelector('.modal');
 dialog?.classList.add('team-auth-modal','team-auth-branded');
 dialog?.insertAdjacentHTML('afterbegin','<aside class="auth-art"><canvas class="auth-art-canvas" aria-hidden="true"></canvas><div class="auth-art-veil" aria-hidden="true"></div><div class="auth-art-top"><p class="auth-art-brand">研迹 Science</p><p class="auth-art-sub">你的 AI 科研工作台</p></div><div class="auth-art-caption"><h2>让每一步研究，<br>有迹可循。</h2><div class="auth-art-line" aria-hidden="true"></div><p>连接文献、灵感与发现。<br>从读懂一篇论文，到写下自己的研究。</p></div></aside>');
 mountAuthArt(dialog?.querySelector('.auth-art-canvas'));
}
function identityForm(){
 config.modal('补充账号身份','请选择你的身份，已有资料和课题组归属会保留。','user',`<form class="team-auth-form" data-team-form="identity">${identityFields()}${footer}<button type="submit" class="primary-button">保存身份</button></form>`,canSwitchToLocal()?button('local-workspace','使用本机工作台'):'');
 document.querySelector('.modal')?.classList.add('team-auth-modal');
}
async function account(){await initTeam();if(!teamState.user||teamState.localWorkspace){authForm();return;}if(!teamState.user.academicRole)return identityForm();const members=teamState.activeTeam?await teamRequest('/members'):[],invites=teamState.activeTeam?.role==='admin'?await teamRequest('/invites'):[];config.modal('账号与课题组',esc(teamState.user.displayName)+' · '+identityLabel(teamState.user.academicRole)+' · '+esc(teamState.user.username),'user',`<div class="team-settings">${teamState.teams.length?`<div class="form-field"><label for="team-switch">当前课题组</label><select id="team-switch">${teamState.teams.map(t=>`<option value="${esc(t.id)}" ${t.id===teamState.activeTeam?.id?'selected':''}>${esc(t.name)}</option>`).join('')}</select>${button('switch','切换课题组')}</div>`:''}<div class="team-actions">${button('create','创建课题组')}${button('join','使用邀请码加入')}${canInvite()?button('invite','生成一次性邀请码'):''}</div>${members.length?`<h3>组成员</h3><ul class="team-members">${members.map(m=>`<li><span>${esc(m.displayName)} · ${identityLabel(m.academicRole)} · ${m.role==='admin'?'管理员':'成员'}</span>${teamState.activeTeam.role==='admin'&&m.role!=='admin'?`<button type="button" class="text-button" data-team-action="remove" data-id="${esc(m.id)}">移除</button>`:''}</li>`).join('')}</ul>`:''}${invites.filter(i=>!i.usedBy&&!i.revoked&&i.expires>Date.now()).length?'<h3>待使用的邀请码</h3>'+invites.filter(i=>!i.usedBy&&!i.revoked&&i.expires>Date.now()).map(i=>`<p>${esc(new Date(i.expires).toLocaleDateString())} 到期 <button type="button" class="text-button" data-team-action="revoke" data-id="${esc(i.id)}">撤销</button></p>`).join(''):''}${!teamState.filesReady?'<p class="form-info">站点尚未配置原文件存储，目前不能上传文件。请联系站点管理员。</p>':''}${footer}</div>`,`<div class="team-actions">${button('password','修改密码')}${button('logout','退出登录')}</div>`);}
async function action(name,element){
 if(name==='account'||name==='profile')return account();if(name==='register'||name==='login')return authForm(name==='register');
 if(name==='local-workspace'&&canSwitchToLocal()){
  await accountRequest('/local-workspace',{});
  return reloadTeam();
 }
 if(name==='profile-details')return profileDetails();
 if(name==='create'||name==='join')return config.modal(name==='create'?'创建课题组':'加入课题组',name==='create'?'你将成为这个课题组的管理员。':'向课题组管理员获取一次性邀请码。','user',formMarkup(name,input(name==='create'?'name':'code',name==='create'?'课题组名称':'邀请码','text',name==='create'?'maxlength="80"':'minlength="64" maxlength="64"'),name==='create'?'创建':'加入')+footer);
 if(name==='switch'){selectTeam(document.querySelector('#team-switch').value);return reloadTeam();}
 if(name==='logout'){await accountRequest('/logout',{});sessionStorage.clear();if(globalThis.window?.yanjiDesktop)window.dispatchEvent(new Event('yanji-account-invalid'));return reloadTeam();}
 if(name==='password'){
  if(element.closest('.profile-details-footer'))profileTrigger()?.focus({preventScroll:true});
  return config.modal('修改密码','修改后其他设备需要重新登录。','user',formMarkup('password',input('currentPassword','原密码','password','autocomplete="current-password" maxlength="128"')+input('password','新密码','password','minlength="10" maxlength="128" autocomplete="new-password"'),'保存新密码')+footer);
 }
 if(name==='invite'){if(!canInvite())throw Error('只有本组的导师管理员可以生成邀请码。');const invite=await teamRequest('/invites',{method:'POST',body:{}});return config.modal('邀请成员','邀请码有效期 7 天，仅可使用一次。请发给要加入的成员。','user',`<textarea readonly aria-label="邀请码" class="team-invite-code">${esc(invite.code)}</textarea><p>有效期至 ${esc(new Date(invite.expires).toLocaleString())}。关闭后不再显示原码，可在账号与课题组里撤销。</p>`);}
 if(name==='revoke'){await teamRequest('/invites/'+encodeURIComponent(element.dataset.id),{method:'DELETE',body:{}});return account();}
 if(name==='remove'){config.modal('移除组成员','该成员将失去此课题组资料的访问权限。','user',`<button type="button" class="primary-button" data-team-action="remove-confirm" data-id="${esc(element.dataset.id)}">确认移除</button>`+footer);return;}
 if(name==='remove-confirm'){await teamRequest('/members/'+encodeURIComponent(element.dataset.id),{method:'DELETE',body:{}});return account();}
 if(name==='refresh')return config.refresh();
 if(name==='migrate'){const {listKnowledgeDocuments,listKnowledgeBases}=await import('./knowledge-local-store.js');const [docs,bases]=await Promise.all([listKnowledgeDocuments(),listKnowledgeBases()]);config.modal('迁移本机资料到课题组',`目标：${teamState.activeTeam.name}`,'book',`<p>本浏览器中有 ${bases.length} 个分类、${docs.length} 份资料。迁移后，<strong>${esc(teamState.activeTeam.name)}的所有成员</strong>可以查看资料、笔记、原文件和文献卡。</p><p>本机数据保留；已存在的相同资料会跳过。中断后可以重试继续。</p>${footer}`,`<button type="button" class="primary-button" data-team-action="migrate-confirm" ${!docs.length?'disabled':''}>迁移并与本组共享</button>`);return;}
 if(name==='migrate-confirm'){busy=true;element.disabled=true;try{const result=await migrateLocalKnowledge(message=>{document.querySelector('#team-error').textContent=message;});config.closeModal();await config.refresh();config.toast(`已迁移 ${result.imported} 份，跳过 ${result.skipped} 份；本机资料已保留。`);}finally{busy=false;if(element.isConnected)element.disabled=false;}}
}
async function submitForm(kind,values){
 if(kind==='identity'){await accountRequest('/identity',values);return reloadTeam();}
 if(kind==='register'||kind==='login'){
  await accountRequest('/'+kind,values);
  queueWelcome();
  return reloadTeam();
 }
 if(kind==='create'){const result=await accountRequest('/teams',values);selectTeam(result.id);return reloadTeam();}
 if(kind==='join'){const result=await accountRequest('/join',values);selectTeam(result.teamId);return reloadTeam();}
 if(kind==='password'){await accountRequest('/password',values);return reloadTeam();}
}
