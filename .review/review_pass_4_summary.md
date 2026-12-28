# Pass 4 — Performance and resource limits

G-Flow Pro 1.0.0 · 2026-12-27 · Baseline FAIL · P0 0 / P1 1 / P2 1 / P3 0

SEC-001 exposes unbounded HTTP buffering. LOG-004 stalls the single worker. Check shutdown and diagnostics under those failures next. All locations refer to the original source. Excludes generated bundles, vendor internals and live accounts.

## Checklist

- [x] PASS C01 C05 src/server/services.ts:107-125 fixed snapshot query count
- [!] FAIL C02 C03 PERF-002
- [x] PASS C04 TS-PERF-02 src/server/db/store.ts:25-35 one database per instance
- [!] FAIL C06 C07 TS-PERF-01 TS-PERF-03 PERF-001 SEC-001
- [!] FAIL C08 PERF-002

## Findings

| ID | Priority | Location | Impact | Effort |
|---|---|---|---|---|
| PERF-001 | P1 | src/server/http-server.ts:224-247 | MCP buffers both directions and Gemini buffers entire videos | M |
| PERF-002 | P2 | src/server/db/store.ts:120-125 | Unbounded lists and stale confirmations increase snapshot cost | S |

### PERF-001 — MCP buffers both directions and Gemini buffers entire videos

P1 · Confirmed · Server · M · `src/server/http-server.ts:224-247`

    const buf = Buffer.from(await webRes.arrayBuffer());

Cap incoming bytes, stream responses with cancellation and stream video to a temporary file. Limit concurrent media work. Verify with HTTP oversize, real transport and streamed download tests.

### PERF-002 — Unbounded lists and stale confirmations increase snapshot cost

P2 · Confirmed · Server · S · `src/server/db/store.ts:120-125`

    SELECT name FROM projects ORDER BY updated_at DESC

Bound snapshot queries, index common filters, prune approvals and reuse the built HTML. Verify with bounded list and active count tests.
