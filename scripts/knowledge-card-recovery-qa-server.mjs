// Isolated QA: synthetic papers and model replies, no external calls or real credentials.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../public/',import.meta.url));
const requests=[],seen=new Map();
const fixture=`<script type="module">
import {createKnowledgeBase,addKnowledgeDocument} from './knowledge-store.js';
if(!localStorage.getItem('card-recovery-qa-seeded')){
 const base=await createKnowledgeBase({name:'文献卡恢复测试'});
 for(const [i,title] of ['Evo-Memory','ReAct','Proactivity Pai-Bench'].entries()){
  const text=Array.from({length:8},(_,p)=>'[第 '+(p+1)+' 页]'+String.fromCharCode(10)+(title+' page '+(p+1)+' synthetic evidence. ').repeat(35)).join(String.fromCharCode(10));
  const blob=new Blob([text],{type:'text/plain'});await addKnowledgeDocument(base.id,{name:title+'（模拟测试）.txt',type:'txt',text,size:blob.size},blob);
 }
 localStorage.setItem('yanji-model-settings-v1',JSON.stringify({models:[{id:'qa-flash',name:'测试模型',model:'deepseek-flash',reasoningEffort:'max',baseUrl:'https://api.deepseek.com'}],selected:'qa-flash'}));
 localStorage.setItem('yanji-workspace-v1',JSON.stringify({version:1,projects:[],papers:[],experiments:[],tasks:[],chats:[],currentChat:''}));
 localStorage.setItem('card-recovery-qa-seeded','1');
}
sessionStorage.setItem('yanji-model-keys-session-v1',JSON.stringify({'qa-flash':'synthetic-qa-key'}));
const originalFetch=window.fetch.bind(window);
window.fetch=(input,init)=>{
 const url=String(input);
 if(url.startsWith('https://api.deepseek.com/'))return originalFetch('/__qa/model',init);
 if(/^https?:/.test(url)&&!url.startsWith(location.origin))return Promise.reject(new Error('External requests blocked in QA'));
 return originalFetch(input,init);
};
await import('./app.js');
</script>`;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.json':'application/json'};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1:8801');res.setHeader('Cache-Control','no-store');
  const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
  if(url.pathname==='/__qa/requests')return json(requests);
  if(url.pathname==='/__qa/model'&&req.method==='POST'){
   let body='';for await(const part of req)body+=part;
   const input=JSON.parse(body),message=input.messages.at(-1).content,key=message;
   const attempt=(seen.get(key)||0)+1;seen.set(key,attempt);
   const isOverview=input.messages[0].content.includes('综述助手');
   const sources=JSON.parse(message.split('\n').at(-1));
   requests.push({attempt,maxTokens:input.max_tokens,thinking:input.thinking,reasoningEffort:input.reasoning_effort,isOverview,sources});
   await new Promise(resolve=>setTimeout(resolve,attempt===1?350:1000));
   if(attempt===1)return json({choices:[{message:{content:'{"summary":"UNFINISHED_QA'},finish_reason:'length'}]});
   const result=isOverview?{summary:'模拟知识库总览 [文献1]',themes:['智能体研究 [文献1]'],agreements:[],disagreements:[],gaps:[]}
    :{summary:'模拟文献卡：分段处理完成。',researchQuestion:'合成测试问题',methods:'合成方法',findings:'合成发现',limitations:'仅验证程序流程，不代表真实论文结论。',keywords:['QA'],evidence:sources[0]?.sourceId?[{sourceId:sources[0].sourceId,quote:sources[0].text.trim().slice(0,40)}]:sources.flatMap(s=>s.evidence||[]).slice(0,2)};
   return json({choices:[{message:{content:JSON.stringify(result)},finish_reason:'stop'}]});
  }
  const name=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\//,'');
  const target=path.resolve(root,name);if(!target.startsWith(root)){res.writeHead(403);res.end();return;}
  let bytes=await fs.readFile(target);if(name==='index.html')bytes=Buffer.from(bytes.toString().replace('<script type="module" src="./app.js"></script>',fixture));
  res.setHeader('Content-Type',types[path.extname(name)]||'application/octet-stream');res.end(bytes);
 }catch(error){res.writeHead(500);res.end(error.message);}
});
server.listen(8801,'127.0.0.1',()=>console.log('Card recovery QA: http://127.0.0.1:8801 (synthetic data only)'));
