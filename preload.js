const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petAPI', {
  chat: (messages) => ipcRenderer.invoke('pet:chat', messages),
  setKey: (key) => ipcRenderer.invoke('pet:setKey', key),
  hasKey: () => ipcRenderer.invoke('pet:hasKey'),
  speak: (text) => ipcRenderer.invoke('pet:speak', text),
  getAutoLaunch: () => ipcRenderer.invoke('pet:getAutoLaunch'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('pet:setAutoLaunch', enabled),
  isAutoLaunch: () => ipcRenderer.invoke('pet:isAutoLaunch'),
  // 手动拖拽窗口：dx/dy 是相对当前窗口位置的偏移
  moveWindow: (dx, dy) => ipcRenderer.send('pet:move', dx, dy),
});
