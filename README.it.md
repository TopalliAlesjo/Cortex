# Cortex Browser MCP

[English](README.md) | **Italiano**

Automazione browser per agenti AI: **letture mirate e azioni in batch**, usando Chromium tramite Playwright e il protocollo MCP su stdio.

Cortex punta a ridurre il contesto superfluo e i passaggi tra agente e browser: apri una pagina, leggi i controlli o i dati necessari, esegui più azioni e verifiche in una chiamata. Il profilo predefinito espone quattro tool.

**Su pagine sconosciute: 73-79% di token in meno e da 2 a 9 volte più veloce** di Playwright MCP, Playwright CLI, Chrome DevTools MCP e agent-browser, negli stessi 4 compiti. Numeri, metodo e limiti sono in [Efficienza e confronto](#efficienza-e-confronto).

**Stato:** anteprima `0.2.0-dev.1`. Funzioni e limiti in [evolution.md](docs/evolution.it.md). Codice source available: uso e modifiche consentiti, rivendita e servizi Cortex a pagamento vietati senza accordo separato. Vedere [licenza](LICENSE), [spiegazione](docs/licensing.it.md) e [provenienza](THIRD_PARTY_NOTICES.it.md).

## Cosa fa

| Tool base | Uso |
|---|---|
| `cortex_open` | Apre un URL autorizzato, senza snapshot automatico. |
| `cortex_peek` | Cerca controlli, legge griglie o estrae campi selezionati con limiti e paginazione. |
| `cortex_run` | Esegue azioni e assert in batch, anche su record ripetuti con `each`. |
| `cortex_debug` | Verifica la configurazione senza avviare il browser (`preflight`), restituisce diagnostica compatta, salva uno screenshot su richiesta e chiude le sessioni isolate. |

Esempi: compilare form, verificare flussi AJAX, leggere tabelle, espandere sezioni ripetute e controllare il risultato senza rileggere ogni volta tutta la pagina.

### Operazioni di `cortex_run`

| Gruppo | Operazioni |
|---|---|
| Azioni | `click`, `dblclick`, `rightclick`, `fill`, `type`, `select`, `press`, `check`, `uncheck`, `expand`, `hover`, `focus`, `scroll`, `drag`, `upload` |
| Pagina | `back`, `forward`, `reload`, `resize`, `close` per i popup |
| Attese | `wait`, `wait_ready` per AJAX, overlay e `aria-busy` |
| Verifiche | `expect_url`, `expect_visible`, `expect_hidden`, `expect_count`, `expect_text`, `expect_value`, `expect_attribute`, `expect_checked`, `expect_no_errors` |
| Dati e gruppi | `extract`, `each` |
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

### Confronto del 22 dicembre 2026

Stessi 4 compiti per 5 strumenti: compilare un form, trovare una riga in una tabella, estrarre 50 righe e individuare un errore 500. Totale dei 4 compiti:

| Strumento | Pagina sconosciuta: token | Tempo | Script già pronto: token | Tempo | Costo iniziale: token |
|---|---:|---:|---:|---:|---:|
| **Cortex** | **4.128** | **1,3 s** | 2.585 | **1,2 s** | **1.664** (2.525 diagnostico) |
| Chrome DevTools MCP | 15.202 | 2,5 s | 1.571 | 1,9 s | 7.897 |
| Playwright MCP | 17.040 | 4,8 s | 1.737 | 3,3 s | 4.056 |
| Playwright CLI | 17.192 | 11,5 s | **1.196** | 4,6 s | 4.277 |
| agent-browser | 20.069 | 3,6 s | 1.936 | 1,4 s | 4.670 |

- **Pagina sconosciuta:** Cortex è il più veloce e usa meno token. Il risparmio viene soprattutto dalle tabelle; nel form e nell'errore 500 agent-browser ne usa meno.
- **Script già pronto:** Cortex è il più veloce, ma lo script da solo usa più token degli altri. Sommando il costo iniziale, il suo totale è il più basso in questi 4 compiti: 5.110 con il profilo diagnostico, contro 5.473 del secondo.

Limiti: 120 prove in totale, mediana di 3 ripetizioni, stesso computer Windows, pagine locali con dati inventati, passaggi scritti a mano dall'autore e token stimati. Con un agente AI reale i risultati possono cambiare. Script e dati grezzi del confronto non sono inclusi nel repository; `test/benchmark.mjs` e `test/benchmark-actions.mjs` misurano solo Cortex.

Cortex usa Chromium, stdio locale e sessioni isolate che procedono in parallelo; le chiamate senza `sessionId` condividono una sola coda. Non offre attach al browser personale, Firefox/WebKit o un servizio MCP remoto multiutente.

## Documentazione

- [Configurazione](docs/configuration.it.md) e [API embedding](docs/embedding.it.md).
- [Migliorie operative](docs/improvements.it.md): operazioni, diagnostica e attese in dettaglio.
- [Sicurezza](docs/security.it.md), [compatibilità](docs/compatibility.it.md) e [roadmap](docs/evolution.it.md).
- [Licenza spiegata](docs/licensing.it.md) e [provenienza](THIRD_PARTY_NOTICES.it.md).

Il package resta `private: true`: la pubblicazione su npm è disabilitata. I rapporti interni, i file ambiente, i profili e gli artifact locali sono esclusi dal repository tramite `.gitignore`; i file distribuibili via npm sono limitati anche dal campo `files` di `package.json`.
