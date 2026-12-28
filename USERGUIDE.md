# G-Flow Pro Studio — Comprehensive User Guide

Welcome to **G-Flow Pro Studio (`G-flow-mcp-app`)**. This guide walks you through everything from first-time setup and multi-host installation to directing multi-shot films, managing a cross-project Cast Vault, editing on the multi-track Timeline NLE, repurposing widescreen films into 9:16 vertical Reels, and troubleshooting.

---

## Table of Contents

1. [Getting Started & Prerequisites](#1-getting-started--prerequisites)
2. [Connecting G-Flow Pro to Your AI Host](#2-connecting-g-flow-pro-to-your-ai-host)
3. [Choosing Your Engine: Flow CDP vs. Gemini Cloud](#3-choosing-your-engine-flow-cdp-vs-gemini-cloud)
4. [Tour of the 6 Studio Workspaces](#4-tour-of-the-6-studio-workspaces)
5. [End-to-End Film Production Walkthrough](#5-end-to-end-film-production-walkthrough)
6. [Smart 16:9 → 9:16 Vertical Reframing Guide](#6-smart-169--916-vertical-reframing-guide)
7. [Directing & Prompting Playbook](#7-directing--prompting-playbook)
8. [Using Fullscreen, Context Pinning & AI Director Handoff](#8-using-fullscreen-context-pinning--ai-director-handoff)
9. [MCP Resources, Slash Prompts & Autocomplete](#9-mcp-resources-slash-prompts--autocomplete)
10. [Security, Privacy & Data Locations](#10-security-privacy--data-locations)
11. [Troubleshooting & Recovery](#11-troubleshooting--recovery)

---

## 1. Getting Started & Prerequisites

### What You Need
| Requirement | Status | Notes |
| :--- | :--- | :--- |
| **Node.js `22.13+` (22.x) or `24+`** | Required | Powers the MCP v2 server and built-in `node:sqlite` WAL database (`node --version`) |
| **Google Chrome** | Optional | Required only if using the **Flow CDP** engine (free/subscription Flow credits) |
| **FFmpeg & FFprobe** | Optional | Required for local **Timeline NLE rendering**, **9:16 Smart Reframing**, and **Gemini TTS normalization**. Windows: `winget install Gyan.FFmpeg` · macOS: `brew install ffmpeg` |
| **Google AI Studio API Key** | Optional | Unlocks **Gemini Cloud** video/image generation, **AI Director prompt polishing**, and **Gemini TTS** |

> **Folder Location Tip**
> - **Windows**: Keep `G-flow-mcp-app` outside OneDrive-synced folders (such as OneDrive `Desktop` or `Documents`) so SQLite WAL files and rendered MP4s stay local.
> - **macOS**: Keep it out of `~/Desktop`, `~/Documents`, and `~/Downloads` to avoid macOS TCC `EPERM` blocks.

### Install & Build

```bash
cd G-flow-mcp-app
npm ci
npm run verify
```

You should see:
- `dist/ui/studio.html` built as a single self-contained HTML bundle (~503 KB)
- `dist/server/main.js` compiled cleanly
- Passing transport, storage and engine tests. Install Chrome and FFmpeg to run browser and media checks.

### First-Time Google Flow Sign-In (For `flow-cdp` Engine)

```bash
npm run login
```

This launches a dedicated Chrome window on `127.0.0.1:9333` with its own isolated profile (`~/.g-flow-mcp-app/chrome-profile`).
1. Sign into your Google account manually in that Chrome window.
2. Open or create a Google Flow project (`flow.google.com/project/...`).
3. Leave the window open while running Flow CDP jobs. **G-Flow Pro never asks for or types your password.**

---

## 2. Connecting G-Flow Pro to Your AI Host

### Option A: Antigravity Plugin (Recommended)
Installing G-Flow Pro as a plugin unlocks **all three native UI surfaces** (inline chat cards, Side Pane `+` menu, and full-page Sidebar Studio) plus the `g-flow-director` skill and credit-safety rules:

1. Copy or symlink the `G-flow-mcp-app` folder to `~/.gemini/config/plugins/g-flow-mcp-app`.
2. Verify it appears in Antigravity's **Customizations / Plugins** page and is enabled.
3. Open **G-Flow Pro Studio** anytime from:
   - The **Side Pane `+` menu** → *G-Flow Pro Studio*
   - The **left Sidebar** → *G-Flow Pro Studio*
   - Chat: ask *"Open G-Flow Pro Studio and check my Flow session."*

### Option B: Manual MCP Server Config (Antigravity, Claude Desktop, Cursor, VS Code)
Add to your host's `mcp_config.json` (or `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "g-flow-mcp-app": {
      "command": "node",
      "args": ["C:/Users/YourName/G-flow-mcp-app/dist/server/main.js", "--stdio"]
    }
  }
}
```

### Option C: Claude Code & Codex CLI
- **Claude Code**:
  ```bash
  claude mcp add --scope user g-flow-pro -- node /absolute/path/to/G-flow-mcp-app/dist/server/main.js --stdio
  ```
- **Codex** (`~/.codex/config.toml`):
  ```toml
  [mcp_servers.g_flow_pro]
  command = "node"
  args = ["/absolute/path/to/G-flow-mcp-app/dist/server/main.js", "--stdio"]
  ```

### Option D: Streamable HTTP or Standalone Browser Studio
- **Streamable HTTP MCP v2** (`http://127.0.0.1:8788/mcp`):
  ```bash
  npm run start:http
  ```
- **Standalone Studio UI** (`http://127.0.0.1:8788/studio`, no AI host required):
  ```bash
  npm run studio
  ```

---

## 3. Choosing Your Engine: Flow CDP vs. Gemini Cloud

G-Flow Pro lets you choose the best engine **per shot**:

| Dimension | `flow-cdp` (Google Flow Browser) | `gemini-cloud` (Direct `@google/genai`) |
| :--- | :--- | :--- |
| **Billing** | Your Google Flow subscription credits (free daily or Pro/Ultra) | Your Google AI Studio / Gemini API key |
| **Speed & Pacing** | Sequential, human-paced (25–55s cooldowns) | Direct cloud API calls, no browser window required |
| **Keyframes (Stills)** | **0 Flow credits** (Nano Banana 2.1 / Pro) | Billed via Gemini Image API |
| **Best Used For** | Zero-API-cost storyboarding, Flow character workflows, daily credit runs | Fast headless generation, AI prompt polishing, Gemini TTS narration |

### Flow Credit Rate Reference (`flow-cdp`)
- **Images (Nano Banana 2.1 / Pro)**: `0 credits`
- **Omni 1.2 Flash (720p)**: `3 credits/sec` up to 10s (`8s = 24 cr`, `10s = 30 cr`), then `6 credits/sec` (`15s = 60 cr`)
- **Omni 1.2 Flash (360p draft)**: `1 credit/sec` up to 10s (`10s = 10 cr`), `15s = 20 cr`
- **Veo 3.1 - Lite (8s)**: `10 credits`

### How the Credit Confirmation Guard Works
Whenever `flow_generate` calculates an estimated Flow credit spend higher than `auto_approve_credits` (default `0`):
1. The server **does not spend any credits**.
2. It records a 5-minute single-use `confirmation_digest` (e.g., `cfm-a1b2c3d4...`) in SQLite and returns the credit estimate.
3. Once you approve, your assistant re-calls `flow_generate` with that `confirmation_digest` (and an optional `idempotency_key` to deduplicate identical retries).

---

## 4. Tour of the 6 Studio Workspaces

Open **G-Flow Pro Studio** from the Sidebar, Side Pane, or `npm run studio`. The top bar always displays:
- **Active Project badge + Project Switcher / New Project**
- **Flow CDP status & remaining credits**
- **Gemini Cloud key status**
- **Refresh button** and **Fullscreen / Pop-Out button**

### 1. Storyboard Tab
- Pick **Engine** (`Flow CDP` or `Gemini Cloud`), **Media Type** (`Keyframe Still` or `Video Shot`), **Model** (`Omni 1.2 Flash`, `Nano Banana 2.1`, `Nano Banana Pro`, `Veo 3.1 - Lite`), **Resolution** (`360p`–`4k`), **Aspect Ratio** (`9:16`, `16:9`, plus `1:1`/`4:3`/`3:4` for images), **Duration** (`3–15s`), and any of the **40 Film Technique Presets**.
- Attach **Cast Vault** character chips (`character_names`), **First/Last Frame** interpolation (`3–10s`), or up to 6 **Ingredients** (`reference_images` on `gemini-cloud`), and click **Polish Prompt** to refine with Gemini.
- Use the **Conversational Video Edit & Extend** section (`flow_edit_video`) to edit or extend an existing clip (+3–10s, up to 30s) via `previous_interaction_id` or a local MP4.
- Watch the live **Est. Flow credits** badge update before you queue.
- Click **Queue Shot**. Review and confirm paid Flow or direct Gemini work with the second button press. For Flow, open one project and select matching settings in Chrome. The driver pauses if the button quote or settings cannot be verified. A zero Flow credit estimate does not cover Gemini billing.

### 2. Timeline NLE Tab
- Assemble rendered or local MP4 clips into a single finished film, or click **Import Completed Clips** to pull finished shots from the current project.
- Adjust per-clip trims (`start_trim`, `end_trim`), reorder clips, add timed **Voiceover Track (`voice_lines`)** entries, and attach a **Music Bed** (`music_file`, `music_volume`).
- Set your **Output Filename**, **Target Loudness** (`-14 LUFS` for YouTube/Reels/TikTok, `-16 LUFS` for podcasts/broadcast, `-24 LUFS` for cinema), and **Music Auto-Ducking** (FFmpeg `sidechaincompress` automatically dips music underneath both clip speech and voiceovers).
- Every edit persists eagerly to SQLite (`app_save_edl`). Click **Render Final MP4** when ready.

### 3. 9:16 Reframer Tab
- Turn any 16:9 widescreen film into a 9:16 vertical Reel/Short locally at **0 credits**.
- Choose between **AI Subject Follow**, **Blurred Cinema Backdrop**, or **Center Crop** (see [Section 6](#6-smart-169--916-vertical-reframing-guide)).

### 4. Cast Vault Tab
- Save recurring characters (Name, Default Voice, Visual Look & Wardrobe Bible) into SQLite.
- Because Google Flow scopes characters to a single project, the Cast Vault acts as your permanent cross-project bible so your assistant and shots stay 100% consistent across new projects.

### 5. Voice & Keys Tab
- **Gemini API Key Vault**: Paste your Google AI Studio key (`AIza...` or `AQ...`) and click **Verify & Save**. Studio verifies the key with Google and saves a plaintext file in the selected data directory. Protect that folder on Windows. POSIX file mode is `0600`. Use a trusted host or direct standalone Studio. `GEMINI_API_KEY` overrides the saved key.
- **Gemini 3.8 TTS Narration Studio**: Record `-16 LUFS` stereo `.m4a` voiceovers using any of the 18 prebuilt voices and a short delivery style cue.
- **Lyria 3.5 AI Soundtrack Composer**: Generate 30s loops (`lyria-3-clip-preview`) or full songs (`lyria-3.5`) in 44.1 kHz stereo and optionally attach them directly to your project's Timeline EDL.
- **Short-Form Captions & SRT**: Transcribe any MP4 (via local `whisper-cli`, Gemini, or an aligned transcript override) into a timed `.srt` sidecar and optionally burn short-form captions (`bold_pop`, `highlight_box`, `clean_cinema`, `lower_band`).

### 6. Queue & Ledger Tab
- Refresh to see job progress bars, statuses (`queued`, `running`, `awaiting_user_browser_action`, `done`, `failed`, `cancelled`), Cancel/Retry buttons, quick output actions (**Edit / Extend**, **9:16 Reframe**, **Captions**), and total quoted Flow credits for completed scenes.
- Browse **Flow CDP Project Asset Library** and re-download existing project tiles at **0 Flow credits** (`flow_download_asset`). Check provider history for actual charges before retrying failed work.

---

## 5. End-to-End Film Production Walkthrough

Here is the recommended zero-waste workflow from idea to finished vertical Reel:

### Step 1 — Check Session & Engines
Ask your assistant:
> *"Check my G-Flow session and open G-Flow Pro Studio for project `rooftop-chase`."*

Your assistant runs `flow_status` / `open_flow_studio` and confirms whether Flow CDP, Gemini Cloud, and FFmpeg are ready.

### Step 2 — Save Your Cast
Ask:
> *"Save a character named Pip to the Cast Vault: a small animated lamplighter in a weathered brass-buttoned navy coat with a glowing copper lantern, voice Sulafat."*

This calls `flow_cast_upsert` so Pip's exact visual bible is persisted across every scene and future project.

### Step 3 — Draft Free Keyframes First (`0 Credits`)
Ask:
> *"Generate 3 free 9:16 keyframes for `rooftop-chase` featuring Pip: (1) spotting a shadow across rain-slick tiles, (2) leaping across a narrow alley gap, (3) landing beside a glowing chimney."*

Because `type: "image"` costs **0 Flow credits**, you can iterate on composition, lighting, and character likeness before spending anything.

### Step 4 — Polish Prompts with the AI Film Director
Ask:
> *"Polish my 3 video prompts with `flow_polish_prompt` using `fpv-flythrough` for shot 2 and Pip's Cast Vault look."*

### Step 5 — Approve Credits & Shoot Video
Ask:
> *"Quote and shoot those 3 scenes as 8-second 720p videos on Flow CDP."*

G-Flow Pro returns the exact credit estimate (`72 credits`) and a `confirmation_digest`. Reply *"Approved, run it"* and your assistant submits the confirmed job and monitors it with `flow_wait`.

### Step 6 — Record Broadcast Narration, Score Music & Assemble Final Cut
1. Ask: *"Record this 18-second voiceover with Gemini voice `Sulafat` in a warm documentary tone."* (`flow_narrate` outputs `-16 LUFS` stereo `.m4a`).
2. Optionally score a soundtrack: *"Generate a 30s warm acoustic synth score with `flow_score_music` and attach it to the EDL."*
3. Open the **Timeline NLE** tab, click **Import Completed Clips**, add your narration to the **Voiceover Track**, set `-14 LUFS`, and click **Render Final MP4** (`flow_timeline_render`).
4. Optionally add short-form captions with `flow_captions` (`bold_pop`, `highlight_box`, `clean_cinema`, or `srt_only`).

Outputs land in `~/g-flow-out/<project>/`.

---

## 6. Smart 16:9 → 9:16 Vertical Reframing Guide

Already rendered a widescreen `16:9` film and need Instagram Reels, YouTube Shorts, or TikTok versions without regenerating in Flow?

Use the **9:16 Reframer** tab or ask:
> *"Reframe `C:/Users/Me/g-flow-out/demo/final.mp4` to 9:16 using `subject_track`."*

### Choosing the Best Mode
| Mode | How It Works | Best For |
| :--- | :--- | :--- |
| **`subject_track`** *(Default)* | Samples frames locally at 1 fps, computes horizontal Sobel edge/saliency center-of-mass in the upper-middle subject band, applies exponential smoothing to eliminate jitter, and renders a smooth piecewise-linear FFmpeg crop pan | Action shots, characters walking across frame, interviews where the speaker moves |
| **`blurred_backdrop`** | Places the full `16:9` frame centered inside `1080×1920` over a darkened, Gaussian-blurred (`sigma=28`) copy of itself | Wide landscapes, UI demos, or films where nothing at the edges can be cropped; creates clean top/bottom bands ideal for captions |
| **`center_crop`** | Full-height `9:16` crop centered on `focus_bias_x` (`0.0` left → `1.0` right, default `0.5`) | Locked-off tripod shots and centered product turntables |

Everything runs **100% locally via FFmpeg**—zero uploads, zero credits.

---

## 7. Directing & Prompting Playbook

G-Flow Pro exposes its full directing playbook at `flow://library/playbook` and 40 presets at `flow://library/techniques`. Key rules for reliable video results:

1. **Follow the 6-Part Prompt Order**:  
   `Subject & Action → Shot Size & Camera Move → Location → Visual Style → Lighting → Sound/Dialogue`
2. **One Continuous Shot, One Camera Move**: Never mix two conflicting camera instructions (e.g., *static* + *orbit*).
3. **Time-Anchor Spoken Dialogue**: Place spoken lines inside a second-by-second beat list (`0.0–1.5s: she says "Watch this." with hands still; 1.5–3.0s: she taps the lamp`) so actions happen in the right order.
4. **Describe What Should Exist, Never What to Exclude**: Writing *"no phone in her hand"* often causes video models to render a phone anyway. Describe the positive framing instead.
5. **Leverage Built-In Film Techniques**:
   - **Camera**: `dolly-zoom`, `orbit-360`, `fpv-flythrough`, `pull-back-reveal`, `lateral-track`, `crane-up`, `speed-ramp`, `frozen-time`, `low-angle-hero`
   - **Product**: `hero-rotation`, `levitation`, `liquid-splash`, `macro-bokeh`, `turntable`, `inner-glow`, `talking-avatar`
   - **Transitions** *(pair with `first_frame` + `last_frame`)*: `whip-pan`, `into-the-screen`, `seamless-loop`, `before-after`, `match-cut`, `logo-resolve`, `particle-dissolve`
   - **Image Commands**: `img-hero-shot`, `img-white-bg`, `img-cleanup`, `img-restore`, `img-outfit`, `img-cinematic`

---

## 8. Using Fullscreen, Context Pinning & AI Director Handoff

### 3-Step Fullscreen Capability Ladder
Click the **Maximize** icon in the top-right corner of G-Flow Pro Studio:
1. **Native Host Fullscreen**: If your MCP host supports fullscreen display mode, the Studio expands natively in place.
2. **Secure Loopback Pop-Out**: If the host is inline-only or rejects fullscreen, G-Flow Pro issues a **30-second single-use opaque handoff token** (`app_issue_fullscreen_handoff`) and opens `http://127.0.0.1:8788/studio` in your browser—automatically stripping the handoff token from the URL bar after exchange.
3. **Browser Fullscreen & Copyable Fallback**: Inside the standalone browser tab, the same button toggles native Browser Fullscreen (`document.documentElement.requestFullscreen()`). If a host restricts external links, G-Flow Pro displays a copyable `127.0.0.1` URL banner.

### Bidirectional Chat Bridge
When running inside a chat-capable surface (Inline card or Side Pane):
- **Pin to Chat Context (`updateModelContext`)**: Attaches your current Storyboard draft (project, engine, type, aspect, prompt) as a live context pill on your next message.
- **Ask AI Director (`sendMessage`)**: Sends a direct prompt to your assistant asking it to polish your current shot via `flow_polish_prompt`.
- In **Global Sidebar** or **Standalone** mode (where no chat exists), these buttons hide automatically based on `app.getHostCapabilities()`.

---

## 9. MCP Resources, Slash Prompts & Autocomplete

### Read-Only Resources
Attach or inspect these URIs directly in MCP-capable clients:
- `ui://g-flow/studio.html` — Single-file React 19 Studio UI bundle
- `flow://library/playbook` — Directing rules & credit rates JSON
- `flow://library/techniques` — All 40 film-technique presets JSON
- `flow://projects/{project}/manifest` — Project EDL, recent jobs, and credit ledger JSON (supports `project` autocomplete)

### Slash Prompts (with `completable()` Autocomplete)
- **`direct-short-film`**: Interactive template that autocompletes `project` and `technique`, guiding the model through session check → free keyframes → credit quote → video shoot.
- **`reframe-to-reels`**: Guided template to convert a `16:9` MP4 into a `9:16` Reel.

---

## 10. Security, Privacy & Data Locations

| Artifact | Default Location | Protection |
| :--- | :--- | :--- |
| **SQLite WAL Database** | `~/.g-flow-mcp-app/g-flow.sqlite` | Local-only durable state (jobs, ledger, Cast Vault, EDLs) |
| **Gemini API Key** | `~/.g-flow-mcp-app/gemini-key` | Plaintext, POSIX `0600`, inherited permissions on Windows |
| **Flow Chrome Profile** | `~/.g-flow-mcp-app/chrome-profile` | Isolated from your personal browser |
| **Rendered Media** | `~/g-flow-out/<project>/` | Local filesystem only; nothing uploaded for FFmpeg/reframing |

**Network & Protocol Hardening**:
- Loopback HTTP binds strictly to `127.0.0.1` (never `0.0.0.0`).
- Every HTTP request is validated against `localhostAllowedHostnames()` and `localhostAllowedOrigins()` (non-local `Host`/`Origin` requests receive HTTP `403`).
- Studio actions require an eight-hour `x-gflow-session` token. Direct launch creates a fresh session. Pop-out links expire after 30 seconds and work once. The service trusts local processes. See [operating and recovery notes](README.md#operating-and-recovery-notes).
- All server logs go strictly to `stderr`; `stdout` is reserved exclusively for MCP JSON-RPC frames on `--stdio`.

---

## 11. Troubleshooting & Recovery

| Symptom | Cause & Fix |
| :--- | :--- |
| **Flow CDP shows `Offline`** | Run `npm run login` to start the dedicated Chrome window on port `9333` and sign into Google Flow. |
| **Job status is `awaiting_user_browser_action`** | Google Flow redirected to sign-in or presented a verification prompt. Check the exact pause message, selected settings and displayed quote. Resolve the issue manually in Chrome, then call `flow_retry` with the job ID. |
| **Paid `flow_generate` returns `needs_confirmation: true`** | Safety guardrail working as designed. Review the quoted credit total and re-call `flow_generate` with the returned `confirmation_digest`. |
| **`Studio UI bundle not found` (HTTP 503)** | Run `npm run build` in `G-flow-mcp-app` so `dist/ui/studio.html` is generated, then restart the MCP server. |
| **Port `8788` already in use** | Another G-Flow Pro instance is already serving the loopback UI, or set `G_FLOW_UI_PORT=8790`. During Vite dev, pass `--no-standalone-ui` to the server. |
| **`ffmpeg` not found** | Install FFmpeg (`winget install Gyan.FFmpeg` on Windows / `brew install ffmpeg` on macOS) or set `G_FLOW_FFMPEG` & `G_FLOW_FFPROBE` env vars. |
| **Gemini Cloud returns key error** | Open **G-Flow Pro Studio → Voice & Keys**, paste a valid key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey), and click **Verify & Save**. |
