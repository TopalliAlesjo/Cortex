# Cortex improvements

**English** | [Italiano](improvements.it.md)

## Reliable diagnostics and reads

- In text logs, Authorization and Cookie are redacted to the end of the line. The API, Vue warn and React prefixes keep only explicitly allowed states. Ambiguous content is omitted.
- If the first record exceeds the budget, the read stops the plan without offering the same offset again. Reduce the fields or maxLength. In each, the name data is reserved for internal results, while extract accepts it.
- Row search uses the visible text before previews are truncated. An error in cortex_debug preserves the previous operational error.
- A structural diff with an image-only baseline returns resetRequired. Capture a new structure or hybrid baseline.

### Actions on the right row and complete groups

- withinRow compares the visible text of the row, like the cortex_peek search and the recovery candidates. A key present only in hidden text does not select the row. First and last name in different cells match "Mario Rossi". The row is checked again on the actual node immediately before the action. The same criterion applies to wait and expect_*. With withinRow, expect_count counts only within matching visible rows.
- If the fields of each do not fit the budget for all the elements of the requested page, the group stops before any action and the plan does not continue. The error states the usable limit. An explicit page that fits the budget and the continuation of extract are unchanged. Without limit, each covers all the elements: beyond 50 elements or 200 actions it stops before acting and asks for limit and offset. With an explicit limit it reports incomplete and nextOffset. To confirm an operation on all the elements, check the total first.
- expand checks the aria-controls panel before the click when aria-expanded, aria-selected and details are missing. If it is already visible, it does not click. If the panel is empty and has no dimensions, the state cannot be determined and an explicit click with an assertion is needed.
- check and uncheck perform at most one click. If the page regenerates the control without applying the change, the step times out without repeating the action. Explicit refs and the steps of each are exceptions: they follow the node already pinned.
- offset and tableOffset no longer have the 10000 maximum. Every nextOffset returned can be reused.
- The cortex_observe structural diff reuses the baseline's limit and target if omitted. If they change and the samples are not comparable, or the baseline's scope no longer exists, it returns resetRequired with reason sample-limit-or-scope-changed. The snapshot just captured can be the new baseline. Different limits remain comparable when both samples contain all the controls.

- In nested tables, the innermost row containing the text applies. An outer layout row does not make the buttons of other records usable.

### Text steps, opening and compact answers

`steps` accepts text in place of objects, also mixed in the same batch: `op target := value`. The first ` := ` separates the value, which stays literal. `click a @row Mario Rossi` equals `withinRow`. Use objects for `each`, `extract` with `fields`, `mock` and every option that text does not cover.

| Text | Object |
|---|---|
| `fill label:Name := Anna` | `{"op":"fill","target":"label:Name","value":"Anna"}` |
| `expect #status := Saved` | `{"op":"expect_text","target":"#status","value":"Saved"}` |
| `expect_count tr := 3` | `{"op":"expect_count","target":"tr","count":3}` |
| `expect_attribute #a := data-x=1` | `{"op":"expect_attribute","target":"#a","name":"data-x","value":"1"}` |

- `cortex_run` with `url` opens the page and then runs the steps in one call. After a redirect the answer reports the final `url`; if the server answers with an error, `status`, also when a step fails.
- `cortex_open` with `list:true` opens and lists controls and tables, one line each; `query` filters the list. `cortex_peek` with `mode:"list"` does the same on the current page.
- `read` waits for at least one visible match in the whole document and returns its visible text. Tables become one line per row, with cells separated by tabs. It reads at most 100 elements by default and 2000 characters each: `nextOffset` and `truncated` report the rest. It never returns field values.
- `errors` waits for the pending requests, images and scripts included for up to 3 seconds, and for 100 ms without activity unless an assertion that was false at first has confirmed the last action. Then it lists the failed ones as status, method and path (never the query string), grouped when equal, with page and console errors. `errors all` covers the whole life of the page. Called on its own it starts from the last list, so it includes what failed between two calls; after an action of the same batch, requests that failed before it are only counted. Unlike `expect_no_errors`, it does not stop the batch.
- Answers whose body the page never reads, for example `if((await fetch(url)).ok)`, do not hold anything back: Cortex asks the page which bodies it is reading. One being read is awaited to its end, however slow, even if the page shows something in the meantime.
- After an opening or an action, the first read waits up to 50 ms for a first change, unless an assertion has already seen it or the browser reports that the page has nothing to do soon: within 14 ms (about one frame) after an opening, 30 ms after an action. To wait for a specific result use `expect`.
- If the reads fill the budget before the last step, the batch stops without an error and `remainingSteps` says how many steps were not run. An `each` stopped between two elements is in `partialStep`: if it only reads, repeat it with `offset` set to its `nextOffset`. If it also acts, `done` says how many elements are finished: check which ones remain, since the actions may have changed the list.
- With `url`, the `mock` and `dialog` steps at the start of the batch already apply to the opening. `offline` applies after it.
- Over MCP, these lists and batches made only of text steps answer in plain text: `N lines` before a result counts the lines that come from the page. Failures always return the full JSON. `runtime.call` always returns `structuredContent`.

### Debug and test operations

These are cortex_run steps: no new tools, so a complete flow stays in a single call.

| Step | Use |
|---|---|
| `dialog` | Before the action: `value` accept, accept:text or dismiss. Without this step the dialog is closed, as before. Every dialog appears in `dialogs` with type, text and outcome, even if opened by cortex_evaluate; beyond the first 5, the number left out is reported (`omitted`). A confirmation with sensitive text requires allowDestructive. |
| `mock` | `response:{url,method,status}` and `value` as the body. Only exact URLs of authorized origins. `mock` without response removes the simulated responses. |
| `offline` | `value` on or off. |
| `upload` | `value`: files separated by `|`, relative to project_path. Only non-hidden files from the artifact folder or the folders in `CORTEX_UPLOAD_ROOTS` (in the project's .env, separated by commas) are allowed. |
| `click` with `download:true` | Saves the file in the artifacts and returns path and bytes. |
| `type`, `dblclick`, `rightclick`, `drag` | Key by key, double click, right click, dragging to `to`. In each, `to` can also be a shared area outside the element. |
| `back`, `forward`, `reload` | Page navigation. |
| `close` | Closes the current popup and returns to the page that opened it. |
| `select` | If the option is missing, the error returns the first 20 available in `options`. Options can also be read with extract on `select option`. |
| `expect_attribute`, `expect_checked` | `name` and `value` (for class, one class is enough); `value` true or false. |
| `expect_no_errors` | Fails if the batch produced page, console or network errors in any page of the flow, including popups and the originating page. Requests cancelled by a navigation do not count. `value` all considers the whole life of the page. |

A click on a link with `target=_blank` continues in the new tab even without `popup:true`; `close` returns to the previous one. For windows opened by scripts specify `popup:true`; if it is missing, the error reports `newPage:true` and the page address, from which the next call continues.

`frame` accepts nested iframes separated by `>>>`, for example `#outer >>> #inner`. `text/event-stream` responses do not block network waits. Neither do responses whose body the page never reads.

Dialog answers, mocks and offline apply only to the batch that declares them and are removed at the end, even on error.

### Fewer tokens and shorter waits

- The published catalog contains structure, allowed values and numeric ranges. Lengths, patterns and the full schema of the each steps are still checked by the server, which names the wrong parameter. Base profile: from 10135 to about 6500 bytes; extended: from 21887 to about 13400, including the new operations.
- cortex_run returns `url` only if the batch changed page, even on error. If expect_text or expect_attribute fail, `actual` reports the text found (at most 160 characters, credentials redacted, never field values).
- cortex_open adds `status` if the server answered with an HTTP error.
- Responses omit empty fields: heading, alerts, moreControls, evidence without a capture or screenshot, each groups without data (replaced by count). An automatic operationId appears only in errors or with an active capture; an operationId given by the client is always returned.
- An action on a missing target ends after about 2 seconds if the page is idle: document complete, no active requests or jQuery, no visible aria-busy and a stable DOM. It used to wait 8 seconds. An explicit timeout is always respected: set one for elements created by a longer timer.
- The same limit of about 2 seconds applies to an element that is disabled, covered, hidden or read-only, and to a missing menu option.
- cortex_peek also lists menu items, options, switches, editable areas and controls in open shadow roots.
- cortex_peek reads the modal window in the foreground. A query search with no results in `main` extends to the whole page, menus included.
- If the selector is wrong, the error suggests up to 3 candidates with ref and row text, chosen by words in common. With withinRow only controls from that row are suggested. This avoids the next peek.
- Condition polling starts at 10 ms and rises to 75 ms.
- click, double click, right click, check and expand use a fast path. A single read verifies that the element is visible, enabled, not covered and not animated, without waiting for Playwright's two frames. A guard in the page blocks the click if it reaches another element. In any doubtful case the full Playwright action runs. On the development machine a single click goes from about 50 to 14 ms.
- In frames the full Playwright action is always used: from the inside, what covers the frame cannot be seen.
- Isolated sessions do not wait for each other: each sessionId has its own queue. Calls without a sessionId stay in order among themselves.
- The proxy closes a transfer only after 5 minutes without data, so slow reports and exports do not become 502 errors. A response interrupted by the server is reported to the page immediately; if it is the main document, cortex_open fails at once instead of waiting 25 seconds.
- The operation log keeps the operationIds chosen by the client for the whole session (at most 256) and only the 128 most recent automatic ones.
- cortex_observe no longer returns designSample: cortex_design reads it from the stored snapshot.
- In each, the element identity check uses a single browser call: 10 clicks go from about 500 to 130 ms.
- wait_ready without quietMs waits for 100 ms of quiet, or 50 ms if fetch/XHR traffic has already occurred since the last action. If the page starts chained requests after a longer pause, specify quietMs or an explicit condition.
- The browser library is loaded after the catalog is read, before the first open. No browser is started in advance.
- Visible text containing "Cookie:" or "Authorization:" stays readable: only values shaped like credentials are redacted. In logs the end-of-line rule still applies. A credential typed by Cortex stays hidden everywhere while its field is on the page, and always in the addresses of failed requests. Once the field is gone, page text does not hide a word of up to 10 letters or a number of up to 7 digits: "demo" or "1234" would also erase unrelated data.

## Captures and operation log

When a capture is closed, network requests still in progress go from
`pending` to `stopped`. The `unfinished` count reports how many were not
observed to the end. Stopping concerns only the collection and does not cancel
the page's traffic. If the quota prevents saving all the final details, the
observed state and the `dropped` counter remain. Once the maximum number of
events is reached, excess console messages are counted without reading their text.

In the operationId log, the 64 KiB limit per result counts JSON repeated
identically in content and structuredContent once. When the same result is
requested, Cortex rebuilds both representations without repeating the action.
Distinct text, annotations and other blocks still count in full.

## Automatic error capture

With the diagnostic or extended profile and **both** host permissions for HTTP bodies,
cortex_open, cortex_run and cortex_peek observe the selected page during the call.
The first anomaly creates a capture in memory. The signals are console and JavaScript
errors, failed requests and HTTP responses of 400 or above on documents, fetch or XHR.
For the URL and method expected in the step, the comparison with the explicit status
prevails, even if it is not 400. Manual collection takes precedence and keeps its own
options. No action is repeated.

On a run error use `evidence.capture.captureId`. If the call succeeds but observed
anomalies, or a read fails, look for `captureId` in the response. The collection
closes at the end of the call. Use cortex_capture list with sessionId and captureId,
without stop. The automatic list is compact by default. Use detail with eventId to
read only the data you need, or compact:false for the full page.

Automatic collection is passive. It records HTTP status, selected headers and allowed
request payloads. The response body is marked as omitted with reason passive.
Only manual collection with bodies:true activates streaming, which can interrupt
a slow response. Do not repeat a request to capture its body.
The automatic limit is 12 events, 48 KiB and 4096 bytes per request payload.
Four collections per session, expiring after 10 minutes. The automatic mode
does not remove manual collections. If all the slots are manual, it does not record.
A concurrent event does not prove the cause of the problem. Events outside the call,
popups other than the initial page, and application errors with HTTP 200 that cannot be
recognized from the status require a manual capture started in advance. Free-form content
may include confidential data even after redaction.

Console and pageerror apply redaction before truncation. Texts over 16 KiB,
incomplete JSON or JSON object fragments mixed with other text are replaced
by an omission marker. This is not a guarantee for sensitive data in free text.

During a manual collection with bodies:true, pendingBodies reports how many response
reads are still in progress. On close they become unavailable with reason
stopped. A late completion may deliver the response to the page
without changing the closed collection. The reason quota means insufficient space.

## Network and console with few reads

In the diagnostic and extended profiles start the capture **before** the action.
The cortex_debug preflight reports permissions.requestBodies and responseBodies.
For metadata only, capture:true in cortex_open is enough. For contents use
cortex_capture start after opening and before the request to observe.

1. Start `{"action":"start","payloads":true,"bodies":true,"headers":["content-type","cache-control"]}` only if you need both bodies and the permissions are active.
2. Run the flow once. Keep sessionId, captureId and operationId.
3. If evidence.capture.events already contains the useful eventId, use detail right away.
   Otherwise stop the capture with stop and use `{"action":"list","captureId":"ID","operationId":"OP","errorsOnly":true,"compact":true}`.
4. Keep sessionId in every call. Follow nextCursor, keeping the filters.
   Select an event with `{"action":"detail","captureId":"ID","eventId":"EVENT"}`.

The compact list omits texts, headers and bodies. errorsOnly includes HTTP 400 and above,
transport errors, warning/error/pageerror and socket errors. Remove the filter
for application errors with HTTP 200. operationId identifies the operation
active at recording time. Late asynchronous events may have a different ID.
A Playwright event contains request and status; a separate CDP event may contain
the response body. Do not infer a certain correlation from the URL alone.
Full pages also stop at 60000 bytes of events. Check dropped,
pending and listenerErrors before drawing conclusions.

To enable outgoing payloads use policy.allowRequestBodies=true, the flag
--allow-request-bodies or CORTEX_HOST_ALLOW_REQUEST_BODIES=true in the Sophia wrapper.
The permission for responses remains separate. Selected headers require
the permission for their direction and also work without streaming.
content-type, content-length and cache-control are allowed. Cookie and authorization are excluded.
Opt-in payloads for at most 16 requests other than GET/HEAD/OPTIONS, 4096 bytes by
default (maxBodyBytes 256..16384), JSON objects/arrays and URL-encoded forms with
repeated values as arrays. Multipart, files and compressed data are excluded. Recognizable
sensitive fields are redacted; free-form content may include confidential data.
No retroactive recovery or resending. For the limits and risks of bodies see below.

In the extended profile, cortex_devtools with action storage also counts CacheStorage
caches and IndexedDB databases in parallel, without names or values. The wait limit is
300 ms per inventory. The HTTP cache is disabled by routing and service workers are
blocked. These counts concern the current document and origin.

## Automatic error diagnosis

With diagnostics or target, cortex_debug replaces lastFailure.data with
dataOmitted:true if the partial records were already returned by the batch.
The batch result, the log and cortex_debug without filters remain complete.

Read `diagnosis` in the error response first. Cortex adds it only when there are
useful clues, without requiring a second tool. Failed optional observations
may report it in `observationError.diagnosis`. For further details
`cortex_debug` remains available. Ordinary successes do not carry the diagnostic report.

- Actions and assertions use the target of the failed step, also in frames and each groups.
  `matches` is the count observed after the error. `target` gives a single
  clue, for example disabled, centerCovered, readOnly or found for a comparison.
  The check replaces the count already used for lastFailure and waits at most
  200 ms within the remaining budget. A changed DOM may differ from the one at click time.
- For waits, `waiting` reports the last obstacle sampled (overlay, aria-busy,
  jquery, scope, network, quiet or response). `pendingFetchXHR` counts the requests
  active on the page. `responseStatus` gives the last status different from the expected
  one for the same URL and method, if specified.
- `concurrent` is a single signal from the page during the step (HTTP status or error
  category). Concurrence does not prove causality. No console text, field
  value, URL or selector is added to the diagnosis.

Validation errors, explicit blocks and the already detailed recoveries of expired
or ambiguous refs keep their specific information. No action is repeated.
Screenshots, the full audit and traces remain on request.

## Native diagnostics in the base profile too

On an open session use `cortex_debug({sessionId,diagnostics:"all",target:"s1-e1"})`.
The target is optional and can be used alone, with a current ref or a run selector.
Without these parameters the response stays compact. Do not combine them with preflight,
operationId or closeSession. The diagnostics response is also available as JSON in the MCP text.

- `events` shows up to 20 page events, also across navigations, with sequence,
  age in ms and a count of dropped events. It distinguishes warning, console error, pageerror,
  crash, navigation, transport error and HTTP 400 and above. pendingFetchXHR is the
  current number on the page. The legacy errors remain aggregated per session.
- `performance` reports state, indicative network, fonts, times since navigation in ms,
  first contentful paint and resources in the Resource Timing buffer, slow from 1000 ms.
  Times not yet observed are null; bytes are partial because of cache and cross-origin limits.
- `audit` analyzes up to 5000 elements in the main document in DOM order.
  It checks horizontal overflow, broken images, duplicate IDs, busy, language, title,
  alt, hints of missing labels, tabIndex and form constraints without dispatching events.
  It includes hidden elements. Check truncated. It does not certify WCAG conformance.
- `target` reports missing, ambiguous, stale or found. It checks disabled state, inert,
  visibility, viewport, pointer-events and whether the visible center is covered. Box in CSS
  pixels [x,y,width,height]. It does not click or scroll. It is a snapshot and does not
  guarantee that a later action succeeds. Iframes are not scanned internally.

For an automatic check, look at the specific diagnostics fields. ok means
that the read succeeded. For stacks, detailed network, CSS, images and profiling
see [profiles and authorizations](evolution.md). The new sections do not collect
field values, payloads, console messages or resource URLs.

## Finding controls on pages with tables

Use `cortex_peek({sessionId,mode:"actions",limit:10})` to find the refs of the controls.
With `query:"Mario Rossi"` the search also includes the row text. heading, alerts,
moreControls and nextOffset remain available. The response omits tables and their
pagination because the browser skips scanning the tables for previews.
To see the data too, use the default controls, grid for rows or extract for specific fields.

From cortex-node or the standalone root run `node test/benchmark-actions.mjs`.
The comparison uses two local pages with two buttons and 50 or 1000 rows, 5 warm-up
pairs and 40 measured in alternating order. It verifies JSON parity
excluding the tables and reports p50 and p95 in ms and bytes of MCP text. To count
tokens too, set CORTEX_BENCH_TOKENIZER to the absolute path of the local module
gpt-tokenizer 3.4.0 cjs/encoding/o200k_base.js. The count excludes the
request, the catalog, any duplication by the client and inference.

## Optimizing the automation path

The proxy keeps origin/redirect checks and opaque TLS; TCP_NODELAY is active on both sides of the tunnels to avoid Nagle/delayed ACK queuing of small TLS records. No policy bypass, TLS change or content logging.

For newSession the provider prepares the browser without creating an unused root context/page. The root context is created only on the first shared use; persistent profiles and embedded providers without the new private method keep the previous path. Session contexts remain separate, and service workers/sandbox/quotas are unchanged.

wait_ready checks the DOM only when there are no pending fetch/XHR; the network checks stay on the Node lane, without a round trip to the renderer on every poll while the network is busy. quietMs, jQuery, aria-busy and overlay keep the same success conditions and deadlines.

peek merges DOM readiness and projection in the same evaluate and checks the network again before returning the data. Retries remain only for reads interrupted by navigation, never replays of actions. Scope checks and origin guards remain active. Texts/visibility are memoized only for the single synchronous evaluation; refs are written to the DOM only if changed. No cache between calls and no stale data returned.

The MCP instructions spell out the use of a single batch with actions, assertions and extract when the selectors are verified: avoiding redundant peeks reduces calls and context. This does not authorize inventing selectors, ignoring pagination/partial, skipping assertions or repeating uncertain actions. The legacy catalog and contracts are preserved.

Pages explicitly created by the provider receive an internal flag consumed on first acquisition: if they are still about:blank and not blocked, open avoids stopLoading and the additional about:blank reset. The guards are already installed before navigation. Reused pages, popups, blocked errors/redirects and providers without the flag keep the previous recovery. Repeated descriptions in the JSON steps are merged into the tool guide, keeping all the parameters, types, defaults, limits and closed schemas, without $ref or a profile change.

## Script isolation

The host policy `allowScripts:true,isolateScripts:true` (CLI --allow-scripts --isolate-scripts; wrapper CORTEX_HOST_ALLOW_SCRIPTS=true and CORTEX_HOST_ISOLATE_SCRIPTS=true) assigns each newSession a dedicated Chromium through launchServer on loopback, with the sandbox active and without inheriting the persistent root profile. The control endpoint and the processes are private to the provider. The maximum of four sessions remains; the RAM/process cost is higher than with the shared profile.

With this policy evaluate is denied in the shared session. A timeout/cancel on a dedicated session forces BrowserServer.kill outside the FIFO and reports confirmation only if the process turns out to be terminated/disconnected; the effects remain possible and the state unknown. The closed session is not implicitly recreated. In the other profiles the best-effort recovery through CDP and page closing remains. Runtime/session cleanup also closes the dedicated browsers. It is not a sandbox against operating system vulnerabilities or compromise of the host process.

## Pixel differences

`cortex_observe({mode:"diff",diffKind:"pixels",sinceSnapshotId,...})` compares PNGs on the server, with pixelThreshold 0..255 (default 20), maxChangedRatio 0..1 (default 0) and up to ten maskRects in CSS coordinates of the viewport. By default it uses the baseline's crop. It reports compared/masked/changed pixels, ratio, bounding box and the verdict within-threshold/different/inconclusive; if everything is masked it does not produce a PASS. It does not judge aesthetics or UX.

Target, epoch, viewport, scroll, crop and stability must match, otherwise resetRequired. The images are already masked like normal observations. At most four PNGs per session are kept in memory, with a 2-minute TTL and a serialized quota of 16 MiB shared with the runtime. Decoding reserves a temporary budget before allocation; if the quota is insufficient, a smaller crop is needed. The previous structural diff remains the default. No new graphics dependency.

## Diagnostic HTTP responses

They require the host permission `allowResponseBodies:true` (CLI --allow-response-bodies, Sophia wrapper CORTEX_HOST_ALLOW_RESPONSE_BODIES=true) and `capture start` with `bodies:true`. Off by default. They use the same interceptor as the origin/redirect guard, without refetching: CDP takeResponseBodyAsStream/IO.read, chunks <=4096 bytes, at most 16 responses and maxBodyBytes 256..16384 per response. Only uncompressed JSON/text/plain with a declared Content-Length within the quota is captured; the actual bytes are checked anyway and the stream is interrupted beyond the quota/timeout.

The mode declares perturbation=response-interception-can-abort-on-budget: once the stream has been taken, Chromium requires fulfill/fail; responses captured correctly are returned to the page with their original bytes, those over budget are aborted. Stored bodies are redacted and limited, also after JSON serialization. The only selectable headers are content-type/content-length/cache-control, no cookies or authorization. These quotas concern managed data, not Chromium's internal buffers; workers/SSE and responses of unknown length remain excluded. API details: https://chromedevtools.github.io/devtools-protocol/tot/Fetch/ and https://chromedevtools.github.io/devtools-protocol/tot/IO/.

The capture deadline also includes Fetch.fulfillRequest; a blocked delivery command does not hold the guard indefinitely. On error abortRequested reports the attempt to abort; requestAborted=true requires CDP confirmation. If the backend is disconnected or does not respond, requestAborted=false does not certify the effects on the page. Cleanup/abort each have an additional maximum of 500 ms. A stream obtained after the deadline is closed without reading or delivering data.

## Error evidence

Run failures after validation include evidenceId, operationId, the failed step and, when available, pageId/epoch and references to the last ten events of the capture started beforehand for the same operation. Bodies or console are not captured retroactively; coverage and losses remain explicit. `failureScreenshot:true` saves a local PNG artifact only on error, in the project's authorized space. It may contain visible data, like legacy debug: it is opt-in, is not attached inline and is not requested by default. The result recorded by the ledger keeps the same references on retry, without new actions.

## Extraction with an expected total

In `extract` steps, the optional `expectTotal` waits until the total of visible elements matches the requested number and reads their fields in the same synchronous DOM evaluation. The total is checked before offset/limit: it is not the number of the returned page alone. It is distinct from `expect_count`, which still counts all the nodes matching the locator, including hidden ones.

```json
{"op":"extract","target":"#companies tbody tr","expectTotal":25,"limit":3,"fields":[{"name":"row","maxLength":300}]}
```

Use only verified selectors. The result keeps total, records, nextOffset and incomplete; to collect everything, complete the pagination. If the total is not reached within the step timeout, the extraction fails without returning records from a non-matching state and the batch does not run the following steps. expectTotal=0, iframes, scope and the extract children of each keep the same contracts. The check concerns the current visible DOM, not the remote total of a virtualized or server-paginated grid; waitForReady=false keeps the partial-read indication. It is not a network transaction and does not freeze the page after the response. The field is not allowed in other step types; when it is omitted, the previous behavior is unchanged.

On a local timeout of a read with expectTotal, the message also reports the last visible total observed within the budget. It is an earlier sample, not a certification of the current state. If readiness/network allowed no valid count, it says so without inventing zero or reusing data from previous calls. No records are included; the expected total must not be changed automatically to get around a failed assertion. Cancellation and expiry of the global budget keep their own diagnostics.

## Argument diagnostics

`StaleRef` recovery proposes at most five compatible candidates in the same scope and within the explicit withinRow constraint, without extending it to other records if it finds no matches. The row remembered from a previous targeted peek only serves to favor candidates; if the text changes, the previous alternatives remain. The expired reference still fails with failedStepExecuted=false: the recovery neither executes nor repeats any action, and choosing the candidate requires a new explicit call.

An explicit withinRow is applied before the preference for the remembered name. If the control in the requested row changes label, controls in other rows that keep the old name do not hide the renamed ones. Candidates do not certify semantic equivalence: verify them and call the action again explicitly. The guards on sensitive actions also apply to the newly chosen reference.

Schema errors give the field path and the expected constraint (type, required, enum, length, format or cardinality). Array paths use zero-based indices; failedAt keeps its one-based contract. Only names and constraints defined in the schema are reported, never received values or names of unknown fields. Validation still precedes browser startup and is consistent between shared and isolated sessions. No fields or tools are added to the catalog; the extended diagnostics appear only on errors.

## AJAX waits

DOM projections reuse the computed style per node within a single evaluation and read the row text for matching only when there is a query. Visibility, pagination, redaction and output are unchanged; no DOM cache is kept between operations. Measurements and limits are in the internal optimization journal, which is not included in the repository.

In run batches, `wait_ready` waits for fetch/XHR observed from the page, jQuery.active and aria-busy in the scope. `ready:{overlays:[".loading"],quietMs:100}` applies the same wait before a step. The conditions must stay ready for quietMs; the per-step timeout and the batch budget remain binding. It does not certify that WebSockets or workers are quiet.

Network quiet is also invalidated by fetch/XHR requests that start and finish between two DOM reads: a per-page revision records the start, completion and failure of the observed requests. Polling wakes up at the remaining quietMs deadline instead of rounding it to the next multiple of 40 ms. A DOM result that arrives after the deadline cannot produce a success, even with quietMs=0. The DOM check remains sampled; it is not a continuous monitor of every mutation.

The click/fill/select/press/check/uncheck actions accept `response:{url,method,status}`: the listener is armed before the action and always released. Exact URL and authorized origin are required, method/status are optional. The match covers the selected page and does not prove causality if the background requests the same URL at the same time. A timeout after the action does not authorize a replay.

## Starting sessions with isolated scripts

When the host enables `allowScripts:true` and `isolateScripts:true`, a new session directly starts its own dedicated browser. The shared browser is initialized only when a tool requires it. Two dedicated sessions therefore need two browser processes instead of three; they do not inherit a shared profile, cookies or proxy. Configuration and origins are validated by the session engine before startup, and a failed launch frees the slot without falling back to the shared browser. The proxy for exact origins, the redirect checks and the termination of the dedicated process when a script exceeds its budget remain active. Hosts without script isolation keep the previous path.

Startup measurements and their limits are in the internal optimization journal, which is not included in the repository. After updating the code, restart the Cortex MCP server.

## Visual observation and grid pagination

`cortex_observe` reads the geometry of the controls in a single call to Chromium. It keeps the order of the structure, discards ambiguous or expired references and uses local coordinates when observing an iframe. Styles and stylesheets are sampled together and the PNG is encoded only once per snapshot.

In reads without a filter, `cortex_peek` computes the text of only the returned controls and counts the visible rows of only the tables on the requested page. Filtered reads still search the following tables too. After updating, reconnect the client to the Cortex MCP server.

## Initial diagnostics

`cortex_debug({preflight:true, project_path, url})` checks the configuration and the requested origin without starting the browser. It returns ready, failed checks with practical guidance, the catalog and the host permissions. It checks that the executable is present; it does not certify the launch or the system libraries. It does not expose the contents of .env or the URL query, does not grant origins and does not accept sessionId/screenshot together with preflight. An embedded instance without a diagnostics provider reports the browser state as unknown.

## Verification baseline

The package declares the same Node range supported by the framework: Node 24.22.1+ in major 24 or Node 26.13.0+ in major 26, npm >=11.19.1. Dependency resolutions are not updated. The CI installs Cortex before building the packages and includes the module in the build cycle. The final verification uses the framework's affected gate; standalone uses test:verify.

The standalone consumer enables networking in the permission model only on runtimes that expose --allow-net; the source checkout remains inaccessible. Affected gate on baseline c988d528: PASS after this fix, including the framework contracts and all the Cortex scenarios. Run setup again and reconnect the MCP servers after updating the runtime metadata.
