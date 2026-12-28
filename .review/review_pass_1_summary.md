# Pass 1 — Architecture and contracts

G-Flow Pro 1.0.0 · 2026-12-27 · Baseline FAIL · P0 0 / P1 2 / P2 0 / P3 0

Initial pass. The MCP factory and the loopback API share a store but implement different validation. One desktop user owns the database and Chrome profile. Trace paid requests, browser handoff and job persistence next. All locations refer to the original source. Excludes generated bundles, vendor internals and live accounts.

## Checklist

- [!] FAIL C01 C04 TS-ARCH-02 ARCH-001
- [x] PASS C02 C03 src/server/services.ts:41-49 creates per-instance dependencies
- [x] PASS C05 src/server/main.ts:40-42 includes legacy negotiation
- [x] PASS C06 src/server/db/store.ts:38-106 additive schema
- [!] FAIL C07 C08 C09 ARCH-002
- [?] NOT VERIFIED TS-ARCH-01 strict enabled in tsconfig.json:9-12, indexed access checks absent
- [-] N/A TS-ARCH-03 no SSR

## Findings

| ID | Priority | Location | Impact | Effort |
|---|---|---|---|---|
| ARCH-001 | P1 | src/server/http-server.ts:140-216 | Standalone dispatch bypasses MCP validation and drops scene fields | M |
| ARCH-002 | P1 | src/server/main.ts:20-38 | Port overrides and failed binds point handoffs to the wrong process | S |

### ARCH-001 — Standalone dispatch bypasses MCP validation and drops scene fields

P1 · Confirmed · Server · M · `src/server/http-server.ts:140-216`

    edl: deps.store.saveTimelineEdl(a.edl as TimelineEdl)

Use shared runtime schemas and a single generation service to prevent corrupt timelines and divergent spend checks. Verify with invalid EDL and scene tests on both transports.

### ARCH-002 — Port overrides and failed binds point handoffs to the wrong process

P1 · Confirmed · Server · S · `src/server/main.ts:20-38`

    const port = Number(process.env.PORT ?? process.env.G_FLOW_HTTP_PORT ?? deps.standalonePort);

Validate configuration, publish the actual bound port and reject collisions in http-server.ts:257-268. Keep stdio available without an invalid fallback. Verify with occupied and ephemeral port tests.
