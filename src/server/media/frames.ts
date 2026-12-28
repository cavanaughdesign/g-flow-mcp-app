import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { localInput, projectDir, publishMedia } from "./files.js";
import { DEFAULT_OUTPUT_DIR } from "../db/store.js";

const execFileAsync = promisify(execFile);
const FFMPEG = process.env.G_FLOW_FFMPEG ?? "ffmpeg";

/**
 * Extracts a single PNG frame from a local MP4 video:
 * - mode "first": opening frame (0.0s)
 * - mode "last": final frame (-sseof -0.15)
 * - mode "at": exact timestamp in seconds
 */
export async function extractVideoFrame(
  project: string,
  videoPath: string,
  position: { mode: "first" | "last" } | { mode: "at"; seconds: number },
): Promise<string> {
  const source = localInput(videoPath);
  const outDir = projectDir(DEFAULT_OUTPUT_DIR, project);
  const outPath = join(outDir, `frame-${randomUUID().slice(0, 8)}.png`);

  const seekArgs =
    position.mode === "at"
      ? ["-ss", position.seconds.toFixed(3)]
      : position.mode === "first"
        ? ["-ss", "0"]
        : ["-sseof", "-0.15"];

  return publishMedia(outPath, (temp) =>
    execFileAsync(
      FFMPEG,
      [
        "-v",
        "error",
        "-nostdin",
        "-n",
        "-protocol_whitelist",
        "file",
        ...seekArgs,
        "-i",
        source,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        temp,
      ],
      { timeout: 30_000 },
    ),
  );
}
