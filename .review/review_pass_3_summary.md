# Pass 3 — Security and dependencies

G-Flow Pro 1.0.0 · 2026-12-27 · Baseline FAIL · P0 1 / P1 2 / P2 0 / P3 1

LOG-001 and LOG-003 protect user approvals. The local user and native MCP client are trusted, other web origins are outside the boundary. Inspect request buffering and token retention next. Preflight exec hits are static SQLite statements. All locations refer to the original source. Excludes generated bundles, vendor internals and live accounts.

## Checklist

- [!] FAIL C01 C07 C12 SEC-001
- [-] N/A C02 single user
- [?] NOT VERIFIED C03 installed Windows directory ACLs
- [x] PASS C04 src/server/db/store.ts:180-196 parameter bindings
- [!] FAIL C05 C06 C08 TS-SEC-03 SEC-002 ARCH-001
- [x] PASS C09 .review/preflight_report.json:26-32 no high signal secret hits
- [!] FAIL C10 SEC-003
- [x] PASS C11 src/server/services.ts:76-89 random opaque tokens
- [!] FAIL C13 SEC-004
- [x] PASS TS-SEC-01 src/server/db/store.ts:371-380 flat copies
- [x] PASS TS-SEC-02 src/ui/App.tsx:364-373 React text

## Findings

| ID | Priority | Location | Impact | Effort |
|---|---|---|---|---|
| SEC-001 | P1 | src/server/http-server.ts:121-131 | Invalid or replayed tokens silently create sessions and unrelated loopback origins pass | M |
| SEC-002 | P0 | src/server/media/timeline-nle.ts:41-46 | Output paths can escape the project and repeated exports overwrite files | M |
| SEC-003 | P1 | src/server/engines/gemini-cloud/client.ts:247-251 | API key follows an unvalidated download URI and key storage ignores CLI scope | M |
| SEC-004 | P3 | package-lock.json:2020-2024 | Transitive Hono advisory on unused AWS adapter | S |

### SEC-001 — Invalid or replayed tokens silently create sessions and unrelated loopback origins pass

P1 · Confirmed · Server · M · `src/server/http-server.ts:121-131`

    if (!consumed) {

Distinguish direct launch from invalid handoff, check exact origins, expire sessions and bound request bodies. Verify with HTTP negative tests.

### SEC-002 — Output paths can escape the project and repeated exports overwrite files

P0 · Confirmed · Server · M · `src/server/media/timeline-nle.ts:41-46`

    edl.output_name.endsWith(".mp4") ? edl.output_name : `${edl.output_name}.mp4`,

Constrain filenames and canonical project paths, restrict media protocols and publish unique outputs without clobbering scenes, narration or reels. Verify with traversal, symlink and repeated export tests.

### SEC-003 — API key follows an unvalidated download URI and key storage ignores CLI scope

P1 · Confirmed · Server · M · `src/server/engines/gemini-cloud/client.ts:247-251`

    const res = await fetch(videoUri, { headers: { "x-goog-api-key": key } });

Restrict HTTPS destinations and redirects, redact errors, use the selected data directory and atomically replace keys. Verify with mocked download and isolated key tests.

### SEC-004 — Transitive Hono advisory on unused AWS adapter

P3 · Confirmed · Server · S · `package-lock.json:2020-2024`

    hono  <4.13.26

Refresh affected lock entry only. Verify with npm audit.
