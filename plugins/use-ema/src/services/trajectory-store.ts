import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const turnKinds = ["chat", "idle", "thought", "commitment", "self_activity", "defer"] as const;
export type TurnKind = typeof turnKinds[number];

export function turnKind(value: unknown): TurnKind | "other" {
  return turnKinds.find(kind => kind === value) ?? "other";
}

export interface TurnMeta {
  world: string;
  channel: string;
  kind: TurnKind;
  started: number;
  ended: number;
  received: number;
  posted: number;
  shown: number;
  preview: boolean;
  failed: boolean;
  wakeId?: string;
  reaction?: boolean;
}
type Observation = { toolName: string; decision?: "allow" | "deny" };
const tools = ["post", "act", "recall"] as const;
const capabilityNames = [
  ...tools,
  "other",
  // Old entries remain readable; new turns never infer a capability from argv.
  "browse",
  "inspect",
  "watch",
  "listen",
  "sticker",
  "save",
  "memory",
  "memo",
  "plan",
] as const;
export type Capability = (typeof capabilityNames)[number];
export type Attempt = { name: Capability; blocked: boolean };
const key = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const trailRoute = (world: string, channel: string) => key(["route", world, channel]);
export const trailWake = (id: string) => key(["wake", id]);

// The classifier only emits a short enum. No command strings, tool outputs,
// private arguments, assistant drafts, prompts or reasoning cross this boundary.
const attemptLimit = 24;
const capabilities = new Map(tools.map((name) => ["mcp__ema__" + name, name]));
export function decodeAttempts(s: unknown): Attempt[] {
  try {
    const a = JSON.parse(String(s));
    if (!Array.isArray(a)) return [];
    return a
      .slice(0, attemptLimit)
      .filter((x) => x && capabilityNames.includes(x.name))
      .map((x) => ({ name: x.name, blocked: x.blocked === true }));
  } catch {
    return [];
  }
}
export function noteTurn(dir: string, m: TurnMeta, calls: readonly Observation[] = []): void {
  if (m.preview || !m.channel || !m.world) return;
  let db: DatabaseSync | undefined;
  try {
    const actions = calls
      .slice(0, attemptLimit)
      .map((o) => ({ name: capabilities.get(o.toolName) ?? "other", blocked: o.decision === "deny" }));
    const bounded = (n: number) => Math.max(0, Math.min(10000, Math.trunc(n)));
    db = new DatabaseSync(join(dir, "trajectory.sqlite"), { timeout: 150 });
    db.exec("BEGIN IMMEDIATE");
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND tbl_name='turns' AND name='turns_time'").get()) {
      db.exec(`CREATE TABLE IF NOT EXISTS turns(
        route TEXT NOT NULL,started INTEGER NOT NULL,ended INTEGER NOT NULL,kind TEXT NOT NULL,
        received INTEGER NOT NULL,posted INTEGER NOT NULL,shown INTEGER NOT NULL,
        reaction INTEGER NOT NULL,failed INTEGER NOT NULL,actions TEXT NOT NULL,wake TEXT UNIQUE);
        CREATE INDEX turns_time ON turns(ended DESC)`);
    }
    db.prepare("INSERT OR IGNORE INTO turns VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
      trailRoute(m.world, m.channel),
      m.started,
      m.ended,
      m.kind,
      bounded(m.received),
      bounded(m.posted),
      bounded(m.shown),
      Number(Boolean(m.reaction)),
      Number(m.failed),
      JSON.stringify(actions),
      m.wakeId ? trailWake(m.wakeId) : null,
    );
    db.prepare(`DELETE FROM turns WHERE ended < ? OR rowid IN (
      SELECT rowid FROM turns ORDER BY ended DESC,rowid DESC LIMIT -1 OFFSET 6000
    )`).run(m.ended - 90 * 86400000);
    db.exec("COMMIT");
  } catch {
    /* Optional telemetry must never fail an actor turn. */
  } finally {
    try {
      db?.close();
    } catch {}
  }
}
