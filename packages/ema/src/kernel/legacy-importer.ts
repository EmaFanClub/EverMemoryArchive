import fs from "node:fs";
import path from "node:path";

export interface LegacySnapshotImportSummary {
  actorId: number;
  name: string;
  enabled: boolean;
  messageCount: number;
  shortTermMemories: number;
  longTermMemories: number;
  messages: Array<{ role: "user" | "assistant"; text: string; timestamp?: number }>;
  memories: string[];
}

/**
 * Strictly read-only parser for an exported `mongo.ejson` snapshot file.
 * Refuses live `.ema_dev/runtime/mongodb` binary dbpath files to keep protected live storage untouched.
 */
export function inspectLegacyEjsonSnapshot(
  snapshotPath: string,
  targetActorId = 1,
): LegacySnapshotImportSummary {
  const resolved = path.resolve(snapshotPath);
  if (
    resolved.includes(`${path.sep}.ema_dev${path.sep}runtime${path.sep}mongodb`) &&
    !resolved.includes(`${path.sep}mongo-snapshots${path.sep}`)
  ) {
    throw new Error("Refusing direct read of live .ema_dev/runtime/mongodb dbpath; supply a snapshot mongo.ejson file.");
  }
  const stat = fs.statSync(resolved);
  const real = fs.realpathSync(resolved);
  if (
    real.includes(`${path.sep}.ema_dev${path.sep}runtime${path.sep}mongodb`) &&
    !real.includes(`${path.sep}mongo-snapshots${path.sep}`)
  ) {
    throw new Error("Refusing direct read of live .ema_dev/runtime/mongodb dbpath (resolved realpath); supply a snapshot mongo.ejson file.");
  }
  if (!stat.isFile()) {
    throw new Error(`Snapshot file not found: ${resolved}`);
  }
  const raw = JSON.parse(fs.readFileSync(resolved, "utf8")) as Record<string, unknown>;
  const collections = (
    raw.collections && typeof raw.collections === "object"
      ? raw.collections
      : raw
  ) as Record<string, unknown>;

  const listOf = (name: string): Array<Record<string, unknown>> => {
    const val = collections[name];
    return Array.isArray(val) ? (val as Array<Record<string, unknown>>) : [];
  };

  const actors = listOf("actors");
  const actor = actors.find((a) => Number(a.id) === targetActorId);
  if (!actor) {
    throw new Error(`Actor id=${targetActorId} not found in snapshot.`);
  }

  const msgs = listOf("conversation_messages")
    .filter((m) => Number(m.actorId ?? targetActorId) === targetActorId)
    .slice(-50)
    .map((m) => ({
      role: (m.kind === "user" || m.role === "user" ? "user" : "assistant") as "user" | "assistant",
      text: extractText(m.contents ?? m.content ?? ""),
      timestamp: typeof m.time === "number" ? m.time : undefined,
    }))
    .filter((m) => m.text.length > 0);

  const stms = listOf("short_term_memories").filter(
    (x) => Number(x.actorId ?? targetActorId) === targetActorId,
  );
  const ltms = listOf("long_term_memories").filter(
    (x) => Number(x.actorId ?? targetActorId) === targetActorId,
  );

  const memories = [
    ...ltms.map((x) => String(x.summary ?? x.content ?? "").trim()),
    ...stms.slice(-15).map((x) => String(x.summary ?? x.content ?? "").trim()),
  ].filter(Boolean);

  return {
    actorId: targetActorId,
    name: String(actor.canonicalName ?? actor.name ?? `actor-${targetActorId}`),
    enabled: Boolean(actor.enabled),
    messageCount: msgs.length,
    shortTermMemories: stms.length,
    longTermMemories: ltms.length,
    messages: msgs,
    memories,
  };
}

function extractText(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (Array.isArray(val)) {
    return val
      .map((item) =>
        item && typeof item === "object" && "text" in item
          ? String((item as { text?: unknown }).text ?? "")
          : "",
      )
      .filter(Boolean)
      .join("\n")
      .trim();
  }
  return "";
}
