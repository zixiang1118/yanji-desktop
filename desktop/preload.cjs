const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  const invoke = name => (payload = {}) => ipcRenderer.invoke('yanji:' + name, payload);
  const methods = Object.fromEntries([
    'getWorkspace', 'chooseWorkspace', 'revokeWorkspace', 'listFiles', 'listHistory',
    'undo', 'runTurn', 'cancelTurn', 'respond', 'completeModel', 'saveExport', 'sealCredential', 'openCredential',
    'takeLaunchIntro','getAccessMode','setAccessMode','openArtifact','readThesisExperimentArtifact'
  ].map(name => [name, invoke(name)]));
  methods.pasteThesisSelection = () => {
    const editor = document.activeElement?.closest('.thesis-manuscript[data-thesis-chat-layout="floating"] .thesis-prose[contenteditable="true"]');
    if (!editor || !navigator.userActivation.isActive) throw Error('请在全屏文稿中点击粘贴。');
    return ipcRenderer.invoke('yanji:pasteThesisSelection');
  };
  methods.onEvent = callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('yanji:event', listener);
    return () => ipcRenderer.removeListener('yanji:event', listener);
  };
  methods.onAccessModeChanged = callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('yanji:access-mode', listener);
    return () => ipcRenderer.removeListener('yanji:access-mode', listener);
  };
  let accessToggleStatus, togglingAccess = false;
  methods.onAccessToggle = callback => {
    accessToggleStatus = callback;
    return () => { if (accessToggleStatus === callback) accessToggleStatus = undefined; };
  };
  // Only an actual shield activation in the app can request the direct toggle.
  document.addEventListener('click', async event => {
    if (!event.isTrusted || togglingAccess) return;
    const button = event.target?.closest?.('button.desktop-access-button[data-desktop-access]');
    if (!button?.isConnected || button.disabled) return;
    togglingAccess = true;
    try {
      accessToggleStatus?.({pending:true});
      const state = await ipcRenderer.invoke('yanji:toggleAccessMode');
      accessToggleStatus?.({pending:false,state});
    } catch (error) {
      accessToggleStatus?.({pending:false,error:error.message});
    } finally {
      togglingAccess = false;
    }
  }, true);
  methods.onModelRequest = callback => {
    const listener = async (_event, request) => {
      try {
        const message = await callback(request);
        ipcRenderer.send('yanji:model-reply', {requestId:request.requestId, message});
      } catch (error) {
        ipcRenderer.send('yanji:model-reply', {requestId:request.requestId, error:String(error?.message || error).slice(0,1000)});
      }
    };
    ipcRenderer.on('yanji:model-request', listener);
    return () => ipcRenderer.removeListener('yanji:model-request', listener);
  };
  contextBridge.exposeInMainWorld('yanjiDesktop', Object.freeze(methods));
}
