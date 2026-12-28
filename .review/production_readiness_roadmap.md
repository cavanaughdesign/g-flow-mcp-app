# G-Flow Pro release review

2026-12-27 · Full five-pass review · local 1.0.0 workspace · Baseline **NO-GO**

## Post-repair decision

**GO WITH CONDITIONS for local acceptance. Hold general release.** The original findings below are a historical record. All four P0 paths have local regression coverage. The signed-in Flow controls and the real account billing boundary still need integration sign-off. See [verification results](#verification-results) and the [recovery runbook](../README.md#operating-and-recovery-notes).

## Decision and operating model

The five original tests and both TypeScript checks passed. Four P0 issues can affect credit spend, job recovery and output integrity. Fix these first, then close P1 integration, transport and shutdown gaps, then verify the bounded queries and dependency patch. This review covers local stdio, HTTP and Studio, SQLite, Chrome CDP, Gemini and FFmpeg. No publish or account actions are part of the review.

The host or Studio submits a scene list. A preview precedes paid jobs above the authorized threshold. A worker dispatches each scene and the database holds results and ledger entries. A remote submission and a SQLite transaction cannot commit atomically. Never blindly resubmit after an uncertain result. A trusted desktop account owns the local service, files and optional key.

| Pass | Baseline | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|
| [ARCH](review_pass_1_summary.md) | FAIL | 0 | 2 | 0 | 0 |
| [LOG](review_pass_2_summary.md) | FAIL | 3 | 3 | 0 | 0 |
| [SEC](review_pass_3_summary.md) | FAIL | 1 | 2 | 0 | 1 |
| [PERF](review_pass_4_summary.md) | FAIL | 0 | 1 | 1 | 0 |
| [OPS](review_pass_5_summary.md) | FAIL | 0 | 2 | 0 | 0 |

## Remediation order and verification

Locations and evidence refer to the pre-fix source. All findings confirmed by trace or preflight. S under 2 hours, M up to one day, L up to three days.

| ID | Priority | Location | Impact and remedy | Effort | Owner | Verification |
|---|---|---|---|---|---|---|
| LOG-001 | P0 | src/server/db/store.ts:396-404 | A preview can approve a different project, cost or scene and race another consumer. Bind the approval to canonical scene inputs and credits. Consume in the same transaction as deduplicated enqueue. Reject conflicting keys. | M | Server | changed request, replay and rollback tests |
| LOG-002 | P0 | src/server/engines/job-runner.ts:90-158 | Restarts strand jobs and retries repeat successful paid scenes. Claim from SQLite, checkpoint each output with ledger writes and require review of uncertain submissions. Include all active jobs in wait/status. | L | Server | two connections, restart and partial retry fixtures |
| LOG-003 | P0 | src/server/engines/flow-cdp/driver.ts:139-176 | Unchecked composer may spend beyond approval and return an old or missing asset. Require a verifiable quote, project and matching settings before submission. Identify a new tile, require a download and record the quote separately from the budget. | L | Integration | offline composer fixtures and signed-in acceptance |
| SEC-002 | P0 | src/server/media/timeline-nle.ts:41-46 | Output paths can escape the project and repeated exports overwrite files. Constrain filenames and canonical project paths, restrict media protocols and publish unique outputs without clobbering scenes, narration or reels. | M | Server | traversal, symlink and repeated export tests |
| ARCH-001 | P1 | src/server/http-server.ts:140-216 | Standalone dispatch bypasses MCP validation and drops scene fields. Use shared runtime schemas and a single generation service to prevent corrupt timelines and divergent spend checks. | M | Server | invalid EDL and scene tests on both transports |
| ARCH-002 | P1 | src/server/main.ts:20-38 | Port overrides and failed binds point handoffs to the wrong process. Validate configuration, publish the actual bound port and reject collisions in http-server.ts:257-268. Keep stdio available without an invalid fallback. | S | Server | occupied and ephemeral port tests |
| LOG-004 | P1 | src/server/engines/gemini-cloud/client.ts:209-251 | Unbounded polling and silent omission of requested options. Bound SDK calls, polling and TTS. Pass supported options through and reject unsupported combinations before dispatch. | M | Server | mocked SDK success, rejection and timeout tests |
| LOG-005 | P1 | src/server/media/timeline-nle.ts:89-105 | Ducking consumes the same stream twice and reframe sampling exceeds its buffer. Split audio, bound processing and cap sampling frames in smart-reframe.ts:73-87. Prevent silent loss of unsupported edits. | M | Media | FFmpeg renders and FFprobe checks |
| LOG-006 | P1 | src/ui/App.tsx:801-862 | Handoff loses project and late host data can leave the wrong workspace open. Carry project through boot, serialize timeline saves before rendering and require explicit Studio approval instead of automatic spend at App.tsx:173. | M | UI | browser handoff, preview and timeline reload |
| SEC-001 | P1 | src/server/http-server.ts:121-131 | Invalid or replayed tokens silently create sessions and unrelated loopback origins pass. Distinguish direct launch from invalid handoff, check exact origins, expire sessions and bound request bodies. | M | Server | HTTP negative tests |
| SEC-003 | P1 | src/server/engines/gemini-cloud/client.ts:247-251 | API key follows an unvalidated download URI and key storage ignores CLI scope. Restrict HTTPS destinations and redirects, redact errors, use the selected data directory and atomically replace keys. | M | Server | mocked download and isolated key tests |
| PERF-001 | P1 | src/server/http-server.ts:224-247 | MCP buffers both directions and Gemini buffers entire videos. Cap incoming bytes, stream responses with cancellation and stream video to a temporary file. Limit concurrent media work. | M | Server | HTTP oversize, real transport and streamed download tests |
| OPS-001 | P1 | src/server/main.ts:45-56 | Stdio EOF and in-flight jobs lack bounded shutdown. Handle EOF and signals, stop claims, drain with deadline, report readiness and job state without payloads. | M | Server | compiled process and restart checks |
| OPS-002 | P1 | tests/protocol.e2e.test.ts:102-115 | Tests miss HTTP replay, media and durable recovery and use a fixed port. Extend tests through actual transports and disk, isolate ports and document recovery and billing limits. | M | QA | npm run verify and local Chrome smoke |
| PERF-002 | P2 | src/server/db/store.ts:120-125 | Unbounded lists and stale confirmations increase snapshot cost. Bound snapshot queries, index common filters, prune approvals and reuse the built HTML. | S | Server | bounded list and active count tests |
| SEC-004 | P3 | package-lock.json:2020-2024 | Transitive Hono advisory on unused AWS adapter. Refresh affected lock entry only. | S | Server | npm audit |

## Failure modes before repairs

Severity, occurrence and difficulty of detection are engineering estimates from 1 to 10. Their product ranks risks within a priority.

| Failure and consequence | Existing control | S | O | D | RPN | Finding |
|---|---|---|---|---|---|---|
| Repeated scene billed again | Job key only |9|6|9|486|LOG-002|
| Wrong asset or spend | Composer button |9|6|8|432|LOG-003|
| File replaced | Name cleanup |9|7|6|378|SEC-002|
| Quote reused for different content | Action and expiry |9|4|9|324|LOG-001|
| Wrong project on pop-out | Tab restored |7|8|5|280|LOG-006|
| Cloud queue never advances | Manual restart |7|4|7|196|LOG-004|

## Release sign-off

- [ ] Owner can explain why exact approvals, checkpoints and review of uncertain paid work are necessary. What happens between remote acceptance and local persistence?
- [ ] Operator has tested restore on a copy. Which output files and key directory belong to the selected profile?
- [ ] Integration owner checks actual account UI, quotes, manual verification, downloads, Gemini model access and host app permissions before release.
- [ ] Reproduce verification in the target CI and check Windows profile permissions. No CI configuration supplied.
- [x] The five original tests retain their assertions. The socket test now uses a dynamically assigned port.

## Verification results

Tested on Windows with npm 11.19.1 and Node 24.22.0. A separate temporary install from the lockfile passed npm ci and the build. All 18 tests across five files passed in the workspace and on Node 22.13.0 in the isolated install, with Chrome and FFmpeg available. No live generations, account login, real key writes, project data changes or deployment. No Git history or CI configuration was available here.

| Findings | Repairs and regression evidence |
|---|---|
| ARCH-001, LOG-001 | Shared schemas, canonical preview and transactional enqueue in `src/server/actions.ts:6-48` and `src/server/db/store.ts:454-473`. Different prompts, projects and prices require a new preview. Tests cover rollback, duplicate keys, conflicting payloads and replay. |
| ARCH-002, SEC-001, PERF-001 | Listener reports its bound port, rejects collisions, limits both POST paths to 2 MiB and streams MCP responses. `src/server/http-server.ts:45-59,90-106,130-138,173-226` and `src/server/services.ts:87-99`. Real loopback client, invalid handoff, origin, expired session and oversize tests passed. |
| LOG-002, PERF-002 | SQLite worker ownership, new indexes and bounds, whole-queue active counts and per-scene transactions. `src/server/db/store.ts:99-116,137-169` and `src/server/engines/job-runner.ts:86-147`. Two connections, an exited worker process, partial failure, restart, cancellation and 510-record fixtures passed. |
| LOG-003 | `src/server/engines/flow-cdp/driver.ts:46-64,164-212` verifies the quote and settings and requires a new tile and saved asset. The local Chrome fixture includes an existing unrelated tile. This establishes browser behavior against the fixture only. |
| LOG-004, SEC-003 | `src/server/engines/gemini-cloud/client.ts:17-45,86-119,264-290`. Mocked key verification, untrusted destination rejection, redirect without key, streamed output and simulated polling deadline passed. |
| LOG-005, SEC-002 | `src/server/media/files.ts:6-67`, `src/server/media/timeline-nle.ts:95-144` and `src/server/media/smart-reframe.ts:74-91,224-229`. Real FFmpeg and FFprobe verified silent clips, ducking on and off, trims, repeated output preservation and three vertical modes. Directory junction and traversal checks passed. |
| LOG-006 | `src/ui/App.tsx:111-201,832-898` and `src/server/services.ts:52-56`. Real Chrome tested paid preview without submission, handoff, saved timeline and cast, and stale response handling in a simulated iframe host. |
| SEC-004 | Hono 4.13.28. Both full and production-only npm audits returned zero advisories. |
| OPS-001, OPS-002 | CLI with temporary restored database, ephemeral Studio port, health response, stdin EOF and clean exit passed. Cast and EDL survived restore. Timeout, redacted worker status and recovery policy are in `src/server/main.ts:49-71` and the README. |

### Additional defects found during verification

- **OPS-003 · P0 · Confirmed · S · Runtime** at `package.json:7-9`. Node 22.12.0 returned `ERR_UNKNOWN_BUILTIN_MODULE: No such built-in module: node:sqlite`. Raised the supported 22.x minimum to 22.13 and aligned the lockfile and guides. Both tested versions passed. Node 22.13 prints an experimental SQLite warning.
- **ARCH-003 · P1 · Confirmed · S · Server** at original `src/server/services.ts:51-59`. The source runner selected the unbuilt template. Chrome reported `Loading the script ... /main.tsx violates the following Content Security Policy`. Resolve the single-file build in both modes. Both browser tests passed with the original CSP.
- **LOG-007 · P1 · Confirmed · S · Media** at original `src/server/media/timeline-nle.ts:107-110`. A short silent mix produced `Input contains (near) NaN/+-Inf` in AAC. Sanitize non-finite samples after normalization. The silent fixture now renders with valid duration and audio.

### Outstanding acceptance before distribution

1. Integration owner, before release, verify one authorized Flow session, supported settings and visible credit quote, sign-in pause and uniquely associated download. Without verifiable controls the driver pauses. Compare recorded quotes to provider history, including a failure after submission. Never assume a failed job was free.
2. Provider owner, before release, verify selected Gemini models, billing, TTS, media types and redirect destinations using an authorized account. Unsupported references, multiple outputs per scene and separate timeline voice tracks now fail explicitly.
3. Release owner, before release, run the target installed MCP host, verify app-only visibility, fullscreen and key handling, and check data-folder ACLs. Native loopback callers are trusted. The key file is plaintext. Run verification in target CI with Chrome, FFmpeg and FFprobe installed. Build warnings concerned third-party Zod annotations, with no build failures.
