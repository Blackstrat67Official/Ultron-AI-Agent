'use strict';

/**
 * Prepara il testo per la sintesi vocale italiana:
 *  - dizionario di pronuncia dell'operatore (ha la precedenza su tutto)
 *  - parole straniere e nomi di marchi riscritti "all'italiana"
 *  - sigle compitate con i nomi italiani delle lettere (CPU → ci pi u)
 *  - unità di misura, numeri decimali, orari e simboli in parole
 */
(function () {
  const LETTERS = {
    A: 'a', B: 'bi', C: 'ci', D: 'di', E: 'e', F: 'effe', G: 'gi', H: 'acca', I: 'i', J: 'i lunga',
    K: 'cappa', L: 'elle', M: 'emme', N: 'enne', O: 'o', P: 'pi', Q: 'cu', R: 'erre', S: 'esse',
    T: 'ti', U: 'u', V: 'vu', W: 'doppia vu', X: 'ics', Y: 'ipsilon', Z: 'zeta',
  };

  // Sigle che si leggono come parole.
  const WORD_ACRONYMS = new Set([
    'RAM', 'ROM', 'NASA', 'LED', 'FIAT', 'NATO', 'ONU', 'ANSA', 'INPS', 'INAIL', 'IRPEF', 'IVA', 'LAN', 'WAN',
    'SIM', 'PIN', 'CAP', 'RAI', 'ASL', 'ISTAT', 'COVID', 'SPID', 'IMU', 'IBAN', 'RAID', 'SATA', 'BIOS', 'CAD',
    'DOS', 'RAR', 'ZIP', 'PEC', 'POS', 'FIFA', 'UEFA', 'UNESCO', 'NAS', 'ATM', 'GIF',
  ]);

  // Sigle con una pronuncia consolidata diversa dalla semplice compitazione.
  const ACRONYMS = {
    AI: 'a i', IA: 'i a', OK: 'okèi', JSON: 'gèison', JPEG: 'gèipeg', JPG: 'gèipeg', NVIDIA: 'envìdia',
    FAQ: 'fac', WWW: 'vu vu vu', USA: 'u esse a', UE: 'u e', UK: 'u cappa', SQL: 'esse cu elle',
    HTTPS: 'acca ti ti pi esse', HTTP: 'acca ti ti pi', IOS: 'ai o esse', MACOS: 'mac o esse',
  };

  // Parole straniere comuni e marchi, scritti come si pronunciano in italiano.
  const LEXICON = {
    'wi-fi': 'uài fai', wifi: 'uài fai', email: 'imèil', 'e-mail': 'imèil', mail: 'mèil', online: 'onlàin',
    offline: 'oflàin', software: 'sòftuer', hardware: 'àrduer', computer: 'compiùter', browser: 'bràuser',
    download: 'daunlòd', upload: 'aplòd', file: 'fàil', files: 'fàil', password: 'pàssuord', chat: 'ciàt',
    chatbot: 'ciàtbot', smartphone: 'smàrtfon', streaming: 'strìming', update: 'apdèit', team: 'tìm',
    meeting: 'mìting', weekend: 'uikènd', feedback: 'fìdbek', router: 'ràuter', mouse: 'màus',
    desktop: 'dèsctop', laptop: 'lèptop', cloud: 'clàud', server: 'sèrver', tool: 'tùl', tools: 'tùls',
    token: 'tòchen', tokens: 'tòchen', agent: 'èigent', cache: 'chèsc', bug: 'bàg', debug: 'dibàg',
    deadline: 'dèdlain', task: 'tàsk', okay: 'okèi', performance: 'perfòrmans', design: 'disàin',
    repository: 'repòsitori', push: 'pùsc', branch: 'brànc', backup: 'bècap', reset: 'risèt', setup: 'setàp',
    display: 'displèi', keyboard: 'chìbord', thread: 'trèd', threads: 'trèds', default: 'difòlt',
    windows: 'uìndous', microsoft: 'màicrosoft', google: 'gùgol', apple: 'èpol', iphone: 'àifon',
    youtube: 'iutiùb', github: 'ghìt hab', python: 'pàiton', javascript: 'giava scrìpt', typescript: 'tàip scrìpt',
    claude: 'clòd', anthropic: 'antròpic', openai: 'open a i', chatgpt: 'ciat gi pi ti', gemini: 'gèmini',
    groq: 'gròk', ollama: 'olàma', qwen: 'cuèn', llama: 'làma', piper: 'pàiper', whisper: 'uìsper',
    electron: 'elèctron', memodb: 'memo di bi', core: 'còr', bluetooth: 'blutùt', avengers: 'avèngers',
    'iron man': 'àiron men', spotify: 'spòtifai', whatsapp: 'uòtsap', facebook: 'fèisbuk', amazon: 'àmazon',
    zoom: 'zùm', teams: 'tìms', outlook: 'àutluk', gmail: 'gi mèil', excel: 'ècsel', powerpoint: 'pàuer pòint',
    'node.js': 'nòud gèi esse', node: 'nòud', nvidia: 'envìdia', linux: 'lìnux', ubuntu: 'ubùntu', intel: 'intèl', ryzen: 'ràizen',
  };

  // Unità dopo un numero.
  const UNITS = [
    ['GB', 'gigabyte'], ['MB', 'megabyte'], ['KB', 'kilobyte'], ['TB', 'terabyte'], ['GHz', 'gigahertz'],
    ['MHz', 'megahertz'], ['Hz', 'hertz'], ['ms', 'millisecondi'], ['km/h', 'chilometri orari'], ['km', 'chilometri'],
    ['kg', 'chili'], ['cm', 'centimetri'], ['mm', 'millimetri'], ['°C', 'gradi'], ['°', 'gradi'], ['kW', 'chilowatt'],
    ['W', 'watt'], ['mAh', 'milliampere ora'], ['fps', 'fotogrammi al secondo'], ['Mbps', 'megabit al secondo'],
    ['Gbps', 'gigabit al secondo'], ['€', 'euro'], ['$', 'dollari'], ['%', 'per cento'],
  ];

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "parola intera": niente lettere o cifre subito prima o dopo
  const wordRe = (key) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(key)}(?![\\p{L}\\p{N}])`, 'giu');

  /** "CPU = ci pi u" → [['CPU', 'ci pi u']] */
  function parseLexicon(text) {
    const rules = [];
    for (const line of String(text || '').split('\n')) {
      const m = line.match(/^\s*([^=#][^=]*?)\s*=\s*(.+?)\s*$/);
      if (m) rules.push([m[1], m[2]]);
    }
    // le chiavi più lunghe prima ("iron man" prima di "iron")
    return rules.sort((a, b) => b[0].length - a[0].length);
  }

  const BUILTIN = Object.entries(LEXICON).sort((a, b) => b[0].length - a[0].length).map(([k, v]) => [wordRe(k), v]);
  const ROMAN = /^(?=[MDCLXVI])M*(C[MD]|D?C{0,3})(X[CL]|L?X{0,3})(I[XV]|V?I{0,3})$/;

  function spell(token) {
    return token.split('').map((ch) => LETTERS[ch] || ch).join(' ');
  }

  function acronyms(text) {
    let t = text
      // sigla con suffisso: USB-C → u esse bi ci
      .replace(/(?<![\p{L}\p{N}])([A-Z]{2,5})-([A-Z0-9])(?![\p{L}\p{N}])/gu, (_, a, b) => `${ACRONYMS[a] || spell(a)} ${LETTERS[b] || b}`)
      // numero + lettera: 4K → 4 cappa, 5G → 5 gi
      .replace(/(?<![\p{L}\p{N}.,])(\d+)([A-Z])(?![\p{L}\p{N}])/gu, (_, n, l) => `${n} ${LETTERS[l]}`);
    return t.replace(/(?<![\p{L}\p{N}])([A-Z][A-Za-z0-9]{1,5})(?![\p{L}\p{N}])/gu, (tok) => {
      const up = tok.toUpperCase();
      const caps = (tok.match(/[A-Z]/g) || []).length;
      if (caps < 2 || tok !== up) return tok; // parole normali ("Usa", "Ciao") o miste ("iPhone")
      if (ACRONYMS[up]) return ACRONYMS[up];
      if (tok.length <= 4 && ROMAN.test(tok)) return tok; // numeri romani (Carlo III)
      if (WORD_ACRONYMS.has(up)) return tok.toLowerCase();
      const letters = up.replace(/[0-9]/g, '');
      const vowels = (letters.match(/[AEIOU]/g) || []).length;
      if (letters.length >= 5 && vowels > 1) return tok.charAt(0) + tok.slice(1).toLowerCase(); // probabilmente una parola in maiuscolo
      return spell(tok);
    });
  }

  function numbersAndUnits(text) {
    let t = text;
    // simboli di valuta davanti al numero: €5 → 5 euro
    t = t.replace(/€\s?(\d[\d.,]*)/g, '$1 euro').replace(/\$\s?(\d[\d.,]*)/g, '$1 dollari');
    // decimali all'inglese: 7.8 → 7,8 (le migliaia "1.000" restano)
    // (non dentro nomi come "qwen3.5" o versioni come "v0.3")
    t = t.replace(/(?<![\p{L}\d.])(\d+)\.(\d{1,2})(?![\d.])/gu, '$1,$2');
    // orari: 20:15 → 20 e 15, 9:00 → 9 in punto
    t = t.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => (m === '00' ? `${h} in punto` : `${h} e ${Number(m)}`));
    // unità dopo un numero
    for (const [u, word] of UNITS) {
      const re = new RegExp(`(\\d)\\s?${esc(u)}(?![\\p{L}])`, 'gu');
      t = t.replace(re, `$1 ${word}`);
    }
    // intervalli: 3-5 → da 3 a 5
    t = t.replace(/(?<![\d,])(\d+)\s?[–-]\s?(\d+)(?![\d,])/g, 'da $1 a $2');
    return t;
  }

  function symbols(text) {
    return text
      .replace(/\p{Extended_Pictographic}/gu, '')
      .replace(/\s*(->|→|⇒)\s*/g, ', ')
      .replace(/(\d)\s?[x×]\s?(\d)/g, '$1 per $2')
      .replace(/[≈~]\s?(\d)/g, 'circa $1')
      .replace(/\s&\s/g, ' e ')
      .replace(/(\d)\s?\+\s?(\d)/g, '$1 più $2')
      .replace(/(?<=\p{L})\/(?=\p{L})/gu, ' o ')
      .replace(/[_#]+/g, ' ')
      .replace(/\s{2,}/g, ' ');
  }

  /**
   * @param {string} text testo già ripulito dal markdown
   * @param {string} userLexicon righe "scritto = pronuncia"
   */
  function normalize(text, userLexicon = '') {
    let t = String(text || '');
    for (const [key, say] of parseLexicon(userLexicon)) t = t.replace(wordRe(key), say);
    for (const [re, say] of BUILTIN) t = t.replace(re, say);
    t = numbersAndUnits(t);
    t = acronyms(t);
    t = symbols(t);
    return t.trim();
  }

  window.UltronSpeechText = { normalize, parseLexicon, spell };
})();
