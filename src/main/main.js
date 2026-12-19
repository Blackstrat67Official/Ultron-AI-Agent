'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, shell, dialog, session } = require('electron');
const settings = require('./settings');
const { UltronAgent } = require('./agent');
const tools = require('./tools');
const voice = require('./voice');
const piper = require('./piper-setup');
const stt = require('./stt');
const memory = require('./memory');
const sessionStore = require('./session');

let mainWindow = null;
const agent = new UltronAgent({ settings, tools, memory });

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
ipcMain.handle('settings:save', async (_e, patch) => {
  const before = settings.load().userName;
  const out = settings.save(patch);
  if (memory.available && out.userName !== before) {
    await memory.setOperatorProfile(out.userName, await memory.operatorProfile());
  }
  return out;
});
ipcMain.handle('settings:clear-key', (_e, providerId) => settings.clearKey(providerId));
ipcMain.handle('settings:profile', (_e, { provider, model }) => settings.getProfile(provider, model));
ipcMain.handle('models:list', (_e, providerId) => agent.listModels(providerId));
ipcMain.handle('dialog:open-file', async (_e, { title, filters } = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, { title, properties: ['openFile'], filters });
  return res.canceled ? '' : res.filePaths[0];
});

// ---- Moduli / tool --------------------------------------------------------
ipcMain.handle('modules:list', async () => { await memory.init(); return tools.listModules(); });

// ---- Agente ---------------------------------------------------------------
ipcMain.handle('agent:send', async (_e, text, opts, requestId) => {
  const result = await agent.send(String(text ?? ''), {
    onStatus: (status) => send('agent:status', status),
    onText: (delta) => send('agent:text', delta),
    onTool: (event) => send('agent:tool', event),
    onUsage: (usage) => send('agent:usage', usage),
    onMemory: () => send('memory:changed'),
  }, { voice: Boolean(opts?.voice) });
  // La fine della risposta viaggia sullo stesso canale del testo: così non può
  // mai arrivare prima degli ultimi frammenti (la risposta di invoke potrebbe).
  send('agent:done', { requestId, result });
  return result;
});
ipcMain.handle('agent:stop', () => { voice.stopAll(); return agent.stop(); });
ipcMain.handle('agent:reset', () => { sessionStore.clear(); return agent.reset(); });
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
// ---- Sessione e memoria ---------------------------------------------------
ipcMain.handle('session:load', () => {
  if (settings.load().memory?.restoreSession === false) return null;
  const data = sessionStore.load();
  if (!data) return null;
  agent.restore(data.history);
  return { savedAt: data.savedAt, transcript: data.transcript, turns: data.history.filter((m) => m.role === 'user').length };
});
ipcMain.handle('session:save', (_e, transcript) => {
  try {
    if (agent.history.length) sessionStore.save({ history: agent.history, transcript });
    else sessionStore.clear();
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle('memory:stats', async () => { await memory.init(); return memory.stats(); });
ipcMain.handle('memory:list', async (_e, q) => { await memory.init(); return memory.list(q || {}); });
ipcMain.handle('memory:forget', async (_e, id) => {
  try { return { ok: true, n: await memory.forget(id) }; } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('memory:clear', async () => ({ ok: true, n: await memory.clear() }));
ipcMain.handle('memory:sleep', () => runSleep());
ipcMain.handle('memory:profile', async () => { await memory.init(); return memory.operatorProfile(); });
ipcMain.handle('memory:set-profile', async (_e, lines) => {
  await memory.init();
  await memory.setOperatorProfile(settings.load().userName, Array.isArray(lines) ? lines.map(String) : []);
  return memory.operatorProfile();
});
ipcMain.handle('memory:export', async () => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Esporta i ricordi di Ultron',
    defaultPath: `ultron-ricordi-${new Date().toISOString().slice(0, 10)}.jsonl`,
    filters: [{ name: 'Backup MemoDB (JSONL)', extensions: ['jsonl'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try { return { ok: true, n: await memory.exportTo(res.filePath), file: res.filePath }; } catch (err) { return { ok: false, error: err.message }; }
});

/** Sonno: consolidamento dei ricordi con l'LLM attivo. */
let sleeping = false;
async function runSleep() {
  if (sleeping) return { ok: false, error: 'Consolidamento già in corso.' };
  sleeping = true;
  send('memory:sleep', { phase: 'start' });
  try {
    await memory.init();
    const res = await memory.sleep((mems) => agent.summarize(mems));
    send('memory:sleep', { phase: 'end', ...res });
    send('memory:changed');
    return res;
  } catch (err) {
    const res = { ok: false, error: err?.message || String(err) };
    send('memory:sleep', { phase: 'end', ...res });
    return res;
  } finally {
    sleeping = false;
  }
}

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
  // il cervello si apre subito; il sonno automatico parte dopo un po', a riposo
  memory.init().then(async (ok) => {
    if (!ok) return;
    const nameNow = settings.load().userName;
    const profile = await memory.operatorProfile();
    if (nameNow) await memory.setOperatorProfile(nameNow, profile);
    setTimeout(async () => {
      const cfg = settings.load();
      if (cfg.memory?.autoSleep !== false && !agent.busy && settings.getPublic().ready && await memory.needsSleep()) runSleep();
    }, 45_000);
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  voice.stopAll();
  memory.close();
  if (process.platform !== 'darwin') app.quit();
});
