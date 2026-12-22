# Compatibility

**English** | [Italiano](compatibility.it.md)

Source baseline: 9def48b5deee08ec4bb842447c9b814367645850.

Preserved: the four names/inputs/outputs, sessionId/newSession/closeSession, targeted refs and extractions, the limits of 25 steps/200 atomic operations/each max 50, cookies and storage in the context, errors and explicit screenshots.
The internal ref namespace is cortex.refs; IDs do not persist and are not migrated between processes.

Intentional changes:
- MCP identity cortex, current version 0.2.0-dev.1.
- No browser_* tools and no legacy/all BROWSER_TOOL_PROFILE.
- Default artifacts in ~/.cortex/artifacts; no Sophia paths.
- Independent core, embedding API and CLI; closing the runtime is terminal.
- Bounded queue and explicit cancellation; FIFO across sessions too.
- Optional host policy as a ceiling; relative paths without a project are rejected.
- Launch config immutable after startup; Chromium sandbox enabled.
- No legacy monitoring and no console/network content collected by the root session.
- Persistent profile for root only; no personal browser or external CDP.

Node >=24.22.1 <25 or >=26.13.0 <27, npm >=11.19.1. Pinned initial dependencies: SDK 1.32.1, dotenv 17.3.1, Playwright 1.58.2 and Chromium 145.0.7632.6.
Local verification was run on Windows; the CI matrix includes Linux, Windows and macOS. Results and the verification command are in the [README](../README.md#testing-and-troubleshooting). macOS means Chromium on macOS, not Safari/Safari DevTools.

Increment `0.2.0-dev.1`: the default is still 4 tools; optional profiles have 6/7/up to 10, with new v1 contracts. Run adds operationId and hover/focus/scroll/resize; debug can read the ledger/pages in the extended profiles. Image blocks are preserved in the envelope of isolated sessions.
The legacy screenshot is now faithful to the page's fonts/animations: an intentional change to the visual evidence; names and screenshotLocal are preserved.
After updating the checkout run `npm ci --ignore-scripts`; if Playwright changes, run `npm run browser:install` again. Restart Cortex/reconnect the client to load the code and catalog.
Detailed roadmap status and limitations: [evolution.md](evolution.md). Verification: [README](../README.md#testing-and-troubleshooting).
