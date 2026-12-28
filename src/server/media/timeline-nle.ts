import { execFile } from "node:child_process";
import { localInput, projectDir, publishMedia, withRenderer } from "./files.js";
import { edlSchema } from "../schemas.js";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AudioCurvePoint, TimelineEdl } from "../../shared/types.js";
import { DEFAULT_OUTPUT_DIR } from "../db/store.js";
import { probeVideo } from "./smart-reframe.js";

const execFileAsync = promisify(execFile);
const FFMPEG = process.env.G_FLOW_FFMPEG ?? "ffmpeg";
const WHISPER = process.env.G_FLOW_WHISPER ?? "whisper-cli";

export async function checkLocalMediaTools(): Promise<{
  ffmpeg_available: boolean;
  whisper_available: boolean;
}> {
  const [ff, wh] = await Promise.all([
    execFileAsync(FFMPEG, ["-version"], { timeout: 1500 }).then(() => true).catch(() => false),
    execFileAsync(WHISPER, ["--help"], { timeout: 1500 }).then(() => true).catch(() => false),
  ]);
  return { ffmpeg_available: ff, whisper_available: wh };
}

function buildMusicCurveExpression(curve: AudioCurvePoint[], baseVolume: number): string {
  const pts = [...curve]
    .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.volume))
    .sort((a, b) => a.at - b.at);
  if (pts.length === 0) return baseVolume.toFixed(3);
  if (pts.length === 1) return (baseVolume * pts[0].volume).toFixed(3);

  const capped = pts.slice(0, 32);
  let expr = (baseVolume * capped[capped.length - 1].volume).toFixed(3);
  for (let i = capped.length - 2; i >= 0; i--) {
    const t0 = capped[i].at;
    const t1 = Math.max(t0 + 0.01, capped[i + 1].at);
    const v0 = baseVolume * capped[i].volume;
    const v1 = baseVolume * capped[i + 1].volume;
    const seg =
      Math.abs(v0 - v1) < 0.001
        ? v0.toFixed(3)
        : `(${v0.toFixed(3)}+(${(v1 - v0).toFixed(3)})*(t-${t0.toFixed(2)})/${(t1 - t0).toFixed(2)})`;
    expr = `if(lt(t,${t1.toFixed(2)}),${seg},${expr})`;
  }
  return expr;
}

export async function renderTimelineEdl(edl: TimelineEdl): Promise<{
  output_path: string;
  duration: number;
  clip_count: number;
  voice_count: number;
}> {
  return withRenderer(() => render(edlSchema.parse({ edl }).edl));
}

async function render(edl: TimelineEdl) {
  if (!edl.clips.length) {
    throw new Error("Timeline EDL has no clips to render. Add at least one clip first.");
  }
  const outDir = projectDir(DEFAULT_OUTPUT_DIR, edl.project);
  const outputPath = join(
    outDir,
    edl.output_name.endsWith(".mp4") ? edl.output_name : `${edl.output_name}.mp4`,
  );

  const inputs: string[] = [];
  const filters: string[] = [];
  const concatLabels: string[] = [];

  for (let i = 0; i < edl.clips.length; i++) {
    const clip = edl.clips[i];
    const source = localInput(clip.file);
    const meta = await probeVideo(source);
    inputs.push("-protocol_whitelist", "file", "-i", source);

    const start = Math.max(0, clip.start_trim || 0);
    const end = Math.min(clip.end_trim ?? meta.duration, meta.duration);
    const dur = end - start;
    if (dur < 1 / edl.fps) throw new Error(`Invalid trim range on clip ${i + 1}.`);

    const vChain = [
      `[${i}:v]trim=start=${start.toFixed(3)}:end=${end.toFixed(3)},setpts=PTS-STARTPTS`,
      `scale=${edl.width}:${edl.height}:force_original_aspect_ratio=decrease`,
      `pad=${edl.width}:${edl.height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${edl.fps}`,
    ];
    if (clip.soften_in && clip.soften_in > 0) {
      vChain.push(`gblur=sigma=0.6:enable='lt(t,${clip.soften_in.toFixed(2)})'`);
    }
    if (clip.fade_in && clip.fade_in > 0) {
      vChain.push(`fade=t=in:st=0:d=${clip.fade_in.toFixed(2)}`);
    }
    if (clip.fade_out && clip.fade_out > 0 && dur > clip.fade_out) {
      vChain.push(`fade=t=out:st=${(dur - clip.fade_out).toFixed(2)}:d=${clip.fade_out.toFixed(2)}`);
    }
    filters.push(`${vChain.join(",")}[v${i}]`);

    if (meta.has_audio) {
      const microFade = dur > 0.06
        ? `,afade=t=in:st=0:d=0.015,afade=t=out:st=${(dur - 0.015).toFixed(3)}:d=0.015`
        : "";
      filters.push(
        `[${i}:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS,volume=${(clip.volume ?? 1).toFixed(3)}${microFade},aresample=48000,aformat=channel_layouts=stereo[a${i}]`,
      );
    } else {
      filters.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${dur.toFixed(3)}[a${i}]`,
      );
    }
    concatLabels.push(`[v${i}][a${i}]`);
  }

  const n = edl.clips.length;
  filters.push(`${concatLabels.join("")}concat=n=${n}:v=1:a=1[vcat][acat]`);

  let nextInputIdx = n;
  let dialogueLabel = "[acat]";

  if (edl.voice_lines.length > 0) {
    const voiceLabels: string[] = [];
    for (let v = 0; v < edl.voice_lines.length; v++) {
      const vl = edl.voice_lines[v];
      const vSource = localInput(vl.file);
      const idx = nextInputIdx++;
      inputs.push("-protocol_whitelist", "file", "-i", vSource);
      const delayMs = Math.max(0, Math.round((vl.at ?? 0) * 1000));
      const trimParts: string[] = [];
      if (vl.from !== undefined && vl.from > 0) trimParts.push(`start=${vl.from.toFixed(3)}`);
      if (vl.to !== undefined && vl.to > (vl.from ?? 0)) trimParts.push(`end=${vl.to.toFixed(3)}`);
      const trimFilter = trimParts.length ? `atrim=${trimParts.join(":")},asetpts=PTS-STARTPTS,` : "";
      filters.push(
        `[${idx}:a]${trimFilter}volume=${(vl.volume ?? 1).toFixed(3)},aresample=48000,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs}[vl${v}]`,
      );
      voiceLabels.push(`[vl${v}]`);
    }
    filters.push(
      `[acat]${voiceLabels.join("")}amix=inputs=${1 + voiceLabels.length}:duration=first:normalize=0:dropout_transition=0[dialogue]`,
    );
    dialogueLabel = "[dialogue]";
  }

  let finalAudio = dialogueLabel;
  if (edl.music_file) {
    const musicIdx = nextInputIdx++;
    inputs.push("-stream_loop", "-1", "-protocol_whitelist", "file", "-i", localInput(edl.music_file));
    const volExpr = buildMusicCurveExpression(edl.music_curve ?? [], edl.music_volume ?? 0.25);
    const volFilter = edl.music_curve?.length > 1
      ? `volume='${volExpr}':eval=frame`
      : `volume=${volExpr}`;
    filters.push(
      `[${musicIdx}:a]${volFilter},aresample=48000,aformat=channel_layouts=stereo[mus]`,
    );
    if (edl.duck_music) {
      filters.push(`${dialogueLabel}asplit=2[side][main]`);
      filters.push(
        `[mus][side]sidechaincompress=threshold=0.05:ratio=6:attack=40:release=350[mus_duck]`,
      );
      filters.push(`[main][mus_duck]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[amix]`);
    } else {
      filters.push(`${dialogueLabel}[mus]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[amix]`);
    }
    finalAudio = "[amix]";
  }

  const targetLufs = Math.max(-24, Math.min(-10, edl.loudness_lufs ?? -14));
  // Some FFmpeg builds return non-finite samples for short, fully silent tracks.
  filters.push(`${finalAudio}loudnorm=I=${targetLufs}:TP=-1.5:LRA=11,aresample=48000,aeval='if(isnan(val(ch))+isinf(val(ch)),0,val(ch))':c=same[aout]`);

  let duration = 0;
  const savedPath = await publishMedia(outputPath, async temporary => {
    await execFileAsync(
      FFMPEG,
      [
        "-v", "error", "-nostdin", "-n",
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        "[vcat]",
        "-map",
        "[aout]",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        temporary,
      ],
      { maxBuffer: 1 << 23, timeout: 1_800_000 },
    );
    duration = (await probeVideo(temporary)).duration;
  });

  return {
    output_path: savedPath,
    duration,
    clip_count: edl.clips.length,
    voice_count: edl.voice_lines.length,
  };
}
