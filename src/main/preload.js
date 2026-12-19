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
    /** Si risolve con l'evento 'agent:done', che arriva sempre dopo l'ultimo frammento di testo. */
    send: (text, opts) => new Promise((resolve, reject) => {
      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const listener = (_e, msg) => {
        if (msg?.requestId !== requestId) return;
        ipcRenderer.removeListener('agent:done', listener);
        resolve(msg.result);
      };
      ipcRenderer.on('agent:done', listener);
      ipcRenderer.invoke('agent:send', text, opts, requestId).catch((err) => {
        ipcRenderer.removeListener('agent:done', listener);
        reject(err);
      });
    }),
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
  session: {
    load: () => ipcRenderer.invoke('session:load'),
    save: (transcript) => ipcRenderer.invoke('session:save', transcript),
  },
  memory: {
    stats: () => ipcRenderer.invoke('memory:stats'),
    list: (query) => ipcRenderer.invoke('memory:list', query),
    forget: (id) => ipcRenderer.invoke('memory:forget', id),
    clear: () => ipcRenderer.invoke('memory:clear'),
    sleep: () => ipcRenderer.invoke('memory:sleep'),
    profile: () => ipcRenderer.invoke('memory:profile'),
    setProfile: (lines) => ipcRenderer.invoke('memory:set-profile', lines),
    exportBackup: () => ipcRenderer.invoke('memory:export'),
    onChanged: (cb) => subscribe('memory:changed', cb),
    onSleep: (cb) => subscribe('memory:sleep', cb),
  },
  platform: process.platform,
});
