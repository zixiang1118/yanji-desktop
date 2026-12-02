const { app, BrowserWindow, ipcMain, session, shell, dialog, Menu, safeStorage, globalShortcut } = require('electron');
const path = require('node:path');
const {installSite,isMainPage,startURL,ORIGIN} = require('./site.cjs');
const {createAccountGateway,localAccountOrigin} = require('./account.cjs');
const {createHash} = require('node:crypto');
const {DesktopHost} = require('./host.cjs');
const {startConfiguredModelBridge} = require('./model-bridge.cjs');

const WINDOW_BACKGROUND = '#171717';

app.setName('研迹');
app.setAppUserModelId('science.yanji.desktop');
let win,host,localApi;
let launchIntroPending = false;
function verify(event) {
  if(!win || win.isDestroyed() || event.sender!==win.webContents ||
      event.senderFrame!==win.webContents.mainFrame || !isMainPage(event.senderFrame.url)) {
    throw Error('此页面没有桌面权限。');
  }
}
function openWindow(ses) {
  launchIntroPending = true;
  win=new BrowserWindow({width:1440,height:940,minWidth:880,minHeight:600,show:false,
    backgroundColor:WINDOW_BACKGROUND,title:'研迹',icon:path.join(__dirname,'yanji.ico'),
    ...(process.platform==='win32' && {
      titleBarStyle:'hidden',
      titleBarOverlay:{color:WINDOW_BACKGROUND,symbolColor:'#dedede'},
    }),
    webPreferences:{session:ses,preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,
      contextIsolation:true,sandbox:true,webviewTag:false,webSecurity:true}});
  const wc=win.webContents;
  wc.on('will-navigate',event=>{if(!isMainPage(event.url))event.preventDefault();});
  wc.on('will-attach-webview',event=>event.preventDefault());
  wc.setWindowOpenHandler(({url})=>{
    try {
      const target=new URL(url);
      if(['https:','http:'].includes(target.protocol)&&!target.username&&!target.password) void shell.openExternal(target.href);
    } catch {}
    return {action:'deny'};
  });
  wc.on('did-start-navigation',event=>{
    if(event.isMainFrame&&!event.isSameDocument) host?.stopAll();
  });
  wc.on('render-process-gone',()=>host?.stopAll());
  win.on('closed',()=>{host?.stopAll();win=null;});
  win.once('ready-to-show',()=>win?.show());
  win.loadURL(startURL).catch(error=>dialog.showErrorBox('研迹启动失败',error.message));
}
if(!app.requestSingleInstanceLock()) app.quit();
else {
  void startConfiguredModelBridge(process.argv);
  app.on('second-instance',(_event,argv)=>{
    void startConfiguredModelBridge(argv);
    if(win){if(win.isMinimized())win.restore();win.show();win.focus();}
  });
  app.whenReady().then(async()=>{
    Menu.setApplicationMenu(null);
    const localOrigin = localAccountOrigin(process.env.YANJI_LOCAL_ACCOUNT_URL);
    const profile = localOrigin ? 'yanji-local-'+createHash('sha256').update(localOrigin).digest('hex').slice(0,16) : 'yanji-desktop';
    const ses=session.fromPartition('persist:'+profile);
    const {createLocalApi} = await import('./local-api.mjs');
    localApi = createLocalApi({userData:app.getPath('userData'),origin:ORIGIN});
    const accounts = createAccountGateway(ses, ORIGIN, () => host?.stopAll(), localOrigin);
    installSite(ses,path.join(app.getAppPath(),'public'),localApi,accounts);
    const userData=app.getPath('userData');
    host=new DesktopHost({window:()=>win,stateDir:path.join(userData,localOrigin?profile:'desktop'),documentsDir:app.getPath('documents'),
protectedPaths:app.isPackaged ? [userData,process.resourcesPath] : [userData],
      setEmergencyStop(active){
        const key='Control+Alt+Shift+F12';
        if(!active){globalShortcut.unregister(key);return;}
        if(!globalShortcut.isRegistered(key) && !globalShortcut.register(key,()=>host.stopComputerTurns())){
          throw Error('全局停止快捷键 Ctrl+Alt+Shift+F12 已被占用，请释放后再控制电脑。');
        }
      }});
    await host.init();
    ipcMain.handle('yanji:getAccessMode',async event=>{
      verify(event);
      const account=await accounts.requireUser();
      verify(event);
      return host.access.state(account);
    });
    ipcMain.handle('yanji:toggleAccessMode',async event=>{
      verify(event);
      const generation=host.generation;
      const account=await accounts.requireUser();
      verify(event);
      if(generation!==host.generation)throw Error('账号或页面已变化，请重试。');
      return host.access.toggle(account);
    });
    ipcMain.handle('yanji:setAccessMode',async(event,{mode,capabilities})=>{
      verify(event);
      const account=await accounts.requireUser();
      verify(event);
      await host.access.select(account,mode,async(next,current,fullComputerAccess)=>{
        const descriptions={files:'本机文件读写',command:'运行本地命令和科研脚本',browser:'在研迹专用浏览器中访问网页和下载',desktop:'查看和操作选中的 Windows 软件'};
        const added=Object.keys(descriptions).filter(key=>next[key]&&!current[key]).map(key=>'• '+descriptions[key]);
        const result=await dialog.showMessageBox(win,{type:'question',title:'研迹 · 电脑操作权限',
          message:fullComputerAccess?'允许此账号的模型直接操作整台电脑？':'为此账号记住以下电脑权限？',
          detail:(fullComputerAccess?'模型可在当前 Windows 用户权限内运行程序和命令、打开文件、查看整个屏幕并使用鼠标键盘。该账号所有对话共用此权限，研迹不再逐次确认。':added.join('\n'))+'\n\n操作结果会发送给所选模型。可随时点击盾牌撤回，或用 Ctrl+Alt+Shift+F12 停止当前电脑任务。',
          buttons:['取消','允许并记住'],defaultId:0,cancelId:0,noLink:true});
        return result.response===1;
      },async()=>{
        verify(event);
        const same=await accounts.requireUser()===account;
        verify(event);
        return same;
      },capabilities);
      return host.access.state(account);
    });
    ipcMain.handle('yanji:takeLaunchIntro', event => {
      verify(event);
      const pending = launchIntroPending;
      launchIntroPending = false;
      return pending;
    });
    ipcMain.handle('yanji:pasteThesisSelection', event => {
      verify(event);
      const { hash } = new URL(event.senderFrame.url);
      if (!event.sender.isFocused() || !/^#writing\/thesis\/[^/]+\/manuscript$/.test(hash)) {
        throw Error('请在全屏文稿中点击粘贴。');
      }
      event.sender.paste();
    });
    const prefix='yanji-dpapi:v1:';
    const purpose='yanji-desktop/device-model-v1';
    ipcMain.handle('yanji:sealCredential',async(event,{value})=>{
      verify(event);
      await accounts.requireUser();
      if(typeof value!=='string'||value.length>32768||!safeStorage.isEncryptionAvailable())throw Error('Windows 系统加密存储不可用。');
      return prefix+safeStorage.encryptString(JSON.stringify({purpose,value})).toString('base64');
    });
    ipcMain.handle('yanji:openCredential',async(event,{value})=>{
      verify(event);
      await accounts.requireUser();
      if(typeof value!=='string'||!value.startsWith(prefix)||value.length>262144)throw Error('设备凭据格式无效。');
      const plain=JSON.parse(safeStorage.decryptString(Buffer.from(value.slice(prefix.length),'base64')));
      if(plain.purpose!==purpose||typeof plain.value!=='string')throw Error('设备凭据用途不匹配。');
      return plain.value;
    });
    for(const method of ['getWorkspace','chooseWorkspace','revokeWorkspace','listFiles','listHistory','undo',
      'runTurn','cancelTurn','respond','completeModel','saveExport','openArtifact','readThesisExperimentArtifact']) {
      ipcMain.handle('yanji:'+method,async(event,payload={})=>{
        verify(event);
        const id = await accounts.requireUser();
        verify(event);
        if (!['cancelTurn','respond','completeModel'].includes(method) &&
            (typeof payload.projectId !== 'string' || !payload.projectId.startsWith(id+':'))) {
          throw Error('课题文件夹属于另一个账号。');
        }
        return host[method](payload,id);
      });
    }
    ipcMain.on('yanji:model-reply',(event,payload)=>{try{verify(event);host.modelReply(payload);}catch{}});
    openWindow(ses);
    app.on('activate',()=>{if(!win)openWindow(ses);});
  }).catch(error=>{dialog.showErrorBox('研迹启动失败',error.message);app.quit();});
  app.on('will-quit',()=>{void localApi?.close();});
  app.on('window-all-closed',()=>app.quit());
}
