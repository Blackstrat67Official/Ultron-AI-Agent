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

**Pronuncia:** prima di parlare il testo viene preparato per una voce italiana:
- sigle compitate con le lettere italiane (CPU → "ci pi u", PDF → "pi di effe"), mentre quelle che si leggono come parole restano tali (RAM, NASA, IBAN);
- parole inglesi comuni e marchi riscritti come si pronunciano (Wi-Fi → "uài fai", software → "sòftuer", Google → "gùgol");
- numeri, orari e unità in parole (7.8 GB → "7,8 gigabyte", 20:15 → "20 e 15", 34% → "34 per cento");
- tabelle, codice ed emoji non vengono letti.

Per i casi che sbaglia c'è il **dizionario di pronuncia** nella scheda Voce (una regola per riga, `scritto = pronuncia`): le tue regole hanno la precedenza. Il campo di prova mostra anche il testo esatto che verrà pronunciato.

**Affidabilità:** le frasi vengono sintetizzate al massimo due alla volta (sui PC lenti troppe sintesi insieme ne facevano saltare alcune), con un nuovo tentativo in caso di errore; se una frase proprio non riesce, viene letta comunque con la voce del browser invece di saltarla.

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

## Memoria a lungo termine

Ultron ricorda tra una sessione e l'altra grazie a [MemoDB.js](https://github.com/Blackstrat67Official/MemoDB.js). I ricordi stanno in un file SQLite nella cartella dati dell'app (`ultron-memoria.db`), quindi sopravvivono a chiusure, riavvii e crash.

| Cosa | Come funziona |
|---|---|
| **Identità e direttive** | ricordi fissi (*pinned*): non si dimenticano mai e sono sempre nel prompt |
| **Profilo dell'operatore** | in **Impostazioni → Operatore** scrivi le cose che Ultron deve sapere sempre su di te (una per riga): diventano ricordi fissi |
| **Ricordi pertinenti** | a ogni messaggio Ultron richiama i ricordi più utili (somiglianza, parole chiave, recenza, importanza, emozione) e li mette nel prompt; ai modelli piccoli ne passa meno |
| **Modulo Memoria** | Ultron può salvare da solo fatti, preferenze e procedure (`memory_save`), cercare nel passato (`memory_search`) e dimenticare su tua richiesta (`memory_forget`). Prova: *"Ricorda che…"* |
| **Diario** | ogni scambio diventa un ricordo episodico leggero che sbiadisce col tempo se non viene più richiamato |
| **Sonno** | al massimo una volta al giorno (o con **CONSOLIDA ORA**) l'LLM rilegge gli episodi simili e ne ricava conoscenza stabile; i doppioni vengono uniti e i ricordi sbiaditi dimenticati |
| **Sessione interrotta** | dopo ogni scambio la conversazione viene salvata: se l'app si chiude o va in crash, al riavvio riprende esattamente da dove era. **NUOVA SESSIONE** ricomincia da capo, i ricordi restano |

Nella scheda **Memoria** vedi le statistiche, cerchi e sfogli i ricordi (con forza e importanza), ne cancelli singoli, esporti un backup JSONL (compatibile con MemoDB in Python) o svuoti tutto. Identità e profilo restano.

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
│   ├── memory.js              memoria a lungo termine (MemoDB.js): contesto, diario, sonno
│   ├── session.js             salvataggio e ripristino della sessione
│   ├── providers/
│   │   ├── anthropic.js       adattatore Claude
│   │   └── openai.js          adattatore Ollama / Groq / Gemini / compatibili OpenAI
│   └── tools/                 moduli e relativi tool
│       ├── index.js           registro dei moduli
│       ├── core.js            Nucleo (online): data/ora, stato del sistema, dischi, rete
│       ├── memory.js          Memoria (online): salva, cerca, dimentica
│       ├── mail.js            Comunicazioni (in sviluppo)
│       ├── calendar.js        Agenda (in sviluppo)
│       └── files.js           Archivio (in sviluppo)
└── renderer/                  interfaccia
    ├── index.html / styles.css
    ├── core.js                animazione del nucleo (reagisce anche alla voce)
    ├── dsp.js                 elaborazione audio (cambio di tono, WSOLA, riverbero)
    ├── speech-text.js         testo → pronuncia italiana (sigle, inglese, numeri, dizionario)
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
- [x] Memoria persistente tra le sessioni (MemoDB.js) e ripristino della sessione
- [ ] Embedding neurali per la memoria (sinonimi), riflessioni automatiche
- [ ] Pacchetto installabile (electron-builder)

---

Progetto personale e non ufficiale, ispirato al personaggio; nessuna affiliazione con Marvel.
