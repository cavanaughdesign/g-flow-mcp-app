import { safeError } from "../errors.js";
import { setTimeout as sleep } from "node:timers/promises";
import { EventEmitter } from "node:events";
import type { DurableStore } from "../db/store.js";
import type { JobRecord, SceneSpec } from "../../shared/types.js";
import { extractVideoFrame } from "../media/frames.js";
import type { FlowCdpDriver } from "./flow-cdp/driver.js";
import type { GeminiCloudEngine } from "./gemini-cloud/client.js";

export interface JobEvent {
  type: "job_updated";
  job: JobRecord;
}

export class DurableJobRunner extends EventEmitter {
  private draining?: Promise<void>;
  private stopping = false;
  private readonly stopSignal = new AbortController();
  private readonly pauseMinMs = Number(process.env.G_FLOW_PAUSE_MIN_S ?? 25) * 1000;
  private readonly pauseMaxMs = Number(process.env.G_FLOW_PAUSE_MAX_S ?? 55) * 1000;

  constructor(
    private readonly store: DurableStore,
    private readonly flowDriver: FlowCdpDriver,
    private readonly cloudEngine: GeminiCloudEngine,
  ) {
    super();
    if (!(this.pauseMinMs >= 0 && this.pauseMaxMs >= this.pauseMinMs && this.pauseMaxMs <= 86_400_000))
      throw new Error("Invalid G_FLOW_PAUSE_MIN_S or G_FLOW_PAUSE_MAX_S.");
  }

  start() {
    if (this.draining || this.stopping) return;
    this.draining = Promise.resolve().then(async () => {
      while (!this.stopping) {
        const job = this.store.claimNext();
        if (!job) break;
        try {
          this.emitUpdate(job);
          await this.executeJob(job);
        } finally {
          this.store.releaseWorker(job.id);
        }
      }
    }).catch((err) => {
      console.error(JSON.stringify({ event: "queue_error", code: err?.code ?? "worker_failure" }));
    }).finally(() => { this.draining = undefined; });
  }

  async stop() {
    this.stopping = true;
    this.stopSignal.abort();
    await this.draining;
  }

  cancel(jobId: string) {
    return this.transition(jobId, ["queued", "awaiting_confirmation"], "cancelled");
  }

  retry(jobId: string) {
    const updated = this.transition(jobId, ["failed", "awaiting_user_browser_action"], "queued");
    if (updated) this.start();
    return updated;
  }

  private transition(id: string, allowed: string[], status: "queued" | "cancelled") {
    const updated = this.store.transaction(() => {
      const job = this.store.getJob(id);
      if (!job) return;
      if (!allowed.includes(job.status)) throw new Error(`Job ${id} is ${job.status} and cannot become ${status}.`);
      return this.store.updateJob(id, {
        status, error: null,
        note: status === "queued" ? "Resuming unfinished scenes." : "Cancelled before execution.",
      });
    });
    if (updated) this.emitUpdate(updated);
    return updated;
  }

  private emitUpdate(job: JobRecord): void {
    if (job.status !== "running" || job.note === "Starting generation.") {
      console.error(JSON.stringify({ event: "job_updated", id: job.id, status: job.status, engine: job.engine }));
    }
    this.emit("job_updated", { type: "job_updated", job } satisfies JobEvent);
  }

  private async executeJob(job: JobRecord): Promise<void> {
    const scenes = (job.payload.scenes as SceneSpec[] | undefined) ?? [];
    type Output = { index: number; output_path: string; prompt_used: string; interaction_id?: string };
    const outputs: Output[] = Array.isArray(job.result?.outputs) ? [...job.result.outputs] : [];
    let totalCredits = job.actual_credits;

    try {
      if (!scenes.length || !job.payload.fingerprint)
        throw new Error("Legacy job without a verified request. Check previous charges and submit a fresh request.");
      for (let i = outputs.length; i < scenes.length; i++) {
        let scene = scenes[i];
        const basePct = Math.floor((i / Math.max(1, scenes.length)) * 100);
        const onProgress = (subPct: number, note: string) => {
          const overall = Math.min(99, basePct + Math.floor(subPct / Math.max(1, scenes.length)));
          const u = this.store.updateJob(job.id, { progress: overall, note });
          if (u) this.emitUpdate(u);
        };

        if (this.stopping) throw new Error("Stopped between scenes. Retry to resume.");

        // Resolve chain_previous and .mp4 frame extraction locally before dispatch
        if (scene.chain_previous && outputs.length > 0 && !scene.first_frame) {
          const prevPath = outputs[outputs.length - 1].output_path;
          scene = { ...scene, first_frame: prevPath };
        }
        if (scene.first_frame && /\.mp4$/i.test(scene.first_frame)) {
          onProgress(5, "Extracting opening frame from video clip");
          const extracted = await extractVideoFrame(
            job.project,
            scene.first_frame,
            scene.first_frame_at !== undefined ? { mode: "at", seconds: scene.first_frame_at } : { mode: "last" },
          );
          scene = { ...scene, first_frame: extracted };
        }
        if (scene.last_frame && /\.mp4$/i.test(scene.last_frame)) {
          onProgress(8, "Extracting closing frame from video clip");
          const extracted = await extractVideoFrame(job.project, scene.last_frame, { mode: "first" });
          scene = { ...scene, last_frame: extracted };
        }

        const res = scene.engine === "gemini-cloud"
          ? await this.cloudEngine.generateSceneCloud(job.project, scene, onProgress)
          : await this.flowDriver.generateScene(job.project, scene, onProgress);
        const credits = "credits_used" in res ? res.credits_used : 0;
        const output: Output = {
          index: scene.index,
          output_path: res.output_path,
          prompt_used: res.prompt_used,
          ...("interaction_id" in res && res.interaction_id ? { interaction_id: res.interaction_id } : {}),
        };
        // Ledger and resume cursor advance together, before cooldown or another dispatch.
        this.store.transaction(() => {
          if (credits > 0) this.store.recordCredits({
            project: job.project, job_id: job.id, engine: scene.engine,
            model: scene.model ?? "Omni 1.2 Flash", credits,
            note: `Scene ${scene.index} · Flow quote at submission`,
          });
          this.store.updateJob(job.id, {
            result: { outputs: [...outputs, output] }, actual_credits: totalCredits + credits,
          });
        });
        totalCredits += credits;
        outputs.push(output);
        if (scene.engine === "flow-cdp" && i < scenes.length - 1 && !this.stopping) {
          const delay = this.pauseMinMs + Math.floor(Math.random() * (this.pauseMaxMs - this.pauseMinMs));
          onProgress(100, `Cooldown (${Math.round(delay / 1000)}s) before next scene`);
          await sleep(delay, undefined, { signal: this.stopSignal.signal });
        }
      }

      const done = this.store.updateJob(job.id, {
        status: "done",
        progress: 100,
        actual_credits: totalCredits,
        result: { outputs },
        note: `Completed ${outputs.length} scene(s).`,
      })!;
      this.emitUpdate(done);
    } catch (err) {
      const code = (err as Error & { code?: string })?.code;
      const message = safeError(err);
      const failed = this.store.updateJob(job.id, {
        status: code === "HUMAN_ACTION_REQUIRED" ? "awaiting_user_browser_action" : "failed",
        error: message,
        actual_credits: totalCredits,
        result: outputs.length ? { outputs } : undefined,
        note:
          code === "HUMAN_ACTION_REQUIRED"
            ? "Check the active Flow project and composer settings in Chrome."
            : "Execution failed.",
      })!;
      this.emitUpdate(failed);
    }
  }
}
