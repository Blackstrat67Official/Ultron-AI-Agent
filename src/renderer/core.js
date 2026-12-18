'use strict';

/**
 * Il "nucleo": un reattore-occhio rosso disegnato su canvas che reagisce
 * allo stato dell'agente (idle / thinking / speaking / working).
 */
(function () {
  const TAU = Math.PI * 2;

  const PROFILES = {
    idle:     { speed: 0.35, energy: 0.45, scan: 0 },
    thinking: { speed: 1.6,  energy: 0.8,  scan: 1 },
    working:  { speed: 2.4,  energy: 0.9,  scan: 1 },
    speaking: { speed: 0.8,  energy: 1.0,  scan: 0 },
    listening: { speed: 0.25, energy: 0.6, scan: 0 },
  };

  const HUD_LEFT = ['SINC. NEURALE', 'MATRICE', 'COERENZA'];
  const HUD_RIGHT = ['FLUSSO DATI', 'CARICO', 'INTEGRITÀ'];

  let canvas, ctx, w = 0, h = 0, dpr = 1;
  let state = 'idle';
  let t = 0, last = 0;
  let rot = 0;
  const cur = { speed: 0.35, energy: 0.45, scan: 0, amp: 0 };
  let ampTarget = 0;
  let micTarget = 0;
  let micAmp = 0;
  let listenMix = 0; // 0 = barre rosse (Ultron), 1 = barre argento (operatore)
  const bars = new Float32Array(120);
  const particles = [];
  const hudValues = { left: [98.2, 74.0, 99.1], right: [12.4, 31.0, 100.0] };

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = r.width; h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnParticle(R) {
    const a = Math.random() * TAU;
    const d = R * (1.15 + Math.random() * 0.9);
    return { a, d, v: 0.15 + Math.random() * 0.5, s: 0.6 + Math.random() * 1.4, life: 1 };
  }

  const lerp = (a, b, k) => a + (b - a) * k;

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    t += dt;

    const p = PROFILES[state] || PROFILES.idle;
    const k = 1 - Math.pow(0.02, dt);
    cur.speed = lerp(cur.speed, p.speed, k);
    cur.energy = lerp(cur.energy, p.energy, k);
    cur.scan = lerp(cur.scan, p.scan, k);
    ampTarget *= Math.pow(0.08, dt);
    cur.amp = lerp(cur.amp, ampTarget, 1 - Math.pow(0.0005, dt));
    micTarget *= Math.pow(0.05, dt);
    micAmp = lerp(micAmp, micTarget, 1 - Math.pow(0.0005, dt));
    listenMix = lerp(listenMix, state === 'listening' ? 1 : 0, 1 - Math.pow(0.01, dt));
    rot += dt * cur.speed;

    draw(dt);
    requestAnimationFrame(frame);
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2 - 12;
    const R = Math.min(w * 0.22, h * 0.37);
    const e = cur.energy;
    const breathe = 0.5 + 0.5 * Math.sin(t * (state === 'idle' ? 1.2 : 3));

    // Bagliore di fondo
    let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 2.2);
    g.addColorStop(0, `rgba(255, 40, 50, ${0.22 * e + 0.08 * breathe})`);
    g.addColorStop(0.45, `rgba(140, 10, 20, ${0.10 * e})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    drawHud(cx, cy, R);

    // Particelle che convergono verso il nucleo
    while (particles.length < 70) particles.push(spawnParticle(R));
    for (const pt of particles) {
      pt.d -= pt.v * (20 + 60 * cur.speed) * dt;
      pt.a += 0.2 * dt * cur.speed;
      if (pt.d < R * 0.45) Object.assign(pt, spawnParticle(R));
      const x = cx + Math.cos(pt.a) * pt.d;
      const y = cy + Math.sin(pt.a) * pt.d;
      const alpha = Math.min(1, (pt.d - R * 0.45) / (R * 0.4)) * 0.7;
      ctx.fillStyle = `rgba(255, 70, 80, ${alpha})`;
      ctx.fillRect(x, y, pt.s, pt.s);
    }

    ctx.lineCap = 'butt';

    // Anello esterno di tacche
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot * 0.15);
    for (let i = 0; i < 120; i += 1) {
      const a = (i / 120) * TAU;
      const long = i % 10 === 0;
      const r1 = R * 1.08;
      const r2 = R * (long ? 1.18 : 1.12);
      ctx.strokeStyle = long ? 'rgba(255, 60, 70, 0.85)' : 'rgba(160, 162, 170, 0.35)';
      ctx.lineWidth = long ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // Arco di scansione (quando pensa/lavora)
    if (cur.scan > 0.02) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot * 1.4);
      const sg = ctx.createConicGradient ? ctx.createConicGradient(0, 0, 0) : null;
      if (sg) {
        sg.addColorStop(0, `rgba(255, 50, 60, ${0.35 * cur.scan})`);
        sg.addColorStop(0.12, 'rgba(255, 50, 60, 0)');
        sg.addColorStop(1, 'rgba(255, 50, 60, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(0, 0, R * 1.06, 0, TAU);
        ctx.arc(0, 0, R * 0.62, 0, TAU, true);
        ctx.fill();
      }
      ctx.restore();
    }

    // Anello segmentato
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-rot * 0.5);
    ctx.lineWidth = 4;
    ctx.shadowColor = 'rgba(255, 35, 55, 0.9)';
    ctx.shadowBlur = 12 * e;
    for (let i = 0; i < 6; i += 1) {
      const start = (i / 6) * TAU + 0.08;
      const len = TAU / 6 - (i % 2 ? 0.45 : 0.18);
      const flash = state === 'working' ? 0.5 + 0.5 * Math.sin(t * 14 + i) : 1;
      ctx.strokeStyle = `rgba(255, 35, 55, ${(0.55 + 0.4 * e) * flash})`;
      ctx.beginPath();
      ctx.arc(0, 0, R * 0.95, start, start + len);
      ctx.stroke();
    }
    ctx.restore();

    // Anello sottile con nodi orbitanti
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(160, 162, 170, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.82, 0, TAU);
    ctx.stroke();
    for (let i = 0; i < 3; i += 1) {
      const a = rot * 0.9 + (i / 3) * TAU;
      ctx.fillStyle = '#ff3a48';
      ctx.shadowColor = '#ff2337';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * R * 0.82, Math.sin(a) * R * 0.82, 3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Onda vocale radiale
    ctx.save();
    ctx.translate(cx, cy);
    const n = bars.length;
    for (let i = 0; i < n; i += 1) {
      const noise = 0.5 + 0.5 * Math.sin(t * 6 + i * 0.7) * Math.cos(t * 3.3 + i * 0.23);
      const amp = cur.amp * (1 - listenMix) + micAmp * listenMix;
      const target = 0.04 + amp * (0.25 + 0.75 * noise) + 0.03 * e * noise;
      bars[i] = lerp(bars[i], target, 0.25);
      const a = (i / n) * TAU - Math.PI / 2;
      const r1 = R * 0.6;
      const r2 = r1 + R * 0.22 * bars[i] * 1.6;
      const alpha = 0.35 + 0.6 * Math.min(1, bars[i] * 2);
      const rr = Math.round(255 - 45 * listenMix);
      const gg = Math.round((60 + 120 * bars[i]) * (1 - listenMix) + (200 + 30 * bars[i]) * listenMix);
      const bb = Math.round((70 + 40 * bars[i]) * (1 - listenMix) + (215 + 30 * bars[i]) * listenMix);
      ctx.strokeStyle = `rgba(${rr}, ${gg}, ${bb}, ${alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // Esagono metallico
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot * 0.25);
    ctx.strokeStyle = 'rgba(180, 182, 190, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i <= 6; i += 1) {
      const a = (i / 6) * TAU;
      const x = Math.cos(a) * R * 0.52;
      const y = Math.sin(a) * R * 0.52;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // Iride
    const irisR = R * 0.4;
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, irisR);
    g.addColorStop(0, 'rgba(60, 4, 8, 1)');
    g.addColorStop(0.7, 'rgba(25, 2, 4, 1)');
    g.addColorStop(1, 'rgba(90, 10, 16, 1)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, irisR, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 35, 55, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Pupilla incandescente
    const coreR = R * (0.13 + 0.05 * cur.amp + 0.015 * breathe);
    ctx.save();
    ctx.shadowColor = '#ff2337';
    ctx.shadowBlur = 40 + 40 * e;
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    g.addColorStop(0, 'rgba(255, 245, 235, 1)');
    g.addColorStop(0.35, 'rgba(255, 150, 120, 1)');
    g.addColorStop(0.7, 'rgba(255, 40, 55, 1)');
    g.addColorStop(1, 'rgba(255, 35, 55, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Riflesso orizzontale
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const flareW = R * (1.1 + 0.8 * e + 1.2 * cur.amp);
    g = ctx.createLinearGradient(cx - flareW, cy, cx + flareW, cy);
    g.addColorStop(0, 'rgba(255, 40, 50, 0)');
    g.addColorStop(0.5, `rgba(255, 120, 110, ${0.35 + 0.4 * cur.amp})`);
    g.addColorStop(1, 'rgba(255, 40, 50, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - flareW, cy - 1.5, flareW * 2, 3);
    ctx.restore();
  }

  function drawHud(cx, cy, R) {
    ctx.save();
    ctx.font = '11px "Share Tech Mono", monospace';
    ctx.textBaseline = 'middle';
    const x1 = R * 1.3;
    const x2 = Math.min(R * 2.35, w / 2 - 20);
    for (let side = -1; side <= 1; side += 2) {
      const labels = side < 0 ? HUD_LEFT : HUD_RIGHT;
      const values = side < 0 ? hudValues.left : hudValues.right;
      for (let i = 0; i < 3; i += 1) {
        const y = cy + (i - 1) * R * 0.42;
        const xa = cx + side * x1;
        const xb = cx + side * x2;
        ctx.strokeStyle = 'rgba(255, 40, 55, 0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xa, y);
        ctx.lineTo(xb, y);
        ctx.stroke();
        ctx.fillStyle = '#ff2337';
        ctx.fillRect(xa - 2, y - 2, 4, 4);

        // valori che oscillano leggermente
        values[i] += (Math.random() - 0.5) * 0.12 * cur.speed;
        values[i] = Math.max(0, Math.min(100, values[i]));
        ctx.textAlign = side < 0 ? 'left' : 'right';
        ctx.fillStyle = 'rgba(160, 130, 134, 0.9)';
        ctx.fillText(labels[i], xb, y - 9);
        ctx.fillStyle = 'rgba(255, 210, 212, 0.9)';
        ctx.fillText(`${values[i].toFixed(1)}%`, xb, y + 9);
        // mini barra
        const bw = Math.abs(xb - xa) * 0.45;
        const bx = side < 0 ? xb : xb - bw;
        ctx.fillStyle = 'rgba(255, 40, 55, 0.15)';
        ctx.fillRect(bx, y + 18, bw, 2);
        ctx.fillStyle = 'rgba(255, 40, 55, 0.8)';
        const fill = bw * (values[i] / 100);
        ctx.fillRect(side < 0 ? bx : bx + bw - fill, y + 18, fill, 2);
      }
    }
    ctx.restore();
  }

  window.UltronCore = {
    init(el) {
      canvas = el;
      ctx = canvas.getContext('2d');
      resize();
      new ResizeObserver(resize).observe(canvas);
      requestAnimationFrame((n) => { last = n; frame(n); });
    },
    setState(s) { state = PROFILES[s] ? s : 'idle'; },
    /** Da chiamare a ogni frammento di testo ricevuto: fa "parlare" il nucleo. */
    pulse(strength = 1) { ampTarget = Math.min(1, ampTarget + 0.18 * strength); },
    /** Livello del microfono (0–1): in ascolto le barre seguono la voce dell'operatore. */
    setMicLevel(level) { micTarget = Math.max(micTarget, Math.min(1, level)); },
    /** Livello audio reale della voce (0–1): il nucleo "parla" a tempo. */
    setLevel(level) {
      ampTarget = Math.max(ampTarget, Math.min(1, level));
      if (level > 0.02 && state !== 'speaking') state = 'speaking';
      else if (level <= 0.02 && state === 'speaking' && !document.body.dataset.state?.match(/thinking|working|speaking/)) {
        state = document.body.dataset.conv === 'listening' ? 'listening' : 'idle';
      }
    },
  };
})();
