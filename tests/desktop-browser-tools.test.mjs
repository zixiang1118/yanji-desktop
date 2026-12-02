import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import tools from '../desktop/browser-tools.cjs';
import network from '../desktop/browser-network.cjs';
import transport from '../desktop/browser-transport.cjs';

test('browser destinations are public web origins and the start is bound to this user turn',async()=>{
  const policy=network.createPolicy();
  const denied=['file:///C:/Users/test','https://127.1','https://1.1.1.1','http://2130706433','http://localhost','http://host.lan',
    'http://[::1]','http://[::ffff:127.0.0.1]','https://192.168.1.1','https://100.64.0.1',
    'https://198.19.1.1','https://example.org:9443','https://user:pass@example.org',
    'https://yanji-research.yanji-research-20261025.workers.dev/index.html'];
  for(const url of denied)assert.throws(()=>policy.url(url),{code:'BROWSER_SCOPE'},url);
  assert.equal(policy.url('https://www.nature.com/').hostname,'www.nature.com');
  const svc=tools.createBrowserTools({stateDir:os.tmpdir()});
  const input={account:'A',sessionId:'u',signal:new AbortController().signal,startUrls:['https://example.org/']};
  await assert.rejects(svc.execute(input,'browser_open',{url:'https://example.net/'}),{code:'BROWSER_SCOPE'});
  await assert.rejects(svc.execute(input,'browser_read',{}),{code:'BROWSER_SCOPE'});
  await svc.close();
});

test('the VPN exception requires a matching tunnel route; explicit system proxies have no direct fallback',async()=>{
  const routes=[{prefix:'198.18.0.0/16',trusted:true},{prefix:'198.18.5.0/24',trusted:false}];
  assert.equal(transport.matchTunnel(routes,'198.18.4.9'),true);
  assert.equal(transport.matchTunnel(routes,'198.18.5.9'),false);
  assert.equal(transport.matchTunnel(routes,'198.19.4.9'),false);
  assert.equal(transport.matchTunnel(routes,'127.0.0.1'),false);
  assert.equal(transport.matchTunnel([...routes,{prefix:'198.18.0.0/16',trusted:false}],'198.18.4.9'),false);
  assert.deepEqual(await transport.proxyFor(async()=>'PROXY 127.0.0.1:7890; DIRECT','https://example.org/'),
    {host:'127.0.0.1',port:7890,secure:false});
  await assert.rejects(transport.proxyFor(async()=>'SOCKS5 127.0.0.1:8111; DIRECT','https://example.org/'),/未切换为直连/);
});

test('real Chromium follows live nodes, protects logins and internal URLs, saves a genuine download and isolates persistent accounts',
  {skip:process.platform!=='win32',timeout:120000},async t=>{
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'yanji-browser-synthetic-'));
  let svc,site,internal;
  t.after(async()=>{
    await svc?.close();
    for(const server of [site,internal])if(server?.listening){
      await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    }
    const resolved=await fs.realpath(dir);
    assert.equal(path.dirname(resolved),base);assert.match(path.basename(resolved),/^yanji-browser-synthetic-[a-zA-Z0-9]+$/);
    await fs.rm(resolved,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  });
  const pdf=Buffer.from('%PDF-1.7\nsynthetic-document\n%%EOF'),internalHits=[];
  internal=http.createServer((req,res)=>{internalHits.push(req.url);res.end('SHOULD NOT READ');});
  await new Promise(resolve=>internal.listen(0,'127.0.0.1',resolve));
  const internalUrl='http://127.0.0.1:'+internal.address().port+'/';
  site=http.createServer((req,res)=>{
    const u=new URL(req.url,'http://localhost');
    const page=body=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<!doctype html><html><title>合成研究页面</title><body>'+body+'</body></html>');};
    if(u.pathname==='/doc.pdf'){res.writeHead(200,{'content-type':'application/pdf','content-disposition':'attachment; filename="study.pdf"'});res.end(pdf);return;}
    if(u.pathname==='/mismatch.pdf'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html>login');return;}
    if(u.pathname==='/jump'){res.writeHead(302,{location:internalUrl});res.end();return;}
    if(u.pathname==='/login')return page('<p>private-login-page-content</p><label>密码<input type="password" value="hidden-password"></label>');
    if(u.pathname==='/set'){res.setHeader('set-cookie','example=account-A; Path=/; Max-Age=3600; HttpOnly');return page('cookie assigned');}
    if(u.pathname==='/check')return page(req.headers.cookie?.includes('example=account-A')?'account-A-data':'new-account');
    if(u.pathname==='/results')return page('<h1>结果</h1><a href="/doc.pdf">研究 PDF</a><a href="/mismatch.pdf">错误 PDF</a>');
    page('<img src="'+internalUrl+'pixel"><a href="'+internalUrl+'">内部</a><a href="/jump">中转</a><a href="/login">登录</a><a href="/set">记住此账号</a>'+
      '<a href="/results">下一页</a><form action="/results"><label>搜文献 <input name="q" type="search"></label><button type="submit">检索</button></form>'+
      '<input type="file"><input type="hidden" value="hidden-value"><textarea hidden>private-hidden</textarea>');
  });
  await new Promise(resolve=>site.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+site.address().port;
  const conf={stateDir:path.join(dir,'profiles'),testOrigin:origin,headless:process.env.YANJI_TEST_VISIBLE_BROWSER!=='1'};
  svc=tools.createBrowserTools(conf);
  const make=(account,starts=[origin+'/'])=>({account,sessionId:randomUUID(),signal:new AbortController().signal,startUrls:starts});
  const a=make('A'),b=make('B',[origin+'/check']);
  const act=(who,tool,args)=>svc.execute(who,'browser_'+tool,args);
  const node=(view,role,name)=>{const hit=view.nodes.find(e=>e.role===role&&e.name===name);assert.ok(hit,JSON.stringify(view));return hit.id;};
  let view=await act(a,'open',{url:origin+'/'});
  assert.ok(!JSON.stringify(view).includes('hidden-value'));assert.ok(!view.text.includes('private-hidden'));
  assert.ok(!view.nodes.some(e=>e.name==='内部'));
  const oldLink=node(view,'link','下一页');
  view=await act(a,'fill',{id:node(view,'textbox','搜文献'),text:'数据'});
  await assert.rejects(act(a,'click',{id:oldLink}),/过期/);
  view=await act(a,'click',{id:node(view,'button','检索')});
  assert.match(view.url,/\/results$/);
  const dest=path.join(dir,'研究.pdf');
  a.saveDownload=async({bytes,suggestedName,path:preferred})=>{
    assert.equal(suggestedName,'study.pdf');assert.equal(preferred,'研究.pdf');
    await fs.writeFile(dest,bytes,{flag:'wx'});return {path:dest,receipt:'synthetic-receipt'};
  };
  assert.deepEqual(await act(a,'download',{id:node(view,'link','研究 PDF'),path:'研究.pdf'}),{path:dest,receipt:'synthetic-receipt'});
  assert.deepEqual(await fs.readFile(dest),pdf);
  await assert.rejects(act(a,'download',{id:node(view,'link','错误 PDF')}),/支持的研究文档/);
  view=await act(a,'open',{url:origin+'/'});
  view=await act(a,'click',{id:node(view,'link','登录')});
  assert.equal(view.handoffRequired,true);assert.deepEqual(view.nodes,[]);assert.ok(!JSON.stringify(view).includes('hidden-password'));
  assert.ok(!view.text.includes('private-login-page-content'));
  let handoffs=0;a.requestHandoff=async()=>{handoffs++;return true;};
  assert.equal((await act(a,'handoff',{})).handoffRequired,true);assert.equal(handoffs,1);
  view=await act(a,'open',{url:origin+'/'});await act(a,'click',{id:node(view,'link','记住此账号')});
  svc.endTurn(a.sessionId);
  await assert.rejects(act(a,'read',{}),/先打开/);
  assert.equal((await act(b,'open',{url:origin+'/check'})).text,'new-account');
  await svc.closeAccount('A');
  const again=make('A',[origin+'/check']);
  assert.equal((await act(again,'open',{url:origin+'/check'})).text,'account-A-data');
  svc.endTurn(again.sessionId);
  const startChat=(account,conversationId)=>({...make(account,[origin+'/',origin+'/results']),conversationId});
  const chat=startChat('A','reference-review');
  const one=await act(chat,'open',{url:origin+'/'});
  const two=await act(chat,'open',{url:origin+'/results',newTab:true});
  assert.notEqual(one.tabId,two.tabId);
  assert.deepEqual((await act(chat,'tabs',{})).tabs.map(tab=>tab.tabId),[one.tabId,two.tabId]);
  assert.equal((await act(chat,'switch_tab',{tabId:one.tabId})).url,origin+'/');
  const three=await act(chat,'click',{id:node(await act(chat,'read',{}),'link','下一页'),newTab:true});
  assert.ok(![one.tabId,two.tabId].includes(three.tabId));
  await act(chat,'switch_tab',{tabId:two.tabId});
  svc.endTurn(chat.sessionId);
  const resumed=startChat('A','reference-review');
  assert.equal((await act(resumed,'read',{})).tabId,two.tabId);
  assert.equal((await act(resumed,'tabs',{})).tabs.length,3);
  svc.endTurn(resumed.sessionId);
  for(const isolated of [startChat('A','different-chat'),startChat('B','reference-review'),make('A')]){
    assert.deepEqual(await act(isolated,'tabs',{}),{activeTabId:null,tabs:[]});
    await assert.rejects(act(isolated,'switch_tab',{tabId:one.tabId}));
  }
  const cancel=new AbortController(),c=make('A');c.signal=cancel.signal;
  view=await act(c,'open',{url:origin+'/'});
  await assert.rejects(act(c,'click',{id:node(view,'link','中转')}));
  assert.deepEqual(internalHits,[]);
  view=await act(c,'open',{url:origin+'/'});
  const entered=Promise.withResolvers();c.requestHandoff=()=>{entered.resolve();return new Promise(()=>{});};
  const waiting=act(c,'handoff',{});await entered.promise;cancel.abort();
  await assert.rejects(waiting);
  await svc.close();
});
