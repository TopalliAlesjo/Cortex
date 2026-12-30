# Cortex Browser MCP

[![Read in English](https://img.shields.io/badge/Read_in-English-2f6fed?style=for-the-badge)](README.md)

Automazione browser per agenti AI: **letture mirate e azioni in batch**, usando Chromium tramite Playwright e il protocollo MCP su stdio.

Cortex punta a ridurre il contesto superfluo e i passaggi tra agente e browser: apri una pagina, leggi i controlli o i dati necessari, esegui più azioni e verifiche in una chiamata. Il profilo predefinito espone quattro tool.

**Su pagine sconosciute: 60-78% di token in meno e da 1,1 a 3,6 volte più veloce in totale** di Playwright MCP, Playwright CLI, Chrome DevTools MCP e agent-browser, negli stessi 6 compiti. Numeri, metodo e limiti sono in [Efficienza e confronto](#efficienza-e-confronto).

**Stato:** anteprima `0.2.0-dev.1`. Funzioni e limiti in [evolution.md](docs/evolution.it.md). Codice source available: uso e modifiche consentiti, rivendita e servizi Cortex a pagamento vietati senza accordo separato. Vedere [licenza](LICENSE), [spiegazione](docs/licensing.it.md) e [provenienza](THIRD_PARTY_NOTICES.it.md).

## Cosa fa

| Tool base | Uso |
|---|---|
| `cortex_open` | Apre un URL autorizzato, senza snapshot automatico. Con `list: true` elenca anche controlli e tabelle. |
| `cortex_peek` | Cerca controlli, legge griglie o estrae campi selezionati con limiti e paginazione. |
| `cortex_run` | Apre la pagina se riceve una `url`, poi esegue azioni, assert e letture in batch, anche su record ripetuti con `each`. |
| `cortex_debug` | Verifica la configurazione senza avviare il browser (`preflight`), restituisce diagnostica compatta, salva uno screenshot su richiesta e chiude le sessioni isolate. |

Esempi: compilare form, verificare flussi AJAX, leggere tabelle, espandere sezioni ripetute e controllare il risultato senza rileggere ogni volta tutta la pagina.

### Operazioni di `cortex_run`

| Gruppo | Operazioni |
|---|---|
| Azioni | `click`, `dblclick`, `rightclick`, `fill`, `type`, `select`, `press`, `check`, `uncheck`, `expand`, `hover`, `focus`, `scroll`, `drag`, `upload` |
| Pagina | `back`, `forward`, `reload`, `resize`, `close` per i popup |
| Attese | `wait`, `wait_ready` per AJAX, overlay e `aria-busy` |
| Verifiche | `expect_url`, `expect_visible`, `expect_hidden`, `expect_count`, `expect_text`, `expect_value`, `expect_attribute`, `expect_checked`, `expect_no_errors` |
| Dati e gruppi | `read`, `extract`, `each`, `errors` per le richieste fallite |
| Ambiente del batch | `dialog`, `mock`, `offline` |

`click` accetta anche `download: true` per salvare un file e `popup: true` per seguire una nuova finestra. Le azioni con etichette sensibili, come elimina, invia o paga, sono bloccate senza `allowDestructive: true`. Dettagli in [migliorie operative](docs/improvements.it.md).

### Profili

| Profilo | Tool | Aggiunge |
|---|---|---|
| `base` (predefinito) | 4 | I tool della tabella iniziale |
| `visual` | 6 | `cortex_observe`: immagini, struttura e confronto dei pixel; `cortex_inspect`: DOM, CSS, layout e accessibilità |
| `diagnostic` | 7 | `cortex_capture`: rete e console, da avviare prima delle azioni |
| `extended` | 9 o 10 | `cortex_design` e `cortex_devtools`; `cortex_evaluate` solo con `--allow-scripts` |

Si sceglie all'avvio, per esempio `node bin/cortex.mjs --profile diagnostic`. Le funzioni più delicate restano spente finché l'host non le autorizza:

| Opzione | Consente |
|---|---|
| `--allow-scripts` | JavaScript arbitrario nella pagina |
| `--isolate-scripts` | Con `--allow-scripts`, un browser dedicato per ogni sessione isolata, terminato se lo script va in timeout |
| `--allow-request-bodies` | Lettura limitata e oscurata dei corpi delle richieste |
| `--allow-response-bodies` | Lettura limitata e oscurata dei corpi delle risposte; può interrompere la richiesta se supera i limiti |
| `--allow-debugger` | Pausa e ripresa del debugger |
| `--allow-profiling` | Coverage e timeline della pagina |

Funzioni parziali e limiti: [evoluzione](docs/evolution.it.md).

## Installazione da sorgente

Versioni richieste:

| Componente | Versione |
|---|---|
| Node.js | `>=24.22.1 <25` oppure `>=26.13.0 <27` (riferimento: 24.22.1) |
| npm | `>=11.19.1` |
| Playwright | 1.58.2, installato da `npm ci` |
| Chromium | 145.0.7632.6, installato da `npm run browser:install` |
| SDK MCP | 1.32.1, installato da `npm ci` |

Dalla cartella del progetto:

```sh
npm ci --ignore-scripts
npm run browser:install
```

Su Linux, se mancano librerie di sistema, usare `npx playwright install --with-deps chromium` con le autorizzazioni necessarie. L'avvio MCP non scarica browser automaticamente.

## Collegamento al client MCP

Adatta il percorso assoluto e gli origin autorizzati nell'[esempio JSON](examples/mcp.json):

```json
{
  "mcpServers": {
    "cortex": {
      "command": "node",
      "args": ["C:/cortex/bin/cortex.mjs"],
      "env": {
        "CORTEX_ALLOWED_ORIGINS": "http://127.0.0.1:8080"
      }
    }
  }
}
```

Su Linux/macOS sostituisci il percorso con quello del checkout. Se il client non trova Node, usa il percorso assoluto del suo eseguibile. Il file va nella configurazione del tuo client: non è letto automaticamente da Cortex.

Gli origin sono esatti, inclusa la porta, senza slash finale. Autorizza anche API, asset o destinazioni di login esterni necessari alla pagina. Nessuna wildcard. Senza origin validi le chiamate browser sono rifiutate.

Per una prova manuale su Linux/macOS:

```sh
CORTEX_ALLOWED_ORIGINS=http://127.0.0.1:8080 node bin/cortex.mjs
```

In PowerShell:

```powershell
$env:CORTEX_ALLOWED_ORIGINS = 'http://127.0.0.1:8080'
node bin/cortex.mjs
```

Il processo attende un client MCP su stdio: **non apre una pagina web e non stampa un banner**. Il browser viene avviato alla prima chiamata valida, dopo `initialize` e `tools/list`.

Il `.env` del progetto viene letto solo passando `--project <percorso-assoluto>` oppure `project_path` al tool. Il solo fatto di avviare Cortex dalla cartella contenente `.env` non lo carica. [.env.example](.env.example) contiene un esempio. Altri dettagli: [configurazione](docs/configuration.it.md).

## Flusso di utilizzo

1. Chiama `cortex_open` con `url` e `newSession: true`.
2. Conserva il `sessionId` restituito e passalo alle chiamate successive.
3. Usa `cortex_peek` per trovare i controlli necessari e i loro ref.
4. Raggruppa azioni, attese, verifiche ed estrazioni nello stesso `cortex_run`.
5. Chiudi con `cortex_debug` e `closeSession: true`.

Esempio di argomenti per `cortex_run`, dopo aver verificato i target nella pagina:

```json
{
  "sessionId": "ID_RESTITUITO_DA_CORTEX_OPEN",
  "operationId": "ricerca-1",
  "steps": [
    {"op": "fill", "target": "label:Nome", "value": "Mario"},
    {"op": "click", "target": "role:button|Cerca"},
    {"op": "wait_ready"},
    {"op": "expect_text", "target": "#status", "value": "Ricerca completata"},
    {"op": "extract", "target": "#risultati tbody tr", "fields": [{"name": "cliente", "selector": "td:nth-child(1)"}]},
    {"op": "expect_no_errors"}
  ]
}
```

Gli step possono essere anche testo, più breve da scrivere per il modello. Questo apre la pagina, agisce e legge in una chiamata:

```json
{"url": "https://app.example.com/persone", "steps": ["fill label:Nome := Mario", "click role:button|Cerca", "expect #status := Ricerca completata", "read #risultati tbody", "errors"]}
```

Un batch ammette fino a 25 step e 200 operazioni atomiche, con budget di 60 secondi. Non è una transazione: gli effetti già prodotti rimangono anche se uno step fallisce. Dopo timeout o cancellazione verifica lo stato prima di riprovare. `operationId` consente di riconoscere duplicati nella stessa sessione, entro le quote del registro; non è una garanzia di esecuzione unica dell'applicazione remota.

## Verifica e risoluzione problemi

```sh
npm test
```

Il gate esegue unit test, integrazione Chromium/stdio, regressioni, operazioni, lifecycle, profili estesi, isolamento e installazione del tarball in un consumer temporaneo. Usa fixture locali; richiede Chromium installato e accesso al registry npm per il consumer.

Ultima verifica locale, 22 dicembre 2026: macOS arm64 con Node 24.22.2 e 26.13.0, 62 test unitari, 25 scenari MCP estesi e tutte le altre suite superate. La matrice GitHub Actions include Linux, Windows e macOS; questi risultati locali non certificano gli altri sistemi.

| Problema | Controllo |
|---|---|
| `EBADENGINE` | Controlla `node --version` e `npm --version`, anche nel processo avviato dal client. |
| Chromium non installato | Esegui `npm run browser:install` nella cartella Cortex. |
| `browser:install` resta fermo dopo il download | Osservato su macOS con Node 26.13.0: interrompi ed esegui l'installazione con Node 24. Il browser installato funziona poi anche con Node 26. |
| Configurazione da controllare | Chiama `cortex_debug` con `preflight: true`: verifica origin, permessi e presenza di Chromium senza avviarlo. |
| Origin non consentito | Controlla schema, host, porta e origin di redirect/API/asset. |
| Il terminale sembra fermo | È normale: stdio attende richieste MCP. |
| Un ref non è più valido | Usa uno dei candidati restituiti dall'errore, oppure un nuovo peek mirato, e riprendi dallo step fallito. |
| Un elemento compare tardi | A pagina ferma lo step termina dopo circa 2 secondi: indica `timeout` nello step. |

## Efficienza e confronto

Le scelte concrete sono letture selettive, nessuno snapshot automatico all'apertura, catalogo base di quattro tool e batch di azioni/assert. Possono ridurre dati restituiti e chiamate MCP nei flussi adatti.

### Confronto del 30 dicembre 2026

Stessi 6 compiti per 5 strumenti. Ogni casella è tempo in millisecondi / token stimati, mediana di 5 prove; i nuovi tentativi sono inclusi.

Pagina sconosciuta: lo strumento prima guarda la pagina, poi agisce.

| Compito | **Cortex** | agent-browser | Chrome DevTools MCP | Playwright MCP | Playwright CLI |
|---|---:|---:|---:|---:|---:|
| Compilare un form | **171 / 175** | 480 / 318 | 344 / 685 | 1.277 / 848 | 1.659 / 674 |
| Trovare una riga in una tabella e aprirla | **160 / 130** | 264 / 180 | 460 / 360 | 1.287 / 488 | 1.662 / 417 |
| Estrarre 50 righe | **26 / 1.294** | 40 / 3.851 | 134 / 3.303 | 35 / 4.887 | 267 / 4.853 |
| Individuare un errore 500 | **256 / 99** | 307 / 236 | 441 / 590 | 1.341 / 665 | 1.707 / 467 |
| Cambiare un'impostazione salvata in modo asincrono, ricaricare, controllare | **1.051 / 203** | 1.131 / 386 | 1.182 / 1.575 | 1.966 / 1.424 | 2.761 / 1.008 |
| Come sopra, con il primo salvataggio che fallisce | **1.819 / 274** | 1.915 / 479 | 2.128 / 1.942 | 3.594 / 1.716 | 4.542 / 1.138 |
| **Totale** | **3.483 / 2.175** | 4.137 / 5.450 | 4.689 / 8.455 | 9.500 / 10.028 | 12.598 / 8.557 |

Script già pronto: i passaggi sono già noti.

| Compito | **Cortex** | agent-browser | Chrome DevTools MCP | Playwright MCP | Playwright CLI |
|---|---:|---:|---:|---:|---:|
| Compilare un form | **160 / 110** | 330 / 161 | 333 / 333 | 776 / 382 | 909 / 178 |
| Trovare una riga in una tabella e aprirla | **158 / 66** | 250 / 98 | 353 / 234 | 742 / 249 | 888 / 118 |
| Estrarre 50 righe | **27 / 1.263** | 36 / 1.282 | 228 / 1.379 | 526 / 1.377 | 672 / 1.285 |
| Individuare un errore 500 | **252 / 63** | 354 / 158 | 436 / 346 | 841 / 324 | 978 / 136 |
| Cambiare un'impostazione salvata in modo asincrono, ricaricare, controllare | **1.002 / 101** | 1.009 / 160 | 1.164 / 450 | 1.941 / 364 | 2.091 / 176 |
| Come sopra, con il primo salvataggio che fallisce | **1.997 / 197** | 2.017 / 311 | 2.336 / 930 | 3.900 / 733 | 4.169 / 349 |
| **Totale** | **3.596 / 1.800** | 3.996 / 2.170 | 4.850 / 3.672 | 8.726 / 3.429 | 9.707 / 2.242 |

- **Riuscita:** una prova vale solo se la conferma un controllo indipendente, sul server di test o sui dati della pagina. Sono riuscite tutte le 300 prove, 60 per strumento.
- **Velocità:** Cortex è primo in ogni riga, ma con lo script già pronto i due salvataggi asincroni sono praticamente un pareggio con agent-browser. Gran parte del distacco da Playwright MCP e CLI è tempo che aspettano a pagina già pronta.
- **Token:** Cortex ne usa meno in ogni riga. Con lo script già pronto le 50 righe sono praticamente un pareggio con agent-browser e Playwright CLI.
- **Definizioni dei tool, caricate una volta:** Cortex 1.671 token, Playwright MCP 4.705, Chrome DevTools MCP 8.201. I due strumenti da riga di comando non hanno un catalogo MCP.

Limiti: un solo Mac, Chrome for Testing 161 headless, pagine locali con dati inventati, passaggi scritti a mano dall'autore, nessun modello AI. Con un agente AI reale i risultati possono cambiare. Versioni: agent-browser 0.45.1, Chrome DevTools MCP 1.17.0, Playwright MCP 0.0.88, Playwright CLI 0.1.27. Script e dati grezzi del confronto non sono inclusi nel repository; `test/benchmark.mjs` e `test/benchmark-actions.mjs` misurano solo Cortex.

Il confronto precedente (22 dicembre 2026, versione meno recente di Cortex, computer Windows, solo i primi 4 compiti) non è paragonabile a questo: su pagina sconosciuta i totali erano 1,3 s per Cortex, 2,5 s per Chrome DevTools MCP, 3,6 s per agent-browser, 4,8 s per Playwright MCP e 11,5 s per Playwright CLI.

Cortex usa Chromium, stdio locale e sessioni isolate che procedono in parallelo; le chiamate senza `sessionId` condividono una sola coda. Non offre attach al browser personale, Firefox/WebKit o un servizio MCP remoto multiutente.

## Documentazione

- [Configurazione](docs/configuration.it.md) e [API embedding](docs/embedding.it.md).
- [Migliorie operative](docs/improvements.it.md): operazioni, diagnostica e attese in dettaglio.
- [Come funziona](docs/foundations.it.md): il percorso di una chiamata, da MCP alla pagina, con le misure.
- [Sicurezza](docs/security.it.md), [compatibilità](docs/compatibility.it.md) e [roadmap](docs/evolution.it.md).
- [Licenza spiegata](docs/licensing.it.md) e [provenienza](THIRD_PARTY_NOTICES.it.md).

Il package resta `private: true`: la pubblicazione su npm è disabilitata. I rapporti interni, i file ambiente, i profili e gli artifact locali sono esclusi dal repository tramite `.gitignore`; i file distribuibili via npm sono limitati anche dal campo `files` di `package.json`.
