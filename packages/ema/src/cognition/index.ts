/**
 * @prism-shadow/ema - Core Cognitive Architecture Exports (RFC-0003 ~ RFC-0007)
 */

export * from "./types.js";
export * from "./llm-client.js";
export * from "./persona-mutator.js";
export * from "./profile.js";
export * from "./actor-turn.js";
export { publicSpeech, splitActorText } from "./turn-evidence.js";
export { runActorSession, type ActorSession, type ActorAudience } from "./actor-session.js";
export { actorDialogue, committedActorTurns, memoryScope, normalizeFriendlySpeakerName, worldSpeaker,
  DEFAULT_ACTOR_CONTEXT_BYTES, type ActorMessage, type ActorScene } from "./actor-memory.js";
export { memoryCue, microDream, prepareMicroDream, recollect, localRecollection, type MemoryReader, type MicroDream } from "./memory-association.js";
export { acknowledgedMessageIds, type WorldPost } from "./world-posts.js";
export * from "./trajectory-review.js";
export * from "./trajectory-observer.js";
export * from "./world-attention.js";
export * from "./attention.js";
export * from "./semantic-memory.js";
export * from "./conversation-sight.js";
export * from "./turn-perception.js";
export * from "./continuous-memory.js";
