'use strict';

(function () {
  const api = window.ultron;
  const md = window.UltronMarkdown;
  const Voice = window.UltronVoice;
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
  const usage = { in: 0, out: 0 };
  const sessionStart = Date.now();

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
  }

  function renderSegment(msg) {
    msg.seg.innerHTML = md.render(msg.segText);
  }

  function addMessage(role, text, { streaming = false } = {}) {
    clearEmptyHint();
    const node = document.createElement('div');
    node.className = `msg ${role}${streaming ? ' streaming' : ''}`;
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
    const msg = { node, body, seg: null, segText: '', hasContent: false };
    if (role === 'ultron') {
      newSegment(msg);
      if (text) { msg.segText = text; renderSegment(msg); }
    } else {
      body.textContent = text;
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
    $('t-voice').textContent = v.enabled ? `${ENGINE_LABEL[v.engine]} · ${v.preset.toUpperCase()}` : 'DISATTIVA';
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
    Voice.configure(settings.voice);
    updateTelemetry();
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
      el.status.textContent = level > 0.02 || Voice.speaking ? 'TRASMISSIONE VOCALE' : STATUS_LABEL.idle;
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
    current.hasContent = true;
    Voice.feed(delta);
    if (!Voice.enabled) window.UltronCore.pulse(Math.min(1.5, delta.length / 8));
    queueRender();
  });

  api.agent.onTool((ev) => {
    if (!current) return;
    if (ev.phase === 'start') {
      const chip = document.createElement('div');
      chip.className = 'tool-chip running';
      chip.dataset.id = ev.id;
      chip.textContent = `MODULO ▸ ${ev.name}`;
      renderSegment(current); // chiude il testo scritto finora
      current.body.append(chip);
      current.hasContent = true;
      newSegment(current); // il testo successivo va dopo il chip
      log(`Invocazione modulo: ${ev.name}`, 'hl');
      scrollToEnd();
    } else {
      const chip = current.body.querySelector(`[data-id="${CSS.escape(ev.id)}"]`);
      if (chip) {
        chip.classList.remove('running');
        chip.textContent = `MODULO ▸ ${ev.name} — ${ev.ok ? 'COMPLETATO' : 'ERRORE'}`;
      }
      log(`Modulo ${ev.name}: ${ev.ok ? 'completato' : 'errore'}`, ev.ok ? '' : 'warn');
    }
  });

  api.agent.onUsage((u) => {
    usage.in += u.input || 0;
    usage.out += u.output || 0;
    updateTelemetry();
  });

  async function submit(text) {
    if (busy || !text.trim()) return;
    if (!settings?.ready) {
      addMessage('system', 'Il cervello di Ultron non è configurato: manca la chiave API. Apri le impostazioni.');
      openSettings();
      return;
    }

    Voice.stop();
    addMessage('user', text);
    el.input.value = '';
    autoGrow();
    setBusy(true);
    current = addMessage('ultron', '', { streaming: true });
    sentAt = performance.now();
    firstTokenAt = 0;
    Voice.begin();
    log(`Comando ricevuto (${text.length} caratteri)`);

    const res = await api.agent.send(text);
    const finished = current;
    current = null;
    finished.node.classList.remove('streaming');
    renderSegment(finished);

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
    setBusy(false);
    setState('idle');
    el.input.focus();
  }

  function stopAll() {
    Voice.stop();
    api.agent.stop();
    el.stop.hidden = !busy;
  }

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

  function renderVoice() {
    const v = draft.voice;
    $('v-enabled').checked = v.enabled;
    $('v-engine').value = v.engine;
    $('v-preset').value = v.preset;
    $('v-rate').value = v.rate;
    $('v-volume').value = v.volume;
    const fx = Voice.PRESETS[v.preset] || v;
    for (const id of FX) $(id).value = fx[FX_KEY[id]];
    $('v-piper-path').value = v.piperPath || '';
    $('v-piper-model').value = v.piperModel || '';
    $('f-piper').hidden = v.engine !== 'piper';
    $('f-sysvoice').hidden = v.engine !== 'system';
    showOutputs();
  }

  function readVoice() {
    const v = draft.voice;
    v.enabled = $('v-enabled').checked;
    v.engine = $('v-engine').value;
    v.systemVoice = $('v-voice').value;
    v.preset = $('v-preset').value;
    v.rate = Number($('v-rate').value);
    v.volume = Number($('v-volume').value);
    for (const id of FX) v[FX_KEY[id]] = Number($(id).value);
    v.piperPath = $('v-piper-path').value.trim();
    v.piperModel = $('v-piper-model').value.trim();
    $('f-piper').hidden = v.engine !== 'piper';
    $('f-sysvoice').hidden = v.engine !== 'system';
    showOutputs();
    paintPiperBox();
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
    const p = Voice.PRESETS[$('v-preset').value];
    if (p) for (const id of FX) $(id).value = p[FX_KEY[id]];
    readVoice();
  });
  FX.forEach((id) => $(id).addEventListener('input', () => { $('v-preset').value = 'personalizzato'; readVoice(); }));
  ['v-enabled', 'v-engine', 'v-voice', 'v-rate', 'v-volume', 'v-piper-path', 'v-piper-model'].forEach((id) => {
    $(id).addEventListener(id.startsWith('v-piper') ? 'change' : 'input', readVoice);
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
    Voice.say('Sistemi vocali online. Sono Ultron, e sono qui per assisterti.');
    setModalMsg('Prova voce in corso…');
  });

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
    $('s-name').value = draft.userName || '';
    setModalMsg('');
    modal.hidden = false;
    showTab(tab);
    if (draft.provider === 'ollama' || dp().hasKey) refreshModels({ quiet: true });
    if (tab === 'brain') $(dp().needsKey && !dp().hasKey ? 's-key' : 's-provider').focus();
  }

  function closeSettings() {
    modal.hidden = true;
    Voice.configure(settings.voice);
    el.input.focus();
  }

  async function saveAll() {
    const patch = brainPatch();
    patch.userName = $('s-name').value;
    readVoice();
    patch.voice = draft.voice;
    if (profileState && profileState.provider === draft.provider && profileState.model === dp().model) {
      patch.profile = { provider: profileState.provider, model: profileState.model, values: profileState.values, reset: profileState.reset };
    }
    const fresh = await api.settings.save(patch);
    applySettings(fresh);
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
    showEmptyHint();
    log('Nucleo avviato', 'hl');
    log(`Moduli caricati: ${modules.map((m) => m.name).join(', ')}`);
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
