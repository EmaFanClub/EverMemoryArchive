import { describeWorldFacts, type WorldObjectRef } from "@prism-shadow/EverMemoryArchive/scene";
import {
  readHD0View as roomView, bindHD0Motion, readHD0Motion, hd0SceneFacts,
  hd0Labels, hd0Fixture, hd0SkillObject, isHD0Destination, hd0CanOfferSight,
  type HD0View as RoomView, type HD0Motion as RoomMotion,
} from "./hd0-actions.js";
import { privateLens } from "./private-lens.js";
import type { Residence, WorldObservation } from "@prism-shadow/EverMemoryArchive/actor";
export { roomView, type RoomView, type RoomMotion };

// Name the actor's movement, not the visitor's controls.
const direction: Record<string,string> = {
  hug:"你靠近并抱住对方", pat:"你摸对方的头", kiss:"你亲对方的脸颊",
};
const visitor = {id:"visitor",label:"现场交流"};
const visitorFocus = ["glance", "listen"];
const targetOf = (skill:string) => Object.hasOwn(direction, skill) || visitorFocus.includes(skill)
  ? visitor : hd0SkillObject(skill);
const verbOf = (skill:string) => isHD0Destination(skill) ? "move" : skill;

export function roomHint(view?: RoomView) {
  const v = roomView(view);
  if (!v) return "";
  const { feedback:f, awareness:a, pending } = v;
  return [
    "房间实况，不是用户的话。对方位置="+v.seat+"，活动="+v.activity+"，你的位置="+v.fish+"，协作="+v.phase+"。away 表示未在座位，free 表示未观察到活动。看不到书页。",
    describeWorldFacts(hd0SceneFacts(v)),
    f && "最近一次身体回执："+hd0Labels[f.goal]+"，步骤="+hd0Labels[f.step]+"，结果="+f.status+"。",
    v.doing && "你正在"+hd0Labels[v.doing]+"。",
    a && v.doing!=="sleep" && "当前距离="+a.near+"。",
    "共同活动须双方明确同意。在场、问候或转述不代表邀请。",
    pending && "你的邀请「"+hd0Labels[pending]+"」仍待回应。对方明确答应且你也愿意时才能确认。",
  ].filter(Boolean).join("\n");
}

function describe(view: RoomView, busy: boolean, prior: RoomMotion | undefined, inspect: boolean, object?: string) {
  const accepts = bindHD0Motion(view);
  if (!accepts) return;
  // Attention changes carry the original motion, including any revoked grant.
  const focus = accepts({ ...prior, focus: "glance" })?.focus;
  // This visitor sees references, not the resident's private object state.
  const objects = new Map<string, WorldObjectRef>();
  if (inspect) {
    for (const ref of [hd0Fixture(view.seat), hd0Fixture(view.fish), focus && visitor,
      view.doing && hd0SkillObject(view.doing)]) {
      if (ref) objects.set(ref.id, ref);
    }
  }
  const verbs: string[] = [];
  const notes: string[] = [];
  const goals: string[] = [];
  if (!object) notes.push("inspect 查看房间；指定 args.object 查询该物件可用的动词。动作排入后以身体回执为准。");
  for (const skill of [...view.actions, ...view.goals ?? []]) {
    const ref = targetOf(skill);
    if (inspect && ref) objects.set(ref.id, ref);
    if (busy || ref?.id !== object) continue;
    const direct = accepts({ skill });
    const reply = skill === "sleep_with" && accepts({ skill, reply: "request" });
    if (!direct && !reply) continue;
    const verb = verbOf(skill);
    verbs.push(verb);
    if (verb === "move") notes.push("move 指定 args.object="+object+"。");
    if (direction[skill]) notes.push(verb+"："+direction[skill]+"。");
    if (reply) {
      const invitation = direct ? "不带 reply 表示"+hd0Labels[skill]+"；" : "仅可回应。";
      notes.push(verb+"："+invitation+'对方明确请你现在一起休息且你也愿意时传 args.reply="request"。');
    }
    if (view.goals?.includes(skill)) goals.push(verb);
  }
  if (object && !objects.has(object)) return;
  if (!busy) {
    if (goals.length) notes.push(goals.join("、")+" 需先结束手上活动。");
    if (!object && view.pending) {
      verbs.push("accept","decline");
      notes.push("accept 确认上次邀请，decline 撤回。");
    }
    if (!object && accepts({ cancelGoal: true })) verbs.push("cancelGoal");
  }
  if (focus && object === visitor.id) verbs.push(...visitorFocus);
  if (focus && !object) verbs.push("stay");
  const info = {verbs, description: notes.join("\n")};
  if (!inspect) return info;
  return object ? {...objects.get(object), ...info} : {objects:[...objects.values()], ...info};
}

// Describing the scene is optional. A direct verb uses the same live room gate
// as the renderer; a separate change of attention never queues a second motor.
export function roomWorld(view: RoomView, get: () => RoomMotion | undefined,
                          set: (m: RoomMotion, motor: boolean) => void): NonNullable<WorldObservation["room"]> {
  return (action, args, check) => {
    check();
    const prior = get();
    const busy = !!(prior?.skill || prior?.answer || prior?.cancelGoal);
    const keys = Object.keys(args);
    if (action === undefined || action === "inspect") {
      const {object} = args;
      if (keys.some(key => action !== "inspect" || key !== "object")) return;
      if (object !== undefined && (typeof object !== "string" || !object)) return;
      return describe(view, busy, prior, action === "inspect", object);
    }
    const skill = action === "move" ? args.object : action;
    if (typeof skill !== "string" || verbOf(skill) !== action) return;
    const focus = action === "stay" || visitorFocus.includes(action);
    if (!focus && busy) return;
    const answer = action === "accept" || action === "decline";
    const person = args.object === visitor.id && targetOf(skill) === visitor;
    if (focus || answer || action === "cancelGoal") {
      if (keys.length && !(person && keys.length === 1)) return;
    } else if (keys.some(key => key !== "object" && key !== "reply")) return;

    const request = action === "cancelGoal" ? { cancelGoal: true }
      : focus ? { ...prior, focus: action }
      : answer ? { ...prior, answer: action }
      : { ...prior, skill, target: person ? undefined : args.object, reply: args.reply };
    const motion = readHD0Motion(view, request);
    if (!motion || (focus && !motion.focus)) return;
    set(motion, !focus);
    return { stage: "queued" };
  };
}

// Handing a movement to the live page is not permission to replay it.
// A later change of focus still belongs to the final receipt.
export const chat: NonNullable<Residence["chat"]> = (scene, handoff) => {
  const view = roomView(scene);
  if (!view) return;
  let motion: RoomMotion | undefined, handed: RoomMotion | undefined;
  return {
    hint: roomHint(view),
    world: roomWorld(view, () => motion, (next, motor) => {
      motion = next;
      if (motor && handoff) handoff(handed = next);
    }),
    lens: hd0CanOfferSight(view) ? privateLens : undefined,
    finish: () => !handed ? motion : motion?.focus && motion.focus !== handed.focus ? { focus: motion.focus } : undefined,
  };
};
