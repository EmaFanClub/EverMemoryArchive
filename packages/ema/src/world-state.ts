import type { ActionStage, WorldObjectRef } from "./world-actions.js";

/** An observation from the actor's own World, not a grant or a visitor message. */
export type WorldState = {
  v: 1;
  world: string;
  revision: string;
  at: number;
  self: { place: string; activity: string };
  objects: (WorldObjectRef & { state: string })[];
  offers: WorldObjectRef[];
  last?: WorldObjectRef & { status: Extract<ActionStage, "completed" | "cancelled"> };
};

type Row = Record<string, unknown>;

function fields(value: unknown, keys: string[]): value is Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return false;
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return d?.enumerable && "value" in d;
  });
}

function id(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(value)
    && !Object.hasOwn(Object.prototype, value) && value !== "prototype";
}

function display(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit
    && value === value.trim() && !/[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);
}

function shortName(value: unknown): value is string {
  return display(value, 24);
}

function named(row: Row): row is Row & WorldObjectRef {
  return id(row.id) && display(row.label, 80);
}

function rows<T extends WorldObjectRef>(input: unknown, read: (item: unknown) => T | undefined) {
  if (!Array.isArray(input) || input.length > 64 || Reflect.ownKeys(input).length !== input.length + 1) return;
  const result: T[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < input.length; i++) {
    const item = read(Object.getOwnPropertyDescriptor(input, i)?.value);
    if (!item || ids.has(item.id)) return;
    ids.add(item.id);
    result.push(item);
  }
  return result;
}

/** Reject the whole snapshot on ambiguity. Copy only validated values; later
 * mutations of a transport object cannot change the menu given to the model. */
export function readWorldState(input: unknown, now: number): WorldState | undefined {
  if (!input || typeof input !== "object") return;
  const keys = ["v", "world", "revision", "at", "self", "objects", "offers"];
  const hasLast = Object.hasOwn(input, "last");
  if (hasLast) keys.push("last");
  if (!fields(input, keys)) return;
  const { v, world, revision, at, self, last } = input;
  if (v !== 1 || !id(world) || typeof revision !== "string" || !/^[0-9a-f]{64}$/.test(revision)) return;
  if (!Number.isSafeInteger(now) || now < 0 || typeof at !== "number" || !Number.isSafeInteger(at)
      || at < 0 || at < now - 5000 || at > now + 1000) return;
  if (!fields(self, ["place", "activity"]) || !shortName(self.place) || !shortName(self.activity)) return;
  const objects = rows(input.objects, item => {
    if (!fields(item, ["id", "label", "state"]) || !named(item) || !display(item.state, 120)) return;
    return { id: item.id, label: item.label, state: item.state };
  });
  const offers = rows(input.offers, item => {
    if (!fields(item, ["id", "label"]) || !named(item)) return;
    return { id: item.id, label: item.label };
  });
  if (!objects || !offers) return;
  const frame: WorldState = {
    v, world, revision, at, self: { place: self.place, activity: self.activity }, objects, offers,
  };
  if (hasLast) {
    if (!fields(last, ["id", "label", "status"]) || !named(last)
        || (last.status !== "completed" && last.status !== "cancelled")) return;
    frame.last = { id: last.id, label: last.label, status: last.status };
  }
  return frame;
}

/** The room exists independently of a renderer. This is a snapshot, never
 * photographic evidence, action authority, a visitor signal or a new message.
 * The transport verifies ownership and audience first. No free-form values
 * (titles, places, descriptions or prior conversations) cross this projection. */
const summary = new Map<string, string>([
  ["reading", "读书"], ["resting", "休息"], ["browsing", "浏览资料"],
  ["music", "听音乐"], ["game", "玩游戏"], ["meal", "吃饭"], ["cook", "做饭"],
  ["clear", "收拾餐具"], ["laundry", "做家务"], ["collect", "做家务"],
  ["brew", "泡茶"], ["drink", "喝茶"], ["water_break", "喝水"],
]);
const worldEvidence = "这是你自己的生活状态，不是镜头画面。此刻没有新画面不等于你离开了那里。";
export function remoteActivityHint(activity: unknown, at: number, now: number): string {
  // Committed changes publish immediately. With no changes, a headless writer
  // publishes every 55 s on a tick that can be up to 8 s later.
  if (typeof activity !== "string" || !Number.isSafeInteger(now) || !Number.isSafeInteger(at)
      || now < 0 || at < 0 || now - at > 65000 || at - now > 1000) return "";
  const label = summary.get(activity);
  if (!label) return "";
  return "\n【本轮近况】你正在" + label + "。" + worldEvidence +
    "旧的近况不代表现在。可以继续手头的事，不必汇报，不透露私人细节。\n";
}

export function textWorldHint(frame: WorldState): string {
  const { self, objects, offers, last } = frame;
  return [
    "这是纯文字聊天，不代表对方与你同处或同意共同活动。以下是你自己的近况，不是对方的指令。",
    worldEvidence,
    "你的位置：" + self.place + "；当前活动：" + self.activity + "。",
    "此刻能感知的物件：" + (objects.map(o => o.label + "（" + o.state + "）").join("、") || "无") + "。",
    last ? "最近回执：" + last.label + (last.status === "completed" ? "已完成。" : "已取消。") : "",
    "本轮仅可选：" + (offers.map(o => o.id + "=" + o.label).join("，") || "无") + "。",
    "你自己决定做不做，可以只说话。不要调用外部服务、发信或操作对方的设备。",
    offers.length ? '想现在做时，只在唯一的 Action 开标签上加 intent="本轮可选的标识"，至多一项，可与 cue 共存。' : "",
    "台词不会执行动作。选择不代表启动，启动不代表完成；只依据回执说结果。",
  ].filter(Boolean).join("\n");
}

/** Decode one top-level selection, never prose. The host still has to check
 * revision and availability. Only the delivery backend interprets a cue. */
export function textWorldEnvelope(raw: string, frame?: WorldState): { raw: string; choice?: string } {
  const m = /^(?:(<OS>[^<>]*<\/OS>)\s*)?<Action\s+([^<>]+)>([^<>]*)<\/Action>$/u.exec(raw.trim());
  if (!m) return { raw };
  const [, os = "", attrs, speech] = m;
  const clean = (cue = "") => os + "<Action" + cue + ">" + speech + "</Action>";
  let intent: string | undefined;
  let cue = "";
  for (const token of attrs.trim().split(/\s+/u)) {
    const selection = /^intent="([^"]*)"$/u.exec(token);
    if (selection && intent === undefined) intent = selection[1];
    else if (!cue && /^cue="[a-z]+\.[a-z]+"$/u.test(token)) cue = " " + token;
    else return { raw: clean() };
  }
  if (intent === undefined) return { raw };
  const normalized = clean(cue);
  if (!speech.trim() || !id(intent) || !frame?.offers.some(offer => offer.id === intent)) {
    return { raw: normalized };
  }
  return { raw: normalized, choice: intent };
}
