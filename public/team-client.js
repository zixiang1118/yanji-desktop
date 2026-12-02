export let teamState={user:null,teams:[],activeTeam:null,filesReady:false};
export let teamSessionStatus='loading';
let initialized;
const selected=()=>{try{return localStorage.getItem('yanji-active-team')||'';}catch{return '';}};
export function selectTeam(id){localStorage.setItem('yanji-active-team',id);}
export async function accountRequest(path,body,method=body===undefined?'GET':'POST'){
 const user=!teamState.localWorkspace && !['/login','/register'].includes(path) ? teamState.user : null;
 const response=await fetch('/api/account'+path,{method,credentials:'same-origin',cache:'no-store',headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(user?{'X-Yanji-User':user.id}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 if(response.status===401 && !['/login','/register','/session'].includes(path) && globalThis.window?.yanjiDesktop)window.dispatchEvent(new Event('yanji-account-invalid'));
 const value=await response.json();if(!response.ok)throw Error(value.error||'课题组服务暂时不可用。');return value;
}
export async function initTeam(){return initialized||=accountRequest('/session').then(value=>{teamState={...value,activeTeam:value.teams.find(t=>t.id===selected())||value.teams[0]||null};teamSessionStatus='ready';return teamState;}).catch(error=>{teamSessionStatus='error';initialized=undefined;throw error;});}
export async function teamRequest(path,{method='GET',body,signal,raw=false}={}){
 await initTeam();const current=teamState;if(!current.user||current.localWorkspace)throw Error('请先登录课题组账号。');if(!current.activeTeam)throw Error('请先创建课题组或使用邀请码加入。');
 const form=body instanceof FormData;const response=await fetch(`/api/teams/${encodeURIComponent(current.activeTeam.id)}${path}`,{method,credentials:'same-origin',cache:'no-store',signal,headers:{'X-Yanji-User':current.user.id,...(body!==undefined&&!form?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:form?body:JSON.stringify(body)}:{})});
 if(response.status===401 && globalThis.window?.yanjiDesktop)window.dispatchEvent(new Event('yanji-account-invalid'));
 if(!response.ok){let value;try{value=await response.json();}catch{}throw Error(value?.error||'课题组请求失败，请刷新后重试。');}return raw?response.blob():response.json();
}
export async function reloadTeam(){try{const {semanticVectorStore}=await import('./knowledge-vector-store.js');await semanticVectorStore.clear();}catch{}try{new BroadcastChannel('yanji-team-session').postMessage('changed');}catch{}location.reload();}
if(typeof window!=='undefined'){try{const channel=new BroadcastChannel('yanji-team-session');channel.onmessage=()=>location.reload();}catch{}window.addEventListener('storage',event=>{if(event.key==='yanji-active-team')location.reload();});}
