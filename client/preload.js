const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  /** Server URL va WebSocket URL ni qaytaradi */
  prepareGuard: () => ipcRenderer.invoke('prepare-guard'),
  onViolation: callback => ipcRenderer.on('exam-violation', (_event, reason) => callback(reason)),
  setTestActive: active => ipcRenderer.send('test-active', active),
  getConfig: () => ipcRenderer.invoke('get-config'),

  /** Favqulodda chiqish (faqat admin uchun) */
  forceQuit: () => ipcRenderer.send('force-quit'),
});
