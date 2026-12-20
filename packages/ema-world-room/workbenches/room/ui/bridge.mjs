// Keep authentication in Penguin. Neither an appearance nor a room selects the
// recipient, project, server, credits, or the right to send a turn.
export function ownerApi(pathname, request = fetch) {
  const index = pathname.indexOf("/projects/");
  const api = index > 0 ? pathname.slice(0,index).replace(/\/$/,"") : "/api";
  if (!/^\/[a-zA-Z0-9_/-]+$/.test(api) || api.includes("//")) throw Error("无效的项目入口");
  const prefix = api + "/plugins/@penguinharness/use-ema/";
  const raw = pathname.match(/\/(?:projects|app)\/([^/]+)/)?.[1];
  const projectId = raw ? decodeURIComponent(raw) : "default_project";
  const call = async (path, init) => {
    const result = await request(prefix+path,{
      mode:"same-origin",credentials:"same-origin",cache:"no-store",redirect:"error",...init,
    });
    if (!result.ok) throw Error("EMA 工坊尚未连接");
    return result.json();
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
      return Object.freeze({ id,name,share,
        async turn(message,signal,scene) {
          if (typeof message!=="string" || !message.trim() || message.length>480) throw Error("无效消息");
          // The trusted layout adapter only passes validated, transient
          // foreground choices. No online life lease or implied receipts.
          const room=share ? scene : undefined;
          const response=await call("persona/chat",{
            method:"POST",signal,headers:{"Content-Type":"application/json"},
            body:JSON.stringify({id,projectId,message:message.trim(),room}),
          });
          const reply=response?.reply;
          if (response?.success!==true || reply?.role!=="companion" || reply.speaker!==id)
            throw Error("回复归属不匹配");
          const say=reply.text?.trim() || (reply.action?.trim() ? "（"+reply.action.trim()+"）" : "");
          if (!say || say.length>6000) throw Error("无效回复");
          return {say,...(room ? {motion:response.motion,delivery:reply.delivery} : {})};
        },
      });
    },
  };
}
