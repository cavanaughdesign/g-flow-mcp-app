import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { GoogleGenAI } from "@google/genai";
import { localInput, publishMedia, withRenderer } from "./files.js";
import { probeVideo } from "./smart-reframe.js";
import { DEFAULT_DATA_DIR } from "../db/store.js";
import { getGeminiApiKey } from "../engines/gemini-cloud/client.js";

const execFileAsync = promisify(execFile);
const FFMPEG = process.env.G_FLOW_FFMPEG ?? "ffmpeg";
const WHISPER = process.env.G_FLOW_WHISPER ?? "whisper-cli";

export type CaptionStyle = "bold_pop" | "highlight_box" | "clean_cinema" | "lower_band" | "srt_only";
export type CaptionLetters = "as_said" | "capitals" | "lowercase";
export type CaptionPosition = "bottom" | "middle" | "top";

export interface CaptionCue {
  start: number;
  end: number;
  words: { text: string; start: number; end: number }[];
}

export interface CaptionOptions {
  input: string;
  output?: string;
  text?: string;
  language?: string;
  style?: CaptionStyle;
  letters?: CaptionLetters;
  position?: CaptionPosition;
  accent_color?: string;
  size_pct?: number;
  engine?: "auto" | "whisper" | "gemini";
}

export interface CaptionResult {
  output_path: string;
  srt_path: string;
  cue_count: number;
  word_count: number;
  duration: number;
  transcript: string;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function buildSrt(cues: CaptionCue[]): string {
  return cues
    .map((cue, idx) => {
      const line = cue.words.map((w) => w.text).join(" ");
      return `${idx + 1}\n${formatSrtTime(cue.start)} --> ${formatSrtTime(cue.end)}\n${line}\n`;
    })
    .join("\n");
}

function groupWordsIntoCues(words: { text: string; start: number; end: number }[], maxWords = 4): CaptionCue[] {
  const cues: CaptionCue[] = [];
  let bucket: { text: string; start: number; end: number }[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    bucket.push(w);
    const endsSentence = /[.!?,;:]$/.test(w.text);
    const nextGap = i + 1 < words.length ? words[i + 1].start - w.end : 0;
    if (bucket.length >= maxWords || endsSentence || nextGap > 0.45) {
      cues.push({
        start: Math.max(0, bucket[0].start - 0.12),
        end: Math.max(bucket[0].start + 0.2, bucket[bucket.length - 1].end),
        words: bucket,
      });
      bucket = [];
    }
  }
  if (bucket.length > 0) {
    cues.push({
      start: Math.max(0, bucket[0].start - 0.12),
      end: Math.max(bucket[0].start + 0.2, bucket[bucket.length - 1].end),
      words: bucket,
    });
  }
  return cues;
}

function alignCorrectedText(
  detected: { text: string; start: number; end: number }[],
  overrideText: string,
  totalDuration: number,
): { text: string; start: number; end: number }[] {
  const corrected = overrideText.trim().split(/\s+/).filter(Boolean);
  if (!corrected.length) return detected;
  if (!detected.length) {
    const step = totalDuration / corrected.length;
    return corrected.map((text, i) => ({
      text,
      start: Number((i * step).toFixed(3)),
      end: Number(((i + 0.9) * step).toFixed(3)),
    }));
  }
  if (corrected.length === detected.length) {
    return corrected.map((text, i) => ({ text, start: detected[i].start, end: detected[i].end }));
  }
  const spanStart = detected[0].start;
  const spanEnd = Math.max(spanStart + 0.3, detected[detected.length - 1].end);
  const step = (spanEnd - spanStart) / corrected.length;
  return corrected.map((text, i) => ({
    text,
    start: Number((spanStart + i * step).toFixed(3)),
    end: Number((spanStart + (i + 0.9) * step).toFixed(3)),
  }));
}

async function detectWords(
  wavPath: string,
  duration: number,
  language: string,
  engine: "auto" | "whisper" | "gemini",
  dataDir: string,
): Promise<{ text: string; start: number; end: number }[]> {
  const whisperModel =
    process.env.G_FLOW_WHISPER_MODEL ??
    join(dataDir === ":memory:" ? DEFAULT_DATA_DIR : dataDir, "models", "ggml-base.en.bin");

  const canWhisper =
    engine !== "gemini" &&
    existsSync(whisperModel) &&
    (await execFileAsync(WHISPER, ["--help"], { timeout: 1500 }).then(() => true).catch(() => false));

  if (canWhisper) {
    const outPrefix = wavPath + ".wh";
    await execFileAsync(
      WHISPER,
      ["-m", whisperModel, "-f", wavPath, "-l", language, "-ojf", "-of", outPrefix],
      { timeout: 120_000 },
    );
    const jsonPath = outPrefix + ".json";
    if (existsSync(jsonPath)) {
      const parsed = JSON.parse(readFileSync(jsonPath, "utf8")) as {
        transcription?: { tokens?: { text?: string; offsets?: { from?: number; to?: number } }[] }[];
      };
      const words: { text: string; start: number; end: number }[] = [];
      for (const seg of parsed.transcription ?? []) {
        for (const tok of seg.tokens ?? []) {
          const raw = tok.text ?? "";
          if (!raw || raw.startsWith("[_")) continue;
          const start = (tok.offsets?.from ?? 0) / 1000;
          const end = (tok.offsets?.to ?? 0) / 1000;
          if (/^\s/.test(raw) || words.length === 0) {
            const clean = raw.trim();
            if (clean) words.push({ text: clean, start, end });
          } else {
            words[words.length - 1].text += raw;
            words[words.length - 1].end = Math.max(words[words.length - 1].end, end);
          }
        }
      }
      if (words.length > 0) return words;
    }
  }

  const key = getGeminiApiKey(dataDir);
  if (engine !== "whisper" && key) {
    const ai = new GoogleGenAI({ apiKey: key, httpOptions: { timeout: 120_000, retryOptions: { attempts: 1 } } });
    const uploaded = await ai.files.upload({ file: wavPath, config: { mimeType: "audio/wav" } });
    if (uploaded.uri) {
      const res = await ai.models.generateContent({
        model: process.env.G_FLOW_TRANSCRIBE_MODEL ?? "gemini-4-hydrogen",
        contents: [
          { fileData: { fileUri: uploaded.uri, mimeType: "audio/wav" } },
          {
            text: `Transcribe the spoken audio in ${language}. Return strict JSON: {"words":[{"text":"word","start":0.1,"end":0.4}]}`,
          },
        ],
        config: { responseMimeType: "application/json" },
      });
      const parsed = JSON.parse(res.text ?? "{}") as { words?: { text: string; start: number; end: number }[] };
      if (Array.isArray(parsed.words) && parsed.words.length > 0) {
        return parsed.words.filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
      }
    }
  }

  throw new Error(
    "No speech transcription engine available. Provide `text` directly, configure a Gemini API key, or install whisper-cli + ggml-base.en.bin.",
  );
}

function findChrome(): string | undefined {
  if (process.env.G_FLOW_CHROME && existsSync(process.env.G_FLOW_CHROME)) return process.env.G_FLOW_CHROME;
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          join(process.env.LOCALAPPDATA ?? "", "Google\\Chrome\\Application\\chrome.exe"),
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return candidates.find((p) => p && existsSync(p));
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function generateCaptions(opts: CaptionOptions, dataDir = DEFAULT_DATA_DIR): Promise<CaptionResult> {
  return withRenderer(async () => {
    const source = localInput(opts.input);
    const meta = await probeVideo(source);
    const scratch = await mkdtemp(join(tmpdir(), "gflow-cap-"));

    try {
      let words: { text: string; start: number; end: number }[];
      if (meta.has_audio) {
        const wavPath = join(scratch, "audio.wav");
        await execFileAsync(
          FFMPEG,
          ["-v", "error", "-nostdin", "-protocol_whitelist", "file", "-i", source, "-vn", "-ac", "1", "-ar", "16000", wavPath],
          { timeout: 60_000 },
        );
        try {
          words = await detectWords(wavPath, meta.duration, opts.language ?? "en", opts.engine ?? "auto", dataDir);
        } catch (err) {
          if (!opts.text?.trim()) throw err;
          words = alignCorrectedText([], opts.text, meta.duration);
        }
        if (opts.text?.trim()) {
          words = alignCorrectedText(words, opts.text, meta.duration);
        }
      } else if (opts.text?.trim()) {
        words = alignCorrectedText([], opts.text, meta.duration);
      } else {
        throw new Error("Source video has no audio track and no `text` transcript was provided.");
      }

      const cues = groupWordsIntoCues(words);
      const ext = extname(source) || ".mp4";
      const stem = basename(source, ext);
      const outDir = dirname(source);
      const srtPath = await publishMedia(join(outDir, `${stem}.srt`), (temp) =>
        writeFile(temp, buildSrt(cues), "utf8"),
      );

      const transcript = words.map((w) => w.text).join(" ");
      const style = opts.style ?? "bold_pop";
      if (style === "srt_only") {
        return {
          output_path: srtPath,
          srt_path: srtPath,
          cue_count: cues.length,
          word_count: words.length,
          duration: meta.duration,
          transcript,
        };
      }

      const chrome = findChrome();
      if (!chrome) {
        throw new Error("Google Chrome is required to render burned-in caption overlays. Use style='srt_only' or install Chrome.");
      }

      const accent = opts.accent_color ?? "#B8E62E";
      const letters = opts.letters ?? "capitals";
      const position = opts.position ?? "bottom";
      const sizePct = opts.size_pct ?? 100;
      const fontSize = Math.round(Math.min(meta.width, meta.height) * 0.052 * (sizePct / 100));
      const posCss =
        position === "top" ? "top: 10%; bottom: auto;" : position === "middle" ? "top: 46%; bottom: auto;" : "bottom: 12%;";

      const browser = await chromium.launch({ executablePath: chrome, headless: true });
      const concatLines: string[] = ["ffconcat version 1.0"];
      try {
        const page = await browser.newPage({ viewport: { width: meta.width, height: meta.height } });
        const blankPath = join(scratch, "blank.png");
        await page.setContent(`<html><body style="margin:0;background:transparent;"></body></html>`);
        await page.screenshot({ path: blankPath, omitBackground: true });

        let cursor = 0;
        let frameIdx = 0;
        for (const cue of cues) {
          if (cue.start > cursor + 0.02) {
            concatLines.push(`file '${blankPath.replace(/\\/g, "/")}'`, `duration ${(cue.start - cursor).toFixed(3)}`);
          }
          const formattedWords = cue.words.map((w) => {
            let t = w.text;
            if (letters === "capitals") t = t.toUpperCase().replace(/[.,]+$/, "");
            else if (letters === "lowercase") t = t.toLowerCase().replace(/[.,]+$/, "");
            return escapeHtml(t);
          });
          const bodyHtml =
            style === "highlight_box"
              ? `<span style="background:${accent};color:#0b0f17;padding:0.15em 0.45em;border-radius:0.25em;">${formattedWords.join(" ")}</span>`
              : style === "lower_band"
                ? `<span style="background:rgba(11,15,23,0.82);color:#ffffff;padding:0.22em 0.55em;border-radius:0.25em;">${formattedWords.join(" ")}</span>`
                : style === "clean_cinema"
                  ? `<span style="color:#ffffff;text-shadow:0 2px 10px rgba(0,0,0,0.9);">${formattedWords.join(" ")}</span>`
                  : formattedWords
                      .map((w, wi) =>
                        wi === formattedWords.length - 1
                          ? `<span style="color:${accent};transform:scale(1.06);display:inline-block;margin:0 0.07em;">${w}</span>`
                          : `<span style="color:#ffffff;margin:0 0.07em;">${w}</span>`,
                      )
                      .join(" ");

          await page.setContent(`
            <html><body style="margin:0;width:${meta.width}px;height:${meta.height}px;background:transparent;position:relative;font-family:Arial Black,Impact,system-ui,sans-serif;">
              <div style="position:absolute;left:7%;right:7%;${posCss}text-align:center;font-size:${fontSize}px;font-weight:900;line-height:1.2;text-shadow:0 3px 12px rgba(0,0,0,0.88);text-wrap:balance;">
                ${bodyHtml}
              </div>
            </body></html>
          `);
          const pngPath = join(scratch, `cue-${frameIdx++}.png`);
          await page.screenshot({ path: pngPath, omitBackground: true });
          const cueDur = Math.max(0.05, cue.end - cue.start);
          concatLines.push(`file '${pngPath.replace(/\\/g, "/")}'`, `duration ${cueDur.toFixed(3)}`);
          cursor = cue.end;
        }
        if (meta.duration > cursor + 0.02) {
          concatLines.push(`file '${blankPath.replace(/\\/g, "/")}'`, `duration ${(meta.duration - cursor).toFixed(3)}`);
        }
        concatLines.push(`file '${blankPath.replace(/\\/g, "/")}'`);
      } finally {
        await browser.close();
      }

      const concatPath = join(scratch, "overlays.ffconcat");
      await writeFile(concatPath, concatLines.join("\n"), "utf8");
      const targetMp4 = opts.output ?? join(outDir, `${stem}-captioned.mp4`);
      const savedMp4 = await publishMedia(targetMp4, (temp) =>
        execFileAsync(
          FFMPEG,
          [
            "-v", "error", "-nostdin", "-n",
            "-protocol_whitelist", "file",
            "-i", source,
            "-f", "concat", "-safe", "0", "-protocol_whitelist", "file",
            "-i", concatPath,
            "-filter_complex", "[0:v][1:v]overlay=0:0:shortest=1[vout]",
            "-map", "[vout]",
            ...(meta.has_audio ? ["-map", "0:a?", "-c:a", "copy"] : []),
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            temp,
          ],
          { maxBuffer: 1 << 23, timeout: 1_800_000 },
        ),
      );

      return {
        output_path: savedMp4,
        srt_path: srtPath,
        cue_count: cues.length,
        word_count: words.length,
        duration: meta.duration,
        transcript,
      };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
}
