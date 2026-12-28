import { describe, expect, it, afterAll } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createDependencies } from "../src/server/services.js";
import { createGuardedMcpApp, startLoopbackHttpServer } from "../src/server/http-server.js";
import { STUDIO_UI_URI } from "../src/server/create-server.js";

describe("G-Flow Pro MCP v2 Server & Security", () => {
  const deps = createDependencies({ dataDir: ":memory:", standalonePort: 8799 });
  const guarded = createGuardedMcpApp(deps);

  afterAll(async () => {
    await guarded.close();
    deps.close();
  });

  it("negotiates MCP v2 modern protocol and lists tools, resources, prompts, and UI resource", async () => {
    const transport = new StreamableHTTPClientTransport(new URL("http://127.0.0.1:8799/mcp"), {
      fetch: (url, init) => {
        const headers = new Headers(init?.headers);
        if (!headers.has("host")) headers.set("host", "127.0.0.1:8799");
        return guarded.fetch(new Request(url, { ...init, headers }));
      },
    });
    const client = new Client(
      { name: "g-flow-test-client", version: "1.0.0" },
      { versionNegotiation: { mode: "auto" } },
    );
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      const studioTool = tools.find((t) => t.name === "open_flow_studio");
      expect(studioTool).toBeDefined();
      expect((studioTool?._meta as Record<string, unknown>)?.["com.google.antigravity/ui"]).toBeDefined();
      for (const expectedTool of ["flow_edit_video", "flow_score_music", "flow_download_asset", "flow_captions"]) {
        expect(tools.some((t) => t.name === expectedTool)).toBe(true);
      }

      const statusRes = await client.callTool({ name: "flow_status", arguments: {} });
      expect(statusRes.isError).not.toBe(true);
      expect(statusRes.structuredContent).toBeDefined();

      // Paid Flow video scene without confirmation digest must require confirmation
      const paidPreview = await client.callTool({
        name: "flow_generate",
        arguments: {
          project: "demo",
          scenes: [{ prompt: "A red sports car drifting on rain-slick asphalt", type: "video", duration: 8 }],
        },
      });
      const sc = paidPreview.structuredContent as { needs_confirmation?: boolean; confirmation_digest?: string };
      expect(sc.needs_confirmation).toBe(true);
      expect(sc.confirmation_digest).toMatch(/^cfm-/);

      // Save character to Cross-Project Cast Vault
      const castRes = await client.callTool({
        name: "flow_cast_upsert",
        arguments: {
          name: "Pip",
          look: "Small animated lamplighter wearing an oversized brass lantern coat",
          voice: "Sulafat",
          project: "demo",
        },
      });
      expect(castRes.isError).not.toBe(true);
      expect(deps.store.getCastByName("Pip")?.name).toBe("Pip");

      // Read domain resources & MCP App UI HTML resource
      const { resources } = await client.listResources();
      expect(resources.some((r) => r.uri === STUDIO_UI_URI)).toBe(true);
      expect(resources.some((r) => r.uri === "flow://library/playbook")).toBe(true);

      const uiRes = await client.readResource({ uri: STUDIO_UI_URI });
      const htmlContent = uiRes.contents[0];
      expect(htmlContent && "text" in htmlContent && htmlContent.text.includes("G-Flow Pro Studio")).toBe(true);

      // Prompts
      const { prompts } = await client.listPrompts();
      expect(prompts.some((p) => p.name === "direct-short-film")).toBe(true);
      const promptRes = await client.getPrompt({
        name: "direct-short-film",
        arguments: { concept: "Rooftop chase at twilight", project: "demo", aspect_ratio: "9:16" },
      });
      expect(promptRes.messages.length).toBeGreaterThan(0);
    } finally {
      await client.close();
    }
  });

  it("rejects non-localhost Host and Origin headers before MCP dispatch", async () => {
    const badHost = await guarded.fetch(new Request("http://evil.example/mcp", { method: "POST" }));
    expect(badHost.status).toBe(403);

    const badOrigin = await guarded.fetch(
      new Request("http://127.0.0.1:8799/mcp", {
        method: "POST",
        headers: { Origin: "https://attacker.example" },
      }),
    );
    expect(badOrigin.status).toBe(403);
  });

  it("enforces single-use opaque fullscreen handoff tokens", () => {
    const handoff = deps.issueHandoff("demo", "timeline");
    expect(handoff.url).toContain("http://127.0.0.1:8799/studio");
    expect(handoff.url).toContain("handoff=");

    const first = deps.consumeHandoff(handoff.token);
    expect(first?.project).toBe("demo");
    expect(first?.tab).toBe("timeline");
    expect(deps.validateSessionToken(first?.session_token)).toBe(true);

    // Replay must be rejected
    expect(deps.consumeHandoff(handoff.token)).toBeNull();
  });

  it("spawns compiled --stdio server and negotiates modern MCP v2 cleanly", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["dist/server/main.js", "--stdio", "--no-standalone-ui", "--data_dir=:memory:"],
    });
    const client = new Client(
      { name: "g-flow-stdio-test", version: "1.0.0" },
      { versionNegotiation: { mode: "auto" } },
    );
    await client.connect(transport);
    try {
      expect(client.getProtocolEra()).toBe("modern");
      const { tools } = await client.listTools();
      expect(tools.some((t) => t.name === "flow_assets")).toBe(true);
      expect(tools.some((t) => t.name === "flow_cast_list")).toBe(true);
      const castList = await client.callTool({ name: "flow_cast_list", arguments: {} });
      expect(castList.isError).not.toBe(true);
    } finally {
      await client.close();
    }
  });

  it("serves hardened loopback HTTP Studio, rejects bad Origin/unauth actions, and handles standalone flow_generate", async () => {
    const httpDeps = createDependencies({ dataDir: ":memory:", standalonePort: 0 });
    const srv = await startLoopbackHttpServer(httpDeps, { port: 0, exposeMcp: true });
    const { port } = srv;
    try {
      const studio = await fetch(`http://127.0.0.1:${port}/studio`);
      expect(studio.status).toBe(200);
      expect(studio.headers.get("cache-control")).toBe("no-store");
      expect(studio.headers.get("x-content-type-options")).toBe("nosniff");
      expect(studio.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

      const badOrigin = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
        body: "{}",
      });
      expect(badOrigin.status).toBe(403);

      const unauth = await fetch(`http://127.0.0.1:${port}/api/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "flow_generate", arguments: {} }),
      });
      expect(unauth.status).toBe(401);

      // Exchange handoff token and verify standalone flow_generate confirmation guard
      const consumeRes = await fetch(`http://127.0.0.1:${port}/api/handoff/consume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const { session_token } = (await consumeRes.json()) as { session_token: string };
      expect(session_token).toBeTruthy();

      const genRes = await fetch(`http://127.0.0.1:${port}/api/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gflow-session": session_token },
        body: JSON.stringify({
          name: "flow_generate",
          arguments: {
            project: "standalone-test",
            scenes: [{ prompt: "Aerial drone shot over a misty fjord", type: "video", duration: 8 }],
          },
        }),
      });
      expect(genRes.status).toBe(200);
      const body = (await genRes.json()) as { needs_confirmation?: boolean; confirmation_digest?: string };
      expect(body.needs_confirmation).toBe(true);
      expect(body.confirmation_digest).toMatch(/^cfm-/);
    } finally {
      await srv.close();
      httpDeps.close();
    }
  });
});
