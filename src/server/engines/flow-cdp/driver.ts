import { projectDir, publishMedia } from "../../media/files.js";
import { join } from "node:path";
import type { Page } from "playwright-core";
import type { SceneSpec } from "../../../shared/types.js";
import { estimateSceneCredits, techniqueById } from "../../../shared/techniques.js";
import { DEFAULT_OUTPUT_DIR } from "../../db/store.js";
import { connectFlowPage, isCdpReachable, isFlowPage } from "./chrome.js";

export interface FlowSessionState {
  cdp_connected: boolean;
  signed_in: boolean;
  project_url?: string;
  plan?: string;
  credits_left?: number;
  needs_human_action?: string;
}

export interface FlowAssetItem {
  id: string;
  title: string;
  kind: "image" | "video" | "scene" | "unknown";
}

async function ensureEnglish(page: Page): Promise<void> {
  const lang = await page.evaluate(() => document.documentElement.lang || "").catch(() => "");
  if (lang && !/^en\b/i.test(lang)) {
    const url = new URL(page.url());
    if (url.searchParams.get("hl") !== "en") {
      url.searchParams.set("hl", "en");
      await page.goto(url.toString(), { waitUntil: "domcontentloaded" }).catch(() => {});
    }
  }
}

async function detectHumanGate(page: Page): Promise<string | undefined> {
  const url = page.url();
  if (/accounts\.google\.com|\/about\b/i.test(url)) {
    return "Google Flow is signed out. Sign in manually in the dedicated Flow Chrome window and open a project.";
  }
  const gateText = await page
    .locator("text=/verify you are human|unusual traffic|captcha|sign in/i")
    .first()
    .isVisible()
    .catch(() => false);
  if (gateText) {
    return "Google Flow requires manual verification in the visible Chrome window. Complete it there, then resume.";
  }
  return undefined;
}

function pause(message: string): never {
  throw Object.assign(new Error(message), { code: "HUMAN_ACTION_REQUIRED" });
}

// Only selected controls and the submit button count. Prompt text and account
// balance must never qualify as evidence of the selected settings or price.
export function verifyComposer(scene: SceneSpec, settings: string, button: string) {
  const quotes = [...button.matchAll(/(?:^|\s|\()(\d+)\s*(?:ai\s+)?credits?\b/gi)];
  const quote = quotes.length === 1 ? Number(quotes[0][1]) : undefined;
  const expected = estimateSceneCredits(scene);
  if (quote === undefined || quote !== expected || quote > scene.max_credits)
    pause("Cannot verify the approved price on Start Generation. Check the quote in Flow before retrying.");
  const text = settings.toLowerCase().replace(/\s+/g, " ");
  const video = scene.type === "video";
  if (!(video ? /\bvideo\b/ : /\bimage\b/).test(text) ||
      (video ? /\bimage\b/ : /\bvideo\b/).test(text) ||
      (scene.aspect_ratio && !text.includes(scene.aspect_ratio)) ||
      (video && !new RegExp("\\b" + (scene.duration ?? 8) + "\\s*(s|seconds?)\\b").test(text)) ||
      (video && !text.includes(scene.resolution ?? "720p")) ||
      !text.includes(scene.model?.toLowerCase() || (video ? "omni 1.2 flash" : "nano banana")) ||
      /(?:\bx\s*[2-9]\b|\b[2-9]\s*x\b)/.test(text)) {
    pause("Select the requested media type, model, aspect, duration and resolution in Flow, then retry.");
  }
  return quote;
}

export class FlowCdpDriver {
  async getSessionState(): Promise<FlowSessionState> {
    if (!(await isCdpReachable())) {
      return {
        cdp_connected: false,
        signed_in: false,
        needs_human_action: "Run `npm run login` to launch the dedicated Flow Chrome profile and sign in.",
      };
    }
    const { browser, page } = await connectFlowPage();
    try {
      const gate = await detectHumanGate(page);
      const url = page.url();
      const bodyText = await page.locator("body").innerText().catch(() => "");
      const creditsMatch = bodyText.match(/(\d[\d,]*)\s*credits?/i);
      const planMatch = bodyText.match(/\b(Ultra|Pro|Free)\b/i);
      return {
        cdp_connected: true,
        signed_in: !gate && isFlowPage(url, true),
        project_url: url,
        plan: planMatch?.[1],
        credits_left: creditsMatch ? Number(creditsMatch[1].replace(/,/g, "")) : undefined,
        needs_human_action:
          gate ??
          (!/\/project\//i.test(url)
            ? "Open or create a Flow project in the Chrome window to begin generating."
            : undefined),
      };
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async listAssets(limit = 40): Promise<FlowAssetItem[]> {
    const { browser, page } = await connectFlowPage();
    try {
      await ensureEnglish(page);
      const gate = await detectHumanGate(page);
      if (gate) throw new Error(gate);
      const items = await page.evaluate((maxItems: number) => {
        const nodes = Array.from(document.querySelectorAll("flow-grid-tile-container"))
          .filter((node) => !node.querySelector("flow-collection-tile"))
          .slice(0, maxItems);
        return nodes.map((node, i) => {
          const title = node.getAttribute("aria-label") || `asset-${i + 1}`;
          const img = node.querySelector("img[data-media-id], img") as HTMLImageElement | null;
          const isScene = Boolean(node.querySelector("flow-scene-tile, flow-multi-clip-video-player"));
          const isVideo =
            !isScene &&
            (Boolean(node.querySelector("video")) || img?.alt === "Generated video thumbnail");
          const id =
            img?.getAttribute("data-media-id") ||
            img?.src?.match(/[0-9a-f]{8}-[0-9a-f-]{27}/i)?.[0] ||
            `tile-${i + 1}`;
          return {
            id,
            title,
            kind: (isScene ? "scene" : isVideo ? "video" : img ? "image" : "unknown") as
              | "image"
              | "video"
              | "scene"
              | "unknown",
          };
        });
      }, limit);
      return items;
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async downloadAsset(
    project: string,
    asset: string,
    quality: "original" | "upscaled" = "original",
  ): Promise<{ output_path: string; title: string; kind: "image" | "video" }> {
    const { browser, page } = await connectFlowPage();
    try {
      await ensureEnglish(page);
      const gate = await detectHumanGate(page);
      if (gate) pause(gate);
      const outDir = projectDir(DEFAULT_OUTPUT_DIR, project);
      const tiles = page.locator("flow-grid-tile-container");
      const byId = tiles.filter({ has: page.locator(`[data-media-id="${asset.replace(/"/g, "")}"]`) });
      const tile = (await byId.count()) > 0
        ? byId.first()
        : tiles.filter({ hasText: asset }).first();

      if ((await tile.count()) === 0) {
        throw new Error(`Asset "${asset}" was not found in the active Flow project grid.`);
      }
      const title = (await tile.getAttribute("aria-label")) || asset;
      const isVideo = (await tile.locator('video, img[alt="Generated video thumbnail"]').count()) > 0;
      await tile.click({ button: "right" });
      await page.getByRole("menuitem", { name: /download/i }).first().hover();
      const qualityRegex = isVideo
        ? quality === "upscaled"
          ? /1080p|Upscaled/i
          : /720p|Original/i
        : quality === "upscaled"
          ? /2K|Upscaled/i
          : /1K|Original/i;
      const qualityItem = page.getByRole("menuitem", { name: qualityRegex }).first();
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 60_000 }),
        qualityItem.click(),
      ]);
      const ext = download.suggestedFilename().split(".").pop()?.toLowerCase() ?? "";
      if (!(isVideo ? ext === "mp4" : ["png", "jpg", "jpeg", "webp"].includes(ext))) {
        throw new Error("Flow returned an unexpected file type.");
      }
      const safeStem = title.replace(/[^\w.-]+/g, "_").slice(0, 48) || "asset";
      const output = join(outDir, `flow-${safeStem}-${Date.now()}.${ext}`);
      const output_path = await publishMedia(output, (temp) => download.saveAs(temp));
      return { output_path, title, kind: isVideo ? "video" : "image" };
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async generateScene(
    project: string,
    scene: SceneSpec,
    onProgress?: (pct: number, note: string) => void,
  ): Promise<{ output_path: string; credits_used: number; prompt_used: string }> {
    const { browser, page } = await connectFlowPage();
    try {
      await ensureEnglish(page);
      const gate = await detectHumanGate(page);
      if (gate) {
        const err = new Error(gate);
        (err as Error & { code?: string }).code = "HUMAN_ACTION_REQUIRED";
        throw err;
      }

      const projectUrl = page.url();
      if (!isFlowPage(projectUrl, true)) pause("Open a Flow project before retrying.");
      const outDir = projectDir(DEFAULT_OUTPUT_DIR, project);
      onProgress?.(10, "Preparing Flow composer prompt");
      const tech = scene.technique ? techniqueById(scene.technique) : undefined;
      const antiTextOpen =
        scene.type === "video" && !scene.on_screen_text
          ? "No subtitles, no captions, no on-screen text."
          : "";
      const antiTextClose =
        scene.type === "video" && !scene.on_screen_text
          ? "No subtitles, no captions, no on-screen text."
          : "";
      const outfitRule = scene.outfit ? `Character wears ${scene.outfit}.` : "";
      const finalPrompt = [antiTextOpen, scene.prompt, tech?.phrase, outfitRule, antiTextClose]
        .filter(Boolean)
        .join(" ")
        .trim();

      const composer = page.locator(".ProseMirror").first();
      await composer.waitFor({ state: "visible", timeout: 15_000 });
      await composer.fill(finalPrompt);

      onProgress?.(25, "Checking credit quote & submitting to Flow");
      const startBtn = page.getByRole("button", { name: /start generation/i }).first();
      await startBtn.waitFor({ state: "visible", timeout: 10_000 });
      const tiles = page.locator("flow-grid-tile-container");
      const media = tiles.locator("[data-media-id]");
      const existing = new Set(await media.evaluateAll(nodes => nodes.map(n => n.getAttribute("data-media-id"))));
      const existingErrors = await page.locator("flow-error-tile").count();
      const controls = page.locator('button[aria-pressed="true"], [aria-selected="true"], [role="combobox"], button[aria-haspopup="menu"]');
      const settings = (await controls.evaluateAll(nodes => nodes.filter(n => n.getClientRects().length)
        .map(n => n.getAttribute("aria-label") || n.textContent))).join(" ");
      const button = await startBtn.evaluate(n => [n.getAttribute("aria-label"), n.textContent, n.getAttribute("title")]
        .filter(Boolean).join(" "));
      const quote = verifyComposer(scene, settings, button);
      if (projectUrl !== page.url()) pause("Flow project changed before submission.");
      await startBtn.click();

      onProgress?.(55, "Waiting for a new Flow asset");
      const deadline = Date.now() + 240_000;
      while (Date.now() < deadline) {
        if (page.url() !== projectUrl || await detectHumanGate(page))
          throw new Error("Flow session changed after submission. Check provider history before retrying.");
        const currentErrors = await page.locator("flow-error-tile").count();
        if (currentErrors > existingErrors) {
          const errText = await page.locator("flow-error-tile .error-message-text").first().innerText().catch(() => "Flow generation failed.");
          throw new Error(`Flow reported an error: ${errText.trim()}`);
        }
        const ids = await media.evaluateAll(nodes => nodes.map(n => n.getAttribute("data-media-id")));
        const fresh = [...new Set(ids.filter((id): id is string => !!id && !existing.has(id)))];
        if (fresh.length > 1) throw new Error("Multiple new assets. Verify the output in Flow.");
        if (fresh.length === 1 && /^[\w-]+$/.test(fresh[0])) {
          const tile = tiles.filter({ has: page.locator(`[data-media-id="${fresh[0]}"]`) });
          const video = scene.type === "video";
          const ready = tile.locator(video ? 'video, img[alt="Generated video thumbnail"]' : 'img:not([alt="Generated video thumbnail"])');
          if (await ready.first().isVisible() && !await tile.getByText(/^\d{1,2}%$/).count()) {
            onProgress?.(95, "Downloading completed asset");
            await tile.click({ button: "right" });
            await page.getByRole("menuitem", { name: /download/i }).first().hover();
            const quality = page.getByRole("menuitem", {
              name: video ? new RegExp((scene.resolution ?? "720p") + "|Original", "i") : /1K|2K|Original/i,
            }).first();
            const [download] = await Promise.all([
              page.waitForEvent("download", { timeout: 60_000 }),
              quality.click(),
            ]);
            const ext = download.suggestedFilename().split(".").pop()?.toLowerCase() ?? "";
            if (!(video ? ext === "mp4" : ["png", "jpg", "jpeg", "webp"].includes(ext)))
              throw new Error("Flow returned an unexpected file type.");
            const output = join(outDir, `scene-${scene.index}-${scene.id}.${ext}`);
            const output_path = await publishMedia(output, temp => download.saveAs(temp));
            onProgress?.(100, "Saved scene output");
            return { output_path, credits_used: quote, prompt_used: finalPrompt };
          }
        }
        await new Promise(r => setTimeout(r, 3000));
      }
      throw new Error("No verified new Flow output before timeout. Check provider history before retrying.");
    } finally {
      await browser.close().catch(() => {});
    }
  }
}
