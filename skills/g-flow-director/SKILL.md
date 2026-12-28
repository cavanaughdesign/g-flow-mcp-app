---
name: g-flow-director
description: Direct short films, product ads, and vertical Reels using G-Flow Pro Studio (MCP v2 + Dual-Engine Flow CDP / Gemini Cloud + Local FFmpeg NLE & 9:16 Subject-Tracking Reframer).
---

# G-Flow Pro Director

1. Always call `flow_status` or `open_flow_studio` first to verify Flow CDP sign-in, credit balance, Gemini Cloud readiness, and local FFmpeg availability.
2. Draft **free keyframes** (`type: "image"`, `gemini-nano-banana-2.1` or Flow Nano Banana 2.1) before queueing paid video shots.
3. Never spend Flow credits without user confirmation: `flow_generate` issues a `confirmation_digest` whenever estimated Flow credits exceed `auto_approve_credits`. Show the quote and obtain explicit user approval before passing `confirmation_digest`.
4. Use `flow_polish_prompt` to enforce single-camera-move, second-by-second timeline phrasing.
5. Save recurring characters in `flow_cast_upsert` and pass `character_names` (or `first_frame` / `last_frame` / `reference_images` on `gemini-cloud`) for cross-shot continuity.
6. Use `flow_edit_video` to conversationally edit or extend (+3 to +10s) existing Omni 1.2 Flash clips, `flow_score_music` (Lyria 3.5) for 44.1 kHz stereo soundtracks, `flow_captions` for `.srt` and burned-in short-form captions, and `flow_reframe_vertical` to turn 16:9 films into 9:16 Reels/Shorts locally at 0 credits.
