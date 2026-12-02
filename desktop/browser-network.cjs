'use strict';
const dns = require('node:dns/promises');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');
const {trustedTunnel,systemProxyResolver,proxyFor,openSocket,agentFor}=require('./browser-transport.cjs');

const reserved = new net.BlockList();
for (const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
  ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) {
  reserved.addSubnet(ip,bits,'ipv4');
}
// Exclude special-purpose, transition, and documentation address space from global IPv6 unicast.
for (const [ip,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) reserved.addSubnet(ip,bits,'ipv6');
function publicAddress(address) {
  if (net.isIP(address) === 4) return !reserved.check(address,'ipv4');
  return net.isIP(address) === 6 && /^[23]/i.test(address) && !reserved.check(address,'ipv6');
}
function denied() { return Object.assign(new Error('仅可访问公开网站，无法打开内部、设备或本机地址。'),{code:'BROWSER_SCOPE'}); }

function createPolicy({blockedHosts = [], testOrigin,resolveProxy=systemProxyResolver()} = {}) {
  const test = testOrigin && new URL(testOrigin);
  if (test && (test.protocol !== 'http:' || test.hostname !== '127.0.0.1')) throw Error('测试站必须使用独立的本机回环端口。');
  const blocked = new Set(['yanji-research.yanji-research-20261025.workers.dev',...blockedHosts].map(s=>s.toLowerCase()));
  function url(value) {
    if (typeof value !== 'string' || value.length > 4096) throw denied();
    let target;
    try {target = new URL(value);} catch {throw denied();}
    if (!['https:','http:'].includes(target.protocol) || target.username || target.password) throw denied();
    if (test && target.origin === test.origin) return target;
    const host = target.hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');
    if (target.port || blocked.has(host) || /(?:^|\.)(?:localhost|local|internal|localdomain|lan|home|test|invalid|onion)$/.test(host) ||
        net.isIP(host) || !host.includes('.')) throw denied();
    return target;
  }
  async function destination(value) {
    const target = url(value);
    const host = target.hostname.replace(/^\[|\]$/g,'');
    if (test && target.origin === test.origin) return {target,address:'127.0.0.1',family:4};
    const addresses = net.isIP(host) ? [{address:host,family:net.isIP(host)}] : await dns.lookup(host,{all:true,verbatim:true});
    if(!net.isIP(host) && addresses.length && addresses.every(a=>/^198\.(18|19)\./.test(a.address))){
      if(target.protocol!=='https:' || !(await Promise.all(addresses.map(item=>trustedTunnel(item.address)))).every(Boolean)){
        throw Object.assign(new Error('当前网络提供了虚拟地址，未找到与之匹配的活动 VPN、DNS 和路由。请用 HTTPS 或检查 VPN 的真实 IP 设置。'),{code:'BROWSER_FAKE_DNS'});
      }
      return {target,...addresses[0],tunnel:true,proxy:await proxyFor(resolveProxy,target.href)};
    }
    if (!addresses.length || addresses.some(record=>!publicAddress(record.address))) throw denied();
    // Connect to this exact address. No second hostname lookup may change the destination.
    return {target,...(addresses.find(a=>a.family===4) || addresses[0]),proxy:await proxyFor(resolveProxy,target.href)};
  }
  return {url,destination};
}

async function startPublicProxy(policy) {
  const username='yanji',password=crypto.randomBytes(24).toString('hex');
  const auth='Basic '+Buffer.from(username+':'+password).toString('base64');
  const challenge={'Proxy-Authenticate':'Basic realm="YanjiResearch"','Connection':'close'};
  const sockets=new Set();
  function track(socket) {sockets.add(socket);socket.once('close',()=>sockets.delete(socket));return socket;}
  const server=http.createServer(async(req,res)=>{
    if(req.headers['proxy-authorization']!==auth){res.writeHead(407,challenge).end();return;}
    try {
      const plan=await policy.destination(req.url),{target}=plan;
      if(req.destroyed||res.destroyed)return;
      if(target.protocol!=='http:')throw denied();
      const headers={...req.headers,host:target.host};
      for(const key of ['proxy-authorization','proxy-connection','connection','upgrade'])delete headers[key];
      const upstream=http.request(target,{method:req.method,headers,agent:agentFor(plan)},
        response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
      upstream.on('socket',track);
      upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
      res.on('close',()=>upstream.destroy());
      req.pipe(upstream);
    } catch {if(!res.headersSent)res.writeHead(403);res.end();}
  });
  server.on('connection',track);
  server.on('connect',async(req,client,head)=>{
    client.on('error',()=>{});
    if(req.headers['proxy-authorization']!==auth) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="YanjiResearch"\r\nConnection: close\r\n\r\n');return;
    }
    try {
      if(!/^(?:[A-Za-z0-9.-]+|\[[A-Fa-f0-9:]+\]):443$/.test(req.url))throw denied();
      const plan=await policy.destination('https://'+req.url+'/');
      if(client.destroyed)return;
      const upstream=track(await openSocket(plan,443));
      if(client.destroyed){upstream.destroy();return;}
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)upstream.write(head);
      upstream.pipe(client);client.pipe(upstream);
      upstream.on('error',()=>client.destroy());
      upstream.on('close',()=>client.destroy());
      client.on('close',()=>upstream.destroy());
    } catch {client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');}
  });
  server.on('upgrade',(_req,socket)=>socket.destroy());
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {config:{server:'http://127.0.0.1:'+server.address().port,username,password,bypass:'<-loopback>'},
    async close(){const closed=new Promise(resolve=>server.close(resolve));for(const socket of sockets)socket.destroy();await closed;}};
}

// Native download streams are bounded before any bytes reach the workspace. Browser cookies
// remain on the host, are filtered by the browser for each URL, and never enter the tool result.
async function fetchDocument(policy,initial,{signal,cookiesFor,maxBytes}) {
  let next=initial;
  for(let hop=0;hop<6;hop++){
    signal.throwIfAborted();
    const plan=await policy.destination(next),{target}=plan;
    const cookies=await cookiesFor(target.href);
    const transport=target.protocol==='https:' ? https : http;
    const response=await new Promise((resolve,reject)=>{
      const req=transport.get(target,{signal,agent:agentFor(plan),headers:{'accept-encoding':'identity',...(cookies && {cookie:cookies})}},resolve);
      req.on('error',reject);
    });
    if([301,302,303,307,308].includes(response.statusCode) && response.headers.location) {
      response.destroy();next=new URL(response.headers.location,target).href;continue;
    }
    try{
      if(response.statusCode!==200)throw Error('网站没有返回可下载的文件。');
      if(Number(response.headers['content-length'])>maxBytes)throw Error('文件超过本次下载大小上限。');
      const chunks=[];let total=0;
      for await(const chunk of response){
        total+=chunk.length;if(total>maxBytes)throw Error('文件超过本次下载大小上限。');chunks.push(chunk);
      }
      return {url:target.href,bytes:Buffer.concat(chunks),headers:response.headers};
    }finally{response.destroy();}
  }
  throw Error('下载重定向次数过多。');
}

module.exports={createPolicy,startPublicProxy,fetchDocument};
