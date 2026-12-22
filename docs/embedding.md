# Embedding

**English** | [Italiano](embedding.it.md)

~~~js
import { createCortexRuntime } from 'cortex-browser-mcp';
const runtime = createCortexRuntime({
  config: { origins: ['https://example.test'] },
  policy: { origins: ['https://example.test'] },
  idleTimeoutMs: 600000,
  maxPending: 64
});
try {
  const opened = await runtime.call('cortex_open', {
    url: 'https://example.test', newSession: true
  });
  const sessionId = opened.structuredContent.sessionId;
  const controller = new AbortController();
  await runtime.call('cortex_peek', { sessionId }, { signal: controller.signal });
} finally {
  await runtime.close();
}
~~~

API: definitions, call(name,args,options?), close(). call returns the same envelope as the MCP tools: content, structuredContent, and isError only on failures. The core does not import the MCP SDK, install process hooks or modify the global console.

createCortexMcpServer({runtime}) from cortex-browser-mcp/mcp returns server, runtime and close: the host chooses how to connect a transport; this distribution provides only the stdio CLI.

Close is idempotent and terminal: new calls return RuntimeClosed. The owned browser is closed; Cortex never attaches to your personal browser.
The idle timer runs only when there are no active or queued requests. It releases the browser and sessions; a new call can start a new browser, but old IDs are not recreated.

Calls in the same session run in order; different isolated sessions proceed in parallel. Calls without a sessionId, including opens with newSession, share a single queue. The maxPending limit (default 64) applies to all waiting calls. Cancelling a queued call removes it before it runs. Cancelling the active one closes the flow's page and waits for the work to finish before the next call. It does not undo operations the web application has already received.
Playwright startup has a 30s timeout; the engine budget is 60s, excluding time in the queue. A cancellation issued before the page is available is applied as soon as startup ends. A client timeout is not a rollback.
