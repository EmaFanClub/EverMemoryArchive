import { residentLabel } from "../scene/label.mjs";

// Keep the real chat and the source of its gestures distinguishable in
// the same panel. In particular, never interpret "yes" as a motion receipt.
export function chatState(s, synced, stale = false, includeRoom) {
  if (stale) return { label: "聊天入口已更新 · 刷新后才能同步新动作" };
  if (s?.house?.local || s?.rehearsal)
    return { label: `本机演练 · 消息会送到${residentLabel}，动作不会同步`, restore: true };
  if (!synced) return { label: "等待房间同步 · 当前只能聊天" };
  if (includeRoom===false) return { label: "本次只发文字 · 不附房间现场" };
  if (s.house.touchStopped) return { label: "附房间现场 · 已暂停主动亲近，可说「可以靠近了」恢复" };
  return includeRoom ? { label:"发送时附房间现场", soft:true } : null;
}

// The inspection panel and trajectory share this summary. The switches
// narrow the paired page's permissions; they never enable a missing grant.
export function visitSettings(doc, preferences, {enter, leave, retry, sample}) {
  const status=doc.querySelector?.("#rwContact");
  const copy=doc.querySelector?.("#tiContact");
  status?.setAttribute?.("role","status");
  let toggle, reconnect;
  if (status?.after && doc.createElement) {
    const details=doc.createElement("details"), summary=doc.createElement("summary");
    summary.textContent=preferences.visit?"来访设置":"房间连接";
    details.append(summary);
    const button=(text,action)=>{
      const node=doc.createElement("button");
      node.type="button";
      node.textContent=text;
      node.onclick=action;
      details.append(node);
      return node;
    };
    if (preferences.studio) {
      for (const [key,text] of [
        ["busy","暂时忙"],["share","共享现场"],["chat","允许主动搭话"],["actions","允许主动动作"]
      ]) {
        if (!preferences.visit && key!=="share") continue;
        const row=doc.createElement("div"), label=doc.createElement("label"), input=doc.createElement("input");
        input.type="checkbox";
        input.checked=preferences[key];
        input.onchange=()=>{preferences[key]=input.checked; sample(key);};
        label.append(input,text);
        row.append(label);
        details.append(row);
      }
    }
    if (preferences.visit) {
      const help=doc.createElement("p");
      help.textContent="打开时只观察。走动、选座、使用物件或发送附带现场的消息可开始来访；E 只呼唤。输入草稿或暂时忙时，暂停主动说话和动作。离开后仍能看房间；失焦断开不算离开。";
      details.append(help);
      toggle=button("离开",leave);
    }
    reconnect=button("重新连接",retry);
    status.after(details);
  }
  return ({reading,online,here},reason)=>{
    const where=({room:"同室",near:"近旁",seat:"相邻座位"})[reading?.at];
    const label=reason==="replaced"?"另一页正在来访 · 本页仅观察":!online||!reading?"现场未连接":!here?"仅观察 · 可按 E 呼唤":
      [where,reading.busy?"忙":"空闲",reading.share?"正在共享现场":"未共享活动"].join(" · ");
    for (const node of [status,copy]) if (node && node.textContent!==label) node.textContent=label;
    const click=here?leave:enter;
    if (toggle && toggle.onclick!==click) {
      toggle.textContent=here?"离开":"开始来访";
      toggle.onclick=click;
    }
    if (reconnect && reconnect.hidden!==online) reconnect.hidden=online;
  };
}

export function visitStrip(doc, returnToRoom) {
  const strip = doc.createElement("div"),
    label = doc.createElement("span"),
    back = doc.createElement("button");
  strip.id = "visitStrip";
  strip.hidden = true;
  label.setAttribute("role", "status");
  back.type = "button";
  back.textContent = "回到实况";
  back.title = "退出演练，恢复她的实际状态。保留聊天和草稿；书位允许时带上手里的书。";
  back.onclick = returnToRoom;
  strip.append(label, back);
  doc.querySelector("#lines").before(strip);
  let previous;
  return (state) => {
    const text = state?.label ?? "";
    if (previous === text) return;
    previous = text;
    label.textContent = text;
    strip.hidden = !state;
    strip.classList.toggle("soft", !!state?.soft);
    back.hidden = !state?.restore;
  };
}
