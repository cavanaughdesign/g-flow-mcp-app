import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { DEFAULT_DATA_DIR } from "../../db/store.js";

export const CDP_PORT = Number(process.env.G_FLOW_CDP_PORT ?? 9333);
if (!Number.isInteger(CDP_PORT) || CDP_PORT < 1 || CDP_PORT > 65535) throw new Error("Invalid G_FLOW_CDP_PORT.");

function findChromeBinary(): string | undefined {
  if (process.env.G_FLOW_CHROME && existsSync(process.env.G_FLOW_CHROME)) {
    return process.env.G_FLOW_CHROME;
  }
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

export async function isCdpReachable(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function launchFlowChrome(openUrl = "https://labs.google/fx/tools/flow?hl=en", dataDir = DEFAULT_DATA_DIR): Promise<{
  launched: boolean;
  cdp_url: string;
  profile_dir: string;
}> {
  const CHROME_PROFILE_DIR = join(dataDir, "chrome-profile");
  mkdirSync(CHROME_PROFILE_DIR, { recursive: true });
  const cdpUrl = `http://127.0.0.1:${CDP_PORT}`;
  if (await isCdpReachable()) {
    return { launched: false, cdp_url: cdpUrl, profile_dir: CHROME_PROFILE_DIR };
  }
  const chrome = findChromeBinary();
  if (!chrome) {
    throw new Error(
      "Google Chrome was not found. Install Google Chrome or set G_FLOW_CHROME to its executable path.",
    );
  }
  const child = spawn(
    chrome,
    [
      `--remote-debugging-port=${CDP_PORT}`,
      `--remote-debugging-address=127.0.0.1`,
      `--user-data-dir=${CHROME_PROFILE_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
      openUrl,
    ],
    { detached: true, stdio: "ignore" },
  );
  let launchError: Error | undefined;
  child.on("error", err => { launchError = err; });
  child.unref();

  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 400));
    if (launchError) throw launchError;
    if (await isCdpReachable()) {
      return { launched: true, cdp_url: cdpUrl, profile_dir: CHROME_PROFILE_DIR };
    }
  }
  throw new Error(
    `Chrome started but CDP port ${CDP_PORT} did not respond. Close any stray Chrome using ${CHROME_PROFILE_DIR} and retry.`,
  );
}

export function isFlowPage(raw: string, project = false) {
  const url = new URL(raw);
  const path = url.origin === "https://labs.google"
    ? url.pathname.match(/^\/fx\/(?:[a-z-]+\/)?tools\/flow(\/.*|$)/i)?.[1]
    : url.origin === "https://flow.google.com" ? url.pathname : undefined;
  return path !== undefined && (!project || /^\/project\/[^/]+/.test(path));
}

export async function connectFlowPage(): Promise<{
  browser: Browser;
  context: BrowserContext;
  page: Page;
}> {
  const reachable = await isCdpReachable();
  if (!reachable) {
    throw new Error(
      `No Flow Chrome session detected on 127.0.0.1:${CDP_PORT}. Run 'npm run login' to open Chrome and sign into Google Flow manually.`,
    );
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`, { timeout: 5000 });
  const context = browser.contexts()[0];
  if (!context) {
    await browser.close();
    throw new Error("Connected to Chrome over CDP, but no browser context is open.");
  }
  const pages = context.pages().filter(p => isFlowPage(p.url()));
  const projects = pages.filter(p => isFlowPage(p.url(), true));
  const page = projects[0] ?? pages[0];
  if (!page || projects.length > 1) {
    await browser.close();
    throw Object.assign(new Error("Open exactly one Flow project in the dedicated Chrome window."), { code: "HUMAN_ACTION_REQUIRED" });
  }
  page.setDefaultTimeout(15_000);
  return { browser, context, page };
}
