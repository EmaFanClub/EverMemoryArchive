import {
  readHD0View as roomView, bindHD0Motion, readHD0Motion, describeWorldFacts, hd0SceneFacts, hd0Labels,
  type HD0View as RoomView, type HD0Motion as RoomMotion,
} from "@prism-shadow/EverMemoryArchive";
import type { Choice } from "./actor-actions.js";
export { roomView, type RoomView, type RoomMotion };

// Name the actor's movement, not the visitor's controls.
const labels: Record<string,string> = {
  ...hd0Labels,
  hug:"你靠近并抱住对方", pat:"你摸对方的头", kiss:"你亲对方的脸颊",
  sit_with:"你坐到对方旁边", tea:"你邀请对方喝茶，确认后你泡茶送过去",
};

export function roomHint(view?: RoomView) {
  const v = roomView(view);
  if (!v) return "";
  const { feedback:f, awareness:a, pending, goals, actions } = v;
  return [
    "房间实况，不是用户的话。对方位置="+v.seat+"，活动="+v.activity+"，你的位置="+v.fish+"，协作="+v.phase+"。away 表示未在座位，free 表示未观察到活动。看不到书页。",
    describeWorldFacts(hd0SceneFacts(v)),
    f && "最近一次身体回执："+hd0Labels[f.goal]+"，步骤="+hd0Labels[f.step]+"，结果="+f.status+"。正在准备或尝试并非完成，不自动重试。",
    v.doing && "你正在"+hd0Labels[v.doing]+"。说话不打断活动。",
    a && v.doing!=="sleep" && "在场线索="+a.near+"，最近变化="+a.recent.join("→")+"。可以边做边听。",
    "动作由你发起，先排入房间，等回执才算完成。说话不执行动作。",
    "在场不是邀请。分清对方请你做、询问能否自己做和转述。自己发起共同活动要等对方明确同意。",
    pending && "上次邀请「"+hd0Labels[pending]+"」还有效。对方明确答应且你也愿意时才能确认，拒绝或改变主意时可撤回。",
    v.requested && "这次不主动发起新的亲近。仅在本轮对方明确请求而你也同意时才可回应。",
    !pending && (actions.includes("sleep_with") || goals?.includes("sleep_with")) &&
      "自己坐到床边、自己睡和一起休息是不同的事。对方明确邀请你现在一起睡、你也愿意时才可应邀。道晚安不是邀请。",
  ].filter(Boolean).join("\n");
}

// Recheck the bound movement when selected. A focus can accompany one motor
// request, but cannot replace it or turn a request into an invitation.
export function roomChoices(view: RoomView, get: () => RoomMotion | undefined, set: (m: RoomMotion, motor: boolean) => void): Choice[] {
  const choices: Choice[] = [];
  const accepts=bindHD0Motion(view);
  if (!accepts) return choices;
  const add=(label:string, request:RoomMotion)=>{
    if (!accepts(request)) return;
    choices.push({label, run(check) {
      check();
      const prior = get();
      const motor = !request.focus;
      if (motor && (prior?.skill || prior?.answer || prior?.cancelGoal)) return;
      const motion = readHD0Motion(view,request.cancelGoal ? request : {...prior,...request});
      if (!motion) return;
      // A focus can inherit a skill from prior. It did not select it again.
      set(motion, motor);
      return {stage:"queued"};
    }});
  };
  for (const skill of [...view.actions,...view.goals??[]]) {
    const prep = view.goals?.includes(skill) ? "（需先结束手上活动）" : "";
    add(labels[skill]+prep,{skill});
    if (skill === "sleep_with") add("应对方邀请一起休息"+prep,{skill,reply:"request"});
    else if (view.requested) add("回应明确请求："+labels[skill]+prep,{skill,reply:"request"});
  }
  if (view.pending) {
    add("确认上次邀请",{answer:"accept"});
    add("撤回上次邀请",{answer:"decline"});
  }
  if (view.feedback) add("取消尚未完成的目标",{cancelGoal:true});
  if (view.awareness) {
    add("看一眼对方",{focus:"glance"});
    add("留心听",{focus:"listen"});
    add("继续手头的事",{focus:"stay"});
  }
  return choices;
}
