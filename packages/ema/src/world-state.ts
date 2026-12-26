import { createHash, randomUUID } from "node:crypto";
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

function identifier(value: unknown): value is string {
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
  return identifier(row.id) && display(row.label, 80);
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
  if (v !== 1 || !identifier(world) || !hash(revision)) return;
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

/** Studio and a quiet moment use the same Action. Only an id from the
 * current observation is executable. Speech, OS and model metadata never are. */
export type WorldAction = {
  intent?: string; speech: string; os?: string; cue?: string;
};

function parseAction(raw: string): WorldAction | undefined {
  const m = /^(?:<OS>([^<>]*)<\/OS>\s*)?<Action(?:\s+([^<>]*))?>([^<>]*)<\/Action>$/u.exec(raw.trim());
  if (!m) return;
  const [, os, attrs = "", speech] = m;
  const result: WorldAction = { speech: speech.trim() };
  if (os?.trim()) result.os = os.trim();
  for (const token of attrs.trim().split(/\s+/u).filter(Boolean)) {
    const pair = /^(intent|cue)="([^"]+)"$/u.exec(token);
    if (!pair || Object.hasOwn(result, pair[1])) return;
    const [, key, id] = pair;
    if (key === "intent" && identifier(id)) result.intent = id;
    else if (key === "cue" && /^[a-z]+\.[a-z]+$/u.test(id)) result.cue = id;
    else return;
  }
  return result;
}

export function readWorldAction(raw: string, offers: readonly WorldObjectRef[]): WorldAction | undefined {
  const action = parseAction(raw);
  return action?.intent && !offers.some(o => o.id === action.intent) ? undefined : action;
}

export function textWorldEnvelope(raw: string, frame?: WorldState): { raw: string; choice?: string } {
  const action = parseAction(raw);
  // A bad selection cannot act, but Studio can still present ordinary speech.
  const clean = raw.trim().replace(/^(?:(<OS>[^<>]*<\/OS>)\s*)?<Action\s+[^<>]*>([^<>]*)<\/Action>$/u,
    (_, os = "", speech) => os + "<Action" + (action?.cue ? ' cue="' + action.cue + '"' : "") + ">" + speech + "</Action>");
  return action?.intent && action.speech && frame?.offers.some(o => o.id === action.intent)
    ? { raw: clean, choice: action.intent } : { raw: clean };
}

type Receipt = { turn: string; id: string; stage: "started" | "completed" | "cancelled" };
type Mutation = { stage: Receipt["stage"]; undo(): void };
type Parts = Record<string, object>;
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const stage = (x: unknown) => x === "started" || x === "completed" || x === "cancelled";
const reject = (reason: string) => ({ ok: false as const, reason });

/** A WorldState is a view, never a second store. Revalidate the exact offer
 * under the writer's lease. Parts and bounded receipts share one checkpoint. */
export class WorldOwner<T extends Parts> {
  private epoch = randomUUID();
  private receipts: Receipt[] = [];
  readonly world: string;
  parts: T;
  constructor(world: string, parts: T) {
    this.world = world;
    this.parts = parts;
    if (!identifier(world) || !Object.keys(parts).length ||
        Object.keys(parts).some(k => !identifier(k) || k === "worldState")) throw Error("world schema");
  }

  restore(raw: Record<string, unknown>) {
    const meta = raw.worldState;
    const parts = { ...this.parts };
    for (const key in parts) {
      if (!Object.hasOwn(raw, key) && meta === undefined) continue;
      const part = raw[key];
      if (!part || typeof part !== "object" || Array.isArray(part) !== Array.isArray(parts[key]))
        throw Error("world part");
      parts[key] = part as T[typeof key];
    }
    if (meta !== undefined) {
      if (!fields(meta, ["v", "world", "receipts"]) || meta.v !== 1 || meta.world !== this.world ||
          !Array.isArray(meta.receipts) || meta.receipts.length > 16 ||
          meta.receipts.some(row => !fields(row, ["turn","id","stage"]) ||
            !hash(row.turn) || !identifier(row.id) || !stage(row.stage)) ||
          new Set(meta.receipts.map(row => row.turn)).size !== meta.receipts.length) throw Error("foreign world save");
      this.receipts = structuredClone(meta.receipts);
    } else this.receipts = [];
    this.parts = parts;
    this.epoch = randomUUID();
  }

  fields() {
    return { ...this.parts, worldState: { v: 1, world: this.world, receipts: this.receipts } };
  }

  frame(at: number, version: unknown, self: WorldState["self"], objects: WorldState["objects"],
      choices: Record<string, string>, last?: WorldState["last"]): WorldState {
    const offers = Object.entries(choices).map(([id,label]) => {
      if (!identifier(id)) throw Error("invalid offer");
      return { id, label };
    });
    const revision = createHash("sha256").update(JSON.stringify([this.epoch, this.world, version, at])).digest("hex");
    return { v: 1, world: this.world, at, self, revision, objects, offers, ...(last && {last}) };
  }

  select(request: unknown, now: number, observe: (at: number) => WorldState,
         prepare: (id: string) => Mutation, persist: () => void) {
    if (!fields(request, ["world","id","at","revision","turn"]) || request.world !== this.world ||
        !hash(request.revision) || !hash(request.turn) || !identifier(request.id) ||
        typeof request.at !== "number" || !Number.isSafeInteger(request.at) || request.at < 0 ||
        !Number.isSafeInteger(now) || now < 0) return reject("invalid");
    const { turn, id, at } = request;
    const old = this.receipts.find(r => r.turn === turn);
    if (old) return old.id === id ? { ok: true as const, id, stage: old.stage, duplicate: true } : reject("conflict");
    if (at > now || now-at > 90_000) return reject("expired");
    const view = observe(at);
    if (request.revision !== view.revision) return reject("stale");
    if (!view.offers.some(o => o.id === id)) return reject("unavailable");

    const before = structuredClone(this.parts);
    const prior = this.receipts;
    let mutation: Mutation | undefined;
    try {
      mutation = prepare(id);
      if (!stage(mutation.stage)) throw Error("invalid stage");
      this.receipts = [...prior, {turn, id, stage:mutation.stage}].slice(-16);
      persist();
    } catch (error) {
      this.parts = before;
      this.receipts = prior;
      mutation?.undo();
      throw error;
    }
    this.epoch = randomUUID();
    return { ok: true as const, id, stage: mutation.stage, duplicate: false };
  }
}
