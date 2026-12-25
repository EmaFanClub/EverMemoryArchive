import type { EpochMemoryIndexItem, SceneMemoryIndexItem } from "../cognition/types.js";
import type { IndexMigrationPlan } from "./micro-dream-types.js";

function invalid(reason: string): IndexMigrationPlan {
  return { valid: false, reason, nextL1: [], nextMemoryIndex: [], candidateActiveL0: [] };
}

const text = (field: unknown) => typeof field === "string" ? field.trim() : "";
const facts = (field: unknown, fallback: string[] = []) =>
  Array.isArray(field) ? field.map(text).filter(Boolean) : fallback;

/**
 * Validates that a D_1 compression candidate forms a closed, non-destructive migration of the
 * input Memory Index snapshot:
 * - No duplicate or unknown `epochId` / `sceneId`;
 * - Every original active L0 scene appears EITHER exactly once in `candidateL0` (with code-owned
 *   `archiveRef`, `chapter`, and `order` preserved) OR explicitly inside at least one valid
 *   `candidateL1[i].sourceSceneIds`;
 * - Existing rolled-up historical L0 entries are preserved intact (and any previously existing L1
 *   epochs whose `sourceSceneIds` were not folded into new L1 are rejected unless accounted for).
 */
export function planIndexMigration(params: {
  snapshotMemoryIndex: ReadonlyArray<SceneMemoryIndexItem>;
  snapshotL1Index: ReadonlyArray<EpochMemoryIndexItem>;
  rawCandidateL1: ReadonlyArray<Partial<EpochMemoryIndexItem> & { sourceEpochIds?: string[] }>;
  rawCandidateL0: ReadonlyArray<Partial<SceneMemoryIndexItem>>;
}): IndexMigrationPlan {
  const { snapshotMemoryIndex, snapshotL1Index, rawCandidateL1, rawCandidateL0 } = params;

  const originalActiveL0 = snapshotMemoryIndex.filter((m) => !m.rolledUpIntoEpochId);
  const originalRolledUpL0 = snapshotMemoryIndex.filter((m) => Boolean(m.rolledUpIntoEpochId));
  const originalActiveMap = new Map(originalActiveL0.map((item) => [item.sceneId, item]));
  const knownSceneIds = new Set(snapshotMemoryIndex.map((item) => item.sceneId));
  const withArc = new Set(snapshotMemoryIndex.filter(s => s.innerOSArc?.trim()).map(s => s.sceneId));
  const priorArcs = new Set(snapshotL1Index.filter(ep => ep.emotionalEvolutionArc?.trim()).map(ep => ep.epochId));
  const priorL1CoveredSceneIds = new Set<string>();
  for (const ep of snapshotL1Index) {
    for (const sid of ep.sourceSceneIds) {
      priorL1CoveredSceneIds.add(sid);
      knownSceneIds.add(sid);
    }
  }

  // The serving index exposes only a title and scene count for each old epoch.
  // Resolve references from this exact snapshot, not from model-reconstructed IDs.
  const priorEpochs = new Map(snapshotL1Index.map((ep) => [ep.epochId, ep.sourceSceneIds]));
  // 1. Validate & normalize candidate L1 epochs
  const seenEpochIds = new Set<string>();
  const nextL1: EpochMemoryIndexItem[] = [];
  const rolledUpToEpoch = new Map<string, string>();

  for (let idx = 0; idx < rawCandidateL1.length; idx++) {
    const raw = rawCandidateL1[idx];
    const epochId = text(raw?.epochId);
    const summary = text(raw?.summary);
    if (!epochId || !summary) return invalid(`candidate_l1[${idx}] missing required epochId or summary`);
    if (seenEpochIds.has(epochId)) return invalid(`duplicate_epoch_id:${epochId}`);
    seenEpochIds.add(epochId);

    if (raw.sourceEpochIds !== undefined && !Array.isArray(raw.sourceEpochIds)) return invalid("invalid_source_epoch_list");
    if (raw.sourceSceneIds !== undefined && !Array.isArray(raw.sourceSceneIds)) return invalid("invalid_source_scene_list");
    const sourceSceneIds: string[] = [];
    for (const key of raw.sourceEpochIds ?? []) {
      const ids = typeof key === "string" ? priorEpochs.get(key.trim()) : undefined;
      if (!ids) return invalid("unknown_source_epoch_id");
      sourceSceneIds.push(...ids);
    }
    for (const sid of raw.sourceSceneIds ?? []) {
      if (typeof sid !== "string" || !sid.trim()) return invalid("invalid_source_scene_id");
      sourceSceneIds.push(sid.trim());
    }
    if (sourceSceneIds.length === 0) return invalid(`empty_sourceSceneIds:${epochId}`);

    for (const sid of sourceSceneIds) {
      if (!knownSceneIds.has(sid)) return invalid(`unknown_source_scene_id:${sid}`);
      if (rolledUpToEpoch.has(sid)) return invalid(`duplicate_source_scene_id:${sid}`);
      rolledUpToEpoch.set(sid, epochId);
    }

    const hasArc = sourceSceneIds.some(id => withArc.has(id)) ||
      raw.sourceEpochIds?.some(id => priorArcs.has(id.trim()));
    nextL1.push({
      epochId,
      order: idx + 1,
      title: text(raw.title) || epochId,
      timeSpan: text(raw.timeSpan),
      sourceSceneIds,
      summary,
      emotionalEvolutionArc: hasArc ? text(raw.emotionalEvolutionArc) : "",
      consolidatedKeyFacts: facts(raw.consolidatedKeyFacts),
    });
  }

  // 2. Validate & normalize candidate active L0 scenes (preserving code-owned identity/archiveRef)
  const seenActiveSceneIds = new Set<string>();
  const candidateActiveL0: SceneMemoryIndexItem[] = [];

  for (let idx = 0; idx < rawCandidateL0.length; idx++) {
    const raw = rawCandidateL0[idx];
    const sceneId = text(raw?.sceneId);
    const summary = text(raw?.summary);
    if (!sceneId || !summary) return invalid(`candidate_l0[${idx}] missing required sceneId or summary`);
    if (seenActiveSceneIds.has(sceneId)) return invalid(`duplicate_active_scene_id:${sceneId}`);
    const orig = originalActiveMap.get(sceneId);
    if (!orig) return invalid(`unknown_or_non_active_scene_id:${sceneId}`);
    if (rolledUpToEpoch.has(sceneId)) return invalid(`scene_in_both_l0_and_l1:${sceneId}`);
    seenActiveSceneIds.add(sceneId);

    // Code preserves immutable provenance fields (`sceneId`, `order`, `chapter`, `archiveRef`, `scope`).
    candidateActiveL0.push({
      sceneId: orig.sceneId,
      order: orig.order,
      chapter: orig.chapter,
      title: text(raw.title) || orig.title,
      setting: text(raw.setting) || orig.setting,
      summary,
      // Reorganizing an index is not a new observation of the actor.
      innerOSArc: orig.innerOSArc,
      keyFacts: facts(raw.keyFacts, orig.keyFacts),
      archiveRef: orig.archiveRef || `archive://L0/${orig.sceneId}`,
      reflectionScore: orig.reflectionScore,
      ...(orig.scope ? { scope: orig.scope } : {}),
    });
  }

  // 3. Closure check: EVERY original active L0 scene must be accounted for (either active or rolled up)
  const missingActiveIds: string[] = [];
  const newlyRolledUpL0: SceneMemoryIndexItem[] = [];
  for (const orig of originalActiveL0) {
    if (seenActiveSceneIds.has(orig.sceneId)) continue;
    const targetEpochId = rolledUpToEpoch.get(orig.sceneId);
    if (!targetEpochId) {
      missingActiveIds.push(orig.sceneId);
      continue;
    }
    newlyRolledUpL0.push({ ...orig, rolledUpIntoEpochId: targetEpochId });
  }

  if (missingActiveIds.length > 0) return invalid(`unaccounted_active_l0_scenes:${missingActiveIds.join(",")}`);

  // 4. Prior L1 closure check: every scene previously covered by prior L1 epochs must still be covered
  const missingPriorL1Scenes = [...priorL1CoveredSceneIds].filter(
    sid => !rolledUpToEpoch.has(sid) && !seenActiveSceneIds.has(sid),
  );
  if (missingPriorL1Scenes.length) {
    return invalid(`dropped_prior_l1_scenes:${missingPriorL1Scenes.slice(0, 8).join(",")}`);
  }

  // 5. Re-anchor previously rolled-up L0 items to their new epoch ID (if consolidated)
  const migratedPriorRolledUp = originalRolledUpL0.map((orig) => ({
    ...orig,
    rolledUpIntoEpochId: rolledUpToEpoch.get(orig.sceneId) || orig.rolledUpIntoEpochId,
  }));

  if (nextL1.length === 0 && candidateActiveL0.length === 0) return invalid("empty_candidate_index");

  return {
    valid: true,
    nextL1,
    nextMemoryIndex: [...migratedPriorRolledUp, ...newlyRolledUpL0, ...candidateActiveL0],
    candidateActiveL0,
  };
}
