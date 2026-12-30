import { planDetail } from "../../../../packages/ema/src/action-plan.ts";
import { touches } from "./affection-policy.mjs";

// A single selected destination may be waiting for the resident to finish
// *this* activity. A later line can withdraw it, never claim its result.
const choices = new WeakMap();
export const preparing = s => choices.get(s?.house)?.status === "preparing";

export function choice(s) {
  const item = choices.get(s.house);
  return item?.status === "preparing" || item?.status === "acting" ? item : undefined;
}

export function feedback(s) {
  const item = choices.get(s.house);
  if (!item) return;
  const { goal, step, status } = item;
  return { goal, step, status };
}

function finish(item, status, cause, shown = false) {
  const { house, goal, step, trace } = item;
  if (choices.get(house) !== item) return;
  choices.set(house, { goal, step, status });
  const phase = step === goal ? "perform" : "prepare";
  if (item.withdrawn && status === "cancelled") cause = "withdrawn";
  const detail = planDetail(status, { phase, cause }) ?? planDetail(status, { phase });
  trace({ id: goal, stage: status, reason: cause, detail, shown });
}

function denied(house, goal) {
  return !house.objectsGranted || (touches.includes(goal) && !house.allowAffection);
}

export function cancelPreparation(s, revoked) {
  const item = choice(s);
  if (item?.status === "preparing" && (!revoked || revoked.includes(item.goal)))
    finish(item, "cancelled", denied(s.house, item.goal) ? "permission" : "interrupted");
}

export function withdraw(s, item, stop) {
  if (!item || item !== choice(s)) return false;
  item.withdrawn = true;
  if (preparing(s)) cancelPreparation(s);
  else stop();
  return true;
}

export function yieldFor(s, { goal, trace, send, here, start }) {
  const house = s.house, work = house.dwelling;
  if (!work?.active || choice(s) || !here(false)) return false;
  const item = { house, goal, trace, here, start, status: "preparing", step: "break_activity",
    doing: work.active[0], serial: work.rev };
  choices.set(house, item);
  trace({ id: goal, stage: "preparing" });
  try {
    Promise.resolve(send()).then(receipt => {
      if (choices.get(house) !== item) return;
      if (receipt?.ok === true && receipt.serial === item.serial + 1)
        item.released = receipt.serial;
      else if (receipt?.reason === "busy") finish(item, "rejected", "busy");
      else finish(item, "unconfirmed");
    }, () => finish(item, "unconfirmed"));
  } catch {
    finish(item, "unconfirmed");
    return false;
  }
  return true;
}

export function followThrough(s) {
  if (!preparing(s)) return;
  const h = s.house, work = h.dwelling, item = choice(s);
  if (denied(h, item.goal)) return finish(item, "cancelled", "permission");
  const waiting = work?.rev === item.serial && work.active?.[0] === item.doing;
  if (!item.here(waiting)) return finish(item, "cancelled", "interrupted");
  if (waiting) return;

  // Either the changed room or its receipt may arrive first. Neither a
  // different job ending nor a bare ACK authorizes the second action.
  if (work?.rev !== item.serial + 1 || work.active !== null || h.held != null || h.foreground !== "resting")
    return finish(item, "cancelled", "changed");
  if (item.released !== work.rev || s.now < h.riseUntil) return;
  item.status = "acting";
  item.step = item.goal;
  item.trace({ id: item.goal, stage: item.status });
  const report = event => {
    if (["completed", "cancelled", "rejected", "failed"].includes(event.stage))
      finish(item, event.stage, event.reason, event.shown);
    else item.trace(event);
  };
  if (!item.start(report)) finish(item, "rejected");
}
