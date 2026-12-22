const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('settingsAPI', {
  onHistoryReset: (callback) => ipcRenderer.on('history-reset', () => callback()),
  history: (clear = false) => ipcRenderer.invoke('recent-chat', clear),
  timer: (action, options) => ipcRenderer.invoke('timer-control', action, options),
  onTimer: (callback) => ipcRenderer.on('timer-changed', (_event, active) => callback(active)),
  get: () => ipcRenderer.invoke('get-preferences'),
  save: (values) => ipcRenderer.invoke('save-preferences', values),
  retry: () => ipcRenderer.invoke('retry-ai'),
  activateVoice: (id) => ipcRenderer.invoke('activate-voice-preset', id),
  activateReference: (id) => ipcRenderer.invoke('activate-voice-reference', id),
  previewVoice: (values) => ipcRenderer.invoke('preview-tts', values),
  onVoiceProgress: (callback) =>
    ipcRenderer.on('voice-progress', (_event, state) => callback(state)),
});
