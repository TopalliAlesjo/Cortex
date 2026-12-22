# Security

**English** | [Italiano](security.it.md)

Preserved: HTTP/CONNECT/Upgrade proxy on loopback, exact origins, Playwright routes, redirect Location checks through internal CDP, and blocked service workers.
No remote HTTP MCP transport or external CDP attach. Arbitrary browser JavaScript only with an explicit host capability; it has no access to Node or the filesystem. The four legacy Cortex tools remain available; there is no Sophia browser_* namespace.

The browser uses the default Chromium sandbox, enabled: no --no-sandbox. On Linux as root or in containers, prepare a compatible user and sandbox environment; no permissive fallback is applied.

On Ubuntu 24.04 and later, AppArmor may prevent browsers downloaded by Playwright from creating user namespaces. The administrator can prepare an AppArmor profile for the Chromium executables or point to a system sandbox helper that is already installed and correctly configured. For example, with Google Chrome installed:

```sh
export CHROME_DEVEL_SANDBOX=/opt/google/chrome/chrome-sandbox
```

The helper must be owned by root and have the setuid bit. Do not set setuid on arbitrary binaries. The Ubuntu CI instead installs an AppArmor profile with the `userns` permission only for the exact paths of the Chromium binaries downloaded by Playwright, keeping the sandbox enabled and the system's general restrictions in place. To diagnose startup from a checkout use `node test/browser-startup.mjs`; this command does not start an MCP server. Reference: [Chromium documentation on the sandbox and AppArmor](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md).

Isolated sessions: at most 4, with at most 3 pages per context. TTL 10 minutes, cleanup on the next call. Cookies/localStorage/refs/diagnostics are separate; the browser process is shared, so this is not OS isolation.
The session without a sessionId remains shared. Use newSession:true for independent activities.

Recognizable tokens are redacted and URLs are returned without query/fragment; no input values or full network/console logs in the output. Visible text, URL paths and PNGs may still contain company data.
Legacy debug: screenshots only on request, a local viewport PNG created exclusively with private permissions where supported; retention is up to the host.
Optional observe: inline ImageContent, max 4 MP CSS/4 MiB PNG, masks input/textarea/iframe/data-cortex-private, no persistent file. It does not replace a privacy policy for visible data/canvas. Fonts are no longer substituted.
The host policy can limit projects, artifacts and profiles; without it, the local client has the filesystem permissions of the process.

upload sends the page only regular, non-hidden files from the artifact folder or from the folders listed in CORTEX_UPLOAD_ROOTS; the rest of the project, including configuration, is excluded. The host policy uploadRoots can limit the allowed folders. Symbolic links are resolved before the check. click with download:true saves the file in the artifacts under a unique name; size and retention are up to the host.
Dialogs are closed without confirming unless there is an explicit dialog step; a confirmation with sensitive text also requires allowDestructive. mock and offline apply to a single batch and only to authorized origins.

Before click, press and expand, the label is compared with the sensitive words: text, title, tooltip and accessible name of the element, of the button that contains it and of the one at the center, where the click lands. Navigation-only keys, such as Escape and Tab, do not require authorization. This protects against mistakes; it is not access control.

The heuristic recognizes Italian and English labels for deletion, removal, emptying, sending, payment, approval and publication. allowDestructive overrides the label heuristic; it is not RBAC or an authorization to pay/send/delete.
StaleRef and AmbiguousTarget declare that the step was not executed; other errors/timeouts do not give the same guarantee. Do not repeat batches that completed or whose outcome is uncertain.

The proxy is not an OS firewall: it does not guarantee containment of a compromised Chromium, external processes, DNS rebinding or every browser protocol. No TLS bypass/certificate replacement.
The license is described in [licensing.md](licensing.md); the available checks are in the [README](../README.md#testing-and-troubleshooting). Run `npm audit --omit=dev` to check the current dependency advisories; the tests are not a general security certification.

Captures are opt-in and must be started beforehand: console/network redacted within quotas, body/header off. Sealed windows are immutable and expire; nothing is refetched to recover missing content. The limits apply to managed data, not to RSS or the browser's internal buffers.
Evaluate timeout/cancel uses the control lane and closes the owned page; an unknown outcome does not authorize a replay. The shared browser does not provide process isolation against hostile code.
DevTools does not expose arbitrary CDP, browser-wide traces, heap snapshots or storage values. Debugger and profiling require separate host permissions and have automatic leases.
Details and gaps: [evolution.md](evolution.md). No fidelity/cache/SW certification, multi-tenant remote service or adversarial sandbox has been introduced.
