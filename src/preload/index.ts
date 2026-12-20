import { contextBridge, ipcRenderer } from 'electron';
import type { EngineEvent, OmniApi, ProviderSaveInput, RunTurnRequest } from '@shared/types';

const api: OmniApi = {
  providers: {
    list: () => ipcRenderer.invoke('providers:list'),
    save: (input: ProviderSaveInput) => ipcRenderer.invoke('providers:save', input),
    delete: (id: string) => ipcRenderer.invoke('providers:delete', id),
    test: (input) => ipcRenderer.invoke('providers:test', input),
  },
  workspace: {
    openDialog: () => ipcRenderer.invoke('workspace:openDialog'),
    getCurrent: () => ipcRenderer.invoke('workspace:getCurrent'),
    trust: (rootPath: string) => ipcRenderer.invoke('workspace:trust', rootPath),
  },
  chat: {
    listSessions: () => ipcRenderer.invoke('chat:listSessions'),
    getMessages: (sessionId: string) => ipcRenderer.invoke('chat:getMessages', sessionId),
    createSession: (title?: string) => ipcRenderer.invoke('chat:createSession', title),
    runTurn: (req: RunTurnRequest) => ipcRenderer.invoke('chat:runTurn', req),
    cancel: () => ipcRenderer.invoke('chat:cancel'),
    onEvent: (listener: (event: EngineEvent) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: EngineEvent) => listener(data);
      ipcRenderer.on('chat:event', handler);
      return () => ipcRenderer.removeListener('chat:event', handler);
    },
  },
  app: {
    getInfo: () => ipcRenderer.invoke('app:getInfo'),
  },
};

contextBridge.exposeInMainWorld('omni', api);
