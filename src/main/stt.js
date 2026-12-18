'use strict';

/**
 * Trascrizione vocale (speech-to-text) per la modalità conversazione.
 *
 * Usa l'endpoint /audio/transcriptions compatibile OpenAI:
 *  - Groq (Whisper large v3 / turbo): gratis con limiti, molto preciso in italiano
 *  - qualsiasi server compatibile (es. un faster-whisper locale)
 */

// Frasi che Whisper "inventa" quando sente solo rumore o silenzio.
const HALLUCINATIONS = [
  /sottotitoli( creati)? (dalla comunità|a cura di)/i,
  /amara\.org/i,
  /qtss/i,
  /grazie (a tutti )?per (la visione|l'attenzione|aver guardato)/i,
  /iscriviti al canale/i,
  /^\W*(musica|applausi)\W*$/i,
  /^\W*thank(s| you)( for watching)?\W*$/i,
  /^\W*\[.*\]\W*$/,
];

function isHallucination(text) {
  const t = text.trim();
  if (t.length < 2) return true;
  return HALLUCINATIONS.some((re) => re.test(t));
}

/**
 * @param {Uint8Array} wav audio WAV mono 16 kHz
 * @param {{baseUrl:string, apiKey?:string, model:string, language:string, engine:string}} cfg
 */
async function transcribe(wav, cfg) {
  if (cfg.engine === 'groq' && !cfg.apiKey) {
    return { ok: false, error: 'NO_STT_KEY' };
  }
  if (!cfg.baseUrl) return { ok: false, error: 'Indirizzo del server di trascrizione mancante.' };

  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'voce.wav');
  form.append('model', cfg.model);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (cfg.language && cfg.language !== 'auto') form.append('language', cfg.language);
  // il contesto aiuta Whisper a scrivere bene nomi e termini
  form.append('prompt', 'Conversazione con Ultron, assistente AI personale.');

  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
  const headers = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(45_000) });
  } catch (err) {
    return { ok: false, error: `Servizio di trascrizione non raggiungibile (${err?.cause?.code || err?.name || 'rete'}).` };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) return { ok: false, error: 'Chiave non valida per la trascrizione.' };
    if (res.status === 429) return { ok: false, error: 'Limite gratuito di trascrizione raggiunto: aspetta qualche minuto.' };
    return { ok: false, error: `Trascrizione non riuscita (${res.status}) ${body.slice(0, 200)}` };
  }
  const data = await res.json().catch(() => ({}));
  const text = String(data.text || '').trim();
  if (isHallucination(text)) return { ok: true, text: '', ignored: text };
  return { ok: true, text };
}

module.exports = { transcribe, isHallucination };
