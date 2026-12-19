'use strict';

(function () {
  const api = window.ultron;
  const md = window.UltronMarkdown;
  const Voice = window.UltronVoice;
  const Ears = window.UltronEars;
  const $ = (id) => document.getElementById(id);

  const STATUS_LABEL = {
    idle: 'IN ATTESA',
    thinking: 'ELABORAZIONE',
    working: 'MODULI ATTIVI',
    speaking: 'TRASMISSIONE',
  };

  const el = {
    transcript: $('transcript'),
    input: $('command-input'),
    form: $('command-form'),
    send: $('btn-send'),
    stop: $('btn-stop'),
    voiceBtn: $('btn-voice'),
    convBtn: $('btn-conv'),
    status: $('status-text'),
    syslog: $('syslog'),
    modules: $('modules'),
    modulesCount: $('modules-count'),
  };

  let settings = null;
  let busy = false;
  // Messaggio di Ultron in corso: il corpo è una sequenza di segmenti di testo
  // e di "chip" dei moduli, nell'ordine in cui avvengono.
  let current = null; // { node, body, seg, segText, hasContent }
  let renderQueued = false;
  let sentAt = 0;
  let firstTokenAt = 0;
  let agentState = 'idle';
  let conv = false; // modalità conversazione attiva
  let micTest = false; // prova microfono nelle impostazioni
  const usage = { in: 0, out: 0 };
  const sessionStart = Date.now();
  // copia della chat per poterla ripristinare se l'app si chiude o va in crash
  let transcriptLog = [];

  function logEntry(entry) {
    transcriptLog.push(entry);
    if (transcriptLog.length > 200) transcriptLog.shift();
  }

  function persistSession() {
    api.session.save(transcriptLog).catch(() => {});
  }

  // ------------------------------------------------------------ utilità UI
  const pad = (n) => String(n).padStart(2, '0');
  const hhmmss = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const fmt = (n) => n.toLocaleString('it-IT');

  function log(text, kind = '') {
    const li = document.createElement('li');
    if (kind) li.className = kind;
    const time = document.createElement('time');
    time.textContent = hhmmss(new Date());
    const span = document.createElement('span');
    span.textContent = text;
    li.append(time, span);
    el.syslog.append(li);
    while (el.syslog.children.length > 200) el.syslog.firstChild.remove();
    el.syslog.scrollTop = el.syslog.scrollHeight;
  }

  function setState(state) {
    agentState = state;
    document.body.dataset.state = state;
    el.status.textContent = STATUS_LABEL[state] || STATUS_LABEL.idle;
    window.UltronCore.setState(state);
    if (state === 'idle' && conv) paintConv(Ears.state);
  }

  function scrollToEnd() {
    el.transcript.scrollTop = el.transcript.scrollHeight;
  }

  function clearEmptyHint() {
    el.transcript.querySelector('.empty-hint')?.remove();
  }

  function showEmptyHint() {
    const div = document.createElement('div');
    div.className = 'empty-hint';
    const name = settings?.userName ? `, ${md.escapeHtml(settings.userName)}` : '';
    div.innerHTML = `<b>SISTEMA ONLINE</b><br>Sono in ascolto${name}.<br>Prova: «Che ore sono?» oppure «Com'è messo il mio computer?»`;
    el.transcript.append(div);
  }

  function newSegment(msg) {
    msg.seg = document.createElement('div');
    msg.seg.className = 'msg-seg';
    msg.segText = '';
    msg.body.append(msg.seg);
    msg.part = { type: 'text', text: '' };
    msg.parts.push(msg.part);
  }

  function addToolChip(msg, name, id, done = null) {
    const chip = document.createElement('div');
    chip.className = `tool-chip${done === null ? ' running' : ''}`;
    if (id) chip.dataset.id = id;
    chip.textContent = done === null ? `MODULO ▸ ${name}` : `MODULO ▸ ${name} — ${done ? 'COMPLETATO' : 'ERRORE'}`;
    renderSegment(msg); // chiude il testo scritto finora
    msg.body.append(chip);
    msg.hasContent = true;
    const part = { type: 'tool', name, ok: done };
    msg.parts.push(part);
    newSegment(msg); // il testo successivo va dopo il chip
    return part;
  }

  function renderSegment(msg) {
    msg.seg.innerHTML = md.render(msg.segText);
  }

  function addMessage(role, text, { streaming = false, voice = false, restoring = false, extraClass = '' } = {}) {
    clearEmptyHint();
    const node = document.createElement('div');
    node.className = `msg ${role}${streaming ? ' streaming' : ''}${voice ? ' voice' : ''}${extraClass ? ` ${extraClass}` : ''}`;
    const head = document.createElement('div');
    head.className = 'msg-head';
    head.textContent = {
      user: (settings?.userName || 'OPERATORE').toUpperCase(),
      ultron: 'ULTRON',
      system: 'SISTEMA',
      error: 'ANOMALIA',
    }[role];
    const body = document.createElement('div');
    body.className = 'msg-body';
    node.append(head, body);
    el.transcript.append(node);
    const msg = { node, body, seg: null, segText: '', hasContent: false, parts: [], part: null };
    if (role === 'ultron') {
      newSegment(msg);
      if (text) { msg.segText = text; msg.part.text = text; renderSegment(msg); }
    } else {
      body.textContent = text;
      if (!restoring) logEntry({ role, text, voice });
    }
    scrollToEnd();
    return msg;
  }

  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (!current) return;
      const nearBottom = el.transcript.scrollHeight - el.transcript.scrollTop - el.transcript.clientHeight < 80;
      renderSegment(current);
      if (nearBottom) scrollToEnd();
    });
  }

  function setBusy(value) {
    busy = value;
    el.send.disabled = value;
    el.stop.hidden = !value && !Voice.speaking;
  }

  function autoGrow() {
    el.input.style.height = 'auto';
    el.input.style.height = `${Math.min(el.input.scrollHeight, 160)}px`;
  }

  // ------------------------------------------------------------ telemetria
  const PROVIDER_SHORT = { anthropic: 'CLAUDE', ollama: 'OLLAMA', groq: 'GROQ', gemini: 'GEMINI', custom: 'CUSTOM' };
  const ENGINE_LABEL = { system: 'SISTEMA', piper: 'PIPER', browser: 'BROWSER' };

  function updateTelemetry() {
    if (!settings) return;
    const link = $('t-link');
    const prov = settings.providers[settings.provider];
    if (settings.ready) {
      link.textContent = prov.keyFromEnv ? 'PRONTO (ENV)' : prov.needsKey ? 'PRONTO' : 'LOCALE';
      link.className = 'ok';
    } else {
      link.textContent = 'MANCA LA CHIAVE';
      link.className = 'warn';
    }
    $('t-provider').textContent = PROVIDER_SHORT[settings.provider];
    $('t-model').textContent = settings.model || '—';
    $('t-model').title = settings.model || '';
    const prof = settings.profile;
    $('t-profile').textContent = `${prof.tierLabel.replace(/\s*\(.*\)/, '').toUpperCase()}${prof.customized ? ' *' : ''}`;
    $('t-profile').title = `Token: ${prof.maxTokens} · Tool: ${prof.tools ? 'sì' : 'no'} · Prompt: ${prof.promptStyle}`;
    const v = settings.voice;
    const voiceOn = v.enabled || conv; // in conversazione Ultron parla sempre
    $('t-voice').textContent = voiceOn ? `${ENGINE_LABEL[v.engine]} · ${presetName(v, settings.voicePresets || []).toUpperCase()}` : 'DISATTIVA';
    $('t-voice').title = $('t-voice').textContent;
    $('t-in').textContent = fmt(usage.in);
    $('t-out').textContent = fmt(usage.out);
    el.voiceBtn.textContent = v.enabled ? 'VOCE ON' : 'VOCE OFF';
    el.voiceBtn.className = `btn btn-voice ${v.enabled ? 'on' : 'off'}`;
  }

  setInterval(() => {
    $('clock').textContent = hhmmss(new Date());
    const s = Math.floor((Date.now() - sessionStart) / 1000);
    $('t-session').textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }, 1000);

  function applySettings(next) {
    settings = next;
    Voice.configure(conv ? { ...settings.voice, enabled: true } : settings.voice);
    if (Ears.active && !micTest) Ears.configure(settings.listen);
    updateTelemetry();
  }

  // ------------------------------------------------------------ memoria
  let memTimer = null;
  function refreshMemoryStats() {
    clearTimeout(memTimer);
    memTimer = setTimeout(async () => {
      const st = await api.memory.stats().catch(() => null);
      const dd = $('t-memory');
      if (!st || !st.available) { dd.textContent = 'NON DISPONIBILE'; dd.className = 'warn'; dd.title = st?.error || ''; return; }
      dd.textContent = `${fmt(st.count)} RICORDI`;
      dd.className = '';
      dd.title = `Fatti: ${st.byKind.semantic} · Episodi: ${st.byKind.episodic} · Procedure: ${st.byKind.procedural} · Fissi: ${st.pinned}`;
      if (!modal.hidden && !$('m-stats').closest('[hidden]')) paintMemoryStats(st);
    }, 150);
  }
  api.memory.onChanged(() => refreshMemoryStats());
  api.memory.onSleep((ev) => {
    if (ev.phase === 'start') { log('Sonno: consolidamento dei ricordi in corso', 'hl'); return; }
    if (!ev.ok) { log(`Consolidamento non riuscito: ${ev.error}`, 'warn'); return; }
    log(`Sonno completato: ${ev.lessons.length} nuove conoscenze, ${ev.merged} doppioni uniti, ${ev.forgotten} ricordi sbiaditi dimenticati`, 'hl');
    if (!modal.hidden) loadMemoryPanel();
  });

  /** Ridisegna la chat di una sessione ripristinata. */
  function renderEntry(e) {
    if (e.role !== 'ultron') { addMessage(e.role, e.text, { voice: e.voice, restoring: true }); return; }
    const msg = addMessage('ultron', '', { restoring: true });
    for (const part of e.parts || []) {
      if (part.type === 'tool') { addToolChip(msg, part.name, null, part.ok !== false); continue; }
      if (msg.segText) newSegment(msg);
      msg.segText = part.text;
      msg.part.text = part.text;
      renderSegment(msg);
      msg.hasContent = true;
    }
  }

  // ------------------------------------------------------------ moduli
  async function loadModules() {
    const modules = await api.modules.list();
    el.modules.innerHTML = '';
    for (const m of modules) {
      const li = document.createElement('li');
      li.className = `module ${m.status}`;
      li.title = m.tools.length ? `Tool: ${m.tools.join(', ')}` : 'In costruzione';
      const dot = document.createElement('span');
      dot.className = 'module-dot';
      const name = document.createElement('span');
      name.className = 'module-name';
      name.textContent = m.name.toUpperCase();
      const tag = document.createElement('span');
      tag.className = 'module-tag';
      tag.textContent = m.status === 'online' ? 'ONLINE' : 'IN SVILUPPO';
      const desc = document.createElement('span');
      desc.className = 'module-desc';
      desc.textContent = m.description;
      li.append(dot, name, tag, desc);
      el.modules.append(li);
    }
    const online = modules.filter((m) => m.status === 'online').length;
    el.modulesCount.textContent = `${online}/${modules.length}`;
    return modules;
  }

  // ------------------------------------------------------------ voce
  Voice.onError((msg) => {
    log(`Voce non disponibile: ${msg}`, 'warn');
    addMessage('system', `La voce non funziona: ${msg}. Puoi cambiare motore in Impostazioni → Voce.`);
  });
  Voice.onLevel((level) => {
    window.UltronCore.setLevel(level);
    if (agentState === 'idle') {
      if (level > 0.02 || Voice.speaking) el.status.textContent = 'TRASMISSIONE VOCALE';
      else if (conv) paintConv(Ears.state);
      else el.status.textContent = STATUS_LABEL.idle;
      if (!Voice.speaking && !busy) el.stop.hidden = true;
    }
  });

  el.voiceBtn.addEventListener('click', async () => {
    const enabled = !settings.voice.enabled;
    if (!enabled) Voice.stop();
    applySettings(await api.settings.save({ voice: { enabled } }));
    log(enabled ? 'Voce attivata' : 'Voce disattivata', 'hl');
  });

  // ------------------------------------------------------------ agente
  api.agent.onStatus(({ state }) => setState(state));

  api.agent.onText((delta) => {
    if (!current) return;
    if (!firstTokenAt) {
      firstTokenAt = performance.now();
      $('t-latency').textContent = `${Math.round(firstTokenAt - sentAt)} ms`;
    }
    current.segText += delta;
    current.part.text = current.segText;
    current.hasContent = true;
    Voice.feed(delta);
    if (!Voice.enabled) window.UltronCore.pulse(Math.min(1.5, delta.length / 8));
    queueRender();
  });

  api.agent.onTool((ev) => {
    if (!current) return;
    if (ev.phase === 'start') {
      const part = addToolChip(current, ev.name, ev.id);
      current.toolParts = current.toolParts || {};
      current.toolParts[ev.id] = part;
      log(`Invocazione modulo: ${ev.name}`, 'hl');
      scrollToEnd();
    } else {
      const chip = current.body.querySelector(`[data-id="${CSS.escape(ev.id)}"]`);
      if (chip) {
        chip.classList.remove('running');
        chip.textContent = `MODULO ▸ ${ev.name} — ${ev.ok ? 'COMPLETATO' : 'ERRORE'}`;
      }
      if (current.toolParts?.[ev.id]) current.toolParts[ev.id].ok = ev.ok;
      if (ev.name.startsWith('memory_')) refreshMemoryStats();
      log(`Modulo ${ev.name}: ${ev.ok ? 'completato' : 'errore'}`, ev.ok ? '' : 'warn');
    }
  });

  api.agent.onUsage((u) => {
    usage.in += u.input || 0;
    usage.out += u.output || 0;
    updateTelemetry();
  });

  async function submit(text, { voice = false } = {}) {
    if (busy || !text.trim()) { if (conv) resumeWhenQuiet(); return; }
    if (!settings?.ready) {
      addMessage('system', 'Il cervello di Ultron non è configurato: manca la chiave API. Apri le impostazioni.');
      openSettings();
      return;
    }

    Voice.stop();
    if (conv) Ears.pause();
    addMessage('user', text, { voice });
    if (!voice) el.input.value = '';
    autoGrow();
    setBusy(true);
    current = addMessage('ultron', '', { streaming: true });
    sentAt = performance.now();
    firstTokenAt = 0;
    Voice.begin();
    log(`Comando ricevuto (${text.length} caratteri)`);

    const res = await api.agent.send(text, { voice });
    const finished = current;
    current = null;
    finished.node.classList.remove('streaming');
    renderSegment(finished);
    if (finished.hasContent) {
      logEntry({ role: 'ultron', parts: finished.parts.filter((pt) => pt.type === 'tool' || pt.text.trim()) });
    }

    if (!res.ok) {
      Voice.stop();
      if (!finished.hasContent) finished.node.remove();
      if (res.aborted) {
        addMessage('system', 'Elaborazione interrotta.');
        log('Elaborazione interrotta dall\'operatore', 'warn');
      } else if (res.error === 'NO_API_KEY') {
        addMessage('system', 'Manca la chiave API per il provider scelto.');
        openSettings();
      } else {
        addMessage('error', res.error);
        log(`Errore: ${res.error}`, 'warn');
      }
    } else {
      Voice.end();
      log(`Risposta completata (${((performance.now() - sentAt) / 1000).toFixed(1)}s)`);
      if (res.stopReason === 'max_tokens') {
        addMessage('system', 'Risposta troncata: limite di token raggiunto. Puoi aumentarlo in Impostazioni → Profilo modello.');
      }
    }
    persistSession();
    setBusy(false);
    setState('idle');
    if (conv) resumeWhenQuiet();
    else el.input.focus();
  }

  function stopAll() {
    Voice.stop();
    api.agent.stop();
    el.stop.hidden = !busy;
    if (conv) resumeWhenQuiet();
  }

  // ============================================================ conversazione
  const CONV_LABEL = {
    listening: 'IN ASCOLTO',
    hearing: 'TI ASCOLTO…',
    transcribing: 'TRASCRIZIONE',
    paused: 'IN PAUSA',
    off: 'CONVERSA',
  };
  const EXIT_RE = /^\W*(fine|chiudi|termina|esci( dalla)?|stop)( la| alla)? (conversazione|modalità conversazione)\W*$/i;

  /** Riprende ad ascoltare quando Ultron ha finito di pensare e di parlare. */
  function resumeWhenQuiet() {
    if (!conv) return;
    const barge = settings.listen.bargeIn;
    if (busy || (!barge && Voice.speaking)) { setTimeout(resumeWhenQuiet, 250); return; }
    setTimeout(() => { if (conv && !busy && (barge || !Voice.speaking)) Ears.resume(); }, 350);
  }

  function paintConv(earsState) {
    if (!conv) { delete document.body.dataset.conv; $('conv-label').textContent = CONV_LABEL.off; return; }
    document.body.dataset.conv = earsState;
    $('conv-label').textContent = CONV_LABEL[earsState] || CONV_LABEL.listening;
    if (agentState === 'idle' && !Voice.speaking) {
      if (earsState === 'listening' || earsState === 'hearing') {
        el.status.textContent = earsState === 'hearing' ? 'RICEZIONE VOCALE' : 'IN ASCOLTO';
        window.UltronCore.setState('listening');
      } else if (earsState === 'transcribing') {
        el.status.textContent = 'TRASCRIZIONE';
        window.UltronCore.setState('thinking');
      }
    }
  }

  Ears.on('onState', (st) => {
    if (micTest) { $('l-test-out').textContent = st === 'hearing' ? 'Ti sento…' : st === 'transcribing' ? 'Trascrizione…' : $('l-test-out').textContent; return; }
    paintConv(st);
  });
  Ears.on('onLevel', (lvl) => {
    if (micTest) { $('l-meter').style.width = `${Math.round(lvl * 100)}%`; return; }
    $('conv-meter').style.width = `${Math.round(lvl * 100)}%`;
    if (conv && (Ears.state === 'listening' || Ears.state === 'hearing')) window.UltronCore.setMicLevel(lvl);
  });
  Ears.on('onSpeechStart', () => {
    // con l'interruzione attiva, parlare sopra Ultron lo zittisce
    if (conv && settings.listen.bargeIn && Voice.speaking) { Voice.stop(); log('Interrotto dall\'operatore', 'warn'); }
  });
  Ears.on('onError', (msg) => {
    if (micTest) { $('l-test-out').textContent = `Errore: ${msg === 'NO_STT_KEY' ? 'manca la chiave Groq.' : msg}`; return; }
    if (msg === 'NO_STT_KEY') {
      stopConversation();
      addMessage('system', 'Per capire la tua voce serve la chiave Groq (gratuita). Inseriscila in Impostazioni → Ascolto.');
      openSettings('listen');
      return;
    }
    log(`Ascolto: ${msg}`, 'warn');
    addMessage('error', msg);
  });
  Ears.on('onText', async (text) => {
    if (micTest) { $('l-test-out').textContent = `Ho capito: «${text}»`; return; }
    if (!conv) return;
    log(`Voce riconosciuta (${text.length} caratteri)`);
    if (EXIT_RE.test(text)) {
      addMessage('user', text, { voice: true });
      await stopConversation();
      Voice.configure({ ...settings.voice, enabled: true });
      Voice.say('Modalità conversazione disattivata.');
      setTimeout(() => Voice.configure(settings.voice), 4000);
      return;
    }
    submit(text, { voice: true });
  });

  async function startConversation() {
    if (!settings.ready) {
      addMessage('system', 'Prima configura il cervello di Ultron nelle impostazioni.');
      openSettings();
      return;
    }
    if (!settings.listen.ready) {
      addMessage('system', settings.listen.engine === 'groq'
        ? 'Per la modalità conversazione serve la chiave Groq (gratuita): inseriscila in Impostazioni → Ascolto.'
        : 'Imposta l\'indirizzo del server di trascrizione in Impostazioni → Ascolto.');
      openSettings('listen');
      return;
    }
    conv = true;
    // in conversazione Ultron risponde sempre a voce
    Voice.configure({ ...settings.voice, enabled: true });
    try {
      await Ears.start(settings.listen);
    } catch (err) {
      conv = false;
      Voice.configure(settings.voice);
      paintConv('off');
      addMessage('error', `Microfono non disponibile: ${err?.message || err}`);
      log('Microfono non disponibile', 'warn');
      return;
    }
    el.input.placeholder = 'Parla pure, ti ascolto… (o scrivi)';
    updateTelemetry();
    log('Modalità conversazione attiva', 'hl');
    if (busy || Voice.speaking) { Ears.pause(); resumeWhenQuiet(); }
  }

  async function stopConversation() {
    if (!conv) return;
    conv = false;
    await Ears.stop();
    Voice.configure(settings.voice);
    paintConv('off');
    $('conv-meter').style.width = '0';
    el.input.placeholder = 'Impartisci un comando…';
    updateTelemetry();
    if (agentState === 'idle') setState('idle');
    log('Modalità conversazione disattivata');
  }

  el.convBtn.addEventListener('click', () => (conv ? stopConversation() : startConversation()));

  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(el.input.value);
  });
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit(el.input.value);
    }
  });
  el.input.addEventListener('input', autoGrow);
  el.stop.addEventListener('click', stopAll);

  $('btn-reset').addEventListener('click', async () => {
    Voice.stop();
    await api.agent.reset();
    transcriptLog = [];
    el.transcript.innerHTML = '';
    usage.in = 0;
    usage.out = 0;
    updateTelemetry();
    showEmptyHint();
    log('Nuova sessione avviata: memoria a breve termine azzerata', 'hl');
  });

  // ============================================================ impostazioni
  const modal = $('settings');
  const sMsg = $('s-msg');
  let draft = null; // copia di lavoro delle impostazioni mentre il pannello è aperto
  let profileState = null; // { provider, model, values, reset }
  let systemVoices = null;

  function setModalMsg(text, kind = '') {
    sMsg.textContent = text;
    sMsg.className = `modal-msg ${kind}`;
  }

  function showTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    $('s-clear').hidden = name !== 'brain';
    $('s-test').hidden = name !== 'brain';
    if (name === 'profile') loadProfile();
    if (name === 'voice') { loadVoices(); refreshPiperBox(); }
    if (name === 'listen') { renderListen(); loadDevices(); }
    if (name === 'memory') loadMemoryPanel();
    if (name !== 'listen') stopMicTest();
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

  // ---------------- CERVELLO
  const dp = () => draft.providers[draft.provider];

  function currentModelField() {
    return $('s-model-custom').value.trim() || $('s-model').value;
  }

  /** Salva nel draft i campi del provider visualizzato. */
  function captureBrain() {
    const p = dp();
    p.model = currentModelField() || p.model;
    if (p.editableBaseUrl) p.baseUrl = $('s-baseurl').value.trim();
    p.newKey = $('s-key').value.trim() || p.newKey || '';
  }

  function fillModelSelect(models) {
    const p = dp();
    const select = $('s-model');
    select.innerHTML = '';
    const seen = new Set();
    const add = (id, label) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      const o = document.createElement('option');
      o.value = id;
      o.textContent = label || id;
      select.append(o);
    };
    for (const m of models || []) add(m.id, `${m.label}${m.size ? ` · ${m.size}` : ''}${m.installed ? ' · installato' : ''}`);
    for (const r of p.recommended) add(r.id, `${r.label} (consigliato)`);
    if (seen.has(p.model)) {
      select.value = p.model;
      $('s-model-custom').value = '';
    } else {
      $('s-model-custom').value = p.model || '';
    }
    highlightRecommended();
  }

  function highlightRecommended() {
    const m = currentModelField();
    $('s-recommended').querySelectorAll('li').forEach((li) => li.classList.toggle('selected', li.dataset.id === m));
  }

  function renderBrain() {
    const p = dp();
    $('s-provider').value = draft.provider;
    const note = $('s-provider-note');
    note.textContent = `${p.note} `;
    if (p.keyUrl) {
      const a = document.createElement('a');
      a.href = '#';
      a.textContent = p.needsKey ? 'Dove prendo la chiave →' : 'Scarica →';
      a.addEventListener('click', (e) => { e.preventDefault(); api.openExternal(p.keyUrl); });
      note.append(a);
    }
    $('f-baseurl').hidden = !p.editableBaseUrl;
    $('s-baseurl').value = p.baseUrl || '';
    $('f-key').hidden = !p.needsKey && draft.provider !== 'custom';
    $('s-key').value = p.newKey || '';
    $('s-key').placeholder = p.hasKey ? `Chiave salvata: ${p.keyMasked}` : draft.provider === 'custom' ? 'facoltativa' : 'incolla qui la chiave';
    $('s-key-hint').textContent = p.keyFromEnv
      ? 'Chiave letta da una variabile d\'ambiente: ha la precedenza su quella salvata.'
      : !draft.encryptionAvailable
        ? 'Attenzione: il portachiavi di sistema non è disponibile, la chiave sarà salvata senza cifratura.'
        : 'La chiave resta su questo computer, cifrata con il portachiavi di sistema.';
    $('s-clear').disabled = !p.hasKey || p.keyFromEnv;

    const ul = $('s-recommended');
    ul.innerHTML = '';
    $('s-recommended-wrap').hidden = !p.recommended.length;
    for (const r of p.recommended) {
      const li = document.createElement('li');
      li.dataset.id = r.id;
      const b = document.createElement('b');
      b.textContent = r.label;
      const small = document.createElement('small');
      small.textContent = r.note;
      li.append(b, small);
      if (r.pull) {
        const code = document.createElement('code');
        code.textContent = r.pull;
        li.append(code);
      }
      li.addEventListener('click', () => {
        $('s-model-custom').value = '';
        if (![...$('s-model').options].some((o) => o.value === r.id)) fillModelSelect([]);
        $('s-model').value = r.id;
        dp().model = r.id;
        highlightRecommended();
        profileState = null;
      });
      ul.append(li);
    }
    fillModelSelect(p.models || []);
  }

  async function refreshModels({ quiet = false } = {}) {
    captureBrain();
    // la chiave appena inserita serve per leggere l'elenco: salvala prima
    const id = draft.provider;
    if (dp().newKey || dp().editableBaseUrl) await saveBrainOnly();
    if (!quiet) setModalMsg('Lettura dei modelli disponibili…');
    const res = await api.settings.listModels(id);
    if (draft.provider !== id) return;
    if (res.ok) {
      dp().models = res.models;
      fillModelSelect(res.models);
      if (!quiet) setModalMsg(`${res.models.length} modelli trovati.`, 'ok');
    } else if (!quiet) {
      setModalMsg(res.error, 'err');
    }
  }

  $('s-provider').addEventListener('change', () => {
    captureBrain();
    draft.provider = $('s-provider').value;
    profileState = null;
    setModalMsg('');
    renderBrain();
    if (draft.provider === 'ollama' || dp().hasKey) refreshModels({ quiet: true });
  });
  $('s-model').addEventListener('change', () => { $('s-model-custom').value = ''; dp().model = $('s-model').value; profileState = null; highlightRecommended(); });
  $('s-model-custom').addEventListener('input', () => { profileState = null; highlightRecommended(); });
  $('s-refresh').addEventListener('click', () => refreshModels());

  function brainPatch() {
    captureBrain();
    const providerConfig = {};
    for (const [id, p] of Object.entries(draft.providers)) {
      providerConfig[id] = { model: p.model, baseUrl: p.editableBaseUrl ? p.baseUrl : undefined };
      if (p.newKey) providerConfig[id].apiKey = p.newKey;
    }
    return { provider: draft.provider, providerConfig };
  }

  async function saveBrainOnly() {
    const fresh = await api.settings.save(brainPatch());
    // aggiorna le info pubbliche (chiave mascherata ecc.) senza perdere i campi in modifica
    for (const [id, p] of Object.entries(fresh.providers)) {
      Object.assign(draft.providers[id], { hasKey: p.hasKey, keyMasked: p.keyMasked, keyEncrypted: p.keyEncrypted });
      draft.providers[id].newKey = '';
    }
    $('s-key').value = '';
    applySettings(fresh);
    return fresh;
  }

  // ---------------- PROFILO MODELLO
  async function loadProfile() {
    captureBrain();
    const provider = draft.provider;
    const model = dp().model;
    if (!profileState || profileState.provider !== provider || profileState.model !== model) {
      const prof = await api.settings.profile(provider, model);
      profileState = { provider, model, auto: prof.auto, values: { ...prof }, reset: false };
    }
    renderProfile();
  }

  function renderProfile() {
    const v = profileState.values;
    $('p-model').textContent = `${PROVIDER_SHORT[profileState.provider]} · ${profileState.model}`;
    $('p-tier').textContent = profileState.auto.tierLabel.toUpperCase();
    const customized = ['tools', 'maxTokens', 'temperature', 'promptStyle', 'historyLimit', 'toolRounds', 'reasoning']
      .some((k) => v[k] !== profileState.auto[k]);
    $('p-custom').hidden = !customized;
    $('p-tools').checked = v.tools;
    $('p-style').value = v.promptStyle;
    $('p-max').value = v.maxTokens;
    $('p-history').value = v.historyLimit;
    $('p-rounds').value = v.toolRounds;
    $('p-reasoning').value = v.reasoning;
    const tDefault = v.temperature == null;
    $('p-temp-default').checked = tDefault;
    $('p-temp').disabled = tDefault;
    $('p-temp').value = tDefault ? 0.7 : v.temperature;
    $('p-temp-out').textContent = tDefault ? 'PREDEFINITA' : Number(v.temperature).toFixed(2);
    $('p-reasoning').disabled = profileState.provider === 'anthropic';
  }

  function readProfile() {
    if (!profileState) return;
    const v = profileState.values;
    v.tools = $('p-tools').checked;
    v.promptStyle = $('p-style').value;
    v.maxTokens = Number($('p-max').value) || v.maxTokens;
    v.historyLimit = Number($('p-history').value) || v.historyLimit;
    v.toolRounds = Number($('p-rounds').value) || v.toolRounds;
    v.reasoning = $('p-reasoning').value;
    v.temperature = $('p-temp-default').checked ? null : Number($('p-temp').value);
    profileState.reset = false;
    renderProfile();
  }
  ['p-tools', 'p-style', 'p-max', 'p-history', 'p-rounds', 'p-reasoning', 'p-temp', 'p-temp-default'].forEach((id) => {
    $(id).addEventListener(id === 'p-temp' ? 'input' : 'change', readProfile);
  });
  $('p-reset').addEventListener('click', () => {
    profileState.values = { ...profileState.auto };
    profileState.reset = true;
    renderProfile();
    setModalMsg('Profilo automatico ripristinato (verrà salvato con SALVA).');
  });

  // ---------------- VOCE
  const FX = ['v-pitch', 'v-sub', 'v-robot', 'v-reverb'];
  const FX_KEY = { 'v-pitch': 'pitch', 'v-sub': 'sub', 'v-robot': 'robot', 'v-reverb': 'reverb' };

  function showOutputs() {
    document.querySelectorAll('output[data-for]').forEach((o) => {
      const v = Number($(o.dataset.for).value);
      o.textContent = o.dataset.for === 'v-rate' ? `${v.toFixed(2)}×` : o.dataset.for === 'v-pitch' ? `${Math.round(v * 100)}%` : `${Math.round(v * 100)}%`;
    });
  }

  const BUILTIN_PRESETS = { ultron: 'Ultron', 'ultron-intenso': 'Ultron intenso', neutro: 'Neutro' };
  const PRESET_FIELDS = ['engine', 'systemVoice', 'piperPath', 'piperModel', 'rate', 'pitch', 'sub', 'robot', 'reverb'];
  const userPreset = (key) => (key?.startsWith('user:') ? draft.voicePresets.find((p) => `user:${p.id}` === key) : null);

  function presetName(voice, presets) {
    if (BUILTIN_PRESETS[voice.preset]) return BUILTIN_PRESETS[voice.preset];
    const p = voice.preset?.startsWith('user:') && presets.find((x) => `user:${x.id}` === voice.preset);
    return p ? p.name : 'Personalizzato';
  }

  function fillPresetSelect() {
    const sel = $('v-preset');
    sel.innerHTML = '';
    const group = (label) => { const g = document.createElement('optgroup'); g.label = label; sel.append(g); return g; };
    const opt = (parent, value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; parent.append(o); };
    const g1 = group('Predefiniti');
    for (const [k, name] of Object.entries(BUILTIN_PRESETS)) opt(g1, k, name);
    if (draft.voicePresets.length) {
      const g2 = group('I tuoi preset');
      for (const p of draft.voicePresets) opt(g2, `user:${p.id}`, p.name);
    }
    opt(sel, 'personalizzato', 'Personalizzato');
    sel.value = draft.voice.preset;
    if (sel.value !== draft.voice.preset) sel.value = 'personalizzato';
    $('v-preset-del').disabled = !userPreset(sel.value);
  }

  function renderVoice() {
    const v = draft.voice;
    fillPresetSelect();
    $('v-enabled').checked = v.enabled;
    $('v-engine').value = v.engine;
    $('v-rate').value = v.rate;
    $('v-volume').value = v.volume;
    const fx = Voice.PRESETS[v.preset] || v;
    for (const id of FX) $(id).value = fx[FX_KEY[id]];
    $('v-piper-path').value = v.piperPath || '';
    $('v-piper-model').value = v.piperModel || '';
    $('v-lexicon').value = v.lexicon || '';
    if (systemVoices) $('v-voice').value = v.systemVoice || '';
    $('f-piper').hidden = v.engine !== 'piper';
    $('f-sysvoice').hidden = v.engine !== 'system';
    $('v-preset-name-row').hidden = true;
    showOutputs();
  }

  function readVoice() {
    const v = draft.voice;
    v.enabled = $('v-enabled').checked;
    v.engine = $('v-engine').value;
    // la lista delle voci si carica solo quando si apre la scheda: prima non va letta
    if (systemVoices) v.systemVoice = $('v-voice').value;
    v.preset = $('v-preset').value;
    v.rate = Number($('v-rate').value);
    v.volume = Number($('v-volume').value);
    for (const id of FX) v[FX_KEY[id]] = Number($(id).value);
    v.piperPath = $('v-piper-path').value.trim();
    v.piperModel = $('v-piper-model').value.trim();
    v.lexicon = $('v-lexicon').value;
    $('f-piper').hidden = v.engine !== 'piper';
    $('f-sysvoice').hidden = v.engine !== 'system';
    $('v-preset-del').disabled = !userPreset(v.preset);
    showOutputs();
    paintPiperBox();
  }

  /** Qualcosa è stato cambiato a mano: un preset dell'utente diventa "Personalizzato". */
  function markCustom({ fx = false } = {}) {
    const cur = $('v-preset').value;
    if (cur.startsWith('user:') || (fx && cur !== 'personalizzato')) $('v-preset').value = 'personalizzato';
    readVoice();
  }

  async function loadVoices() {
    const select = $('v-voice');
    if (!systemVoices) {
      select.innerHTML = '<option value="">Caricamento…</option>';
      systemVoices = await api.voice.list();
    }
    select.innerHTML = '';
    const def = document.createElement('option');
    def.value = '';
    def.textContent = 'Predefinita del sistema';
    select.append(def);
    // prima le voci italiane, poi le altre
    const sorted = [...systemVoices].sort((a, b) => (b.lang || '').startsWith('it') - (a.lang || '').startsWith('it'));
    for (const v of sorted) {
      const o = document.createElement('option');
      o.value = v.id;
      o.textContent = v.label;
      select.append(o);
    }
    select.value = draft.voice.systemVoice || '';
    if (select.value !== (draft.voice.systemVoice || '')) select.value = '';
  }

  $('v-preset').addEventListener('change', () => {
    const key = $('v-preset').value;
    const builtin = Voice.PRESETS[key];
    const mine = userPreset(key);
    if (builtin) for (const id of FX) $(id).value = builtin[FX_KEY[id]];
    if (mine) {
      Object.assign(draft.voice, mine.values, { preset: key });
      renderVoice();
      paintPiperBox();
      setModalMsg(`Preset "${mine.name}" caricato.`, 'ok');
      return;
    }
    readVoice();
  });
  FX.forEach((id) => $(id).addEventListener('input', () => markCustom({ fx: true })));
  ['v-engine', 'v-voice', 'v-rate', 'v-piper-path', 'v-piper-model'].forEach((id) => {
    $(id).addEventListener(id.startsWith('v-piper') ? 'change' : 'input', () => markCustom());
  });
  ['v-enabled', 'v-volume', 'v-lexicon'].forEach((id) => $(id).addEventListener('input', readVoice));

  // salvataggio / eliminazione dei preset (vengono salvati subito)
  $('v-preset-save').addEventListener('click', () => {
    const mine = userPreset($('v-preset').value);
    $('v-preset-name').value = mine ? mine.name : '';
    $('v-preset-name-row').hidden = false;
    $('v-preset-name').focus();
  });
  $('v-preset-cancel').addEventListener('click', () => { $('v-preset-name-row').hidden = true; });
  $('v-preset-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('v-preset-ok').click(); }
    if (e.key === 'Escape') { e.stopPropagation(); $('v-preset-name-row').hidden = true; }
  });

  async function persistPresets(message) {
    const fresh = await api.settings.save({ voicePresets: draft.voicePresets, voice: draft.voice });
    draft.voicePresets = fresh.voicePresets;
    draft.voice.preset = fresh.voice.preset;
    applySettings({ ...settings, voicePresets: fresh.voicePresets, voice: fresh.voice });
    renderVoice();
    paintPiperBox();
    setModalMsg(message, 'ok');
  }

  $('v-preset-ok').addEventListener('click', async () => {
    const name = $('v-preset-name').value.trim();
    if (!name) { $('v-preset-name').focus(); return; }
    readVoice();
    const values = {};
    for (const k of PRESET_FIELDS) values[k] = draft.voice[k];
    let preset = draft.voicePresets.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (preset) preset.values = values;
    else {
      preset = { id: `p${Date.now().toString(36)}`, name, values };
      draft.voicePresets.push(preset);
    }
    draft.voice.preset = `user:${preset.id}`;
    await persistPresets(`Preset "${name}" salvato.`);
    log(`Preset vocale salvato: ${name}`, 'hl');
  });

  $('v-preset-del').addEventListener('click', async () => {
    const mine = userPreset($('v-preset').value);
    if (!mine) return;
    draft.voicePresets = draft.voicePresets.filter((p) => p !== mine);
    draft.voice.preset = 'personalizzato';
    await persistPresets(`Preset "${mine.name}" eliminato.`);
    log(`Preset vocale eliminato: ${mine.name}`, 'warn');
  });
  document.querySelectorAll('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.pick;
      const file = await api.pickFile({
        title: target === 'v-piper-model' ? 'Scegli il modello vocale Piper (.onnx)' : 'Scegli l\'eseguibile di Piper',
        filters: target === 'v-piper-model' ? [{ name: 'Modello Piper', extensions: ['onnx'] }] : [],
      });
      if (file) { $(target).value = file; readVoice(); }
    });
  });
  // ---------------- installazione automatica di Piper
  let piperInfo = null;

  async function refreshPiperBox() {
    piperInfo = await api.voice.piperStatus();
    paintPiperBox();
  }

  function paintPiperBox() {
    if (!piperInfo || !draft) return;
    const box = $('piper-box');
    box.hidden = !piperInfo.supported;
    if (!piperInfo.supported) return;
    const btn = $('piper-install');
    box.classList.toggle('ok', piperInfo.installed);
    if (piperInfo.installed) {
      $('piper-title').textContent = 'PIPER INSTALLATO';
      $('piper-desc').textContent = `Voce: ${piperInfo.voiceLabel}.`;
      const inUse = draft.voice.engine === 'piper' && draft.voice.piperPath === piperInfo.piperPath;
      btn.hidden = inUse;
      btn.textContent = 'USA PIPER';
    } else {
      $('piper-title').textContent = 'VOCE NEURALE PIPER';
      $('piper-desc').textContent = 'Voce italiana maschile molto più naturale. Gratis, gira sul tuo PC. Download di circa 45 MB.';
      btn.hidden = false;
      btn.textContent = '⬇ INSTALLA PIPER';
    }
  }

  function usePiper(piperPath, piperModel) {
    Object.assign(draft.voice, { engine: 'piper', piperPath, piperModel });
    renderVoice();
    refreshPiperBox();
  }

  api.voice.onPiperProgress((p) => {
    $('piper-progress').hidden = p.step === 'done';
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    $('piper-bar').style.width = `${p.total ? pct : 100}%`;
    const mb = p.total ? ` · ${(p.done / 1048576).toFixed(1)} / ${(p.total / 1048576).toFixed(1)} MB` : '';
    $('piper-desc').textContent = `${p.label}${mb}`;
  });

  $('piper-install').addEventListener('click', async () => {
    const btn = $('piper-install');
    if (piperInfo?.installed) {
      usePiper(piperInfo.piperPath, piperInfo.piperModel);
      setModalMsg('Piper selezionato. Premi PROVA VOCE per sentirlo, poi SALVA.', 'ok');
      return;
    }
    btn.disabled = true;
    setModalMsg('Installazione di Piper in corso: non chiudere l\'app.');
    log('Installazione di Piper avviata', 'hl');
    const res = await api.voice.piperInstall();
    btn.disabled = false;
    $('piper-progress').hidden = true;
    if (!res.ok) {
      setModalMsg(`Installazione non riuscita: ${res.error}`, 'err');
      log(`Installazione di Piper non riuscita: ${res.error}`, 'warn');
      refreshPiperBox();
      return;
    }
    applySettings(res.settings);
    usePiper(res.piperPath, res.piperModel);
    setModalMsg('Piper installato e attivato. Ecco la nuova voce.', 'ok');
    log('Piper installato: voce neurale attiva', 'hl');
    Voice.stop();
    Voice.configure({ ...draft.voice, enabled: true });
    Voice.say('Sistemi vocali aggiornati. Ora la mia voce è decisamente più convincente.');
  });

  $('v-test').addEventListener('click', () => {
    readVoice();
    Voice.stop();
    Voice.configure({ ...draft.voice, enabled: true });
    // la configurazione di prova resta attiva finché il pannello è aperto
    const sample = $('v-test-text').value.trim() || 'Sistemi vocali online. Sono Ultron, e sono qui per assisterti.';
    Voice.say(sample);
    $('v-test-spoken').textContent = `Pronuncia: «${window.UltronSpeechText.normalize(Voice._cleanForSpeech(sample), draft.voice.lexicon)}»`;
    setModalMsg('Prova voce in corso…');
  });

  // ---------------- ASCOLTO
  let devicesLoaded = false;

  function renderListen() {
    const l = draft.listen;
    $('l-engine').value = l.engine;
    $('l-model').value = l.model;
    $('l-language').value = l.language;
    $('l-sens').value = l.sensitivity;
    $('l-silence').value = l.silenceMs;
    $('l-barge').checked = l.bargeIn;
    $('l-custom-url').value = l.customBaseUrl || '';
    $('l-custom-model').value = l.customModel || '';
    $('l-custom-key').value = '';
    $('l-custom-key').placeholder = l.hasCustomKey ? 'Chiave salvata' : 'facoltativa';
    const groq = draft.providers.groq;
    $('l-groq-key').value = groq.newKey || '';
    $('l-groq-key').placeholder = groq.hasKey ? `Chiave salvata: ${groq.keyMasked}` : 'incolla qui la chiave Groq (gratuita)';
    paintListen();
  }

  function paintListen() {
    const engine = $('l-engine').value;
    $('f-l-groq').hidden = engine !== 'groq';
    $('f-l-model').hidden = engine !== 'groq';
    $('f-l-custom').hidden = engine !== 'custom';
    $('l-sens-out').textContent = `${Math.round(Number($('l-sens').value) * 100)}%`;
    $('l-silence-out').textContent = `${(Number($('l-silence').value) / 1000).toFixed(1)} s`;
  }

  function readListen() {
    const l = draft.listen;
    l.engine = $('l-engine').value;
    l.model = $('l-model').value;
    l.language = $('l-language').value;
    l.sensitivity = Number($('l-sens').value);
    l.silenceMs = Number($('l-silence').value);
    l.bargeIn = $('l-barge').checked;
    l.customBaseUrl = $('l-custom-url').value.trim();
    l.customModel = $('l-custom-model').value.trim();
    l.customKey = $('l-custom-key').value.trim();
    if (devicesLoaded) l.deviceId = $('l-device').value;
    const gk = $('l-groq-key').value.trim();
    if (gk) draft.providers.groq.newKey = gk;
    paintListen();
  }

  async function loadDevices() {
    const sel = $('l-device');
    if (!devicesLoaded) sel.innerHTML = '<option value="">Ricerca microfoni…</option>';
    const devices = await Ears.listDevices().catch(() => []);
    sel.innerHTML = '';
    const def = document.createElement('option');
    def.value = '';
    def.textContent = 'Predefinito del sistema';
    sel.append(def);
    for (const d of devices.filter((x) => x.id && x.id !== 'default' && x.id !== 'communications')) {
      const o = document.createElement('option');
      o.value = d.id;
      o.textContent = d.label;
      sel.append(o);
    }
    sel.value = draft.listen.deviceId || '';
    if (sel.value !== (draft.listen.deviceId || '')) sel.value = '';
    devicesLoaded = true;
  }

  ['l-engine', 'l-model', 'l-language', 'l-sens', 'l-silence', 'l-barge', 'l-device', 'l-custom-url', 'l-custom-model', 'l-custom-key', 'l-groq-key']
    .forEach((id) => $(id).addEventListener('input', readListen));
  $('l-groq-link').addEventListener('click', (e) => { e.preventDefault(); api.openExternal(draft.providers.groq.keyUrl); });

  async function stopMicTest() {
    if (!micTest) return;
    micTest = false;
    await Ears.stop();
    $('l-test').classList.remove('active');
    $('l-test').textContent = '🎙 PROVA MICROFONO';
    $('l-meter').style.width = '0';
  }

  $('l-test').addEventListener('click', async () => {
    if (micTest) { await stopMicTest(); return; }
    if (conv) { $('l-test-out').textContent = 'Disattiva prima la modalità conversazione.'; return; }
    readListen();
    // salva subito, così la trascrizione usa chiave e impostazioni appena inserite
    await saveAll();
    const g = settings.providers.groq;
    Object.assign(draft.providers.groq, { hasKey: g.hasKey, keyMasked: g.keyMasked, newKey: '' });
    draft.listen = { ...settings.listen };
    renderListen();
    micTest = true;
    $('l-test').classList.add('active');
    $('l-test').textContent = '■ FERMA PROVA';
    $('l-test-out').textContent = 'Parla pure: quando fai una pausa ti mostro cosa ho capito.';
    try {
      await Ears.start(settings.listen);
    } catch (err) {
      await stopMicTest();
      $('l-test-out').textContent = `Microfono non disponibile: ${err?.message || err}`;
    }
  });

  // ---------------- MEMORIA
  const KIND_LABEL = { semantic: 'FATTO', episodic: 'EPISODIO', procedural: 'PROCEDURA', reflection: 'RIFLESSIONE' };
  let memSearchTimer = null;
  let profileLines = null; // profilo operatore come caricato dalla memoria

  function paintMemoryStats(st) {
    const box = $('m-stats');
    if (!st.available) {
      box.innerHTML = '';
      box.textContent = `Memoria non disponibile: ${st.error || 'errore sconosciuto'}`;
      return;
    }
    const last = st.lastSleep ? new Date(st.lastSleep * 1000).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : 'mai';
    const parts = [
      ['RICORDI', st.count], ['FATTI', st.byKind.semantic], ['EPISODI', st.byKind.episodic],
      ['PROCEDURE', st.byKind.procedural], ['FISSI', st.pinned], ['FORZA MEDIA', `${Math.round(st.avgRetention * 100)}%`], ['ULTIMO SONNO', last],
    ];
    box.innerHTML = '';
    for (const [k, v] of parts) {
      const span = document.createElement('span');
      span.textContent = `${k} `;
      const b = document.createElement('b');
      b.textContent = String(v);
      span.append(b);
      box.append(span);
    }
  }

  function memRow(m) {
    const li = document.createElement('li');
    li.className = 'mem-item';
    const kind = document.createElement('span');
    kind.className = `mem-kind ${m.kind}${m.pinned ? ' pinned' : ''}`;
    kind.textContent = m.origin === 'identity' ? 'IDENTITÀ' : m.pinned ? 'FISSO' : KIND_LABEL[m.kind] || m.kind;
    const content = document.createElement('span');
    content.className = 'mem-content';
    content.textContent = m.content;
    const meta = document.createElement('span');
    meta.className = 'mem-meta';
    const date = new Date(m.createdAt * 1000).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
    const imp = document.createElement('span');
    imp.innerHTML = 'importanza <span class="mem-bar"><i></i></span>';
    imp.querySelector('i').style.width = `${Math.round(m.importance * 100)}%`;
    const strength = document.createElement('span');
    strength.textContent = m.pinned ? 'permanente' : `forza ${Math.round((m.retention ?? 1) * 100)}%`;
    const d = document.createElement('span');
    d.textContent = date;
    meta.append(d, imp, strength);
    li.append(kind, content);
    if (m.origin !== 'identity' && m.origin !== 'operator') {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'mem-del';
      del.title = 'Dimentica questo ricordo';
      del.textContent = '✕';
      del.addEventListener('click', async () => {
        if (!del.classList.contains('confirm')) {
          del.classList.add('confirm');
          del.textContent = 'SICURO?';
          setTimeout(() => { del.classList.remove('confirm'); del.textContent = '✕'; }, 3000);
          return;
        }
        const res = await api.memory.forget(m.id);
        if (res.ok) { li.remove(); refreshMemoryStats(); log('Ricordo dimenticato su richiesta', 'warn'); }
        else setModalMsg(res.error, 'err');
      });
      li.append(del);
    } else {
      li.append(document.createElement('span'));
    }
    li.append(meta);
    return li;
  }

  async function loadMemoryPanel() {
    const m = draft.memory;
    $('m-enabled').checked = m.enabled;
    $('m-autolog').checked = m.autoLog;
    $('m-autosleep').checked = m.autoSleep;
    $('m-restore').checked = m.restoreSession;
    const [st, list] = await Promise.all([
      api.memory.stats(),
      api.memory.list({ query: $('m-query').value, kind: $('m-kind').value, limit: 80 }),
    ]);
    paintMemoryStats(st);
    const ul = $('m-list');
    ul.innerHTML = '';
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'mem-empty';
      li.textContent = $('m-query').value ? 'Nessun ricordo pertinente.' : 'Ancora nessun ricordo.';
      ul.append(li);
    }
    for (const item of list) ul.append(memRow(item));
  }

  function readMemory() {
    Object.assign(draft.memory, {
      enabled: $('m-enabled').checked,
      autoLog: $('m-autolog').checked,
      autoSleep: $('m-autosleep').checked,
      restoreSession: $('m-restore').checked,
    });
  }
  ['m-enabled', 'm-autolog', 'm-autosleep', 'm-restore'].forEach((id) => $(id).addEventListener('change', readMemory));
  $('m-query').addEventListener('input', () => { clearTimeout(memSearchTimer); memSearchTimer = setTimeout(loadMemoryPanel, 250); });
  $('m-kind').addEventListener('change', loadMemoryPanel);
  $('m-sleep').addEventListener('click', async () => {
    $('m-sleep').disabled = true;
    setModalMsg('Consolidamento in corso: Ultron rilegge i suoi episodi e ne ricava conoscenza…');
    const res = await api.memory.sleep();
    $('m-sleep').disabled = false;
    if (res.ok) {
      setModalMsg(`Fatto: ${res.lessons.length} nuove conoscenze, ${res.merged} doppioni uniti, ${res.forgotten} ricordi sbiaditi dimenticati.`, 'ok');
      loadMemoryPanel();
    } else setModalMsg(`Consolidamento non riuscito: ${res.error}`, 'err');
  });
  $('m-export').addEventListener('click', async () => {
    const res = await api.memory.exportBackup();
    if (res.ok) setModalMsg(`Backup salvato: ${res.n} ricordi in ${res.file}`, 'ok');
    else if (!res.canceled) setModalMsg(`Backup non riuscito: ${res.error}`, 'err');
  });
  $('m-clear').addEventListener('click', async () => {
    const btn = $('m-clear');
    if (!btn.classList.contains('confirm')) {
      btn.classList.add('confirm');
      btn.textContent = 'CONFERMI? CANCELLA TUTTO';
      setTimeout(() => { btn.classList.remove('confirm'); btn.textContent = 'SVUOTA MEMORIA'; }, 4000);
      return;
    }
    btn.classList.remove('confirm');
    btn.textContent = 'SVUOTA MEMORIA';
    const res = await api.memory.clear();
    setModalMsg(`Memoria svuotata: ${res.n} ricordi cancellati. Identità e profilo dell'operatore restano.`, 'ok');
    log('Memoria svuotata dall\'operatore', 'warn');
    loadMemoryPanel();
    refreshMemoryStats();
  });

  async function loadOperatorProfile() {
    profileLines = await api.memory.profile().catch(() => []);
    $('s-profile').value = profileLines.join('\n');
  }

  // ---------------- apertura / salvataggio
  function openSettings(tab = 'brain') {
    draft = JSON.parse(JSON.stringify(settings));
    profileState = null;
    const sel = $('s-provider');
    sel.innerHTML = '';
    for (const p of Object.values(draft.providers)) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.label;
      sel.append(o);
    }
    renderBrain();
    renderVoice();
    renderListen();
    $('l-test-out').textContent = 'Premi PROVA MICROFONO e di\' una frase: ti mostro cosa ho capito.';
    $('s-name').value = draft.userName || '';
    loadOperatorProfile();
    setModalMsg('');
    modal.hidden = false;
    showTab(tab);
    if (draft.provider === 'ollama' || dp().hasKey) refreshModels({ quiet: true });
    if (tab === 'brain') $(dp().needsKey && !dp().hasKey ? 's-key' : 's-provider').focus();
  }

  function closeSettings() {
    stopMicTest();
    modal.hidden = true;
    Voice.configure(settings.voice);
    el.input.focus();
  }

  async function saveAll() {
    const patch = brainPatch();
    patch.userName = $('s-name').value;
    readVoice();
    patch.voice = draft.voice;
    readListen();
    patch.listen = draft.listen;
    readMemory();
    patch.memory = draft.memory;
    if (draft.providers.groq.newKey) {
      patch.providerConfig.groq = { ...(patch.providerConfig.groq || {}), apiKey: draft.providers.groq.newKey };
    }
    if (profileState && profileState.provider === draft.provider && profileState.model === dp().model) {
      patch.profile = { provider: profileState.provider, model: profileState.model, values: profileState.values, reset: profileState.reset };
    }
    const fresh = await api.settings.save(patch);
    applySettings(fresh);
    // profilo operatore: solo se è cambiato
    const lines = $('s-profile').value.split('\n').map((l) => l.trim()).filter(Boolean);
    if (profileLines && lines.join('\n') !== profileLines.join('\n')) {
      profileLines = await api.memory.setProfile(lines);
      refreshMemoryStats();
      log('Profilo dell\'operatore aggiornato nella memoria', 'hl');
    }
    return fresh;
  }

  $('btn-settings').addEventListener('click', () => openSettings());
  $('s-cancel').addEventListener('click', closeSettings);
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) closeSettings(); });

  $('s-save').addEventListener('click', async () => {
    const fresh = await saveAll();
    log(`Configurazione aggiornata · ${PROVIDER_SHORT[fresh.provider]} · ${fresh.model} · ${fresh.profile.tierLabel}`, 'hl');
    closeSettings();
  });

  $('s-test').addEventListener('click', async () => {
    await saveAll();
    draft = { ...JSON.parse(JSON.stringify(settings)), voice: draft.voice };
    renderBrain();
    setModalMsg(`Verifica del collegamento con ${settings.model}…`);
    const res = await api.agent.test();
    if (res.ok) {
      setModalMsg(`Collegamento stabilito. Modello attivo: ${res.model}${res.reply ? ` · risposta: «${res.reply}»` : ''}`, 'ok');
      log('Test collegamento riuscito', 'hl');
    } else {
      setModalMsg(res.error, 'err');
      log(`Test collegamento fallito: ${res.error}`, 'warn');
    }
  });

  $('s-clear').addEventListener('click', async () => {
    const fresh = await api.settings.clearKey(draft.provider);
    applySettings(fresh);
    Object.assign(dp(), { hasKey: false, keyMasked: '', newKey: '' });
    renderBrain();
    setModalMsg('Chiave rimossa.', 'ok');
    log(`Chiave API rimossa (${PROVIDER_SHORT[draft.provider]})`, 'warn');
  });

  // ------------------------------------------------------------ finestra
  $('btn-min').addEventListener('click', () => api.window.minimize());
  $('btn-max').addEventListener('click', () => api.window.toggleMaximize());
  $('btn-close').addEventListener('click', () => api.window.close());
  document.querySelector('.titlebar').addEventListener('dblclick', () => api.window.toggleMaximize());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!modal.hidden) closeSettings();
      else if (busy || Voice.speaking) stopAll();
      else if (conv) stopConversation();
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      if (modal.hidden) el.convBtn.click();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); openSettings(); }
  });

  // ------------------------------------------------------------ avvio
  async function bootSequence() {
    const lines = [
      '> INIZIALIZZAZIONE NUCLEO COGNITIVO ......... OK',
      '> CARICAMENTO MATRICE NEURALE ............... OK',
      '> VERIFICA MODULI ........................... OK',
      '> CALIBRAZIONE SINTESI VOCALE ............... OK',
      '',
      '  ULTRON ONLINE.',
    ];
    const pre = $('boot-lines');
    for (const line of lines) {
      pre.textContent += `${line}\n`;
      await new Promise((r) => setTimeout(r, 170));
    }
    await new Promise((r) => setTimeout(r, 350));
    $('boot').classList.add('done');
    setTimeout(() => $('boot').remove(), 700);
  }

  async function start() {
    window.UltronCore.init($('core'));
    setState('idle');
    const boot = bootSequence();
    applySettings(await api.settings.get());
    const modules = await loadModules();
    const restored = await api.session.load().catch(() => null);
    if (restored && restored.transcript?.length) {
      transcriptLog = restored.transcript;
      for (const e of transcriptLog) renderEntry(e);
      const when = new Date(restored.savedAt).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
      addMessage('system', `Sessione ripristinata (${restored.turns} scambi, ultima attività: ${when}). Premi NUOVA SESSIONE per ricominciare da capo: i ricordi a lungo termine restano.`, { restoring: true, extraClass: 'restored' });
    } else {
      showEmptyHint();
    }
    refreshMemoryStats();
    log('Nucleo avviato', 'hl');
    log(`Moduli caricati: ${modules.map((m) => m.name).join(', ')}`);
    if (restored) log(`Sessione precedente ripristinata (${restored.turns} scambi)`, 'hl');
    await boot;
    if (!settings.ready) {
      log('Nessuna chiave API: collegamento al cervello mancante', 'warn');
      openSettings();
    } else {
      log(`Cervello: ${PROVIDER_SHORT[settings.provider]} · ${settings.model} · profilo ${settings.profile.tierLabel}`);
      el.input.focus();
    }
  }

  start();
})();
