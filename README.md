# ULTRON — AI Agent

Agente AI desktop in stile Ultron, costruito con **Electron** e alimentato dalle **API di Claude (Anthropic)**.
Questa è la prima versione: interfaccia completa, chat in streaming e un sistema di *moduli* su cui costruire le funzioni future (posta, agenda, file…).

## Requisiti

- [Node.js](https://nodejs.org) 20 o superiore
- Una chiave API Anthropic → <https://console.anthropic.com/settings/keys>

## Avvio

```bash
npm install
npm start
```

Al primo avvio si apre la **Configurazione nucleo**: incolla la chiave API, scegli il modello e premi **Test link** per verificare il collegamento.

In alternativa la chiave può essere passata con una variabile d'ambiente (ha la precedenza su quella salvata):

```bash
# Windows (PowerShell)
$env:ANTHROPIC_API_KEY="sk-ant-..."; npm start

# macOS / Linux
ANTHROPIC_API_KEY=sk-ant-... npm start
```

La chiave salvata dall'interfaccia viene cifrata con il portachiavi del sistema operativo (`safeStorage` di Electron) e resta solo sul tuo computer. Non viene mai mandata all'interfaccia: il renderer vede solo una versione mascherata.

### Scorciatoie

| Tasto | Azione |
|---|---|
| `Invio` | invia il comando |
| `Shift + Invio` | vai a capo |
| `Esc` | interrompi la risposta / chiudi le impostazioni |
| `Ctrl/Cmd + ,` | apri le impostazioni |

## Struttura

```
src/
├── main/                  processo principale (Node)
│   ├── main.js            finestra, IPC
│   ├── preload.js         ponte sicuro verso l'interfaccia (window.ultron)
│   ├── settings.js        impostazioni + chiave API cifrata
│   ├── agent.js           ciclo agente: streaming → tool → risposta
│   └── tools/             moduli e relativi tool
│       ├── index.js       registro dei moduli
│       ├── core.js        Nucleo (online): data/ora, stato del sistema
│       ├── mail.js        Comunicazioni (in sviluppo)
│       ├── calendar.js    Agenda (in sviluppo)
│       └── files.js       Archivio (in sviluppo)
└── renderer/              interfaccia
    ├── index.html
    ├── styles.css
    ├── core.js            animazione del nucleo (canvas)
    ├── markdown.js        rendering sicuro delle risposte
    └── app.js             logica dell'interfaccia
```

Le chiamate all'API partono **solo dal processo principale**; l'interfaccia gira con `contextIsolation`, `sandbox` e senza accesso a Node.

## Aggiungere un modulo

Ogni modulo è un file in `src/main/tools/` che espone uno o più *tool* nel formato tool-use di Claude. Esempio:

```js
// src/main/tools/meteo.js
module.exports = {
  id: 'meteo',
  name: 'Meteo',
  description: 'Previsioni del tempo',
  status: 'online',            // 'planned' = visibile ma non attivo
  tools: [
    {
      definition: {
        name: 'get_weather',
        description: 'Restituisce il meteo attuale per una città.',
        input_schema: {
          type: 'object',
          properties: { city: { type: 'string' } },
          required: ['city'],
        },
      },
      run: async ({ city }) => ({ city, temp: 21, sky: 'sereno' }),
    },
  ],
};
```

Poi aggiungilo all'elenco `MODULES` in `src/main/tools/index.js`. Compare subito nel pannello **Moduli** e Ultron può usarlo.

## Roadmap

- [x] Interfaccia stile Ultron, chat in streaming, impostazioni API
- [x] Sistema a moduli con tool-use
- [ ] **Comunicazioni**: lettura della posta (IMAP / Gmail / Outlook), riassunti, bozze di risposta con conferma prima dell'invio
- [ ] **Agenda**: impegni e promemoria
- [ ] **Archivio**: ricerca nei file di cartelle scelte
- [ ] Memoria persistente tra le sessioni
- [ ] Voce (input/output)
- [ ] Pacchetto installabile (electron-builder)

---

Progetto personale e non ufficiale, ispirato al personaggio; nessuna affiliazione con Marvel.
