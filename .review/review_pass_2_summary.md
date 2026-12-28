# Pass 2 — Reliability

G-Flow Pro 1.0.0 · 2026-12-27 · Baseline FAIL · P0 3 / P1 3 / P2 0 / P3 0

ARCH-001 makes both transports part of the approval boundary. SQLite stores records while a volatile array owns execution. A crash after dispatch leaves billing uncertain. Trace trust in provider data and output locations next. All locations refer to the original source. Excludes generated bundles, vendor internals and live accounts.

## Checklist

- [!] FAIL C01 TS-LOG-04 ARCH-001
- [x] PASS C02 src/server/db/store.ts:150-158 UTC timestamps and integer credits
- [!] FAIL C03 C04 C05 C09 C10 LOG-001 LOG-002
- [!] FAIL C06 C07 C12 TS-LOG-01 TS-LOG-03 LOG-003 LOG-004 LOG-005
- [!] FAIL C11 LOG-006
- [-] N/A C08 no explicit automatic job retry
- [x] PASS TS-LOG-02 src/server/services.ts:97-105 bounded pair

## Findings

| ID | Priority | Location | Impact | Effort |
|---|---|---|---|---|
| LOG-001 | P0 | src/server/db/store.ts:396-404 | A preview can approve a different project, cost or scene and race another consumer | M |
| LOG-002 | P0 | src/server/engines/job-runner.ts:90-158 | Restarts strand jobs and retries repeat successful paid scenes | L |
| LOG-003 | P0 | src/server/engines/flow-cdp/driver.ts:139-176 | Unchecked composer may spend beyond approval and return an old or missing asset | L |
| LOG-004 | P1 | src/server/engines/gemini-cloud/client.ts:209-251 | Unbounded polling and silent omission of requested options | M |
| LOG-005 | P1 | src/server/media/timeline-nle.ts:89-105 | Ducking consumes the same stream twice and reframe sampling exceeds its buffer | M |
| LOG-006 | P1 | src/ui/App.tsx:801-862 | Handoff loses project and late host data can leave the wrong workspace open | M |

### LOG-001 — A preview can approve a different project, cost or scene and race another consumer

P0 · Confirmed · Server · M · `src/server/db/store.ts:396-404`

    if (!row || row.consumed !== 0 || row.action !== expectedAction || Date.now() > row.expires_at) {

Bind the approval to canonical scene inputs and credits. Consume in the same transaction as deduplicated enqueue. Reject conflicting keys. Verify with changed request, replay and rollback tests.

### LOG-002 — Restarts strand jobs and retries repeat successful paid scenes

P0 · Confirmed · Server · L · `src/server/engines/job-runner.ts:90-158`

    for (let i = 0; i < scenes.length; i++) {

Claim from SQLite, checkpoint each output with ledger writes and require review of uncertain submissions. Include all active jobs in wait/status. Verify with two connections, restart and partial retry fixtures.

### LOG-003 — Unchecked composer may spend beyond approval and return an old or missing asset

P0 · Confirmed · Integration · L · `src/server/engines/flow-cdp/driver.ts:139-176`

    credits_used: scene.type === "image" ? 0 : scene.max_credits,

Require a verifiable quote, project and matching settings before submission. Identify a new tile, require a download and record the quote separately from the budget. Verify with offline composer fixtures and signed-in acceptance.

### LOG-004 — Unbounded polling and silent omission of requested options

P1 · Confirmed · Server · M · `src/server/engines/gemini-cloud/client.ts:209-251`

    while (!operation.done) {

Bound SDK calls, polling and TTS. Pass supported options through and reject unsupported combinations before dispatch. Verify with mocked SDK success, rejection and timeout tests.

### LOG-005 — Ducking consumes the same stream twice and reframe sampling exceeds its buffer

P1 · Confirmed · Media · M · `src/server/media/timeline-nle.ts:89-105`

    [mus][acat]sidechaincompress=threshold=0.05:ratio=6:attack=40:release=350[mus_duck]

Split audio, bound processing and cap sampling frames in smart-reframe.ts:73-87. Prevent silent loss of unsupported edits. Verify with FFmpeg renders and FFprobe checks.

### LOG-006 — Handoff loses project and late host data can leave the wrong workspace open

P1 · Confirmed · UI · M · `src/ui/App.tsx:801-862`

    if (data.tab) setInitialTab(data.tab);

Carry project through boot, serialize timeline saves before rendering and require explicit Studio approval instead of automatic spend at App.tsx:173. Verify with browser handoff, preview and timeline reload.
