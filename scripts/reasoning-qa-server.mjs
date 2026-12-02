// Local-only browser fixture. Never included in public/ or production assets.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../public/',import.meta.url));
const requests=[];
const fixture=`<script>
if(!localStorage.getItem('reasoning-qa-seeded')){
 localStorage.setItem('yanji-model-settings-v1',JSON.stringify({models:[{id:'qa-flash',name:'DeepSeek Flash',model:'deepseek-flash',baseUrl:'https://api.deepseek.com'},{id:'qa-pro',name:'DeepSeek Pro',model:'deepseek-v4-pro',baseUrl:'https://api.deepseek.com'},{id:'qa-custom',name:'其他服务',model:'custom-model',baseUrl:'https://custom.invalid/v1'}],selected:'qa-flash'}));
 localStorage.setItem('reasoning-qa-seeded','1');
}
sessionStorage.setItem('yanji-model-keys-session-v1',JSON.stringify({'qa-flash':'synthetic-qa-key','qa-pro':'synthetic-qa-key','qa-custom':'synthetic-qa-key'}));
const originalFetch=window.fetch.bind(window);
window.fetch=(input,init)=>{
 const url=String(input);
 if(url.startsWith('https://api.deepseek.com/')||url.startsWith('https://custom.invalid/'))return originalFetch('/__qa/model',init);
 if(/^https?:/.test(url)&&!url.startsWith(location.origin))return Promise.reject(new Error('QA blocks external requests'));
 return originalFetch(input,init);
};
</script>`;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.wasm':'application/wasm','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1:8797');
  res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/__qa/requests'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(requests));return;}
  if(url.pathname==='/__qa/model'&&req.method==='POST'){
   let body='';for await(const part of req)body+=part;
   const input=JSON.parse(body);requests.push({model:input.model,thinking:input.thinking,reasoning_effort:input.reasoning_effort,prompt:input.messages.at(-1)?.content});
   res.setHeader('Content-Type','application/json');
   res.end(JSON.stringify({choices:[{message:{content:'模拟服务已收到：'+input.model+'；思考='+ (input.thinking?.type||'默认')+'；强度='+(input.reasoning_effort||'未传入')+'。'},finish_reason:'stop'}]}));return;
  }
  const name=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\//,'');
  const target=path.resolve(root,name);if(!target.startsWith(root)){res.writeHead(403);res.end();return;}
  let bytes=await fs.readFile(target);if(name==='index.html')bytes=Buffer.from(bytes.toString().replace('<script type="module"',fixture+'<script type="module"'));
  res.setHeader('Content-Type',types[path.extname(name)]||'application/octet-stream');res.end(bytes);
 }catch{res.writeHead(404);res.end('not found');}
});
server.listen(8797,'127.0.0.1',()=>console.log('Reasoning QA ready: http://127.0.0.1:8797 (synthetic models only)'));
