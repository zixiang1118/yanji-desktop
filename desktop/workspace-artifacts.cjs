'use strict';
// External applications own their writes. Journal only verified output identities;
// these receipts do not imply that an external application edit can be undone.
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {validateRelativeFilePath}=require('./files.cjs');
const {researchScriptEngine}=require('./research-scripts.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');
const local=value=>path.isAbsolute(value)&&!/^[/\\]{2}/.test(value);
const inside=(base,file)=>{const rel=path.relative(base,file);return rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));};
const same=(a,b)=>path.relative(a,b)==='';
const formats=new Set('.txt .md .markdown .csv .tsv .xlsx .xls .docx .pptx .pdf .png .jpg .jpeg .webp .gif .svg .json .zip .bib .ris .cif .dat .log .html .mp4 .wav'.split(' '));
const experimentFormats=new Set(['png','jpg','jpeg','webp','csv','tsv','txt','md','markdown','log','json','jsonl','html']);
const experimentByteLimit=16*1024*1024;
async function target(root,input,protectedPaths){
  if(typeof root!=='string'||!local(root)||typeof input!=='string'||!input)throw Error('需要本机课题文件夹和目标文件名。');
  const canonical=await fs.realpath(root);
  if(!same(canonical,root))throw Error('课题文件夹的位置已变化，请重新选择。');
  const relative=path.isAbsolute(input)?path.relative(root,input):input;
  const file=path.resolve(canonical,validateRelativeFilePath(relative));
  if(!inside(canonical,file)||protectedPaths.some(p=>inside(path.resolve(p),file)))throw Error('文件结果位于受保护的位置。');
  if(!same(await fs.realpath(path.dirname(file)),path.dirname(file)))throw Error('结果目录包含重定向。');
  return file;
}
const identityOf=(s,device=s.dev)=>[device,s.ino,s.birthtimeNs].join(':');
const versionOf=s=>[s.size,s.mtimeNs,s.ctimeNs].join(':');
async function stamp(file){
  try{
    const s=await fs.lstat(file,{bigint:true});
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1n||!same(await fs.realpath(file),file))throw Error('结果必须是普通本机文件。');
    return {identity:identityOf(s),version:versionOf(s)};
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}
async function readExperimentBytes(file,expected){
  const handle=await fs.open(file,'r');
  try{
    const info=await handle.stat({bigint:true});
    // Windows path stat and handle stat expose different device fields.
    const device=process.platform==='win32'?expected.identity.split(':',1)[0]:info.dev;
    if(!info.isFile()||info.nlink!==1n||identityOf(info,device)!==expected.identity||versionOf(info)!==expected.version) {
      throw Error('实验输出已被替换或修改。');
    }
    const size=Number(info.size);
    if(size<1||size>experimentByteLimit)throw Error('实验输出必须为 16 MiB 以内的非空文件。');
    const bytes=Buffer.alloc(size);
    let read=0;
    while(read<size){
      const {bytesRead}=await handle.read(bytes,read,size-read,read);
      if(!bytesRead)throw Error('实验输出已被修改。');
      read+=bytesRead;
    }
    const actual=await stamp(file);
    if(actual?.identity!==expected.identity||actual.version!==expected.version)throw Error('实验输出已被替换或修改。');
    return bytes;
  }finally{await handle.close();}
}
class WorkspaceArtifacts{
  constructor(dir,protectedPaths){this.dir=path.join(dir,'tool-outputs');this.protectedPaths=protectedPaths;}
  scope(account,project){return hash(JSON.stringify([account,project]));}
  target(root,input,fullComputerAccess=false){
    if(!fullComputerAccess || typeof input!=='string' || !input)return target(root,input,this.protectedPaths);
    const file=path.resolve(root,input);
    return target(path.parse(file).root,file,this.protectedPaths);
  }
  async watch(root,paths,fullComputerAccess=false){
    const watched=new Map();
    for(const input of paths){const file=await this.target(root,input,fullComputerAccess);watched.set(file,await stamp(file));}
    return watched;
  }
  async record(account,project,root,file,previous,kind,fullComputerAccess=false,{experiment=false,executedScript}={}){
    const receiptRoot=fullComputerAccess?path.parse(file).root:root;
    await this.target(receiptRoot,file);
    const actual=await stamp(file);
    const namedSource=experiment && researchScriptEngine(file) && executedScript && same(executedScript.path,file);
    if(!actual || !namedSource && previous && actual.identity===previous.identity && actual.version===previous.version)return null;
    let result;
    if(experiment){
      const name=path.basename(file),format=path.extname(name).slice(1).toLowerCase();
      if(!experimentFormats.has(format) && !researchScriptEngine(file))return null;
      const bytes=await readExperimentBytes(file,actual);
      if(format==='json'||format==='jsonl'){
        const {parseThesisStructuredLog}=await import('../public/thesis-experiment-files.js');
        parseThesisStructuredLog(new TextDecoder('utf-8',{fatal:true}).decode(bytes),format);
      }
      result={name,format,hash:hash(bytes)};
      if(namedSource && result.hash!==executedScript.sha256)throw Error('登记的源文件与实际运行的脚本不一致。');
    }
    const scope=this.scope(account,project),id=randomUUID(),dir=path.join(this.dir,scope);
    await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(path.join(dir,id+'.json'),JSON.stringify({
      root:receiptRoot,file,identity:actual.identity,...(result&&{experiment:{...result,version:actual.version}})
    }),{flag:'wx'});
    return {id,projectId:project,receipt:'output.'+scope,path:file,kind:kind||(namedSource?'source':previous?'write':'create'),...(result&&{...result,experiment:true})};
  }
  async artifactRecord({id,projectId,receipt},account){
    const scope=this.scope(account,projectId);
    if(receipt!=='output.'+scope||typeof id!=='string'||!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id))throw Error('无效的文件结果。');
    return JSON.parse(await fs.readFile(path.join(this.dir,scope,id+'.json'),'utf8'));
  }
  async resolve(input,account){
    const rec=await this.artifactRecord(input,account);
    const file=await this.target(rec.root,rec.file);
    if((await stamp(file))?.identity!==rec.identity)throw Error('文件已移动、删除或被替换。');
    return file;
  }
  async readExperiment(input,account,root){
    const rec=await this.artifactRecord(input,account);
    if(!rec.experiment||!root||!same(rec.root,root))throw Error('该回执不属于当前授权目录的论文实验。');
    const file=await this.target(root,rec.file);
    const bytes=await readExperimentBytes(file,{identity:rec.identity,version:rec.experiment.version});
    if(hash(bytes)!==rec.experiment.hash)throw Error('实验输出内容已发生变化。');
    return {name:rec.experiment.name,bytes:new Uint8Array(bytes)};
  }
  async download(root,input,bytes,signal,fullComputerAccess=false){
    const file=await this.target(root,input,fullComputerAccess);
    if(!formats.has(path.extname(file).toLowerCase())||!Buffer.isBuffer(bytes)||bytes.length>32*1024*1024)throw Error('支持下载不超过 32 MiB 的研究资料、数据表和图片。');
    const temp=path.join(path.dirname(file),'.yanji-txn-'+randomUUID());
    try{
      signal.throwIfAborted();
      await fs.writeFile(temp,bytes,{flag:'wx',signal});
      await this.target(root,input,fullComputerAccess);
      signal.throwIfAborted();
      await fs.link(temp,file);
    }finally{await fs.rm(temp,{force:true});}
    return file;
  }
}
module.exports={WorkspaceArtifacts,stamp};
