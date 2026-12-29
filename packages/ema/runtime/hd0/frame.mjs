// One public HD0 projection for Room, independent of actor storage and CLI.
import { readRoomFrame } from "../../src/worlds/hd0-view.ts";
import { hd0House, hd0Shared } from "../../src/worlds/hd0-actions.ts";

const houseIds=hd0House.map(d=>d.id), sharedIds=hd0Shared.map(d=>d.id);

export function reduceFrame(s,monitor=false,now=Math.floor(Date.now()/1000)) {
  const {mode,fault}=s?.attention??{}, active=s?.status==="active", deferred=s?.status==="deferred";
  if (s?.schema!==1 || ![s.at,now].every(Number.isSafeInteger) || now<s.at) return {};
  if (!(active && mode==="ready" && !fault || (active||deferred) && mode==="deciding" ||
    deferred && ["blocked","deferred"].includes(mode))) return {};
  // The actor owns this live stream. Elapsed time describes the pose, not liveness.
  return readRoomFrame({
    seq:s.seq,age:now-s.at,status:mode,auth:mode==="deferred" && fault==="auth",
    activity:s.activity,habitat:s.habitat,home:s.home,
    timing:{at:s.at,since:s.since,next:s.next_at,untilEnd:s.untilEnd,fault},
  },monitor,houseIds,sharedIds) ?? {};
}
