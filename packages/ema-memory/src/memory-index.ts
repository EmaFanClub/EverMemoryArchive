import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "./records.js";
import type { ColdArchiveEntry } from "./archive/verbatim.js";

/** A mixed epoch can't be shown as a whole. Fall back to its own visible
 * children, never the other sources, a missing parent or an orphan. */
export function* rollups(epochs: EpochMemoryIndexItem[], parents: Map<string, string>) {
  for (const ep of epochs) {
    if (!ep?.epochId || !Array.isArray(ep.sourceSceneIds) || !ep.sourceSceneIds.length) continue;
    const visible = (id: string) => parents.get(id) === ep.epochId;
    if (ep.sourceSceneIds.every(visible)) yield ep;
    else yield* ep.sourceSceneIds.filter(visible);
  }
}

/** The installed agent prefix is shared by every audience. Only authored
 * background belongs there, never live dialogue (including older unscoped D0). */
export function prefixMemory(index: SceneMemoryIndexItem[], epochs: EpochMemoryIndexItem[] = []) {
  const authored = index.filter(m => !m.scope && m.chapter !== "live_runtime" && !m.sceneId.startsWith("live_"));
  const parents = new Map(authored.map(m => [m.sceneId, m.rolledUpIntoEpochId ?? ""]));
  const l1MemoryIndex: EpochMemoryIndexItem[] = [];
  const separate = new Set<string>();
  for (const item of rollups(epochs, parents)) {
    if (typeof item === "string") separate.add(item);
    else l1MemoryIndex.push(item);
  }
  const memoryIndex = authored.map(m => separate.has(m.sceneId) ? { ...m, rolledUpIntoEpochId: undefined } : m);
  return { memoryIndex, l1MemoryIndex };
}

export function isPrivateMemoryScope(scope?: string): boolean {
  if (!scope || typeof scope !== "string") return false;
  const s = scope.trim().toLowerCase();
  return s.includes(":c2c:") || s.startsWith("private:") || s.includes(":dm:");
}

/**
 * Formats the In-Context MemoryIndex (supporting both L1 Epoch rollups and L0 Scene indices)
 * into a compact Markdown block.
 */
export function formatMemoryIndexMarkdown(
  memoryIndex: SceneMemoryIndexItem[],
  l1MemoryIndex: EpochMemoryIndexItem[] = [],
): string {
  const activeL0 = memoryIndex.filter((m) => !m.rolledUpIntoEpochId);

  if (l1MemoryIndex.length === 0 && activeL0.length === 0) {
    return "（当前尚无已归档的场景记忆，处于初遇/序章阶段。）";
  }

  const lines: string[] = [];

  if (l1MemoryIndex.length > 0) {
    lines.push(`### A. 阶段汇总记忆 (Level-1 Epoch MemoryIndex — 共 ${l1MemoryIndex.length} 卷)`);
    for (const ep of l1MemoryIndex) {
      const facts =
        ep.consolidatedKeyFacts && ep.consolidatedKeyFacts.length > 0
          ? ` | 核心沉淀: ${ep.consolidatedKeyFacts.join("；")}`
          : "";
      lines.push(
        `- **[${ep.epochId} | ${ep.title} (${ep.timeSpan}, 涵盖 ${ep.sourceSceneIds.length} 幕)]**: ${ep.summary} *(心境演进: ${ep.emotionalEvolutionArc})*${facts}`,
      );
    }
    if (activeL0.length > 0) {
      lines.push("");
      lines.push(`### B. 近期具体场景记忆 (Level-0 Scene MemoryIndex — 共 ${activeL0.length} 幕)`);
    }
  }

  for (const item of activeL0) {
    const facts =
      item.keyFacts && item.keyFacts.length > 0 ? ` | 关键记忆: ${item.keyFacts.join("；")}` : "";
    const privacyTag = isPrivateMemoryScope(item.scope) ? " · 私域" : "";
    lines.push(
      `- **[${item.sceneId} | ${item.title} (${item.setting}${privacyTag})]**: ${item.summary} *(内心OS: ${item.innerOSArc})*${facts}`,
    );
  }

  return lines.join("\n");
}

export const DEFAULT_D1_MAX_INDEX_BYTES = 32 * 1024;
export const DEFAULT_D1_TARGET_INDEX_BYTES = 24 * 1024;

export function measureMemoryIndexBytes(scenes: SceneMemoryIndexItem[], epochs: EpochMemoryIndexItem[] = []) {
  return Buffer.byteLength(formatMemoryIndexMarkdown(scenes, epochs));
}

export interface DreamSampleSelector {
  readonly id: string;
  select(records: readonly ColdArchiveEntry[], count: number): ColdArchiveEntry[];
}

export class RandomTrajectorySelector implements DreamSampleSelector {
  readonly id = "random-trajectory-selector";
  private readonly rng: () => number;
  constructor(rng = Math.random) { this.rng = rng; }

  select(records: readonly ColdArchiveEntry[], count: number) {
    return this.draw(records, count);
  }

  draw<T>(records: readonly T[], count: number) {
    const copy = [...records];
    const n = Math.max(0, Math.min(count, copy.length));
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(this.rng() * (copy.length - i));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, n);
  }
}

export interface IndexMigrationPlan {
  valid: boolean;
  reason?: string;
  nextL1: EpochMemoryIndexItem[];
  nextMemoryIndex: SceneMemoryIndexItem[];
  candidateActiveL0: SceneMemoryIndexItem[];
}

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const facts = (value: unknown, fallback: string[] = []) =>
  Array.isArray(value) ? value.map(text).filter(Boolean) : fallback;

export function planIndexMigration(input: {
  snapshotMemoryIndex: readonly SceneMemoryIndexItem[];
  snapshotL1Index: readonly EpochMemoryIndexItem[];
  rawCandidateL1: ReadonlyArray<Partial<EpochMemoryIndexItem> & {sourceEpochIds?: string[]}>;
  rawCandidateL0: ReadonlyArray<Partial<SceneMemoryIndexItem>>;
}): IndexMigrationPlan {
  const invalid = (reason: string) => ({valid: false, reason, nextL1: [], nextMemoryIndex: [], candidateActiveL0: []});
  const {snapshotMemoryIndex: scenes, snapshotL1Index: epochs} = input;
  const prior = new Map(epochs.map(e => [e.epochId, e]));
  const originals = new Map(scenes.map(s => [s.sceneId, s]));
  const archived = new Set(epochs.flatMap(e => e.sourceSceneIds));
  const owner = new Map<string, string>();
  const nextL1: EpochMemoryIndexItem[] = [];
  const epochIds = new Set<string>();

  // Expand prior epochs from the snapshot. Older callers may name their members directly.
  for (const [i, raw] of input.rawCandidateL1.entries()) {
    const epochId = text(raw?.epochId), summary = text(raw?.summary);
    if (!epochId || !summary) return invalid(`candidate_l1[${i}] missing required epochId or summary`);
    if (epochIds.has(epochId)) return invalid("duplicate_epoch_id:" + epochId);
    epochIds.add(epochId);
    const {sourceEpochIds = [], sourceSceneIds: added = []} = raw;
    if (!Array.isArray(sourceEpochIds)) return invalid("invalid_source_epoch_list");
    if (!Array.isArray(added)) return invalid("invalid_source_scene_list");
    const sourceSceneIds: string[] = [];
    let hasArc = false;
    for (const id of sourceEpochIds) {
      const old = prior.get(text(id));
      if (!old) return invalid("unknown_source_epoch_id");
      for (const scene of old.sourceSceneIds) sourceSceneIds.push(scene);
      hasArc ||= !!old.emotionalEvolutionArc?.trim();
    }
    for (const scene of added) sourceSceneIds.push(text(scene));
    if (!sourceSceneIds.length) return invalid("empty_sourceSceneIds:" + epochId);
    for (const id of sourceSceneIds) {
      if (!id) return invalid("invalid_source_scene_id");
      if (!originals.has(id) && !archived.has(id)) return invalid("unknown_source_scene_id:" + id);
      if (owner.has(id)) return invalid("duplicate_source_scene_id:" + id);
      owner.set(id, epochId);
      hasArc ||= !!originals.get(id)?.innerOSArc?.trim();
    }
    nextL1.push({
      epochId, order: i + 1, title: text(raw.title) || epochId, timeSpan: text(raw.timeSpan), summary,
      sourceSceneIds, emotionalEvolutionArc: hasArc ? text(raw.emotionalEvolutionArc) : "",
      consolidatedKeyFacts: facts(raw.consolidatedKeyFacts),
    });
  }

  const active = new Map<string, SceneMemoryIndexItem>();
  for (const [i, raw] of input.rawCandidateL0.entries()) {
    const id = text(raw?.sceneId), summary = text(raw?.summary);
    if (!id || !summary) return invalid(`candidate_l0[${i}] missing required sceneId or summary`);
    const old = originals.get(id);
    if (!old || old.rolledUpIntoEpochId) return invalid("unknown_or_non_active_scene_id:" + id);
    if (active.has(id)) return invalid("duplicate_active_scene_id:" + id);
    if (owner.has(id)) return invalid("scene_in_both_l0_and_l1:" + id);
    // The model may edit only these four fields, never the source, speaker or observed OS.
    active.set(id, {
      ...old, summary, title: text(raw.title) || old.title, setting: text(raw.setting) || old.setting,
      keyFacts: facts(raw.keyFacts, old.keyFacts), archiveRef: old.archiveRef || "archive://L0/" + id,
    });
  }

  const covered = (id: string) => owner.has(id) || active.has(id);
  const missing = scenes.filter(s => !s.rolledUpIntoEpochId && !covered(s.sceneId));
  if (missing.length) return invalid("unaccounted_active_l0_scenes:" + missing.map(s => s.sceneId).join(","));
  const dropped = [...archived].filter(id => !covered(id));
  if (dropped.length) return invalid("dropped_prior_l1_scenes:" + dropped.slice(0, 8).join(","));
  if (!nextL1.length && !active.size) return invalid("empty_candidate_index");
  const candidateActiveL0 = [...active.values()];
  const history = scenes.filter(s => !active.has(s.sceneId)).map(s =>
    ({...s, rolledUpIntoEpochId: owner.get(s.sceneId) ?? s.rolledUpIntoEpochId}));
  return {valid: true, nextL1, nextMemoryIndex: [...history, ...candidateActiveL0], candidateActiveL0};
}
