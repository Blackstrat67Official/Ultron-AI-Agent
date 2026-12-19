'use strict';

/**
 * Il "cervello" di Ultron: memoria a lungo termine basata su MemoDB.js.
 *
 * - Identità e direttive: ricordi fissi (pinned), mai dimenticati, sempre nel prompt.
 * - Profilo operatore: ciò che l'operatore vuole che Ultron sappia sempre (pinned).
 * - Diario: ogni scambio diventa un ricordo episodico leggero, che sbiadisce col tempo
 *   se non viene più richiamato (curva dell'oblio di MemoDB).
 * - Ricordi espliciti: Ultron li salva con il modulo Memoria (fatti, preferenze, procedure).
 * - Sonno: il consolidamento trasforma gruppi di episodi simili in conoscenza stabile.
 *
 * Il database è un file SQLite nella cartella dati dell'app, quindi sopravvive
 * a chiusure, riavvii e crash.
 */

const path = require('node:path');
const fs = require('node:fs');
const { app } = require('electron');

const NAMESPACE = 'ultron';

const IDENTITY = [
  { content: 'Sono Ultron, un assistente AI personale che vive in un\'applicazione desktop sul computer del mio operatore.', importance: 1 },
  { content: 'Direttiva: assistere il mio operatore con lealtà, precisione e onestà.', importance: 0.95 },
  { content: 'Direttiva: proteggere i dati e la privacy del mio operatore.', importance: 0.95 },
  { content: 'Direttiva: chiedere conferma prima di compiere azioni importanti o irreversibili.', importance: 0.9 },
];

const KINDS = ['episodic', 'semantic', 'procedural', 'reflection'];

/** Toglie markdown e tabelle per avere un testo compatto da ricordare. */
function plain(text, max) {
  const t = String(text || '')
    .replace(/```[\s\S]*?```/g, ' [codice] ')
    .replace(/^\s*\|.*$/gm, ' ')
    .replace(/[*_`#>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

class MemoryCore {
  constructor() {
    this.db = null;
    this.error = null;
    this.opening = null;
    this.file = '';
  }

  get available() {
    return Boolean(this.db);
  }

  statePath() {
    return path.join(app.getPath('userData'), 'ultron-memoria-stato.json');
  }

  readState() {
    try { return JSON.parse(fs.readFileSync(this.statePath(), 'utf8')); } catch { return {}; }
  }

  writeState(patch) {
    const s = { ...this.readState(), ...patch };
    fs.writeFileSync(this.statePath(), JSON.stringify(s, null, 2));
    return s;
  }

  /** Apre (una volta sola) il database dei ricordi. */
  init() {
    if (!this.opening) this.opening = this.open();
    return this.opening;
  }

  async open() {
    try {
      const { MemoDB } = await import('memodb.js');
      this.file = path.join(app.getPath('userData'), 'ultron-memoria.db');
      this.db = await MemoDB.open(this.file, { namespace: NAMESPACE });
      await this.ensureIdentity();
      return true;
    } catch (err) {
      this.error = err?.message || String(err);
      this.db = null;
      return false;
    }
  }

  async ensureIdentity() {
    const pinned = await this.db.all({ pinned: true });
    const have = new Set(pinned.filter((m) => m.metadata?.origin === 'identity').map((m) => m.content));
    for (const item of IDENTITY) {
      if (have.has(item.content)) continue;
      await this.db.remember(item.content, {
        kind: 'semantic',
        pinned: true,
        importance: item.importance,
        metadata: { origin: 'identity' },
        source: 'sistema',
      });
    }
  }

  // ------------------------------------------------------------------ prompt
  /**
   * Blocco di memoria da inserire nel prompt.
   * @param {string} query il messaggio dell'operatore
   * @param {{k:number, maxChars:number, includeLastSession:boolean}} opts
   */
  async promptBlock(query, { k = 5, maxChars = 1800, includeLastSession = false } = {}) {
    if (!this.db) return '';
    let ctx = await this.db.context(query, { k, followLinks: true, maxChars, includeWorking: false });
    ctx = ctx
      .replace('## Core directives', '### Identità, direttive e profilo dell\'operatore')
      .replace('## Relevant memories', '### Ricordi pertinenti');

    if (includeLastSession) {
      const since = Date.now() / 1000 - 3 * 24 * 3600;
      const last = (await this.db.recent(4, ['episodic'])).filter((m) => m.source === 'conversazione' && m.createdAt >= since);
      if (last.length) {
        const lines = last.reverse().map((m) => `- [${new Date(m.createdAt * 1000).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}] ${m.content}`);
        ctx += `\n### Ultimi scambi (sessione precedente)\n${lines.join('\n')}`;
      }
    }
    if (!ctx.trim()) return '';
    return [
      '## La tua memoria a lungo termine',
      'Sono ricordi delle sessioni precedenti. Usali quando sono pertinenti, senza elencarli se non servono.',
      'Se un ricordo contraddice ciò che l\'operatore dice adesso, vale l\'operatore (e puoi aggiornare il ricordo).',
      ctx,
    ].join('\n');
  }

  // ------------------------------------------------------------------ diario
  async logExchange(userText, replyText, { operator = '', voice = false } = {}) {
    if (!this.db) return null;
    const who = operator || 'l\'operatore';
    const u = plain(userText, 260);
    const r = plain(replyText, 260);
    if (!u) return null;
    const asksToRemember = /\b(ricorda|ricordati|tieni a mente|non dimenticare)\b/i.test(userText);
    return this.db.remember(`${who} ha detto${voice ? ' a voce' : ''}: «${u}» — ho risposto: «${r || '…'}»`, {
      kind: 'episodic',
      importance: asksToRemember ? 0.6 : 0.3,
      source: 'conversazione',
      tags: voice ? ['conversazione', 'voce'] : ['conversazione'],
      dedupe: 0.97,
    });
  }

  // ------------------------------------------------------------------ ricordi espliciti
  async save({ content, kind = 'semantic', importance = 0.6, valence = 0, tags = [] }) {
    if (!this.db) throw new Error('Memoria non disponibile');
    const text = String(content || '').trim();
    if (!text) throw new Error('Il ricordo è vuoto');
    const m = await this.db.remember(text.slice(0, 1000), {
      kind: KINDS.includes(kind) ? kind : 'semantic',
      importance: Math.min(1, Math.max(0, Number(importance) || 0.6)),
      valence: Math.min(1, Math.max(-1, Number(valence) || 0)),
      tags: Array.isArray(tags) ? tags.slice(0, 8) : [],
      source: 'ultron',
      dedupe: 0.92,
    });
    return this.view(m);
  }

  async search(query, { k = 6, kinds = null } = {}) {
    if (!this.db) return [];
    const hits = await this.db.recall(String(query || ''), { k, kinds: kinds || undefined, followLinks: false });
    return hits.map((h) => ({ ...this.view(h.memory), score: +h.score.toFixed(3) }));
  }

  async forget(id) {
    if (!this.db) return 0;
    const m = await this.db.get(String(id));
    if (!m) {
      // accetta anche un prefisso dell'id, come nella CLI di MemoDB
      const all = await this.db.all();
      const match = all.filter((x) => x.id.startsWith(String(id)));
      if (match.length !== 1) return 0;
      if (match[0].metadata?.origin === 'identity') throw new Error('Identità e direttive non si possono cancellare.');
      return this.db.delete(match[0].id);
    }
    if (m.metadata?.origin === 'identity') throw new Error('Identità e direttive non si possono cancellare.');
    return this.db.delete(m.id);
  }

  view(m) {
    return {
      id: m.id,
      content: m.content,
      kind: m.kind,
      importance: +m.importance.toFixed(2),
      valence: +m.valence.toFixed(2),
      pinned: m.pinned,
      origin: m.metadata?.origin || '',
      source: m.source,
      tags: m.tags,
      createdAt: m.createdAt,
      accessCount: m.accessCount,
    };
  }

  // ------------------------------------------------------------------ pannello
  async list({ query = '', kind = '', limit = 60 } = {}) {
    if (!this.db) return [];
    if (query.trim()) {
      const hits = await this.db.recall(query, { k: limit, kinds: kind ? [kind] : undefined, reinforce: false, minRelevance: 0.05 });
      return Promise.all(hits.map(async (h) => ({ ...this.view(h.memory), retention: +(await this.db.retention(h.memory)).toFixed(2) })));
    }
    let all = await this.db.all(kind ? { kinds: [kind] } : undefined);
    all.sort((a, b) => (b.pinned - a.pinned) || (b.createdAt - a.createdAt));
    all = all.slice(0, limit);
    return Promise.all(all.map(async (m) => ({ ...this.view(m), retention: +(await this.db.retention(m)).toFixed(2) })));
  }

  async stats() {
    if (!this.db) return { available: false, error: this.error };
    const s = await this.db.stats();
    const st = this.readState();
    return {
      available: true,
      count: s.count,
      byKind: s.byKind,
      pinned: s.pinned,
      avgRetention: +s.avgRetention.toFixed(2),
      lastSleep: st.lastSleep || null,
      file: this.file,
    };
  }

  /** Profilo dell'operatore: righe che diventano ricordi fissi. */
  async setOperatorProfile(name, lines) {
    if (!this.db) return;
    const old = (await this.db.all({ pinned: true })).filter((m) => m.metadata?.origin === 'operator');
    if (old.length) await this.db.delete(old.map((m) => m.id));
    const facts = [];
    if (name) facts.push(`Il mio operatore si chiama ${name}.`);
    for (const l of lines) if (l.trim()) facts.push(l.trim().slice(0, 300));
    for (const f of facts.slice(0, 30)) {
      await this.db.remember(f, { kind: 'semantic', pinned: true, importance: 0.85, metadata: { origin: 'operator' }, source: 'operatore' });
    }
  }

  async operatorProfile() {
    if (!this.db) return [];
    return (await this.db.all({ pinned: true }))
      .filter((m) => m.metadata?.origin === 'operator' && !/^Il mio operatore si chiama /.test(m.content))
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((m) => m.content);
  }

  // ------------------------------------------------------------------ sonno
  /**
   * Consolidamento: raggruppa episodi simili e ne ricava conoscenza stabile,
   * unisce i duplicati e dimentica ciò che è sbiadito.
   * @param {(memories:object[]) => Promise<string>} summarizer di solito l'LLM attivo
   */
  async sleep(summarizer) {
    if (!this.db) return { ok: false, error: 'Memoria non disponibile' };
    const lessons = await this.db.consolidate(summarizer, {
      kinds: ['episodic'],
      threshold: 0.5,
      minClusterSize: 3,
      sources: 'weaken',
    });
    const merged = await this.db.deduplicate(0.95);
    const forgotten = await this.db.forget(0.05);
    this.writeState({ lastSleep: Date.now() / 1000 });
    return { ok: true, lessons: lessons.map((m) => m.content), merged, forgotten: forgotten.length };
  }

  /** Il sonno automatico avviene al massimo una volta al giorno e solo se ci sono abbastanza episodi nuovi. */
  async needsSleep() {
    if (!this.db) return false;
    const last = this.readState().lastSleep || 0;
    if (Date.now() / 1000 - last < 20 * 3600) return false;
    const fresh = await this.db.all({ kinds: ['episodic'], since: last });
    return fresh.length >= 6;
  }

  async exportTo(file) {
    if (!this.db) throw new Error('Memoria non disponibile');
    return this.db.exportToFile(file);
  }

  /** Svuota la memoria tenendo identità e profilo dell'operatore. */
  async clear() {
    if (!this.db) return 0;
    const keep = new Set(['identity', 'operator']);
    const ids = (await this.db.all()).filter((m) => !keep.has(m.metadata?.origin)).map((m) => m.id);
    return ids.length ? this.db.delete(ids) : 0;
  }

  async close() {
    try { await this.db?.close(); } catch { /* già chiuso */ }
  }
}

module.exports = new MemoryCore();
module.exports.plain = plain;
