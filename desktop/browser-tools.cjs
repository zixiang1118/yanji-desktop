'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {createPolicy,startPublicProxy,fetchDocument}=require('./browser-network.cjs');
const MAX_DOWNLOAD=32*1024*1024;
const sensitiveRoute=/(?:^|[/_-])(?:login|log-in|signin|sign-in|oauth2?|sso|password|passkey|credentials|payment|checkout|2fa|mfa)(?:[/_.-]|$)/i;
const safeExtensions=new Set(['.pdf','.docx','.xlsx','.pptx','.txt','.md','.csv','.tsv','.json','.png','.jpg','.jpeg','.webp']);
const methods=new Set(['browser_open','browser_tabs','browser_switch_tab','browser_read','browser_click','browser_fill','browser_download','browser_handoff']);
const cleanText=text=>String(text||'').replace(/\b(?:Bearer\s+[\w.=-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi,'〔已隐藏〕');
const no=(message,code='BROWSER_SCOPE')=>Object.assign(new Error(message),{code});

async function installedBrowser(configured) {
  const dirs=[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean);
  const candidates=configured?[configured]:['Microsoft/Edge/Application/msedge.exe','Google/Chrome/Application/chrome.exe']
    .flatMap(file=>dirs.map(dir=>path.join(dir,file)));
  for(const exe of candidates){try{if(path.isAbsolute(exe)&&(await fs.stat(exe)).isFile())return exe;}catch{}}
  throw no('未找到 Microsoft Edge 或 Google Chrome，请先安装浏览器。','BROWSER_MISSING');
}

function permittedStart(policy,value,starts) {
  const requested=policy.url(value);requested.hash='';
  for(const entry of Array.isArray(starts)?starts:[]){
    let start;try{start=policy.url(entry);}catch{continue;}start.hash='';
    if(start.href===requested.href)return requested.href;
    if(start.href==='https://www.bing.com/search' && requested.origin===start.origin && requested.pathname==='/search' &&
      [...requested.searchParams.keys()].every(key=>key==='q') && requested.searchParams.get('q')?.length<=300)return requested.href;
  }
  throw no('请从用户本轮指定的网址或已显示的页面链接开始。');
}

function displayedUrl(value) {
  const u=new URL(value);
  return u.origin+u.pathname.replace(/\b[a-zA-Z0-9_-]{40,}\b/g,'〔已隐藏〕');
}

function researchUrl(value) {
  const url=new URL(value);
  url.hash='';
  for(const key of [...url.searchParams.keys()]) if(/token|secret|password|signature|credential|api.?key|^x-amz-/i.test(key))url.searchParams.delete(key);
  return url.href;
}

// These two fixed functions run in the page. No selector or script comes from the model.
function pageSummary(){
  const visible=e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&e.getClientRects().length>0;
  const privateInput=[...document.querySelectorAll('input')].some(e=>visible(e)&&
    (e.type==='password'||/password|one-time-code|cc-number|cc-csc|验证码|密码|passcode|验证码/i.test([e.autocomplete,e.name,e.id,e.placeholder].join(' '))));
  if(privateInput)return {privatePage:true,text:'',title:''};
  const walker=document.createTreeWalker(document.body || document.documentElement,NodeFilter.SHOW_TEXT);
  const parts=[];let length=0,checked=0,node;
  while((node=walker.nextNode()) && checked++<6000 && length<12000){
    const el=node.parentElement;
    if(!el || el.closest('script,style,noscript,template,textarea,input,select,[contenteditable],[aria-hidden="true"],[hidden]') || !visible(el))continue;
    const text=node.data.replace(/\s+/g,' ').trim();
    if(text){parts.push(text);length+=text.length+1;}
  }
  return {privatePage:false,title:document.title.slice(0,170),text:parts.join(' ').slice(0,12000)};
}

function describeElement(el) {
  if(!el.isConnected||!el.checkVisibility({visibilityProperty:true,opacityProperty:true})||!el.getClientRects().length||
    el.closest('[inert],[hidden],[aria-hidden="true"]') || el.matches(':disabled,[aria-disabled="true"]'))return null;
  const tag=el.tagName.toLowerCase(),type=(el.type||'').toLowerCase();
  const label=(el.getAttribute('aria-label') || el.labels?.[0]?.innerText || (tag==='button'||tag==='a'?el.innerText:'') || el.getAttribute('placeholder') ||
    el.getAttribute('title') || (type==='submit'?'提交':'')).replace(/\s+/g,' ').trim().slice(0,130);
  if(/密码|验证码|密钥|银行卡|上传|password|passcode|one.time|secret|token|credit.card|captcha|upload/i.test(
    [el.autocomplete,el.name,el.id,label].join(' ')))return null;
  if(tag==='a'){
    let u;try{u=new URL(el.href);}catch{return null;}
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;
    return {role:'link',name:label||u.hostname,href:u.href,download:el.getAttribute('download')};
  }
  if(tag==='textarea'||(tag==='input'&&['text','search','url'].includes(type)))return {role:'textbox',name:label||'文本输入'};
  if(tag==='button'||(tag==='input'&&['submit','button'].includes(type))||el.getAttribute('role')==='button')
    return {role:'button',name:label||'按钮'};
  return null;
}

function downloadName(url,headers,linkName) {
  const disposition=String(headers['content-disposition']||'');
  const encoded=disposition.match(/filename\*\s*=\s*UTF-8''([^;\s]+)/i)?.[1];
  const simple=disposition.match(/filename\s*=\s*"([^"]+)"/i)?.[1] || disposition.match(/filename\s*=\s*([^;\s]+)/i)?.[1];
  let name=encoded || simple || linkName || new URL(url).pathname.split('/').pop() || '';
  try{name=decodeURIComponent(name);}catch{}
  name=path.win32.basename(name).replace(/[<>:"|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,160);
  return name;
}
function validateDownload(name,bytes,headers) {
  const ext=path.extname(name).toLowerCase(),start=bytes.subarray(0,512).toString('utf8').trimStart();
  if(!safeExtensions.has(ext)||!bytes.length||/text\/html|x-msdownload|javascript|svg\+xml/i.test(headers['content-type']||'')||
    /^(?:<!doctype\s+html|<html\b|<script\b|<svg\b)/i.test(start))throw no('此链接未提供支持的研究文档、数据表或图片。');
  if(ext==='.pdf'&&!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw no('下载内容与 PDF 格式不符。');
  if(['.docx','.xlsx','.pptx'].includes(ext)&&!bytes.subarray(0,4).equals(Buffer.from([80,75,3,4])))throw no('下载内容与 Office 文档格式不符。');
  if(['.txt','.md','.csv','.tsv','.json'].includes(ext)&&bytes.includes(0))throw no('下载内容不是普通文本。');
  if((ext==='.png'&&!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||
    (['.jpg','.jpeg'].includes(ext)&&!bytes.subarray(0,3).equals(Buffer.from([255,216,255])))||
    (ext==='.webp'&&!(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')))throw no('下载内容与图片格式不符。');
}

function createBrowserTools({stateDir,executablePath,blockedHosts=[],testOrigin,headless=false}={}){
  if(!path.isAbsolute(stateDir||''))throw Error('浏览器资料目录必须是绝对路径。');
  const policy=createPolicy({blockedHosts,testOrigin}),accounts=new Map(),turns=new Map();
  async function launch(account){
    const exe=await installedBrowser(executablePath);
    const profile=path.join(stateDir,crypto.createHash('sha256').update(account).digest('hex'));
    await fs.mkdir(profile,{recursive:true,mode:0o700});
    const proxy=await startPublicProxy(policy);
    try{
      const {chromium}=require('playwright-core');
      const context=await chromium.launchPersistentContext(profile,{executablePath:exe,headless,viewport:null,
        proxy:proxy.config,serviceWorkers:'block',acceptDownloads:false,timeout:30000,
        args:['--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--disable-extensions','--disable-sync']});
      await context.route('**/*',async route=>{
        try{
          const request=route.request();
          policy.url(request.url());
          if(/multipart\/form-data/i.test(request.headers()['content-type']||''))throw no('浏览器工具不上传本地文件。');
          await route.continue();
        }catch{await route.abort('blockedbyclient').catch(()=>{});}
      });
      function guard(page){
        page.setDefaultTimeout(8000);page.setDefaultNavigationTimeout(20000);
        page.on('dialog',dialog=>void dialog.dismiss().catch(()=>{}));
        page.on('filechooser',chooser=>void chooser.setFiles([]).catch(()=>{}));
        page.on('download',download=>void download.cancel().catch(()=>{}));
        page.on('framenavigated',frame=>{
          if(frame!==page.mainFrame()||frame.url()==='about:blank'||frame.url()==='chrome-error://chromewebdata/')return;
          try{policy.url(frame.url());}catch{void page.close().catch(()=>{});}
        });
      }
      context.on('page',guard);for(const page of context.pages())guard(page);
      const record={context,proxy,owner:null,conversations:new Map()};
      context.on('close',()=>{
        if(accounts.get(account)?.record===record)accounts.delete(account);
        void proxy.close().catch(()=>{});
      });
      return record;
    }catch(error){await proxy.close();throw error;}
  }
  function accountBrowser(account){
    if(!accounts.has(account)){
      const slot={};
      slot.pending=launch(account).then(r=>(slot.record=r),e=>{if(accounts.get(account)===slot)accounts.delete(account);throw e;});
      accounts.set(account,slot);
    }
    return accounts.get(account).pending;
  }
  function clearNodes(turn){
    for(const item of turn.nodes.values())void item.handle.dispose().catch(()=>{});
    turn.nodes.clear();
  }
  function endTurn(sessionId){
    const turn=turns.get(sessionId);if(!turn)return;
    turn.callerSignal.removeEventListener('abort',turn.onAbort);
    turn.stop.abort(no('浏览器任务已结束。','BROWSER_CANCELED'));
    if(turn.busy)void turn.page?.close().catch(()=>{});
    turns.delete(sessionId);clearNodes(turn);
    if(turn.browser?.owner===turn)turn.browser.owner=null;
  }
  function valid(turn){
    turn.signal.throwIfAborted();
    if(turns.get(turn.id)!==turn)throw no('浏览器任务已结束。','BROWSER_CANCELED');
  }
  function getTurn(input,name){
    const {account,sessionId,signal}=input;
    const conversation=typeof input.conversationId==='string' && input.conversationId.length<=512 ? input.conversationId : '';
    if(typeof account!=='string'||!account||typeof sessionId!=='string'||!sessionId||!signal?.throwIfAborted)throw no('缺少有效浏览器任务。');
    signal.throwIfAborted();
    let turn=turns.get(sessionId);
    if(!turn){
      if(name!=='browser_open'&&!accounts.get(account)?.record?.conversations.get(conversation)?.tabs.size){
        if(name==='browser_tabs')return null;
        throw no('请先打开本轮指定的公开网址。');
      }
      const stop=new AbortController();
      turn={id:sessionId,account,conversation,callerSignal:signal,signal:AbortSignal.any([signal,stop.signal]),stop,nodes:new Map()};
      turn.onAbort=()=>{endTurn(sessionId);void turn.page?.close().catch(()=>{});};
      signal.addEventListener('abort',turn.onAbort,{once:true});turns.set(sessionId,turn);
    }
    if(turn.account!==account||turn.conversation!==conversation||turn.callerSignal!==signal)throw no('浏览器不属于当前任务。');
    return turn;
  }
  function setTab(turn,id){
    const tab=turn.group.tabs.get(id);
    if(!tab||tab.page.isClosed())throw no('该标签已关闭或不属于当前对话。');
    clearNodes(turn);
    turn.group.active=id;turn.page=tab.page;
  }
  async function newTab(turn){
    const {group,browser,conversation}=turn;
    const page=await turn.browser.context.newPage();
    try{valid(turn);}catch(error){await page.close();throw error;}
    const id=crypto.randomUUID();
    group.tabs.set(id,{page,title:'',url:''});setTab(turn,id);
    if(conversation)browser.conversations.set(conversation,group);
    page.once('close',()=>{
      group.tabs.delete(id);
      if(group.active===id)group.active=[...group.tabs.keys()].at(-1)||null;
      if(!group.tabs.size&&conversation&&browser.conversations.get(conversation)===group){
        browser.conversations.delete(conversation);
      }
    });
  }
  function tabList(turn){
    const tabs=[];
    for(const [tabId,{page,title,url:previous}] of turn.group.tabs){
      if(page.isClosed())continue;
      let url;try{url=displayedUrl(policy.url(page.url()).href);}catch{continue;}
      const privatePage=sensitiveRoute.test(new URL(url).pathname);
      tabs.push({tabId,url:privatePage?new URL(url).origin:url,title:privatePage?'手动操作':previous===url?title:new URL(url).hostname,active:tabId===turn.group.active});
    }
    return {activeTabId:turn.group.active,tabs};
  }
  async function privatePage(turn){
    if(sensitiveRoute.test(new URL(turn.page.url()).pathname))return true;
    return (await turn.page.evaluate(pageSummary)).privatePage;
  }
  async function navigate(turn,url){
    await policy.destination(url);valid(turn);
    try{await turn.page.goto(url,{waitUntil:'domcontentloaded'});}
    catch{
      await turn.page.close().catch(()=>{});turn.page=null;valid(turn);
      throw no('网页未能打开，可能被网站、网络或本机访问限制阻止。','BROWSER_NAVIGATION');
    }
  }
  async function read(turn,researchBrowser){
    valid(turn);clearNodes(turn);
    const url=(researchBrowser?researchUrl:displayedUrl)(policy.url(turn.page.url()).href);
    const redacted={url:new URL(url).origin,title:'手动操作',text:'此页面涉及登录或敏感信息，请在可见浏览器中手动完成。',nodes:[],handoffRequired:true};
    if(sensitiveRoute.test(new URL(url).pathname))return redacted;
    const summary=await turn.page.evaluate(pageSummary);
    if(summary.privatePage)return redacted;
    const list=await turn.page.evaluateHandle(()=>[...document.querySelectorAll('a[href],button,input,textarea,[role="button"]')]
      .filter(el=>el.getClientRects().length&&el.checkVisibility({visibilityProperty:true,opacityProperty:true})).slice(0,100));
    const handles=await list.getProperties();
    const nodes=[];
    try{
      const described=await Promise.all([...handles.values()].map(async handle=>({handle,details:await handle.evaluate(describeElement)})));
      valid(turn);
      for(const {handle,details} of described){
        if(details?.href){try{policy.url(details.href);}catch{await handle.dispose();continue;}}
        if(!details){await handle.dispose();continue;}
        const id=crypto.randomUUID();
        turn.nodes.set(id,{handle,details});
        nodes.push({id,role:details.role,name:cleanText(details.name),...(details.href&&{url:displayedUrl(details.href)})});
      }
    }catch(error){for(const handle of handles.values())void handle.dispose().catch(()=>{});throw error;}
    finally{await list.dispose();}
    return {url,title:cleanText(summary.title),text:cleanText(summary.text),nodes};
  }
  async function execute(input,name,args={}){
    if(!methods.has(name))throw no('未知浏览器操作。');
    if(input.researchBrowser && name==='browser_download' && args.url) {
      if(args.id || !input.startUrls.includes(args.url)) throw no('直接下载需要用户本轮指定的资料网址。');
      const url=permittedStart(policy,args.url,input.startUrls);
      const result=await fetchDocument(policy,url,{signal:AbortSignal.any([input.signal,AbortSignal.timeout(45000)]),cookiesFor:async()=>'',maxBytes:MAX_DOWNLOAD});
      const suggestedName=downloadName(result.url,result.headers);
      validateDownload(suggestedName,result.bytes,result.headers);
      const output=await input.saveDownload({suggestedName,bytes:result.bytes});
      return {...output,title:suggestedName,url:researchUrl(result.url)};
    }
    const start=name==='browser_open'?permittedStart(policy,args.url,input.startUrls):null;
    const turn=getTurn(input,name);
    if(!turn)return {activeTabId:null,tabs:[]};
    if(turn.busy)throw no('请等待本轮上一项浏览器操作。');
    turn.busy=true;
    try{
      if(!turn.browser){
        const browser=await accountBrowser(turn.account);valid(turn);
        if(browser.owner&&browser.owner!==turn)throw no('此账号已有进行中的浏览器任务。');
        browser.owner=turn;turn.browser=browser;
        turn.group=(turn.conversation&&browser.conversations.get(turn.conversation))||{tabs:new Map(),active:null};
        if(turn.group.active){setTab(turn,turn.group.active);await turn.page.bringToFront();}
      }
      if(turn.group.active&&turn.group.tabs.get(turn.group.active)?.page!==turn.page)setTab(turn,turn.group.active);
      if(name==='browser_tabs')return tabList(turn);
      if(name==='browser_switch_tab'){
        setTab(turn,args.tabId);await turn.page.bringToFront();
      }else if(start){
        if(args.newTab===true||!turn.page||turn.page.isClosed())await newTab(turn);
        await turn.page.bringToFront();
        await navigate(turn,start);
      }else{
        valid(turn);
        if(!turn.page||turn.page.isClosed())throw no('浏览器页面已关闭，请重新打开本轮网址。');
        policy.url(turn.page.url());
        if(name==='browser_handoff'){
          if(typeof input.requestHandoff!=='function')throw no('当前界面未连接手动接管。');
          clearNodes(turn);await turn.page.bringToFront();
          let onAbort;
          const canceled=new Promise((_,reject)=>{
            onAbort=()=>reject(turn.signal.reason);turn.signal.addEventListener('abort',onAbort,{once:true});
          });
          let resumed;
          try{
            valid(turn);
            resumed=await Promise.race([canceled,input.requestHandoff({url:new URL(turn.page.url()).origin})]);
          }finally{turn.signal.removeEventListener('abort',onAbort);}
          if(resumed===false)throw no('用户已取消浏览器操作。','USER_CANCELED');
        }else if(name!=='browser_read'){
          if(await privatePage(turn))throw no('请先由用户手动完成登录或敏感操作。','BROWSER_HANDOFF');
          const node=turn.nodes.get(args.id);
          if(!node)throw no('页面节点已过期，请重新读取页面。');
          const current=await node.handle.evaluate(describeElement);
          if(JSON.stringify(current)!==JSON.stringify(node.details))throw no('页面节点已改变，请重新读取。');
          valid(turn);
          if(name==='browser_fill'){
            if(current.role!=='textbox'||typeof args.text!=='string'||args.text.length>3000)throw no('只能填写当前页面中的普通文本框。');
            await node.handle.fill(args.text);
          }else if(name==='browser_click'){
            if(current.role==='link'){
              if(args.newTab===true){await newTab(turn);await turn.page.bringToFront();}
              await navigate(turn,policy.url(current.href).href);
            }else if(!input.researchBrowser&&current.role==='button'&&!args.newTab)await node.handle.click();
            else throw no('请选择页面中的链接或按钮。');
          }else if(name==='browser_download'){
            if(current.role!=='link'||typeof input.saveDownload!=='function')throw no('请选择可下载的文件链接。');
            const result=await fetchDocument(policy,current.href,{signal:AbortSignal.any([turn.signal,AbortSignal.timeout(45000)]),maxBytes:MAX_DOWNLOAD,
              cookiesFor:async url=>(await turn.browser.context.cookies(url)).map(c=>c.name+'='+c.value).join('; ')});
            const suggestedName=downloadName(result.url,result.headers,current.download);validateDownload(suggestedName,result.bytes,result.headers);
            valid(turn);
            const output=await input.saveDownload({path:args.path,suggestedName,bytes:result.bytes});
            valid(turn);return input.researchBrowser?{...output,title:suggestedName,url:researchUrl(result.url)}:output;
          }
        }
      }
      valid(turn);
      const observation=await read(turn,input.researchBrowser);valid(turn);
      const tabId=turn.group.active,tab=turn.group.tabs.get(tabId);
      if(tab&&tab.page===turn.page){tab.title=observation.title;tab.url=observation.url;}
      return {...observation,tabId};
    }finally{turn.busy=false;}
  }
  async function closeAccount(account){
    for(const turn of [...turns.values()])if(turn.account===account){endTurn(turn.id);void turn.page?.close().catch(()=>{});}
    const slot=accounts.get(account);accounts.delete(account);
    if(slot){const r=await slot.pending.catch(()=>null);if(r)await r.context.close().catch(()=>{});}
  }
  return {execute,endTurn,closeAccount,close:async()=>{await Promise.all([...accounts.keys()].map(closeAccount));}};
}
module.exports={createBrowserTools};
