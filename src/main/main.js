'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const settings = require('./settings');
const { UltronAgent } = require('./agent');
const tools = require('./tools');

let mainWindow = null;
const agent = new UltronAgent({ settings, tools });

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    backgroundColor: '#050203',
    show: false,
    title: 'ULTRON',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());

  // I link esterni si aprono nel browser di sistema, mai dentro l'app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());

  mainWindow.on('maximize', () => send('window:state', { maximized: true }));
  mainWindow.on('unmaximize', () => send('window:state', { maximized: false }));
  mainWindow.on('closed', () => { mainWindow = null; });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// ---- Finestra -------------------------------------------------------------
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:toggle-maximize', () => {
  if (!mainWindow) return;
  mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
});
ipcMain.on('window:close', () => mainWindow?.close());

// ---- Impostazioni ---------------------------------------------------------
ipcMain.handle('settings:get', () => settings.getPublic());
ipcMain.handle('settings:save', (_e, patch) => settings.save(patch));
ipcMain.handle('settings:clear-key', () => settings.clearApiKey());

// ---- Moduli / tool --------------------------------------------------------
ipcMain.handle('modules:list', () => tools.listModules());

// ---- Agente ---------------------------------------------------------------
ipcMain.handle('agent:send', async (_e, text) => {
  return agent.send(String(text ?? ''), {
    onStatus: (status) => send('agent:status', status),
    onText: (delta) => send('agent:text', delta),
    onTool: (event) => send('agent:tool', event),
    onUsage: (usage) => send('agent:usage', usage),
  });
});
ipcMain.handle('agent:stop', () => agent.stop());
ipcMain.handle('agent:reset', () => agent.reset());
ipcMain.handle('agent:test', () => agent.testConnection());

// ---- Ciclo di vita --------------------------------------------------------
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
