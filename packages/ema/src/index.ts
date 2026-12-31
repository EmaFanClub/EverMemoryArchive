/**
 * @prism-shadow/EverMemoryArchive — shared Node API for EMA and its plugins.
 */

export * from "#world/interfaces.js";
export * from "#world/world-access.js";
export * from "#world/world-actions.js";
export { planDetail, planEvidence, type PlanDetail, type PlanEvidence, type PlanResult } from "#world/action-plan.js";
export * from "#world/world-state.js";
export * from "#world/world-media.js";
export * from "#actor/archive-writer.js";
export { ActorStore, ActorStoreError, ACTOR_STORE_FILE, type ActorStoreChat, type ActorMessage } from "#actor/actor-store.js";
export * from "#world/cognition/lingering.js";
export type { AccessPartition } from "#world/access-store.js";
export * from "#world/channel.js";
export * from "#actor/contact.js";
export * from "#cognition/speaker.js";
export * from "#world/router.js";
export { SimpleEmaInputBatcher, type EmaBatcherOptions, type InboxAttention } from "#cognition/input-batcher.js";
export { EmaChannelDeferManager, type ChannelDeferEntry, type ChannelDeferScheduleResult } from "#cognition/channel-defer.js";
export { ContextPerception, type ContextTurn } from "#cognition/context-perception.js";
export {
  escapeXml, formatBatchToXml, MAX_OBSERVER_CONTEXT_MESSAGES, validateInputXml, type FormatBatchXmlOptions,
} from "#cognition/input-xml.js";
export type { ContextStage, InboxMode, InboxBasis, InboxStage, InboxRoute, InboxEvent } from "#cognition/inbox-store.js";
export { inboxModeFor, recordInboxReceipt } from "#cognition/inbox-store.js";
export * from "#cognition/media-scratchpad.js";
export * from "#world/worlds/sqlite-store.js";
export * from "#world/worlds/party.js";
export { postWorldMessages } from "#world/world-post.js";

export * from "#penguin";
export { requireStringArray, parseStringRecord, resolveConfigRelativePath } from "#core/config.js";
export { splitList, worldDbPath, worldSection, worldStringList } from "#world/settings.js";
export type { EmaPersonaActivityConfig, EmaActivitiesConfig } from "#actor/activities/config.js";
export type { EmaPersonaModelOverride, EmaModelConfig } from "#penguin/model.js";
export type { EmaGlobalSandboxConfig } from "#penguin/sandbox-policy.js";
export * from "#penguin/paths.js";
export * from "#penguin/project.js";
export * from "#penguin/project-write.js";
export * from "#penguin/sandbox.js";
export * from "#cognition/profile.js";
export { dialogueForRoute } from "#actor/activities/config.js";
export { memoryModelsFor } from "#penguin/model.js";
export { readRegularFileBounded } from "#cognition/safe-file-read.js";
export * from "#persona";
export * from "#persona/sync.js";
export * from "#cognition/world-turn.js";
export { publicSpeech, splitActorText } from "#action/public-speech.js";

export {
  ACTOR_EVENTS, actorBinding, actorCurrent, echoesPrivate, type ActorBinding, type ActorEvent,
} from "#actor/cognition/actor-turn.js";
export {
  actorDigest, runActorSession, type ActorSession, type ActorAudience, type LiveConversationTurn,
} from "#actor/cognition/actor-session.js";
export {
  actorDialogue, committedActorTurns, memoryScope, DEFAULT_ACTOR_CONTEXT_BYTES,
  privateOrigin, actorHistory, actorEvidence, type ActorEvidence,
} from "#actor/cognition/actor-evidence.js";
export { sharedWorldTurn, sharedPrivateTurn, sharedRecall, sharedHint, type SharedRecall } from "#actor/cognition/shared-moments.js";
export * from "#actor/cognition/trajectory-review.js";
export * from "#actor/cognition/trajectory-observer.js";
export * from "#cognition/world-attention.js";
export * from "#actor/cognition/attention.js";
export { actorFrame, actorProjection, type ActorFrame } from "#memory/cognition/projection.js";
export { sceneWindow, recallMemory, type ActorScene } from "#memory/cognition/recall.js";
export {
  memoryCue, microDream, prepareMicroDream, recollect, localRecollection, type MemoryReader, type MicroDream,
} from "#memory/cognition/memory-association.js";
export * from "#memory/cognition/semantic-memory.js";
export * from "#memory/cognition/continuous-memory.js";
export type { MemoryItem, SceneMemoryIndexItem, EpochMemoryIndexItem } from "#memory/records.js";
export { acknowledgedMessageIds, type WorldPost } from "#action";
export * from "#world/cognition/conversation-sight.js";
export * from "#world/cognition/turn-perception.js";

export {
  type ScriptLineType, type RawScriptLine, type TurnBundle, type SceneWindow, type CompanionCognitiveState,
  loadOrCreateCognitiveState, readCognitiveState, readArchiveSnapshot, saveCognitiveState,
  saveCognitiveStateIfUnchanged, mutateCognitiveStateAtomic,
} from "#persona/state.js";
export {
  convertSliceToSceneAndMemoryItems, type RawScriptScene, type RawGalgameScript, type DatasetWashStats, type WashedDataset,
} from "#training/dataset.js";
export {
  parseStudentTurnOutput, mutatePersonalityWithAnchors, loadExternalPersonaSeed, type ExternalPersonaSeedBundle,
} from "#training/student.js";
export type { ScoredMemoryItem } from "#training/forward.js";
export type { WindowTrainingResult } from "#training/trainer.js";
export type { ModelAblationCandidate, ModelAblationResult } from "#training/ablation.js";
export type { HindsightTurnEvaluation } from "#training/hindsight-evaluator.js";
export type { DreamCycleResult } from "#training/dreamer.js";
export * from "#training/compactor.js";
export {
  coldArchive, type ColdArchiveEntry, type CommonGroundMap, appendColdArchiveRecord,
  countColdArchiveScenes, readColdArchiveRecords, readColdArchiveRecordsBounded,
  readColdArchiveSceneVerbatim, readArchiveIndex, listArchiveScenes, legacyMemoryContext,
  resolveEpochChildScenes, StaleCognitiveStateError,
} from "#memory/archive/store.js";
export {
  type EpisodicWindowSlice, type BoundaryDetectorOptions, sliceTurnsIntoEpisodicWindows, turnsToMemoryItems,
} from "#memory/episodes.js";
export {
  isPrivateMemoryScope, formatMemoryIndexMarkdown, measureMemoryIndexBytes,
  DEFAULT_D1_MAX_INDEX_BYTES, DEFAULT_D1_TARGET_INDEX_BYTES, planIndexMigration,
  RandomTrajectorySelector, type DreamSampleSelector, type IndexMigrationPlan,
} from "#memory/memory-index.js";
export { formatTurnsSnippet } from "#memory/micro-dream.js";
export type { ForgettingVerdictItem } from "#memory/forgetting.js";
export * from "#persona/dreaming/micro-dream.js";

export * from "#actor/activities/types.js";
export * from "#actor/activities/store.js";
export * from "#actor/activities/store-backup.js";
export type { ActivityDeliveryStats } from "#actor/activities/store-schema.js";
export { formatSelfScheduleLocalTime, readSelfSchedules } from "#actor/activities/self-schedule.js";
export {
  DEFAULT_QUIET_POLICY, validateQuietPolicyConfig, isMinuteInQuietHours,
  evaluateQuietPolicy, type QuietPolicyEvalInput,
} from "#actor/activities/quiet-policy.js";
export { getLocalTimeParts } from "#budget/local-clock.js";
export * from "#world/net-guard.js";
export * from "#world/reading/index.js";
export { resolvePlacesTarget } from "#cli/places.js";
export { parsePlaceOptions, parseReadingInterests } from "#world/reading/options.js";
export * from "#budget";
export * from "#action/notebook.js";
export * from "#action/sticker-store.js";
export * from "#action/public-reactions.js";
export * from "#cognition/senses/index.js";
