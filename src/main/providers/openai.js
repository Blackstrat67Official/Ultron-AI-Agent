'use strict';

/**
 * Adattatore per tutti i servizi con API compatibile OpenAI:
 * Ollama, Groq, Google Gemini, LM Studio, OpenRouter, ecc.
 */

const OpenAI = require('openai');

function baseURLFor(cfg) {
  let url = (cfg.baseUrl || '').replace(/\/+$/, '');
  // Ollama: l'utente inserisce l'indirizzo del server, l'API compatibile sta sotto /v1
  if (cfg.providerId === 'ollama' && !/\/v1$/.test(url)) url += '/v1';
  return url;
}

function client(cfg) {
  return new OpenAI({
    apiKey: cfg.apiKey || 'ultron-local', // i server locali ignorano la chiave
    baseURL: baseURLFor(cfg),
    maxRetries: 1,
    timeout: 120_000,
  });
}

/** Rimuove dagli schemi i campi che alcuni provider (es. Gemini) rifiutano. */
function cleanSchema(schema) {
  if (Array.isArray(schema)) return schema.map(cleanSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'additionalProperties' || k === '$schema') continue;
    out[k] = cleanSchema(v);
  }
  return out;
}

/** Cronologia neutra → formato Chat Completions. */
function toOpenAI(system, history) {
  const out = [{ role: 'system', content: system }];
  for (const m of history) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.text || '' };
      if (m.toolCalls?.length) {
        msg.tool_calls = m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.input || {}) },
        }));
      }
      out.push(msg);
    } else if (m.role === 'tool') {
      for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.content });
    }
  }
  return out;
}

/**
 * Filtro in streaming che toglie i blocchi <think>…</think> che alcuni modelli
 * locali mettono direttamente nel testo.
 */
function thinkFilter(emit) {
  let inThink = false;
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      let out = '';
      while (buf) {
        if (inThink) {
          const end = buf.indexOf('</think>');
          if (end === -1) { buf = buf.slice(-7); break; } // forse il tag di chiusura è spezzato
          buf = buf.slice(end + 8);
          inThink = false;
          continue;
        }
        const start = buf.indexOf('<think>');
        if (start !== -1) {
          out += buf.slice(0, start);
          buf = buf.slice(start + 7);
          inThink = true;
          continue;
        }
        // tieni da parte un possibile "<thi" spezzato tra due frammenti
        let hold = 0;
        for (let k = Math.min(6, buf.length); k > 0; k -= 1) {
          if ('<think>'.startsWith(buf.slice(-k))) { hold = k; break; }
        }
        out += buf.slice(0, buf.length - hold);
        buf = buf.slice(buf.length - hold);
        break;
      }
      if (out) emit(out);
    },
    flush() {
      if (!inThink && buf) emit(buf);
      buf = '';
    },
  };
}

async function turn({ cfg, system, history, tools, signal, onText }) {
  const p = cfg.profile;
  const params = {
    model: cfg.model,
    messages: toOpenAI(system, history),
    stream: true,
    max_tokens: p.maxTokens,
  };
  if (p.temperature != null) params.temperature = p.temperature;
  if (p.reasoning && p.reasoning !== 'default') params.reasoning_effort = p.reasoning;
  if (cfg.providerId === 'ollama' || cfg.providerId === 'groq') params.stream_options = { include_usage: true };
  if (tools.length) {
    params.tools = tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: cleanSchema(t.input_schema) },
    }));
  }

  const stream = await client(cfg).chat.completions.create(params, { signal });

  let text = '';
  let finish = null;
  let usage = { input: 0, output: 0 };
  const calls = []; // per indice
  const filter = thinkFilter((t) => { text += t; onText(t); });

  for await (const chunk of stream) {
    if (chunk.usage) {
      usage = { input: chunk.usage.prompt_tokens || 0, output: chunk.usage.completion_tokens || 0 };
    }
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const d = choice.delta || {};
    if (typeof d.content === 'string' && d.content) filter.push(d.content);
    for (const tc of d.tool_calls || []) {
      const i = tc.index ?? calls.length;
      calls[i] = calls[i] || { id: '', name: '', args: '' };
      if (tc.id) calls[i].id = tc.id;
      if (tc.function?.name) calls[i].name += tc.function.name;
      if (tc.function?.arguments) calls[i].args += tc.function.arguments;
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  filter.flush();

  const toolCalls = calls.filter(Boolean).filter((c) => c.name).map((c, i) => {
    let input = {};
    let parseError = null;
    try {
      input = c.args.trim() ? JSON.parse(c.args) : {};
    } catch {
      parseError = `Argomenti JSON non validi: ${c.args.slice(0, 200)}`;
    }
    return { id: c.id || `call_${Date.now()}_${i}`, name: c.name, input, parseError };
  });

  let stopReason = 'end';
  if (toolCalls.length) stopReason = 'tool_use';
  else if (finish === 'length') stopReason = 'max_tokens';

  return { text, toolCalls, stopReason, model: cfg.model, usage };
}

// ---------------------------------------------------------------- modelli
const NOT_CHAT = /(embed|whisper|tts|transcri|audio|image|imagen|veo|guard|moderation|rerank|aqa|playai|orpheus|learnlm|robotics)/i;

async function listOllama(cfg) {
  const base = (cfg.baseUrl || 'http://localhost:11434').replace(/\/+$/, '').replace(/\/v1$/, '');
  const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`Ollama ha risposto ${res.status}`);
  const data = await res.json();
  return (data.models || []).map((m) => ({
    id: m.name,
    label: m.name,
    size: m.size ? `${(m.size / 1024 ** 3).toFixed(1)} GB` : '',
    installed: true,
  }));
}

/** Chiede a Ollama le capacità del modello (es. se supporta i tool). */
async function ollamaCaps(cfg, model) {
  const base = (cfg.baseUrl || 'http://localhost:11434').replace(/\/+$/, '').replace(/\/v1$/, '');
  try {
    const res = await fetch(`${base}/api/show`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data.capabilities)) return { tools: data.capabilities.includes('tools') };
  } catch { /* Ollama spento o vecchio */ }
  return null;
}

async function listModels(cfg) {
  if (cfg.providerId === 'ollama') return listOllama(cfg);
  const page = await client(cfg).models.list();
  const ids = [];
  for await (const m of page) ids.push(m.id);
  return ids
    .map((id) => id.replace(/^models\//, ''))
    .filter((id) => !NOT_CHAT.test(id))
    .sort()
    .map((id) => ({ id, label: id }));
}

function describeError(err, cfg) {
  const status = err?.status;
  const name = { ollama: 'Ollama', groq: 'Groq', gemini: 'Gemini', custom: 'Il server' }[cfg?.providerId] || 'Il provider';
  if (err instanceof OpenAI.APIConnectionError || /ECONNREFUSED|fetch failed/i.test(err?.message || '')) {
    if (cfg?.providerId === 'ollama') return 'Ollama non risponde. È installato e avviato? (indirizzo predefinito: http://localhost:11434)';
    return `${name} non è raggiungibile. Controlla l'indirizzo e la connessione.`;
  }
  if (status === 401 || status === 403) return `${name}: chiave API non valida o senza permessi.`;
  if (status === 404) {
    if (cfg?.providerId === 'ollama') return `Modello "${cfg.model}" non installato. Scaricalo con: ollama pull ${cfg.model}`;
    return `${name}: modello "${cfg?.model}" non trovato.`;
  }
  if (status === 429) return `${name}: limite gratuito raggiunto. Aspetta un po' o cambia modello.`;
  if (status === 400 && /tool|function/i.test(err?.message || '')) {
    return `${name}: questo modello non accetta i moduli (tool). Disattivali nel profilo del modello.`;
  }
  return `${name}: ${err?.message || String(err)}`;
}

const isAbort = (err) => err instanceof OpenAI.APIUserAbortError || err?.name === 'AbortError';

module.exports = { turn, listModels, ollamaCaps, describeError, isAbort, thinkFilter };
