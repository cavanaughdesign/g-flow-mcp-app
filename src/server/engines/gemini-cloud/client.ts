import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, createWriteStream } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { publishMedia, projectDir, localInput } from "../../media/files.js";
import { dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import { GoogleGenAI } from "@google/genai";
import { DEFAULT_DATA_DIR, DEFAULT_OUTPUT_DIR } from "../../db/store.js";
import type { SceneSpec } from "../../../shared/types.js";
import { techniqueById } from "../../../shared/techniques.js";

const execFileAsync = promisify(execFile);
const FFMPEG = process.env.G_FLOW_FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.G_FLOW_FFPROBE ?? "ffprobe";

export async function downloadVideo(uri: string, key: string, output: string) {
  const signal = AbortSignal.timeout(120_000);
  let url = new URL(uri);
  const api = "https://generativelanguage.googleapis.com";
  for (let step = 0; step < 4; step++) {
    const authenticated = url.origin === api;
    const storage = url.origin === "https://storage.googleapis.com" ||
      (url.protocol === "https:" && !url.port && url.hostname.endsWith(".googleusercontent.com"));
    if ((!authenticated && !storage) || url.username || url.password)
      throw new Error("Unexpected cloud video download destination.");
    const res = await fetch(url, {
      headers: authenticated ? { "x-goog-api-key": key } : {},
      signal, redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    if (!res.ok || !res.body || !/^(video\/|application\/octet-stream)/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel();
      throw new Error(`Failed to download cloud video (${res.status}).`);
    }
    return publishMedia(output, async temp => {
      await pipeline(res.body!, createWriteStream(temp, { flags: "wx" }), { signal });
    });
  }
  throw new Error("Too many video download redirects.");
}

export const GEMINI_VOICES = [
  { name: "Zephyr", description: "bright" },
  { name: "Puck", description: "upbeat" },
  { name: "Charon", description: "informative" },
  { name: "Kore", description: "firm" },
  { name: "Fenrir", description: "excitable" },
  { name: "Leda", description: "youthful" },
  { name: "Orus", description: "firm" },
  { name: "Aoede", description: "breezy" },
  { name: "Callirrhoe", description: "easy-going" },
  { name: "Enceladus", description: "breathy" },
  { name: "Iapetus", description: "clear" },
  { name: "Umbriel", description: "easy-going" },
  { name: "Algieba", description: "smooth" },
  { name: "Despina", description: "smooth" },
  { name: "Erinome", description: "clear" },
  { name: "Algenib", description: "gravelly" },
  { name: "Gacrux", description: "mature" },
  { name: "Sulafat", description: "warm" },
] as const;

export function getGeminiApiKey(dataDir = DEFAULT_DATA_DIR): string | undefined {
  const KEY_FILE = join(dataDir, "gemini-key");
  const raw = (
    process.env.GEMINI_API_KEY ??
    (dataDir !== ":memory:" && existsSync(KEY_FILE) ? readFileSync(KEY_FILE, "utf8") : "")
  ).trim();
  if (!raw || raw.length < 20 || /^(YOUR|PASTE|<|\$)/i.test(raw) || /_KEY|KEY_HERE|EXAMPLE/i.test(raw)) {
    return undefined;
  }
  return raw;
}

export function getGeminiKeyStatus(dataDir = DEFAULT_DATA_DIR): { configured: boolean; ending?: string } {
  const key = getGeminiApiKey(dataDir);
  return key ? { configured: true, ending: key.slice(-4) } : { configured: false };
}

export async function saveGeminiApiKey(raw: string, dataDir = DEFAULT_DATA_DIR): Promise<{ saved: true; ending: string }> {
  if (dataDir === ":memory:") throw new Error("Key storage requires a persistent data directory.");
  if (process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY overrides key storage. Remove the override before saving.");
  const key = raw.trim();
  if (!/^[A-Za-z0-9._~+/=-]{20,512}$/.test(key) || /^(YOUR|PASTE|<|\$)/i.test(key)) {
    throw new Error("Invalid Google AI Studio API key format.");
  }
  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
    { redirect: "error", headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10_000) },
  ).catch(() => null);
  if (!res) throw new Error("Could not reach Google AI Studio to verify the key.");
  if (!res.ok) throw new Error("Google rejected this API key. Existing key (if any) was not modified.");

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const temporary = join(dataDir, ".key-" + randomUUID());
  try {
    await writeFile(temporary, key, { flag: "wx", mode: 0o600 });
    await rename(temporary, join(dataDir, "gemini-key"));
  } finally {
    await rm(temporary, { force: true });
  }
  return { saved: true, ending: key.slice(-4) };
}

type ImageMime = "image/png" | "image/jpeg" | "image/webp";

async function loadLocalImagePart(filePath: string): Promise<{ type: "image"; data: string; mime_type: ImageMime }> {
  const verified = localInput(filePath);
  const ext = extname(verified).toLowerCase();
  const mimeMap: Record<string, ImageMime> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
  };
  const mime_type = mimeMap[ext];
  if (!mime_type) throw new Error(`Unsupported reference image type "${ext}". Use PNG, JPG, or WEBP.`);
  const data = (await readFile(verified)).toString("base64");
  return { type: "image", data, mime_type };
}

export class GeminiCloudEngine {
  constructor(private readonly dataDir = DEFAULT_DATA_DIR) {}

  private client(apiKey = getGeminiApiKey(this.dataDir)): GoogleGenAI {
    if (!apiKey) {
      throw new Error(
        "Gemini API key not configured. Save your key in G-Flow Studio → Voice & Keys, or set GEMINI_API_KEY.",
      );
    }
    return new GoogleGenAI({ apiKey, httpOptions: { timeout: 120_000, retryOptions: { attempts: 1 } } });
  }

  async polishPrompt(input: {
    draft: string;
    type: "video" | "image";
    technique?: string;
    duration?: number;
    character_context?: string;
  }): Promise<{ polished: string; notes: string[] }> {
    const ai = this.client();
    const tech = input.technique ? techniqueById(input.technique) : undefined;
    const response = await ai.models.generateContent({
      model: process.env.G_FLOW_DIRECTOR_MODEL ?? "gemini-4-hydrogen",
      contents: [
        "You are a senior AI film director writing one continuous, camera-explicit production prompt.",
        "Follow strict order: subject & action -> shot size & camera move -> location -> visual style -> lighting -> sound/dialogue.",
        "Never name excluded objects; describe only what should appear. Put spoken dialogue inside second-by-second timings.",
        `Media type: ${input.type}`,
        input.duration ? `Duration: ${input.duration}s` : "",
        tech ? `Technique preset: ${tech.name} (${tech.phrase})` : "",
        input.character_context ? `Character bible: ${input.character_context}` : "",
        `Draft prompt: ${input.draft}`,
        'Return strict JSON: {"polished": "...", "notes": ["..."]}',
      ]
        .filter(Boolean)
        .join("\n"),
      config: { responseMimeType: "application/json" },
    });
    const text = response.text ?? "{}";
    const parsed = JSON.parse(text) as { polished?: string; notes?: string[] };
    return {
      polished: parsed.polished?.trim() || input.draft,
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    };
  }

  async speakNarration(input: {
    text: string;
    voice: string;
    style?: string;
    output_path: string;
  }): Promise<{ output_path: string; duration: number }> {
    const key = getGeminiApiKey(this.dataDir);
    if (!key) {
      throw new Error("Gemini API key not configured for Gemini TTS.");
    }
    const model = process.env.G_FLOW_GEMINI_TTS ?? "gemini-3.8-flash-tts";
    mkdirSync(dirname(input.output_path), { recursive: true });
    const tempRaw = input.output_path + "." + randomUUID();

    try {
      let ffmpegInputArgs: string[];
      if (model.startsWith("gemini-3.8") || model.startsWith("gemini-3.9")) {
        const ai = new GoogleGenAI({
          apiKey: key,
          httpOptions: { apiVersion: "v1beta", timeout: 120_000, retryOptions: { attempts: 1 } },
        });
        const interaction = await ai.interactions.create({
          model,
          input: [{
            type: "user_input",
            content: [{
              type: "text",
              text: input.text,
              ...(input.style ? { annotations: [{ type: "speech_metadata", style: input.style }] } : {}),
            }],
          }] as unknown as string,
          response_format: { type: "audio" } as never,
          generation_config: {
            speech_config: [{ voice: input.voice }],
          } as never,
        });
        const audioData = interaction.output_audio?.data;
        if (!audioData) throw new Error("Gemini 3.8 TTS returned no audio data.");
        const wavPath = tempRaw + ".wav";
        await writeFile(wavPath, Buffer.from(audioData, "base64"), { flag: "wx" });
        ffmpegInputArgs = ["-i", wavPath];
        return await this.normalizeNarrationToM4a(wavPath, ffmpegInputArgs, input.output_path);
      }

      const prompt = input.style ? `Say ${input.style}: ${input.text}` : input.text;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(120_000),
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: input.voice } },
              },
            },
          }),
        },
      );
      const body = (await res.json()) as {
        error?: { message?: string };
        candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
      };
      if (!res.ok) {
        throw new Error(`Gemini TTS failed (${res.status})`);
      }
      const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part?.inlineData?.data) {
        throw new Error("Gemini TTS returned no audio data.");
      }
      const rate = Number(part.inlineData.mimeType?.match(/rate=(\d+)/)?.[1] ?? 24000);
      const pcmPath = tempRaw + ".pcm";
      await writeFile(pcmPath, Buffer.from(part.inlineData.data, "base64"), { flag: "wx" });
      return await this.normalizeNarrationToM4a(
        pcmPath,
        ["-f", "s16le", "-ar", String(rate), "-ac", "1", "-i", pcmPath],
        input.output_path,
      );
    } finally {
      await rm(tempRaw + ".wav", { force: true }).catch(() => {});
      await rm(tempRaw + ".pcm", { force: true }).catch(() => {});
    }
  }

  private async normalizeNarrationToM4a(
    _sourceFile: string,
    ffmpegInputArgs: string[],
    outputPath: string,
  ): Promise<{ output_path: string; duration: number }> {
    const saved = await publishMedia(outputPath, temp => execFileAsync(FFMPEG, [
      "-v", "error", "-nostdin", "-n",
      ...ffmpegInputArgs,
      "-af",
      "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11",
      "-ar",
      "48000",
      "-ac",
      "2",
      temp,
    ], { timeout: 120_000 }));
    const { stdout } = await execFileAsync(FFPROBE, [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      saved,
    ], { timeout: 15_000 });
    return { output_path: saved, duration: Number(stdout.trim()) || 0 };
  }

  async generateMusic(input: {
    project: string;
    prompt: string;
    mode?: "clip_30s" | "full_song";
    reference_image?: string;
    format?: "mp3" | "wav";
  }): Promise<{ output_path: string; model: string; format: "mp3" | "wav"; lyrics?: string }> {
    const ai = this.client();
    const model = input.mode === "full_song" ? "lyria-3.5" : "lyria-3-clip-preview";
    const format = input.format ?? "mp3";
    const parts: unknown[] = [];
    if (input.reference_image) {
      parts.push(await loadLocalImagePart(input.reference_image));
    }
    parts.push({ type: "text", text: input.prompt });

    const interaction = await ai.interactions.create({
      model,
      input: (parts.length === 1 ? input.prompt : parts) as never,
      ...(format === "wav" && model === "lyria-3.5"
        ? { response_format: { type: "audio", mime_type: "audio/wav" } as never }
        : {}),
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error("Lyria returned no audio payload.");
    }
    const outDir = projectDir(DEFAULT_OUTPUT_DIR, input.project);
    const outPath = await publishMedia(
      join(outDir, `score-${Date.now()}.${format}`),
      temp => writeFile(temp, Buffer.from(audio.data!, "base64"), { flag: "wx" }),
    );
    return {
      output_path: outPath,
      model,
      format,
      lyrics: interaction.output_text || undefined,
    };
  }

  private async saveInteractionVideo(
    ai: GoogleGenAI,
    key: string,
    interaction: { id?: string; output_video?: { data?: string; uri?: string } },
    outputPath: string,
    onProgress?: (pct: number, note: string) => void,
  ): Promise<{ output_path: string; interaction_id?: string }> {
    const vid = interaction.output_video;
    if (vid?.data) {
      const saved = await publishMedia(outputPath, temp =>
        writeFile(temp, Buffer.from(vid.data!, "base64"), { flag: "wx" }),
      );
      return { output_path: saved, interaction_id: interaction.id };
    }
    if (vid?.uri) {
      const fileId = vid.uri.match(/files\/([a-zA-Z0-9_-]+)/)?.[1];
      if (fileId) {
        const name = `files/${fileId}`;
        const deadline = Date.now() + 15 * 60_000;
        let step = 45;
        while (true) {
          if (Date.now() >= deadline) {
            throw new Error("Cloud video timed out while finalizing URI. Check provider history before retrying.");
          }
          const fInfo = await ai.files.get({ name });
          if (fInfo.state === "ACTIVE") break;
          if (fInfo.state === "FAILED") throw new Error("Gemini Omni video processing failed.");
          onProgress?.(Math.min(92, step), "Finalizing cloud video...");
          step += 8;
          await new Promise((r) => setTimeout(r, 5000));
        }
        const saved = await publishMedia(outputPath, temp =>
          ai.files.download({ file: name, downloadPath: temp }),
        );
        return { output_path: saved, interaction_id: interaction.id };
      }
      const saved = await downloadVideo(vid.uri, key, outputPath);
      return { output_path: saved, interaction_id: interaction.id };
    }
    throw new Error("Gemini Omni did not return a video payload.");
  }

  async editOrExtendVideo(input: {
    project: string;
    task: "edit" | "extend";
    prompt: string;
    source_video?: string;
    previous_interaction_id?: string;
    reference_images?: string[];
    duration?: number;
    aspect_ratio?: "16:9" | "9:16";
    resolution?: "360p" | "720p" | "1080p" | "4k";
  }): Promise<{ output_path: string; model: string; interaction_id?: string }> {
    const key = getGeminiApiKey(this.dataDir);
    const ai = this.client(key);
    const model = "gemini-omni-1.2-flash";
    const outDir = projectDir(DEFAULT_OUTPUT_DIR, input.project);

    if (!input.previous_interaction_id && !input.source_video) {
      throw new Error("Provide either previous_interaction_id or source_video.");
    }

    const contents: unknown[] = [];
    if (input.source_video && !input.previous_interaction_id) {
      const verified = localInput(input.source_video);
      let uploaded = await ai.files.upload({ file: verified, config: { mimeType: "video/mp4" } });
      const deadline = Date.now() + 5 * 60_000;
      while (uploaded.state === "PROCESSING") {
        if (Date.now() >= deadline) throw new Error("Timed out uploading source video to Gemini Files API.");
        await new Promise((r) => setTimeout(r, 4000));
        uploaded = await ai.files.get({ name: uploaded.name ?? "" });
      }
      if (uploaded.state === "FAILED" || !uploaded.uri) {
        throw new Error("Failed to process uploaded video in Gemini Files API.");
      }
      contents.push({ type: "video", uri: uploaded.uri });
    }

    for (const imgPath of input.reference_images ?? []) {
      contents.push(await loadLocalImagePart(imgPath));
    }

    const promptPrefix = input.task === "extend" && !/extend/i.test(input.prompt)
      ? `Extend this video seamlessly: ${input.prompt}`
      : input.prompt;
    contents.push({ type: "text", text: promptPrefix });

    const resFormat: Record<string, string> = { type: "video" };
    if (input.aspect_ratio) resFormat.aspect_ratio = input.aspect_ratio;
    if (input.resolution) resFormat.resolution = input.resolution;
    if (input.duration) resFormat.duration = `${input.duration}s`;
    if (input.resolution === "1080p" || input.resolution === "4k") resFormat.delivery = "uri";

    const interaction = await ai.interactions.create({
      model,
      ...(input.previous_interaction_id ? { previous_interaction_id: input.previous_interaction_id } : {}),
      input: (contents.length === 1 ? promptPrefix : contents) as never,
      response_format: resFormat as never,
      generation_config: { video_config: { task: input.task } } as never,
    });

    const outPath = join(outDir, `${input.task}-${Date.now()}.mp4`);
    const saved = await this.saveInteractionVideo(ai, key!, interaction, outPath);
    return { ...saved, model };
  }

  async generateSceneCloud(
    project: string,
    scene: SceneSpec,
    onProgress?: (pct: number, note: string) => void,
  ): Promise<{ output_path: string; model: string; prompt_used: string; interaction_id?: string }> {
    const key = getGeminiApiKey(this.dataDir);
    const ai = this.client(key);
    const tech = scene.technique ? techniqueById(scene.technique) : undefined;
    const antiTextRule =
      scene.type === "video" && !scene.on_screen_text
        ? " No subtitles, no captions, no on-screen text."
        : "";
    const finalPrompt = [scene.prompt, tech?.phrase, scene.outfit && `Character wears ${scene.outfit}.`, antiTextRule]
      .filter(Boolean)
      .join(" ")
      .trim();
    const outDir = projectDir(DEFAULT_OUTPUT_DIR, project);

    if (scene.type === "image") {
      onProgress?.(20, "Generating high-resolution keyframe via Nano Banana 2.1");
      const model = scene.model ?? "gemini-nano-banana-2.1";
      const refParts = await Promise.all((scene.reference_images ?? []).map(loadLocalImagePart));

      if (ai.interactions?.create && !model.startsWith("gemini-2.5-")) {
        const input = refParts.length > 0
          ? [...refParts, { type: "text", text: finalPrompt }]
          : finalPrompt;
        const interaction = await ai.interactions.create({
          model,
          input: input as never,
          response_format: {
            type: "image",
            ...(scene.aspect_ratio ? { aspect_ratio: scene.aspect_ratio } : {}),
          } as never,
        });
        const img = interaction.output_image;
        if (!img?.data) throw new Error("Nano Banana did not return an image payload.");
        const extMap: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
        const ext = extMap[img.mime_type ?? "image/png"] ?? "png";
        const outPath = await publishMedia(
          join(outDir, `scene-${scene.index}-${scene.id}.${ext}`),
          temp => writeFile(temp, Buffer.from(img.data!, "base64"), { flag: "wx" }),
        );
        onProgress?.(100, "Keyframe saved");
        return { output_path: outPath, model, prompt_used: finalPrompt, interaction_id: interaction.id };
      }

      const response = await ai.models.generateContent({
        model,
        contents: finalPrompt,
        config: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: scene.aspect_ratio } },
      });
      const imgPart = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!imgPart?.inlineData?.data) {
        throw new Error("Gemini Image API did not return an image payload.");
      }
      const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[imgPart.inlineData.mimeType ?? ""];
      if (!ext) throw new Error("Unexpected Gemini image type.");
      const bytes = Buffer.from(imgPart.inlineData.data, "base64");
      const outPath = await publishMedia(join(outDir, `scene-${scene.index}-${scene.id}.${ext}`),
        temp => writeFile(temp, bytes, { flag: "wx" }));
      onProgress?.(100, "Keyframe saved");
      return { output_path: outPath, model, prompt_used: finalPrompt };
    }

    const model = scene.model ?? "gemini-omni-1.2-flash";
    if (ai.interactions?.create && !model.startsWith("veo-")) {
      onProgress?.(15, "Dispatching multimodal video generation to Gemini Omni 1.2 Flash");
      const inputParts: unknown[] = [];
      if (scene.first_frame) inputParts.push(await loadLocalImagePart(scene.first_frame));
      if (scene.last_frame) inputParts.push(await loadLocalImagePart(scene.last_frame));
      for (const ref of scene.reference_images ?? []) {
        inputParts.push(await loadLocalImagePart(ref));
      }
      if (inputParts.length > 6) {
        throw new Error("Gemini Omni supports at most 6 input images per video request.");
      }

      let promptText = finalPrompt;
      if (scene.first_frame && scene.last_frame) {
        promptText = `Animate smoothly from the first image as the opening frame to the second image as the ending frame. ${finalPrompt}`;
      } else if (scene.first_frame) {
        promptText = `Start on the exact provided opening frame and animate seamlessly: ${finalPrompt}`;
      }
      inputParts.push({ type: "text", text: promptText });

      const dur = scene.duration ?? 8;
      if (scene.first_frame && scene.last_frame && dur > 10) {
        throw new Error("First-and-last-frame interpolation supports durations up to 10s.");
      }

      const resFormat: Record<string, string> = { type: "video", duration: `${dur}s` };
      if (scene.aspect_ratio) resFormat.aspect_ratio = scene.aspect_ratio;
      if (scene.resolution) resFormat.resolution = scene.resolution;
      if (scene.resolution === "1080p" || scene.resolution === "4k" || dur > 10) {
        resFormat.delivery = "uri";
      }

      onProgress?.(35, "Rendering video in Gemini Omni 1.2 Flash...");
      const interaction = await ai.interactions.create({
        model,
        input: (inputParts.length === 1 ? promptText : inputParts) as never,
        response_format: resFormat as never,
      });

      const outPath = join(outDir, `scene-${scene.index}-${scene.id}.mp4`);
      const saved = await this.saveInteractionVideo(ai, key!, interaction, outPath, onProgress);
      onProgress?.(100, "Cloud video saved");
      return { output_path: saved.output_path, model, prompt_used: promptText, interaction_id: saved.interaction_id };
    }

    onProgress?.(15, "Dispatching video generation to Gemini Video API");
    let operation = await ai.models.generateVideos({
      model,
      prompt: finalPrompt,
      config: {
        durationSeconds: scene.duration,
        resolution: scene.resolution,
        aspectRatio: scene.aspect_ratio === "9:16" ? "9:16" : "16:9",
      },
    });
    let step = 30;
    const deadline = Date.now() + 15 * 60_000;
    while (!operation.done) {
      if (Date.now() >= deadline) throw new Error("Cloud video timed out. Check provider history before retrying.");
      onProgress?.(Math.min(90, step), "Rendering video in Gemini Cloud...");
      step += 10;
      await new Promise((r) => setTimeout(r, 8000));
      operation = await ai.operations.getVideosOperation({ operation });
    }
    const videoUri = operation.response?.generatedVideos?.[0]?.video?.uri;
    if (!videoUri) {
      throw new Error("Gemini Video API finished without a downloadable video URI.");
    }
    const outPath = await downloadVideo(videoUri, key!, join(outDir, `scene-${scene.index}-${scene.id}.mp4`));
    onProgress?.(100, "Cloud video saved");
    return { output_path: outPath, model, prompt_used: finalPrompt };
  }
}
