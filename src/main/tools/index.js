'use strict';

/**
 * Registro dei moduli di Ultron.
 *
 * Ogni modulo raggruppa uno o più tool che il modello può chiamare.
 * Per aggiungere una nuova funzione (es. la posta) basta creare un file in
 * questa cartella che esporta un oggetto modulo e aggiungerlo a MODULES.
 *
 * Forma di un modulo:
 * {
 *   id: 'mail',
 *   name: 'Comunicazioni',
 *   description: 'Lettura e gestione della posta',
 *   status: 'online' | 'planned',
 *   tools: [
 *     {
 *       definition: { name, description, input_schema },   // schema Anthropic tool-use
 *       run: async (input) => string | object,              // risultato restituito al modello
 *     },
 *   ],
 * }
 */

const MODULES = [
  require('./core'),
  require('./memory'),
  require('./mail'),
  require('./calendar'),
  require('./files'),
];

function activeTools() {
  return MODULES.filter((m) => m.status === 'online').flatMap((m) => m.tools || []);
}

function definitions() {
  return activeTools().map((t) => t.definition);
}

async function run(name, input) {
  const tool = activeTools().find((t) => t.definition.name === name);
  if (!tool) return { isError: true, content: `Tool sconosciuto o non attivo: ${name}` };
  try {
    const out = await tool.run(input || {});
    return { content: typeof out === 'string' ? out : JSON.stringify(out, null, 2) };
  } catch (err) {
    return { isError: true, content: `Errore nel tool ${name}: ${err?.message || err}` };
  }
}

function listModules() {
  return MODULES.map((m) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    status: m.status,
    tools: (m.tools || []).map((t) => t.definition.name),
  }));
}

module.exports = { definitions, run, listModules };
