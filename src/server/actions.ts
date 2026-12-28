import { randomUUID, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { generateSchema } from "./schemas.js";
import { localInput } from "./media/files.js";
import { estimateSceneCredits } from "../shared/techniques.js";
import type { ServerDependencies } from "./services.js";

export function generate(deps: ServerDependencies, raw: unknown) {
  const args = generateSchema.parse(raw);
  const store = deps.store;

  const scenes = args.scenes.map((s, i) => {
    const estimate = estimateSceneCredits(s);
    if (s.max_credits !== undefined && estimate > s.max_credits) {
      throw new Error(`Scene ${i + 1} exceeds max_credits (${estimate} estimated).`);
    }
    if ((s.variants ?? 1) !== 1) {
      throw new Error("Only one output per scene (variants: 1) is supported.");
    }
    if (s.type === "image" && (s.resolution || s.duration)) {
      throw new Error("Duration and video resolution are not supported on images.");
    }
    if (s.engine === "flow-cdp" && (s.first_frame || s.last_frame || s.reference_images?.length || s.chain_previous || s.reference_previous)) {
      throw new Error("Frame pinning, reference_images, and chaining are supported on engine 'gemini-cloud' (Omni 1.2 Flash).");
    }
    if (s.engine === "gemini-cloud" && s.type === "video" && s.aspect_ratio && !["16:9", "9:16"].includes(s.aspect_ratio)) {
      throw new Error("Cloud video requires 16:9 or 9:16.");
    }
    if (s.first_frame && s.last_frame && (s.duration ?? 8) > 10) {
      throw new Error("First-and-last-frame interpolation supports durations up to 10s.");
    }

    // Validate any local frame/reference paths eagerly before enqueueing
    const firstFrame = s.first_frame ? localInput(s.first_frame) : undefined;
    const lastFrame = s.last_frame ? localInput(s.last_frame) : undefined;
    const refImages = (s.reference_images ?? []).map((p) => localInput(p));

    // Inject Cast Vault character bibles & portraits when character_names are specified
    let prompt = s.prompt;
    if (s.character_names?.length) {
      const castDetails: string[] = [];
      for (const name of s.character_names) {
        const cast = store.getCastByName(name);
        if (!cast) throw new Error(`Character "${name}" was not found in Cast Vault.`);
        castDetails.push(`${cast.name}: ${cast.look}`);
        if (s.engine === "gemini-cloud" && cast.portrait_path && existsSync(cast.portrait_path) && refImages.length < 6) {
          refImages.push(localInput(cast.portrait_path));
        }
      }
      prompt = `${prompt} [Characters: ${castDetails.join("; ")}]`;
    }

    if (refImages.length + (firstFrame ? 1 : 0) + (lastFrame ? 1 : 0) > 6) {
      throw new Error("At most 6 total input images (frames + reference_images) are supported per scene.");
    }

    return {
      ...s,
      prompt,
      first_frame: firstFrame,
      last_frame: lastFrame,
      reference_images: refImages.length ? refImages : undefined,
      max_credits: s.max_credits ?? Math.max(25, estimate),
    };
  });

  const credits = scenes.reduce((sum, s) => sum + estimateSceneCredits(s), 0);
  const fingerprint = createHash("sha256").update(JSON.stringify([args.project, scenes, credits])).digest("hex");

  const result = store.transaction(() => {
    const prior = args.idempotency_key && store.findJobByIdempotencyKey(args.idempotency_key);
    if (prior) {
      if (prior.payload.fingerprint !== fingerprint) {
        throw new Error("Idempotency key already used for a different request.");
      }
      return { job: prior };
    }
    if (
      credits > args.auto_approve_credits &&
      !(args.confirmation_digest && store.consumeConfirmation(args.confirmation_digest, "flow_generate", fingerprint, credits))
    ) {
      return {
        view: "confirmation",
        needs_confirmation: true,
        confirmation_digest: store.issueConfirmation("flow_generate", fingerprint, credits),
        estimated_credits: credits,
        project: args.project,
        scene_count: scenes.length,
      };
    }
    if (store.activeCount() >= 100) throw new Error("Generation queue full. Wait for active jobs to finish.");
    const job = store.createJob({
      project: args.project,
      engine: scenes[0].engine,
      kind: "generate",
      estimated_credits: credits,
      idempotency_key: args.idempotency_key,
      payload: { fingerprint, scenes: scenes.map((s, i) => ({ ...s, id: randomUUID(), index: i + 1 })) },
      note: `Queued ${scenes.length} scene(s).`,
    });
    return { job };
  });

  if (result.job?.status === "queued") deps.runner.start();
  return result;
}
