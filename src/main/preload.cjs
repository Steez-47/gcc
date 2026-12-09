const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('gcc', {
  async call(name, ...args) {
    const result = await ipcRenderer.invoke('gcc:call', name, args);
    if (result.error) throw new Error(result.error);
    return result.value;
  },
  onProgress(listener) {
    ipcRenderer.on('gcc:progress', (_event, progress) => listener(progress));
  },
  onUpdate(listener) {
    ipcRenderer.on('gcc:update', (_event, state) => listener(state));
  },
  onWindowState(listener) {
    ipcRenderer.on('gcc:window', (_event, state) => listener(state));
  },
  trimMemory() {
    webFrame.clearCache();
  },
});
