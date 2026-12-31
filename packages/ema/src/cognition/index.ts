/**
 * @prism-shadow/ema - Core Cognitive Architecture Exports (RFC-0003 ~ RFC-0007)
 */

export * from "./types.js";
export * from "./llm-client.js";
export * from "./persona-mutator.js";
export * from "./profile.js";
export * from "#actor/cognition/actor-turn.js";
export { publicSpeech, splitActorText } from "./turn-evidence.js";
export { runActorSession, type ActorSession, type ActorAudience } from "#actor/cognition/actor-session.js";
export { actorDialogue, committedActorTurns, memoryScope, normalizeFriendlySpeakerName, worldSpeaker,
  DEFAULT_ACTOR_CONTEXT_BYTES, type ActorMessage, type ActorScene } from "#actor/cognition/actor-memory.js";
export { memoryCue, microDream, prepareMicroDream, recollect, localRecollection, type MemoryReader, type MicroDream } from "#actor/cognition/memory-association.js";
export { acknowledgedMessageIds, type WorldPost } from "#world/cognition/world-posts.js";
export * from "#actor/cognition/trajectory-review.js";
export * from "./trajectory-observer.js";
export * from "#actor/cognition/world-attention.js";
export * from "#actor/cognition/attention.js";
export * from "#actor/cognition/semantic-memory.js";
export * from "#world/cognition/conversation-sight.js";
export * from "#world/cognition/turn-perception.js";
export * from "#actor/cognition/continuous-memory.js";
