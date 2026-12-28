import { it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";

const root = mkdtempSync(join(tmpdir(), "gflow-engine-"));
vi.stubEnv("G_FLOW_OUTPUT_DIR", root);
const { GeminiCloudEngine } = await import("../src/server/engines/gemini-cloud/client.js");
const { FlowCdpDriver } = await import("../src/server/engines/flow-cdp/driver.js");
const chromeDriver = await import("../src/server/engines/flow-cdp/chrome.js");
const scene = { id: "fixture", index: 1, type: "video", prompt: "Test", engine: "gemini-cloud",
  duration: 8, aspect_ratio: "9:16", resolution: "720p", max_credits: 24 } as const;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("passes cloud settings and bounds polling without retrying creation", async () => {
  vi.useFakeTimers();
  const engine = new GeminiCloudEngine(":memory:");
  const pending = { done: false };
  const generateVideos = vi.fn().mockResolvedValue(pending);
  const getVideosOperation = vi.fn().mockResolvedValue(pending);
  vi.spyOn(engine as any, "client").mockReturnValue({ models: { generateVideos }, operations: { getVideosOperation } });
  const result = expect(engine.generateSceneCloud("fixture", scene)).rejects.toThrow("timed out");
  await vi.advanceTimersByTimeAsync(920_000);
  await result;
  expect(generateVideos).toHaveBeenCalledTimes(1);
  expect(generateVideos.mock.calls[0][0].config).toEqual({ aspectRatio: "9:16", durationSeconds: 8, resolution: "720p" });
  expect(getVideosOperation.mock.calls.length).toBeLessThan(115);
});

const chrome = process.env.G_FLOW_CHROME ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium",
].find(path => existsSync(path));

it.skipIf(!chrome)("uses only a new fixture tile and requires a download from the selected project", async () => {
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(2000);
    // No account, CDP endpoint or external network. Fulfill all page requests locally.
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: `
      <div contenteditable="true" class="ProseMirror"></div>
      <button aria-pressed="true">Omni 1.2 Flash Video 8s 720p 9:16</button>
      <button id="submit">Start Generation (24 credits)</button>
      <flow-grid-tile-container><video data-media-id="old"></video></flow-grid-tile-container>
      <span hidden role="menuitem" id="download">Download</span>
      <a hidden role="menuitem" download="fixture.mp4" href="data:video/mp4;base64,dGVzdA==">720p</a>
      <script>
        document.querySelector("#submit").onclick = () => {
          const tile = document.createElement("flow-grid-tile-container");
          tile.innerHTML = '<video data-media-id="new"></video>';
          tile.oncontextmenu = e => {
            e.preventDefault();
            document.querySelectorAll("[role=menuitem]").forEach(n => n.hidden = false);
          };
          document.body.append(tile);
        };
      </script>` }));
    await page.goto("https://flow.google.com/project/fixture");
    vi.spyOn(chromeDriver, "connectFlowPage").mockResolvedValue({ browser, page, context: page.context() });
    const result = await new FlowCdpDriver().generateScene("test", { ...scene, engine: "flow-cdp" });
    expect(result.credits_used).toBe(24);
    expect(existsSync(result.output_path)).toBe(true);
    expect(result.output_path.startsWith(root)).toBe(true);
  } finally { await browser.close(); }
}, 30000);

it("generates Omni 1.2 Flash video, Nano Banana 2.1 image, Lyria 3.5 score, and stateful edit via Interactions API", async () => {
  const engine = new GeminiCloudEngine(":memory:");
  const create = vi.fn()
    // 1. Nano Banana 2.1 image
    .mockResolvedValueOnce({
      id: "int-img-1",
      output_image: { data: Buffer.from("pngdata").toString("base64"), mime_type: "image/png" },
    })
    // 2. Omni 1.2 Flash video (inline)
    .mockResolvedValueOnce({
      id: "int-vid-1",
      output_video: { data: Buffer.from("mp4data").toString("base64") },
    })
    // 3. Stateful edit via previous_interaction_id
    .mockResolvedValueOnce({
      id: "int-vid-2",
      output_video: { data: Buffer.from("mp4edited").toString("base64") },
    })
    // 4. Lyria 3.5 music clip
    .mockResolvedValueOnce({
      id: "int-mus-1",
      output_audio: { data: Buffer.from("mp3data").toString("base64") },
      output_text: "Instrumental groove",
    });

  vi.spyOn(engine as any, "client").mockReturnValue({ interactions: { create } });

  const imgRes = await engine.generateSceneCloud("omni-test", {
    id: "img1", index: 1, type: "image", prompt: "Neon rooftop", engine: "gemini-cloud",
    aspect_ratio: "9:16", max_credits: 0,
  });
  expect(imgRes.model).toBe("gemini-nano-banana-2.1");
  expect(imgRes.interaction_id).toBe("int-img-1");
  expect(existsSync(imgRes.output_path)).toBe(true);

  const vidRes = await engine.generateSceneCloud("omni-test", {
    id: "vid1", index: 2, type: "video", prompt: "Camera glides forward", engine: "gemini-cloud",
    first_frame: imgRes.output_path, duration: 8, aspect_ratio: "9:16", resolution: "720p", max_credits: 0,
  });
  expect(vidRes.model).toBe("gemini-omni-1.2-flash");
  expect(vidRes.interaction_id).toBe("int-vid-1");
  expect(existsSync(vidRes.output_path)).toBe(true);

  const editRes = await engine.editOrExtendVideo({
    project: "omni-test", task: "extend", prompt: "Pan up to the stars",
    previous_interaction_id: vidRes.interaction_id, duration: 5,
  });
  expect(editRes.interaction_id).toBe("int-vid-2");
  expect(existsSync(editRes.output_path)).toBe(true);

  const musRes = await engine.generateMusic({
    project: "omni-test", prompt: "Atmospheric synth", mode: "clip_30s", format: "mp3",
  });
  expect(musRes.model).toBe("lyria-3-clip-preview");
  expect(existsSync(musRes.output_path)).toBe(true);
  expect(create).toHaveBeenCalledTimes(4);
});
