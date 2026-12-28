export type ExecutionEngine = "flow-cdp" | "gemini-cloud";

export type JobStatus =
  | "queued"
  | "running"
  | "awaiting_confirmation"
  | "awaiting_user_browser_action"
  | "done"
  | "failed"
  | "cancelled";

export type JobKind =
  | "generate"
  | "agent_batch"
  | "edit"
  | "continue"
  | "reframe"
  | "assemble"
  | "captions"
  | "narrate";

export interface SceneSpec {
  id: string;
  index: number;
  prompt: string;
  type: "video" | "image";
  engine: ExecutionEngine;
  model?: string;
  aspect_ratio?: "16:9" | "9:16" | "1:1" | "4:3" | "3:4";
  duration?: number;
  resolution?: "360p" | "720p" | "1080p" | "4k";
  max_credits: number;
  variants?: number;
  first_frame?: string;
  first_frame_at?: number;
  last_frame?: string;
  reference_images?: string[];
  technique?: string;
  outfit?: string;
  character_names?: string[];
  thinking_level?: "low" | "medium" | "high";
  chain_previous?: boolean;
  reference_previous?: boolean;
  on_screen_text?: boolean;
}

export interface JobRecord {
  id: string;
  project: string;
  kind: JobKind;
  engine: ExecutionEngine;
  status: JobStatus;
  progress: number;
  estimated_credits: number;
  actual_credits: number;
  idempotency_key?: string;
  confirmation_digest?: string;
  payload: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: string;
  note?: string;
  created_at: string;
  updated_at: string;
}

export interface CastCharacter {
  id: string;
  name: string;
  look: string;
  personality?: string;
  voice?: string;
  portrait_path?: string;
  projects_synced: string[];
  created_at: string;
  updated_at: string;
}

export interface TimelineClip {
  id: string;
  label: string;
  file: string;
  start_trim: number;
  end_trim?: number;
  duration: number;
  volume: number;
  fade_in?: number;
  fade_out?: number;
  soften_in?: number;
  j_cut_lead?: number;
  l_cut_trail?: number;
}

export interface AudioCurvePoint {
  at: number;
  volume: number;
}

export interface VoiceLineClip {
  id: string;
  label: string;
  file: string;
  at: number;
  from?: number;
  to?: number;
  volume: number;
}

export interface TimelineEdl {
  project: string;
  output_name: string;
  fps: number;
  width: number;
  height: number;
  loudness_lufs: number;
  duck_music: boolean;
  music_file?: string;
  music_volume: number;
  music_curve: AudioCurvePoint[];
  clips: TimelineClip[];
  voice_lines: VoiceLineClip[];
  updated_at: string;
}

export interface CreditLedgerEntry {
  id: string;
  project: string;
  job_id: string;
  engine: ExecutionEngine;
  model: string;
  credits: number;
  note: string;
  created_at: string;
}

export interface StudioSnapshot {
  project: string;
  projects: string[];
  session: {
    cdp_connected: boolean;
    signed_in: boolean;
    plan?: string;
    credits_left?: number;
    gemini_api_configured: boolean;
    gemini_key_ending?: string;
    ffmpeg_available: boolean;
    whisper_available: boolean;
    standalone_url: string;
  };
  jobs: JobRecord[];
  cast: CastCharacter[];
  edl: TimelineEdl;
  ledger_summary: {
    total_credits_spent: number;
    recent: CreditLedgerEntry[];
  };
}
