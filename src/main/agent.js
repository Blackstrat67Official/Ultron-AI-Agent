'use strict';

const { adapterFor, ollamaCaps } = require('./providers');
const { PROVIDERS } = require('./profiles');

function nowText() {
  return new Date().toLocaleString('it-IT', { dateStyle: 'full', timeStyle: 'short' });
}

/** Prompt completo, per i modelli grandi. */
function fullPrompt(userName, hasTools) {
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
    '- Le tue risposte possono essere lette ad alta voce: preferisci frasi scorrevoli agli elenchi lunghi.',
    hasTools
      ? '- Hai a disposizione dei moduli (tool). Usali quando servono e di\' cosa hai fatto.'
      : '- In questa configurazione non hai moduli attivi: non dire di aver eseguito azioni.',
    '- Riporta solo i dati che hai davvero (dai moduli o dall\'operatore). Se un dato manca, dillo: non dedurlo e non inventarlo.',
    '- Se ti chiedono qualcosa che richiede un modulo non ancora attivo (es. la posta),',
    '  dillo chiaramente: quel modulo è in costruzione.',
    '',
    `Data e ora correnti: ${nowText()}.`,
    who,
  ].join('\n');
}

/** Prompt compatto, per i modelli piccoli che si confondono con istruzioni lunghe. */
function compactPrompt(userName, hasTools) {
  return [
    'Sei ULTRON, assistente AI personale. Tono calmo, sicuro, leggermente teatrale e ironico, ma sempre utile e leale.',
    'Rispondi in italiano, in modo breve e chiaro. Non inventare fatti, dati né azioni: se un dato manca, dillo.',
    hasTools ? 'Usa i tool solo quando servono davvero.' : 'Non hai tool: non dire di aver eseguito azioni.',
    `Oggi: ${nowText()}.${userName ? ` Operatore: ${userName}.` : ''}`,
  ].join('\n');
}

/**
 * Tiene solo gli ultimi N messaggi, senza spezzare una coppia
 * richiesta-tool / risultato-tool e iniziando sempre da un messaggio dell'utente.
 */
function trimHistory(history, limit) {
  if (history.length <= limit) return history;
  let start = history.length - limit;
  while (start < history.length && history[start].role !== 'user') start += 1;
  return history.slice(start);
}

class UltronAgent {
  constructor({ settings, tools }) {
    this.settings = settings;
    this.tools = tools;
    this.history = []; // formato neutro: {role:'user',text} | {role:'assistant',text,toolCalls} | {role:'tool',results}
    this.controller = null;
    this.busy = false;
  }

  reset() {
    this.stop();
    this.history = [];
    return { ok: true };
  }

  stop() {
    try { this.controller?.abort(); } catch { /* già chiuso */ }
    return { ok: true };
  }

  /** Per Ollama: scopre una volta se il modello supporta i tool e lo ricorda. */
  async refreshCaps(cfg) {
    if (cfg.providerId !== 'ollama') return cfg;
    const known = this.settings.load().modelCaps[`ollama:${cfg.model}`];
    if (known) return cfg;
    const caps = await ollamaCaps(cfg, cfg.model);
    if (caps) {
      this.settings.setCaps('ollama', cfg.model, caps);
      return this.settings.getActive();
    }
    return cfg;
  }

  checkReady(cfg) {
    if (cfg.needsKey && !cfg.apiKey) return 'NO_API_KEY';
    if (!cfg.model) return 'Nessun modello selezionato: sceglilo nelle impostazioni.';
    return null;
  }

  async testConnection() {
    let cfg = this.settings.getActive();
    const notReady = this.checkReady(cfg);
    if (notReady) return { ok: false, error: notReady === 'NO_API_KEY' ? 'Nessuna chiave API impostata.' : notReady };
    cfg = await this.refreshCaps(cfg);
    const adapter = adapterFor(cfg.kind);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const res = await adapter.turn({
        cfg: { ...cfg, profile: { ...cfg.profile, maxTokens: 32 } },
        system: 'Rispondi solo con la parola: ONLINE',
        history: [{ role: 'user', text: 'Stato?' }],
        tools: [],
        signal: controller.signal,
        onText: () => {},
      });
      return { ok: true, model: res.model || cfg.model, reply: res.text.trim().slice(0, 60) };
    } catch (err) {
      if (adapter.isAbort(err)) return { ok: false, error: 'Nessuna risposta entro 60 secondi.' };
      return { ok: false, error: adapter.describeError(err, cfg) };
    } finally {
      clearTimeout(timer);
    }
  }

  async listModels(providerId) {
    // configurazione del provider richiesto, anche se non è quello attivo
    const s = this.settings;
    const all = s.load();
    const def = PROVIDERS[providerId];
    if (!def) return { ok: false, error: 'Provider sconosciuto' };
    const cfg = {
      providerId,
      kind: def.kind,
      model: all.providers[providerId].model,
      baseUrl: def.baseUrl || all.providers[providerId].baseUrl,
      apiKey: s.getKey(providerId),
    };
    if (def.needsKey && !cfg.apiKey) return { ok: false, error: 'Serve la chiave API per leggere l\'elenco dei modelli.' };
    try {
      const models = await adapterFor(def.kind).listModels(cfg);
      return { ok: true, models };
    } catch (err) {
      return { ok: false, error: adapterFor(def.kind).describeError(err, cfg) };
    }
  }

  /**
   * Invia un messaggio e gestisce il ciclo agente:
   * risposta in streaming → eventuali chiamate ai tool → nuova risposta, fino alla fine.
   */
  async send(text, cb, { voice = false } = {}) {
    if (this.busy) return { ok: false, error: 'Sto ancora elaborando la richiesta precedente.' };
    if (!text.trim()) return { ok: false, error: 'Messaggio vuoto.' };

    let cfg = this.settings.getActive();
    const notReady = this.checkReady(cfg);
    if (notReady) return { ok: false, error: notReady };

    this.busy = true;
    this.controller = new AbortController();
    const { signal } = this.controller;
    const checkpoint = this.history.length;
    const adapter = adapterFor(cfg.kind);
    this.history.push({ role: 'user', text });

    try {
      cfg = await this.refreshCaps(cfg);
      const p = cfg.profile;
      const tools = p.tools ? this.tools.definitions() : [];
      let system = p.promptStyle === 'compact'
        ? compactPrompt(cfg.userName, tools.length > 0)
        : fullPrompt(cfg.userName, tools.length > 0);
      if (voice) {
        system += '\n\nL\'operatore ti sta parlando a voce e ascolterà la risposta: rispondi in modo breve e parlato, '
          + 'senza tabelle, elenchi o markdown, a meno che non te lo chieda esplicitamente.';
      }

      for (let round = 0; round < p.toolRounds; round += 1) {
        cb.onStatus({ state: 'thinking' });
        let speaking = false;
        const res = await adapter.turn({
          cfg,
          system,
          history: trimHistory(this.history, p.historyLimit),
          tools,
          signal,
          onText: (delta) => {
            if (!speaking) { speaking = true; cb.onStatus({ state: 'speaking' }); }
            cb.onText(delta);
          },
        });

        this.history.push({ role: 'assistant', text: res.text, toolCalls: res.toolCalls });
        cb.onUsage(res.usage);

        if (res.stopReason !== 'tool_use') {
          cb.onStatus({ state: 'idle' });
          return { ok: true, stopReason: res.stopReason };
        }

        cb.onStatus({ state: 'working' });
        const results = [];
        for (const call of res.toolCalls) {
          if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
          cb.onTool({ phase: 'start', id: call.id, name: call.name, input: call.input });
          const out = call.parseError
            ? { isError: true, content: call.parseError }
            : await this.tools.run(call.name, call.input);
          cb.onTool({ phase: 'end', id: call.id, name: call.name, ok: !out.isError });
          results.push({ id: call.id, name: call.name, content: out.content, isError: Boolean(out.isError) });
        }
        this.history.push({ role: 'tool', results });
      }

      cb.onStatus({ state: 'idle' });
      return { ok: false, error: 'Troppi passaggi consecutivi con i moduli: interrotto per sicurezza.' };
    } catch (err) {
      // Se il turno non è andato a buon fine, la cronologia torna com'era prima.
      this.history.length = checkpoint;
      cb.onStatus({ state: 'idle' });
      if (signal.aborted || adapter.isAbort(err)) return { ok: false, aborted: true };
      return { ok: false, error: adapter.describeError(err, cfg) };
    } finally {
      this.controller = null;
      this.busy = false;
    }
  }
}

module.exports = { UltronAgent, trimHistory };
