# Cortex Browser MCP

[![Leggi in italiano](https://img.shields.io/badge/Leggi_in-italiano-2f6fed?style=for-the-badge)](README.it.md)

Browser automation for AI agents: **targeted reads and batched actions**, using Chromium through Playwright and the MCP protocol over stdio.

Cortex cuts unnecessary context and round trips between the agent and the browser: open a page, read only the controls or data you need, then run several actions and checks in one call. The default profile exposes four tools.

**On unfamiliar pages: 60-78% fewer tokens and 1.1-3.6x faster in total** than Playwright MCP, Playwright CLI, Chrome DevTools MCP and agent-browser, on the same 6 tasks. Numbers, method and limitations are in [Efficiency and comparison](#efficiency-and-comparison).

**Status:** preview `0.2.0-dev.1`. Source-available: you may use and modify it, including for work. Reselling it or offering it as a paid service requires a separate agreement. See the [license](LICENSE), which defines the actual terms.

## What it does

| Base tool | Purpose |
|---|---|
| `cortex_open` | Opens an allowed URL, without an automatic snapshot. `list: true` also lists controls and tables. |
| `cortex_peek` | Finds controls, reads grids or extracts selected fields, with limits and pagination. |
| `cortex_run` | Opens a page if given a `url`, then runs actions, assertions and reads in a batch, including on repeated records with `each`. |
| `cortex_debug` | Checks the configuration without starting the browser (`preflight`), returns compact diagnostics, saves a screenshot on request and closes isolated sessions. |

Examples: fill in forms, check AJAX flows, read tables, expand repeated sections and verify the result without rereading the whole page each time.

### `cortex_run` operations

| Group | Operations |
|---|---|
| Actions | `click`, `dblclick`, `rightclick`, `fill`, `type`, `select`, `press`, `check`, `uncheck`, `expand`, `hover`, `focus`, `scroll`, `drag`, `upload` |
| Page | `back`, `forward`, `reload`, `resize`, `close` for popups |
| Waits | `wait`, `wait_ready` for AJAX, overlays and `aria-busy` |
| Assertions | `expect_url`, `expect_visible`, `expect_hidden`, `expect_count`, `expect_text`, `expect_value`, `expect_attribute`, `expect_checked`, `expect_no_errors` |
| Data and groups | `read`, `extract`, `each`, `errors` for failed requests |
| Batch environment | `dialog`, `mock`, `offline` |

`click` also accepts `download: true` to save a file and `popup: true` to follow a new window. Actions whose labels look sensitive in English or Italian, such as delete, send or pay, are blocked unless you set `allowDestructive: true`. This guards against mistakes; it is not access control. More in [operational improvements](docs/improvements.md).

### Profiles

| Profile | Tools | Adds |
|---|---|---|
| `base` (default) | 4 | The tools in the first table |
| `visual` | 6 | `cortex_observe`: images, structure and pixel comparison; `cortex_inspect`: DOM, CSS, layout and accessibility |
| `diagnostic` | 7 | `cortex_capture`: network and console, to be started before the actions |
| `extended` | 9 or 10 | `cortex_design` and `cortex_devtools`; `cortex_evaluate` only with `--allow-scripts` |

Choose one at startup, for example `node bin/cortex.mjs --profile diagnostic`. The most sensitive features stay off until the host allows them:

| Option | Allows |
|---|---|
| `--allow-scripts` | Arbitrary JavaScript in the page |
| `--isolate-scripts` | With `--allow-scripts`, a dedicated browser for each isolated session, terminated if the script times out |
| `--allow-request-bodies` | Limited, redacted reading of request bodies |
| `--allow-response-bodies` | Limited, redacted reading of response bodies; may abort the request if it exceeds the limits |
| `--allow-debugger` | Pausing and resuming the debugger |
| `--allow-profiling` | Page coverage and timeline |

Partial features and limits: [evolution](docs/evolution.md).

## Install from source

Required versions:

| Component | Version |
|---|---|
| Node.js | `>=24.22.1 <25` or `>=26.13.0 <27` (reference: 24.22.1) |
| npm | `>=11.19.1` |
| Playwright | 1.58.2, installed by `npm ci` |
| Chromium | 145.0.7632.6, installed by `npm run browser:install` |
| MCP SDK | 1.32.1, installed by `npm ci` |

```sh
git clone https://github.com/TopalliAlesjo/Cortex.git
cd Cortex
npm ci --ignore-scripts
npm run browser:install
```

On Linux, if system libraries are missing, use `npx playwright install --with-deps chromium` with the required privileges. Starting the MCP server never downloads a browser.

## Connect your MCP client

Adapt the absolute path and the allowed origins in the [JSON example](examples/mcp.json):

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

On Linux/macOS, replace the path with your checkout. If the client cannot find Node, use the absolute path of its executable. This belongs in your client's configuration: Cortex does not read the file by itself.

Origins are exact, including the port, with no trailing slash and no wildcards; separate several with commas. Also allow any external API, asset or login destinations the page needs. Without valid origins, browser calls are refused.

To try it manually on Linux/macOS:

```sh
CORTEX_ALLOWED_ORIGINS=http://127.0.0.1:8080 node bin/cortex.mjs
```

In PowerShell:

```powershell
$env:CORTEX_ALLOWED_ORIGINS = 'http://127.0.0.1:8080'
node bin/cortex.mjs
```

The process waits for an MCP client on stdio: **it does not open a web page or print a banner**. The browser starts on the first valid call, after `initialize` and `tools/list`.

A project's `.env` is read only when you pass `--project <absolute-path>` or `project_path` to the tool. Starting Cortex from the folder that contains `.env` does not load it. See [.env.example](.env.example) and [configuration](docs/configuration.md).

## Workflow

1. Call `cortex_open` with `url` and `newSession: true`.
2. Keep the returned `sessionId` and pass it to the following calls.
3. Use `cortex_peek` to find the controls you need and their refs.
4. Group actions, waits, assertions and extractions in the same `cortex_run`.
5. Close with `cortex_debug` and `closeSession: true`.

Example arguments for `cortex_run`, once the targets have been verified on the page:

```json
{
  "sessionId": "ID_RETURNED_BY_CORTEX_OPEN",
  "operationId": "search-1",
  "steps": [
    {"op": "fill", "target": "label:Name", "value": "Mario"},
    {"op": "click", "target": "role:button|Search"},
    {"op": "wait_ready"},
    {"op": "expect_text", "target": "#status", "value": "Search completed"},
    {"op": "extract", "target": "#results tbody tr", "fields": [{"name": "customer", "selector": "td:nth-child(1)"}]},
    {"op": "expect_no_errors"}
  ]
}
```

Steps can also be text, shorter for the model to write. This opens the page, acts and reads in one call:

```json
{"url": "https://app.example.com/people", "steps": ["fill label:Name := Mario", "click role:button|Search", "expect #status := Search completed", "read #results tbody", "errors"]}
```

A batch allows up to 25 steps and 200 atomic operations, with a 60-second budget. It is not a transaction: effects already produced remain even if a later step fails. After a timeout or cancellation, check the state before retrying. `operationId` detects duplicates within the same session, up to the ledger limits; it does not guarantee that the remote application runs an operation only once.

## Testing and troubleshooting

```sh
npm test
```

This runs unit tests, Chromium/stdio integration, regressions, operations, lifecycle, extended profiles, isolation, and installation of the tarball in a temporary consumer. It uses local fixtures and needs Chromium installed and access to the npm registry.

Last local run, December 22, 2026: macOS arm64 with Node 24.22.2 and 26.13.0; 62 unit tests, 25 extended MCP scenarios and all other suites passed. The GitHub Actions matrix covers Linux, Windows and macOS; these local results do not certify the other systems.

| Problem | What to do |
|---|---|
| `EBADENGINE` | Check `node --version` and `npm --version`, also in the process started by the client. |
| Chromium is not installed | Run `npm run browser:install` in the Cortex folder. |
| `browser:install` hangs after the download | Seen on macOS with Node 26.13.0: stop it and install with Node 24. The installed browser then works with Node 26 too. |
| Unsure about the configuration | Call `cortex_debug` with `preflight: true`: it checks origins, permissions and whether Chromium is present, without starting it. |
| Origin not allowed | Check scheme, host, port, and the origins of redirects, APIs and assets. |
| The terminal looks stuck | This is normal: stdio is waiting for MCP requests. |
| A ref is no longer valid | Use one of the candidates returned by the error, or a new targeted peek, and resume from the failed step. |
| An element appears late | On an idle page the step ends after about 2 seconds: set `timeout` on the step. |

Tool descriptions and error messages are currently in Italian.

## Efficiency and comparison

Cortex relies on selective reads, no automatic snapshot on open, a four-tool base catalog and batches of actions and assertions. In suitable flows this reduces the data returned and the number of MCP calls.

### Comparison of December 30, 2026

The same 6 tasks with 5 tools. Each cell is time in milliseconds / estimated tokens, median of 5 runs; retries are included.

Unfamiliar page: the tool looks at the page first, then acts.

| Task | **Cortex** | agent-browser | Chrome DevTools MCP | Playwright MCP | Playwright CLI |
|---|---:|---:|---:|---:|---:|
| Fill in a form | **171 / 175** | 480 / 318 | 344 / 685 | 1,277 / 848 | 1,659 / 674 |
| Find a table row and open it | **160 / 130** | 264 / 180 | 460 / 360 | 1,287 / 488 | 1,662 / 417 |
| Extract 50 rows | **26 / 1,294** | 40 / 3,851 | 134 / 3,303 | 35 / 4,887 | 267 / 4,853 |
| Track down a 500 error | **256 / 99** | 307 / 236 | 441 / 590 | 1,341 / 665 | 1,707 / 467 |
| Change a setting that saves asynchronously, reload, check | **1,051 / 203** | 1,131 / 386 | 1,182 / 1,575 | 1,966 / 1,424 | 2,761 / 1,008 |
| Same, with the first save failing | **1,819 / 274** | 1,915 / 479 | 2,128 / 1,942 | 3,594 / 1,716 | 4,542 / 1,138 |
| **Total** | **3,483 / 2,175** | 4,137 / 5,450 | 4,689 / 8,455 | 9,500 / 10,028 | 12,598 / 8,557 |

Ready-made script: the steps are already known.

| Task | **Cortex** | agent-browser | Chrome DevTools MCP | Playwright MCP | Playwright CLI |
|---|---:|---:|---:|---:|---:|
| Fill in a form | **160 / 110** | 330 / 161 | 333 / 333 | 776 / 382 | 909 / 178 |
| Find a table row and open it | **158 / 66** | 250 / 98 | 353 / 234 | 742 / 249 | 888 / 118 |
| Extract 50 rows | **27 / 1,263** | 36 / 1,282 | 228 / 1,379 | 526 / 1,377 | 672 / 1,285 |
| Track down a 500 error | **252 / 63** | 354 / 158 | 436 / 346 | 841 / 324 | 978 / 136 |
| Change a setting that saves asynchronously, reload, check | **1,002 / 101** | 1,009 / 160 | 1,164 / 450 | 1,941 / 364 | 2,091 / 176 |
| Same, with the first save failing | **1,997 / 197** | 2,017 / 311 | 2,336 / 930 | 3,900 / 733 | 4,169 / 349 |
| **Total** | **3,596 / 1,800** | 3,996 / 2,170 | 4,850 / 3,672 | 8,726 / 3,429 | 9,707 / 2,242 |

- **Success:** a trial counts only if an independent check confirms it, on the test server or against the page's data. All 300 trials passed, 60 per tool.
- **Speed:** Cortex is first in every row, but with a ready-made script the two asynchronous saves are practically a tie with agent-browser. Most of the gap with Playwright MCP and CLI is time they wait after the page is already done.
- **Tokens:** Cortex uses the fewest in every row. With a ready-made script the 50 rows are practically a tie with agent-browser and Playwright CLI.
- **Tool definitions, loaded once:** Cortex 1,671 tokens, Playwright MCP 4,705, Chrome DevTools MCP 8,201. The two command-line tools have no MCP catalog.

Limitations: one Mac, headless Chrome for Testing 161, local pages with made-up data, steps written by hand by the author, no AI model. Results may differ with a real AI agent. Versions: agent-browser 0.45.1, Chrome DevTools MCP 1.17.0, Playwright MCP 0.0.88, Playwright CLI 0.1.27. The comparison's scripts and raw data are not included in the repository; `test/benchmark.mjs` and `test/benchmark-actions.mjs` measure only Cortex.

The previous comparison (December 22, 2026, an older version of Cortex, a Windows computer, only the first 4 tasks) is not comparable with this one: on an unfamiliar page the totals were 1.3 s for Cortex, 2.5 s for Chrome DevTools MCP, 3.6 s for agent-browser, 4.8 s for Playwright MCP and 11.5 s for Playwright CLI.

Cortex uses Chromium, local stdio and isolated sessions that run in parallel; calls without a `sessionId` share a single queue. It does not support attaching to your personal browser, Firefox/WebKit, or a remote multi-user MCP service.

## Documentation

- [Configuration](docs/configuration.md) and [embedding API](docs/embedding.md).
- [Operational improvements](docs/improvements.md): operations, diagnostics and waits in detail.
- [How it works](docs/foundations.md): the path of a call, from MCP to the page, with measurements.
- [Security](docs/security.md), [compatibility](docs/compatibility.md) and [roadmap](docs/evolution.md).
- [License explained](docs/licensing.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

The package stays `private: true`: publishing to npm is disabled.
