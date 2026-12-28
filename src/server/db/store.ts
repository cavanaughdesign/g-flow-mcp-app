import { edlSchema } from "../schemas.js";
import { isSafeName } from "../media/files.js";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  CastCharacter,
  CreditLedgerEntry,
  ExecutionEngine,
  JobKind,
  JobRecord,
  JobStatus,
  TimelineEdl,
} from "../../shared/types.js";

export const DEFAULT_DATA_DIR =
  process.env.G_FLOW_DATA_DIR ?? join(homedir(), ".g-flow-mcp-app");
export const DEFAULT_OUTPUT_DIR =
  process.env.G_FLOW_OUTPUT_DIR ?? join(homedir(), "g-flow-out");

export class DurableStore {
  private readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(readonly dataDir = DEFAULT_DATA_DIR) {
    this.dbPath = dataDir === ":memory:" ? ":memory:" : join(dataDir, "g-flow.sqlite");
    if (this.dbPath !== ":memory:") {
      mkdirSync(dirname(this.dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA busy_timeout = 3000");
    if (this.dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        name TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        kind TEXT NOT NULL,
        engine TEXT NOT NULL,
        status TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        estimated_credits INTEGER NOT NULL DEFAULT 0,
        actual_credits INTEGER NOT NULL DEFAULT 0,
        idempotency_key TEXT UNIQUE,
        confirmation_digest TEXT,
        payload_json TEXT NOT NULL,
        result_json TEXT,
        error TEXT,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_project_created ON jobs(project, created_at DESC);

      CREATE TABLE IF NOT EXISTS cast_bible (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        look TEXT NOT NULL,
        personality TEXT,
        voice TEXT,
        portrait_path TEXT,
        projects_synced_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS credit_ledger (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        job_id TEXT NOT NULL,
        engine TEXT NOT NULL,
        model TEXT NOT NULL,
        credits INTEGER NOT NULL,
        note TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ledger_created ON credit_ledger(created_at DESC);

      CREATE TABLE IF NOT EXISTS timeline_edls (
        project TEXT PRIMARY KEY,
        edl_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS worker (
        slot INTEGER PRIMARY KEY CHECK(slot = 1), pid INTEGER NOT NULL, job_id TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs(status, created_at);
      CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS project_recent ON projects(updated_at DESC);
      CREATE INDEX IF NOT EXISTS cast_recent ON cast_bible(updated_at DESC);
      CREATE INDEX IF NOT EXISTS cast_name_lower ON cast_bible(LOWER(name));
      CREATE INDEX IF NOT EXISTS ledger_project_recent ON credit_ledger(project, created_at DESC);
      CREATE TABLE IF NOT EXISTS confirmations (
        digest TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        estimated_credits INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed INTEGER NOT NULL DEFAULT 0
      );
    `);

    this.ensureProject("default");
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  hasProject(name: string) {
    return !!this.db.prepare("SELECT 1 FROM projects WHERE name = ?").get(name);
  }

  activeCount(project?: string): number {
    const sql = "SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued','running')";
    const row = project ? this.db.prepare(sql + " AND project = ?").get(this.cleanProject(project))
      : this.db.prepare(sql).get();
    return Number(row?.n);
  }

  // A single local Chrome composer must not be driven by two processes.
  claimNext(): JobRecord | undefined {
    return this.transaction(() => {
      const owner = this.db.prepare("SELECT pid FROM worker").get();
      if (owner) {
        try { process.kill(Number(owner.pid), 0); return; }
        catch (err) { if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err; }
        this.db.exec("DELETE FROM worker");
      }
      this.db.prepare(`UPDATE jobs SET status = 'failed', updated_at = ?, error = ?
        WHERE kind = 'generate' AND status = 'running'`).run(new Date().toISOString(),
        "Interrupted. Check the provider for a possible charge before retrying.");
      const next = this.db.prepare(`SELECT id FROM jobs WHERE status = 'queued' AND kind = 'generate'
        ORDER BY created_at, rowid LIMIT 1`).get();
      if (!next) return;
      const id = String(next.id);
      this.db.prepare("INSERT INTO worker VALUES (1, ?, ?)").run(process.pid, id);
      return this.updateJob(id, { status: "running", note: "Starting generation." });
    });
  }

  releaseWorker(id: string) {
    this.db.prepare("DELETE FROM worker WHERE job_id = ? AND pid = ?").run(id, process.pid);
  }

  private cleanProject(name: string) {
    if (!isSafeName(name.trim())) throw new Error("Invalid project name.");
    return name.trim().replace(/[^\w.-]+/g, "_");
  }

  ensureProject(name: string): string {
    const clean = this.cleanProject(name);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO projects (name, created_at, updated_at) VALUES (?, ?, ?)`,
      )
      .run(clean, now, now);
    return clean;
  }

  listProjects(): string[] {
    const rows = this.db
      .prepare(`SELECT name FROM projects ORDER BY updated_at DESC LIMIT 500`)
      .all() as { name: string }[];
    return rows.map((r) => r.name);
  }

  findJobByIdempotencyKey(key: string): JobRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM jobs WHERE idempotency_key = ?`)
      .get(key) as Record<string, unknown> | undefined;
    return row ? this.mapJob(row) : undefined;
  }

  createJob(input: {
    project: string;
    kind: JobKind;
    engine: ExecutionEngine;
    status?: JobStatus;
    estimated_credits: number;
    idempotency_key?: string;
    confirmation_digest?: string;
    payload: Record<string, unknown>;
    note?: string;
  }): JobRecord {
    const project = this.ensureProject(input.project);
    const now = new Date().toISOString();
    const id = `job-${randomUUID()}`;
    const status = input.status ?? "queued";
    this.db
      .prepare(
        `INSERT INTO jobs (
          id, project, kind, engine, status, progress, estimated_credits, actual_credits,
          idempotency_key, confirmation_digest, payload_json, note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        project,
        input.kind,
        input.engine,
        status,
        input.estimated_credits,
        input.idempotency_key ?? null,
        input.confirmation_digest ?? null,
        JSON.stringify(input.payload),
        input.note ?? null,
        now,
        now,
      );
    this.db
      .prepare(`UPDATE projects SET updated_at = ? WHERE name = ?`)
      .run(now, project);
    return this.getJob(id)!;
  }

  getJob(id: string): JobRecord | undefined {
    const row = this.db
      .prepare(`SELECT * FROM jobs WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapJob(row) : undefined;
  }

  listJobs(project?: string, limit = 50): JobRecord[] {
    const rows = project
      ? (this.db
          .prepare(
            `SELECT * FROM jobs WHERE project = ? ORDER BY created_at DESC LIMIT ?`,
          )
          .all(this.cleanProject(project), limit) as Record<string, unknown>[])
      : (this.db
          .prepare(`SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?`)
          .all(limit) as Record<string, unknown>[]);
    return rows.map((r) => this.mapJob(r));
  }

  updateJob(
    id: string,
    patch: Partial<{
      status: JobStatus;
      progress: number;
      actual_credits: number;
      result: Record<string, unknown>;
      error: string | null;
      note: string | null;
    }>,
  ): JobRecord | undefined {
    const existing = this.getJob(id);
    if (!existing) return undefined;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE jobs SET
          status = ?,
          progress = ?,
          actual_credits = ?,
          result_json = ?,
          error = ?,
          note = ?,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.progress ?? existing.progress,
        patch.actual_credits ?? existing.actual_credits,
        patch.result !== undefined
          ? JSON.stringify(patch.result)
          : existing.result
            ? JSON.stringify(existing.result)
            : null,
        patch.error !== undefined ? patch.error : (existing.error ?? null),
        patch.note !== undefined ? patch.note : (existing.note ?? null),
        now,
        id,
      );
    return this.getJob(id);
  }

  recordCredits(entry: {
    project: string;
    job_id: string;
    engine: ExecutionEngine;
    model: string;
    credits: number;
    note: string;
  }): CreditLedgerEntry {
    const id = `led-${randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO credit_ledger (id, project, job_id, engine, model, credits, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, entry.project, entry.job_id, entry.engine, entry.model, entry.credits, entry.note, now);
    return { id, ...entry, created_at: now };
  }

  getLedgerSummary(project?: string, limit = 25): {
    total_credits_spent: number;
    recent: CreditLedgerEntry[];
  } {
    const sumRow = project
      ? (this.db
          .prepare(`SELECT COALESCE(SUM(credits), 0) AS total FROM credit_ledger WHERE project = ?`)
          .get(project) as { total: number })
      : (this.db
          .prepare(`SELECT COALESCE(SUM(credits), 0) AS total FROM credit_ledger`)
          .get() as { total: number });
    const rows = project
      ? (this.db
          .prepare(`SELECT * FROM credit_ledger WHERE project = ? ORDER BY created_at DESC LIMIT ?`)
          .all(project, limit) as unknown as CreditLedgerEntry[])
      : (this.db
          .prepare(`SELECT * FROM credit_ledger ORDER BY created_at DESC LIMIT ?`)
          .all(limit) as unknown as CreditLedgerEntry[]);
    return { total_credits_spent: Number(sumRow?.total ?? 0), recent: rows };
  }

  upsertCast(input: {
    name: string;
    look: string;
    personality?: string;
    voice?: string;
    portrait_path?: string;
    project?: string;
  }): CastCharacter {
    return this.transaction(() => this.writeCast(input));
  }

  private writeCast(input: Parameters<DurableStore["upsertCast"]>[0]): CastCharacter {
    const now = new Date().toISOString();
    const existing = this.getCastByName(input.name);
    if (existing) {
      const synced = new Set(existing.projects_synced);
      if (input.project) synced.add(input.project);
      this.db
        .prepare(
          `UPDATE cast_bible SET look = ?, personality = ?, voice = ?, portrait_path = ?, projects_synced_json = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          input.look,
          input.personality ?? existing.personality ?? null,
          input.voice ?? existing.voice ?? null,
          input.portrait_path ?? existing.portrait_path ?? null,
          JSON.stringify([...synced]),
          now,
          existing.id,
        );
      return this.getCastByName(input.name)!;
    }
    const id = `cast-${randomUUID()}`;
    const synced = input.project ? [input.project] : [];
    this.db
      .prepare(
        `INSERT INTO cast_bible (id, name, look, personality, voice, portrait_path, projects_synced_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.look,
        input.personality ?? null,
        input.voice ?? null,
        input.portrait_path ?? null,
        JSON.stringify(synced),
        now,
        now,
      );
    return this.getCastByName(input.name)!;
  }

  getCastByName(name: string): CastCharacter | undefined {
    const row = this.db
      .prepare(`SELECT * FROM cast_bible WHERE LOWER(name) = LOWER(?)`)
      .get(name) as Record<string, unknown> | undefined;
    return row ? this.mapCast(row) : undefined;
  }

  listCast(): CastCharacter[] {
    const rows = this.db
      .prepare(`SELECT * FROM cast_bible ORDER BY updated_at DESC LIMIT 500`)
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapCast(r));
  }

  getTimelineEdl(project: string): TimelineEdl {
    const clean = this.ensureProject(project);
    const row = this.db
      .prepare(`SELECT edl_json FROM timeline_edls WHERE project = ?`)
      .get(clean) as { edl_json: string } | undefined;
    if (row) {
      const saved = edlSchema.parse({ edl: JSON.parse(row.edl_json) }).edl;
      if (saved.project !== clean) throw new Error("Stored timeline project mismatch.");
      return saved;
    }
    return {
      project: clean,
      output_name: `${clean}-final.mp4`,
      fps: 24,
      width: 1920,
      height: 1080,
      loudness_lufs: -14,
      duck_music: true,
      music_volume: 0.28,
      music_curve: [
        { at: 0, volume: 1.0 },
        { at: 10, volume: 0.7 },
      ],
      clips: [],
      voice_lines: [],
      updated_at: new Date().toISOString(),
    };
  }

  saveTimelineEdl(edl: TimelineEdl): TimelineEdl {
    edl = edlSchema.parse({ edl }).edl;
    const clean = this.ensureProject(edl.project);
    const updated: TimelineEdl = { ...edl, project: clean, updated_at: new Date().toISOString() };
    this.db
      .prepare(
        `INSERT INTO timeline_edls (project, edl_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(project) DO UPDATE SET edl_json = excluded.edl_json, updated_at = excluded.updated_at`,
      )
      .run(clean, JSON.stringify(updated), updated.updated_at);
    return updated;
  }

  issueConfirmation(action: string, summary: string, estimatedCredits: number, ttlMs = 300_000): string {
    const digest = `cfm-${randomUUID()}`;
    this.db.prepare("DELETE FROM confirmations WHERE consumed = 1 OR expires_at <= ?").run(Date.now());
    if (Number(this.db.prepare("SELECT COUNT(*) AS n FROM confirmations").get()?.n) >= 1000)
      throw new Error("Too many pending previews. Wait for older approvals to expire.");
    const expiresAt = Date.now() + ttlMs;
    this.db
      .prepare(
        `INSERT INTO confirmations (digest, action, summary, estimated_credits, expires_at, consumed)
         VALUES (?, ?, ?, ?, ?, 0)`,
      )
      .run(digest, action, summary, estimatedCredits, expiresAt);
    return digest;
  }

  consumeConfirmation(digest: string, action: string, summary: string, credits: number): boolean {
    return this.db.prepare(`UPDATE confirmations SET consumed = 1
      WHERE digest = ? AND action = ? AND summary = ? AND estimated_credits = ?
      AND consumed = 0 AND expires_at > ?`).run(digest, action, summary, credits, Date.now()).changes === 1;
  }

  close(): void {
    this.db.close();
  }

  private mapJob(row: Record<string, unknown>): JobRecord {
    return {
      id: String(row.id),
      project: String(row.project),
      kind: row.kind as JobKind,
      engine: row.engine as ExecutionEngine,
      status: row.status as JobStatus,
      progress: Number(row.progress ?? 0),
      estimated_credits: Number(row.estimated_credits ?? 0),
      actual_credits: Number(row.actual_credits ?? 0),
      idempotency_key: row.idempotency_key ? String(row.idempotency_key) : undefined,
      confirmation_digest: row.confirmation_digest ? String(row.confirmation_digest) : undefined,
      payload: JSON.parse(String(row.payload_json)),
      result: row.result_json ? JSON.parse(String(row.result_json)) : undefined,
      error: row.error ? String(row.error) : undefined,
      note: row.note ? String(row.note) : undefined,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  private mapCast(row: Record<string, unknown>): CastCharacter {
    return {
      id: String(row.id),
      name: String(row.name),
      look: String(row.look),
      personality: row.personality ? String(row.personality) : undefined,
      voice: row.voice ? String(row.voice) : undefined,
      portrait_path: row.portrait_path ? String(row.portrait_path) : undefined,
      projects_synced: JSON.parse(String(row.projects_synced_json ?? "[]")),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }
}
