import { connect } from "../../../../packages/use-ema/src/fork-ipc.ts";
import { randomUUID } from "node:crypto";

// A local actor and real-world grants share one bidirectional fork channel.
// A paired SSH viewer does not get an actor capability from this process.
export function actorLink() {
  let deliver, pending;
  const call=connect(process,{
    project:frame=>deliver?.(frame),
    motion(id,motion,nonce) {
      const turn=pending;
      if(!turn || turn.id!==id || turn.nonce!==nonce)return false;
      pending=undefined;
      return turn.send(motion);
    },
  });
  return {
    call,
    subscribe(receive) { deliver=receive; return ()=>{deliver=null;}; },
    signal:packet=>call("signal",packet),
    async chat(words,scene,id,lookup,_see,send) {
      if(lookup||!scene||!send)return call("chat",words,scene,id,lookup);
      // The live send owns the return path, never a receipt lookup or reconnect.
      if(pending)throw Error("Room turn busy");
      const turn=pending={id,nonce:randomUUID(),send};
      try { return await call("chat",words,scene,id,false,turn.nonce); }
      finally { if(pending===turn)pending=undefined; }
    },
  };
}

// Only the validated Room launch binds these two methods. No credentials,
// settings, management route or second WorldAccess instance in Room.
export function openReality(enabled, channel) {
  if (!enabled) return null;
  if (!process.connected) throw Error("现实世界由 UseEma 提供，请从工坊打开配对房间。");
  const call = channel??connect(process, {});
  return {
    read: () => call("read"),
    request: fields => call("request", fields),
  };
}
// A separate actor-scoped opt-in only permits a current, granted *category*.
// No location, timestamp, simulated weather, city, or previously cached value.
export async function skyForPresence(port, packet, enabled) {
  if (!enabled || !port || packet?.op!=="near" || packet.ambient!==true ||
      packet.allowSky!==true || !packet.visitor || !["near","beside"].includes(packet.cue))return;
  let timer;
  try {
    const frame=await Promise.race([port.read(),new Promise(resolve=>{timer=setTimeout(resolve,350);})]);
    const w=frame?.data?.weather;
    if(frame?.connected===true && frame.permissions?.weather==="granted" && w?.source==="model" &&
       ["clear","cloudy","fog","rain","snow","storm"].includes(w.condition))return w.condition;
  } catch { /* No data is not a weather condition. */ }
  finally {clearTimeout(timer);}
}
export function roomReality(port, x) {
  if (!port) return { connected: false, permissions: {}, data: {} };
  if (x.op === "read") return port.read();
  if (x.op === "request")
    return port.request(x.fields);
  throw Error("请求无效");
}
