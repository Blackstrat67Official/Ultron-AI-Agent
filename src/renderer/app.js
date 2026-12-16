'use strict';

(function () {
  const api = window.ultron;
  const md = window.UltronMarkdown;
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
      if (text) { msg.segText = text; msg.seg.innerHTML = md.render(text); }
    } else {
      body.textContent = text;
    }
    scrollToEnd();
    return msg;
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
    el.stop.hidden = !value;
  }

  function autoGrow() {
    el.input.style.height = 'auto';
    el.input.style.height = `${Math.min(el.input.scrollHeight, 160)}px`;
  }

  // ------------------------------------------------------------ telemetria
  function updateTelemetry() {
    const link = $('t-link');
    if (settings?.hasApiKey) {
      link.textContent = settings.apiKeyFromEnv ? 'ATTIVO (ENV)' : 'ATTIVO';
      link.className = 'ok';
    } else {
      link.textContent = 'NON CONFIGURATO';
      link.className = 'warn';
    }
    $('t-model').textContent = settings?.model || '—';
    $('t-model').title = settings?.model || '';
    $('t-in').textContent = fmt(usage.in);
    $('t-out').textContent = fmt(usage.out);
  }

  setInterval(() => {
    $('clock').textContent = hhmmss(new Date());
    const s = Math.floor((Date.now() - sessionStart) / 1000);
    $('t-session').textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }, 1000);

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
    window.UltronCore.pulse(Math.min(1.5, delta.length / 8));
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
    usage.in += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    usage.out += u.output_tokens || 0;
    updateTelemetry();
  });

  async function submit(text) {
    if (busy || !text.trim()) return;
    if (!settings?.hasApiKey) {
      addMessage('system', 'Nessuna chiave API configurata. Apri le impostazioni per collegare il nucleo.');
      openSettings();
      return;
    }

    addMessage('user', text);
    el.input.value = '';
    autoGrow();
    setBusy(true);
    current = addMessage('ultron', '', { streaming: true });
    sentAt = performance.now();
    firstTokenAt = 0;
    log(`Comando ricevuto (${text.length} caratteri)`);

    const res = await api.agent.send(text);
    const finished = current;
    current = null;
    finished.node.classList.remove('streaming');
    renderSegment(finished);

    if (!res.ok) {
      if (!finished.hasContent) finished.node.remove();
      if (res.aborted) {
        addMessage('system', 'Elaborazione interrotta.');
        log('Elaborazione interrotta dall\'operatore', 'warn');
      } else if (res.error === 'NO_API_KEY') {
        addMessage('system', 'Nessuna chiave API configurata.');
        openSettings();
      } else {
        addMessage('error', res.error);
        log(`Errore: ${res.error}`, 'warn');
      }
    } else {
      log(`Risposta completata (${(performance.now() - sentAt) / 1000 | 0}s)`);
      if (res.stopReason === 'max_tokens') {
        addMessage('system', 'Risposta troncata: limite di token raggiunto. Puoi aumentarlo nelle impostazioni.');
      }
    }
    setBusy(false);
    setState('idle');
    el.input.focus();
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
  el.stop.addEventListener('click', () => api.agent.stop());

  $('btn-reset').addEventListener('click', async () => {
    await api.agent.reset();
    el.transcript.innerHTML = '';
    usage.in = 0;
    usage.out = 0;
    updateTelemetry();
    showEmptyHint();
    log('Nuova sessione avviata: memoria a breve termine azzerata', 'hl');
  });

  // ------------------------------------------------------------ impostazioni
  const modal = $('settings');
  const sMsg = $('s-msg');

  function setModalMsg(text, kind = '') {
    sMsg.textContent = text;
    sMsg.className = `modal-msg ${kind}`;
  }

  function fillSettingsForm() {
    const select = $('s-model');
    select.innerHTML = '';
    const known = settings.models.some((m) => m.id === settings.model);
    for (const m of settings.models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      select.append(opt);
    }
    select.value = known ? settings.model : settings.models[0].id;
    $('s-model-custom').value = known ? '' : settings.model;
    $('s-max').value = settings.maxTokens;
    $('s-name').value = settings.userName || '';
    $('s-key').value = '';
    $('s-key').placeholder = settings.hasApiKey ? `Chiave salvata: ${settings.apiKeyMasked}` : 'sk-ant-…';
    $('s-key-hint').textContent = settings.apiKeyFromEnv
      ? 'Chiave letta dalla variabile ANTHROPIC_API_KEY: ha la precedenza su quella salvata.'
      : settings.hasApiKey && !settings.keyEncrypted
        ? 'Attenzione: il portachiavi di sistema non è disponibile, la chiave è salvata senza cifratura.'
        : 'La chiave resta su questo computer, cifrata con il portachiavi di sistema.';
    $('s-clear').disabled = !settings.hasApiKey || settings.apiKeyFromEnv;
    setModalMsg('');
  }

  function openSettings() {
    fillSettingsForm();
    modal.hidden = false;
    $(settings.hasApiKey ? 's-model' : 's-key').focus();
  }
  function closeSettings() {
    modal.hidden = true;
    el.input.focus();
  }

  function readForm() {
    const custom = $('s-model-custom').value.trim();
    return {
      apiKey: $('s-key').value.trim(),
      model: custom || $('s-model').value,
      maxTokens: Number($('s-max').value),
      userName: $('s-name').value,
    };
  }

  $('btn-settings').addEventListener('click', openSettings);
  $('s-cancel').addEventListener('click', closeSettings);
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) closeSettings(); });

  $('s-save').addEventListener('click', async () => {
    settings = await api.settings.save(readForm());
    updateTelemetry();
    log(`Configurazione aggiornata · modello ${settings.model}`, 'hl');
    closeSettings();
  });

  $('s-test').addEventListener('click', async () => {
    settings = await api.settings.save(readForm());
    updateTelemetry();
    fillSettingsForm();
    setModalMsg('Verifica del collegamento in corso…');
    const res = await api.agent.test();
    if (res.ok) {
      setModalMsg(`Collegamento stabilito. Modello attivo: ${res.model}`, 'ok');
      log('Test collegamento API riuscito', 'hl');
    } else {
      setModalMsg(res.error, 'err');
      log(`Test collegamento fallito: ${res.error}`, 'warn');
    }
  });

  $('s-clear').addEventListener('click', async () => {
    settings = await api.settings.clearKey();
    updateTelemetry();
    fillSettingsForm();
    setModalMsg('Chiave rimossa.', 'ok');
    log('Chiave API rimossa', 'warn');
  });

  // ------------------------------------------------------------ finestra
  $('btn-min').addEventListener('click', () => api.window.minimize());
  $('btn-max').addEventListener('click', () => api.window.toggleMaximize());
  $('btn-close').addEventListener('click', () => api.window.close());
  document.querySelector('.titlebar').addEventListener('dblclick', () => api.window.toggleMaximize());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!modal.hidden) closeSettings();
      else if (busy) api.agent.stop();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); openSettings(); }
  });

  // ------------------------------------------------------------ avvio
  async function bootSequence() {
    const lines = [
      '> INIZIALIZZAZIONE NUCLEO COGNITIVO ......... OK',
      '> CARICAMENTO MATRICE NEURALE ............... OK',
      '> VERIFICA MODULI ........................... OK',
      '> COLLEGAMENTO INTERFACCIA .................. OK',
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
    settings = await api.settings.get();
    updateTelemetry();
    const modules = await loadModules();
    showEmptyHint();
    log('Nucleo avviato', 'hl');
    log(`Moduli caricati: ${modules.map((m) => m.name).join(', ')}`);
    await boot;
    if (!settings.hasApiKey) {
      log('Nessuna chiave API: collegamento al nucleo mancante', 'warn');
      openSettings();
    } else {
      log(`Collegamento API pronto · ${settings.model}`);
      el.input.focus();
    }
  }

  start();
})();
