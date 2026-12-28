import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { isSafeName, projectDir } from "../src/server/media/files.js";

it("rejects paths outside project output, including a directory link", () => {
  for (const name of [".", "..", "../clip", "x\\clip", "NUL", "a:b", "a."]) expect(isSafeName(name)).toBe(false);
  const root = mkdtempSync(join(tmpdir(), "gflow-link-"));
  try {
    const dir = join(root, "output");
    mkdirSync(dir);
    symlinkSync(root, join(dir, "alias"), "junction");
    expect(() => projectDir(dir, "alias")).toThrow("escapes");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const ffmpeg = process.env.G_FLOW_FFMPEG ?? "ffmpeg";
const installed = [ffmpeg, process.env.G_FLOW_FFPROBE ?? "ffprobe"].every(bin =>
  spawnSync(bin, ["-version"], { timeout: 3000 }).status === 0);

it.skipIf(!installed)("renders silence with ducking, preserves existing exports and verifies all three vertical modes", async () => {
  const root = mkdtempSync(join(tmpdir(), "gflow-media-"));
  vi.stubEnv("G_FLOW_OUTPUT_DIR", root);
  try {
    const { renderTimelineEdl } = await import("../src/server/media/timeline-nle.js");
    const { probeVideo, reframeToVertical } = await import("../src/server/media/smart-reframe.js");
    const file = join(root, "source.mp4");
    const silence = join(root, "silence.wav");
    const fixture = (...args: string[]) => execFileSync(ffmpeg, ["-v", "error", "-nostdin", "-f", "lavfi", ...args], { timeout: 12000 });
    fixture("-i", "testsrc2=size=320x180:rate=12", "-t", "2", "-c:v", "libx264", file);
    fixture("-i", "anullsrc=r=48000:cl=stereo", "-t", "1", silence);
    const edl = {
      project: "test", output_name: "out.mp4", width: 640, height: 360, fps: 24,
      duck_music: true, loudness_lufs: -16, music_volume: 0.2, music_curve: [], music_file: silence,
      clips: [{ file, id: "one", label: "clip", duration: 2, start_trim: 0.3, end_trim: 1.8, volume: 1 }],
      voice_lines: [], updated_at: new Date().toISOString(),
    };
    const first = await renderTimelineEdl(edl);
    expect(first.duration).toBeCloseTo(1.5, 1);
    const previous = readFileSync(first.output_path);
    const second = await renderTimelineEdl({ ...edl, duck_music: false });
    expect(second.output_path).not.toBe(first.output_path);
    expect(readFileSync(first.output_path).equals(previous)).toBe(true);
    await expect(renderTimelineEdl({ ...edl, output_name: "../movie" })).rejects.toThrow();
    for (const mode of ["center_crop", "blurred_backdrop", "subject_track"] as const) {
      const result = await reframeToVertical({ mode, input: first.output_path, width: 360, height: 640 });
      expect(await probeVideo(result.output_path)).toMatchObject({ width: 360, height: 640, has_audio: true });
    }
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}, 90000);

it.skipIf(!installed)("renders timed voice_lines, music_curve, soften_in, frame extraction, and SRT captions", async () => {
  const root = mkdtempSync(join(tmpdir(), "gflow-media-v11-"));
  vi.stubEnv("G_FLOW_OUTPUT_DIR", root);
  try {
    const { renderTimelineEdl } = await import("../src/server/media/timeline-nle.js");
    const { extractVideoFrame } = await import("../src/server/media/frames.js");
    const { generateCaptions } = await import("../src/server/media/captions.js");
    const file = join(root, "source.mp4");
    const silence = join(root, "silence.wav");
    const fixture = (...args: string[]) => execFileSync(ffmpeg, ["-v", "error", "-nostdin", "-f", "lavfi", ...args], { timeout: 12000 });
    fixture("-i", "testsrc2=size=320x180:rate=12", "-t", "2", "-c:v", "libx264", file);
    fixture("-i", "anullsrc=r=48000:cl=stereo", "-t", "1", silence);

    const framePng = await extractVideoFrame("test", file, { mode: "last" });
    expect(framePng.endsWith(".png")).toBe(true);

    const voiced = await renderTimelineEdl({
      project: "test",
      output_name: "voiced.mp4",
      width: 640,
      height: 360,
      fps: 24,
      duck_music: true,
      loudness_lufs: -16,
      music_volume: 0.2,
      music_file: silence,
      music_curve: [{ at: 0, volume: 1 }, { at: 1.5, volume: 0.3 }],
      clips: [{ file, id: "one", label: "clip", duration: 2, start_trim: 0.3, end_trim: 1.8, volume: 1, soften_in: 0.25 }],
      voice_lines: [{ id: "v1", label: "VO", file: silence, at: 0.2, volume: 1 }],
      updated_at: new Date().toISOString(),
    });
    expect(voiced.voice_count).toBe(1);
    expect(voiced.duration).toBeCloseTo(1.5, 1);

    const capRes = await generateCaptions({
      input: voiced.output_path,
      text: "Testing G-Flow short form captions",
      style: "srt_only",
    }, root);
    expect(capRes.cue_count).toBeGreaterThan(0);
    expect(readFileSync(capRes.srt_path, "utf8")).toContain("Testing G-Flow");
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
}, 90000);
