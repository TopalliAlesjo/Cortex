# Configuration

**English** | [Italiano](configuration.it.md)

Precedence: safe defaults < environment captured when the runtime is created < .env of the explicit project_path < host config. The project file is reread on every call; process.env is never modified.
In the CLI, --project provides the default project. The tool's project_path remains explicit and must be absolute. No .env is read implicitly from the cwd.

| Variable | Value |
|---|---|
| CORTEX_ALLOWED_ORIGINS | Required. Exact HTTP(S) origins separated by commas; no wildcards, trailing slash or credentials |
| CORTEX_HEADLESS | Default true; exactly false enables headed mode |
| CORTEX_CHROME_PATH | Explicit executable; otherwise the Chromium of the Playwright version |
| CORTEX_PROFILE_DIR | Dedicated persistent root profile, opt-in |
| CORTEX_ARTIFACTS | Default ~/.cortex/artifacts; local PNGs on request |
| CORTEX_UPLOAD_ROOTS | Folders allowed for upload, separated by commas and relative to the project; default: the artifact folder only |
| PLAYWRIGHT_BROWSERS_PATH | Discovery/cache supported by Playwright |

Relative paths require an explicit project and are resolved against it. The transitional aliases BROWSER_HEADLESS and BROWSER_EXECUTABLE_PATH are accepted only when the corresponding CORTEX_* variables are missing.
BROWSER_TOOL_PROFILE, ALLOWED_URLS, ALLOW_FILE_URLS and PLAYWRIGHT_CDP_URL do not enable capabilities or authorizations.

The embedding config options are origins, artifacts, uploads, headless, executablePath, profileDir. The trusted policy (origins, projectRoots, artifactRoots, uploadRoots, profileRoots) is a ceiling that the project cannot override.
Policy roots are absolute and are also checked through existing symlinks/junctions. This is not a defense against hostile concurrent changes to the filesystem.

The launch configuration is fixed by the first start and cannot change for later isolated contexts. To change executable, headless mode or profile, create a new runtime instance.
An isolated session inherits the initial project_path and cannot change it. The persistent root profile is not inherited by isolated contexts.

## Optional modules (0.2.0-dev.1)

`config.toolProfile` / bootstrap environment `CORTEX_TOOL_PROFILE`: `base` (4 tools, default), `visual` (6), `diagnostic` (7), `extended` (up to 10).
`config.modules` explicitly selects `visual`, `diagnostic`, `evaluate`, `design`, `devtools`.
Discovery is frozen at creation: these capabilities do not read the project's `.env`.
`policy.allowScripts: true` is required to publish evaluate; `allowDebugger` enables pause/resume, `allowTrace` enables coverage/timeline. `isolateScripts`, valid only with `allowScripts`, assigns a dedicated browser to each isolated session; `allowRequestBodies` and `allowResponseBodies` authorize limited reading of HTTP bodies. The equivalent CLI flags are `--profile`, `--allow-scripts`, `--isolate-scripts`, `--allow-request-bodies`, `--allow-response-bodies`, `--allow-debugger`, `--allow-profiling`.
`policy.approvedDesign={samplesHash,approver,version}` approves only samples whose exact hash is supplied by the host.
See [evolution.md](evolution.md) for limits, quotas, compatibility and surfaces that are not implemented.
