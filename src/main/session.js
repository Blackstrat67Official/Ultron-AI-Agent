'use strict';

/**
 * Sessione corrente su disco: se l'app si chiude o va in crash, al riavvio
 * Ultron riprende la conversazione esattamente dov'era (cronologia del modello
 * e messaggi a schermo). Viene riscritta dopo ogni scambio.
 */

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const MAX_AGE_DAYS = 3; // oltre, la sessione è considerata chiusa (resta nella memoria a lungo termine)
const MAX_TRANSCRIPT = 200;

const file = () => path.join(app.getPath('userData'), 'ultron-sessione.json');

function load() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!data || !Array.isArray(data.history) || !data.history.length) return null;
    if (Date.now() - (data.savedAt || 0) > MAX_AGE_DAYS * 86400_000) return null;
    return data;
  } catch {
    return null;
  }
}

function save({ history, transcript }) {
  const data = {
    version: 1,
    savedAt: Date.now(),
    history: Array.isArray(history) ? history : [],
    transcript: Array.isArray(transcript) ? transcript.slice(-MAX_TRANSCRIPT) : [],
  };
  // scrittura atomica: prima su un file temporaneo, poi rinomina
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file());
}

function clear() {
  try { fs.rmSync(file(), { force: true }); } catch { /* niente da cancellare */ }
}

module.exports = { load, save, clear };
