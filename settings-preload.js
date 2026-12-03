const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('settingsAPI', {
  get: () => ipcRenderer.invoke('get-preferences'),
  save: (values) => ipcRenderer.invoke('save-preferences', values),
  retry: () => ipcRenderer.invoke('retry-ai'),
});
