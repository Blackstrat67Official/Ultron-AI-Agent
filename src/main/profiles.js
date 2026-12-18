'use strict';

/**
 * Catalogo dei "cervelli" (provider) e profili automatici per modello.
 *
 * Un profilo dice come Ultron deve comportarsi con un certo modello:
 * quanti token chiedere, che temperatura usare, se affidargli i moduli (tool),
 * quanta cronologia mandare e se usare il prompt completo o quello compatto.
 * I modelli piccoli e locali ricevono impostazioni più leggere.
 */

const PROVIDERS = {
  anthropic: {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    kind: 'anthropic',
    needsKey: true,
    free: false,
    keyUrl: 'https://platform.claude.com/settings/keys',
    note: 'Il più capace. A pagamento (crediti nella Claude Console).',
    defaults: { model: 'claude-sonnet-5-5' },
    recommended: [
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Il più leggero ed economico' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Equilibrio velocità/intelligenza' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Massima qualità, più costoso' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', note: 'Ragionamento avanzato' },
    ],
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (locale, gratis)',
    kind: 'openai',
    needsKey: false,
    free: true,
    keyUrl: 'https://ollama.com/download',
    note: 'Gira sul tuo PC: gratis, offline, i dati non escono dal computer.',
    defaults: { model: 'qwen3.5:4b', baseUrl: 'http://localhost:11434' },
    recommended: [
      { id: 'qwen3.5:4b', label: 'Qwen 3.5 4B', note: '≈3,3 GB · PC con 8 GB di RAM · tool ✓', pull: 'ollama pull qwen3.5:4b' },
      { id: 'qwen3.5:9b', label: 'Qwen 3.5 9B', note: '≈6,6 GB · PC con 16 GB di RAM · tool ✓', pull: 'ollama pull qwen3.5:9b' },
      { id: 'gemma4:e4b', label: 'Gemma 4 E4B', note: '≈6 GB · alternativa Google · tool ✓', pull: 'ollama pull gemma4:e4b' },
      { id: 'qwen3:1.7b', label: 'Qwen 3 1.7B', note: '≈1,4 GB · PC modesti · tool ✓ (semplici)', pull: 'ollama pull qwen3:1.7b' },
      { id: 'llama3.2:3b', label: 'Llama 3.2 3B', note: '≈2 GB · veloce · tool ✓', pull: 'ollama pull llama3.2:3b' },
    ],
  },
  groq: {
    id: 'groq',
    label: 'Groq (cloud, gratis con limiti)',
    kind: 'openai',
    needsKey: true,
    free: true,
    keyUrl: 'https://console.groq.com/keys',
    baseUrl: 'https://api.groq.com/openai/v1',
    note: 'Velocissimo, piano gratuito senza carta. Oltre i limiti risponde con errore 429.',
    defaults: { model: 'openai/gpt-oss-20b' },
    recommended: [
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B', note: 'Buon agente, leggero' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant', note: 'Il più rapido' },
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', note: 'Più capace, limiti più stretti' },
    ],
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini (cloud, gratis con limiti)',
    kind: 'openai',
    needsKey: true,
    free: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    note: 'Piano gratuito da Google AI Studio. Attenzione: nel piano gratuito i dati possono essere usati da Google.',
    defaults: { model: 'gemini-3.5-flash-lite' },
    recommended: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Leggero e veloce' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'Più capace' },
    ],
  },
  custom: {
    id: 'custom',
    label: 'Personalizzato (compatibile OpenAI)',
    kind: 'openai',
    needsKey: false,
    free: null,
    keyUrl: '',
    note: 'Qualsiasi servizio con API compatibile OpenAI: LM Studio, OpenRouter, vLLM…',
    defaults: { model: '', baseUrl: 'http://localhost:1234/v1' },
    recommended: [],
  },
};

// Famiglie di modelli locali che supportano bene i tool (se Ollama non lo dice da solo).
const TOOL_FAMILIES = [
  'qwen2.5', 'qwen3', 'qwen4', 'llama3.1', 'llama3.2', 'llama3.3', 'llama4', 'mistral', 'mixtral',
  'mistral-nemo', 'mistral-small', 'ministral', 'gemma4', 'gpt-oss', 'granite', 'phi4-mini',
  'command-r', 'lfm', 'nemotron', 'functiongemma', 'llama3-groq-tool-use', 'devstral', 'hermes',
];

/** Prova a ricavare i miliardi di parametri dal nome (es. "qwen3.5:4b", "gemma4:e4b"). */
function paramsFromName(model) {
  const m = String(model).toLowerCase().match(/(?:^|[:\-_ ])e?(\d+(?:\.\d+)?)b\b/);
  return m ? Number(m[1]) : null;
}

const TIERS = {
  tiny:   { label: 'Locale minimo (≤2B)', maxTokens: 768,  temperature: 0.4, promptStyle: 'compact', historyLimit: 8,  toolRounds: 2, reasoning: 'none' },
  small:  { label: 'Locale leggero (3–5B)', maxTokens: 1024, temperature: 0.5, promptStyle: 'compact', historyLimit: 12, toolRounds: 3, reasoning: 'none' },
  medium: { label: 'Locale medio (6–15B)', maxTokens: 1536, temperature: 0.6, promptStyle: 'full', historyLimit: 20, toolRounds: 4, reasoning: 'none' },
  large:  { label: 'Locale grande', maxTokens: 2048, temperature: 0.7, promptStyle: 'full', historyLimit: 30, toolRounds: 6, reasoning: 'low' },
  cloud:  { label: 'Cloud', maxTokens: 2048, temperature: 0.7, promptStyle: 'full', historyLimit: 30, toolRounds: 6, reasoning: 'default' },
  claude: { label: 'Claude', maxTokens: 4096, temperature: null, promptStyle: 'full', historyLimit: 40, toolRounds: 8, reasoning: 'default' },
};

/**
 * Profilo automatico per provider + modello.
 * @param {object} caps capacità note (es. da Ollama: { tools: true })
 */
function autoProfile(providerId, model, caps = {}) {
  const name = String(model || '').toLowerCase();
  let tier;
  let tools = true;
  let reasoningOverride = null;

  if (providerId === 'anthropic') {
    tier = 'claude';
  } else if (providerId === 'ollama') {
    const b = paramsFromName(name);
    if (b == null) tier = 'small';
    else if (b <= 2) tier = 'tiny';
    else if (b <= 5) tier = 'small';
    else if (b <= 15) tier = 'medium';
    else tier = 'large';
    if (typeof caps.tools === 'boolean') tools = caps.tools;
    else tools = TOOL_FAMILIES.some((f) => name.startsWith(f));
    if (name.startsWith('gpt-oss')) reasoningOverride = 'low'; // non si può spegnere
  } else {
    tier = 'cloud';
    if (providerId === 'gemini') reasoningOverride = 'low';
    if (providerId === 'groq') reasoningOverride = name.includes('gpt-oss') ? 'low' : 'default';
    if (providerId === 'custom') {
      const b = paramsFromName(name);
      if (b != null && b <= 5) tier = 'small';
      else if (b != null && b <= 15) tier = 'medium';
    }
  }

  const base = TIERS[tier];
  return {
    tier,
    tierLabel: base.label,
    tools,
    maxTokens: base.maxTokens,
    temperature: base.temperature,
    promptStyle: base.promptStyle,
    historyLimit: base.historyLimit,
    toolRounds: base.toolRounds,
    reasoning: reasoningOverride || base.reasoning,
  };
}

const PROFILE_KEYS = ['tools', 'maxTokens', 'temperature', 'promptStyle', 'historyLimit', 'toolRounds', 'reasoning'];

/** Valida e normalizza le personalizzazioni dell'utente. */
function sanitizeOverride(o = {}) {
  const out = {};
  if (typeof o.tools === 'boolean') out.tools = o.tools;
  if (Number.isFinite(Number(o.maxTokens)) && o.maxTokens !== '' && o.maxTokens != null) {
    out.maxTokens = Math.min(64000, Math.max(128, Math.round(Number(o.maxTokens))));
  }
  if (o.temperature === null || o.temperature === 'default') out.temperature = null;
  else if (o.temperature !== '' && o.temperature != null && Number.isFinite(Number(o.temperature))) {
    out.temperature = Math.min(2, Math.max(0, Number(o.temperature)));
  }
  if (o.promptStyle === 'full' || o.promptStyle === 'compact') out.promptStyle = o.promptStyle;
  if (Number.isFinite(Number(o.historyLimit)) && o.historyLimit !== '' && o.historyLimit != null) {
    out.historyLimit = Math.min(200, Math.max(2, Math.round(Number(o.historyLimit))));
  }
  if (Number.isFinite(Number(o.toolRounds)) && o.toolRounds !== '' && o.toolRounds != null) {
    out.toolRounds = Math.min(20, Math.max(1, Math.round(Number(o.toolRounds))));
  }
  if (['default', 'none', 'low', 'medium', 'high'].includes(o.reasoning)) out.reasoning = o.reasoning;
  return out;
}

module.exports = { PROVIDERS, autoProfile, sanitizeOverride, PROFILE_KEYS, paramsFromName };
