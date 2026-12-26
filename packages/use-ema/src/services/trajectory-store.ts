import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type TurnKind = "chat" | "idle" | "thought" | "commitment" | "self_activity" | "defer";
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
const capabilityNames = [
  "post",
  "act",
  "recall",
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
function capability(toolName: string): Capability {
  if (toolName === "mcp__ema__post") return "post";
  if (toolName === "mcp__ema__act") return "act";
  if (toolName === "mcp__ema__recall") return "recall";
  return "other";
}
export function decodeAttempts(s: unknown): Attempt[] {
  try {
    const a = JSON.parse(String(s));
    if (!Array.isArray(a)) return [];
    return a
      .slice(0, 24)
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
      .slice(0, 24)
      .map((o) => ({ name: capability(o.toolName), blocked: o.decision === "deny" }));
    const bounded = (n: number) => Math.max(0, Math.min(10000, Math.trunc(n)));
    db = new DatabaseSync(join(dir, "trajectory.sqlite"));
    db.exec(
      "PRAGMA busy_timeout=150; CREATE TABLE IF NOT EXISTS turns(route TEXT NOT NULL,started INTEGER NOT NULL,ended INTEGER NOT NULL,kind TEXT NOT NULL,received INTEGER NOT NULL,posted INTEGER NOT NULL,shown INTEGER NOT NULL,reaction INTEGER NOT NULL,failed INTEGER NOT NULL,actions TEXT NOT NULL,wake TEXT UNIQUE); CREATE INDEX IF NOT EXISTS turns_time ON turns(ended DESC);",
    );
    db.exec("BEGIN IMMEDIATE");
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
    db.prepare("DELETE FROM turns WHERE ended < ?").run(m.ended - 90 * 86400000);
    db.exec(
      "DELETE FROM turns WHERE rowid IN (SELECT rowid FROM turns ORDER BY ended DESC,rowid DESC LIMIT -1 OFFSET 6000); COMMIT",
    );
  } catch {
    /* Optional telemetry must never fail an actor turn. */
  } finally {
    try {
      db?.close();
    } catch {}
  }
}
