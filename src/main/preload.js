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
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  pickFile: (opts) => ipcRenderer.invoke('dialog:open-file', opts),
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch) => ipcRenderer.invoke('settings:save', patch),
    clearKey: (providerId) => ipcRenderer.invoke('settings:clear-key', providerId),
    profile: (provider, model) => ipcRenderer.invoke('settings:profile', { provider, model }),
    listModels: (providerId) => ipcRenderer.invoke('models:list', providerId),
  },
  modules: {
    list: () => ipcRenderer.invoke('modules:list'),
  },
  agent: {
    send: (text, opts) => ipcRenderer.invoke('agent:send', text, opts),
    stop: () => ipcRenderer.invoke('agent:stop'),
    reset: () => ipcRenderer.invoke('agent:reset'),
    test: () => ipcRenderer.invoke('agent:test'),
    onStatus: (cb) => subscribe('agent:status', cb),
    onText: (cb) => subscribe('agent:text', cb),
    onTool: (cb) => subscribe('agent:tool', cb),
    onUsage: (cb) => subscribe('agent:usage', cb),
  },
  voice: {
    synthesize: (text, opts) => ipcRenderer.invoke('voice:synthesize', { text, opts }),
    list: () => ipcRenderer.invoke('voice:list'),
    stop: () => ipcRenderer.invoke('voice:stop'),
    piperStatus: () => ipcRenderer.invoke('piper:status'),
    piperInstall: () => ipcRenderer.invoke('piper:install'),
    onPiperProgress: (cb) => subscribe('piper:progress', cb),
  },
  listen: {
    transcribe: (wav) => ipcRenderer.invoke('listen:transcribe', wav),
  },
  platform: process.platform,
});
