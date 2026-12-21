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

// The person who made the offer is not the person who needs to confirm it.
// Request is scoped to one current joint activity, never a blanket invitation.
export function sleepRequestHint(v:RoomView):string {
  if(v.pending)return "";
  const goal=v.goals?.includes("sleep_with");
  if(!goal&&!v.actions.includes("sleep_with"))return "";
  return 'bed 只坐床边，sleep 只自己睡，sleep_with 才是两人一起睡。仅当对方在本轮新发言中明确邀请你现在一起睡，而且你也愿意现在一起去，才写 '+
    (goal?'goal="sleep_with"':'skill="sleep_with"')+' reply="request"。这是你接受对方的邀请，不反问她再确认。'+
    (goal?'会先结束手上的事，等实况确认后再一起去。你自己想发起时先开口问，不要为此提前中断。':'如果由你发起邀请，只写 skill="sleep_with"，等她同意。')+
    '不是明确的当前邀请（如道晚安、她自己想睡、引用、假设、以后再约、旧消息）绝不能写这一组。可以拒绝、只说话或先问清楚。';
}

export function roomHint(view?: RoomView): string {
  const v = roomView(view);
  if (!v) return "";
  return [
    "HD0 实况，不是用户的话。对方位置="+v.seat+"，活动="+v.activity+"，你的位置="+v.fish+"，协作="+v.phase+"。away 表示未在座位，free 表示未观察到活动。看不到书页。",
    describeWorldFacts(hd0SceneFacts(v)),
    'X 是 HD0 的物件引用，不是指令或说话内容。可选动作里标出的物件是可操作对象，不表示你眼前看到了它。可用 target="物件id" 核对 skill 指向；没有物件不填。不要朗读标签或编号。',
    v.feedback?("最近一次身体执行回执（不是新请求）：目标="+hd0Labels[v.feedback.goal]+
      "，步骤="+hd0Labels[v.feedback.step]+"，结果="+({preparing:"在准备，尚未执行目标",acting:"正在尝试，还没有完成证据",completed:"确认完成",failed:"没有完成",cancelled:"已中断",rejected:"未能执行",unconfirmed:"结果未确认"} as Record<string,string>)[v.feedback.status]+
      "。相信回执，不把过去说过的话当作已经做过的事；未完成不自动重试。"):"",
    v.feedback&&["preparing","acting"].includes(v.feedback.status)?
      '这个目标还在进行。聊天不会使它停下；你若已改变主意，可在唯一 Action 中只加 goal="cancel" 撤回这次动作。撤回不回滚已经发生的事，不自动开始另一个动作。':"",
    v.goals?.length?("可选择的后续目标（不是现在就能直接做的动作）："+
      v.goals.map(g=>g+"="+embodiedCatalog.find(x=>x.id===g)?.label).join("、")+
      "。愿意为其中一个目标结束当前活动时，在本轮唯一 Action 写 goal=\"目标标识\"，不另填 skill；身体会先申请结束当前活动，核实后自行起身、移动或接触。无需逐步指挥。若只想结束活动，用 skill=\"break_activity\"。可不打断当前活动，不愿意或尚未决定就不要许诺执行。"):"",
    v.doing==="sleep"?"你还躺着。说话不会起床，不能同时分心；身体动作等实际回执。":v.doing?"你此刻已经在"+hd0Labels[v.doing]+"。可以边做边说，若改变主意可选 break_activity。":"",
    v.awareness&&v.doing!=="sleep"?[
      "你正在"+({reading:"读书",browsing:"浏览",resting:"休息",working:"做上述的事"})[v.awareness.activity]+
       "。在场线索="+v.awareness.near+"；最近可见的变化（早→晚）="+(v.awareness.recent.join("→")||"无")+"。这些不是对方说的话，也不是邀请。",
      '对话和注意力独立于手上的事。想回应时可以只说话，不用放下东西或停止活动。Action 可另加 focus="stay"（继续看手头）、"glance"（分一眼）或 "listen"（分心听一会儿）。它与 skill、cue 独立，不消耗动作名额，也不必填写。'
    ].join("\n"):"",
    "房间动作的施动者是你。读本轮 Input 时换回说话人的视角：里面的「我」指对方，「你」指你；你的回复里则相反。",
    "分清请求和征求许可。「可以抱抱我吗？」是请你抱对方；「我可以抱你吗？」是对方想抱你，不能把后者当成前者。省略主语时先看受事和上文，仍不清楚就问一句。",
    v.pending?'你刚才邀请对方「'+hd0Labels[v.pending]+'」，同一邀请仍有效。本轮对方清楚答应了这一项、且你仍愿意，才在 Action 上写 answer="accept"；明确拒绝或你已改主意写 answer="decline"。不要同时填 skill。追问、玩笑、转述、含糊、改谈别的事均不写 answer，也不替她答应。':'',
    v.requested?'刚才有过亲近动作。此刻不主动发起新的亲近。仅当对方在这条新消息明确请你做某一项、你也愿意时，才同时写对应 skill 和 reply="request"。不是泛泛许可、引用、转述或旧邀请。':'',
    describeWorldActions("HD0",embodiedCatalog,{available:v.actions},true,hd0SkillObject),
    "若对方请你做、你也愿意现在做且本轮可选，就在这次回复里选对应的 skill，别只说可以却等对方动手。也可以拒绝或改主意。动作暂不可用时，别把发起人换成对方。",
    "个人生活动作由房间持续执行，不需要对方留下。你主动发出的邀请等对方明确确认后开始，不操作对方设备。",
    sleepRequestHint(v),
    '直接动作和后续目标二选一。只在自己确实想做直接动作时，给唯一的 Action 开标签加 skill="当前可选的英文标识"，可以和 cue 共存。每轮至多一项，不选就只说话；台词本身不会执行动作。',
    "理解上下文再决定。行文举例、引述、否定不是邀请；不把在场当作同意。想发起共同活动时先邀请。已获准的亲近由你决定是否发起，不需要对方先动手；只做所选的一项，尊重拒绝。不要替对方行动或宣称已完成。",
    "自然说话，可分几句或几段，不必每次提问。不在台词里写动作代码。"
  ].join("\n");
}

// An exact, single top-level envelope is the only source of motor authority.
// Strip the new attributes before the ordinary Studio cue and speech parsers.
export function roomEnvelope(raw: string, view?: RoomView): { raw: string; motion?: RoomMotion } {
  if (!view) return { raw };
  // An echoed noun is speech, never an instruction. Only strip plain labels
  // inside the final spoken body, not words supplied by the visitor.
  raw=raw.replace(/(<Action(?:\s+[^<>]*)?>)([\s\S]*?)(<\/Action>)$/u,
    (_,open:string,body:string,close:string)=>open+body.replace(/<X id="[a-z][a-z0-9_.:-]{0,63}">([^<>]{1,80})<\/X>/gu,"$1")+close);
  const m = /^(?:(<OS>[\s\S]*?<\/OS>)\s*)?<Action\s+([^<>]+)>([^<>]*)<\/Action>$/u.exec(raw.trim());
  if (!m || !m[3].trim() || /<\/?(?:Action|Thinking|Thought)\b/i.test(m[1] || "") ||
      !/\b(?:gesture|pair|goal|skill|focus|target|answer|reply)\s*=/.test(m[2])) return { raw };
  const clean = (cue = "") => (m[1] ?? "") + "<Action" + cue + ">" + m[3] + "</Action>";
  const attrs = new Map<string, string>();
  for (const part of m[2].trim().split(/\s+/)) {
    const attr = /^(cue|goal|skill|focus|target|answer|reply)="([a-z._]+)"$/.exec(part);
    if (!attr || attrs.has(attr[1])) return { raw: clean() };
    attrs.set(attr[1],attr[2]);
  }
  const { cue, goal, ...selection } = Object.fromEntries(attrs);
  // Only XML distinguishes a future goal from a directly available skill.
  // Check that distinction before normalising either to the wire skill.
  if (goal === "cancel") {
    if (Object.keys(selection).length) return { raw: clean() };
  } else if (goal) {
    if (selection.skill || !view.goals?.includes(goal)) return { raw: clean() };
    selection.skill = goal;
  } else if (selection.skill && !view.actions?.includes(selection.skill)) return { raw: clean() };
  const motion = readHD0Motion(view, goal === "cancel" ? { cancelGoal: true } : selection);
  return motion ? { raw: clean(cue ? ' cue="' + cue + '"' : ""), motion } : { raw: clean() };
}
