import { generate } from "./actions.js";
import {
  generateSchema,
  castSchema,
  reframeSchema,
  timelineSchema,
  refreshSchema,
  keySchema,
  edlSchema,
  editVideoSchema,
  scoreMusicSchema,
  downloadAssetSchema,
  captionsSchema,
} from "./schemas.js";
import { safeError } from "./errors.js";
import { projectDir } from "./media/files.js";
import { join } from "node:path";
import {
  McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
  completable,
} from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import * as z from "zod/v4";
import {
  PLAYBOOK,
  TECHNIQUES,
} from "../shared/techniques.js";
import type { TimelineEdl } from "../shared/types.js";
import { DEFAULT_OUTPUT_DIR } from "./db/store.js";
import {
  GEMINI_VOICES,
  saveGeminiApiKey,
} from "./engines/gemini-cloud/client.js";
import { reframeToVertical } from "./media/smart-reframe.js";
import { renderTimelineEdl } from "./media/timeline-nle.js";
import { generateCaptions } from "./media/captions.js";
import type { ServerDependencies } from "./services.js";

export const STUDIO_UI_URI = "ui://g-flow/studio.html";

const INLINE_META = {
  ui: { resourceUri: STUDIO_UI_URI, visibility: ["model", "app"] as ("model" | "app")[] },
};

const STUDIO_ENTRYPOINT_META = {
  ui: { resourceUri: STUDIO_UI_URI, visibility: ["model", "app"] as ("model" | "app")[] },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "G-Flow Pro Studio", hideFloatingComposer: true },
      { type: "global", title: "G-Flow Pro Studio" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] as ("model" | "app")[] },
};



export function createServer(deps: ServerDependencies): McpServer {
  const server = new McpServer({
    name: "g-flow-mcp-app",
    version: "1.0.0",
  });

  // 1. UI Resource (MCP App single-file bundle)
  registerAppResource(
    server,
    "G-Flow Pro Studio UI",
    STUDIO_UI_URI,
    {
      description: "Interactive React 19 MCP App for G-Flow Pro Studio (Storyboard, NLE Timeline, 9:16 Reframer, Cast Vault, Voice Stage).",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
          csp: {
            connectDomains: deps.standaloneUrl ? [new URL(deps.standaloneUrl).origin] : [],
          },
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: STUDIO_UI_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: deps.getStudioHtml(),
        },
      ],
    }),
  );

  // 2. Read-only Domain Resources
  server.registerResource(
    "director-playbook",
    "flow://library/playbook",
    {
      title: "G-Flow Directing Playbook",
      description: "Shot continuity, prompt rules, and Flow credit pricing reference.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(PLAYBOOK, null, 2) }],
    }),
  );

  server.registerResource(
    "film-techniques",
    "flow://library/techniques",
    {
      title: "Film Technique Presets",
      description: "40 camera moves, product shots, transitions, and image commands.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(TECHNIQUES, null, 2) }],
    }),
  );

  server.registerResource(
    "project-manifest",
    new ResourceTemplate("flow://projects/{project}/manifest", {
      list: async () => ({
        resources: deps.store.listProjects().map((p) => ({
          uri: `flow://projects/${encodeURIComponent(p)}/manifest`,
          name: `${p} manifest`,
          mimeType: "application/json",
        })),
      }),
      complete: {
        project: async (value) =>
          deps.store
            .listProjects()
            .filter((p) => p.toLowerCase().startsWith(value.toLowerCase()))
            .slice(0, 20),
      },
    }),
    {
      title: "Project Manifest",
      description: "Project EDL, recent jobs, and credit ledger summary.",
      mimeType: "application/json",
    },
    async (uri, vars) => {
      const project = String(vars.project ?? "");
      if (!deps.store.hasProject(project)) {
        throw new ResourceNotFoundError(`Project '${project}' not found.`);
      }
      const payload = {
        project,
        edl: deps.store.getTimelineEdl(project),
        jobs: deps.store.listJobs(project, 25),
        ledger: deps.store.getLedgerSummary(project, 20),
      };
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(payload, null, 2) }],
      };
    },
  );

  // 3. Completable Director Prompts
  server.registerPrompt(
    "direct-short-film",
    {
      title: "Direct a Short Film",
      description: "Plan a multi-scene storyboard with continuity, credit estimate, and keyframe-first workflow.",
      argsSchema: {
        concept: z.string().min(3).max(400).describe("Premise or hook for the short film"),
        project: completable(z.string().max(80).default("default"), (val) =>
          deps.store.listProjects().filter((p) => p.toLowerCase().startsWith((val ?? "").toLowerCase())),
        ),
        aspect_ratio: z.enum(["16:9", "9:16"]).default("9:16"),
        technique: completable(z.string().max(80).optional(), (val) =>
          TECHNIQUES.map((t) => t.id).filter((id) => id.startsWith((val ?? "").toLowerCase())),
        ),
      },
    },
    ({ concept, project, aspect_ratio, technique }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Direct a ${aspect_ratio} short film in project "${project}" based on: ${concept}.`,
              technique ? `Incorporate the "${technique}" film technique where it fits best.` : "",
              "1. Call flow_status first to check session health and credit balance.",
              "2. Draft free keyframes (type: 'image', 0 credits) before quoting video scenes.",
              "3. Present the shot list and total credit estimate before calling flow_generate for paid video.",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "reframe-to-reels",
    {
      title: "Reframe 16:9 Film to 9:16 Reels",
      description: "Convert an existing widescreen film into a vertical 9:16 Short/Reel without regenerating in Flow.",
      argsSchema: {
        video_path: z.string().min(1).max(1000).describe("Absolute path to the 16:9 MP4 video"),
        mode: z.enum(["subject_track", "blurred_backdrop", "center_crop"]).default("subject_track"),
      },
    },
    ({ video_path, mode }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Convert "${video_path}" to a 9:16 vertical reel using flow_reframe_vertical with mode "${mode}". Summarize the output path and duration when finished.`,
          },
        },
      ],
    }),
  );

  // 4. Primary Studio Entrypoint Tool (Aux Pane + Global Sidebar + Inline)
  registerAppTool(
    server,
    "open_flow_studio",
    {
      title: "Open G-Flow Pro Studio",
      description:
        "Open the interactive G-Flow Pro Studio UI (Storyboard, Visual NLE Timeline, 9:16 Smart Reframer, Cast Vault, Voice Stage, and Credit Ledger). Safe to call with empty arguments {}.",
      inputSchema: z.object({
        project: z.string().max(80).optional().describe("Project name to open (default: 'default')."),
        tab: z
          .enum(["storyboard", "timeline", "reframe", "cast", "voice", "queue"])
          .optional()
          .describe("Initial Studio workspace tab."),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      _meta: STUDIO_ENTRYPOINT_META,
    },
    async (args) => {
      const snapshot = await deps.buildSnapshot(args?.project);
      return {
        content: [
          {
            type: "text",
            text: `Opened G-Flow Pro Studio for project "${snapshot.project}" (${snapshot.jobs.length} job(s), ${snapshot.cast.length} cast member(s), ${snapshot.ledger_summary.total_credits_spent} quoted Flow credits on completed scenes).`,
          },
        ],
        structuredContent: {
          view: "studio",
          active_tab: args?.tab ?? "storyboard",
          snapshot,
        },
      };
    },
  );

  // 5. Model + App Tools (strict inputSchema + outputSchema + structuredContent)
  registerAppTool(
    server,
    "flow_status",
    {
      title: "Check G-Flow session & engines",
      description:
        "Check Google Flow CDP sign-in/credits, Gemini Cloud API readiness, FFmpeg/Whisper binaries, and active jobs.",
      inputSchema: z.object({
        project: z.string().max(80).optional(),
      }),
      outputSchema: z.object({
        project: z.string(),
        cdp_connected: z.boolean(),
        signed_in: z.boolean(),
        credits_left: z.number().optional(),
        gemini_api_configured: z.boolean(),
        ffmpeg_available: z.boolean(),
        whisper_available: z.boolean(),
        active_jobs: z.number(),
        standalone_url: z.string(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
      _meta: INLINE_META,
    },
    async (args) => {
      const snapshot = await deps.buildSnapshot(args?.project);
      const activeJobs = deps.store.activeCount(snapshot.project);
      const summary = {
        project: snapshot.project,
        cdp_connected: snapshot.session.cdp_connected,
        signed_in: snapshot.session.signed_in,
        credits_left: snapshot.session.credits_left,
        gemini_api_configured: snapshot.session.gemini_api_configured,
        ffmpeg_available: snapshot.session.ffmpeg_available,
        whisper_available: snapshot.session.whisper_available,
        active_jobs: activeJobs,
        standalone_url: snapshot.session.standalone_url,
      };
      return {
        content: [
          {
            type: "text",
            text: `G-Flow Status (${summary.project}): Flow CDP ${summary.cdp_connected ? (summary.signed_in ? "signed in" : "needs sign-in/project") : "offline"} | Gemini Cloud ${summary.gemini_api_configured ? "ready" : "unconfigured"} | FFmpeg ${summary.ffmpeg_available ? "ready" : "missing"} | Active jobs: ${activeJobs}.`,
          },
        ],
        structuredContent: summary,
      };
    },
  );

  registerAppTool(
    server,
    "flow_generate",
    {
      title: "Queue G-Flow scenes (Dual-Engine)",
      description:
        "Queue image or video scenes on either Flow CDP (subscription credits) or Gemini Cloud API. Enforces a confirmation digest whenever estimated Flow credit spend exceeds auto_approve_credits (default 0 for paid clips).",
      inputSchema: generateSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: INLINE_META,
    },
    async (args) => {
      const result = generate(deps, args);
      if (!result.job) {
        return {
          content: [{ type: "text", text: `Ask the user to approve ~${result.estimated_credits} Flow credits. Then repeat the same request with confirmation_digest "${result.confirmation_digest}".` }],
          structuredContent: result,
        };
      }
      const { job } = result;

      return {
        content: [
          {
            type: "text",
            text: `Job ${job.id} (${job.status}, engine ${job.engine}, est. ${job.estimated_credits} Flow credits). Monitor with flow_wait.`,
          },
        ],
        structuredContent: {
          view: "job_card",
          job,
        },
      };
    },
  );

  server.registerTool(
    "flow_wait",
    {
      title: "Wait for durable G-Flow job",
      description:
        "Poll a durable job by ID (or list active project jobs) up to timeout_seconds (max 35s per call). Safe across restarts.",
      inputSchema: z.object({
        job_id: z.string().max(64).optional(),
        project: z.string().max(80).optional(),
        timeout_seconds: z.number().int().min(1).max(35).default(15),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ job_id, project, timeout_seconds }, extra) => {
      const deadline = Date.now() + timeout_seconds * 1000;
      const isTerminal = (s: string) =>
        s === "done" || s === "failed" || s === "cancelled" || s === "awaiting_user_browser_action";

      while (Date.now() < deadline) {
        if (extra.mcpReq?.signal?.aborted) break;
        if (job_id) {
          const j = deps.store.getJob(job_id);
          if (!j || isTerminal(j.status)) break;
        } else {
          if (!deps.store.activeCount(project)) break;
        }
        await new Promise((r) => setTimeout(r, 800));
      }

      if (job_id) {
        const job = deps.store.getJob(job_id);
        if (!job) {
          return {
            content: [{ type: "text", text: `Job "${job_id}" was not found.` }],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: `Job ${job.id}: ${job.status} (${job.progress}%). ${job.note ?? ""}` }],
          structuredContent: { finished: isTerminal(job.status), job },
        };
      }

      const jobs = deps.store.listJobs(project, 20);
      const finished = !deps.store.activeCount(project);
      return {
        content: [{ type: "text", text: `Tracked ${jobs.length} job(s); finished=${finished}.` }],
        structuredContent: { finished, jobs },
      };
    },
  );

  server.registerTool(
    "flow_cancel",
    {
      title: "Cancel queued G-Flow job",
      description: "Cancel a job that has not started running yet.",
      inputSchema: z.object({ job_id: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ job_id }) => {
      try {
        const job = deps.runner.cancel(job_id);
        if (!job) return { content: [{ type: "text", text: `Job ${job_id} not found.` }], isError: true };
        return { content: [{ type: "text", text: `Cancelled job ${job.id}.` }], structuredContent: { job } };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  server.registerTool(
    "flow_retry",
    {
      title: "Retry failed or paused job",
      description: "Resume unfinished scenes only. Check provider history and confirm possible repeat charges with the user before retrying an uncertain submission.",
      inputSchema: z.object({ job_id: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ job_id }) => {
      try {
        const job = deps.runner.retry(job_id);
        if (!job) return { content: [{ type: "text", text: `Job ${job_id} not found.` }], isError: true };
        return { content: [{ type: "text", text: `Re-queued job ${job.id}.` }], structuredContent: { job } };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  server.registerTool(
    "flow_cast_list",
    {
      title: "List Cross-Project Cast Vault",
      description: "List the 500 most recently updated reusable characters saved in the durable Cast Vault.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        count: z.number(),
        cast: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            look: z.string(),
            personality: z.string().optional(),
            voice: z.string().optional(),
            portrait_path: z.string().optional(),
            projects_synced: z.array(z.string()),
          }),
        ),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      const cast = deps.store.listCast();
      return {
        content: [{ type: "text", text: `Returned ${cast.length} recent character(s) from the Cast Vault.` }],
        structuredContent: { count: cast.length, cast },
      };
    },
  );

  server.registerTool(
    "flow_assets",
    {
      title: "List Google Flow project media",
      description: "List image and video tiles currently in the open Google Flow project over CDP.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).default(40),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ limit }) => {
      try {
        const items = await deps.flowDriver.listAssets(limit);
        return {
          content: [{ type: "text", text: `Found ${items.length} media asset(s) in the open Flow project.` }],
          structuredContent: { count: items.length, assets: items },
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  server.registerTool(
    "flow_cast_upsert",
    {
      title: "Save character to Cross-Project Cast Vault",
      description:
        "Save or update a reusable character in the durable Cast Vault so their look, voice, personality, and portrait carry cleanly across Flow projects.",
      inputSchema: castSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const character = deps.store.upsertCast(args);
      return {
        content: [{ type: "text", text: `Saved "${character.name}" to the Cast Vault (${character.id}).` }],
        structuredContent: { character },
      };
    },
  );

  server.registerTool(
    "flow_polish_prompt",
    {
      title: "AI Film Director prompt enhancer",
      description:
        "Upgrade a rough scene idea into a camera-explicit, continuity-safe Flow / Omni 1.2 Flash production prompt using Gemini.",
      inputSchema: z.object({
        draft: z.string().min(3).max(2000),
        type: z.enum(["video", "image"]).default("video"),
        technique: z.string().max(80).optional(),
        duration: z.number().int().min(3).max(15).optional(),
        character_name: z.string().max(80).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const cast = args.character_name ? deps.store.getCastByName(args.character_name) : undefined;
        const result = await deps.cloudEngine.polishPrompt({
          draft: args.draft,
          type: args.type,
          technique: args.technique,
          duration: args.duration,
          character_context: cast ? `${cast.name}: ${cast.look}` : undefined,
        });
        return {
          content: [{ type: "text", text: result.polished }],
          structuredContent: result,
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  server.registerTool(
    "flow_narrate",
    {
      title: "Record Gemini TTS narration",
      description: "Generate broadcast-normalized (-16 LUFS) narration audio using Gemini prebuilt voices.",
      inputSchema: z.object({
        project: z.string().max(80).default("default"),
        text: z.string().min(1).max(8000),
        voice: z.string().max(40).default("Sulafat"),
        style: z.string().max(200).optional(),
        filename: z.string().max(120).optional(),
      }),
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const cleanProj = deps.store.ensureProject(args.project);
        const outName = (args.filename ?? `narration-${Date.now()}`).replace(/[^\w.-]+/g, "_");
        const outPath = join(
          projectDir(DEFAULT_OUTPUT_DIR, cleanProj),
          outName.endsWith(".m4a") ? outName : `${outName}.m4a`,
        );
        const res = await deps.cloudEngine.speakNarration({
          text: args.text,
          voice: args.voice,
          style: args.style,
          output_path: outPath,
        });
        return {
          content: [{ type: "text", text: `Recorded narration (${res.duration.toFixed(1)}s) -> ${res.output_path}` }],
          structuredContent: res,
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    "flow_reframe_vertical",
    {
      title: "Smart 16:9 → 9:16 Vertical Reframer",
      description:
        "Convert a widescreen 16:9 film into a 9:16 vertical Reel/Short/TikTok locally with FFmpeg (0 credits). Supports local saliency subject_track panning, blurred_backdrop with caption bands, or center_crop.",
      inputSchema: reframeSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: INLINE_META,
    },
    async (args) => {
      try {
        const result = await reframeToVertical(args);
        return {
          content: [
            {
              type: "text",
              text: `Reframed to ${result.width}x${result.height} (${result.mode}, ${result.duration.toFixed(1)}s) -> ${result.output_path}`,
            },
          ],
          structuredContent: {
            view: "reframe_result",
            result,
          },
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    "flow_timeline_render",
    {
      title: "Render Multi-Track Timeline EDL",
      description:
        "Render a project's saved multi-track Timeline EDL (trims, fades, music bed with auto-ducking, LUFS loudness normalization) locally with FFmpeg.",
      inputSchema: timelineSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: INLINE_META,
    },
    async ({ project }) => {
      try {
        const edl = deps.store.getTimelineEdl(project);
        const result = await renderTimelineEdl(edl);
        return {
          content: [
            {
              type: "text",
              text: `Rendered ${result.clip_count} clip(s) and ${result.voice_count} voice line(s) (${result.duration.toFixed(1)}s) -> ${result.output_path}`,
            },
          ],
          structuredContent: { view: "timeline_result", result },
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    "flow_edit_video",
    {
      title: "Edit or extend video (Omni 1.2 Flash)",
      description:
        "Conversationally edit an existing video or extend it (+3 to +10s, up to 30s total) using Gemini Omni 1.2 Flash via previous_interaction_id or a local MP4 file.",
      inputSchema: editVideoSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: INLINE_META,
    },
    async (args) => {
      try {
        const cleanProj = deps.store.ensureProject(args.project);
        const result = await deps.cloudEngine.editOrExtendVideo({
          ...args,
          project: cleanProj,
        });
        return {
          content: [
            {
              type: "text",
              text: `Completed ${args.task} via ${result.model} -> ${result.output_path}${result.interaction_id ? ` (interaction: ${result.interaction_id})` : ""}`,
            },
          ],
          structuredContent: { view: "edit_video_result", result },
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  server.registerTool(
    "flow_score_music",
    {
      title: "Generate soundtrack with Lyria 3.5",
      description:
        "Generate 44.1 kHz stereo music (30s clip or full song) using Lyria 3.5 from text and an optional reference image, with optional attach_to_edl.",
      inputSchema: scoreMusicSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const cleanProj = deps.store.ensureProject(args.project);
        const result = await deps.cloudEngine.generateMusic({
          project: cleanProj,
          prompt: args.prompt,
          mode: args.mode,
          reference_image: args.reference_image,
          format: args.format,
        });
        if (args.attach_to_edl) {
          const edl = deps.store.getTimelineEdl(cleanProj);
          deps.store.saveTimelineEdl({
            ...edl,
            music_file: result.output_path,
            music_volume: args.music_volume ?? edl.music_volume,
          });
        }
        return {
          content: [{ type: "text", text: `Generated ${result.model} score -> ${result.output_path}` }],
          structuredContent: result,
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  server.registerTool(
    "flow_download_asset",
    {
      title: "Download existing Flow project asset (0 credits)",
      description:
        "Download an existing image or video tile from the active Google Flow project grid to local project storage at 0 Flow credits.",
      inputSchema: downloadAssetSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ project, asset, quality }) => {
      try {
        const cleanProj = deps.store.ensureProject(project);
        const result = await deps.flowDriver.downloadAsset(cleanProj, asset, quality);
        return {
          content: [{ type: "text", text: `Downloaded "${result.title}" (${result.kind}) -> ${result.output_path}` }],
          structuredContent: result,
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    "flow_captions",
    {
      title: "Generate SRT & burned-in short-form captions",
      description:
        "Transcribe spoken audio (local whisper-cli or Gemini) into a timed .srt sidecar and optionally burn short-form captions (bold_pop, highlight_box, clean_cinema, lower_band) into the MP4.",
      inputSchema: captionsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: INLINE_META,
    },
    async (args) => {
      try {
        const result = await generateCaptions(args, deps.store.dataDir);
        return {
          content: [
            {
              type: "text",
              text: `Generated ${result.cue_count} caption cue(s) (${result.word_count} words) -> ${result.output_path} (SRT: ${result.srt_path})`,
            },
          ],
          structuredContent: { view: "captions_result", result },
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  // 6. App-Only Tools (hidden from LLM; called by React Studio UI)
  registerAppTool(
    server,
    "app_studio_refresh",
    {
      title: "Refresh Studio snapshot",
      description: "Internal app-only tool to hydrate Studio UI state.",
      inputSchema: refreshSchema,
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const snapshot = await deps.buildSnapshot(args?.project);
      return {
        content: [{ type: "text", text: `Refreshed ${snapshot.project}` }],
        structuredContent: { snapshot, techniques: TECHNIQUES, voices: GEMINI_VOICES },
      };
    },
  );

  registerAppTool(
    server,
    "app_save_gemini_key",
    {
      title: "Save Gemini API key securely",
      description: "App-only key vault writer; verifies with Google and stores a local plaintext file (POSIX mode 0600).",
      inputSchema: keySchema,
      _meta: APP_ONLY_META,
    },
    async ({ api_key }) => {
      try {
        const saved = await saveGeminiApiKey(api_key, deps.store.dataDir);
        return {
          content: [{ type: "text", text: `Saved Gemini key ending in ${saved.ending}.` }],
          structuredContent: saved,
        };
      } catch (err) {
        return { content: [{ type: "text", text: safeError(err) }], isError: true };
      }
    },
  );

  registerAppTool(
    server,
    "app_issue_fullscreen_handoff",
    {
      title: "Issue one-time loopback fullscreen handoff URL",
      description: "Creates a 30-second single-use opaque handoff token for standalone browser fullscreen pop-out.",
      inputSchema: z.object({
        project: z.string().max(80).default("default"),
        tab: z.string().max(40).optional(),
      }),
      _meta: APP_ONLY_META,
    },
    async ({ project, tab }) => {
      const handoff = deps.issueHandoff(project, tab);
      return {
        content: [{ type: "text", text: handoff.url }],
        structuredContent: { url: handoff.url, expires_in_s: handoff.expires_in_s },
      };
    },
  );

  registerAppTool(
    server,
    "app_save_edl",
    {
      title: "Persist Timeline EDL",
      description: "Eagerly persists NLE timeline edits from the Studio UI to SQLite.",
      inputSchema: edlSchema,
      _meta: APP_ONLY_META,
    },
    async ({ edl }) => {
      const saved = deps.store.saveTimelineEdl(edl as TimelineEdl);
      return {
        content: [{ type: "text", text: `Saved EDL for ${saved.project}` }],
        structuredContent: { edl: saved },
      };
    },
  );

  return server;
}
