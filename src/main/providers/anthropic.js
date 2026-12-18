'use strict';

const Anthropic = require('@anthropic-ai/sdk');

/** Cronologia neutra → formato messaggi Anthropic. */
function toAnthropic(history) {
  const out = [];
  for (const m of history) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      const content = [];
      if (m.text) content.push({ type: 'text', text: m.text });
      for (const c of m.toolCalls || []) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input || {} });
      if (!content.length) content.push({ type: 'text', text: '…' });
      out.push({ role: 'assistant', content });
    } else if (m.role === 'tool') {
      out.push({
        role: 'user',
        content: m.results.map((r) => ({
          type: 'tool_result',
          tool_use_id: r.id,
          content: r.content,
          ...(r.isError ? { is_error: true } : {}),
        })),
      });
    }
  }
  return out;
}

function describeError(err) {
  const status = err?.status;
  if (status === 401) return 'Chiave API Anthropic non valida o revocata.';
  if (status === 403) return 'La chiave API Anthropic non ha i permessi per questa richiesta.';
  if (status === 404) return 'Modello Claude non trovato. Scegline un altro nelle impostazioni.';
  if (status === 429) return 'Limite di richieste Anthropic raggiunto. Riprova tra poco.';
  if (status === 400 && /credit|balance/i.test(err?.message || '')) {
    return 'Credito API Anthropic esaurito: ricaricalo nella Claude Console (Billing).';
  }
  if (status === 529 || /overloaded/i.test(err?.message || '')) return 'I server di Anthropic sono sovraccarichi. Riprova tra poco.';
  if (err instanceof Anthropic.APIConnectionError) return 'Impossibile raggiungere l\'API di Anthropic. Controlla la connessione.';
  return err?.message || String(err);
}

/**
 * Un turno del modello: risposta in streaming + eventuali richieste di tool.
 * @returns {{ text, toolCalls, stopReason, usage }}
 */
async function turn({ cfg, system, history, tools, signal, onText }) {
  const client = new Anthropic({ apiKey: cfg.apiKey, maxRetries: 2 });
  const p = cfg.profile;
  const params = {
    model: cfg.model,
    max_tokens: p.maxTokens,
    system,
    messages: toAnthropic(history),
  };
  if (p.temperature != null) params.temperature = p.temperature;
  if (tools.length) {
    params.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  }

  const stream = client.messages.stream(params, { signal });
  stream.on('text', (delta) => onText(delta));
  const msg = await stream.finalMessage();

  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const toolCalls = msg.content
    .filter((b) => b.type === 'tool_use')
    .map((b) => ({ id: b.id, name: b.name, input: b.input || {} }));
  const stopReason = msg.stop_reason === 'tool_use' ? 'tool_use' : msg.stop_reason === 'max_tokens' ? 'max_tokens' : 'end';
  return {
    text,
    toolCalls,
    stopReason,
    model: msg.model,
    usage: {
      input: (msg.usage?.input_tokens || 0) + (msg.usage?.cache_read_input_tokens || 0) + (msg.usage?.cache_creation_input_tokens || 0),
      output: msg.usage?.output_tokens || 0,
    },
  };
}

async function listModels(cfg) {
  if (!cfg.apiKey) return [];
  const client = new Anthropic({ apiKey: cfg.apiKey, maxRetries: 0 });
  const page = await client.models.list({ limit: 50 });
  return page.data.map((m) => ({ id: m.id, label: m.display_name || m.id }));
}

const isAbort = (err) => err instanceof Anthropic.APIUserAbortError || err?.name === 'AbortError';

module.exports = { turn, listModels, describeError, isAbort };
