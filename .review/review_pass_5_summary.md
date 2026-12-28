# Pass 5 — Operations and test coverage

G-Flow Pro 1.0.0 · 2026-12-27 · Baseline FAIL · P0 0 / P1 2 / P2 0 / P3 0

LOG-002 requires an explicit shutdown policy. PERF-001 makes stalled connections relevant. Five existing tests passed but none exercise the renderer or a restart. No Git metadata in this folder. Retain original behavioral assertions. All locations refer to the original source. Excludes generated bundles, vendor internals and live accounts.

## Checklist

- [!] FAIL C01 C02 C03 C07 C08 TS-OPS-01 TS-OPS-02 OPS-001
- [!] FAIL C04 C05 C10 OPS-002
- [x] PASS C06 package.json:16-25 npm run typecheck passed, no lint script
- [x] PASS C11 tests/protocol.e2e.test.ts:23-185 asserts protocol and denial behavior
- [?] NOT VERIFIED C09 external CI not supplied, no container
- [!] FAIL TS-OPS-03 SEC-004

## Findings

| ID | Priority | Location | Impact | Effort |
|---|---|---|---|---|
| OPS-001 | P1 | src/server/main.ts:45-56 | Stdio EOF and in-flight jobs lack bounded shutdown | M |
| OPS-002 | P1 | tests/protocol.e2e.test.ts:102-115 | Tests miss HTTP replay, media and durable recovery and use a fixed port | M |

### OPS-001 — Stdio EOF and in-flight jobs lack bounded shutdown

P1 · Confirmed · Server · M · `src/server/main.ts:45-56`

    await Promise.allSettled([stdioClose?.(), httpClose?.()]);

Handle EOF and signals, stop claims, drain with deadline, report readiness and job state without payloads. Verify with compiled process and restart checks.

### OPS-002 — Tests miss HTTP replay, media and durable recovery and use a fixed port

P1 · Confirmed · QA · M · `tests/protocol.e2e.test.ts:102-115`

    expect(deps.consumeHandoff(handoff.token)).toBeNull();

Extend tests through actual transports and disk, isolate ports and document recovery and billing limits. Verify with npm run verify and local Chrome smoke.
