'use strict';

/**
 * Voce di Ultron.
 *
 * 1. il testo in arrivo viene diviso in frasi e ripulito dal markdown
 * 2. ogni frase è sintetizzata dal processo principale (voce di sistema o Piper)
 * 3. qui l'audio viene trasformato: tono più basso, strato un'ottava sotto,
 *    modulazione metallica, risonanza, riverbero
 * 4. le frasi vengono riprodotte in ordine, mentre il nucleo segue il volume
 */
(function () {
  const api = window.ultron;
  const DSP = window.UltronDSP;
  const SpeechText = window.UltronSpeechText;

  const MAX_PARALLEL = 2; // frasi sintetizzate in anticipo: su PC lenti di più le farebbe saltare
  const MAX_TTS_BOOST = 1.12; // quanto si può accelerare la voce di base senza "mangiare" le parole

  const PRESETS = {
    ultron: { pitch: 0.8, sub: 0.45, robot: 0.35, reverb: 0.3 },
    'ultron-intenso': { pitch: 0.72, sub: 0.65, robot: 0.55, reverb: 0.4 },
    neutro: { pitch: 1, sub: 0, robot: 0, reverb: 0.08 },
  };

  let cfg = null;
  let ctx = null;
  let graph = null;
  let queue = [];
  let gen = 0; // cambia a ogni stop: le frasi vecchie vengono scartate
  let playing = false;
  let current = null;
  let textBuf = '';
  let spokenSomething = false;
  let onError = () => {};
  let onLevel = () => {};
  let errorShown = false;

  function params() {
    if (!cfg) return PRESETS.ultron;
    if (cfg.preset && PRESETS[cfg.preset]) return PRESETS[cfg.preset];
    return { pitch: cfg.pitch, sub: cfg.sub, robot: cfg.robot, reverb: cfg.reverb };
  }

  // ------------------------------------------------------------ grafo audio
  /** Costruisce la catena di effetti su un contesto audio (reale o offline). */
  function buildGraph(c) {
    const input = c.createGain();

    // modulazione ad anello (timbro metallico): ramo secco + ramo modulato
    const dry = c.createGain();
    const ring = c.createGain();
    ring.gain.value = 0;
    const osc = c.createOscillator();
    osc.frequency.value = 42;
    const oscDepth = c.createGain();
    osc.connect(oscDepth).connect(ring.gain);
    osc.start();
    input.connect(dry);
    input.connect(ring);

    const sum = c.createGain();
    dry.connect(sum);
    ring.connect(sum);

    // risonanza a pettine (effetto "dentro un'armatura")
    const comb = c.createDelay(0.05);
    comb.delayTime.value = 0.0065;
    const combFb = c.createGain();
    const combOut = c.createGain();
    sum.connect(comb);
    comb.connect(combFb).connect(comb);
    comb.connect(combOut);

    // equalizzazione: bassi pieni, presenza, niente rimbombo
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 55;
    const low = c.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 170;
    low.gain.value = 5;
    const presence = c.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2800;
    presence.Q.value = 0.9;
    presence.gain.value = 2.5;
    sum.connect(hp);
    combOut.connect(hp);
    hp.connect(low).connect(presence);

    const shaper = c.createWaveShaper();
    shaper.oversample = '2x';
    presence.connect(shaper);

    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    shaper.connect(comp);

    const master = c.createGain();
    const verb = c.createConvolver();
    verb.buffer = DSP.impulse(c, 1.6, 3);
    const verbGain = c.createGain();
    comp.connect(master);
    comp.connect(verb).connect(verbGain).connect(master);

    const analyser = c.createAnalyser();
    analyser.fftSize = 1024;
    master.connect(analyser);
    analyser.connect(c.destination);

    const g = { input, dry, oscDepth, combFb, combOut, shaper, verbGain, master, analyser };
    applyParams(g);
    return g;
  }

  function ensureGraph() {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    if (!graph) graph = buildGraph(ctx);
    return graph;
  }

  function applyParams(g = graph) {
    if (!g) return;
    const p = params();
    g.dry.gain.value = 1 - p.robot * 0.55;
    g.oscDepth.gain.value = p.robot * 0.9;
    g.combFb.gain.value = p.robot * 0.45;
    g.combOut.gain.value = p.robot * 0.5;
    g.shaper.curve = DSP.softClipCurve(1 + p.robot * 3);
    g.verbGain.gain.value = p.reverb * 0.6;
    g.master.gain.value = cfg ? cfg.volume : 0.9;
  }

  // ------------------------------------------------------------ testo → frasi
  /** Le tabelle non si leggono ad alta voce: si rimanda allo schermo con una frase breve. */
  let tableAnnounced = false;
  function tablesToSpeech(t) {
    const out = [];
    for (const line of t.split('\n')) {
      const isTable = /^\s*\|/.test(line) || /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
      if (isTable) {
        if (!tableAnnounced) { out.push('Trovi i dettagli nella tabella a schermo.'); tableAnnounced = true; }
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
      out.push(line);
    }
    return out.join('\n');
  }

  function cleanForSpeech(t) {
    return tablesToSpeech(t)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/```[\s\S]*$/g, ' ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'il link')
      .replace(/^\s{0,3}#{1,6}\s*/gm, '')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/^\s*\d+[.)]\s+/gm, '')
      .replace(/[*_~>|]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Estrae dal buffer le frasi complete (tutte, se final). */
  function takeSentences(final) {
    const out = [];
    for (;;) {
      // non spezzare dentro un blocco di codice aperto
      const fences = (textBuf.match(/```/g) || []).length;
      const limit = fences % 2 ? textBuf.lastIndexOf('```') : textBuf.length;
      const region = textBuf.slice(0, limit);
      const min = spokenSomething ? 70 : 24; // la prima frase parte prima
      const re = /[.!?…:;](?=\s)|\n/g;
      let cut = -1;
      let m;
      while ((m = re.exec(region))) {
        if (m.index + 1 >= min) { cut = m.index + 1; break; }
      }
      if (cut === -1) break;
      out.push(textBuf.slice(0, cut));
      textBuf = textBuf.slice(cut);
      spokenSomething = true;
    }
    if (final && textBuf.trim()) {
      out.push(textBuf);
      textBuf = '';
    }
    return out.map(cleanForSpeech).filter((s) => /[\p{L}\p{N}]/u.test(s));
  }

  // ------------------------------------------------------------ sintesi
  async function render(text, c = null) {
    const p = params();
    const engine = cfg.engine;
    // Abbassare il tono rallenta la voce. Una parte si recupera chiedendo al TTS di
    // parlare un po' più veloce (poco: oltre, il TTS si "mangia" le sillabe),
    // il resto si recupera dopo, con un time-stretch che non cambia il tono.
    const boost = p.pitch < 0.999 ? Math.min(1 / p.pitch, MAX_TTS_BOOST) : 1;
    const res = await api.voice.synthesize(text, {
      engine,
      voice: cfg.systemVoice,
      speed: cfg.rate * boost,
      piperPath: cfg.piperPath,
      piperModel: cfg.piperModel,
    });
    if (!res.ok) throw new Error(res.error);
    const bytes = res.wav;
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    if (!c) { ensureGraph(); c = ctx; }
    const decoded = await c.decodeAudioData(ab);
    const sr = decoded.sampleRate;
    const x = decoded.getChannelData(0);

    let main = p.pitch < 0.999 ? DSP.resample(x, p.pitch) : Float32Array.from(x);
    const alpha = boost * p.pitch; // durata finale / durata dopo il cambio di tono
    if (alpha < 0.985) main = DSP.stretch(main, alpha, sr);
    if (p.sub > 0.01) {
      const sub = DSP.pitchShift(main, 0.5, sr);
      const g = p.sub * 0.85;
      for (let i = 0; i < main.length && i < sub.length; i += 1) main[i] += sub[i] * g;
    }
    DSP.normalize(main, 0.85);
    const tail = Math.floor(sr * 0.14); // piccola pausa naturale tra una frase e l'altra
    const out = c.createBuffer(1, main.length + tail, sr);
    out.copyToChannel(main, 0);
    return out;
  }

  /** Sintetizza con un nuovo tentativo: un errore occasionale non deve far saltare una frase. */
  async function renderWithRetry(text) {
    try {
      return await render(text);
    } catch (first) {
      await new Promise((r) => setTimeout(r, 300));
      try { return await render(text); } catch { throw first; }
    }
  }

  /** Avvia la sintesi delle prossime frasi, al massimo MAX_PARALLEL alla volta. */
  function pump() {
    let running = queue.filter((it) => it.state === 'rendering').length;
    for (const item of queue) {
      if (running >= MAX_PARALLEL) break;
      if (item.state !== 'pending') continue;
      item.state = 'rendering';
      running += 1;
      renderWithRetry(item.text)
        .then((b) => { item.buffer = b; })
        .catch((err) => { item.error = err; })
        .finally(() => { item.state = 'done'; item.resolve(); pump(); });
    }
  }

  function enqueue(text) {
    const spoken = SpeechText ? SpeechText.normalize(text, cfg.lexicon || '') : text;
    if (!spoken) return;
    const item = { text: spoken, gen, buffer: null, state: 'pending' };
    item.done = new Promise((r) => { item.resolve = r; });
    if (cfg.engine === 'browser') { item.state = 'done'; item.resolve(); }
    queue.push(item);
    pump();
    if (!playing) playLoop();
  }

  async function playLoop() {
    playing = true;
    while (queue.length) {
      const item = queue[0];
      await item.done;
      queue.shift();
      pump();
      if (item.gen !== gen) continue;
      if (item.error) {
        // meglio una frase senza effetti che una frase saltata
        if (!errorShown) { errorShown = true; onError(item.error.message); }
        await playBrowser(item.text, item.gen);
        continue;
      }
      if (cfg.engine === 'browser') await playBrowser(item.text, item.gen);
      else await playBuffer(item.buffer, item.gen);
    }
    playing = false;
  }

  function playBuffer(buffer, myGen) {
    return new Promise((resolve) => {
      if (myGen !== gen) return resolve();
      ensureGraph();
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(graph.input);
      current = src;
      src.onended = () => { current = null; resolve(); };
      src.start();
      meter();
    });
  }

  // ripiego: sintesi del browser (senza effetti, perché non passa da Web Audio)
  function playBrowser(text, myGen) {
    return new Promise((resolve) => {
      if (myGen !== gen || !window.speechSynthesis) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'it-IT';
      u.pitch = Math.max(0, (params().pitch - 0.5) * 1.4);
      u.rate = cfg.rate;
      u.volume = cfg.volume;
      const it = speechSynthesis.getVoices().find((v) => v.lang?.startsWith('it'));
      if (it) u.voice = it;
      u.onboundary = () => onLevel(0.8);
      u.onend = resolve;
      u.onerror = resolve;
      speechSynthesis.speak(u);
    });
  }

  let metering = false;
  function meter() {
    if (metering || !graph) return;
    metering = true;
    const data = new Float32Array(graph.analyser.fftSize);
    const tick = () => {
      if (!current) { metering = false; onLevel(0); return; }
      graph.analyser.getFloatTimeDomainData(data);
      let s = 0;
      for (let i = 0; i < data.length; i += 1) s += data[i] * data[i];
      onLevel(Math.min(1, Math.sqrt(s / data.length) * 4));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function encodeWav(buffer) {
    const ch = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const data = new DataView(new ArrayBuffer(44 + ch.length * 2));
    const str = (o, t) => { for (let i = 0; i < t.length; i += 1) data.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); data.setUint32(4, 36 + ch.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
    data.setUint32(24, sr, true); data.setUint32(28, sr * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
    str(36, 'data'); data.setUint32(40, ch.length * 2, true);
    for (let i = 0; i < ch.length; i += 1) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, ch[i])) * 0x7fff, true);
    return new Uint8Array(data.buffer);
  }

  /** Genera la frase con tutti gli effetti senza riprodurla (WAV). Utile per test e per salvare campioni. */
  async function renderOffline(text) {
    const probe = new OfflineAudioContext(1, 1, 44100);
    const clean = cleanForSpeech(text);
    const voiced = await render(SpeechText ? SpeechText.normalize(clean, cfg.lexicon || '') : clean, probe);
    const sr = voiced.sampleRate;
    const off = new OfflineAudioContext(1, voiced.length + Math.floor(sr * 1.7), sr);
    const g = buildGraph(off);
    const src = off.createBufferSource();
    src.buffer = voiced;
    src.connect(g.input);
    src.start();
    const rendered = await off.startRendering();
    return { wav: encodeWav(rendered), dryWav: encodeWav(voiced), seconds: rendered.duration };
  }

  // ------------------------------------------------------------ API pubblica
  window.UltronVoice = {
    PRESETS,
    configure(voiceSettings) {
      cfg = { ...voiceSettings };
      applyParams();
    },
    get enabled() { return Boolean(cfg?.enabled); },
    onError(fn) { onError = fn; },
    onLevel(fn) { onLevel = fn; },
    /** Inizio di una nuova risposta. */
    begin() {
      textBuf = '';
      tableAnnounced = false;
      spokenSomething = false;
      errorShown = false;
      if (cfg?.enabled) ensureGraph();
    },
    feed(delta) {
      if (!cfg?.enabled) return;
      textBuf += delta;
      for (const s of takeSentences(false)) enqueue(s);
    },
    end() {
      if (!cfg?.enabled) { textBuf = ''; return; }
      for (const s of takeSentences(true)) enqueue(s);
    },
    /** Pronuncia subito una frase (es. prova voce). */
    say(text) {
      if (!cfg) return;
      errorShown = false;
      ensureGraph();
      enqueue(cleanForSpeech(text));
    },
    stop() {
      gen += 1;
      queue = [];
      textBuf = '';
      try { current?.stop(); } catch { /* già fermo */ }
      current = null;
      if (window.speechSynthesis) speechSynthesis.cancel();
      api.voice.stop();
    },
    get speaking() { return playing || queue.length > 0; },
    renderOffline,
    _cleanForSpeech: cleanForSpeech,
  };
})();
