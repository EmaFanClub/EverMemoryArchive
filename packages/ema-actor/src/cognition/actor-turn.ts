/**
 * RFC 0010: one actor, observations rather than personality modes.
 * The caller supplies authority. Events never grant access or select an identity.
 * Rebuild from committed sources; this is not another transcript or a task queue.
 */
export const ACTOR_EVENTS=Object.freeze(["message","arrival","call","clock","presence"] as const);
export type ActorEvent=typeof ACTOR_EVENTS[number];
export interface ActorBinding {
  directory: string;
  persona: string;
  space: string;
  key: string;
  source: string;
  project: string;
  privateDir: string;
}
