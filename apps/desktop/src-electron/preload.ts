import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopBridge {
  sendCommand: (req: { id: string; type: string; [k: string]: unknown }) => Promise<unknown>;
}

const bridge: DesktopBridge = {
  sendCommand: (req) => ipcRenderer.invoke('runtime:command', req),
};

contextBridge.exposeInMainWorld('agentIdeaBridge', bridge);
