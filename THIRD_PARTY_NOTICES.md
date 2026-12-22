# Provenance and licenses

**English** | [Italiano](THIRD_PARTY_NOTICES.it.md)

| Component | Version | Declared license |
|---|---|---|
| @modelcontextprotocol/sdk | 1.32.1 | MIT |
| dotenv | 17.3.1 | BSD-2-Clause |
| playwright / playwright-core | 1.58.2 | Apache-2.0 |
| fsevents, optional on macOS | 2.3.2 | MIT |
| @hono/node-server, transitive via the SDK | 1.19.17 | MIT |

The license texts of the dependencies are distributed in their installed npm packages. Chromium and its components carry their own notices in the browser distribution; they are not included in the Cortex tarball.

Core and tests were transferred from the previous container project at baseline 9def48b5deee08ec4bb842447c9b814367645850 (October 23, 2026). The Cortex Browser MCP 0.1.0 origin is preserved in the sources. The container package declared ISC; this does not change the licenses of the dependencies.

On November 8, 2026 the author confirmed having created the Cortex code and being its owner, authorizing its publication with a prohibition on resale. The Cortex materials in this distribution are released under the custom license in LICENSE. The confirmation comes from the author and is not an independent reconstruction of the chain of rights. Any rights validly granted earlier remain governed by their respective licenses.

The new adaptations include configuration, provider, lifecycle, stdio adapter and standalone verification. The npm dependencies and Chromium keep their own licenses, without the Cortex resale prohibition. The lockfile identifies the transitive versions; their texts and notices remain in the respective packages.
