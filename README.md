<div align="center">

# G-Flow Pro Studio (`G-flow-mcp-app`)

**A Premium MCP v2 Server & Multi-Surface Interactive Studio for AI Filmmaking**  
*Dual-Engine Google Flow CDP + Direct Gemini Cloud · Visual Multi-Track NLE · Local 9:16 Subject-Tracking Reframer · Cross-Project Cast Vault*

[![MCP Protocol](https://img.shields.io/badge/MCP-2026--07--28%20%2B%20Legacy-5b8cff?style=for-the-badge)](https://modelcontextprotocol.io)
[![MCP SDK v2](https://img.shields.io/badge/%40modelcontextprotocol%2Fserver-2.4.0-8b5cf6?style=for-the-badge)](https://ts.sdk.modelcontextprotocol.io/v2/)
[![MCP Apps](https://img.shields.io/badge/%40modelcontextprotocol%2Fext--apps-2.0.4-34d399?style=for-the-badge)](https://github.com/modelcontextprotocol/ext-apps)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=for-the-badge)](https://nodejs.org)
[![React 19](https://img.shields.io/badge/React-19%20Single--File%20Bundle-61dafb?style=for-the-badge)](https://react.dev)

[**Full User Guide → `USERGUIDE.md`**](./USERGUIDE.md) · [**Quick Start**](#-quick-start) · [**Host Setup**](#-connect-to-your-ai-host) · [**Tools & Capabilities**](#-mcp-v2-capabilities) · [**Architecture**](#-architecture)

</div>

---

## Why G-Flow Pro Studio?

**G-Flow Pro Studio is an AI film studio that lives inside your AI assistant.** Describe a film in chat, and your assistant can storyboard it, shoot it, score it, cut it, caption it, and reframe it for every platform, all from one tool and one interactive workspace.

It pairs two generation engines, **Google Flow** (your own subscription credits) and the **Gemini API** (Omni 1.2 Flash video, Nano Banana 2.1 images, Lyria 3.5 music, Gemini 3.8 TTS), with a complete local post-production suite: a multi-track timeline editor, voiceover and music mixing with auto-ducking, short-form captions, and a 9:16 subject-tracking reframer. Every shot, character, and edit is saved to a durable local ledger, so nothing is lost when you close the app.

### What you can do

| | |
| :--- | :--- |
| 🎬 **Direct** | Storyboard multi-shot films with 40 camera, product, and transition presets. Keep characters on-model across every shot with a reusable Cast Vault, frame pinning, and up to 6 reference images. |
| ✂️ **Edit** | Refine or extend any clip by 3-10 seconds with plain-language instructions, then assemble the final cut on a multi-track timeline with trims, fades, voiceover, and a ducking music bed. |
| 🎙️ **Sound** | Record broadcast-ready narration, compose original soundtracks, and burn in word-timed captions in short-form styles. |
| 📱 **Repurpose** | Turn any widescreen film into a vertical Reel, Short, or TikTok in one click with local subject tracking, at zero credits. |
| 🛡️ **Spend safely** | Every paid generation shows an exact credit quote first and requires your approval. Interrupted jobs recover cleanly instead of billing twice. |

### One studio, everywhere you work

Studio is a single, theme-adaptive interface (light and dark) built on the **MCP Apps** standard and the **MCP TypeScript SDK v2**. It opens **inline in chat**, in the **Antigravity side pane**, **full-page from the sidebar**, or **fullscreen in your browser**, with no separate app to juggle. Projects, cast, timelines, and credit history persist in a local SQLite database and survive every restart.

---

## Key Features

### Dual-Engine Production Pipeline
- **Engine 1 — Google Flow CDP (`flow-cdp`)**: Drives your own dedicated Chrome profile at human pace using your Google Flow subscription credits (free daily credits or Pro/Ultra plan), with **strict human-in-the-loop sign-in & verification pause** (never enters passwords, never bypasses CAPTCHAs).
- **Engine 2 — Direct Gemini Cloud (`gemini-cloud`, optional)**: Plug in a Google AI Studio key via **Voice & Keys** (never pasted into chat) to unlock direct `@google/genai` Interactions API generation (**`gemini-omni-1.2-flash`** video with frame pinning/ingredients/edit/extend, **`gemini-nano-banana-2.1`** images, **`lyria-3.5`** 44.1 kHz stereo soundtracks), **AI Film Director prompt polishing** (`gemini-4-hydrogen`), and broadcast-normalized (`-16 LUFS`) **Gemini 3.8 TTS narration**.

### Multi-Surface Interactive MCP App (`ui://g-flow/studio.html`)
- **6 Integrated Studio Workspaces**:
  1. **Storyboard Composer**: Dual-engine shot builder (`Omni 1.2 Flash` / `Nano Banana 2.1` / `Veo 3.1 - Lite`), 40 curated film-technique presets, Cast Vault continuity chips, frame/ingredient inputs, in-app **Polish Prompt**, **Conversational Video Edit & Extend**, live credit estimator, **Pin to Chat Context** (`updateModelContext`), and **Ask AI Director** (`sendMessage`).
  2. **Multi-Track Timeline NLE**: One-click completed clip import, clip ordering, trims, fade-in/out, `soften_in` sharpness blending, timed **Voiceover Track (`voice_lines`)**, piecewise `music_curve` & sidechain music auto-ducking, LUFS target slider (`-24` to `-12 LUFS`), eager SQLite persistence, and one-click local FFmpeg rendering.
  3. **Smart 16:9 → 9:16 Vertical Reframer (0 Credits)**: Repurpose any widescreen film into vertical Reels, Shorts, or TikToks locally using **AI Subject Follow** (smoothed local Sobel saliency panning), **Blurred Cinema Backdrop** (with natural lower caption bands), or **Center Crop**.
  4. **Cross-Project Cast Vault**: Google Flow scopes characters per project; G-Flow Pro persists reusable character looks, personalities, and voices in SQLite so your cast stays on-model across every project.
  5. **Voice, Music & Captions**: Verifies & saves your Gemini key locally, records **Gemini 3.8 TTS** narrations, composes **Lyria 3.5** soundtracks, and generates timed `.srt` + burned-in short-form captions.
  6. **Durable Queue & Flow Asset Library**: Refresh to see job progress, cancel/retry jobs, send finished clips straight to Edit/Reframe/Captions, and browse/download existing Flow CDP tiles at 0 credits.
- **Live Streaming Storyboard (`ontoolinputpartial`)**: As your AI assistant streams a multi-scene `flow_generate` call, the Studio updates live before the tool even finishes executing.
- **Portable Fullscreen Capability Ladder**: Host native fullscreen (`requestDisplayMode`) → one-time expiring loopback handoff (`openLink` to `127.0.0.1`) → native Browser Fullscreen API, with a copyable URL fallback.

### MCP v2 Architecture & Safety First
- **Modular SDK v2**: Built with `createServer(deps)` factory, `serveStdio(..., { legacy: "serve" })`, and `createMcpHandler(..., { legacy: "stateless" })` supporting both `2026-07-28` and legacy 2025 MCP hosts.
- **Digest-Bound Credit Confirmation Guards**: Any paid Flow generation exceeding `auto_approve_credits` issues an expiring `confirmation_digest` (`cfm-...`) before a single credit is spent, bound to the project, scenes and estimate. Repeat the same `idempotency_key` for network retries. Check provider history after an interrupted submission.
- **Hardened Loopback Security**: Strict `127.0.0.1` binding, `Host` & `Origin` DNS-rebinding rejection (`403`), `Cache-Control: no-store`, strict CSP, `Referrer-Policy: no-referrer`, and zero `stdout` pollution on stdio.
- **First-Class Antigravity Plugin**: Ships ready-to-enable [plugin.json](./plugin.json), [mcp_config.json](./mcp_config.json), [logo.svg](./assets/logo.svg), [g-flow-director skill](./skills/g-flow-director/SKILL.md), and [credit guardrails](./rules/AGENTS.md).

---

## Legacy `flow-mcp` vs. `G-Flow Pro Studio`

| Capability | Legacy `flow-mcp` (v0.2) | **G-Flow Pro Studio (`G-flow-mcp-app`)** |
| :--- | :--- | :--- |
| **MCP SDK & Wire** | Monolithic SDK v1.30, stdio-only, raw JSON strings | Modular **SDK v2.4**, `2026-07-28` + legacy auto-negotiation, stdio + Streamable HTTP |
| **Interactive UI** | External vanilla HTML page only (`127.0.0.1:8787`) | **Native MCP App (`@modelcontextprotocol/ext-apps@2.0`)**: Inline + Side Pane + Global Sidebar + Fullscreen Ladder |
| **State & Jobs** | In-memory `Map` (lost on restart) | **Node 22+ `node:sqlite` WAL** (durable jobs, credit ledger, Cast Vault, EDLs, confirmation digests) |
| **Generation Engines** | Flow CDP only | **Dual-Engine**: Flow CDP (subscription credits) + Optional Direct `@google/genai` Cloud API |
| **Vertical Reels (9:16)** | Not built (parked in `TODO.md`) | **Built-in 16:9 → 9:16 Smart Reframer** (`subject_track`, `blurred_backdrop`, `center_crop`) |
| **Prompt Enhancement** | Not built (noted in `CLAUDE.md`) | **`flow_polish_prompt`** AI Film Director enhancer + 40 curated film techniques |
| **Resources & Prompts** | None (playbook stuffed in tool text) | `ui://` & `flow://` Resources (`ResourceTemplate`) + `completable()` slash prompts |

---

## Architecture

```mermaid
flowchart TB
    subgraph Hosts["MCP Hosts & Clients"]
        AGY["Antigravity IDE\n(Inline · Aux Pane · Global Sidebar)"]
        OTH["Claude Desktop · Codex · VS Code"]
        BRW["Standalone Browser Fullscreen\n(127.0.0.1 One-Time Handoff)"]
    end

    subgraph Server["G-Flow MCP v2 Server (@modelcontextprotocol/server 2.4)"]
        TR["serveStdio + createMcpHandler\n(Host/Origin Validation · Loopback Only)"]
        CAP["12 Model Tools · 4 App-Only Tools\n4 Resources (ui:// + flow://) · 2 Completable Prompts"]
    end

    subgraph Core["Pro Domain Layer"]
        SQL[("node:sqlite WAL\nJobs · Ledger · Cast Vault · EDLs")]
        CDP["Flow CDP Engine\n(Playwright Chrome Profile)"]
        CLD["Gemini Cloud Engine\n(@google/genai Video · Image · TTS · Director)"]
        MED["Local FFmpeg Pipeline\n(Multi-Track NLE · 9:16 Subject-Track Reframer)"]
    end

    AGY <-->|"stdio + postMessage JSON-RPC"| TR
    OTH <-->|"stdio / Streamable HTTP"| TR
    BRW <-->|"127.0.0.1 Session Token"| TR
    TR --> CAP
    CAP --> SQL
    CAP --> CDP
    CAP --> CLD
    CAP --> MED
```

---

## Quick Start

### Prerequisites
- **Node.js `22.13+` on the 22.x line or `24+`** (uses built-in `node:sqlite`)
- **Google Chrome** *(optional — needed for the Flow CDP engine)*
- **FFmpeg & FFprobe** on `PATH` *(optional — needed for local Timeline NLE rendering, 9:16 reframing, and TTS normalization)*
- **Google AI Studio API Key** *(optional — enables Direct Gemini Cloud engine, AI prompt polishing, and Gemini TTS)*

### Install & Build

```bash
cd G-flow-mcp-app
npm ci
npm run verify
```

### Launch Modes

```bash
# 1. Sign into Google Flow in the dedicated Chrome profile (once)
npm run login

# 2. Launch Standalone Studio UI directly at http://127.0.0.1:8788/studio
npm run studio

# 3. Run MCP v2 Server over stdio (used by Antigravity / Claude / Codex / VS Code)
npm start

# 4. Run MCP v2 Server over Streamable HTTP (http://127.0.0.1:8788/mcp)
npm run start:http
```

---

## Connect to Your AI Host

### Antigravity (Recommended — Native Plugin Bundle)
Copy or symlink `G-flow-mcp-app` to `~/.gemini/config/plugins/g-flow-mcp-app`. Antigravity discovers [plugin.json](./plugin.json) automatically, giving you:
- **G-Flow Pro Studio** in the Side Pane (`+` menu) and left Sidebar
- The bundled `g-flow-director` skill and credit-consent rules

### Antigravity / Claude Desktop / Cursor (`mcp_config.json` / `claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "g-flow-mcp-app": {
      "command": "node",
      "args": ["C:/path/to/G-flow-mcp-app/dist/server/main.js", "--stdio"]
    }
  }
}
```

### Claude Code
```bash
claude mcp add --scope user g-flow-pro -- node /absolute/path/to/G-flow-mcp-app/dist/server/main.js --stdio
```

### Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.g_flow_pro]
command = "node"
args = ["/absolute/path/to/G-flow-mcp-app/dist/server/main.js", "--stdio"]
```

---

## MCP v2 Capabilities

### Model-Visible Tools
| Tool | Surface | Description |
| :--- | :--- | :--- |
| `open_flow_studio` | Aux Pane · Global · Inline | Opens G-Flow Pro Studio (safe with `{}` empty args) |
| `flow_status` | Inline | Checks Flow CDP session/credits, Gemini Cloud, FFmpeg/Whisper, and active jobs |
| `flow_generate` | Inline | Queues Dual-Engine scenes with digest-bound credit confirmation & idempotency keys |
| `flow_wait` | Text + Structured | Durable job status & bounded wait (`AbortSignal`-aware, safe across restarts) |
| `flow_cancel` / `flow_retry` | Text + Structured | Cancels queued jobs or retries failed / auth-paused jobs |
| `flow_cast_upsert` / `flow_cast_list` | Text + Structured | Saves, updates, or lists reusable characters in the Cross-Project Cast Vault |
| `flow_assets` | Text + Structured | Lists image, video, and scene tiles in the open Google Flow project over CDP |
| `flow_download_asset` | Text + Structured | Downloads an existing Flow project tile locally at 0 Flow credits |
| `flow_polish_prompt` | Text + Structured | AI Film Director prompt enhancer (`gemini-4-hydrogen`) |
| `flow_narrate` | Text + Structured | Broadcast-normalized (`-16 LUFS`) Gemini 3.8 TTS narration |
| `flow_edit_video` | Inline | Conversational video edit & +3–10s extension (`gemini-omni-1.2-flash`) |
| `flow_score_music` | Text + Structured | 44.1 kHz stereo soundtrack generation (`lyria-3.5` / `lyria-3-clip-preview`) |
| `flow_captions` | Inline | Timed `.srt` + burned-in short-form captions (`whisper-cli` or Gemini + Chrome overlay) |
| `flow_timeline_render` | Inline | Renders saved multi-track EDL (trims, `voice_lines`, `music_curve`, sidechain ducking, LUFS) |
| `flow_reframe_vertical` | Inline | Local 16:9 → 9:16 vertical reframer (`subject_track`, `blurred_backdrop`, `center_crop`) |

### App-Only Tools (`visibility: ["app"]`)
Hidden from the LLM; callable exclusively by the sandboxed React 19 Studio UI:
- `app_studio_refresh` · `app_save_gemini_key` · `app_issue_fullscreen_handoff` · `app_save_edl`

### Resources & Completable Prompts
- **Resources**: `ui://g-flow/studio.html`, `flow://library/playbook`, `flow://library/techniques`, `flow://projects/{project}/manifest`
- **Prompts** *(with `completable()` autocomplete)*: `direct-short-film`, `reframe-to-reels`

---

## Configuration & Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `G_FLOW_DATA_DIR` | `~/.g-flow-mcp-app` | SQLite database, Chrome profile, and plaintext Gemini key (POSIX `0600`, inherited Windows ACLs) |
| `G_FLOW_OUTPUT_DIR` | `~/g-flow-out` | Timeline exports, generated scenes and narration. Reframes default to the source directory |
| `G_FLOW_UI_PORT` | `8788` | Loopback port for standalone Studio UI & Streamable HTTP |
| `G_FLOW_CDP_PORT` | `9333` | Localhost Chrome DevTools Protocol port for Flow CDP |
| `G_FLOW_CHROME` | *(auto-detected)* | Explicit path to Google Chrome executable |
| `G_FLOW_FFMPEG` / `G_FLOW_FFPROBE` | `ffmpeg` / `ffprobe` | Custom binary paths for local media pipeline |
| `G_FLOW_PAUSE_MIN_S` / `G_FLOW_PAUSE_MAX_S` | `25` / `55` | Human-paced cooldown bounds between Flow CDP shots |
| `GEMINI_API_KEY` | *(optional)* | Overrides the local key and disables key saves while set |

---

## Verification & Quality Audits

Run the full verification pipeline (strict UI + server TypeScript check, single-file Vite bundle, compiled server, and real MCP v2 client E2E + security tests):

```bash
npm run verify
```

Run `npm audit` as a separate dependency check. Chrome and FFmpeg integration tests skip when their executables are missing. Verify the test counts on the release machine. Live generation and host acceptance need separate approval.

## Operating and recovery notes

- Use one trusted desktop account. Native local processes can open Studio directly and access HTTP MCP when enabled. Keep the listener on loopback and never forward it. Prefer stdio for isolated host use. The app-only visibility hint depends on the host.
- `--data_dir` overrides `G_FLOW_DATA_DIR` for SQLite, saved credentials and the login profile. Use the same directory for login and service startup. A private Windows folder controls file access. Keep it out of shared and synced folders.
- `PORT`, then `G_FLOW_HTTP_PORT`, override the Studio port for HTTP mode. Port 0 selects an available port. A port conflict stops HTTP or Studio mode. Stdio continues without the pop-out if its optional listener is busy. Check `/health` for local database, UI and active job count. Use `flow_status` for provider and media readiness.
- Before upgrading, stop every server and the profile browser. Back up the complete private data directory including SQLite sidecars, and back up the output directory separately. Keep the previous build and lockfile. Test restores in an isolated copy with providers disconnected. To roll back, stop all writers, preserve new work separately and restore matching data and build together. Reconcile provider history before enabling any queued work.
- The worker serializes generation per local database. Use one data directory per Chrome profile and CDP port. Startup resumes eligible queued work. Interrupted running jobs fail for review. Legacy jobs without a request fingerprint need a new request. A retry skips completed, checkpointed scenes. Inspect the account and local files first, since a provider may finish after a timeout. The ledger records quotes for completed scenes and cannot reconcile provider billing.
- A request can contain up to 20 text-only scenes with one output each. Unsupported references and chaining are rejected. Direct Gemini requests are separately billable. For Flow, select the exact settings in one open project. If the submit button lacks an unambiguous matching credit quote, generation pauses. Verify live controls before relying on automation.
- The request body limit is 2 MiB, the queue holds up to 100 active jobs, and Studio lists the latest 500 cast records and projects. Use absolute local media paths and a plain timeline filename. Existing media is preserved under repeated renders. Mix narration into the source first. Timeline rendering uses a fixed bed volume with optional ducking.

---

## Documentation & Safety Notice

- Read the complete, step-by-step **[User Guide (`USERGUIDE.md`)](./USERGUIDE.md)** for production workflows, prompt formulas, Studio workspace walkthroughs, and troubleshooting.
- **Compliance**: The optional Flow CDP engine automates your own signed-in Google Flow interface at human pace and pauses cleanly if sign-in or verification is required. Use on your own account and review Google's terms of service, or switch to the official **Gemini Cloud (`gemini-cloud`)** engine with your API key.
