import { pipeline } from "node:stream/promises";
import * as z from "zod/v4";
import { generate } from "./actions.js";
import {
  castSchema,
  reframeSchema,
  timelineSchema,
  refreshSchema,
  keySchema,
  edlSchema,
  editVideoSchema,
  scoreMusicSchema,
  downloadAssetSchema,
  captionsSchema,
} from "./schemas.js";
import { safeError } from "./errors.js";
import { join } from "node:path";
import { projectDir } from "./media/files.js";
import { DEFAULT_OUTPUT_DIR } from "./db/store.js";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { createServer } from "./create-server.js";
import type { ServerDependencies } from "./services.js";
import { saveGeminiApiKey, GEMINI_VOICES } from "./engines/gemini-cloud/client.js";
import { reframeToVertical } from "./media/smart-reframe.js";
import { renderTimelineEdl } from "./media/timeline-nle.js";
import { generateCaptions } from "./media/captions.js";
import { TECHNIQUES } from "../shared/techniques.js";


const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function createGuardedMcpApp(deps: ServerDependencies) {
  const mcpHandler = createMcpHandler(() => createServer(deps), { legacy: "stateless" });

  return {
    mcpHandler,
    async fetch(request: Request): Promise<Response> {
      const origin = request.headers.get("origin");
      if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
      const rejected =
        hostHeaderValidationResponse(request, localhostAllowedHostnames()) ??
        originValidationResponse(request, localhostAllowedOrigins());
      if (rejected) return rejected;
      return mcpHandler.fetch(request);
    },
    async close(): Promise<void> {
      await mcpHandler.close();
    },
  };
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage, maxBytes = 2 * 1024 * 1024) {
  if (Number(req.headers["content-length"]) > maxBytes) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new BodyTooLarge();
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const text = (await readBody(req)).toString("utf8").trim();
  return text ? JSON.parse(text) : {};
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

function isAllowedLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostname = hostHeader.replace(/:\d+$/, "").toLowerCase();
  return LOOPBACK_HOSTS.has(hostname);
}


export async function startLoopbackHttpServer(
  deps: ServerDependencies,
  options?: { port?: number; exposeMcp?: boolean },
): Promise<{ port: number; close: () => Promise<void> }> {
  const port = options?.port ?? deps.standalonePort;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid loopback port.");
  const guardedMcp = options?.exposeMcp ? createGuardedMcpApp(deps) : undefined;

  const server = createHttpServer(async (req, res) => {
    try {
      if (!isAllowedLoopbackHost(req.headers.host)) {
        return sendJson(res, 403, { error: "Host is not allowed." });
      }
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
        return sendJson(res, 403, { error: "Origin is not allowed." });
      }

      if (req.method === "POST" && !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) {
        return sendJson(res, 415, { error: "Expected application/json." });
      }
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);

      if (req.method === "GET" && url.pathname === "/health") {
        const ready = deps.store.hasProject("default") && deps.getStudioHtml().length > 0;
        return sendJson(res, ready ? 200 : 503, { ok: ready, active_jobs: deps.store.activeCount(), name: "g-flow-mcp-app", version: "1.0.0" });
      }

      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/studio" || url.pathname === "/mcp-app.html")) {
        try {
          const html = deps.getStudioHtml();
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
          });
          res.end(html);
        } catch (err) {
          res.writeHead(503, {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(err instanceof Error ? err.message : "Studio UI is not built yet. Run npm run build.");
        }
        return;
      }

      // Standalone handoff token exchange (one-time opaque token -> session header)
      if (req.method === "POST" && url.pathname === "/api/handoff/consume") {
        const body = z.strictObject({ handoff: z.string().optional() }).parse(await readJsonBody(req));
        // Direct launch has no handoff. An invalid token must never authorize a fallback.
        const direct = body.handoff === undefined;
        const consumed = deps.consumeHandoff(body.handoff ?? deps.issueHandoff("default").token);
        if (!consumed) return sendJson(res, 401, { error: "Invalid or expired handoff. Open Studio again." });
        return sendJson(res, 200, { ...consumed, fresh_session: direct });
      }

      // Standalone Studio API actions (protected by loopback + session token)
      if (req.method === "POST" && url.pathname === "/api/action") {
        const sessionToken = req.headers["x-gflow-session"] as string | undefined;
        if (!deps.validateSessionToken(sessionToken)) {
          return sendJson(res, 401, { error: "Missing or expired standalone session token." });
        }
        const body = z.object({ name: z.string().max(80), arguments: z.record(z.string(), z.unknown()).optional() })
          .parse(await readJsonBody(req));
        const a = body.arguments ?? {};
        switch (body.name) {
          case "app_studio_refresh":
            return sendJson(res, 200, {
              snapshot: await deps.buildSnapshot(refreshSchema.parse(a).project),
              techniques: TECHNIQUES, voices: GEMINI_VOICES,
            });
          case "app_save_gemini_key":
            return sendJson(res, 200, await saveGeminiApiKey(keySchema.parse(a).api_key, deps.store.dataDir));
          case "app_save_edl":
            return sendJson(res, 200, { edl: deps.store.saveTimelineEdl(edlSchema.parse(a).edl) });
          case "flow_cast_upsert":
            return sendJson(res, 200, { character: deps.store.upsertCast(castSchema.parse(a)) });
          case "flow_reframe_vertical":
            return sendJson(res, 200, { result: await reframeToVertical(reframeSchema.parse(a)) });
          case "flow_timeline_render":
            return sendJson(res, 200, {
              result: await renderTimelineEdl(deps.store.getTimelineEdl(timelineSchema.parse(a).project)),
            });
          case "flow_generate":
            return sendJson(res, 200, generate(deps, a));
          case "flow_cancel": {
            const jobId = z.object({ job_id: z.string().min(1).max(64) }).parse(a).job_id;
            const job = deps.runner.cancel(jobId);
            if (!job) return sendJson(res, 404, { error: `Job ${jobId} not found.` });
            return sendJson(res, 200, { job });
          }
          case "flow_retry": {
            const jobId = z.object({ job_id: z.string().min(1).max(64) }).parse(a).job_id;
            const job = deps.runner.retry(jobId);
            if (!job) return sendJson(res, 404, { error: `Job ${jobId} not found.` });
            return sendJson(res, 200, { job });
          }
          case "flow_polish_prompt": {
            const p = z.object({
              draft: z.string().min(3).max(2000),
              type: z.enum(["video", "image"]).default("video"),
              technique: z.string().max(80).optional(),
              duration: z.number().int().min(3).max(15).optional(),
              character_name: z.string().max(80).optional(),
            }).parse(a);
            const cast = p.character_name ? deps.store.getCastByName(p.character_name) : undefined;
            return sendJson(res, 200, await deps.cloudEngine.polishPrompt({
              draft: p.draft,
              type: p.type,
              technique: p.technique,
              duration: p.duration,
              character_context: cast ? `${cast.name}: ${cast.look}` : undefined,
            }));
          }
          case "flow_narrate": {
            const n = z.object({
              project: z.string().max(80).default("default"),
              text: z.string().min(1).max(8000),
              voice: z.string().max(40).default("Sulafat"),
              style: z.string().max(200).optional(),
              filename: z.string().max(120).optional(),
            }).parse(a);
            const cleanProj = deps.store.ensureProject(n.project);
            const outName = (n.filename ?? `narration-${Date.now()}`).replace(/[^\w.-]+/g, "_");
            const outPath = join(
              projectDir(DEFAULT_OUTPUT_DIR, cleanProj),
              outName.endsWith(".m4a") ? outName : `${outName}.m4a`,
            );
            return sendJson(res, 200, await deps.cloudEngine.speakNarration({
              text: n.text,
              voice: n.voice,
              style: n.style,
              output_path: outPath,
            }));
          }
          case "flow_edit_video": {
            const e = editVideoSchema.parse(a);
            const cleanProj = deps.store.ensureProject(e.project);
            return sendJson(res, 200, { result: await deps.cloudEngine.editOrExtendVideo({ ...e, project: cleanProj }) });
          }
          case "flow_score_music": {
            const m = scoreMusicSchema.parse(a);
            const cleanProj = deps.store.ensureProject(m.project);
            const result = await deps.cloudEngine.generateMusic({
              project: cleanProj,
              prompt: m.prompt,
              mode: m.mode,
              reference_image: m.reference_image,
              format: m.format,
            });
            if (m.attach_to_edl) {
              const edl = deps.store.getTimelineEdl(cleanProj);
              deps.store.saveTimelineEdl({
                ...edl,
                music_file: result.output_path,
                music_volume: m.music_volume ?? edl.music_volume,
              });
            }
            return sendJson(res, 200, { result });
          }
          case "flow_assets": {
            const limit = z.object({ limit: z.number().int().min(1).max(100).default(40) }).parse(a).limit;
            return sendJson(res, 200, { assets: await deps.flowDriver.listAssets(limit) });
          }
          case "flow_download_asset": {
            const d = downloadAssetSchema.parse(a);
            const cleanProj = deps.store.ensureProject(d.project);
            return sendJson(res, 200, { result: await deps.flowDriver.downloadAsset(cleanProj, d.asset, d.quality) });
          }
          case "flow_captions": {
            const c = captionsSchema.parse(a);
            return sendJson(res, 200, { result: await generateCaptions(c, deps.store.dataDir) });
          }
          default:
            return sendJson(res, 404, { error: `Unknown standalone action: ${String(body.name)}` });
        }
      }

      // Streamable HTTP MCP v2 endpoint (/mcp)
      if (guardedMcp && url.pathname === "/mcp") {
        const rawBody = await readBody(req);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === "string") headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(", "));
        }
        const abort = new AbortController();
        res.once("close", () => abort.abort());
        const webReq = new Request(url.toString(), {
          signal: abort.signal,
          method: req.method,
          headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : rawBody,
        });
        const webRes = await guardedMcp.fetch(webReq);
        const resHeaders: Record<string, string> = {};
        webRes.headers.forEach((val, key) => {
          resHeaders[key] = val;
        });
        res.writeHead(webRes.status, resHeaders);
        if (webRes.body) await pipeline(webRes.body, res);
        else res.end();
        return;
      }

      sendJson(res, 404, { error: "Not found." });
    } catch (err) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (err instanceof BodyTooLarge) {
        res.setHeader("Connection", "close");
        return sendJson(res, 413, { error: "Request body too large." });
      }
      if (err instanceof z.ZodError) return sendJson(res, 400, { error: z.prettifyError(err) });
      if (err instanceof SyntaxError) return sendJson(res, 400, { error: "Invalid JSON." });
      sendJson(res, req.url === "/health" ? 503 : 400, { error: safeError(err) });
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Loopback listener unavailable.");
  deps.standalonePort = address.port;

  return {
    port: address.port,
    close: async () => {
      await guardedMcp?.close();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
