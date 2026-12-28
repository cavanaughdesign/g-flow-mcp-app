import * as z from "zod/v4";
import { isSafeName } from "./media/files.js";

const projectName = z.string().trim().min(1).max(80).refine(isSafeName, "Invalid project name.");
const sceneInputSchema = z.object({
  prompt: z.string().trim().min(1).max(2500).describe("Full English prompt for one continuous shot."),
  type: z.enum(["video", "image"]).default("video"),
  engine: z
    .enum(["flow-cdp", "gemini-cloud"])
    .default("flow-cdp")
    .describe("flow-cdp uses Google Flow subscription credits; gemini-cloud uses direct Gemini API."),
  model: z.string().trim().min(1).max(100).optional(),
  aspect_ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
  duration: z.number().int().min(3).max(15).optional(),
  resolution: z.enum(["360p", "720p", "1080p", "4k"]).optional(),
  max_credits: z.number().int().min(0).max(500).optional(),
  variants: z.number().int().min(1).max(4).optional(),
  first_frame: z.string().max(1000).optional(),
  first_frame_at: z.number().min(0).max(3600).optional(),
  last_frame: z.string().max(1000).optional(),
  reference_images: z.array(z.string().max(1000)).max(6).optional(),
  technique: z.string().max(80).optional(),
  outfit: z.string().max(300).optional(),
  character_names: z.array(z.string().trim().min(1).max(80)).max(4).optional(),
  thinking_level: z.enum(["low", "medium", "high"]).optional(),
  chain_previous: z.boolean().optional(),
  reference_previous: z.boolean().optional(),
  on_screen_text: z.boolean().optional(),
});

export const generateSchema = z.object({
  project: projectName.default("default"),
  scenes: z.array(sceneInputSchema).min(1).max(20),
  auto_approve_credits: z.number().int().min(0).max(500).default(0),
  confirmation_digest: z
    .string()
    .max(64)
    .optional()
    .describe("Confirmation digest returned from a previous preview call."),
  idempotency_key: z.string().trim().min(1).max(100).optional(),
});

export const castSchema = z.object({
  name: z.string().trim().min(1).max(80),
  look: z.string().trim().min(5).max(1500),
  personality: z.string().max(400).optional(),
  voice: z.string().max(80).optional(),
  portrait_path: z.string().max(1000).optional(),
  project: projectName.optional(),
});

export const reframeSchema = z.object({
  input: z.string().min(1).max(1000).describe("Absolute path to the 16:9 source video"),
  mode: z.enum(["subject_track", "blurred_backdrop", "center_crop"]).default("subject_track"),
  output: z.string().max(1000).optional(),
  width: z.number().int().min(360).max(2160).multipleOf(2).default(1080),
  height: z.number().int().min(640).max(3840).multipleOf(2).default(1920),
  blur_sigma: z.number().min(5).max(80).default(28),
  focus_bias_x: z.number().min(0).max(1).default(0.5),
});

export const timelineSchema = z.object({
  project: projectName.default("default"),
});

export const refreshSchema = z.object({ project: projectName.optional() });

export const keySchema = z.object({ api_key: z.string().min(20).max(512) });

export const edlSchema = z.object({
  edl: z.object({
    project: projectName,
    output_name: z.string().trim().min(1).max(160).refine(isSafeName, "Expected a filename without directories."),
    fps: z.number().int().min(12).max(60),
    width: z.number().int().min(360).max(3840).multipleOf(2),
    height: z.number().int().min(360).max(3840).multipleOf(2),
    loudness_lufs: z.number().min(-24).max(-10),
    duck_music: z.boolean(),
    music_file: z.string().max(1000).optional(),
    music_volume: z.number().min(0).max(2),
    music_curve: z.array(z.object({ at: z.number().min(0), volume: z.number().min(0).max(2) })).max(100),
    clips: z.array(
      z.object({
        id: z.string().max(120),
        label: z.string().max(300),
        file: z.string().trim().min(1).max(1000),
        start_trim: z.number().min(0),
        end_trim: z.number().min(0).optional(),
        duration: z.number().min(0),
        volume: z.number().min(0).max(2),
        fade_in: z.number().min(0).max(10).optional(),
        fade_out: z.number().min(0).max(10).optional(),
        soften_in: z.number().min(0).max(3).optional(),
      }),
    ).max(100),
    voice_lines: z.array(
      z.object({
        id: z.string().max(120),
        label: z.string().max(300),
        file: z.string().trim().min(1).max(1000),
        at: z.number().min(0),
        from: z.number().min(0).optional(),
        to: z.number().min(0).optional(),
        volume: z.number().min(0).max(2),
      }),
    ).max(100),
    updated_at: z.string(),
  }),
});

export const editVideoSchema = z.object({
  project: projectName.default("default"),
  task: z.enum(["edit", "extend"]).default("edit"),
  prompt: z.string().trim().min(2).max(2500),
  source_video: z.string().max(1000).optional().describe("Absolute path to a local MP4 clip (<=15s)."),
  previous_interaction_id: z.string().max(200).optional().describe("Previous Omni interaction ID for zero-upload multi-turn editing/extension."),
  reference_images: z.array(z.string().max(1000)).max(6).optional(),
  duration: z.number().int().min(3).max(10).optional().describe("Extension duration in seconds (3-10s)."),
  aspect_ratio: z.enum(["16:9", "9:16"]).optional(),
  resolution: z.enum(["360p", "720p", "1080p", "4k"]).optional(),
});

export const scoreMusicSchema = z.object({
  project: projectName.default("default"),
  prompt: z.string().trim().min(3).max(1500),
  mode: z.enum(["clip_30s", "full_song"]).default("clip_30s"),
  reference_image: z.string().max(1000).optional(),
  format: z.enum(["mp3", "wav"]).default("mp3"),
  attach_to_edl: z.boolean().default(false),
  music_volume: z.number().min(0).max(2).optional(),
});

export const downloadAssetSchema = z.object({
  project: projectName.default("default"),
  asset: z.string().trim().min(1).max(300).describe("Asset media ID or exact tile title from flow_assets."),
  quality: z.enum(["original", "upscaled"]).default("original"),
});

export const captionsSchema = z.object({
  input: z.string().min(1).max(1000).describe("Absolute path to source MP4 video."),
  output: z.string().max(1000).optional(),
  text: z.string().max(12000).optional().describe("Optional corrected transcript text to align against detected audio."),
  language: z.string().max(20).default("en"),
  style: z.enum(["bold_pop", "highlight_box", "clean_cinema", "lower_band", "srt_only"]).default("bold_pop"),
  letters: z.enum(["as_said", "capitals", "lowercase"]).default("capitals"),
  position: z.enum(["bottom", "middle", "top"]).default("bottom"),
  accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#B8E62E"),
  size_pct: z.number().int().min(50).max(180).default(100),
  engine: z.enum(["auto", "whisper", "gemini"]).default("auto"),
});
