# Come funziona Cortex

[English](foundations.md) | **Italiano**

## Il percorso di una chiamata

1. Il modello scrive gli argomenti di un tool: sono i token che produce.
2. Il client MCP li invia a Cortex come una riga JSON su stdio.
3. Cortex li valida e mette in coda la chiamata. Ogni sessione ha la propria coda.
4. Playwright traduce ogni step in comandi DevTools Protocol per il processo del browser.
5. Il browser li inoltra al renderer, il processo che contiene il DOM ed esegue gli script della pagina.
6. La risposta torna per la stessa strada ed entra nel contesto del modello: sono i token che legge.

Ogni richiesta della pagina passa anche dal controllo degli origin: un gestore delle route, una verifica di ogni redirect e un proxy locale.

## Dove va il tempo

Mediane su un Mac con pagine locali, dicembre 2026:

| Passaggio | Tempo |
|---|---:|
| Messaggio MCP su stdio | 0,06 ms |
| Comando DevTools al browser | 0,12 ms |
| `Runtime.evaluate` nella pagina | 0,15 ms |
| Lo stesso tramite Playwright | 0,22 ms |
| Apertura di una pagina locale | 2,85 ms |
| Idem, con Cortex e il controllo degli origin | 4,4 ms |
| `fill` in un batch | 2,3 ms |
| `click` in un batch | 2,7 ms |
| `click` con i controlli di Playwright | 33 ms |

Il trasporto costa frazioni di millisecondo. Il tempo si perde in altri tre punti, e per ognuno Cortex ha una risposta:

- **L'attesa della pagina.** Il polling nota un cambiamento solo al controllo successivo. Cortex attende la prima modifica del DOM o la fine delle richieste; un timer copre ciò che non è una modifica del DOM, come i valori dei campi. In un click con risposta a 200 ms il ritardo oltre la risposta è passato da circa 49 a 17 ms.
- **I giri del modello.** Ogni chiamata costa molto più di qualsiasi comando al browser. `cortex_run` con `url` apre, agisce, verifica e legge in una sola chiamata.
- **Il testo.** Il modello paga ciò che scrive e ciò che legge. Step testuali, elenchi di una riga per controllo e letture dei soli elementi scelti evitano le istantanee dell'intera pagina.

## Quando una pagina è pronta

Nessun evento da solo lo dice. Cortex ne combina diversi:

- DOM caricato, nessuna fetch o XHR in corso, jQuery fermo e nessun `aria-busy` visibile;
- i flussi di eventi non vengono attesi;
- Chromium non segnala mai la fine di una risposta `no-store` di cui la pagina non legge il corpo. Se la pagina lo legge, la fine arriva sempre; se non lo legge, quel corpo non può modificarla. Cortex avvolge quindi nella pagina `fetch` e i metodi di lettura e chiede quali risposte sono in lettura, invece di indovinare dal silenzio. Una risposta non in lettura potrebbe essere letta più tardi: una garbage collection (da 1 a 14 ms) rivela se la pagina l'ha conservata. In quel caso Cortex la attende fino a 2 secondi.

Una condizione esplicita, come `expect #esito := Salvato`, resta più affidabile di qualsiasi regola generale: descrive il risultato che si vuole.
