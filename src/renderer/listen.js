'use strict';

/**
 * Le "orecchie" di Ultron: microfono, rilevamento automatico della voce e trascrizione.
 *
 * Stati: off → listening (in attesa) → hearing (stai parlando) → transcribing → listening …
 * Con pause() smette di ascoltare (es. mentre Ultron pensa o parla) e con resume() riprende.
 */
(function () {
  const api = window.ultron;

  let cfg = null;
  let ctx = null;
  let stream = null;
  let source = null;
  let node = null;
  let state = 'off';
  let paused = false;
  let generation = 0;

  // rilevamento della voce
  let noise = 0.006; // stima del rumore di fondo
  let speechMs = 0;
  let silenceMs = 0;
  let recMs = 0;
  let recording = false;
  let chunks = [];
  let preroll = [];
  let prerollMs = 0;

  const handlers = { onState() {}, onLevel() {}, onText() {}, onError() {}, onSpeechStart() {} };

  function setState(s) {
    if (state === s) return;
    state = s;
    handlers.onState(s);
  }

  function thresholds() {
    const sens = cfg ? cfg.sensitivity : 0.5;
    const factor = 1.8 + (1 - sens) * 3.2; // quante volte sopra il rumore di fondo
    const floor = 0.003 + (1 - sens) * 0.02; // soglia minima assoluta
    return Math.max(floor, noise * factor);
  }

  function onFrame(buf) {
    const sr = ctx.sampleRate;
    const ms = (buf.length / sr) * 1000;
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    handlers.onLevel(Math.min(1, rms * 9));

    if (paused || state === 'transcribing' || state === 'off') {
      if (!recording) noise = noise * 0.98 + Math.min(rms, 0.05) * 0.02;
      return;
    }
    const thr = thresholds();

    if (!recording) {
      preroll.push(buf);
      prerollMs += ms;
      while (prerollMs > 400 && preroll.length > 1) { prerollMs -= (preroll.shift().length / sr) * 1000; }
      if (rms > thr) {
        speechMs += ms;
        if (speechMs >= 120) {
          recording = true;
          chunks = preroll.slice();
          recMs = prerollMs;
          silenceMs = 0;
          preroll = [];
          prerollMs = 0;
          setState('hearing');
          handlers.onSpeechStart();
        }
      } else {
        speechMs = 0;
        noise = noise * 0.95 + Math.min(rms, 0.05) * 0.05;
      }
      return;
    }

    chunks.push(buf);
    recMs += ms;
    if (rms < thr * 0.75) silenceMs += ms;
    else silenceMs = 0;
    if (silenceMs >= (cfg?.silenceMs || 1100) || recMs >= 30_000) finish();
  }

  function resample(data, from, to) {
    if (from === to) return data;
    const ratio = from / to;
    const out = new Float32Array(Math.floor(data.length / ratio));
    for (let i = 0; i < out.length; i += 1) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const f = pos - j;
      out[i] = (data[j] || 0) * (1 - f) + (data[j + 1] || 0) * f;
    }
    return out;
  }

  function toWav16k(parts, sr) {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const p of parts) { all.set(p, o); o += p.length; }
    const pcm = resample(all, sr, 16000);
    const dv = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (off, t) => { for (let i = 0; i < t.length; i += 1) dv.setUint8(off + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i += 1) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return new Uint8Array(dv.buffer);
  }

  async function finish() {
    recording = false;
    const parts = chunks;
    const spoken = recMs - silenceMs;
    chunks = [];
    speechMs = 0;
    silenceMs = 0;
    recMs = 0;
    if (spoken < 450) { setState(paused ? 'paused' : 'listening'); return; } // solo un rumore

    const myGen = generation;
    setState('transcribing');
    const wav = toWav16k(parts, ctx.sampleRate);
    let res;
    try {
      res = await api.listen.transcribe(wav);
    } catch (err) {
      res = { ok: false, error: err?.message || String(err) };
    }
    if (myGen !== generation || state === 'off') return;
    setState(paused ? 'paused' : 'listening');
    if (!res.ok) handlers.onError(res.error);
    else if (res.text) handlers.onText(res.text);
  }

  async function start(config) {
    await stop();
    cfg = { ...config };
    generation += 1;
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    if (cfg.deviceId) audio.deviceId = { exact: cfg.deviceId };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (err) {
      if (cfg.deviceId) {
        // il microfono scelto non c'è più: usa quello predefinito
        delete audio.deviceId;
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      } else throw err;
    }
    ctx = new AudioContext();
    await ctx.audioWorklet.addModule('recorder-worklet.js');
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'ultron-recorder');
    node.port.onmessage = (e) => onFrame(e.data);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(ctx.destination);
    paused = false;
    recording = false;
    preroll = [];
    prerollMs = 0;
    speechMs = 0;
    setState('listening');
  }

  async function stop() {
    generation += 1;
    recording = false;
    chunks = [];
    try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* già fermo */ }
    try { await ctx?.close(); } catch { /* già chiuso */ }
    stream = null;
    ctx = null;
    source = null;
    node = null;
    setState('off');
  }

  function pause() {
    paused = true;
    if (recording) { recording = false; chunks = []; }
    if (state !== 'off' && state !== 'transcribing') setState('paused');
  }

  function resume() {
    if (state === 'off') return;
    paused = false;
    speechMs = 0;
    preroll = [];
    prerollMs = 0;
    if (state !== 'transcribing') setState('listening');
  }

  async function listDevices() {
    try {
      // serve il permesso per leggere i nomi dei microfoni
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch { /* nessun microfono */ }
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Microfono ${i + 1}` }));
  }

  window.UltronEars = {
    start,
    stop,
    pause,
    resume,
    listDevices,
    configure(next) { cfg = { ...cfg, ...next }; },
    on(name, fn) { handlers[name] = fn; },
    get state() { return state; },
    get active() { return state !== 'off'; },
  };
})();
