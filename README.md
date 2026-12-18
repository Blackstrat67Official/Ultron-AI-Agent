# ULTRON — AI Agent

Agente AI desktop in stile Ultron, costruito con **Electron**.
Il "cervello" è a scelta: **Claude** (Anthropic), **Ollama** (locale e gratuito), **Groq** o **Google Gemini** (cloud con piano gratuito), oppure qualsiasi servizio compatibile OpenAI.
Ultron risponde anche **a voce**, con un effetto che rende la voce profonda e metallica, e in **modalità conversazione** puoi parlargli direttamente dal microfono.

## Requisiti

- [Node.js](https://nodejs.org) 20 o superiore
- Uno di questi cervelli (vedi sotto): una chiave API **oppure** Ollama installato sul PC

## Avvio

```bash
npm install
npm start
```

Al primo avvio si apre la **Configurazione nucleo**. Scegli il provider, il modello e premi **TEST LINK**.

## Scegliere il cervello

| Provider | Costo | Chiave | Note |
|---|---|---|---|
| **Ollama** | gratis | nessuna | Gira sul tuo PC, anche offline. I dati non escono dal computer. |
| **Groq** | gratis con limiti | [console.groq.com/keys](https://console.groq.com/keys) | Molto veloce. Oltre i limiti risponde con errore 429, non addebita nulla. |
| **Google Gemini** | gratis con limiti | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | Nel piano gratuito Google può usare i dati per migliorare i suoi prodotti. |
| **Claude** | a pagamento | [platform.claude.com/settings/keys](https://platform.claude.com/settings/keys) | Il più capace. Serve credito nella Claude Console. |
| **Personalizzato** | — | facoltativa | LM Studio, OpenRouter, vLLM… qualsiasi API compatibile OpenAI. |

Le chiavi si possono anche passare con variabili d'ambiente (hanno la precedenza):
`ANTHROPIC_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `ULTRON_CUSTOM_API_KEY`.
Quelle salvate dall'interfaccia sono cifrate con il portachiavi del sistema operativo e non arrivano mai all'interfaccia.

### Ollama in 3 passi (gratis, locale)

1. Installa Ollama da <https://ollama.com/download>
2. Scarica un modello, per esempio:
   ```bash
   ollama pull qwen3.5:4b
   ```
3. In Ultron scegli **Ollama** come provider: l'elenco dei modelli installati compare da solo.

### Modelli leggeri consigliati

Tutti supportano i moduli (tool), quindi Ultron può usare le sue funzioni.

| Modello | Download | PC adatto | Comando |
|---|---|---|---|
| **Qwen 3.5 4B** | ≈3,3 GB | 8 GB di RAM | `ollama pull qwen3.5:4b` |
| **Qwen 3.5 9B** | ≈6,6 GB | 16 GB di RAM | `ollama pull qwen3.5:9b` |
| **Gemma 4 E4B** | ≈6 GB | 16 GB di RAM | `ollama pull gemma4:e4b` |
| **Llama 3.2 3B** | ≈2 GB | 8 GB di RAM | `ollama pull llama3.2:3b` |
| **Qwen 3 1.7B** | ≈1,4 GB | PC modesti | `ollama pull qwen3:1.7b` |

Il punto di partenza consigliato è **Qwen 3.5 4B**; se il PC ha 16 GB di RAM, **Qwen 3.5 9B** ragiona e usa i moduli molto meglio.
Nel cloud gratuito: **GPT-OSS 20B** su Groq oppure **Gemini 3.5 Flash-Lite**.

## Profilo del modello

Ultron adatta la sua configurazione al modello scelto (scheda **Profilo modello**):

| | Modelli minimi (≤2B) | Leggeri (3–5B) | Medi (6–15B) | Cloud / Claude |
|---|---|---|---|---|
| Istruzioni | compatte | compatte | complete | complete |
| Token per risposta | 768 | 1024 | 1536 | 2048 / 4096 |
| Temperatura | 0,4 | 0,5 | 0,6 | 0,7 / predefinita |
| Memoria (messaggi) | 8 | 12 | 20 | 30 / 40 |
| Moduli (tool) | se il modello li supporta | sì | sì | sì |
| Ragionamento | spento | spento | spento | predefinito |

- Con Ollama, Ultron chiede al modello stesso se supporta i tool e li disattiva se non li supporta.
- Il testo di "ragionamento" (`<think>…</think>`) dei modelli locali viene nascosto.
- Puoi cambiare ogni valore: le modifiche valgono **solo per quel modello** e si annullano con **Ripristina automatico**.

## Voce

Scheda **Voce** nelle impostazioni. Il pulsante **VOCE ON/OFF** accanto alla riga di comando la attiva e disattiva al volo.

**Motori:**
- **Voce del sistema** (predefinito, niente da installare): Windows usa le voci SAPI, macOS il comando `say`, Linux `espeak-ng`.
- **Piper** (consigliato per la qualità, gratis e locale): voce neurale molto più naturale.
- **Browser**: ripiego senza effetti.

**Effetto Ultron:** il tono viene abbassato, si aggiunge uno strato un'ottava sotto e poi un timbro metallico (modulazione ad anello e risonanza), compressione e riverbero. Ci sono i preset *Ultron*, *Ultron intenso* e *Neutro*, oppure regoli tu tono, strato profondo, timbro metallico, riverbero, velocità e volume.

Non è la voce dell'attore del film: è una voce sintetica con un effetto ispirato al personaggio.

### Piper con voce italiana maschile

**Installazione automatica (consigliata):** in **Impostazioni → Voce** premi **⬇ INSTALLA PIPER**.
Ultron scarica da solo il programma Piper giusto per il tuo sistema (dalla release ufficiale su GitHub) e la voce italiana maschile **riccardo** (dall'archivio ufficiale delle voci Piper): in tutto circa 45 MB. Poi li attiva e ti fa sentire la nuova voce.
I file finiscono nella cartella dati dell'app (su Windows `%APPDATA%\ultron-ai-agent\piper`), non nella repository.

**Installazione manuale (alternativa):**
1. Scarica l'eseguibile per il tuo sistema da <https://github.com/rhasspy/piper/releases> (su Windows: `piper_windows_amd64.zip`) ed estrailo, per esempio in `D:\piper\`.
2. Scarica dall'archivio <https://huggingface.co/rhasspy/piper-voices/tree/main/it/it_IT/riccardo/x_low> **entrambi** i file `it_IT-riccardo-x_low.onnx` e `it_IT-riccardo-x_low.onnx.json`, nella stessa cartella.
3. In Ultron: **Voce → Motore: Piper**, poi con **Sfoglia** scegli `piper.exe` e il file `.onnx`.

### Preset vocali

Nella scheda **Voce**, **＋ SALVA PRESET** salva la configurazione attuale (motore, voce di base, velocità ed effetti) con un nome a tua scelta. I tuoi preset compaiono nel menu sotto "I tuoi preset"; salvando con lo stesso nome si sovrascrive, **ELIMINA** lo cancella. Se muovi un cursore, il preset diventa "Personalizzato".

## Modalità conversazione

Premi **CONVERSA** accanto alla riga di comando (o `Ctrl+M`) e parla: Ultron ti ascolta, capisce cosa dici, ti risponde a voce e torna ad ascoltarti da solo.

- Il riconoscimento della voce usa **Whisper su Groq**: gratuito (con limiti), molto preciso in italiano e non pesa sul PC. Serve la chiave Groq gratuita: <https://console.groq.com/keys>. In alternativa puoi usare un server Whisper compatibile OpenAI (es. un faster-whisper locale).
  Il riconoscimento integrato nel browser non funziona nelle app Electron, per questo serve un servizio esterno.
- Ultron capisce da solo quando inizi e finisci di parlare. In **Impostazioni → Ascolto** regoli sensibilità del microfono e durata della pausa che chiude la frase, scegli il microfono e puoi fare una **prova** che mostra cosa ha capito.
- Quando gli parli, Ultron risponde in modo breve e parlato. Se una risposta contiene una tabella, la mostra a schermo invece di leggerla.
- Per uscire: premi di nuovo il pulsante, `Esc`, oppure di' **"fine conversazione"**.
- Mentre Ultron parla il microfono è in pausa, così non sente sé stesso. Con le cuffie puoi attivare **"Interrompi Ultron parlandogli sopra"**.

### Scorciatoie

| Tasto | Azione |
|---|---|
| `Invio` | invia il comando |
| `Shift + Invio` | vai a capo |
| `Esc` | interrompi risposta e voce / esci dalla conversazione / chiudi le impostazioni |
| `Ctrl/Cmd + M` | attiva/disattiva la modalità conversazione |
| `Ctrl/Cmd + ,` | apri le impostazioni |

## Struttura

```
src/
├── main/                      processo principale (Node)
│   ├── main.js                finestra, IPC
│   ├── preload.js             ponte sicuro verso l'interfaccia (window.ultron)
│   ├── settings.js            impostazioni, chiavi cifrate, profili per modello
│   ├── profiles.js            catalogo provider, modelli consigliati, profili automatici
│   ├── agent.js               ciclo agente indipendente dal provider
│   ├── voice.js               sintesi vocale (sistema / Piper) → WAV
│   ├── piper-setup.js         installazione automatica di Piper e della voce italiana
│   ├── stt.js                 trascrizione vocale (Whisper su Groq o server compatibile)
│   ├── providers/
│   │   ├── anthropic.js       adattatore Claude
│   │   └── openai.js          adattatore Ollama / Groq / Gemini / compatibili OpenAI
│   └── tools/                 moduli e relativi tool
│       ├── index.js           registro dei moduli
│       ├── core.js            Nucleo (online): data/ora, stato del sistema
│       ├── mail.js            Comunicazioni (in sviluppo)
│       ├── calendar.js        Agenda (in sviluppo)
│       └── files.js           Archivio (in sviluppo)
└── renderer/                  interfaccia
    ├── index.html / styles.css
    ├── core.js                animazione del nucleo (reagisce anche alla voce)
    ├── dsp.js                 elaborazione audio (cambio di tono, WSOLA, riverbero)
    ├── voice.js               voce: frasi in coda, effetto Ultron, riproduzione
    ├── listen.js              microfono, rilevamento della voce, modalità conversazione
    ├── recorder-worklet.js    cattura audio dal microfono
    ├── markdown.js            rendering sicuro delle risposte (tabelle in stile HUD, citazioni, codice)
    └── app.js                 logica dell'interfaccia
```

La cronologia della conversazione è in un formato neutro, quindi si può **cambiare provider a metà conversazione**.
Le chiamate ai modelli partono solo dal processo principale; l'interfaccia gira con `contextIsolation`, `sandbox` e senza accesso a Node.

## Aggiungere un modulo

Ogni modulo è un file in `src/main/tools/` che espone uno o più *tool*. Funziona con tutti i provider. Esempio:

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

Poi aggiungilo all'elenco `MODULES` in `src/main/tools/index.js`.

## Roadmap

- [x] Interfaccia stile Ultron, chat in streaming
- [x] Sistema a moduli con tool-use
- [x] Più provider (Claude, Ollama, Groq, Gemini, compatibili OpenAI) e profili per modello
- [x] Voce con effetto Ultron
- [ ] **Comunicazioni**: lettura della posta (IMAP / Gmail / Outlook), riassunti, bozze di risposta con conferma prima dell'invio
- [x] Modalità conversazione (microfono → Whisper → risposta vocale)
- [x] Preset vocali salvabili
- [x] Tabelle e markdown in stile interfaccia
- [ ] Parola di attivazione ("Ultron…") e riconoscimento vocale locale
- [x] Download automatico di Piper e della voce italiana
- [ ] **Agenda** e **Archivio**
- [ ] Memoria persistente tra le sessioni
- [ ] Pacchetto installabile (electron-builder)

---

Progetto personale e non ufficiale, ispirato al personaggio; nessuna affiliazione con Marvel.
