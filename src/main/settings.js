'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');

const DEFAULTS = {
  model: 'claude-sonnet-5-5',
  maxTokens: 4096,
  userName: '',
  // chiave API cifrata (base64) o, se la cifratura di sistema non c'è, in chiaro
  apiKeyEnc: '',
  apiKeyPlain: '',
};

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — massima qualità' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — equilibrio velocità/intelligenza' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — rapido ed economico' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 — ragionamento avanzato' },
];

let cache = null;

function filePath() {
  return path.join(app.getPath('userData'), 'ultron-settings.json');
}

function load() {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(filePath(), 'utf8')) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function persist() {
  fs.mkdirSync(path.dirname(filePath()), { recursive: true });
  fs.writeFileSync(filePath(), JSON.stringify(cache, null, 2), { mode: 0o600 });
}

/** Chiave API: prima la variabile d'ambiente, poi quella salvata. */
function getApiKey() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  const s = load();
  if (s.apiKeyEnc && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(s.apiKeyEnc, 'base64'));
    } catch {
      return '';
    }
  }
  return s.apiKeyPlain || '';
}

function setApiKey(key) {
  const s = load();
  const clean = String(key || '').trim();
  s.apiKeyEnc = '';
  s.apiKeyPlain = '';
  if (!clean) return;
  if (safeStorage.isEncryptionAvailable()) {
    s.apiKeyEnc = safeStorage.encryptString(clean).toString('base64');
  } else {
    s.apiKeyPlain = clean;
  }
}

function maskKey(key) {
  if (!key) return '';
  return `${key.slice(0, 10)}…${key.slice(-4)}`;
}

/** Quello che l'interfaccia può vedere: mai la chiave intera. */
function getPublic() {
  const s = load();
  const key = getApiKey();
  return {
    model: s.model,
    maxTokens: s.maxTokens,
    userName: s.userName,
    hasApiKey: Boolean(key),
    apiKeyMasked: maskKey(key),
    apiKeyFromEnv: Boolean(process.env.ANTHROPIC_API_KEY),
    keyEncrypted: Boolean(s.apiKeyEnc),
    models: MODELS,
  };
}

function save(patch = {}) {
  const s = load();
  if (typeof patch.model === 'string' && patch.model.trim()) s.model = patch.model.trim();
  if (Number.isFinite(Number(patch.maxTokens))) {
    s.maxTokens = Math.min(64000, Math.max(256, Math.round(Number(patch.maxTokens))));
  }
  if (typeof patch.userName === 'string') s.userName = patch.userName.trim().slice(0, 60);
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) setApiKey(patch.apiKey);
  persist();
  return getPublic();
}

function clearApiKey() {
  setApiKey('');
  persist();
  return getPublic();
}

function get() {
  return load();
}

module.exports = { get, getPublic, save, clearApiKey, getApiKey, MODELS };
