import { readStudioReply } from "../../../../../scripts/expression/room/client/duplex.mjs";

// Keep authentication in Penguin. Neither an appearance nor a room selects the
// recipient, project, server, credits, or the right to send a turn.
export function ownerApi(pathname, request = fetch) {
  const index = pathname.indexOf("/projects/");
  const api = index > 0 ? pathname.slice(0,index).replace(/\/$/,"") : "/api";
  if (!/^\/[a-zA-Z0-9_/-]+$/.test(api) || api.includes("//")) throw Error("无效的项目入口");
  const prefix = api + "/plugins/@penguinharness/use-ema/";
  const raw = pathname.match(/\/(?:projects|app)\/([^/]+)/)?.[1];
  const projectId = raw ? decodeURIComponent(raw) : "default_project";
  const call = async (path, init, turnId, onMotion) => {
    const result = await request(prefix+path,{
      mode:"same-origin",credentials:"same-origin",cache:"no-store",redirect:"error",...init,
    });
    if (!result.ok) throw Error("EMA 工坊尚未连接");
    return turnId ? readStudioReply(result,turnId,onMotion) : result.json();
  };
  const choices=new Map();
  return {
    room: api + "/plugins/@penguinharness/ema-world-room/", project: projectId,
    async list() {
      const {personas} = await call("personas",{signal:AbortSignal.timeout(6000)});
      choices.clear();
      for (const p of personas) {
        if (typeof p?.id==="string" && /^[a-zA-Z0-9_-]{1,80}$/.test(p.id))
          choices.set(p.id,typeof p.name==="string" && p.name.trim() ? p.name : p.id);
      }
      return new Map(choices);
    },
    select(id, share = false) {
      if (!id) return null;
      if (!choices.has(id)) throw Error("请重新选择 EMA");
      const name=choices.get(id);
      const post=(path,signal,data,turnId,onMotion)=>call("persona/chat"+path,{
        method:"POST",signal,headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id,projectId,...data}),
      },turnId,onMotion);
      // The mounted conversation has just one in-flight turn. Never look up
      // an arbitrary nonce or reuse a receipt across selections.
      let outstanding;
      return Object.freeze({ id,name,share,
        async status(turnId,signal) {
          if (!turnId || turnId!==outstanding) return {ok:false,reason:"unavailable"};
          const r=await post("/receipt",signal,{turnId,op:"status"}).catch(()=>null);
          if (turnId!==outstanding) return {ok:false,reason:"unavailable"};
          const matches=r?.version===1 && r.turnId===turnId;
          if (matches && r.state==="working") return {ok:false,reason:"working"};
          outstanding=undefined;
          if (matches && r.state==="done" && typeof r.say==="string" && r.say.length<=6000)
            return {ok:true,id:turnId,say:r.say,recovered:true};
          // Even a missing receipt is not permission to send again here.
          return {ok:false,reason:"uncertain"};
        },
        async turn(message,signal,scene,turnId,onMotion) {
          if (typeof message!=="string" || !message.trim() || message.length>480) throw Error("无效消息");
          // Only the trusted foreground adapter can supply a shared scene.
          // Never fall back to a second send after a lost receipt.
          const room=share ? scene : undefined;
          const receipt=room && turnId;
          outstanding=receipt;
          const response=await post(receipt ? "/receipt?stream=1" : "",signal,
            {message:message.trim(),room,...(receipt?{turnId,op:"send"}:{})},receipt,onMotion);
          const reply=response?.reply;
          if (receipt) {
            if (response?.version!==1 || response.turnId!==turnId || response.state!=="done")
              throw Error("未确认本轮回复");
          } else if (response?.success!==true || reply?.role!=="companion" || reply.speaker!==id)
            throw Error("回复归属不匹配");
          const say=receipt ? response.say : reply.text;
          if (typeof say!=="string" || say.length>6000) throw Error("无效回复");
          if (outstanding===turnId) outstanding=undefined;
          if (receipt && response.recovered) return {say,recovered:true};
          return {say,...(room && response.motion ? {motion:response.motion} : {})};
        },
      });
    },
  };
}
