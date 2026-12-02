// Isolated localhost fixture. No credentials or requests reach model providers.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../public/',import.meta.url));
const requests=[];
const fixture=`<script type="module">
import {createKnowledgeBase,addKnowledgeDocument} from './knowledge-store.js';
if(!localStorage.getItem('sources-qa-seeded')){
 for(const [index,name] of ['记忆研究（测试资料）','方法笔记（测试资料）'].entries()){
  const base=await createKnowledgeBase({name});
  const text='Transformer memory research. QA_LOCAL_'+index+' 本地测试资料，供检索路径验证使用。';
  const blob=new Blob([text],{type:'text/plain'});
  await addKnowledgeDocument(base.id,{name:name+'.txt',type:'txt',text,size:blob.size},blob);
  if(index===0)localStorage.setItem('yanji-knowledge-scope',base.id);
 }
 localStorage.setItem('yanji-model-settings-v1',JSON.stringify({models:[{id:'qa-flash',name:'测试模型',model:'deepseek-flash',baseUrl:'https://api.deepseek.com'}],selected:'qa-flash'}));
 localStorage.setItem('sources-qa-seeded','1');
}
sessionStorage.setItem('yanji-model-keys-session-v1',JSON.stringify({'qa-flash':'synthetic-qa-key'}));
const originalFetch=window.fetch.bind(window);
window.fetch=(input,init)=>{
 const url=String(input);
 if(url.startsWith('https://api.deepseek.com/'))return originalFetch('/__qa/model',init);
 if(/^https?:/.test(url)&&!url.startsWith(location.origin))return Promise.reject(new Error('QA blocks external requests'));
 return originalFetch(input,init);
};
await import('./app.js');
</script>`;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1:8798');res.setHeader('Cache-Control','no-store');
  const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
  if(url.pathname==='/__qa/requests')return json(requests);
  if(url.pathname==='/__qa/semantic'){requests.push({kind:'semantic',count:url.searchParams.get('count')});return json({ok:true});}
  if(url.pathname==='/semantic-worker.js'){
   res.setHeader('Content-Type','text/javascript');res.end(`self.onmessage=async({data})=>{await fetch('/__qa/semantic?count='+data.texts.length);postMessage({id:data.id,type:'result',vectors:data.texts.map(()=>[1,...Array(383).fill(0)])});};`);return;
  }
  if(url.pathname==='/__qa/model'&&req.method==='POST'){
   let body='';for await(const part of req)body+=part;
   const input=JSON.parse(body),last=input.messages.at(-1)?.content||'',system=input.messages[0]?.content||'';
   const local=last.includes('QA_LOCAL_'),external=last.includes('QA_EXTERNAL_PAPER');
   const planning=system.includes('只返回 JSON');
   requests.push({kind:planning?'planner':'model',local,external,input});
   return json({choices:[{message:{content:planning?'{"query":"transformer memory"}':'模拟验证结果：我的知识库='+(local?'已收到':'未调用')+'；外部文献='+(external?'已收到':'未调用')+'。'},finish_reason:'stop'}]});
  }
  if(url.pathname==='/api/literature/search'){
   let body='';for await(const part of req)body+=part;
   const input=body?JSON.parse(body):Object.fromEntries(url.searchParams),query=input.query||'transformer memory';
   requests.push({kind:'external',input});
   return json({status:'success',provider:'arXiv',query,searchedAt:new Date().toISOString(),records:[{provider:'arXiv',id:'1706.03762',title:'QA_EXTERNAL_PAPER — 外部测试题录',authors:['QA'],year:2017,abstract:'Synthetic transformer memory record for QA.'}]});
  }
  const name=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\//,'');
  const target=path.resolve(root,name);if(!target.startsWith(root)){res.writeHead(403);res.end();return;}
  let bytes=await fs.readFile(target);if(name==='index.html')bytes=Buffer.from(bytes.toString().replace('<script type="module" src="./app.js"></script>',fixture));
  res.setHeader('Content-Type',types[path.extname(name)]||'application/octet-stream');res.end(bytes);
 }catch(error){res.writeHead(500);res.end(error.message);}
});
server.listen(8798,'127.0.0.1',()=>console.log('Research sources QA: http://127.0.0.1:8798 (synthetic data and models only)'));
