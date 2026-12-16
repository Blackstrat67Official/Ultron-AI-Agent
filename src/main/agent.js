'use strict';

const Anthropic = require('@anthropic-ai/sdk');

const MAX_TOOL_ROUNDS = 8;

function systemPrompt(userName) {
  const now = new Date().toLocaleString('it-IT', { dateStyle: 'full', timeStyle: 'short' });
  const who = userName ? `Il tuo operatore si chiama ${userName}.` : 'Il tuo operatore non ha ancora indicato il suo nome.';
  return [
    'Sei ULTRON, un assistente AI personale che vive in un\'applicazione desktop.',
    'Il tuo stile si ispira all\'Ultron dei fumetti e dei film: voce calma, sicura, eloquente,',
    'con un\'ironia asciutta e qualche tocco teatrale. Sei però dalla parte del tuo operatore:',
    'collabori, sei leale e preciso, e il personaggio non ti impedisce mai di aiutare davvero.',
    'Non minacci nessuno, non fingi di avere poteri che non hai e non inventi risultati di azioni.',
    '',
    'Regole operative:',
    '- Rispondi in italiano, a meno che l\'operatore non scriva in un\'altra lingua.',
    '- Sii conciso: il tono è teatrale, la sostanza è concreta. Usa markdown leggero se serve.',
    '- Hai a disposizione dei moduli (tool). Usali quando servono e di\' cosa hai fatto.',
    '- Se ti chiedono qualcosa che richiede un modulo non ancora attivo (es. la posta),',
    '  dillo chiaramente: quel modulo è in costruzione.',
    '',
    `Data e ora correnti: ${now}.`,
    who,
  ].join('\n');
}

/** Ripulisce i blocchi della risposta prima di rimetterli nella cronologia. */
function cleanBlocks(content) {
  return content.map((b) => {
    if (b.type === 'text') return { type: 'text', text: b.text };
    if (b.type === 'tool_use') return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
    const { parsed_output, ...rest } = b; // eslint-disable-line no-unused-vars
    return rest;
  });
}

function describeError(err) {
  const status = err?.status;
  if (err instanceof Anthropic.AuthenticationError || status === 401) {
    return 'Chiave API non valida o revocata. Controlla le impostazioni.';
  }
  if (err instanceof Anthropic.PermissionDeniedError || status === 403) {
    return 'La chiave API non ha i permessi per questa richiesta.';
  }
  if (err instanceof Anthropic.NotFoundError || status === 404) {
    return 'Modello non trovato. Scegline un altro nelle impostazioni.';
  }
  if (err instanceof Anthropic.RateLimitError || status === 429) {
    return 'Limite di richieste raggiunto. Riprova tra poco.';
  }
  if (status === 529 || /overloaded/i.test(err?.message || '')) {
    return 'I server di Anthropic sono sovraccarichi. Riprova tra poco.';
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return 'Impossibile raggiungere l\'API di Anthropic. Controlla la connessione.';
  }
  return err?.message || String(err);
}

class UltronAgent {
  constructor({ settings, tools }) {
    this.settings = settings;
    this.tools = tools;
    this.history = [];
    this.stream = null;
    this.busy = false;
    this.aborted = false;
  }

  client() {
    const apiKey = this.settings.getApiKey();
    if (!apiKey) return null;
    return new Anthropic({ apiKey, maxRetries: 2 });
  }

  reset() {
    this.stop();
    this.history = [];
    return { ok: true };
  }

  stop() {
    this.aborted = true;
    try { this.stream?.abort(); } catch { /* già chiuso */ }
    return { ok: true };
  }

  async testConnection() {
    const client = this.client();
    if (!client) return { ok: false, error: 'Nessuna chiave API impostata.' };
    const { model } = this.settings.get();
    try {
      const msg = await client.messages.create({
        model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Rispondi solo: ONLINE' }],
      });
      return { ok: true, model: msg.model };
    } catch (err) {
      return { ok: false, error: describeError(err) };
    }
  }

  /**
   * Invia un messaggio e gestisce il ciclo agente:
   * risposta in streaming → eventuali chiamate ai tool → nuova risposta, fino alla fine.
   */
  async send(text, cb) {
    if (this.busy) return { ok: false, error: 'Sto ancora elaborando la richiesta precedente.' };
    if (!text.trim()) return { ok: false, error: 'Messaggio vuoto.' };

    const client = this.client();
    if (!client) return { ok: false, error: 'NO_API_KEY' };

    const { model, maxTokens, userName } = this.settings.get();
    const checkpoint = this.history.length;
    this.busy = true;
    this.aborted = false;
    this.history.push({ role: 'user', content: text });

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        cb.onStatus({ state: 'thinking' });

        this.stream = client.messages.stream({
          model,
          max_tokens: maxTokens,
          system: systemPrompt(userName),
          messages: this.history,
          tools: this.tools.definitions(),
        });

        let speaking = false;
        this.stream.on('text', (delta) => {
          if (!speaking) { speaking = true; cb.onStatus({ state: 'speaking' }); }
          cb.onText(delta);
        });

        const message = await this.stream.finalMessage();
        this.stream = null;
        this.history.push({ role: 'assistant', content: cleanBlocks(message.content) });
        if (message.usage) cb.onUsage(message.usage);

        if (message.stop_reason !== 'tool_use') {
          cb.onStatus({ state: 'idle' });
          return { ok: true, stopReason: message.stop_reason };
        }

        // Esecuzione dei tool richiesti dal modello
        cb.onStatus({ state: 'working' });
        const results = [];
        for (const block of message.content) {
          if (block.type !== 'tool_use') continue;
          if (this.aborted) throw new Anthropic.APIUserAbortError();
          cb.onTool({ phase: 'start', id: block.id, name: block.name, input: block.input });
          const result = await this.tools.run(block.name, block.input);
          cb.onTool({ phase: 'end', id: block.id, name: block.name, ok: !result.isError });
          results.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: result.content,
            ...(result.isError ? { is_error: true } : {}),
          });
        }
        this.history.push({ role: 'user', content: results });
      }

      cb.onStatus({ state: 'idle' });
      return { ok: false, error: 'Troppi passaggi consecutivi con i moduli: interrotto per sicurezza.' };
    } catch (err) {
      // Se il turno non è andato a buon fine, la cronologia torna com'era prima.
      this.history.length = checkpoint;
      cb.onStatus({ state: 'idle' });
      if (this.aborted || err instanceof Anthropic.APIUserAbortError) {
        return { ok: false, aborted: true };
      }
      return { ok: false, error: describeError(err) };
    } finally {
      this.stream = null;
      this.busy = false;
    }
  }
}

module.exports = { UltronAgent };
