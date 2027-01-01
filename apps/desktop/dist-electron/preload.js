import { contextBridge, ipcRenderer } from 'electron';
const bridge = {
    sendCommand: (req) => ipcRenderer.invoke('runtime:command', req),
};
contextBridge.exposeInMainWorld('agentIdeaBridge', bridge);
//# sourceMappingURL=preload.js.map