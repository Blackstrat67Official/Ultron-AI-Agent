'use strict';

/**
 * Sintesi vocale nel processo principale.
 *
 * Restituisce sempre un file WAV in memoria: l'interfaccia lo decodifica e
 * applica l'effetto "Ultron" (tono più basso, strato profondo, timbro metallico).
 *
 * Motori:
 *  - system: la voce del sistema operativo (Windows SAPI, macOS `say`, Linux espeak-ng)
 *  - piper:  Piper TTS, voce neurale locale (eseguibile + modello .onnx scelti dall'utente)
 *
 * Il testo passa sempre dallo standard input, mai dalla riga di comando.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TIMEOUT_MS = 60_000; // PC lenti: meglio aspettare che saltare una frase
const running = new Set();

function run(cmd, args, { input = '', env = {}, binary = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    running.add(child);
    const out = [];
    const err = [];
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => {
      clearTimeout(timer);
      running.delete(child);
      reject(e.code === 'ENOENT' ? new Error(`Programma non trovato: ${cmd}`) : e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      running.delete(child);
      if (signal) return reject(new Error('Sintesi interrotta'));
      if (code !== 0) return reject(new Error(Buffer.concat(err).toString('utf8').trim().slice(0, 400) || `uscita ${code}`));
      const buf = Buffer.concat(out);
      resolve(binary ? buf : buf.toString('utf8'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input, 'utf8');
  });
}

/** Ferma tutte le sintesi in corso (quando l'operatore interrompe). */
function stopAll() {
  for (const c of running) { try { c.kill(); } catch { /* già chiuso */ } }
  running.clear();
}

async function tmpWav() {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ultron-tts-'));
  return { dir, file: path.join(dir, 'voce.wav') };
}

async function readAndClean({ dir, file }) {
  try {
    return await fs.promises.readFile(file);
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ------------------------------------------------------------------ Windows
const PS_SPEAK = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($env:ULTRON_VOICE) { try { $s.SelectVoice($env:ULTRON_VOICE) } catch {} }
$s.Rate = [int]$env:ULTRON_RATE
$ms = New-Object System.IO.MemoryStream
$s.SetOutputToWaveStream($ms)
$s.Speak([Console]::In.ReadToEnd())
$s.Dispose()
$b = $ms.ToArray()
$o = [Console]::OpenStandardOutput()
$o.Write($b, 0, $b.Length)
$o.Flush()
`;

const PS_VOICES = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
foreach ($v in $s.GetInstalledVoices()) { if ($v.Enabled) { $i = $v.VoiceInfo; Write-Output ($i.Name + '|' + $i.Culture.Name + '|' + $i.Gender) } }
`;

const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

// SAPI: Rate va da -10 a 10, circa ×3 di velocità ai due estremi.
const sapiRate = (speed) => Math.max(-10, Math.min(10, Math.round(10 * (Math.log(speed) / Math.log(3)))));

// ------------------------------------------------------------------ motori
async function synthSystem(text, { voice, speed }) {
  if (process.platform === 'win32') {
    return run('powershell.exe', psArgs(PS_SPEAK), {
      input: text,
      env: { ULTRON_VOICE: voice || '', ULTRON_RATE: String(sapiRate(speed)) },
    });
  }
  if (process.platform === 'darwin') {
    const t = await tmpWav();
    const args = ['-r', String(Math.round(175 * speed)), '--data-format=LEI16@22050', '-o', t.file, '-f', '-'];
    if (voice) args.unshift('-v', voice);
    await run('say', args, { input: text });
    return readAndClean(t);
  }
  // Linux: espeak-ng (o espeak) scrive il WAV su stdout
  const args = ['--stdin', '--stdout', '-s', String(Math.round(160 * speed)), '-v', voice || 'it'];
  try {
    return await run('espeak-ng', args, { input: text });
  } catch (e) {
    if (!/non trovato/.test(e.message)) throw e;
    return run('espeak', args, { input: text });
  }
}

async function synthPiper(text, { piperPath, piperModel, speed }) {
  if (!piperPath || !piperModel) throw new Error('Imposta l\'eseguibile di Piper e il modello vocale (.onnx) nelle impostazioni.');
  const t = await tmpWav();
  await run(piperPath, ['--model', piperModel, '--output_file', t.file, '--length_scale', (1 / speed).toFixed(3)], { input: text });
  return readAndClean(t);
}

/**
 * @param {string} text
 * @param {{engine:string, voice?:string, speed:number, piperPath?:string, piperModel?:string}} opts
 * @returns {Promise<Buffer>} WAV
 */
async function synthesize(text, opts) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!clean) throw new Error('Testo vuoto');
  const speed = Math.min(3, Math.max(0.3, Number(opts.speed) || 1));
  if (opts.engine === 'piper') return synthPiper(clean, { ...opts, speed });
  return synthSystem(clean, { ...opts, speed });
}

/** Elenco delle voci di sistema disponibili. */
async function listVoices() {
  try {
    if (process.platform === 'win32') {
      const out = await run('powershell.exe', psArgs(PS_VOICES), { binary: false });
      return out.split(/\r?\n/).filter(Boolean).map((l) => {
        const [name, lang, gender] = l.split('|');
        return { id: name, label: `${name} (${lang}${gender ? `, ${gender === 'Male' ? 'maschile' : gender === 'Female' ? 'femminile' : gender}` : ''})`, lang };
      });
    }
    if (process.platform === 'darwin') {
      const out = await run('say', ['-v', '?'], { binary: false });
      return out.split('\n').filter(Boolean).map((l) => {
        const m = l.match(/^(.+?)\s+([a-z]{2}[_-][A-Z]{2})\s/);
        return m ? { id: m[1].trim(), label: `${m[1].trim()} (${m[2]})`, lang: m[2] } : null;
      }).filter(Boolean);
    }
    const out = await run('espeak-ng', ['--voices'], { binary: false }).catch(() => run('espeak', ['--voices'], { binary: false }));
    const voices = [];
    for (const l of out.split('\n').slice(1)) {
      const cols = l.trim().split(/\s+/);
      if (cols.length < 4) continue;
      const lang = cols[1];
      if (!/^(it|en)/.test(lang)) continue;
      voices.push({ id: lang, label: `espeak ${lang}`, lang });
      voices.push({ id: `${lang}+m3`, label: `espeak ${lang} (maschile profonda)`, lang });
    }
    return [...new Map(voices.map((v) => [v.id, v])).values()];
  } catch {
    return [];
  }
}

module.exports = { synthesize, listVoices, stopAll, sapiRate };
