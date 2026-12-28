import {hd0Join} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {physicalFrame} from "./resident.mjs";
// A browser cannot choose to seat the resident by posting an action.
// Only a fresh accepted Studio turn can authorize its matching receipt.
export function arrivals(clock = Date.now) {
  const pending = new Map();
  function remember(x, result, frame) {
    if (!result?.ok || result.id !== x.id) return;
    const old=pending.get(x.client);
    if(old&&Object.hasOwn(hd0Join,x.room?.pending)&&hd0Join[x.room.pending]===old.kind&&
       x.revision===old.revision&&clock()<old.until&&result.motion?.answer!=="decline"&&!result.sceneChanged)return;
    pending.delete(x.client);
    const skill=result.motion?.skill;
    const kind=x.room?.v===2&&x.room.actions?.includes(skill)&&Object.hasOwn(hd0Join,skill)?hd0Join[skill]:undefined;
    if (
      !kind ||
      frame?.status !== "ready" || frame.physicalOnly ||
      frame.habitat?.hand !== null ||
      frame.habitat.revision !== x.revision
    )
      return;
    if (pending.size >= 32) pending.delete(pending.keys().next().value);
    pending.set(x.client, {
      id: x.id,
      kind: kind,
      revision: x.revision,
      until: clock() + (kind === "tea" ? 185000 : 56000),
    });
  }
  function consume(x, frame) {
    const p = pending.get(x.client);
    if (
      !p ||
      p.id !== x.id ||
      x.kind !== p.kind ||
      x.revision !== p.revision ||
      !["sofaWindow", "sofaInner"].includes(x.seat) ||
      Object.keys(x).length !== 5
    )
      return;
    // A live decision still owns the seat. Only finish an earlier grant.
    if (frame?.status === "deciding") return;
    pending.delete(x.client);
    const h=physicalFrame(frame)?.habitat;
    if (clock() >= p.until || h?.hand !== null || h.revision !== p.revision)
      return;
    return { op: "seated", revision: p.revision, seat: x.seat, kind: p.kind };
  }
  return { remember, consume };
}
