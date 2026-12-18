'use strict';

/**
 * Renderer markdown minimale e sicuro: tutto il testo viene prima "escapato",
 * poi si applicano solo poche trasformazioni note. Nessun HTML del modello
 * arriva mai al DOM così com'è.
 */
(function () {
  const escapeHtml = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function inline(text) {
    let s = escapeHtml(text);
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => {
      codes.push(c);
      return `\u0000${codes.length - 1}\u0000`;
    });
    s = s
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  }

  // ------------------------------------------------------------ tabelle
  const SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const isRow = (l) => /\|/.test(l) && !/^\s*```/.test(l);

  function splitRow(line) {
    let t = line.trim();
    if (t.startsWith('|')) t = t.slice(1);
    if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < t.length; i += 1) {
      if (t[i] === '\\' && t[i + 1] === '|') { cur += '|'; i += 1; }
      else if (t[i] === '|') { cells.push(cur.trim()); cur = ''; }
      else cur += t[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  const NUM_RE = /^[-+]?[\d.,]+\s?(%|[kKMG]?B|GB|MB|KB|ms|s|°C?|€|\$)?$/;

  function renderTable(header, sep, rows) {
    const aligns = splitRow(sep).map((c) => {
      const l = c.startsWith(':');
      const r = c.endsWith(':');
      return l && r ? 'al-c' : r ? 'al-r' : '';
    });
    const cols = Math.max(header.length, ...rows.map((r) => r.length));
    const cell = (tag, txt, i) => {
      const cls = [aligns[i] || '', tag === 'td' && NUM_RE.test(txt) ? 'num' : ''].filter(Boolean).join(' ');
      return `<${tag}${cls ? ` class="${cls}"` : ''}>${inline(txt || '')}</${tag}>`;
    };
    const head = Array.from({ length: cols }, (_, i) => cell('th', header[i], i)).join('');
    const body = rows.map((r) => `<tr>${Array.from({ length: cols }, (_, i) => cell('td', r[i], i)).join('')}</tr>`).join('');
    const meta = `${rows.length} ${rows.length === 1 ? 'RIGA' : 'RIGHE'} × ${cols} COL`;
    return `<div class="md-table"><div class="md-table-head"><span>◇ DATI</span><span>${meta}</span></div>`
      + `<div class="md-table-scroll"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></div>`;
  }

  // ------------------------------------------------------------ documento
  function render(src) {
    const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let para = [];
    let list = null; // { type: 'ul' | 'ol', items: [] }
    let quote = [];

    const flushPara = () => {
      if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
      para = [];
    };
    const flushList = () => {
      if (list) out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.type}>`);
      list = null;
    };
    const flushQuote = () => {
      if (quote.length) out.push(`<blockquote>${render(quote.join('\n'))}</blockquote>`);
      quote = [];
    };
    const flushAll = () => { flushPara(); flushList(); flushQuote(); };

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];

      // blocco di codice (con etichetta del linguaggio)
      const fence = line.match(/^\s*```\s*([\w+#.-]*)/);
      if (fence) {
        flushAll();
        const lang = fence[1];
        const code = [];
        i += 1;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i += 1; }
        const label = lang ? `<span class="md-code-lang">${escapeHtml(lang.toUpperCase())}</span>` : '';
        out.push(`<div class="md-code">${label}<pre><code>${escapeHtml(code.join('\n'))}</code></pre></div>`);
        continue;
      }

      // tabella: riga di intestazione + riga separatrice
      if (isRow(line) && i + 1 < lines.length && SEP_RE.test(lines[i + 1])) {
        flushAll();
        const header = splitRow(line);
        const sep = lines[i + 1];
        const rows = [];
        i += 2;
        while (i < lines.length && isRow(lines[i]) && lines[i].trim()) { rows.push(splitRow(lines[i])); i += 1; }
        i -= 1;
        out.push(renderTable(header, sep, rows));
        continue;
      }

      const q = line.match(/^\s*>\s?(.*)$/);
      if (q) { flushPara(); flushList(); quote.push(q[1]); continue; }
      flushQuote();

      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushAll(); out.push('<hr>'); continue; }

      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushAll();
        const n = Math.min(h[1].length, 3);
        out.push(`<h${n}>${inline(h[2])}</h${n}>`);
        continue;
      }

      const ul = line.match(/^\s*[-*•+]\s+(.*)$/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        const type = ul ? 'ul' : 'ol';
        if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
        list.items.push((ul || ol)[1]);
        continue;
      }

      if (!line.trim()) { flushAll(); continue; }
      flushList();
      para.push(line);
    }
    flushAll();
    return out.join('');
  }

  window.UltronMarkdown = { render, escapeHtml };
})();
