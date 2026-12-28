import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createDependencies } from "../src/server/services.js";
import { generate } from "../src/server/actions.js";
import { startLoopbackHttpServer } from "../src/server/http-server.js";
import { isFlowPage } from "../src/server/engines/flow-cdp/chrome.js";
import { verifyComposer } from "../src/server/engines/flow-cdp/driver.js";
import { downloadVideo, getGeminiKeyStatus, saveGeminiApiKey } from "../src/server/engines/gemini-cloud/client.js";

const dirs: string[] = [];
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "g-flow-test-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const scene = { type: "video", engine: "flow-cdp", duration: 8, prompt: "Opening shot", max_credits: 25 } as const;
const request = { project: "film", scenes: [scene] };

it("binds approvals to canonical inputs and consumes once in the enqueue transaction", () => {
  const deps = createDependencies({ dataDir: ":memory:" });
  vi.spyOn(deps.runner, "start").mockImplementation(() => {});
  try {
    const confirmation_digest = generate(deps, request).confirmation_digest;
    const approved = { ...request, confirmation_digest, idempotency_key: "first" };
    expect(generate(deps, { ...approved, project: "other" }).needs_confirmation).toBe(true);
    expect(generate(deps, { ...approved, scenes: [{ ...scene, prompt: "changed" }] }).needs_confirmation).toBe(true);
    expect(generate(deps, { ...approved, scenes: [scene, scene] }).estimated_credits).toBe(48);
    expect(deps.store.activeCount()).toBe(0);
    vi.spyOn(deps.store, "createJob").mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => generate(deps, approved)).toThrow("disk full");
    const job = generate(deps, approved).job!;
    expect(job.estimated_credits).toBe(24);
    expect(generate(deps, approved).job?.id).toBe(job.id);
    expect(generate(deps, { ...request, confirmation_digest }).needs_confirmation).toBe(true);
    expect(() => generate(deps, { ...approved, project: "other" })).toThrow("Idempotency");
    expect(() => generate(deps, { scenes: [{ ...scene, max_credits: 23 }] })).toThrow("max_credits");
    const expired = deps.store.issueConfirmation("test", "same", 1, -1);
    expect(deps.store.consumeConfirmation(expired, "test", "same", 1)).toBe(false);
    expect(deps.store.activeCount()).toBe(1);
    expect(deps.runner.cancel(job.id)?.status).toBe("cancelled");
    expect(deps.store.activeCount()).toBe(0);
  } finally { deps.close(); }
});

it("serializes two SQLite connections and resumes a failed job from the committed scene after restart", async () => {
  vi.stubEnv("G_FLOW_PAUSE_MIN_S", "0");
  vi.stubEnv("G_FLOW_PAUSE_MAX_S", "0");
  const dataDir = scratch();
  const a = createDependencies({ dataDir });
  const b = createDependencies({ dataDir });
  const output = { output_path: "mock.mp4", prompt_used: "ok", credits_used: 24 };
  const driver = vi.spyOn(a.flowDriver, "generateScene").mockResolvedValueOnce(output).mockRejectedValue(new Error("offline"));
  const other = vi.spyOn(b.flowDriver, "generateScene").mockRejectedValue(new Error("unexpected dispatch"));
  let id: string;
  try {
    const input = { ...request, scenes: [scene, scene], auto_approve_credits: 48, idempotency_key: "pair" };
    id = generate(a, input).job!.id;
    expect(generate(b, input).job?.id).toBe(id);
    await vi.waitFor(() => expect(a.store.getJob(id)?.status).toBe("failed"));
    expect(driver).toHaveBeenCalledTimes(2);
    expect(other).not.toHaveBeenCalled();
    expect(b.store.getLedgerSummary().total_credits_spent).toBe(24);
    expect(b.store.getJob(id)?.result?.outputs).toHaveLength(1);
  } finally {
    await Promise.all([a.runner.stop(), b.runner.stop()]);
    a.close();
    b.close();
  }
  const c = createDependencies({ dataDir });
  const resume = vi.spyOn(c.flowDriver, "generateScene").mockResolvedValue(output);
  try {
    c.runner.retry(id);
    await vi.waitFor(() => expect(c.store.getJob(id)?.status).toBe("done"));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume.mock.calls[0][1].index).toBe(2);
    expect(c.store.getLedgerSummary().total_credits_spent).toBe(48);
    expect(c.store.getJob(id)?.result?.outputs).toHaveLength(2);
  } finally { await c.runner.stop(); c.close(); }
});

it("reclaims queued work but never automatically replays an interrupted scene", async () => {
  const dataDir = scratch();
  const a = createDependencies({ dataDir });
  vi.spyOn(a.runner, "start").mockImplementation(() => {});
  const input = { ...request, auto_approve_credits: 24 };
  const interrupted = generate(a, input).job!;
  const claimed = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import { DurableStore } from "./dist/server/db/store.js";
    const store = new DurableStore(process.argv[1]);
    process.stdout.write(store.claimNext().id);
    store.close();
  `, dataDir], { encoding: "utf8" });
  expect(claimed).toBe(interrupted.id);
  const queued = generate(a, input).job!;
  a.close();
  const b = createDependencies({ dataDir });
  const call = vi.spyOn(b.flowDriver, "generateScene").mockResolvedValue({ output_path: "ok", credits_used: 24, prompt_used: "ok" });
  try {
    b.runner.start();
    await vi.waitFor(() => expect(b.store.getJob(queued.id)?.status).toBe("done"));
    expect(call).toHaveBeenCalledTimes(1);
    expect(b.store.getJob(interrupted.id)?.error).toMatch(/possible charge/);
  } finally { await b.runner.stop(); b.close(); }
});

it("checks the composer quote, settings and exact project origin", () => {
  const spec = { ...scene, id: "test", index: 1 };
  const controls = "Omni 1.2 Flash Video 8s 720p";
  expect(verifyComposer(spec, controls, "Start Generation (24 credits)")).toBe(24);
  for (const button of ["Start Generation", "25 credits", "1,024 credits", "24 credits 50 credits"])
    expect(() => verifyComposer(spec, controls, button)).toThrow();
  expect(() => verifyComposer(spec, "image", "24 credits")).toThrow();
  expect(isFlowPage("https://labs.google/fx/tools/flow/project/example", true)).toBe(true);
  expect(isFlowPage("https://other.invalid/flow.google.com/project/example", true)).toBe(false);
});

it("protects real HTTP handoffs, enforces sizes and shares validation with MCP", async () => {
  const deps = createDependencies({ dataDir: ":memory:" });
  const srv = await startLoopbackHttpServer(deps, { port: 0, exposeMcp: true });
  const base = "http://127.0.0.1:" + srv.port;
  const post = (path: string, data: unknown, headers = {}) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
  });
  const client = new Client({ name: "loopback", version: "1" });
  try {
    await expect(startLoopbackHttpServer(deps, { port: srv.port })).rejects.toMatchObject({ code: "EADDRINUSE" });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp")));
    const bad = { scenes: [{ prompt: "   " }] };
    const invalid = await client.callTool({ name: "flow_generate", arguments: bad });
    expect(invalid.isError).toBe(true);
    expect((await post("/mcp", "x".repeat(2 ** 21))).status).toBe(413);
    const path = "/api/handoff/consume";
    const issued = deps.issueHandoff("film", "timeline");
    expect(issued.url).toContain(base + "/studio");
    const body = { handoff: issued.token };
    expect((await post(path, body, { Origin: "http://localhost:1000" })).status).toBe(403);
    const data = await (await post(path, body)).json();
    expect(data.project).toBe("film");
    expect((await post(path, body)).status).toBe(401);
    expect((await post(path, { handoff: "" })).status).toBe(401);
    const headers = { "x-gflow-session": data.session_token };
    const action = (name: string, args: unknown) => post("/api/action", { name, arguments: args }, headers);
    expect((await action("flow_generate", bad)).status).toBe(400);
    expect((await action("app_save_edl", { edl: { project: "film" } })).status).toBe(400);
    const edl = deps.store.getTimelineEdl("film");
    expect((await action("app_save_edl", { edl: { ...edl, output_name: "../movie" } })).status).toBe(400);
    expect((await action("app_save_edl", { edl })).status).toBe(200);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 9 * 3600_000);
    expect((await action("flow_generate", request)).status).toBe(401);
  } finally { await client.close(); await srv.close(); deps.close(); }
});

it("isolates key storage, blocks unknown download origins and strips keys on storage redirects", async () => {
  vi.stubEnv("GEMINI_API_KEY", undefined);
  const dir = scratch();
  const fakeKey = "mock-local-test-value-1234";
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  await saveGeminiApiKey(fakeKey, dir);
  expect(getGeminiKeyStatus(dir)).toEqual({ configured: true, ending: "1234" });
  expect(getGeminiKeyStatus(":memory:").configured).toBe(false);
  const target = join(dir, "file.mp4");
  await expect(downloadVideo("https://other.invalid/file", fakeKey, target)).rejects.toThrow("destination");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockResolvedValueOnce(Response.redirect("https://storage.googleapis.com/fixture"))
    .mockResolvedValueOnce(new Response("fixture", { headers: { "Content-Type": "video/mp4" } }));
  await downloadVideo("https://generativelanguage.googleapis.com/file", fakeKey, target);
  expect(fetchMock.mock.calls[2][1].headers).toEqual({});
  expect(readFileSync(target, "utf8")).toBe("fixture");
});

it("bounds snapshots without losing project or active job lookups", () => {
  const deps = createDependencies({ dataDir: ":memory:" });
  try {
    for (let i = 0; i < 510; i++) {
      deps.store.ensureProject("project-" + i);
      deps.store.upsertCast({ name: "actor-" + i, look: "wardrobe" });
    }
    expect(deps.store.listProjects()).toHaveLength(500);
    expect(deps.store.listCast()).toHaveLength(500);
    expect(deps.store.hasProject("default")).toBe(true);
    for (let i = 0; i < 35; i++) {
      deps.store.createJob({ project: "demo", kind: "generate", engine: "flow-cdp", estimated_credits: 0, payload: {} });
    }
    expect(deps.store.activeCount("demo")).toBe(35);
  } finally { deps.close(); }
});
