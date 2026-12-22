# Sicurezza

[English](security.md) | **Italiano**

Preservati proxy HTTP/CONNECT/Upgrade su loopback, origin esatti, route Playwright, controllo Location redirect tramite CDP interno e service worker bloccati.
Nessun trasporto MCP HTTP remoto o attach CDP esterno. JavaScript arbitrario browser soltanto con capability host esplicita; non dispone di Node/filesystem. I quattro tool Cortex legacy restano disponibili; nessun namespace browser_* Sophia.

Il browser usa la sandbox Chromium predefinita abilitata: nessun --no-sandbox. Su Linux root/container predisporre un utente e un ambiente sandbox compatibili; non si applica un fallback permissivo.

Su Ubuntu 24.04 e successivi, AppArmor può impedire la creazione dei namespace utente ai browser scaricati da Playwright. L'amministratore può predisporre un profilo AppArmor per gli eseguibili Chromium oppure indicare un sandbox helper di sistema già installato e correttamente configurato. Per esempio, con Google Chrome installato:

```sh
export CHROME_DEVEL_SANDBOX=/opt/google/chrome/chrome-sandbox
```

L'helper deve essere di proprietà root e avere il bit setuid. Non impostare setuid su binari arbitrari. La CI Ubuntu installa invece un profilo AppArmor con permesso `userns` per i soli percorsi esatti dei binari Chromium scaricati da Playwright, mantenendo la sandbox abilitata e le restrizioni generali del sistema. Per diagnosticare l'avvio da un checkout usare `node test/browser-startup.mjs`; questo comando non avvia un server MCP. Riferimento: [documentazione Chromium sulla sandbox e AppArmor](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md).

Sessioni isolate: massimo 4, massimo 3 pagine per contesto. TTL 10 minuti, cleanup alla chiamata successiva. Cookie/localStorage/ref/diagnostica separati; processo browser condiviso, non isolamento OS.
La sessione senza sessionId rimane condivisa. Usare newSession:true per attività indipendenti.

Redazione di token riconoscibili e URL senza query/fragment; niente valori input o log rete/console integrali nell'output. Testi visibili, path URL e PNG possono comunque contenere dati aziendali.
Debug legacy: screenshot esclusivamente richiesto, PNG viewport locale creato in modo esclusivo con permessi privati dove supportati; retention a cura dell'host.
Observe opzionale: ImageContent inline, massimo 4 MP CSS/4 MiB PNG, maschera input/textarea/iframe/data-cortex-private, nessun file persistente. Non sostituisce una policy privacy sui dati visibili/canvas. I font non vengono più sostituiti.
La policy host può limitare progetti, artifact e profili; in sua assenza il client locale dispone delle autorizzazioni filesystem del processo.

upload invia alla pagina soltanto file ordinari e non nascosti della cartella artifact o delle cartelle elencate in CORTEX_UPLOAD_ROOTS; il resto del progetto, comprese le configurazioni, è escluso. La policy host uploadRoots può limitare le cartelle ammesse. I link simbolici sono risolti prima del controllo. click con download:true salva il file negli artifact con nome univoco; dimensione e retention sono a cura dell'host.
I dialoghi vengono chiusi senza conferma, salvo uno step dialog esplicito; una conferma con testo sensibile richiede anche allowDestructive. mock e offline valgono per un solo batch e soltanto per gli origin autorizzati.

Prima di click, press ed expand l'etichetta viene confrontata con le parole sensibili: testo, titolo, tooltip e nome accessibile dell'elemento, del pulsante che lo contiene e di quello che si trova al centro, dove cade il click. I tasti di sola navigazione, come Escape e Tab, non richiedono autorizzazione. È una protezione dagli errori, non un controllo di accesso.

L'euristica riconosce in italiano e inglese le etichette di eliminazione, rimozione, svuotamento, invio, pagamento, approvazione e pubblicazione. allowDestructive è un override dell'euristica sulle etichette, non RBAC o autorizzazione al pagamento/invio/eliminazione.
StaleRef e AmbiguousTarget dichiarano lo step non eseguito; altri errori/timeout non danno la stessa garanzia. Non ripetere batch completati o con esito incerto.

Il proxy non è un firewall OS: non garantisce contenimento di Chromium compromesso, processi esterni, DNS rebinding o ogni protocollo browser. Nessun bypass TLS/certificate replacement.
La licenza è descritta in [licensing.md](licensing.it.md); le verifiche disponibili sono nel [README](../README.it.md#verifica-e-risoluzione-problemi). Eseguire `npm audit --omit=dev` per controllare le segnalazioni correnti delle dipendenze; i test non costituiscono una certificazione generale di sicurezza.

Le capture sono opt-in e preventive: console/rete redatte entro quote, body/header off. Le finestre sealed sono immutabili e scadono; nessun refetch per recuperare contenuti mancanti. I limiti sono su dati gestiti, non RSS o buffer interni del browser.
Evaluate timeout/cancel usa control lane e chiusura della pagina posseduta; esito unknown non autorizza replay. Il browser condiviso non fornisce isolamento di processo contro codice ostile.
DevTools non espone CDP arbitrario né trace browser-wide/heap snapshot/storage values. Debugger e profiling richiedono permessi host separati e hanno lease automatiche.
Dettagli e gap: [evolution.md](evolution.it.md). Nessuna certificazione fidelity/cache/SW, remoto multi-tenant o sandbox avversariale introdotta.
