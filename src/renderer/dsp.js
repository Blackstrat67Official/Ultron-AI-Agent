'use strict';

/**
 * Piccola libreria di elaborazione audio offline per la voce di Ultron.
 * Lavora su Float32Array mono.
 */
(function () {
  /** Ricampiona leggendo il segnale a passo `ratio` (ratio < 1 → più lungo e più grave). */
  function resample(x, ratio) {
    const n = Math.floor(x.length / ratio);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const f = pos - j;
      const a = x[j] || 0;
      const b = x[j + 1] || 0;
      out[i] = a + (b - a) * f;
    }
    return out;
  }

  /**
   * WSOLA: cambia la durata senza cambiare il tono.
   * alpha = durata in uscita / durata in ingresso.
   */
  function stretch(x, alpha, sampleRate) {
    const N = x.length;
    let L = Math.round(0.04 * sampleRate);
    if (L % 2) L += 1;
    const Hs = L / 2;
    const Ha = Hs / alpha;
    const tol = Math.round(0.012 * sampleRate);
    const outLen = Math.ceil(N * alpha);
    const out = new Float32Array(outLen + L);
    const wsum = new Float32Array(outLen + L);
    const w = new Float32Array(L);
    for (let i = 0; i < L; i += 1) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / L);

    let prev = 0;
    for (let k = 0; k * Hs < outLen; k += 1) {
      const nominal = Math.round(k * Ha);
      let pos = nominal;
      if (k > 0) {
        const target = prev + Hs; // continuazione naturale del frame precedente
        let best = -Infinity;
        if (target + Hs <= N) {
          for (let d = -tol; d <= tol; d += 2) {
            const p = nominal + d;
            if (p < 0 || p + L > N) continue;
            let c = 0;
            for (let i = 0; i < Hs; i += 3) c += x[p + i] * x[target + i];
            if (c > best) { best = c; pos = p; }
          }
        }
      }
      if (pos + L > N) pos = Math.max(0, N - L);
      if (pos < 0 || N < L) break;
      const o = k * Hs;
      for (let i = 0; i < L; i += 1) {
        out[o + i] += x[pos + i] * w[i];
        wsum[o + i] += w[i];
      }
      prev = pos;
    }
    const res = new Float32Array(outLen);
    for (let i = 0; i < outLen; i += 1) res[i] = wsum[i] > 1e-3 ? out[i] / wsum[i] : 0;
    return res;
  }

  /** Abbassa (p < 1) o alza (p > 1) il tono mantenendo la durata. */
  function pitchShift(x, p, sampleRate) {
    if (Math.abs(p - 1) < 1e-3) return x;
    const y = resample(x, p);
    const z = stretch(y, p, sampleRate);
    return z.length === x.length ? z : z.subarray(0, Math.min(z.length, x.length));
  }

  function normalize(x, peak = 0.9) {
    let m = 0;
    for (let i = 0; i < x.length; i += 1) m = Math.max(m, Math.abs(x[i]));
    if (m > 1e-6) {
      const g = peak / m;
      for (let i = 0; i < x.length; i += 1) x[i] *= g;
    }
    return x;
  }

  /** Risposta all'impulso sintetica per il riverbero (sala metallica). */
  function impulse(ctx, seconds = 1.6, decay = 3) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i += 1) {
        const t = i / len;
        // rumore con qualche risonanza per un carattere "metallico"
        const ring = 0.25 * Math.sin(i * 0.031 * (ch ? 1.07 : 1));
        d[i] = (Math.random() * 2 - 1 + ring) * Math.pow(1 - t, decay);
      }
    }
    return buf;
  }

  /** Curva di saturazione morbida. */
  function softClipCurve(amount) {
    const n = 2048;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(amount * x) / Math.tanh(amount);
    }
    return c;
  }

  window.UltronDSP = { resample, stretch, pitchShift, normalize, impulse, softClipCurve };
})();
