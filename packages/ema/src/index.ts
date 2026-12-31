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
export { ActorStore, ActorStoreError, ACTOR_STORE_FILE, type ActorStoreChat } from "#actor/actor-store.js";
export * from "#world/cognition/lingering.js";
export type { AccessPartition } from "#world/access-store.js";
export * from "#world/channel.js";
export * from "#actor/contact.js";
export { assertAgentIdentity } from "./penguin-identity.js";
export * from "#world/router.js";
export * from "./input-batcher.js";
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

export * from "#actor/cognition/actor-turn.js";
export { runActorSession, type ActorSession, type ActorAudience } from "#actor/cognition/actor-session.js";
export {
  actorDialogue, committedActorTurns, memoryScope, DEFAULT_ACTOR_CONTEXT_BYTES, type ActorMessage, type ActorScene,
} from "#actor/cognition/actor-memory.js";
export {
  memoryCue, microDream, prepareMicroDream, recollect, localRecollection, type MemoryReader, type MicroDream,
} from "#actor/cognition/memory-association.js";
export * from "#actor/cognition/trajectory-review.js";
export * from "#actor/cognition/trajectory-observer.js";
export * from "#actor/cognition/world-attention.js";
export * from "#actor/cognition/attention.js";
export * from "#actor/cognition/semantic-memory.js";
export * from "#actor/cognition/continuous-memory.js";
export type { MemoryItem, SceneMemoryIndexItem, EpochMemoryIndexItem, LiveConversationTurn } from "#actor/cognition/types.js";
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
export * from "./compaction/index.js";
export * from "./dreaming/micro-dream.js";
export * from "./activities/index.js";
export * from "#world/net-guard.js";
export * from "#world/reading/index.js";
export { resolvePlacesTarget } from "./cli/places.js";
export { parsePlaceOptions, parseReadingInterests } from "#world/reading/options.js";
export * from "./budget/index.js";
export * from "./personal/index.js";
export * from "./senses/index.js";
