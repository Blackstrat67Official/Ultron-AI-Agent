'use strict';

const memory = require('../memory');

const fmtDate = (ts) => new Date(ts * 1000).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });

const mod = {
  id: 'memory',
  name: 'Memoria',
  description: 'Ricordi a lungo termine: salva, cerca e dimentica',
  get status() { return memory.available ? 'online' : 'planned'; },
  tools: [
    {
      definition: {
        name: 'memory_save',
        description:
          'Salva un ricordo a lungo termine che sopravvive ai riavvii. Usalo per fatti sull\'operatore, preferenze, '
          + 'decisioni, scadenze, cose che ti chiede esplicitamente di ricordare o procedure utili. '
          + 'Non salvare chiacchiere banali né cose già presenti nella tua memoria. '
          + 'Scrivi il ricordo come una frase autonoma e chiara (es. "L\'operatore preferisce risposte brevi al mattino").',
        input_schema: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'Il ricordo, in una frase autonoma.' },
            kind: {
              type: 'string',
              enum: ['semantic', 'episodic', 'procedural', 'reflection'],
              description: 'semantic = fatto o preferenza; episodic = evento accaduto; procedural = come si fa qualcosa; reflection = una tua intuizione.',
            },
            importance: { type: 'number', description: 'Quanto è importante, da 0 a 1 (0.5 normale, 0.9 molto importante).' },
            valence: { type: 'number', description: 'Tono emotivo da -1 (negativo) a 1 (positivo). 0 se neutro.' },
            tags: { type: 'array', items: { type: 'string' }, description: 'Parole chiave brevi.' },
          },
          required: ['content'],
        },
      },
      run: async (input) => {
        const m = await memory.save(input);
        return { salvato: true, id: m.id.slice(0, 8), tipo: m.kind, importanza: m.importance };
      },
    },
    {
      definition: {
        name: 'memory_search',
        description:
          'Cerca nei tuoi ricordi a lungo termine. Usalo quando l\'operatore ti chiede di qualcosa detto o fatto in passato '
          + 'e non lo trovi già nella memoria del prompt.',
        input_schema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Cosa cercare, con parole chiave.' },
            limit: { type: 'number', description: 'Quanti ricordi al massimo (predefinito 6).' },
          },
          required: ['query'],
        },
      },
      run: async ({ query, limit }) => {
        const hits = await memory.search(query, { k: Math.min(15, Math.max(1, Number(limit) || 6)) });
        if (!hits.length) return 'Nessun ricordo pertinente.';
        return hits.map((h) => ({ id: h.id.slice(0, 8), data: fmtDate(h.createdAt), tipo: h.kind, ricordo: h.content, pertinenza: h.score }));
      },
    },
    {
      definition: {
        name: 'memory_forget',
        description:
          'Cancella un ricordo dato il suo id (ottenuto con memory_search). Usalo SOLO quando l\'operatore chiede '
          + 'esplicitamente di dimenticare qualcosa. Identità e direttive non si possono cancellare.',
        input_schema: {
          type: 'object',
          properties: { id: { type: 'string', description: 'Id (o i primi 8 caratteri) del ricordo da cancellare.' } },
          required: ['id'],
        },
      },
      run: async ({ id }) => {
        const n = await memory.forget(id);
        return n ? 'Ricordo cancellato.' : 'Nessun ricordo con questo id.';
      },
    },
  ],
};

module.exports = mod;
