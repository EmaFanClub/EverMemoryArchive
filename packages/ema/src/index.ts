/**
 * @prism-shadow/EverMemoryArchive — shared Node API for EMA and its plugins.
 */

export * from "./types.js";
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
export { assertAgentIdentity } from "./penguin-identity.js";
export * from "#world/router.js";
export { SimpleEmaInputBatcher, type EmaBatcherOptions, type InboxAttention } from "#actor/input-batcher.js";
export { EmaChannelDeferManager, type ChannelDeferEntry, type ChannelDeferScheduleResult } from "#actor/channel-defer.js";
export { ContextPerception, type ContextTurn } from "#actor/cognition/context-perception.js";
export {
  escapeXml, formatBatchToXml, MAX_OBSERVER_CONTEXT_MESSAGES, validateInputXml, type FormatBatchXmlOptions,
} from "#actor/cognition/input-xml.js";
export type { ContextStage, InboxMode, InboxBasis, InboxStage, InboxRoute, InboxEvent } from "#actor/inbox-store.js";
export { inboxModeFor, recordInboxReceipt } from "#actor/inbox-store.js";
export * from "./media-scratchpad.js";
export * from "#world/worlds/sqlite-store.js";
export * from "#world/worlds/party.js";
export * from "./worlds/penguin-channel-world.js";
export * from "./config.js";
export * from "./sandbox/index.js";
export * from "./world-hub.js";
export * from "./world-connection.js";
export { postWorldMessages } from "#world/world-post.js";
export * from "./prompts/index.js";
export * from "./builder.js";
export * from "./config-profile.js";
export * from "./persona/persona-mutator.js";
export { publicSpeech, splitActorText } from "./persona/public-speech.js";

export { PenguinServerLLMClient } from "./penguin/llm-client.js";
export { emptyMetrics, estimateCostUsd, resolveModelPricing, sumMetrics, type ModelPricingRates } from "./penguin/pricing.js";
export {
  estimateActiveContextTokensFromTrace, findLatestAssistantForkPositionInTrace,
  parseSessionTraceTurns, scanTraceShardForForkPosition,
} from "./penguin/trace-parser.js";
export type {
  ApprovalDecisionResult, ApprovalToolCallInfo, ForkSessionOptions, ForkSessionResult,
  ForkTracePosition, LlmCallMetrics, LlmCallOptions, LlmCallResponse, ObservedToolCall,
  PersistentSessionOptions, PersistentSessionResponse, RouteSessionMetadata,
} from "./penguin/sse-stream.js";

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
export * from "#actor/cognition/world-attention.js";
export * from "#actor/cognition/attention.js";
export { actorFrame, actorProjection, type ActorFrame } from "#memory/cognition/projection.js";
export { sceneWindow, recallMemory, type ActorScene } from "#memory/cognition/recall.js";
export {
  memoryCue, microDream, prepareMicroDream, recollect, localRecollection, type MemoryReader, type MicroDream,
} from "#memory/cognition/memory-association.js";
export * from "#memory/cognition/semantic-memory.js";
export * from "#memory/cognition/continuous-memory.js";
export type { MemoryItem, SceneMemoryIndexItem, EpochMemoryIndexItem } from "#memory/records.js";
export { acknowledgedMessageIds, type WorldPost } from "#world/cognition/world-posts.js";
export * from "#world/cognition/conversation-sight.js";
export * from "#world/cognition/turn-perception.js";

export type {
  ScriptLineType, RawScriptLine, RawScriptScene, RawGalgameScript, TurnBundle, SceneWindow, DatasetWashStats, WashedDataset,
} from "./training/dataset.js";
export type { ScoredMemoryItem } from "./training/forward.js";
export type { WindowTrainingResult } from "./training/trainer.js";
export type { ModelAblationCandidate, ModelAblationResult } from "./training/ablation.js";
export type { HindsightTurnEvaluation } from "./dreaming/hindsight-evaluator.js";
export type { DreamCycleResult } from "./dreaming/dreamer.js";
export * from "./compaction/archive-store.js";
export { convertSliceToSceneAndMemoryItems } from "./training/dataset.js";
export * from "./compaction/compactor.js";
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
export * from "./dreaming/micro-dream.js";
export * from "./activities/index.js";
export * from "#world/net-guard.js";
export * from "#world/reading/index.js";
export { resolvePlacesTarget } from "./cli/places.js";
export { parsePlaceOptions, parseReadingInterests } from "#world/reading/options.js";
export * from "./budget/index.js";
export * from "./personal/index.js";
export * from "./senses/index.js";
