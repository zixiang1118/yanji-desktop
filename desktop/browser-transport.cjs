'use strict';
const path=require('node:path');
const net=require('node:net');
const tls=require('node:tls');
const http=require('node:http');
const https=require('node:https');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const inventory=[
  "$ErrorActionPreference='Stop'",
  "$up=@(Get-NetAdapter -IncludeHidden | Where-Object { $_.Status -eq 'Up' -and !$_.HardwareInterface -and ($_.Name+' '+$_.InterfaceDescription) -match '(?i)VPN|TUNNEL|WINTUN|WIREGUARD|\bTUN\b|\bTAP\b' } | Select-Object -ExpandProperty ifIndex)",
  "$trusted=@(Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $up -contains $_.InterfaceIndex -and @($_.ServerAddresses -match '^198\\.(18|19)\\.').Count -gt 0 } | Select-Object -ExpandProperty InterfaceIndex)",
  "@(Get-NetRoute -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object { $_.DestinationPrefix -match '^198\\.(18|19)\\.' } | ForEach-Object { [pscustomobject]@{ prefix=$_.DestinationPrefix; trusted=($trusted -contains $_.InterfaceIndex) } }) | ConvertTo-Json -Compress",
].join('; ');
let cached;
async function readTunnelRoutes(){
  if(process.platform!=='win32')return [];
  const exe=path.win32.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const {stdout}=await run(exe,['-NoLogo','-NoProfile','-NonInteractive','-Command',inventory],{windowsHide:true,timeout:30000,maxBuffer:65536});
  return stdout.trim()?[].concat(JSON.parse(stdout)): [];
}
const asInt=ip=>ip.split('.').reduce((n,x)=>(n*256+Number(x))>>>0,0);
function matchTunnel(routes,address){
  if(!/^198\.(18|19)\./.test(address))return false;
  let longest=-1,allowed=false;
  for(const rule of routes){
    const [base,size]=String(rule.prefix).split('/'),bits=Number(size);
    if(!net.isIPv4(base)||!Number.isInteger(bits)||bits<15||bits>32||
      (asInt(base) >>> (32-bits))!==(asInt(address) >>> (32-bits)))continue;
    if(bits>longest){longest=bits;allowed=rule.trusted===true;}
    else if(bits===longest&&!rule.trusted)allowed=false;
  }
  return allowed;
}
async function trustedTunnel(address) {
  if(!cached||Date.now()>cached.until)cached={until:Date.now()+30000,promise:readTunnelRoutes().catch(()=>[])};
  return matchTunnel(await cached.promise,address);
}

function systemProxyResolver(){
  if(!process.versions.electron)return async()=> 'DIRECT';
  return value=>require('electron').session.defaultSession.resolveProxy(value);
}
async function proxyFor(resolveProxy,url){
  const first=String(await resolveProxy(url)).split(';')[0].trim();
  if(first==='DIRECT')return null;
  const match=/^(PROXY|HTTPS)\s+(\[[\da-f:]+\]|[a-z0-9.-]+):(\d{1,5})$/i.exec(first);
  if(!match||Number(match[3])>65535)throw Error('当前系统代理类型无法用于受控浏览，研迹未切换为直连。');
  return {secure:match[1].toUpperCase()==='HTTPS',host:match[2].replace(/^\[|\]$/g,''),port:Number(match[3])};
}

async function openSocket(plan,port){
  if(!plan.proxy)return new Promise((resolve,reject)=>{
    const socket=net.connect(port,plan.address);const timer=setTimeout(()=>socket.destroy(Error('连接网站超时。')),15000);
    socket.once('connect',()=>{clearTimeout(timer);resolve(socket);});socket.once('error',e=>{clearTimeout(timer);reject(e);});
  });
  // A configured proxy receives our verified IP so it cannot resolve a different destination.
  // For an OS fake-IP tunnel the proxy must instead receive the original HTTPS DNS name.
  const remote=plan.tunnel?plan.target.hostname:(plan.family===6?'['+plan.address+']':plan.address);
  const dest=remote+':'+port;
  return new Promise((resolve,reject)=>{
    const proxy=plan.proxy,transport=proxy.secure?https:http;
    const req=transport.request({host:proxy.host,port:proxy.port,method:'CONNECT',path:dest,
      headers:{Host:dest},agent:false,signal:AbortSignal.timeout(15000)});
    req.on('connect',(response,socket,head)=>{
      if(response.statusCode!==200){socket.destroy();reject(Error('系统代理拒绝连接或需要单独认证。'));return;}
      if(head.length)socket.unshift(head);resolve(socket);
    });req.on('error',reject);req.end();
  });
}
function agentFor(plan){
  const secure=plan.target.protocol==='https:';
  const agent=secure?new https.Agent({keepAlive:false}):new http.Agent({keepAlive:false});
  agent.createConnection=(_opts,callback)=>{
    openSocket(plan,Number(plan.target.port)||(secure?443:80)).then(socket=>{
      if(!secure){callback(null,socket);return;}
      const client=tls.connect({socket,servername:plan.target.hostname,rejectUnauthorized:true});
      callback(null,client);
    },callback);
  };
  return agent;
}
module.exports={matchTunnel,trustedTunnel,systemProxyResolver,proxyFor,openSocket,agentFor};
