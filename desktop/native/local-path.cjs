'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
function inside(root,target) {
  const relative=path.relative(root,target);
  return !relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));
}
const privatePart=/^(?:\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.codex|\.config|\.git|credentials?|secrets?|keychains?|login data(?:-journal)?|local state|cookies(?:-journal)?|logins\.json|key[34]\.db|\.env(?:\..*)?|id_(?:ed25519|rsa|ecdsa|dsa)(?:\.pub)?|.*\.(?:pfx|p12|pem|kdbx)|ntuser\.dat(?:\..*)?)$/i;
async function allowed(file,protectedPaths=[]) {
  if(file.split(/[\\/]/).some(part=>privatePart.test(part))||/[\\/]AppData[\\/](?:Local|Roaming)[\\/](?:Microsoft[\\/](?:Credentials|Protect|Vault)|Microsoft[\\/]Edge[\\/]User Data|Google[\\/]Chrome[\\/]User Data|Mozilla[\\/]Firefox[\\/]Profiles)/i.test(file))
    throw Error('该路径包含账号、凭据或应用私有资料。');
  for(const entry of protectedPaths) {
    if(typeof entry!=='string'||!entry)continue;
    const root=await fs.realpath(entry).catch(()=>path.resolve(entry));
    if(inside(root,file))throw Error('研迹的账号、运行程序与私有资料不允许通过此工具访问。');
  }
}
module.exports={inside,allowed};
