# Cortex evolution: development increment, October 27, 2026

**English** | [Italiano](evolution.it.md)

Updated on November 9, 2026 with the [operational improvements](improvements.md): preflight, AJAX waits, correlated evidence, opt-in body streaming, pixel diff and dedicated browsers for scripts. This increment does not certify the whole roadmap: partial coverage and external checks remain. Private npm package; the status of the rights is stated in LICENSE.

## Activation and contracts

The host configuration `config.toolProfile` chooses an immutable catalog per connection:

| Profile | Tools |
|---|---|
| `base` (default) | 4 legacy |
| `visual` | 4 + observe/inspect |
| `diagnostic` | 4 + observe/inspect/capture |
| `extended` | up to 10; evaluate is absent without `policy.allowScripts: true` |

`config.modules` can select `visual`, `diagnostic`, `evaluate`, `design`, `devtools`. The bootstrap environment `CORTEX_TOOL_PROFILE` selects the profile; the project's `.env` can NOT enable modules, scripts, debugger or profiling. The advanced permissions are exclusively `policy.allowScripts`, `policy.allowDebugger`, `policy.allowTrace`. The last one enables the target timeline and coverage, not a global browser trace.

```js
import { createCortexRuntime } from 'cortex-browser-mcp';
const runtime = createCortexRuntime({
  projectPath: '/absolute/project',
  config: { toolProfile: 'diagnostic', origins: ['http://127.0.0.1:8080'] },
  policy: { origins: ['http://127.0.0.1:8080'] }
});
// For each activity: cortex_open({url, newSession:true, capture:true}),
// then sessionId on every tool. No personal browser is reused.
```

The new tools have `contractVersion:1`, `data`, `coverage`, `warnings`, an outputSchema and a matching JSON fallback. Images are MCP `ImageContent` blocks, never strings inside structuredContent. `imageDelivery=inline-emitted` means emitted by the server, not proof that the model perceived it. Responses report measured queueMs/serverCallMs, without including model time.

## Available features

### Observation and inspection

- `cortex_observe`: structure, image, hybrid, diff of the observed controls; explicit live, settled or normalized. Viewport, or an already visible crop/target, without automatic scrolling. Settled waits for current fonts and visible images within the timeout; it does not prove universal geometric stillness.
- Fonts are preserved in legacy debug too. Live keeps animations/caret. Normalized disables animations/caret and declares that transitionend may be emitted.
- New images mask input, textarea, iframe and `[data-cortex-private]`. This is not universal redaction of company text or canvas. Legacy debug keeps the explicitly requested local file and does not change the privacy policy.
- snapshotId/pageId/epoch, acquisition interval, viewport/scroll/DPR, PNG size/hash, CSS→bitmap mapping, best-effort/unstable consistency. No atomicity is promised. Hit-testing from the server bitmap only while the state is still compatible; no implicit coordinate clicks. Transformations made by the preview/client are not known to the server.
- `cortex_inspect`: bounded light DOM without input values, requested computed styles, candidate CSSOM with conditions and unknown winner, Chromium box/quads, partial browser AX, layout/ancestors/overflow, observed pseudo-elements/states, actual fonts through CDP when available. Fallbacks are declared for unavailable facets.
- Authorized frames: local structural reading and DOM/CSS inspection. Frame images, mapping of transformed frames, frame scripts/DevTools and OOPIF AX are not implemented. Closed shadow roots and source maps are not resolved. Refs are still verified on the live node for legacy actions.
- `cortex_run` adds hover/focus/scroll of a container/top-level resize; the limits remain 25 steps, 200 atomic operations and stop at the first error. The `cortex_observe` diff is structural or, with `diffKind: pixels`, on pixels; it does not judge aesthetic quality.

### Diagnostics and JavaScript

- `cortex_open(capture:true)` arms the listeners before the goto; `cortex_capture(start)` captures only future events. One active capture per session, automatic stop, status/summary/list/detail, and pagination only after the seal.
- Context request/response/failure, redirect hops, console warnings/errors and pageerror stacks, opaque identifiers, recognizable URLs and tokens redacted. An HTTP 500 is a received response, not a requestfailed.
- Optional WS: lifecycle and frame byte counts, payload omitted, at most 64 attached sockets. Downloads: metadata only, nothing saved. SSE is opaque; workers and traffic before the start are not certified. Quotas concern managed data, not the internal Playwright/CDP buffers.
- Body/header off by default: the host policy can authorize limited streaming capture for JSON/text/plain with selected headers. No response.body() or refetch; the actual bytes are checked independently of Content-Length. This diagnostic mode is explicitly perturbing: it restores the original response, or aborts it when over quota. Workers/SSE, disallowed MIME types, and compressed responses or responses without a length remain excluded. The full contract is in [improvements.md](improvements.md).
- `operationId` is optional in run and required in evaluate. In the extended profiles run generates one if it is missing. The ledger keeps the IDs for the life of the session, returns the known result for duplicates, and rejects different arguments and new IDs over quota. After a close/crash there is no exactly-once guarantee for the backend. The root ledger survives the browser's idle cleanup.
- `cortex_debug(operationId)` reads state and steps; `pages:true` lists the owned pages. The new tools accept owned pageIds for targeted operations. Permanent tab selection through run is not implemented.
- `cortex_evaluate` accepts a JavaScript body with `return`, `argumentJson`, pageId/epoch and timeout. It is always potentially mutating. No Node/host access. Bounded serializer without deliberately invoking getters/toJSON, tags for cycles/BigInt/undefined, and DOM descriptors.
- Timeout/cancel: a timer control lane separate from the FIFO. The shared profile tries Runtime.terminateExecution and closes the page. With the host policy isolateScripts=true every newSession has a dedicated browser, forcibly terminated on timeout; evaluate on the shared root is denied. Unknown outcome, possible effects and no replay; it is not a sandbox against compromise of the operating system/host.

### Design and DevTools

- `cortex_design`: build/get/compare/export/import of v1 profiles in memory, evidence from snapshots of the same session, ordered CSS samples and coverage/missing states. Draft/observed are separate from approval. Importing legacy v0 or a missing version migrates to v1 without mutating the input; future versions are rejected. Import does not preserve approvals.
- Only the host policy can approve samples through `approvedDesign={samplesHash,approver,version}`. No model parameter grants approval. Export is JSON to be saved explicitly through the host; no automatic persistence or arbitrary file input.
- The comparison compares ordered samples; it is not semantic matching of components. Stylesheet URLs without a content hash do not prove freshness: stale may be unknown. It does not certify aesthetics, UX, WCAG or user satisfaction.
- `cortex_devtools`: CDP metrics, numeric heap usage, storage counts without keys/values/cookies, execution coverage with a lease, pause/resume with auto-resume after at most 2 s, target timeline limited to LCP/layout-shift.
- `trace-start` is explicitly **target-performance-timeline**, not global Chromium Tracing. Browser-wide trace, heap snapshot, breakpoint/source debugger and arbitrary CDP methods remain unavailable, to avoid exposing other sessions and unbounded payloads.

## Quotas and lifecycle

| Resource | Limit in this increment |
|---|---|
| Managed runtime data | 64 MiB serialized/reserved, shared; not RSS |
| Snapshots/session | 20, 4 MiB total metadata, TTL 30 min and periodic sweep |
| PNG/call | max 4 MP CSS, 4 MiB encoded; one image/call, no new persistent file |
| Captures/session | 1 active, 4 kept, 30 s default / 120 s max |
| Events | 5000/capture, 4 MiB total metadata/session; explicit drops |
| Sealed captures | TTL 10 min, sweep 30 s, no retroactive detail |
| Ledger/session | 256 IDs, tombstones kept until close, cached responses max 64 KiB |
| Scripts | 32 KiB code, 16 KiB JSON argument, 2 s default/10 s max, 32 KiB result, depth 6 |
| Profiles | 10/session, 1 MiB total, TTL 30 min |
| DevTools | 1 MiB reserved/owned page, max 10 s coverage/timeline, 1000 timeline events |
| Structured output | max 64 KiB; request a smaller scope/list when exceeded |

Cleanup on close/session close/idle; collectors detached, timers cancelled, object groups/CDP released. New images stay in memory only during the call: no promise to delete legacy debug artifacts. The guarded modes (cache disabled by routing, SW blocked) remain unchanged and declared. No fidelity profile or multi-tenant remote HTTP has been introduced.

## Roadmap tracking

| Milestone | Implementation status | Gate still open |
|---|---|---|
| M0 | Contracts, matrix and source available license; ownership confirmed by the author | Independent verification of any prior rights not performed |
| M1 | Faithful inline image, mask/crop/metadata, hit-test, control diff and pixel diff with thresholds/masks | Real client/model canaries; frame transforms and cropping of the original snapshot bytes |
| M2 | Capture started in advance, metadata/console/query/detail, quotas/seal and limited opt-in body streaming | Full SSE/workers, compressed/length-less responses and backend coverage |
| M3 | Targeted DOM/CSSOM/computed/layout/AX/quads/fonts | Full cascade, source maps, advanced shadow/frames |
| M4 | Opt-in evaluate, serializer, target epoch, ledger and host opt-in dedicated browser killed on timeout | Cross-platform/soak certification and isolation of the host process/OS |
| M5 | Draft/host-approved profiles, import/migration/export and comparison | Full asset hash/source provenance, component matching and independent review |
| M6 | Timing/caps/control diff, A/B/C observation harness | Ablations, model cost/tokens and scientific protocol §12 |
| M7 | Planned native CI workflow and stdio/SDK fixtures | Native Linux/macOS runs, GUI clients and authenticated remote |
| M8 | Metrics/storage counts/heap usage, target coverage/timeline, debugger lease | Heap snapshot, isolated global trace, source debugger |

Do not mark the whole roadmap as complete on the basis of these smoke tests. A comparison with AI models, independent evaluators and a 60-minute soak requires a separate campaign.

## Validation and technical sources

Standalone gate: `npm run test:verify` (unit, browser/stdio, lifecycle, SDK/Chromium scenarios, isolation and tarball consumer). Local results and instructions are in the [README](../README.md#testing-and-troubleshooting).

Primary references consulted: [MCP Tools and ImageContent](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), [Playwright screenshot](https://playwright.dev/docs/api/class-page#page-screenshot), [Chromium PerformanceTimeline](https://chromedevtools.github.io/devtools-protocol/tot/PerformanceTimeline/). The implementation was also compared with the installed Playwright 1.58.2 code; current upstream does not certify the pinned version.

Restart the Cortex server and reconnect the client to load the updated code/catalog. If the lockfile changes, run `npm ci --ignore-scripts`; if Playwright changes, reinstall the browser with `npm run browser:install`.
