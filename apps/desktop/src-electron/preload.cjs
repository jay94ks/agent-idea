const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agentIdeaBridge', {
  sendCommand: (req) => ipcRenderer.invoke('runtime:command', req),
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  selectFile: () => ipcRenderer.invoke('dialog:selectFile'),
  onRuntimeEvent: (handler) => {
    ipcRenderer.on('runtime:event', (_event, ev) => handler(ev));
  },
  onUiControl: (handler) => {
    ipcRenderer.on('ui-control:exec', (_event, req) => handler(req));
  },
  sendUiControlResult: (requestId, result) => {
    ipcRenderer.send(`ui-control:result:${requestId}`, result);
  },
});
