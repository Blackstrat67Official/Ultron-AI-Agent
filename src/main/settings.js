'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');
const { PROVIDERS, autoProfile, sanitizeOverride } = require('./profiles');

const ENV_KEYS = {
  anthropic: 'ANTHROPIC_API_KEY',
  groq: 'GROQ_API_KEY',
  gemini: 'GEMINI_API_KEY',
  custom: 'ULTRON_CUSTOM_API_KEY',
};

const VOICE_DEFAULTS = {
  enabled: true,
  engine: 'system', // system | piper | browser
  systemVoice: '',
  rate: 1.0,
  piperPath: '',
  piperModel: '',
  preset: 'ultron',
  pitch: 0.8, // 1 = voce originale, più basso = più profonda
  sub: 0.45, // strato profondo (un'ottava sotto)
  robot: 0.35, // modulazione metallica
  reverb: 0.3,
  volume: 0.9,
  lexicon: '', // dizionario di pronuncia: righe "scritto = pronuncia"
};

const LISTEN_DEFAULTS = {
  engine: 'groq', // groq | custom
  model: 'whisper-large-v3-turbo',
  language: 'it',
  customBaseUrl: 'http://localhost:8000/v1',
  customModel: 'whisper-1',
  customKeyEnc: '',
  customKeyPlain: '',
  deviceId: '',
  sensitivity: 0.5, // 0 = serve parlare forte, 1 = capta anche i sussurri
  silenceMs: 1100, // pausa che chiude la frase
  bargeIn: false, // parlare sopra Ultron per interromperlo
};

const MEMORY_DEFAULTS = {
  enabled: true, // ricordi nel prompt e modulo Memoria
  autoLog: true, // diario delle conversazioni
  autoSleep: true, // consolidamento automatico (al massimo una volta al giorno)
  restoreSession: true, // riprende la sessione interrotta al riavvio
};

const PRESET_FIELDS = ['engine', 'systemVoice', 'piperPath', 'piperModel', 'rate', 'pitch', 'sub', 'robot', 'reverb'];

function defaults() {
  const providers = {};
  for (const p of Object.values(PROVIDERS)) {
    providers[p.id] = { model: p.defaults.model, baseUrl: p.defaults.baseUrl || '', keyEnc: '', keyPlain: '' };
  }
  return {
    version: 2,
    provider: 'anthropic',
    providers,
    modelProfiles: {}, // "provider:modello" → personalizzazioni
    modelCaps: {}, // "provider:modello" → capacità scoperte (es. tool)
    userName: '',
    voice: { ...VOICE_DEFAULTS },
    voicePresets: [], // preset salvati dall'operatore
    listen: { ...LISTEN_DEFAULTS },
    memory: { ...MEMORY_DEFAULTS },
  };
}

let cache = null;

function filePath() {
  return path.join(app.getPath('userData'), 'ultron-settings.json');
}

/** Converte il file della versione 0.1 (solo Claude) nel nuovo formato. */
function migrate(raw) {
  const s = defaults();
  if (!raw || typeof raw !== 'object') return s;
  if (raw.version === 2) {
    const merged = {
      ...s,
      ...raw,
      voice: { ...VOICE_DEFAULTS, ...(raw.voice || {}) },
      listen: { ...LISTEN_DEFAULTS, ...(raw.listen || {}) },
      memory: { ...MEMORY_DEFAULTS, ...(raw.memory || {}) },
      voicePresets: Array.isArray(raw.voicePresets) ? raw.voicePresets : [],
    };
    merged.providers = { ...s.providers };
    for (const id of Object.keys(s.providers)) merged.providers[id] = { ...s.providers[id], ...(raw.providers?.[id] || {}) };
    return merged;
  }
  // v1
  if (raw.model) s.providers.anthropic.model = raw.model;
  if (raw.apiKeyEnc) s.providers.anthropic.keyEnc = raw.apiKeyEnc;
  if (raw.apiKeyPlain) s.providers.anthropic.keyPlain = raw.apiKeyPlain;
  if (raw.userName) s.userName = raw.userName;
  return s;
}

function load() {
  if (cache) return cache;
  try {
    cache = migrate(JSON.parse(fs.readFileSync(filePath(), 'utf8')));
  } catch {
    cache = defaults();
  }
  return cache;
}

function persist() {
  fs.mkdirSync(path.dirname(filePath()), { recursive: true });
  fs.writeFileSync(filePath(), JSON.stringify(cache, null, 2), { mode: 0o600 });
}

// ---------------------------------------------------------------- chiavi
function getKey(providerId) {
  const envName = ENV_KEYS[providerId];
  if (envName && process.env[envName]) return process.env[envName].trim();
  const p = load().providers[providerId];
  if (!p) return '';
  if (p.keyEnc && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(p.keyEnc, 'base64'));
    } catch {
      return '';
    }
  }
  return p.keyPlain || '';
}

function setKey(providerId, key) {
  const p = load().providers[providerId];
  if (!p) return;
  const clean = String(key || '').trim();
  p.keyEnc = '';
  p.keyPlain = '';
  if (!clean) return;
  if (safeStorage.isEncryptionAvailable()) p.keyEnc = safeStorage.encryptString(clean).toString('base64');
  else p.keyPlain = clean;
}

const maskKey = (k) => (k ? `${k.slice(0, 8)}…${k.slice(-4)}` : '');

// ---------------------------------------------------------------- profili
const profileKey = (providerId, model) => `${providerId}:${model}`;

function getProfile(providerId, model) {
  const s = load();
  const key = profileKey(providerId, model);
  const auto = autoProfile(providerId, model, s.modelCaps[key] || {});
  const override = s.modelProfiles[key] || {};
  return { ...auto, ...override, auto, override, customized: Object.keys(override).length > 0 };
}

function setCaps(providerId, model, caps) {
  const s = load();
  s.modelCaps[profileKey(providerId, model)] = caps;
  persist();
}

// ---------------------------------------------------------------- lettura
/** Configurazione effettiva del cervello attivo (usata dall'agente). */
function getActive() {
  const s = load();
  const id = s.provider;
  const def = PROVIDERS[id];
  const p = s.providers[id];
  return {
    providerId: id,
    kind: def.kind,
    model: p.model,
    baseUrl: def.baseUrl || p.baseUrl || '',
    apiKey: getKey(id),
    needsKey: def.needsKey,
    userName: s.userName,
    profile: getProfile(id, p.model),
  };
}

/** Quello che l'interfaccia può vedere: mai le chiavi intere. */
function getPublic() {
  const s = load();
  const providers = {};
  for (const def of Object.values(PROVIDERS)) {
    const p = s.providers[def.id];
    const key = getKey(def.id);
    providers[def.id] = {
      id: def.id,
      label: def.label,
      note: def.note,
      free: def.free,
      needsKey: def.needsKey,
      keyUrl: def.keyUrl,
      fixedBaseUrl: def.baseUrl || '',
      editableBaseUrl: !def.baseUrl,
      recommended: def.recommended,
      model: p.model,
      baseUrl: def.baseUrl || p.baseUrl,
      hasKey: Boolean(key),
      keyMasked: maskKey(key),
      keyFromEnv: Boolean(ENV_KEYS[def.id] && process.env[ENV_KEYS[def.id]]),
      keyEncrypted: Boolean(p.keyEnc),
    };
  }
  const active = providers[s.provider];
  return {
    provider: s.provider,
    providers,
    model: active.model,
    ready: !PROVIDERS[s.provider].needsKey || active.hasKey,
    profile: getProfile(s.provider, active.model),
    userName: s.userName,
    voice: { ...s.voice },
    voicePresets: s.voicePresets.map((p) => ({ ...p, values: { ...p.values } })),
    listen: (() => {
      const { customKeyEnc, customKeyPlain, ...rest } = s.listen;
      const l = getListen();
      return {
        ...rest,
        hasCustomKey: Boolean(customKeyEnc || customKeyPlain),
        ready: l.engine === 'groq' ? Boolean(l.apiKey) : Boolean(l.baseUrl),
      };
    })(),
    memory: { ...s.memory },
    encryptionAvailable: safeStorage.isEncryptionAvailable(),
  };
}

// ---------------------------------------------------------------- scrittura
const clamp = (n, a, b, d) => (Number.isFinite(Number(n)) ? Math.min(b, Math.max(a, Number(n))) : d);

/** Valida i campi della voce partendo da `cur` e restituisce un nuovo oggetto. */
function cleanVoice(cur, v = {}) {
  const out = { ...cur };
  if (typeof v.enabled === 'boolean') out.enabled = v.enabled;
  if (['system', 'piper', 'browser'].includes(v.engine)) out.engine = v.engine;
  if (typeof v.systemVoice === 'string') out.systemVoice = v.systemVoice.slice(0, 200);
  if (typeof v.piperPath === 'string') out.piperPath = v.piperPath.slice(0, 1000);
  if (typeof v.piperModel === 'string') out.piperModel = v.piperModel.slice(0, 1000);
  if (['ultron', 'ultron-intenso', 'neutro', 'personalizzato'].includes(v.preset) || /^user:[\w-]{1,40}$/.test(v.preset || '')) {
    out.preset = v.preset;
  }
  if (v.rate != null) out.rate = clamp(v.rate, 0.5, 2, cur.rate);
  if (v.pitch != null) out.pitch = clamp(v.pitch, 0.5, 1.2, cur.pitch);
  if (v.sub != null) out.sub = clamp(v.sub, 0, 1, cur.sub);
  if (v.robot != null) out.robot = clamp(v.robot, 0, 1, cur.robot);
  if (v.reverb != null) out.reverb = clamp(v.reverb, 0, 1, cur.reverb);
  if (v.volume != null) out.volume = clamp(v.volume, 0, 1, cur.volume);
  if (typeof v.lexicon === 'string') out.lexicon = v.lexicon.slice(0, 8000);
  return out;
}

function saveVoice(v = {}) {
  load().voice = cleanVoice(load().voice, v);
}

function sanitizePresets(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const p of list.slice(0, 40)) {
    if (!p || typeof p.name !== 'string' || !p.name.trim()) continue;
    const id = /^[\w-]{1,40}$/.test(p.id || '') ? p.id : `p${Date.now().toString(36)}${out.length}`;
    const checked = cleanVoice(VOICE_DEFAULTS, p.values || {});
    const clean = {};
    for (const k of PRESET_FIELDS) clean[k] = checked[k];
    out.push({ id, name: p.name.trim().slice(0, 40), values: clean });
  }
  return out;
}

function saveListen(l = {}) {
  const cur = load().listen;
  if (['groq', 'custom'].includes(l.engine)) cur.engine = l.engine;
  if (['whisper-large-v3-turbo', 'whisper-large-v3'].includes(l.model)) cur.model = l.model;
  if (typeof l.language === 'string' && /^(auto|[a-z]{2})$/.test(l.language)) cur.language = l.language;
  if (typeof l.customBaseUrl === 'string' && (!l.customBaseUrl || /^https?:\/\//i.test(l.customBaseUrl.trim()))) cur.customBaseUrl = l.customBaseUrl.trim();
  if (typeof l.customModel === 'string') cur.customModel = l.customModel.trim().slice(0, 100);
  if (typeof l.customKey === 'string' && l.customKey.trim()) {
    const k = l.customKey.trim();
    cur.customKeyEnc = '';
    cur.customKeyPlain = '';
    if (safeStorage.isEncryptionAvailable()) cur.customKeyEnc = safeStorage.encryptString(k).toString('base64');
    else cur.customKeyPlain = k;
  }
  if (typeof l.deviceId === 'string') cur.deviceId = l.deviceId.slice(0, 300);
  if (l.sensitivity != null) cur.sensitivity = clamp(l.sensitivity, 0, 1, cur.sensitivity);
  if (l.silenceMs != null) cur.silenceMs = Math.round(clamp(l.silenceMs, 500, 3000, cur.silenceMs));
  if (typeof l.bargeIn === 'boolean') cur.bargeIn = l.bargeIn;
}

/** Configurazione per la trascrizione (usata dal processo principale). */
function getListen() {
  const l = load().listen;
  if (l.engine === 'groq') {
    return { engine: 'groq', baseUrl: PROVIDERS.groq.baseUrl, apiKey: getKey('groq'), model: l.model, language: l.language };
  }
  let key = l.customKeyPlain || '';
  if (l.customKeyEnc && safeStorage.isEncryptionAvailable()) {
    try { key = safeStorage.decryptString(Buffer.from(l.customKeyEnc, 'base64')); } catch { key = ''; }
  }
  return { engine: 'custom', baseUrl: l.customBaseUrl, apiKey: key, model: l.customModel || 'whisper-1', language: l.language };
}

/**
 * patch = {
 *   provider, userName,
 *   providerConfig: { [id]: { model, baseUrl, apiKey } },
 *   profile: { provider, model, values | reset: true },
 *   voice: {...}
 * }
 */
function save(patch = {}) {
  const s = load();
  if (patch.provider && PROVIDERS[patch.provider]) s.provider = patch.provider;
  if (typeof patch.userName === 'string') s.userName = patch.userName.trim().slice(0, 60);

  for (const [id, cfg] of Object.entries(patch.providerConfig || {})) {
    const p = s.providers[id];
    if (!p || !cfg) continue;
    if (typeof cfg.model === 'string' && cfg.model.trim()) p.model = cfg.model.trim().slice(0, 200);
    if (typeof cfg.baseUrl === 'string' && !PROVIDERS[id].baseUrl) {
      const url = cfg.baseUrl.trim();
      if (!url || /^https?:\/\//i.test(url)) p.baseUrl = url || PROVIDERS[id].defaults.baseUrl || '';
    }
    if (typeof cfg.apiKey === 'string' && cfg.apiKey.trim()) setKey(id, cfg.apiKey);
  }

  if (patch.profile && patch.profile.provider && patch.profile.model) {
    const key = profileKey(patch.profile.provider, patch.profile.model);
    if (patch.profile.reset) delete s.modelProfiles[key];
    else {
      const auto = autoProfile(patch.profile.provider, patch.profile.model, s.modelCaps[key] || {});
      const clean = sanitizeOverride(patch.profile.values);
      // salva solo ciò che differisce dal profilo automatico
      for (const k of Object.keys(clean)) if (clean[k] === auto[k]) delete clean[k];
      if (Object.keys(clean).length) s.modelProfiles[key] = clean;
      else delete s.modelProfiles[key];
    }
  }

  if (patch.voice) saveVoice(patch.voice);
  if (patch.voicePresets) {
    const list = sanitizePresets(patch.voicePresets);
    if (list) s.voicePresets = list;
  }
  if (patch.listen) saveListen(patch.listen);
  if (patch.memory) {
    for (const k of Object.keys(MEMORY_DEFAULTS)) if (typeof patch.memory[k] === 'boolean') s.memory[k] = patch.memory[k];
  }
  persist();
  return getPublic();
}

function clearKey(providerId) {
  setKey(providerId, '');
  persist();
  return getPublic();
}

module.exports = { getPublic, getActive, getProfile, setCaps, save, clearKey, getKey, getListen, load };
