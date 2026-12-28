import { chromium } from "playwright-core";
import { expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { createDependencies } from "../src/server/services.js";
import { startLoopbackHttpServer } from "../src/server/http-server.js";

const chrome = process.env.G_FLOW_CHROME ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium",
].find(path => existsSync(path));

it.skipIf(!chrome)("opens the built Studio in Chrome, preserves handoff context and stops at paid confirmation", async () => {
  const deps = createDependencies({ dataDir: ":memory:" });
  vi.spyOn(deps.flowDriver, "getSessionState").mockResolvedValue({ signed_in: false, cdp_connected: false });
  vi.spyOn(deps.runner, "start").mockImplementation(() => { throw new Error("Unexpected generation"); });
  const server = await startLoopbackHttpServer(deps, { port: 0 });
  try {
    const browser = await chromium.launch({ executablePath: chrome, headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      const url = deps.issueHandoff("Demo", "timeline").url;
      await page.goto(url);
      const output = page.getByLabel("Output Filename");
      await page.getByText("Demo", { exact: true }).waitFor();
      expect(page.url()).not.toContain("handoff");

      // Light mode & fullscreen toggles
      const initialTheme = await page.locator(".studio-shell").getAttribute("data-theme");
      await page.getByRole("button", { name: /Switch to (light|dark) mode/i }).click();
      expect(await page.locator(".studio-shell").getAttribute("data-theme")).toBe(initialTheme === "light" ? "dark" : "light");
      await page.getByRole("button", { name: "Toggle fullscreen" }).click();
      await page.locator(".studio-shell.fullscreen").waitFor();
      await page.getByRole("button", { name: "Toggle fullscreen" }).click();
      await page.locator(".studio-shell:not(.fullscreen)").waitFor();

      await output.fill("saved.mp4");
      await page.getByRole("button", { name: "Save EDL" }).click();
      await page.getByText("Timeline EDL saved.").waitFor();
      await page.getByRole("tab", { name: "Cast Vault" }).click();
      await page.getByLabel("Character Name").fill("Lamp");
      await page.getByLabel("Visual Look").fill("Green linen jacket");
      await page.getByRole("button", { name: "Save Character" }).click();
      await page.getByText("Green linen jacket").waitFor();
      await page.goto(deps.issueHandoff("Demo", "timeline").url);
      await page.getByText("Demo", { exact: true }).waitFor();
      expect(await output.inputValue()).toBe("saved.mp4");
      await page.getByRole("tab", { name: "Storyboard" }).click();
      await page.getByLabel("Media Type").selectOption("video");
      await page.getByLabel("Shot Prompt").fill("A sunrise");
      await page.getByRole("button", { name: "Queue Shot" }).click();
      await page.getByRole("button", { name: "Confirm 24 Flow credits" }).waitFor();
      expect(deps.store.listJobs()).toHaveLength(0);
      await page.goto(url);
      await page.getByText(/Invalid or expired handoff/).waitFor();
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  } finally { await server.close(); deps.close(); }
}, 30000);

it.skipIf(!chrome)("honors late project and tab notifications from an iframe host", async () => {
  const deps = createDependencies({ dataDir: ":memory:" });
  vi.spyOn(deps.flowDriver, "getSessionState").mockResolvedValue({ signed_in: false, cdp_connected: false });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const snapshot = await deps.buildSnapshot("FromHost");
    const html = deps.getStudioHtml();
    await page.evaluate(({ snapshot, html }) => {
      const frame = document.createElement("iframe");
      window.addEventListener("message", ({ source, data }) => {
        if (source !== frame.contentWindow) return;
        const reply = (result: unknown) => frame.contentWindow?.postMessage({ jsonrpc: "2.0", id: data.id, result }, "*");
        if (data.method === "ui/initialize") reply({
          protocolVersion: data.params.protocolVersion,
          hostInfo: { name: "fixture", version: "1" },
          hostCapabilities: { serverTools: {} }, hostContext: { displayMode: "inline" },
        });
        if (data.method === "ui/notifications/initialized") {
          setTimeout(() => frame.contentWindow?.postMessage({
            jsonrpc: "2.0", method: "ui/notifications/tool-result",
            params: { content: [], structuredContent: { snapshot, active_tab: "cast" } },
          }, "*"), 100);
        }
        if (data.method === "tools/call") setTimeout(() => reply({
          content: [], structuredContent: { snapshot: { ...snapshot, project: "Stale" } },
        }), 250);
      });
      frame.srcdoc = html;
      document.body.append(frame);
    }, { snapshot, html });
    const frame = page.frameLocator("iframe");
    await frame.getByText("FromHost", { exact: true }).waitFor();
    await frame.getByLabel("Character Name").waitFor();
    await page.waitForTimeout(350);
    expect(await frame.getByText("Stale", { exact: true }).count()).toBe(0);
    expect(await frame.getByRole("alert").count()).toBe(0);
  } finally { await browser.close(); deps.close(); }
}, 20000);
