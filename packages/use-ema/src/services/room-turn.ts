import { readHD0Scene, describeWorldActions, describeWorldFacts, hd0SceneFacts, hd0SkillObject, hd0Catalog, hd0Labels, type HD0Scene } from "@prism-shadow/EverMemoryArchive";
// Optional Studio capability. Values, not prose: nothing a visitor writes
// becomes an instruction, and a past bubble never replays a physical action.
const seats = ["sofa", "desk", "bed", "away"] as const;
const tasks = ["read", "listen", "sit", "free"] as const;
const states = ["solo", "joining", "joined", "blocked", "interrupted"] as const;
const contacts = ["hug", "pat", "kiss"] as const;
const offers = ["none", "read", "listen", "sit", "tea", ...contacts] as const;
const gestures = ["look", "nod", "tilt", "smile", "wave"] as const;
const decisions = ["join", "decline", "invite", "leave", ...contacts] as const;
const planChoices = ["stand","sofa","desk","bed","hug","pat","kiss","sleep_with"];
const planStates = ["preparing","acting","completed","failed","cancelled","rejected","unconfirmed"];
type Feedback = {goal:string;status:string;step:string};
type LiveView = HD0Scene & {pending?:string;requested?:true;goals?:string[];feedback?:Feedback};
export type RoomView = LiveView | LegacyRoomView;
// A pre-refresh viewer can still render a response. Never infer a v2 action
// from a v1 motion, an earlier turn, or an affirmative-sounding message.
interface LegacyRoomView {
  seat: typeof seats[number];
  fish: typeof seats[number];
  activity: typeof tasks[number];
  phase: typeof states[number];
  offer: typeof offers[number];
  touch?: "all" | "gentle" | "side";
}
export interface RoomMotion {
  cancelGoal?: true;
  answer?: "accept"|"decline";
  reply?: "request";
  skill?: string;
  target?: string;
  focus?: "stay"|"glance"|"listen";
  gesture?: typeof gestures[number];
  pair?: typeof decisions[number];
}
function member<T extends string>(values: readonly T[], x: unknown): x is T {
  return typeof x === "string" && values.some(v => x === v);
}
function liveView(input:object):LiveView|undefined {
  if(Array.isArray(input))return;
  const {pending,requested,goals,feedback,...base}=input as Record<string,unknown>;
  const raw=readHD0Scene(base);
  if(!raw)return;
  const live: LiveView={...raw};
  // Future goals are NOT available skills. Validate against a free actor
  // without granting the current actor any new executable operation.
  if(goals!==undefined){
    if(!live.doing||live.phase!=="solo"||!live.actions.includes("break_activity")||
       !Array.isArray(goals)||!goals.length||goals.length>planChoices.length||
       new Set(goals).size!==goals.length||!goals.every(g=>planChoices.includes(g)))return;
    const {doing,awareness,...free}=live;
    if(!readHD0Scene({...free,actions:goals}))return;
    live.goals=[...goals];
  }
  if(feedback!==undefined){
    if(!feedback||typeof feedback!=="object"||Array.isArray(feedback)||Object.keys(feedback).length!==3)return;
    const {goal,status,step}=feedback as Feedback;
    if(!planChoices.includes(goal)||!planStates.includes(status)||(step!==goal&&step!=="break_activity"))return;
    live.feedback={goal,status,step};
  }
  if(pending!==undefined){
    if(typeof pending!=="string"||live.phase!=="solo"||live.doing||
       !["tea","read_with","listen_with","pillow","tv","web_with","game_with","meal_with","sleep_with"].includes(pending)||
       !readHD0Scene({...raw,actions:[pending]}))return;
    if(requested!==undefined)return;
    return {...live,pending};
  }
  if(requested!==undefined){
    if(requested!==true||![...live.actions,...(live.goals??[])].some(k=>["pat","kiss","hug"].includes(k)))return;
    return {...live,requested:true};
  }
  return live;
}
export function roomView(input: unknown): RoomView | undefined {
  if (!input || typeof input !== "object") return;
  if ("v" in input) return liveView(input);
  const { seat, fish, activity, phase, offer, touch } = input as Record<string, unknown>;
  if (Object.keys(input).length !== (touch === undefined ? 5 : 6)) return;
  if (!member(seats, seat) || !member(seats, fish) || !member(tasks, activity) ||
      !member(states, phase) || !member(offers, offer)) return;
  // A reader can explicitly ask for a brief side embrace. No other
  // contact or unattended grant comes from the book being there.
  if (touch === "side") {
    if (seat !== "sofa" || activity !== "read" || offer !== "hug" ||
        (phase !== "solo" && phase !== "joined")) return;
    return { seat, fish, activity, phase, offer, touch };
  }
  if (touch !== undefined) {
    if ((touch !== "all" && touch !== "gentle") || (phase !== "solo" && phase !== "joined")) return;
    if (touch === "all" && (seat === "desk" || seat === "bed" || activity === "read")) return;
    if (offer !== "none" && (!member(contacts, offer) || (touch === "gentle" && offer === "hug"))) return;
    return { seat, fish, activity, phase, offer, touch };
  }
  if (member(contacts, offer)) return;
  if (offer !== "none" && (seat !== "sofa" || phase !== "solo" ||
      (offer !== "tea" && offer !== "sit" && offer !== activity))) return;
  return { seat, fish, activity, phase, offer };
}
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
export function sleepRequestHint(v:LiveView):string {
  if(v.pending)return "";
  const goal=v.goals?.includes("sleep_with");
  if(!goal&&!v.actions.includes("sleep_with"))return "";
  return 'bed 只坐床边，sleep 只自己睡，sleep_with 才是两人一起睡。仅当对方在本轮新发言中明确邀请你现在一起睡，而且你也愿意现在一起去，才写 '+
    (goal?'goal="sleep_with"':'skill="sleep_with"')+' reply="request"。这是你接受对方的邀请，不反问她再确认。'+
    (goal?'会先结束手上的事，等实况确认后再一起去。你自己想发起时先开口问，不要为此提前中断。':'如果由你发起邀请，只写 skill="sleep_with"，等她同意。')+
    '不是明确的当前邀请（如道晚安、她自己想睡、引用、假设、以后再约、旧消息）绝不能写这一组。可以拒绝、只说话或先问清楚。';
}

export function roomHint(view?: RoomView): string {
  if (!view) return "";
  const v = roomView(view);
  if (!v) return "";
  if ("v" in v) return [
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
  const allowed = v.touch === "side" ? "hug 坐到旁边侧抱一下，给对方留手托书" :
    v.touch === "all" ? "hug 过来抱一下（坐着时侧抱）、pat 轻摸头、kiss 轻亲一下脸颊" :
    "pat 轻摸头、kiss 轻亲一下脸颊";
  const close = !v.touch ? "" : "此刻可选的亲近动作：" + allowed + "。" +
    (v.offer === "none" ? '如果自己想主动靠近，可将其中一个英文值直接写为 pair 的值。对方没有发出邀请，不写 join。' :
      '只回应这次邀请，愿意用 pair="join"，不愿意可以拒绝，不换成别的接触。') +
    "不因安静、心情或有人在旁就默认要做。遇到拒绝或讨论动作本身，不做动作。只做一次，不写已完成。";
  const joint = v.touch && v.offer === "none" ? "" : v.offer !== "none"
    ? "对方这轮明确邀请你：" + v.offer + "。你可以自行决定。愿意现在过去才写 pair=\"join\"，拒绝可写 pair=\"decline\"，也可以不选。"
    : v.phase === "joined" || v.phase === "joining"
      ? "可以选择 pair=\"leave\" 结束配合。"
      : v.seat === "sofa" && v.phase === "solo"
        ? "如果想邀请对方在沙发一起做眼前的事，可写 pair=\"invite\" 并开口问；等明确答应，不能自行加入。"
        : "这轮不要给 pair 属性。";
  return [
    "仅本轮 HD0 房间观察（不属于对方说的话）：对方位置=" + v.seat + "，活动=" + v.activity +
      "，你的位置=" + v.fish + "，共同活动=" + v.phase + "。away 表示没有坐在这些位置；free 表示没有已知活动。",
    "read 共看对方手里的同一本书；listen 一起听现有唱片；sit 在沙发坐一起；tea 托你泡茶并端来。看不到书名或书页，不要假装读到了内容。",
    "在下方唯一一个 Action 开标签上可选 gesture=\"look\"（看对方）、nod（点头）、tilt（歪头）、smile（微笑）或 wave（挥手），属性值始终加双引号。可与 cue 共存。" + joint,
    close,
    "你们在同一间屋子里，不是在做一问一答的客服。只写一个 Action，但它是一次说话机会，不限制为一句。" +
      "可以简短回应，也可以顺着眼前正在做的事、刚才没聊完的话，自然多说两三句，换一个念头可换行。可以提起你自己感兴趣的事，不必每轮都反问。不凑句数，不假装听到了对方下一句话。",
    v.offer === "hug" && v.touch ? '本轮如果愿意实际抱对方，直接使用 <Action pair="join">你的话</Action>，可同时标注 cue；仅说台词不会触发拥抱。' : "",
    !v.touch ? "当前没有可执行的身体接触。别说自己正在抱、摸或亲对方，可以自然回应而不假装做到。" : "",
    "只选你此刻真想做的事。口头同意一起做时务必同时给 join，动作还没发生，不提前说已经做到。不替对方决定、移动或发言。不要在台词中写动作代码。",
  ].filter(Boolean).join("\n");
}

// An exact, single top-level envelope is the only source of motor authority.
// Strip the new attributes before the ordinary Studio cue and speech parsers.
export function roomEnvelope(raw: string, view?: RoomView): { raw: string; motion?: RoomMotion } {
  if (!view) return { raw };
  // An echoed noun is speech, never an instruction. Only strip plain labels
  // inside the final spoken body, not words supplied by the visitor.
  if ("v" in view) raw=raw.replace(/(<Action(?:\s+[^<>]*)?>)([\s\S]*?)(<\/Action>)$/u,
    (_,open:string,body:string,close:string)=>open+body.replace(/<X id="[a-z][a-z0-9_.:-]{0,63}">([^<>]{1,80})<\/X>/gu,"$1")+close);
  const m = /^(?:(<OS>[\s\S]*?<\/OS>)\s*)?<Action\s+([^<>]+)>([^<>]*)<\/Action>$/u.exec(raw.trim());
  if (!m || !m[3].trim() || /<\/?(?:Action|Thinking|Thought)\b/i.test(m[1] || "") ||
      !/\b(?:gesture|pair|goal|skill|focus|target|answer|reply)\s*=/.test(m[2])) return { raw };
  const clean = (cue = "") => (m[1] ?? "") + "<Action" + cue + ">" + m[3] + "</Action>";
  const attrs = new Map<string, string>();
  for (const part of m[2].trim().split(/\s+/)) {
    const attr = /^(gesture|pair|cue|goal|skill|focus|target|answer|reply)="([a-z._]+)"$/.exec(part);
    if (!attr || attrs.has(attr[1])) return { raw: clean() };
    attrs.set(attr[1],attr[2]);
  }
  const gesture = attrs.get("gesture"), pair = attrs.get("pair"), cue = attrs.get("cue");
  if ("v" in view) {
    const goal=attrs.get("goal"),skill=goal??attrs.get("skill");
    if(goal==="cancel"){
      const f=liveView(view)?.feedback;
      if(!f||!["preparing","acting"].includes(f.status)||[...attrs.keys()].some(k=>!["cue","goal"].includes(k)))return {raw:clean()};
      return {raw:clean(cue?' cue="'+cue+'"':""),motion:{cancelGoal:true}};
    }
    if(goal&&(attrs.has("skill")||!view.goals?.includes(goal)))return {raw:clean()};
    // Legacy pair and gesture are never a fallback. A rejected selection
    // cannot become another gesture or a second model request.
    const live=liveView(view);
    const answer=attrs.get("answer"),reply=attrs.get("reply");
    if(answer&&(!live?.pending||!["accept","decline"].includes(answer)||skill||reply))return {raw:clean()};
    if(skill==="sleep_with"&&(reply!==undefined||live?.goals?.includes(skill))){
      if(!live||live.pending||reply!=="request"||(!!goal!==!!live.goals?.includes(skill)))return {raw:clean()};
    }else if(live?.requested&&skill&&["pat","kiss","hug"].includes(skill)){
      if(reply!=="request")return {raw:clean()};
    }else if(reply)return {raw:clean()};
    const focus=attrs.get("focus"), target=attrs.get("target");
    if(target!==undefined&&(!skill||hd0SkillObject(skill)?.id!==target))return {raw:clean()};
    if (!live || gesture || pair || (!skill&&!focus&&!answer) || (skill&&!live.actions.includes(skill)&&!live.goals?.includes(skill)) ||
        (focus&&(!live.awareness || live.phase==="interrupted" || (live.doing==="sleep"&&!skill) ||
          !member(["stay","glance","listen"] as const,focus))))return {raw:clean()};
    const motion:RoomMotion=skill?{skill}:{};
    if(answer==="accept"||answer==="decline")motion.answer=answer;
    if(reply==="request")motion.reply=reply;
    if(target)motion.target=target;
    if(live.doing!=="sleep"&&(focus==="stay"||focus==="glance"||focus==="listen"))motion.focus=focus;
    return {raw:clean(cue ? ' cue="' + cue + '"' : ""),motion};
  }
  if (attrs.has("goal")||attrs.has("answer")||attrs.has("reply")||attrs.has("skill")||attrs.has("focus")||attrs.has("target")) return {raw:clean()};
  const motion: RoomMotion = {};
  if (member(gestures,gesture)) motion.gesture = gesture;
  else if (gesture !== undefined) return { raw: clean() };
  if (pair && member(decisions,pair)) {
    if (member(contacts, pair) && view.touch &&
        (view.touch === "all" || (view.touch === "side" ? pair === "hug" : pair !== "hug"))) {
      if (view.offer === "none") motion.pair = pair;
      else if (view.offer === pair) motion.pair = "join";
    }
    if ((["join","decline"].includes(pair) && view.offer !== "none" &&
         (view.phase === "solo" || view.phase === "joined" && member(contacts,view.offer))) ||
        (pair === "invite" && view.seat === "sofa" && view.phase === "solo" && view.offer === "none") ||
        (pair === "leave" && ["joining","joined"].includes(view.phase))) motion.pair = pair;
  }
  return { raw: clean(cue ? ' cue="' + cue + '"' : ""), ...(Object.keys(motion).length ? { motion } : {}) };
}
