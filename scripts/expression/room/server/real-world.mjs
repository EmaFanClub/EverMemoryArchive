import { connect } from "../../../../packages/use-ema/src/fork-ipc.ts";
import { isHD0Sky } from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import { randomUUID } from "node:crypto";

// A local actor and real-world grants share one bidirectional fork channel.
// A paired SSH viewer does not get an actor capability from this process.
export function actorLink() {
  let feed, pending, nextFeed=0;
  const pages=new Map();
  function project(id,frame) {
    if (!feed || feed.id!==id) return;
    const {receive}=feed;
    if (frame===null) feed=undefined;
    receive(frame);
  }
  function end(client,reason) {
    const peer=pages.get(client);
    pages.delete(client);
    peer?.close(reason);
  }
  const call=connect(process,{
    project,
    deliver(client,frame,reason) {
      if (frame===null) return end(client,reason);
      const peer=pages.get(client);
      // connect reports failure to the owner, who closes only this route.
      if (!peer || peer.send(frame)===false) throw Error("Room disconnected");
    },
    motion(id,motion,nonce) {
      const turn=pending;
      if(!turn || turn.id!==id || turn.nonce!==nonce)return false;
      pending=undefined;
      return turn.send(motion);
    },
  });
  process.once("disconnect",()=>{
    if (feed) project(feed.id,null);
    for (const client of pages.keys()) end(client);
  });
  return {
    call,
    subscribe(receive) {
      if (feed) throw Error("Room already subscribed");
      // Ignore an in-flight snapshot after the last viewer left and one rejoined.
      const id=++nextFeed;
      feed={id,receive};
      void call("watch",id).catch(()=>project(id,null));
      return ()=>{
        if (feed?.id!==id) return;
        feed=undefined;
        void call("unwatch",id).catch(()=>{});
      };
    },
    async open(peer) {
      const {client}=peer;
      if (pages.has(client)) throw Error("Room already connected");
      pages.set(client,peer);
      try {
        await call("open",client);
        if (!pages.has(client)) throw Error("Room disconnected");
      } catch (error) {
        pages.delete(client);
        throw error;
      }
      return {
        onEvent:frame=>pages.has(client) && call("event",client,frame),
        close(reason) {
          if (!pages.delete(client)) return;
          void call("leave",client,reason).catch(()=>{});
        },
      };
    },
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
// Called only for an authorized, validated observation. This port owns the
// weather grant and current category, never the visitor's location or offer.
export async function skyForEncounter(port) {
  if (!port)return;
  let timer;
  try {
    const frame=await Promise.race([port.read(),new Promise(resolve=>{timer=setTimeout(resolve,350);})]);
    const w=frame?.data?.weather;
    if(frame?.connected===true && frame.permissions?.weather==="granted" && w?.source==="model" &&
       isHD0Sky(w.condition))return w.condition;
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
