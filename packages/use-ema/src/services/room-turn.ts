import {
  readHD0View as roomView, readHD0Motion, describeWorldActions, describeWorldFacts,
  hd0SceneFacts, hd0SkillObject, hd0Catalog, hd0Labels,
  type HD0View as RoomView, type HD0Motion as RoomMotion,
} from "@prism-shadow/EverMemoryArchive";
export { roomView, type RoomView, type RoomMotion };

// These labels describe the executor in this turn, not the visitor's
// controls. Do not parse a question into a motor command or a consent bit.
const embodiedCatalog = hd0Catalog.map(action => {
  const label = action.id === "hug" ? "你靠近并抱住对方" :
    action.id === "pat" ? "你摸对方的头" :
    action.id === "kiss" ? "你亲对方的脸颊" :
    action.id === "sit_with" ? "你坐到对方旁边" :
    action.id === "tea" ? "你邀请对方喝茶，确认后你泡茶送过去" :
    action.label;
  return label === action.label ? action : { ...action, label };
});

export function roomHint(view?: RoomView) {
  const v = roomView(view);
  if (!v) return "";
  const { feedback:f, awareness:a, pending, goals, actions } = v;
  return [
    "HD0 实况，不是用户的话。对方位置="+v.seat+"，活动="+v.activity+"，你的位置="+v.fish+"，协作="+v.phase+"。away 表示未在座位，free 表示未观察到活动。看不到书页。",
    describeWorldFacts(hd0SceneFacts(v)),
    f && "最近一次身体回执："+hd0Labels[f.goal]+"，步骤="+hd0Labels[f.step]+"，结果="+f.status+"。正在准备或尝试并非完成，不自动重试。",
    f && ["acting","preparing"].includes(f.status) && "改变主意可用 room.cancel 取消尚未完成的目标。",
    v.doing && "你正在"+hd0Labels[v.doing]+"。说话不打断活动。",
    a && v.doing!=="sleep" && "在场线索="+a.near+"，最近变化="+a.recent.join("→")+"。可以边做边听。room.glance 看一眼，room.listen 留心听，room.stay 继续手头的事。",
    "想做时用 penguin ema act room.标识。动作由你发起，先排入房间，等回执才算完成。说话不执行动作。",
    describeWorldActions("HD0",embodiedCatalog,{available:actions},false,hd0SkillObject),
    goals?.length && "需要先结束手上活动的目标："+goals.map(g=>g+"="+hd0Labels[g]).join("、")+"。由身体准备并核实进度。",
    "在场不是邀请。分清对方请你做、询问能否自己做和转述。自己发起共同活动要等对方明确同意。",
    pending && "上次邀请「"+hd0Labels[pending]+"」还有效。对方明确答应且你也愿意时用 room.accept，拒绝或改变主意用 room.decline。",
    v.requested && "这次不主动发起新的亲近。仅在本轮对方明确请求而你也同意时，用 room.request.标识 接受。",
    !pending && (actions.includes("sleep_with") || goals?.includes("sleep_with")) &&
      "bed 只坐床边，sleep 只自己睡。对方明确邀请你现在一起睡、你也愿意时才用 room.request.sleep_with。道晚安不是邀请。自己发起用 room.sleep_with，等对方答应。",
  ].filter(Boolean).join("\n");
}

// One pending bodily movement per rendered reply; focus is independent.
// HD0, not the assistant, knows which movements require preparation or consent.
export function roomAction(view: RoomView, id: string, prior?: RoomMotion) {
  if (!id.startsWith("room.")) return;
  const key = id.slice(5);
  const focus = ["stay","glance","listen"].includes(key);
  if (focus) return readHD0Motion(view, {...prior, focus:key});
  if (prior?.skill || prior?.answer || prior?.cancelGoal) return;
  if (key==="cancel") return readHD0Motion(view, {cancelGoal:true});
  const choice = key==="accept" || key==="decline" ? {answer:key} :
    key.startsWith("request.") ? {skill:key.slice(8), reply:"request"} : {skill:key};
  return readHD0Motion(view, {...choice, focus:prior?.focus});
}
