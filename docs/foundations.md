# How Cortex works

**English** | [Italiano](foundations.it.md)

## The path of a call

1. The model writes the arguments of a tool: these are the tokens it produces.
2. The MCP client sends them to Cortex as one JSON line over stdio.
3. Cortex validates them and queues the call. Each session has its own queue.
4. Playwright turns each step into DevTools Protocol commands for the browser process.
5. The browser forwards them to the renderer, the process that holds the DOM and runs the page's scripts.
6. The answer goes back the same way and enters the model's context: these are the tokens it reads.

Every page request also passes through the origin guard: a route handler, a check of each redirect and a local proxy.

## Where the time goes

Medians on one Mac with local pages, December 2026:

| Step | Time |
|---|---:|
| MCP message over stdio | 0.06 ms |
| DevTools command to the browser | 0.12 ms |
| `Runtime.evaluate` in the page | 0.15 ms |
| The same through Playwright | 0.22 ms |
| Opening a local page | 2.85 ms |
| Same, with Cortex and its origin guard | 4.4 ms |
| `fill` in a batch | 2.3 ms |
| `click` in a batch | 2.7 ms |
| `click` with Playwright's own checks | 33 ms |

The transport costs fractions of a millisecond. Time is lost in three other places, and each has its answer in Cortex:

- **Waiting for the page.** Polling notices a change only at the next check. Cortex waits for the first change of the DOM or for the end of the requests; a timer covers what is not a DOM change, such as field values. In a click with a 200 ms answer, the delay beyond the answer went from about 49 to 17 ms.
- **Round trips of the model.** Each call costs far more than any command to the browser. `cortex_run` with `url` opens, acts, checks and reads in a single call.
- **Text.** The model pays for what it writes and what it reads. Text steps, lists of one line per control and reads of the chosen elements avoid whole-page snapshots.

## When a page is ready

No single event says it. Cortex combines them:

- DOM loaded, no pending fetch or XHR, jQuery idle and no visible `aria-busy`;
- event streams are not waited for;
- Chromium never reports the end of a `no-store` response whose body the page does not read. If the page reads it, the end always arrives; if it does not, that body cannot change the page. Cortex therefore wraps `fetch` and the body methods in the page and asks which answers are being read, instead of guessing from silence. One that is not being read could still be read later: a garbage collection (1 to 14 ms) shows whether the page has kept it. If so, Cortex waits for it for up to 2 seconds.

An explicit condition, such as `expect #status := Saved`, stays more reliable than any general rule: it describes the result you want.
