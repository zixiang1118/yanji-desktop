'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const keys = ['files','command','browser','desktop'];
const uniform = enabled => Object.fromEntries(keys.map(key=>[key,enabled]));
const hasAllToolGrants = capabilities => keys.every(key=>capabilities?.[key]===true);
const equal = (a,b) => keys.every(key=>a[key]===b[key]);
const valid = value => value && keys.every(k=>typeof value[k]==='boolean') && Object.keys(value).every(k=>keys.includes(k));

class DesktopAccess {
  constructor(stateDir,onChange) {
    this.file=path.join(stateDir,'computer-access.json');
    this.accounts=new Map();
    this.pending=new Map();
    this.onChange=onChange;
  }
  async init() {
    this.accounts.clear();
    try {
      const data=JSON.parse(await fs.promises.readFile(this.file,'utf8'));
      if(Array.isArray(data)){
        for(const id of data)if(typeof id==='string' && id)this.accounts.set(id,{capabilities:{...uniform(false),files:true},fullComputerAccess:false});
      }else if([2,3].includes(data?.version) && Array.isArray(data.accounts)){
        for(const entry of data.accounts){
          if(!Array.isArray(entry))continue;
          const [id,record]=entry;
          const caps=data.version===2?record:record?.capabilities;
          if(typeof id==='string' && id && valid(caps)){
            this.accounts.set(id,{capabilities:caps,fullComputerAccess:data.version===3 && record.fullComputerAccess===true && hasAllToolGrants(caps)});
          }
        }
      }
    } catch(error) {if(error.code!=='ENOENT' && !(error instanceof SyntaxError) && !(error instanceof TypeError))throw error;}
  }
  state(account) {
    const record=this.accounts.get(account);
    const capabilities={...(record?.capabilities||uniform(false))};
    // mode is the file scope used by existing workspace and journal callers.
    return {mode:capabilities.files?'full':'ask',capabilities,fullComputerAccess:record?.fullComputerAccess===true};
  }
  mode(account) {return this.state(account).mode;}
  commit(account,next,fullComputerAccess) {
    const current=this.state(account);
    if(equal(current.capabilities,next)&&current.fullComputerAccess===fullComputerAccess)return;
    const updated=new Map(this.accounts);
    if(keys.some(k=>next[k]))updated.set(account,{capabilities:{...next},fullComputerAccess});else updated.delete(account);
    const tmp=this.file+'.'+randomUUID()+'.tmp';
    try{
      fs.writeFileSync(tmp,JSON.stringify({version:3,accounts:[...updated]}),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,this.file);
    }finally{fs.rmSync(tmp,{force:true});}
    this.accounts=updated;
    this.onChange?.(account,this.mode(account));
  }
  toggle(account) {
    const enable=!this.state(account).fullComputerAccess;
    this.pending.delete(account);
    this.commit(account,uniform(enable),enable);
    return this.state(account);
  }
  async select(account,mode,confirm,stillSignedIn,capabilities) {
    if(!account||!['ask','full'].includes(mode)||(capabilities!==undefined&&!valid(capabilities)))throw Error('无效的电脑权限设置。');
    const {capabilities:current,fullComputerAccess:wasFull}=this.state(account);
    const next=capabilities?{...capabilities}:uniform(mode==='full');
    const fullComputerAccess=capabilities?wasFull && hasAllToolGrants(next):mode==='full';
    const pending=this.pending.get(account);
    if(!(fullComputerAccess&&!wasFull) && !keys.some(k=>next[k]&&!current[k])){
      this.pending.delete(account);
      this.commit(account,next,fullComputerAccess);
    }else if(pending && equal(pending.next,next) && pending.fullComputerAccess===fullComputerAccess){
      await pending.promise;
    }else{
      const request={next,fullComputerAccess};
      this.pending.set(account,request);
      request.promise=Promise.resolve().then(()=>confirm(next,current,fullComputerAccess)).then(async allowed=>{
        if(allowed&&this.pending.get(account)===request&&await stillSignedIn()&&this.pending.get(account)===request)this.commit(account,next,fullComputerAccess);
      }).finally(()=>{if(this.pending.get(account)===request)this.pending.delete(account);});
      await request.promise;
    }
    // Keep the legacy method result compatible with the 0.4 file-only caller.
    return capabilities===undefined?{mode:this.mode(account)}:this.state(account);
  }
  invalidateDialogs(){this.pending.clear();}
}
module.exports={DesktopAccess,hasAllToolGrants};
