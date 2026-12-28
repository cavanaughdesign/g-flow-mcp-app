#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./create-server.js";
import { launchFlowChrome } from "./engines/flow-cdp/chrome.js";
import { startLoopbackHttpServer } from "./http-server.js";
import { createDependencies } from "./services.js";

const args = new Set(process.argv.slice(2));
const dataDirArg = process.argv.find((a) => a.startsWith("--data_dir="))?.slice("--data_dir=".length);

async function main(): Promise<void> {
  if (args.has("--login")) {
    const info = await launchFlowChrome(undefined, dataDirArg);
    console.error(
      `Flow Chrome ready at ${info.cdp_url} (profile: ${info.profile_dir}). Sign into Google Flow and open a project.`,
    );
    return;
  }

  const deps = createDependencies({ dataDir: dataDirArg });
  const noStandaloneUi = args.has("--no-standalone-ui");
  let httpClose: (() => Promise<void>) | undefined;
  let stdioClose: (() => Promise<void>) | undefined;

  if (args.has("--http")) {
    const port = Number(process.env.PORT ?? process.env.G_FLOW_HTTP_PORT ?? deps.standalonePort);
    const srv = await startLoopbackHttpServer(deps, { port, exposeMcp: true });
    httpClose = srv.close;
    console.error(`G-Flow Pro MCP v2 HTTP + Studio listening on http://127.0.0.1:${srv.port}/mcp`);
  } else if (args.has("--studio")) {
    const srv = await startLoopbackHttpServer(deps, { port: deps.standalonePort, exposeMcp: false });
    httpClose = srv.close;
    console.error(`G-Flow Pro Studio listening on http://127.0.0.1:${srv.port}/studio`);
  } else {
    if (noStandaloneUi) deps.standalonePort = -1;
    else {
      try {
        const srv = await startLoopbackHttpServer(deps, { port: deps.standalonePort, exposeMcp: false });
        httpClose = srv.close;
        console.error(`G-Flow Pro standalone fallback UI on http://127.0.0.1:${srv.port}/studio`);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
        deps.standalonePort = -1;
        console.error("Studio port occupied. Continuing with stdio only.");
      }
    }
    const handle = serveStdio(() => createServer(deps), { legacy: "serve" });
    stdioClose = () => handle.close();
    console.error("G-Flow Pro MCP v2 Server running over stdio (2026-07-28 + legacy fallback)");
  }

  deps.runner.start();
  // A different local process may exit while it owns the shared queue.
  const recovery = setInterval(() => deps.runner.start(), 15_000).unref();
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(recovery);
    console.error(`Shutting down G-Flow Pro (${signal})...`);
    const deadline = setTimeout(() => {
      console.error("Shutdown deadline reached. Check interrupted jobs before retrying.");
      process.exit(1);
    }, 15_000);
    const results = await Promise.allSettled([deps.runner.stop(), stdioClose?.(), httpClose?.()]);
    clearTimeout(deadline);
    deps.close();
    process.exit(results.some(r => r.status === "rejected") ? 1 : 0);
  };

  if (stdioClose) process.stdin.once("end", () => void shutdown("stdin closed"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Fatal G-Flow Pro error:", err);
  process.exit(1);
});
