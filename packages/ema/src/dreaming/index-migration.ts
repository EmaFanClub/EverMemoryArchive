import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "#actor/cognition/types.js";
import type { IndexMigrationPlan } from "./micro-dream-types.js";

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
