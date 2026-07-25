/**
 * Result for one actor response dispatch attempt.
 */
export interface DispatchActorResponseResult {
  ok: boolean;
  msg: string;
  outboxId?: string;
  state?: string;
}
