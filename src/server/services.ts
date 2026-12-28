import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DurableStore, DEFAULT_DATA_DIR } from "./db/store.js";
import { FlowCdpDriver } from "./engines/flow-cdp/driver.js";
import { GeminiCloudEngine, getGeminiKeyStatus } from "./engines/gemini-cloud/client.js";
import { DurableJobRunner } from "./engines/job-runner.js";
import { checkLocalMediaTools } from "./media/timeline-nle.js";
import type { StudioSnapshot } from "../shared/types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface HandoffRecord {
  project: string;
  tab?: string;
  expiresAt: number;
  consumed: boolean;
}

export interface ServerDependencies {
  store: DurableStore;
  flowDriver: FlowCdpDriver;
  cloudEngine: GeminiCloudEngine;
  runner: DurableJobRunner;
  standalonePort: number;
  standaloneUrl: string;
  getStudioHtml: () => string;
  issueHandoff: (project: string, tab?: string) => { token: string; url: string; expires_in_s: number };
  consumeHandoff: (token: string) => { project: string; tab?: string; session_token: string } | null;
  validateSessionToken: (token: string | undefined) => boolean;
  buildSnapshot: (project?: string) => Promise<StudioSnapshot>;
  close: () => void;
}

export function createDependencies(options?: {
  dataDir?: string;
  standalonePort?: number;
  studioHtmlPath?: string;
}): ServerDependencies {
  const store = new DurableStore(options?.dataDir ?? DEFAULT_DATA_DIR);
  const flowDriver = new FlowCdpDriver();
  const cloudEngine = new GeminiCloudEngine(store.dataDir);
  const runner = new DurableJobRunner(store, flowDriver, cloudEngine);
  let standalonePort = options?.standalonePort ?? Number(process.env.G_FLOW_UI_PORT ?? 8788);
  if (!Number.isInteger(standalonePort) || standalonePort < 0 || standalonePort > 65535) throw new Error("Invalid Studio port.");
  const standaloneUrl = () => standalonePort < 0 ? "" : `http://127.0.0.1:${standalonePort}/studio`;

  const handoffs = new Map<string, HandoffRecord>();
  const standaloneSessions = new Map<string, number>();

  const resolveHtmlPath = (): string => {
    if (options?.studioHtmlPath) return options.studioHtmlPath;
    if (process.env.G_FLOW_APP_HTML) return process.env.G_FLOW_APP_HTML;
    // Both src/server (tsx) and dist/server must serve the single-file build.
    return resolve(__dirname, "../../dist/ui/studio.html");
  };

  let cachedHtml: string | undefined;
  const getStudioHtml = (): string => {
    if (cachedHtml) return cachedHtml;
    const htmlPath = resolveHtmlPath();
    if (!existsSync(htmlPath)) {
      throw new Error(
        `G-Flow Studio UI bundle not found at ${htmlPath}. Run 'npm run build' first.`,
      );
    }
    return cachedHtml = readFileSync(htmlPath, "utf8");
  };

  const issueHandoff = (project: string, tab?: string) => {
    if (standalonePort < 0) throw new Error("Standalone Studio is disabled.");
    const now = Date.now();
    for (const [k, v] of handoffs) {
      if (v.consumed || v.expiresAt < now) handoffs.delete(k);
    }
    if (handoffs.size >= 256) throw new Error("Too many pending handoffs.");
    const token = randomBytes(24).toString("hex");
    handoffs.set(token, { project, tab, expiresAt: now + 30_000, consumed: false });
    const params = new URLSearchParams({ standalone: "1", handoff: token });
    return { token, url: `${standaloneUrl()}?${params.toString()}`, expires_in_s: 30 };
  };

  const consumeHandoff = (token: string) => {
    const rec = handoffs.get(token);
    if (!rec || rec.consumed || Date.now() > rec.expiresAt) return null;
    rec.consumed = true;
    handoffs.delete(token);
    const sessionToken = randomBytes(24).toString("hex");
    for (const [key, expiry] of standaloneSessions) {
      if (expiry <= Date.now()) standaloneSessions.delete(key);
    }
    if (standaloneSessions.size >= 256) standaloneSessions.delete(standaloneSessions.keys().next().value!);
    standaloneSessions.set(sessionToken, Date.now() + 8 * 60 * 60_000);
    return { project: rec.project, tab: rec.tab, session_token: sessionToken };
  };

  const validateSessionToken = (token: string | undefined) =>
    Boolean(token && (standaloneSessions.get(token) ?? 0) > Date.now());

  const buildSnapshot = async (requestedProject?: string): Promise<StudioSnapshot> => {
    const project = store.ensureProject(requestedProject || "default");
    const [cdp, media] = await Promise.all([
      flowDriver.getSessionState().catch(() => ({
        cdp_connected: false,
        signed_in: false,
        plan: undefined,
        credits_left: undefined,
      })),
      checkLocalMediaTools(),
    ]);
    const keyStatus = getGeminiKeyStatus(store.dataDir);
    return {
      project,
      projects: store.listProjects(),
      session: {
        cdp_connected: cdp.cdp_connected,
        signed_in: cdp.signed_in,
        plan: cdp.plan,
        credits_left: cdp.credits_left,
        gemini_api_configured: keyStatus.configured,
        gemini_key_ending: keyStatus.ending,
        ffmpeg_available: media.ffmpeg_available,
        whisper_available: media.whisper_available,
        standalone_url: standaloneUrl(),
      },
      jobs: store.listJobs(project, 30),
      cast: store.listCast(),
      edl: store.getTimelineEdl(project),
      ledger_summary: store.getLedgerSummary(project, 20),
    };
  };

  return {
    store,
    flowDriver,
    cloudEngine,
    runner,
    get standalonePort() { return standalonePort; },
    set standalonePort(port) { standalonePort = port; },
    get standaloneUrl() { return standaloneUrl(); },
    getStudioHtml,
    issueHandoff,
    consumeHandoff,
    validateSessionToken,
    buildSnapshot,
    close: () => store.close(),
  };
}
