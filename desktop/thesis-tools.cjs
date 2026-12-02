'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const {createHash,randomUUID}=require('node:crypto');
const {thesisTools} = require('./tool-catalog.cjs');
const {validateRelativeFilePath}=require('./files.cjs');
const {allowed}=require('./native/local-path.cjs');
const {researchScriptEngine,researchLogFile}=require('./research-scripts.cjs');

const readFormats = new Set(['.txt','.md','.markdown','.csv','.tsv','.docx','.pdf','.xlsx','.pptx','.png']);
const writeFormats = new Set(['.txt','.md','.markdown','.csv','.tsv']);
const apps = {word:/\bword\b|\.docx\b/i, excel:/\bexcel\b|\.xlsx\b/i, powerpoint:/\bpowerpoint\b|\.pptx\b/i, notepad:/\bnotepad\b|记事本/i};
function checkThesisTool(turn, name, args, workspace) {
  if (!turn.thesisScope) return;
  if (!thesisTools[turn.thesisScope]?.includes(name)) throw Error('该操作超出了本轮论文任务范围。');
  if (args.appId && (!Object.hasOwn(apps,args.appId) || !apps[args.appId].test(turn.thesisIntent))) throw Error('请选择本轮指定的文档应用。');
  if (name === 'desktop_list_windows' && !args.appId) throw Error('请指定本轮使用的文档应用 appId。');
  if (turn.thesisScope === 'browser') return;
  const root=workspace.selectedRoot;
  const experiment=turn.thesisScope==='experiment';
  if(experiment&&!root)throw Error('请先选择并授权论文实验的课题文件夹。');
  const command=experiment&&name==='command_run';
  if(command&&(args.task!=='script'||args.command!==undefined||typeof args.path!=='string'||!researchScriptEngine(args.path))) {
    throw Error('论文实验仅支持运行已保存的 Python、R 或 JavaScript 脚本。');
  }
  const requested=turn.thesisIntent.replaceAll('\\','/').toLowerCase();
  const mutation=name.startsWith('propose_') || ['desktop_save','desktop_word_replace_text','desktop_word_insert_picture'].includes(name);
  if(mutation && !experiment && !/创建|新建|撰写|编辑|改|替换|保存|更新|插入|补充|新增|添加|写|整理|填|放|加|replace|save|insert|create|write|edit/i.test(requested))throw Error('请在本轮明确指定需要进行的文档更改。');
  const directory=name==='list_files'||name==='search_files';
  const outputPaths=typeof args.outputPaths==='string'?args.outputPaths.split(/\r?\n/).map(value=>value.trim()):[];
  const paths=directory ? [args.path || '.'] : [args.path,args.documentPath,args.imagePath,args.cwd,...outputPaths].filter(Boolean);
  for(const input of paths) {
    if(typeof input!=='string'||input.split(/[\\/]/).includes('..')||/^[/\\]{2}/.test(input))throw Error('请使用本机普通文档路径。');
    const absolute=path.win32.resolve(root||workspace.root||'C:/',input);
    const relative=root ? path.win32.relative(root,absolute) : '..';
    const scoped=root && !path.win32.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..\\');
    // Match a complete named path. A requested file does not grant listing its parent directory.
    const literal=absolute.replaceAll('\\','/').toLowerCase();
    const at=requested.indexOf(literal);
    const tail=at<0?'':requested.slice(at+literal.length);
    const explicit=at>=0 && (!tail || /^[\s"'”’」】）)，。！？、；：,;]|^(?:中的|里的|内的|的|中|里|内|并|然后|并且)/u.test(tail));
    if(!scoped&&experiment)throw Error('请使用已授权的论文实验课题文件夹内的路径。');
    if(!scoped && !(path.win32.isAbsolute(input)&&explicit)) {
      throw Error('请在消息中指定完整路径，或选择论文关联课题的文件夹。');
    }
    const ext=path.win32.extname(input).toLowerCase();
    if(!directory && !command && !(name.startsWith('propose_')?writeFormats:readFormats).has(ext) &&
      !(experiment&&(researchScriptEngine(input)||ext==='.html'||name==='read_file' && researchLogFile(input))))throw Error('请选择论文文档、文本或数据表。');
    if(!experiment && name.startsWith('propose_') && !requested.includes(path.win32.basename(input).toLowerCase())
      && !/新建|创建|另存|新文件|create|new file/i.test(requested))throw Error('请明确要修改的资料文件名。');
  }
  if(name==='desktop_save' && !args.path)throw Error('请提供需保存的文档完整路径。');
}
function validateThesisExperimentInputs(inputs){
  if(inputs===undefined)return [];
  if(!Array.isArray(inputs)||inputs.length>8)throw Error('每轮实验最多使用 8 份上传数据表。');
  let size=0;
  return inputs.map(input=>{
    const name=input?.name,bytes=input?.bytes;
    if(typeof name!=='string'||name.length>180||/[\\/]/.test(name)||
      !/\.(csv|tsv)$/i.test(name)||!(bytes instanceof Uint8Array)||!bytes.byteLength) {
      throw Error('实验输入必须是上传的 CSV 或 TSV 数据表。');
    }
    validateRelativeFilePath(name);
    size+=bytes.byteLength;
    if(size>16*1024*1024)throw Error('上传的实验输入合计不能超过 16 MiB。');
    return {name,bytes:Buffer.from(bytes)};
  });
}
async function stageThesisExperimentInputs(outputs,root,inputs,signal,protectedPaths){
  if(!inputs.length)return [];
  const canonical=await fs.realpath(root);
  if(path.relative(canonical,root))throw Error('课题文件夹的位置已变化，请重新选择。');
  await allowed(root,protectedPaths);
  signal.throwIfAborted();
  const folder=await fs.mkdtemp(path.join(root,'研迹实验输入-'));
  const local=[];
  try{
    for(const [index,{name,bytes}] of inputs.entries()){
      const relative=path.posix.join(path.basename(folder),`${index+1}-${name}`);
      const file=await outputs.download(root,relative,bytes,signal);
      local.push({file,name,path:relative,hash:createHash('sha256').update(bytes).digest('hex')});
    }
    signal.throwIfAborted();
    return local.map(({name,path,hash})=>({name,path,hash}));
  }catch(error){
    for(const {file} of local)await fs.unlink(file).catch(()=>{});
    await fs.rmdir(folder).catch(()=>{});
    throw error;
  }
}
async function createThesisExperimentRoot(documentsDir,account,projectId,protectedPaths){
  const base=await fs.realpath(documentsDir);
  const key=createHash('sha256').update(JSON.stringify([account,projectId])).digest('hex').slice(0,24);
  let root=base;
  for(const part of ['研迹论文实验',key]){
    root=path.join(root,part);
    await allowed(root,protectedPaths);
    try{await fs.mkdir(root);}catch(error){if(error.code!=='EEXIST')throw error;}
    if(!(await fs.lstat(root)).isDirectory()||path.relative(root,await fs.realpath(root)))throw Error('自动实验目录的位置已变化，请重新选择课题文件夹。');
  }
  return root;
}
async function saveThesisDownload(outputs,downloads,turn,suggestedName,bytes) {
  const formats=new Set(['.pdf','.docx','.xlsx','.pptx','.csv','.tsv','.txt','.md','.json','.png','.jpg','.jpeg','.webp']);
  const ext=path.extname(suggestedName).toLowerCase();
  if(!formats.has(ext))throw Error('该文件类型不支持作为论文资料下载。');
  const basename=path.basename(suggestedName,ext).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,120)||'资料';
  const filename=basename+'-'+randomUUID().slice(0,8)+ext;
  const key=createHash('sha256').update(JSON.stringify([turn.account,turn.projectId,turn.conversationId])).digest('hex').slice(0,12);
  let root=await fs.realpath(downloads);
  for(const folder of ['研迹论文资料',key]){
    root=path.join(root,folder);
    try{await fs.mkdir(root);}catch(error){if(error.code!=='EEXIST')throw error;}
    if(!(await fs.lstat(root)).isDirectory()||path.relative(root,await fs.realpath(root))!=='')throw Error('论文资料目录已变化。');
  }
  const file=await outputs.download(root,filename,Buffer.from(bytes),turn.abort.signal);
  return {root,file};
}
module.exports={checkThesisTool,saveThesisDownload,validateThesisExperimentInputs,stageThesisExperimentInputs,createThesisExperimentRoot};
