'use strict';

/**
 * Installazione automatica di Piper (voce neurale locale) e della voce italiana.
 *
 * Scarica sul PC dell'operatore, nella cartella dati dell'app:
 *  - il programma Piper per il sistema operativo in uso (release ufficiale su GitHub)
 *  - la voce italiana maschile "riccardo" (archivio ufficiale delle voci Piper)
 *
 * Niente viene messo nella repository: ogni PC scarica la versione giusta per sé.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { app } = require('electron');

const RELEASE_URL = process.env.ULTRON_PIPER_RELEASE_URL
  || 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/';

const ASSETS = {
  'win32-x64': 'piper_windows_amd64.zip',
  'darwin-arm64': 'piper_macos_aarch64.tar.gz',
  'darwin-x64': 'piper_macos_x64.tar.gz',
  'linux-x64': 'piper_linux_x86_64.tar.gz',
  'linux-arm64': 'piper_linux_aarch64.tar.gz',
  'linux-arm': 'piper_linux_armv7l.tar.gz',
};

const VOICE = {
  id: 'riccardo',
  label: 'Riccardo (italiano, maschile)',
  base: process.env.ULTRON_PIPER_VOICE_URL
    || 'https://huggingface.co/rhasspy/piper-voices/resolve/main/it/it_IT/riccardo/x_low/',
  file: 'it_IT-riccardo-x_low.onnx',
};

let installing = false;

const rootDir = () => path.join(app.getPath('userData'), 'piper');
const binDir = () => path.join(rootDir(), 'bin');
const voiceDir = () => path.join(rootDir(), 'voci');
const exeName = () => (process.platform === 'win32' ? 'piper.exe' : 'piper');

/** Cerca l'eseguibile di Piper dentro la cartella estratta. */
function findExecutable(dir, depth = 0) {
  if (depth > 4 || !fs.existsSync(dir)) return '';
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === exeName()) return full;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const found = findExecutable(path.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function status() {
  const piperPath = findExecutable(binDir());
  const model = path.join(voiceDir(), VOICE.file);
  const hasVoice = fs.existsSync(model) && fs.existsSync(`${model}.json`) && fs.statSync(model).size > 1_000_000;
  return {
    supported: Boolean(ASSETS[`${process.platform}-${process.arch}`]),
    installed: Boolean(piperPath) && hasVoice,
    piperPath,
    piperModel: hasVoice ? model : '',
    folder: rootDir(),
    voiceLabel: VOICE.label,
  };
}

async function download(url, dest, onBytes) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download non riuscito (${res.status}) da ${new URL(url).host}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      done += chunk.length;
      onBytes(done, total);
      cb(null, chunk);
    },
  });
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(tmp));
  await fs.promises.rename(tmp, dest);
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const err = [];
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(Buffer.concat(err).toString().trim() || `uscita ${code}`))));
  });
}

/** Estrae .zip o .tar.gz con gli strumenti già presenti nel sistema. */
async function extract(archive, dest) {
  await fs.promises.mkdir(dest, { recursive: true });
  try {
    // Windows 10+ include tar.exe, che sa aprire anche gli zip
    await run('tar', ['-xf', archive, '-C', dest]);
  } catch (e) {
    if (process.platform !== 'win32') throw e;
    const ps = `Expand-Archive -LiteralPath $env:ULTRON_ARCHIVE -DestinationPath $env:ULTRON_DEST -Force`;
    await new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
        windowsHide: true,
        env: { ...process.env, ULTRON_ARCHIVE: archive, ULTRON_DEST: dest },
      });
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Estrazione non riuscita'))));
    });
  }
}

/**
 * Installa Piper e la voce. onProgress({ step, label, done, total }).
 * @returns {Promise<{ok:boolean, piperPath?:string, piperModel?:string, error?:string}>}
 */
async function install(onProgress = () => {}) {
  if (installing) return { ok: false, error: 'Installazione già in corso.' };
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  if (!asset) return { ok: false, error: `Piper non ha una versione pronta per ${process.platform}-${process.arch}.` };

  installing = true;
  const tell = (step, label, done = 0, total = 0) => onProgress({ step, label, done, total });
  try {
    await fs.promises.mkdir(rootDir(), { recursive: true });

    // 1. programma
    let piperPath = findExecutable(binDir());
    if (!piperPath) {
      const archive = path.join(rootDir(), asset);
      tell('program', 'Download del programma Piper');
      await download(RELEASE_URL + asset, archive, (d, t) => tell('program', 'Download del programma Piper', d, t));
      tell('extract', 'Estrazione del programma');
      await fs.promises.rm(binDir(), { recursive: true, force: true });
      await extract(archive, binDir());
      await fs.promises.rm(archive, { force: true });
      piperPath = findExecutable(binDir());
      if (!piperPath) throw new Error('Dopo l\'estrazione non trovo l\'eseguibile di Piper.');
      if (process.platform !== 'win32') {
        await fs.promises.chmod(piperPath, 0o755);
        if (process.platform === 'darwin') await run('xattr', ['-dr', 'com.apple.quarantine', binDir()]).catch(() => {});
      }
    }

    // 2. voce (modello + configurazione, devono stare nella stessa cartella)
    await fs.promises.mkdir(voiceDir(), { recursive: true });
    const model = path.join(voiceDir(), VOICE.file);
    if (!fs.existsSync(`${model}.json`)) {
      tell('voice', 'Download della configurazione vocale');
      await download(`${VOICE.base}${VOICE.file}.json`, `${model}.json`, (d, t) => tell('voice', 'Download della configurazione vocale', d, t));
    }
    if (!fs.existsSync(model) || fs.statSync(model).size < 1_000_000) {
      await download(VOICE.base + VOICE.file, model, (d, t) => tell('voice', `Download della voce ${VOICE.label}`, d, t));
    }

    tell('done', 'Piper installato');
    return { ok: true, piperPath, piperModel: model };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  } finally {
    installing = false;
  }
}

module.exports = { install, status };
