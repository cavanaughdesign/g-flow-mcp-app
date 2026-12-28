import { execFile } from "node:child_process";
import { localInput, publishMedia, withRenderer } from "./files.js";
import { basename, dirname, extname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const FFMPEG = process.env.G_FLOW_FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.G_FLOW_FFPROBE ?? "ffprobe";

export type ReframeMode = "subject_track" | "blurred_backdrop" | "center_crop";

export interface ReframeOptions {
  input: string;
  output?: string;
  mode: ReframeMode;
  width?: number;
  height?: number;
  blur_sigma?: number;
  focus_bias_x?: number; // 0.0 (left) to 1.0 (right), default 0.5
}

export interface ReframeResult {
  output_path: string;
  mode: ReframeMode;
  width: number;
  height: number;
  duration: number;
  keyframes_x?: { t: number; x_ratio: number }[];
}

export async function probeVideo(file: string): Promise<{
  width: number;
  height: number;
  duration: number;
  has_audio: boolean;
}> {
  file = localInput(file);
  const { stdout } = await execFileAsync(FFPROBE, [
    "-v",
    "error",
    "-protocol_whitelist", "file",
    "-show_entries",
    "stream=codec_type,width,height:format=duration",
    "-of",
    "json",
    file,
  ], { timeout: 15_000 });
  const data = JSON.parse(stdout) as {
    streams?: { codec_type?: string; width?: number; height?: number }[];
    format?: { duration?: string };
  };
  const v = data.streams?.find((s) => s.codec_type === "video");
  const duration = Number(data.format?.duration);
  if (!v?.width || !v.height || !Number.isFinite(duration) || duration <= 0)
    throw new Error("Expected a video with a finite duration.");
  const hasAudio = Boolean(data.streams?.some((s) => s.codec_type === "audio"));
  return {
    width: v.width,
    height: v.height,
    duration,
    has_audio: hasAudio,
  };
}

/**
 * Local saliency-based horizontal subject tracking.
 * Samples low-res grayscale frames at 1 fps, computes horizontal Sobel edge energy
 * center-of-mass per frame, and applies critically damped smoothing for cinema-grade panning.
 */
async function trackSubjectX(
  file: string,
  duration: number,
  fallbackBias = 0.5,
): Promise<{ t: number; x_ratio: number }[]> {
  const sampleW = 160;
  const sampleH = 90;
  const maxSeconds = Math.max(1, Math.min(180, Math.ceil(duration || 1)));
  const { stdout } = await execFileAsync(
    FFMPEG,
    [
      "-v",
      "error",
      "-protocol_whitelist", "file", "-i",
      file,
      "-vf",
      `fps=1,scale=${sampleW}:${sampleH},format=gray`,
      "-frames:v", String(maxSeconds),
      "-f",
      "rawvideo",
      "-",
    ],
    { timeout: 120_000, encoding: "buffer", maxBuffer: sampleW * sampleH * (maxSeconds + 5) },
  );

  const buf = stdout as unknown as Buffer;
  const frameSize = sampleW * sampleH;
  const count = Math.floor(buf.length / frameSize);
  if (count === 0) return [{ t: 0, x_ratio: fallbackBias }];

  const rawCenters: number[] = [];
  for (let f = 0; f < count; f++) {
    const offset = f * frameSize;
    let weightedX = 0;
    let totalEnergy = 0;
    // Focus slightly higher than center (upper-middle band where faces/subjects live)
    const yStart = Math.floor(sampleH * 0.12);
    const yEnd = Math.floor(sampleH * 0.82);
    for (let y = yStart; y < yEnd; y++) {
      for (let x = 2; x < sampleW - 2; x++) {
        const i = offset + y * sampleW + x;
        const gx = Math.abs(buf[i + 1] - buf[i - 1]);
        const gy = Math.abs(buf[i + sampleW] - buf[i - sampleW]);
        const energy = gx + gy;
        if (energy > 18) {
          weightedX += (x / sampleW) * energy;
          totalEnergy += energy;
        }
      }
    }
    const center = totalEnergy > 0 ? weightedX / totalEnergy : fallbackBias;
    rawCenters.push(Math.max(0.15, Math.min(0.85, center)));
  }

  // Smooth with exponential moving average (alpha = 0.35) to prevent jerky camera whips
  const smoothed: { t: number; x_ratio: number }[] = [];
  let prev = rawCenters[0];
  for (let i = 0; i < rawCenters.length; i++) {
    prev = prev * 0.65 + rawCenters[i] * 0.35;
    smoothed.push({ t: i, x_ratio: Number(prev.toFixed(4)) });
  }
  return smoothed;
}

function buildCropXExpression(
  keyframes: { t: number; x_ratio: number }[],
  srcW: number,
  cropW: number,
): string {
  const maxOffset = Math.max(0, srcW - cropW);
  const toOffset = (ratio: number) =>
    Math.round(Math.max(0, Math.min(maxOffset, ratio * srcW - cropW / 2)));

  if (keyframes.length <= 1) {
    return String(toOffset(keyframes[0]?.x_ratio ?? 0.5));
  }
  // Piecewise-linear FFmpeg expression across sampled seconds (capped at 45 segments for expression length)
  const stride = Math.max(1, Math.ceil(keyframes.length / 45));
  const pts = keyframes.filter((_, idx) => idx % stride === 0);
  if (pts[pts.length - 1] !== keyframes[keyframes.length - 1]) {
    pts.push(keyframes[keyframes.length - 1]);
  }

  let expr = String(toOffset(pts[pts.length - 1].x_ratio));
  for (let i = pts.length - 2; i >= 0; i--) {
    const t0 = pts[i].t;
    const t1 = Math.max(t0 + 0.01, pts[i + 1].t);
    const x0 = toOffset(pts[i].x_ratio);
    const x1 = toOffset(pts[i + 1].x_ratio);
    const seg =
      x0 === x1
        ? String(x0)
        : `(${x0}+(${x1 - x0})*(t-${t0})/${(t1 - t0).toFixed(2)})`;
    expr = `if(lt(t,${t1}),${seg},${expr})`;
  }
  return expr;
}

export async function reframeToVertical(opts: ReframeOptions): Promise<ReframeResult> {
  return withRenderer(() => reframe({ ...opts, input: localInput(opts.input) }));
}

async function reframe(opts: ReframeOptions): Promise<ReframeResult> {
  const meta = await probeVideo(opts.input);
  const outW = opts.width ?? 1080;
  const outH = opts.height ?? 1920;
  const ext = extname(opts.input) || ".mp4";
  const outputPath =
    opts.output ??
    join(dirname(opts.input), `${basename(opts.input, ext)}-9x16-${opts.mode}.mp4`);
  if (!/\.mp4$/i.test(outputPath)) throw new Error("Expected an MP4 output path.");

  let filterComplex: string;
  let keyframes: { t: number; x_ratio: number }[] | undefined;

  if (opts.mode === "blurred_backdrop") {
    const sigma = opts.blur_sigma ?? 28;
    filterComplex = [
      `[0:v]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},gblur=sigma=${sigma},eq=brightness=-0.12[bg]`,
      `[0:v]scale=${outW}:-2:force_original_aspect_ratio=decrease[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[vout]`,
    ].join(";");
  } else if (opts.mode === "center_crop") {
    const bias = Math.max(0, Math.min(1, opts.focus_bias_x ?? 0.5));
    const cropW = Math.min(meta.width, Math.round((meta.height * outW) / outH));
    const offsetX = Math.round(Math.max(0, Math.min(meta.width - cropW, bias * meta.width - cropW / 2)));
    filterComplex = `[0:v]crop=${cropW}:${meta.height}:${offsetX}:0,scale=${outW}:${outH}:flags=lanczos,setsar=1[vout]`;
  } else {
    keyframes = await trackSubjectX(opts.input, meta.duration, opts.focus_bias_x ?? 0.5);
    const cropW = Math.min(meta.width, Math.round((meta.height * outW) / outH));
    const xExpr = buildCropXExpression(keyframes, meta.width, cropW);
    filterComplex = `[0:v]crop=${cropW}:${meta.height}:'${xExpr}':0,scale=${outW}:${outH}:flags=lanczos,setsar=1[vout]`;
  }

  const args = [
    "-v", "error", "-nostdin", "-n", "-protocol_whitelist", "file",
    "-i",
    opts.input,
    "-filter_complex",
    filterComplex,
    "-map",
    "[vout]",
    ...(meta.has_audio ? ["-map", "0:a?", "-c:a", "aac", "-b:a", "192k"] : []),
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
  ];
  const savedPath = await publishMedia(outputPath, async temporary => {
    await execFileAsync(FFMPEG, [...args, temporary], { maxBuffer: 1 << 23, timeout: 1_800_000 });
    await probeVideo(temporary);
  });

  return {
    output_path: savedPath,
    mode: opts.mode,
    width: outW,
    height: outH,
    duration: meta.duration,
    keyframes_x: keyframes,
  };
}
