import { hash } from "node:crypto";
import { planFact } from "../../../../packages/ema/src/action-plan.ts";
import { hd0Join, hd0RoomActions, hd0Stage, hd0Writes } from "../../../../packages/ema/src/worlds/hd0-actions.ts";

const actions = hd0Stage.map(({ id }) => id);

// Only Studio knows which motion was actually delivered on this connection.
// Keep the authorization, not the message, and never choose a skill by POST.
export function studioGrants({ reportOutcomes = false } = {}) {
  let activation, joining;
  const performing = new Map();

  function remember({ id, room, revision }, result, frame) {
    if (!result?.ok || result.id !== id || result.recovered) return;
    activation = undefined;
    const motion = result.motion, chosen = motion?.skill;
    // An answer to the same outstanding invitation need not issue it again.
    if (!joining || room?.pending !== joining.skill || revision !== joining.revision ||
        motion?.answer === "decline" || result.sceneChanged) joining = undefined;
    if (!chosen || !room || !frame?.home || result.sceneChanged) return;
    const skill = room.goals?.includes(chosen) ? "break_activity" : chosen;
    if (!room.actions.includes(skill)) return;
    if (reportOutcomes && hd0RoomActions.includes(chosen) && !hd0Writes(chosen))
      performing.set(id, chosen);
    if (frame.status !== "ready" || frame.habitat?.revision !== revision) return;
    if (hd0Writes(skill))
      activation = { id, revision, serial: frame.home.rev, skill };
    if (Object.hasOwn(hd0Join, chosen) && frame.habitat.hand === null)
      joining = { id, revision, skill: chosen };
  }

  function consume(frame) {
    if (frame.type === "seat") {
      const { id, revision, kind } = frame.request;
      if (!joining || id !== joining.id || revision !== joining.revision || kind !== hd0Join[joining.skill]) return;
      joining = undefined;
      return frame;
    }
    const { turn, status, detail } = frame;
    if (frame.type === "use") {
      if (!activation || activation.id !== turn) return;
      const { revision, serial, skill } = activation;
      activation = undefined;
      return { type: "activate", id: frame.id, revision, serial, skill };
    }
    if (frame.type !== "result") return;
    const pending = joining?.id === turn ? joining : activation?.id === turn ? activation : undefined;
    const action = performing.get(turn) ?? pending?.skill;
    if (!action) return;
    const fact = planFact({ action, status, detail }, actions);
    if (!fact) return;
    // A declined invitation cannot be redeemed later, even when the owner
    // disabled recording. Successful arrival still needs the real seat event.
    if (pending && status !== "completed") {
      if (pending === joining) joining = undefined;
      else activation = undefined;
    }
    if (performing.delete(turn))
      return { type: "record", ticket: hash("sha256", "studio:" + turn), ...fact };
  }
  return { remember, consume };
}
