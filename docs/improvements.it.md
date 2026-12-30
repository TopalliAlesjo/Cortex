# Migliorie Cortex

[English](improvements.md) | **Italiano**

## Diagnostica e letture affidabili

- Nei log testuali Authorization e Cookie sono oscurati fino a fine riga. I prefissi API, Vue warn e React conservano soltanto stati esplicitamente ammessi. Il contenuto ambiguo viene omesso.
- Se il primo record eccede il budget, la lettura interrompe il piano senza riproporre lo stesso offset. Ridurre i campi o maxLength. In each il nome data è riservato ai risultati interni, mentre extract lo accetta.
- La ricerca nelle righe usa il testo visibile prima del taglio delle anteprime. Un errore di cortex_debug conserva il precedente errore operativo.
- Un diff strutturale con base solo immagine restituisce resetRequired. Acquisire una nuova base structure o hybrid.

### Azioni sulla riga corretta e gruppi completi

- withinRow confronta il testo visibile della riga, come la ricerca di cortex_peek e i candidati di recupero. Una chiave presente solo in testo nascosto non seleziona la riga. Nome e cognome in celle diverse corrispondono a "Mario Rossi". La riga è ricontrollata sul nodo effettivo subito prima dell'azione. Il criterio vale anche per wait ed expect_*. Con withinRow, expect_count conta solo nelle righe visibili corrispondenti.
- Se i campi di each non entrano nel budget per tutti gli elementi della pagina richiesta, il gruppo si ferma prima di ogni azione e il piano non prosegue. L'errore indica il limit utilizzabile. Restano invariati la pagina esplicita che entra nel budget e la continuazione di extract. Senza limit, each riguarda tutti gli elementi: oltre 50 elementi o 200 azioni si ferma prima di agire e chiede limit e offset. Con un limit esplicito segnala incomplete e nextOffset. Per confermare un'operazione su tutti gli elementi verificare prima il totale.
- expand controlla il pannello di aria-controls prima del click quando mancano aria-expanded, aria-selected e details. Se è già visibile non esegue click. Se il pannello è vuoto e senza dimensioni lo stato non è determinabile e serve un click esplicito con assert.
- check e uncheck eseguono al massimo un click. Se la pagina rigenera il controllo senza applicare il cambiamento, lo step scade senza ripetere l'azione. Fanno eccezione i ref espliciti e gli step di each, che seguono il nodo già fissato.
- offset e tableOffset non hanno più il massimo di 10000. Ogni nextOffset restituito può essere riutilizzato.
- Il diff strutturale di cortex_observe riusa limit e target della base se omessi. Se cambiano e i campioni non sono confrontabili, oppure lo scope della base non esiste più, restituisce resetRequired con motivo sample-limit-or-scope-changed. Lo snapshot appena acquisito può essere la nuova base. Limiti diversi restano confrontabili quando entrambi i campioni contengono tutti i controlli.

- Nelle tabelle annidate vale la riga più interna che contiene il testo. Una riga di layout esterna non rende utilizzabili i pulsanti degli altri record.

### Step testuali, apertura e risposte compatte

`steps` accetta testo al posto degli oggetti, anche insieme nello stesso batch: `op target := valore`. Il primo ` := ` separa il valore, che resta letterale. `click a @row Mario Rossi` equivale a `withinRow`. Usare gli oggetti per `each`, `extract` con `fields`, `mock` e le opzioni che il testo non copre.

| Testo | Oggetto |
|---|---|
| `fill label:Nome := Anna` | `{"op":"fill","target":"label:Nome","value":"Anna"}` |
| `expect #esito := Salvato` | `{"op":"expect_text","target":"#esito","value":"Salvato"}` |
| `expect_count tr := 3` | `{"op":"expect_count","target":"tr","count":3}` |
| `expect_attribute #a := data-x=1` | `{"op":"expect_attribute","target":"#a","name":"data-x","value":"1"}` |

- `cortex_run` con `url` apre la pagina ed esegue gli step in una sola chiamata. Dopo un redirect la risposta riporta la `url` finale; se il server risponde con un errore, `status`, anche quando uno step fallisce.
- `cortex_open` con `list:true` apre ed elenca controlli e tabelle, una riga ciascuno; `query` filtra l'elenco. `cortex_peek` con `mode:"list"` fa lo stesso sulla pagina corrente.
- `read` attende almeno un elemento visibile in tutto il documento e ne restituisce il testo visibile. Le tabelle diventano una riga di testo per record, con le celle separate da tab. Legge al massimo 100 elementi se non indicato altro e 2000 caratteri ciascuno: `nextOffset` e `truncated` segnalano il resto. Non restituisce mai i valori dei campi.
- `errors` attende le richieste in corso, comprese immagini e script fino a 3 secondi, e 100 ms senza attività, a meno che un assert inizialmente falso abbia già confermato l'ultima azione. Poi elenca quelle fallite con stato, metodo e percorso (mai la query string), raggruppate se uguali, insieme agli errori di pagina e console. `errors all` copre tutta la vita della pagina. Chiamato da solo parte dall'ultimo elenco, così comprende ciò che è fallito tra due chiamate; dopo un'azione dello stesso batch, le richieste fallite prima vengono solo contate. A differenza di `expect_no_errors` non ferma il batch.
- Le risposte di cui la pagina non legge il corpo, per esempio `if((await fetch(url)).ok)`, non bloccano nulla: Cortex chiede alla pagina quali corpi sta leggendo. Una risposta in lettura viene attesa fino alla fine, anche se lenta e anche se nel frattempo la pagina mostra altro.
- Dopo un'apertura o un'azione la prima lettura attende fino a 50 ms una prima modifica, a meno che un assert l'abbia già vista o il browser segnali che la pagina non ha nulla da fare a breve: entro 14 ms (circa un fotogramma) dopo un'apertura, 30 ms dopo un'azione. Per attendere un risultato preciso usare `expect`.
- Se le letture esauriscono il budget prima dell'ultimo step, il batch si ferma senza errore e `remainingSteps` indica quanti step non sono stati eseguiti. Un `each` fermato fra due elementi è in `partialStep`: se legge soltanto va ripetuto con `offset` uguale al suo `nextOffset`. Se esegue anche azioni, `done` dice quanti elementi sono finiti: verificare quali restano, perché le azioni possono aver cambiato l'elenco.
- Con `url`, gli step `mock` e `dialog` all'inizio del batch valgono già per l'apertura. `offline` vale dopo.
- Via MCP questi elenchi e i batch fatti solo di step testuali rispondono con testo semplice: `N lines` prima di un risultato conta le righe che vengono dalla pagina. Gli errori restituiscono sempre il JSON completo. `runtime.call` restituisce sempre `structuredContent`.

### Operazioni di debug e test

Sono step di cortex_run: nessun tool nuovo, quindi un flusso completo resta in una sola chiamata.

| Step | Uso |
|---|---|
| `dialog` | Prima dell'azione: `value` accept, accept:testo o dismiss. Senza step il dialogo viene chiuso, come prima. Ogni dialogo compare in `dialogs` con tipo, testo ed esito, anche se aperto da cortex_evaluate; oltre i primi 5 viene indicato il numero degli esclusi (`omitted`). Una conferma con testo sensibile richiede allowDestructive. |
| `mock` | `response:{url,method,status}` e `value` come corpo. Solo URL esatti di origin autorizzati. `mock` senza response rimuove le risposte simulate. |
| `offline` | `value` on oppure off. |
| `upload` | `value`: file separati da `|`, relativi a project_path. Ammessi solo file non nascosti della cartella artifact o delle cartelle in `CORTEX_UPLOAD_ROOTS` (nel .env del progetto, separate da virgola). |
| `click` con `download:true` | Salva il file negli artifact e restituisce percorso e byte. |
| `type`, `dblclick`, `rightclick`, `drag` | Tasto per tasto, doppio click, tasto destro, trascinamento verso `to`. In each `to` può essere anche una zona comune, esterna all'elemento. |
| `back`, `forward`, `reload` | Navigazione della pagina. |
| `close` | Chiude il popup corrente e torna alla pagina che l'ha aperto. |
| `select` | Se l'opzione manca, l'errore restituisce in `options` le prime 20 disponibili. Le opzioni si possono anche leggere con extract su `select option`. |
| `expect_attribute`, `expect_checked` | `name` e `value` (per class basta una classe); `value` true oppure false. |
| `expect_no_errors` | Fallisce se il batch ha prodotto errori di pagina, console o rete in una qualsiasi pagina del flusso, compresi popup e pagina di origine. Le richieste annullate da una navigazione non contano. `value` all considera tutta la vita della pagina. |

Un click su un link con `target=_blank` prosegue nella nuova scheda anche senza `popup:true`; `close` torna alla precedente. Per le finestre aperte da script indicare `popup:true`; se manca, l'errore riporta `newPage:true` e l'indirizzo della pagina, da cui la chiamata successiva prosegue.

`frame` accetta iframe annidati separati da `>>>`, per esempio `#esterno >>> #interno`. Le risposte `text/event-stream` non bloccano le attese di rete. Nemmeno le risposte di cui la pagina non legge il corpo.

Risposte ai dialoghi, mock e offline valgono solo per il batch che li dichiara e vengono rimossi alla fine, anche in caso di errore.

### Meno token e meno attese

- Il catalogo pubblicato contiene struttura, valori ammessi e intervalli numerici. Lunghezze, pattern e schema completo degli step di each restano verificati dal server, che indica il parametro errato. Profilo base: da 10135 a circa 6500 byte; extended: da 21887 a circa 13400, comprese le nuove operazioni.
- cortex_run restituisce `url` solo se il batch ha cambiato pagina, anche in caso di errore. Se expect_text o expect_attribute falliscono, `actual` riporta il testo trovato (massimo 160 caratteri, credenziali oscurate, mai valori dei campi).
- cortex_open aggiunge `status` se il server ha risposto con un errore HTTP.
- Le risposte omettono i campi vuoti: heading, alerts, moreControls, evidence senza cattura o screenshot, gruppi each senza dati (sostituiti da count). operationId automatico compare solo negli errori o con una cattura attiva; un operationId indicato dal client viene sempre restituito.
- Un'azione su un target assente termina dopo circa 2 secondi se la pagina è ferma: documento completo, nessuna richiesta o jQuery attiva, nessun aria-busy visibile e DOM stabile. Prima attendeva 8 secondi. Un timeout esplicito viene sempre rispettato: indicarlo per elementi creati da un timer più lungo.
- Lo stesso limite di circa 2 secondi vale per un elemento disabilitato, coperto, nascosto o di sola lettura e per un'opzione di menu assente.
- cortex_peek elenca anche voci di menu, opzioni, interruttori, aree modificabili e controlli negli shadow root aperti.
- cortex_peek legge la finestra modale in primo piano. Una ricerca con query senza risultati in `main` si estende a tutta la pagina, menu compresi.
- Se il selettore è errato, l'errore propone fino a 3 candidates con ref e testo della riga, scelti per parole in comune. Con withinRow vengono proposti solo controlli di quella riga. Evita il peek successivo.
- Il polling delle condizioni parte da 10 ms e sale a 75 ms.
- click, doppio click, tasto destro, check ed expand usano un percorso rapido. Una sola lettura verifica che l'elemento sia visibile, abilitato, non coperto e non animato, senza attendere i due fotogrammi di Playwright. Una guardia nella pagina blocca il click se raggiunge un altro elemento. In ogni caso dubbio viene eseguita l'azione completa di Playwright. Sulla macchina di sviluppo il click singolo passa da circa 50 a 14 ms.
- Nei frame viene sempre usata l'azione completa di Playwright: dall'interno non si vede ciò che copre il frame.
- Le sessioni isolate non si aspettano a vicenda: ogni sessionId ha la propria coda. Le chiamate senza sessionId restano in ordine tra loro.
- Il proxy chiude un trasferimento solo dopo 5 minuti senza dati, così report ed esportazioni lente non diventano errori 502. Una risposta interrotta dal server viene segnalata subito alla pagina; se è il documento principale, cortex_open fallisce subito invece di attendere 25 secondi.
- Il registro delle operazioni conserva per tutta la sessione gli operationId scelti dal client (massimo 256) e solo i 128 più recenti tra quelli automatici.
- cortex_observe non restituisce più designSample: cortex_design lo legge dallo snapshot conservato.
- In each il controllo d'identità dell'elemento usa una sola chiamata al browser: 10 click passano da circa 500 a 130 ms.
- wait_ready senza quietMs attende 100 ms di quiete, oppure 50 ms se dopo l'ultima azione è già passato traffico fetch/XHR. Se la pagina avvia richieste concatenate dopo una pausa più lunga, indicare quietMs o una condizione esplicita.
- La libreria del browser viene caricata dopo la lettura del catalogo, prima della prima apertura. Nessun browser viene avviato in anticipo.
- Il testo visibile che contiene "Cookie:" o "Authorization:" resta leggibile: vengono oscurati solo valori con forma di credenziale. Nei log vale ancora la regola fino a fine riga. Una credenziale digitata da Cortex resta nascosta ovunque finché il suo campo è in pagina, e sempre negli indirizzi delle richieste fallite. Quando il campo non c'è più, nel testo della pagina non vengono nascosti una parola fino a 10 lettere o un numero fino a 7 cifre: "demo" o "1234" cancellerebbero anche dati estranei.

## Catture e registro delle operazioni

Alla chiusura di una capture, le richieste di rete ancora in corso passano da
`pending` a `stopped`. Il conteggio `unfinished` segnala quante non sono state
osservate fino alla fine. Lo stop riguarda solo la raccolta, senza annullare il
traffico della pagina. Se la quota impedisce di salvare tutti i dettagli finali,
restano lo stato osservato e il contatore `dropped`. Esaurito il numero massimo
di eventi, i messaggi console in eccesso sono contati senza leggerne il testo.

Nel registro per operationId, il limite di 64 KiB per risultato conta una volta
il JSON ripetuto identico in content e structuredContent. Alla richiesta dello
stesso risultato Cortex ricostruisce entrambe le rappresentazioni senza ripetere
l'azione. Testo distinto, annotazioni e altri blocchi continuano a pesare per intero.

## Cattura automatica degli errori

Con profilo diagnostic o extended e **entrambi** i permessi host per i corpi HTTP,
cortex_open, cortex_run e cortex_peek osservano la pagina selezionata durante la chiamata.
La prima anomalia crea una capture in memoria. I segnali sono errori console e JavaScript,
richieste fallite e risposte HTTP da 400 su documenti, fetch o XHR. Per URL e metodo
attesi nello step prevale il confronto con lo stato esplicito, anche se diverso da 400.
La raccolta manuale ha precedenza e mantiene le proprie opzioni. Nessuna azione è ripetuta.

Su errore di run usa `evidence.capture.captureId`. Se la chiamata riesce ma ha osservato
anomalie, oppure fallisce una lettura, cerca `captureId` nella risposta. La raccolta si
chiude al termine della chiamata. Usa cortex_capture list con sessionId e captureId
senza stop. La lista automatica è compatta per default. Usa detail con eventId per
leggere solo il dato necessario o compact:false per la pagina completa.

La raccolta automatica è passiva. Registra stato HTTP, header selezionati e payload
di richiesta consentiti. Il corpo della risposta è contrassegnato come omesso
con motivo passive. Solo la raccolta manuale con bodies:true attiva lo streaming
che può interrompere una risposta lenta. Non ripetere una richiesta per acquisirne il corpo.
Il limite automatico è di 12 eventi, 48 KiB e 4096 byte per payload di richiesta.
Quattro raccolte per sessione, scadenza dopo 10 minuti. La modalità automatica
non rimuove raccolte manuali. Se tutti gli slot sono manuali, non registra.
Un evento concomitante non dimostra la causa del problema. Eventi fuori chiamata,
popup diversi dalla pagina iniziale ed errori applicativi con HTTP 200 non riconoscibili
dallo stato richiedono capture manuale preventiva. I contenuti liberi possono includere
dati riservati anche dopo la redazione.

Console e pageerror applicano la redazione prima del taglio. Testi oltre 16 KiB,
JSON incompleti o frammenti di oggetto JSON mescolati ad altro testo sono sostituiti
da un indicatore di omissione. Non è una garanzia per dati sensibili in testo libero.

Durante una raccolta manuale con bodies:true, pendingBodies indica quante letture
di risposta sono ancora in corso. Alla chiusura diventano unavailable con motivo
stopped. L'eventuale completamento tardivo può consegnare la risposta alla pagina
senza modificare la raccolta chiusa. Il motivo quota indica spazio insufficiente.

## Rete e console con poche letture

Nei profili diagnostic ed extended avvia la capture **prima** dell'azione.
Il preflight di cortex_debug indica permissions.requestBodies e responseBodies.
Per i soli metadati basta capture:true in cortex_open. Per i contenuti usa
cortex_capture start dopo l'apertura e prima della richiesta da osservare.

1. Avvia `{"action":"start","payloads":true,"bodies":true,"headers":["content-type","cache-control"]}` solo se servono entrambi i corpi e i permessi sono attivi.
2. Esegui il flusso una volta. Conserva sessionId, captureId e operationId.
3. Se evidence.capture.events contiene già l'eventId utile, usa subito detail.
   Altrimenti ferma la capture con stop e usa `{"action":"list","captureId":"ID","operationId":"OP","errorsOnly":true,"compact":true}`.
4. Mantieni sessionId in ogni chiamata. Segui nextCursor conservando i filtri.
   Seleziona un evento con `{"action":"detail","captureId":"ID","eventId":"EVENTO"}`.

La lista compatta omette testi, header e corpi. errorsOnly include HTTP da 400,
errori di trasporto, warning/error/pageerror e socket error. Togli il filtro
per gli errori applicativi con HTTP 200. operationId identifica l'operazione
attiva alla registrazione. Eventi asincroni tardivi possono avere un ID diverso.
Un evento Playwright contiene richiesta e stato, uno CDP separato può contenere
il corpo della risposta. Non dedurre una correlazione certa dal solo URL.
Le pagine intere si fermano anche a 60000 byte di eventi. Controlla dropped,
pending e listenerErrors prima di concludere.

Per abilitare i payload in uscita usa policy.allowRequestBodies=true, flag
--allow-request-bodies o CORTEX_HOST_ALLOW_REQUEST_BODIES=true nel wrapper Sophia.
Il permesso per le risposte rimane separato. Gli header selezionati richiedono
il permesso per la rispettiva direzione e funzionano anche senza streaming.
Sono ammessi content-type, content-length e cache-control. Cookie e authorization esclusi.
Payload opt-in per massimo 16 richieste diverse da GET/HEAD/OPTIONS, 4096 byte di
default (maxBodyBytes 256..16384), oggetti/array JSON e form URL-encoded con
valori ripetuti in array. Esclusi multipart, file e dati compressi. I campi sensibili
riconoscibili sono oscurati, il contenuto libero può includere dati riservati.
Nessun recupero retroattivo o reinvio. Per i limiti e i rischi di bodies vedere sotto.

Nel profilo extended, cortex_devtools con action storage conta anche cache CacheStorage
e database IndexedDB in parallelo, senza nomi o valori. Limite di attesa 300 ms
per inventario. La cache HTTP è disattivata dal routing, i service worker sono
bloccati. Questi conteggi riguardano il documento e l'origine correnti.

## Diagnosi automatica degli errori

Con diagnostics o target, cortex_debug sostituisce lastFailure.data con
dataOmitted:true se i record parziali sono già stati restituiti dal batch.
Il risultato del batch, il registro e cortex_debug senza filtri restano completi.

Leggi prima `diagnosis` nella risposta di errore. Cortex la aggiunge solo in presenza
di indizi utili, senza richiedere un secondo tool. Le osservazioni opzionali fallite
possono riportarla in `observationError.diagnosis`. Per ulteriori dettagli resta
disponibile `cortex_debug`. I successi ordinari non portano il rapporto diagnostico.

- Azioni e assert usano il target dello step fallito, anche in frame e gruppi each.
  `matches` è il conteggio osservato dopo l'errore. `target` indica un singolo
  indizio, ad esempio disabled, centerCovered, readOnly o found per un confronto.
  La verifica sostituisce il conteggio già usato per lastFailure e attende al massimo
  200 ms entro il budget residuo. Un DOM cambiato può differire da quello al clic.
- Per le attese, `waiting` riporta l'ultimo ostacolo campionato (overlay, aria-busy,
  jquery, scope, network, quiet o response). `pendingFetchXHR` conta le richieste
  attive sulla pagina. `responseStatus` indica l'ultimo stato diverso da quello atteso
  per lo stesso URL e metodo, se specificato.
- `concurrent` è un solo segnale della pagina durante lo step (stato HTTP o categoria
  di errore). La concomitanza non dimostra causalità. Nessun testo di console, valore
  di campo, URL o selettore viene aggiunto alla diagnosi.

Gli errori di validazione, i blocchi espliciti e i recuperi già dettagliati di ref
scaduti o ambigui mantengono le informazioni specifiche. Nessuna azione è ripetuta.
Screenshot, audit integrale e tracce restano su richiesta.

## Diagnostica nativa anche nel profilo base

Su una sessione aperta usa `cortex_debug({sessionId,diagnostics:"all",target:"s1-e1"})`.
Il target è facoltativo e può essere usato da solo con un ref corrente o un selettore di run.
Senza questi parametri la risposta resta compatta. Non combinarli con preflight, operationId
o closeSession. La risposta diagnostics è disponibile anche come JSON nel testo MCP.

- `events` mostra fino a 20 eventi della pagina, anche tra navigazioni, con sequenza,
  età in ms e conteggio degli eventi scartati. Distingue warning, console error, pageerror,
  crash, navigazione, errore di trasporto e HTTP da 400. pendingFetchXHR è il numero
  corrente sulla pagina. Gli errors legacy restano aggregati per sessione.
- `performance` riporta stato, rete indicativa, font, tempi dalla navigazione in ms,
  primo contenuto dipinto e risorse nel buffer Resource Timing, lente da 1000 ms.
  Tempi non ancora osservati null, byte parziali per cache e limiti cross-origin.
- `audit` analizza fino a 5000 elementi nel documento principale in ordine DOM.
  Controlla overflow orizzontale, immagini rotte, ID duplicati, busy, lingua, titolo,
  alt, indizi di etichette mancanti, tabIndex e vincoli dei form senza inviare eventi.
  Include elementi nascosti. Verificare truncated. Non certifica la conformità WCAG.
- `target` segnala missing, ambiguous, stale o found. Verifica disabilitazione, inert,
  visibilità, viewport, pointer-events e copertura del centro visibile. Box in pixel CSS
  [x,y,larghezza,altezza]. Non esegue click o scroll. È una fotografia, non garantisce
  che un'azione successiva riesca. Nessuna scansione interna degli iframe.

Per una verifica automatica controllare i campi specifici di diagnostics. ok indica
che la lettura è riuscita. Per stack, rete dettagliata, CSS, immagini e profiling
vedere [profili e autorizzazioni](evolution.it.md). Le nuove sezioni non raccolgono
valori dei campi, payload, messaggi console o URL delle risorse.

## Ricerca dei controlli su pagine con tabelle

Usa `cortex_peek({sessionId,mode:"actions",limit:10})` per individuare i ref dei controlli.
Con `query:"Mario Rossi"` la ricerca include anche il testo della riga. Restano disponibili
heading, alerts, moreControls e nextOffset. La risposta omette tables e la relativa
paginazione perché il browser salta la scansione delle tabelle per le anteprime.
Per vedere anche i dati usa il default controls, grid per le righe o extract per campi specifici.

Da cortex-node o dalla radice standalone esegui `node test/benchmark-actions.mjs`.
Il confronto usa due pagine locali con due pulsanti e 50 o 1000 righe, 5 coppie
di riscaldamento e 40 misurate in ordine alternato. Verifica la parità del JSON
escluse le tabelle e riporta p50 e p95 in ms e byte del testo MCP. Per contare
anche i token imposta CORTEX_BENCH_TOKENIZER al percorso assoluto del modulo
locale gpt-tokenizer 3.4.0 cjs/encoding/o200k_base.js. Il conteggio esclude
richiesta, catalogo, eventuale duplicazione del client e inferenza.

## Ottimizzazione del percorso di automazione

Il proxy mantiene controlli origin/redirect e TLS opaco; TCP_NODELAY e' attivo su entrambi i lati dei tunnel per evitare accodamento Nagle/delayed ACK dei piccoli record TLS. Nessun bypass delle policy, cambio TLS o log dei contenuti.

Per newSession il provider prepara il browser senza creare un contesto/pagina root inutilizzato. Il contesto root viene creato solo al primo uso condiviso; profili persistenti e provider embedded senza il nuovo metodo privato mantengono il percorso precedente. I contesti delle sessioni restano separati e service worker/sandbox/quote restano invariati.

wait_ready verifica il DOM soltanto quando non ci sono fetch/XHR pendenti; i controlli di rete restano sulla lane Node, senza round trip al renderer a ogni polling mentre la rete e' occupata. quietMs, jQuery, aria-busy e overlay mantengono le stesse condizioni di successo e deadline.

peek fonde readiness DOM e proiezione nello stesso evaluate e ricontrolla la rete prima di restituire il dato. Restano retry soltanto per letture interrotte da navigazione, mai replay delle azioni. I controlli scope e i guard origin rimangono attivi. Testi/visibilita' sono memorizzati solo per la singola valutazione sincrona; i ref vengono scritti sul DOM soltanto se cambiati. Nessuna cache fra chiamate o restituzione di dati obsoleti.

Le istruzioni MCP esplicitano l'uso di un batch unico con azioni, assert ed extract quando i selettori sono verificati: evitare peek ridondanti riduce chiamate e contesto. Questa indicazione non autorizza a inventare selettori, ignorare paginazione/partial, saltare assert o ripetere azioni incerte. Catalogo e contratti legacy sono preservati.

Le pagine create esplicitamente dal provider ricevono un flag interno consumato alla prima acquisizione: se sono ancora about:blank e non bloccate, open evita stopLoading e il reset about:blank aggiuntivo. I guard sono gia' installati prima della navigazione. Pagine riutilizzate, popup, errori/redirect bloccati e provider senza il flag mantengono il recupero precedente. Descrizioni ripetute negli step JSON sono accorpate nella guida del tool, mantenendo tutti i parametri, tipi, default, limiti e schemi chiusi, senza $ref o cambio profilo.

## Isolamento degli script

La policy host `allowScripts:true,isolateScripts:true` (CLI --allow-scripts --isolate-scripts; wrapper CORTEX_HOST_ALLOW_SCRIPTS=true e CORTEX_HOST_ISOLATE_SCRIPTS=true) assegna a ogni newSession un Chromium dedicato via launchServer su loopback, con sandbox attiva e senza ereditare il profilo persistente root. Endpoint di controllo e processi sono privati del provider. Rimane il massimo di quattro sessioni; il costo RAM/processi e' superiore al profilo condiviso.

Con questa policy evaluate e' negato nella sessione condivisa. Timeout/cancel su una sessione dedicata forza BrowserServer.kill fuori dalla FIFO e riporta conferma soltanto se il processo risulta terminato/disconnesso; gli effetti rimangono possible e lo stato unknown. La sessione chiusa non viene ricreata implicitamente. Negli altri profili resta il recupero best effort tramite CDP e chiusura della pagina. Cleanup runtime/sessione chiude anche i browser dedicati. Non e' una sandbox contro vulnerabilita' del sistema operativo o compromissioni del processo host.

## Differenze pixel

`cortex_observe({mode:"diff",diffKind:"pixels",sinceSnapshotId,...})` confronta PNG del server, con pixelThreshold 0..255 (default 20), maxChangedRatio 0..1 (default 0) e fino a dieci maskRects in coordinate CSS della viewport. Usa di default il crop della baseline. Riporta pixel confrontati/mascherati/cambiati, ratio, bounding box e verdetto within-threshold/different/inconclusive; se tutto e' mascherato non produce un PASS. Non valuta estetica o UX.

Target, epoch, viewport, scroll, crop e stabilita' devono coincidere, altrimenti resetRequired. Le immagini sono gia' mascherate come le osservazioni normali. Si conserva solo un massimo di quattro PNG in memoria per sessione, TTL 2 minuti e quota serializzata di 16 MiB condivisa col runtime. La decodifica riserva un budget temporaneo prima dell'allocazione; se manca quota occorre un crop piu' piccolo. La diff strutturale precedente resta il default. Nessuna nuova dipendenza grafica.

## Risposte HTTP diagnostiche

Richiedono permesso host `allowResponseBodies:true` (CLI --allow-response-bodies, wrapper Sophia CORTEX_HOST_ALLOW_RESPONSE_BODIES=true) e `capture start` con `bodies:true`. Default off. Usa lo stesso interceptor del guard origin/redirect, senza refetch: CDP takeResponseBodyAsStream/IO.read, chunk <=4096 byte, massimo 16 risposte e maxBodyBytes 256..16384 per risposta. Acquisisce solo JSON/text/plain non compressi con Content-Length dichiarato entro quota; verifica comunque i byte effettivi e interrompe lo stream oltre quota/timeout.

La modalita' dichiara perturbation=response-interception-can-abort-on-budget: una volta preso lo stream Chromium richiede fulfill/fail; risposte acquisite correttamente vengono restituite alla pagina con i byte originali, quelle oltre budget vengono annullate. Body memorizzati redatti e limitati anche dopo serializzazione JSON. Header selezionabili soltanto content-type/content-length/cache-control, nessun cookie o authorization. Queste quote riguardano i dati gestiti, non i buffer interni di Chromium; worker/SSE e risposte con lunghezza ignota restano esclusi. Dettagli delle API: https://chromedevtools.github.io/devtools-protocol/tot/Fetch/ e https://chromedevtools.github.io/devtools-protocol/tot/IO/.

Il deadline di acquisizione include anche Fetch.fulfillRequest; un comando di consegna bloccato non trattiene indefinitamente il guard. Su errore abortRequested indica il tentativo di annullamento; requestAborted=true richiede la conferma CDP. Se il backend e' disconnesso o non risponde, requestAborted=false non certifica gli effetti sulla pagina. Cleanup/abort hanno ciascuno un massimo aggiuntivo di 500 ms. Uno stream ottenuto dopo la scadenza viene chiuso senza leggere o consegnare dati.

## Evidenze degli errori

I fallimenti run dopo validazione includono evidenceId, operationId, step fallito e, quando disponibili, pageId/epoch e riferimenti agli ultimi dieci eventi della capture preventiva della stessa operazione. Non si acquisiscono retroattivamente body o console; copertura e perdite restano esplicite. `failureScreenshot:true` salva un artifact PNG locale soltanto su errore, nello spazio autorizzato del progetto. Puo' contenere dati visibili come il debug legacy: e' opt-in, non viene allegato inline e non viene richiesto di default. Il risultato registrato dal ledger conserva gli stessi riferimenti al retry, senza nuove azioni.

## Estrazione con totale atteso

Negli step `extract`, `expectTotal` opzionale attende che il totale degli elementi visibili corrisponda al numero richiesto e ne legge i campi nella stessa valutazione DOM sincrona. Il totale viene verificato prima di offset/limit: non e' il numero della sola pagina restituita. E' distinto da `expect_count`, che continua a contare tutti i nodi corrispondenti al locator, anche nascosti.

```json
{"op":"extract","target":"#imprese tbody tr","expectTotal":25,"limit":3,"fields":[{"name":"riga","maxLength":300}]}
```

Usare soltanto selettori verificati. Il risultato mantiene total, records, nextOffset e incomplete; per raccogliere tutto occorre completare la paginazione. Se il totale non viene raggiunto entro il timeout dello step, l'estrazione fallisce senza restituire record da uno stato non corrispondente e il batch non esegue gli step successivi. expectTotal=0, iframe, scope e figli extract di each mantengono gli stessi contratti. Il controllo riguarda il DOM visibile corrente, non il totale remoto di una griglia virtualizzata o paginata lato server; waitForReady=false conserva l'indicazione di lettura parziale. Non e' una transazione di rete e non congela la pagina dopo la risposta. Il campo non e' ammesso in altri tipi di step; omettendolo il comportamento precedente resta invariato.

In caso di timeout locale della lettura con expectTotal, il messaggio riporta anche l'ultimo totale visibile osservato entro il budget. E' un campione precedente, non una certificazione dello stato corrente. Se readiness/rete non hanno consentito alcun conteggio valido, lo dichiara senza inventare zero o riutilizzare dati di chiamate precedenti. Non vengono inclusi record; il totale atteso non va modificato automaticamente per aggirare un assert fallito. Cancellazione e scadenza del budget globale conservano la propria diagnostica.

## Diagnostica degli argomenti

Il recupero `StaleRef` propone al massimo cinque candidati compatibili nel medesimo scope e nel vincolo withinRow esplicito, senza estenderlo ad altri record se non trova corrispondenze. La riga ricordata da un precedente peek mirato serve soltanto a privilegiare candidati; se il testo cambia rimangono le alternative precedenti. Il riferimento scaduto continua a fallire con failedStepExecuted=false: nessuna azione viene eseguita o ripetuta dal recupero e la scelta del candidato richiede una nuova chiamata esplicita.

Un withinRow esplicito viene applicato prima della preferenza per il nome ricordato. Se il controllo nella riga richiesta cambia etichetta, i controlli di altre righe che conservano il vecchio nome non nascondono quelli rinominati. I candidati non certificano equivalenza semantica: occorre verificarli e richiamare esplicitamente l'azione. Le guardie sulle azioni sensibili si applicano anche al nuovo riferimento scelto.

Gli errori di schema indicano il percorso del campo e il vincolo atteso (tipo, obbligatorieta', enum, lunghezza, formato o cardinalita'). I percorsi degli array usano indici da zero; failedAt mantiene il contratto da uno. Sono riportati soltanto nomi e vincoli definiti nello schema, mai valori ricevuti o nomi di campi sconosciuti. La validazione continua a precedere l'avvio del browser ed e' coerente fra sessione condivisa e isolata. Non vengono aggiunti campi o tool al catalogo; la diagnostica estesa compare soltanto sugli errori.

## Attese AJAX

Le proiezioni DOM riutilizzano il computed style per nodo nella singola valutazione e leggono il testo delle righe per il matching soltanto quando c'e' una query. Visibilita', paginazione, redazione e output restano invariati; nessuna cache del DOM viene conservata fra operazioni. Misure e limiti sono nel diario interno delle ottimizzazioni, non incluso nel repository.

Nei batch run, `wait_ready` attende fetch/XHR osservati dalla pagina, jQuery.active e aria-busy nello scope. `ready:{overlays:[".loading"],quietMs:100}` applica la stessa attesa prima di uno step. Le condizioni devono restare pronte per quietMs; timeout per-step e budget batch restano vincolanti. Non certifica la quiete di WebSocket o worker.

La quiete di rete viene invalidata anche da richieste fetch/XHR iniziate e concluse tra due letture DOM: una revisione per pagina registra start, completamento e fallimento delle richieste osservate. Il polling si sveglia alla scadenza residua di quietMs invece di arrotondarla al multiplo successivo di 40 ms. Un risultato DOM arrivato oltre il deadline non puo' produrre successo, anche con quietMs=0. La verifica DOM resta campionata, non un monitor continuo di tutte le mutazioni.

Le azioni click/fill/select/press/check/uncheck accettano `response:{url,method,status}`: il listener viene armato prima dell'azione e rilasciato sempre. URL esatto e origin autorizzato obbligatori, metodo/status opzionali. Il match copre la pagina selezionata e non dimostra causalita' se il background richiede contemporaneamente lo stesso URL. Un timeout dopo l'azione non autorizza il replay.

## Avvio delle sessioni con script isolati

Quando l'host abilita `allowScripts:true` e `isolateScripts:true`, una nuova sessione avvia direttamente il proprio browser dedicato. Il browser condiviso viene inizializzato soltanto quando un tool lo richiede. Due sessioni dedicate richiedono quindi due processi browser invece di tre; non ereditano profilo, cookie o proxy condivisi. Configurazione e origin vengono validati dal motore della sessione prima dell'avvio, e un lancio fallito libera lo slot senza fallback al browser condiviso. Restano attivi il proxy per origin esatti, i controlli sui redirect e la terminazione del processo dedicato in caso di script fuori budget. Per gli host senza isolamento degli script resta il percorso precedente.

Le misure di avvio e i loro limiti sono nel diario interno delle ottimizzazioni, non incluso nel repository. Dopo l'aggiornamento del codice occorre riavviare il server MCP Cortex.

## Osservazione visiva e paginazione delle griglie

`cortex_observe` legge la geometria dei controlli in una sola chiamata a Chromium. Conserva l'ordine della struttura, scarta i riferimenti ambigui o scaduti e usa coordinate locali quando osserva un iframe. Stili e fogli di stile vengono campionati insieme e il PNG viene codificato una sola volta per snapshot.

Nelle letture senza filtro, `cortex_peek` calcola il testo dei soli controlli restituiti e conta le righe visibili delle sole tabelle della pagina richiesta. Le letture filtrate continuano a cercare anche nelle tabelle successive. Dopo l'aggiornamento occorre riconnettere il client al server MCP Cortex.

## Diagnostica iniziale

`cortex_debug({preflight:true, project_path, url})` verifica configurazione e origin richiesto senza avviare il browser. Restituisce ready, controlli falliti con indicazioni operative, catalogo e permessi host. Controlla la presenza dell'eseguibile, non certifica il lancio o le librerie di sistema. Non espone contenuti del .env o query dell'URL, non concede origin e non accetta sessionId/screenshot insieme al preflight. Un'istanza embedded senza provider di diagnostica riporta lo stato browser unknown.

## Baseline di verifica

Il package dichiara lo stesso intervallo Node supportato dal framework: Node 24.22.1+ nella major 24 oppure Node 26.13.0+ nella major 26, npm >=11.19.1. Non sono aggiornate le risoluzioni delle dipendenze. La CI installa Cortex prima del build dei package e include il modulo nel ciclo build. La verifica finale usa il gate affected del framework; standalone usa test:verify.

Il consumer standalone abilita la rete nel permission model soltanto sui runtime che espongono --allow-net; il checkout sorgente resta inaccessibile. Gate affected su baseline c988d528: PASS dopo questa correzione, inclusi i contratti framework e tutti gli scenari Cortex. Rilanciare setup e riconnettere gli MCP dopo l'aggiornamento dei metadata runtime.
