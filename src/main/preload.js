'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// Unica superficie esposta all'interfaccia: nessun accesso diretto a Node.
contextBridge.exposeInMainWorld('ultron', {
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    onState: (cb) => subscribe('window:state', cb),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch) => ipcRenderer.invoke('settings:save', patch),
    clearKey: () => ipcRenderer.invoke('settings:clear-key'),
  },
  modules: {
    list: () => ipcRenderer.invoke('modules:list'),
  },
  agent: {
    send: (text) => ipcRenderer.invoke('agent:send', text),
    stop: () => ipcRenderer.invoke('agent:stop'),
    reset: () => ipcRenderer.invoke('agent:reset'),
    test: () => ipcRenderer.invoke('agent:test'),
    onStatus: (cb) => subscribe('agent:status', cb),
    onText: (cb) => subscribe('agent:text', cb),
    onTool: (cb) => subscribe('agent:tool', cb),
    onUsage: (cb) => subscribe('agent:usage', cb),
  },
  platform: process.platform,
});
