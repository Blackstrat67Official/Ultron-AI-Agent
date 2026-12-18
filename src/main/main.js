'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell, dialog, session } = require('electron');
const settings = require('./settings');
const { UltronAgent } = require('./agent');
const tools = require('./tools');
const voice = require('./voice');
const piper = require('./piper-setup');
const stt = require('./stt');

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
ipcMain.handle('app:open-external', (_e, url) => {
  if (/^https:\/\//i.test(String(url))) shell.openExternal(url);
});

// ---- Impostazioni ---------------------------------------------------------
ipcMain.handle('settings:get', () => settings.getPublic());
ipcMain.handle('settings:save', (_e, patch) => settings.save(patch));
ipcMain.handle('settings:clear-key', (_e, providerId) => settings.clearKey(providerId));
ipcMain.handle('settings:profile', (_e, { provider, model }) => settings.getProfile(provider, model));
ipcMain.handle('models:list', (_e, providerId) => agent.listModels(providerId));
ipcMain.handle('dialog:open-file', async (_e, { title, filters } = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, { title, properties: ['openFile'], filters });
  return res.canceled ? '' : res.filePaths[0];
});

// ---- Moduli / tool --------------------------------------------------------
ipcMain.handle('modules:list', () => tools.listModules());

// ---- Agente ---------------------------------------------------------------
ipcMain.handle('agent:send', async (_e, text, opts) => {
  return agent.send(String(text ?? ''), {
    onStatus: (status) => send('agent:status', status),
    onText: (delta) => send('agent:text', delta),
    onTool: (event) => send('agent:tool', event),
    onUsage: (usage) => send('agent:usage', usage),
  }, { voice: Boolean(opts?.voice) });
});
ipcMain.handle('agent:stop', () => { voice.stopAll(); return agent.stop(); });
ipcMain.handle('agent:reset', () => agent.reset());
ipcMain.handle('agent:test', () => agent.testConnection());

// ---- Voce -----------------------------------------------------------------
ipcMain.handle('voice:synthesize', async (_e, { text, opts }) => {
  try {
    const wav = await voice.synthesize(text, opts || {});
    return { ok: true, wav: new Uint8Array(wav) };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});
ipcMain.handle('voice:list', () => voice.listVoices());
ipcMain.handle('voice:stop', () => voice.stopAll());
ipcMain.handle('listen:transcribe', async (_e, wav) => {
  if (!(wav instanceof Uint8Array) || wav.byteLength < 1000) return { ok: false, error: 'Audio non valido' };
  return stt.transcribe(wav, settings.getListen());
});
ipcMain.handle('piper:status', () => piper.status());
ipcMain.handle('piper:install', async () => {
  const res = await piper.install((p) => send('piper:progress', p));
  if (!res.ok) return res;
  // attiva subito Piper con la voce appena scaricata
  const fresh = settings.save({ voice: { engine: 'piper', piperPath: res.piperPath, piperModel: res.piperModel } });
  return { ...res, settings: fresh };
});

// ---- Ciclo di vita --------------------------------------------------------
app.whenReady().then(() => {
  // il microfono è concesso solo alla pagina dell'app, per la modalità conversazione
  const isOwnPage = (wc) => Boolean(mainWindow) && wc === mainWindow.webContents && wc.getURL().startsWith('file://');
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media' && isOwnPage(wc));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && Boolean(wc) && isOwnPage(wc));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  voice.stopAll();
  if (process.platform !== 'darwin') app.quit();
});
