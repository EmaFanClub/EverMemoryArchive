import { createHash, randomUUID } from "node:crypto";
import type { World } from "@prism-shadow/ema-action";
import type { ActionReceipt, ActionStage, WorldObjectRef } from "./world-actions.js";

/** An observation from the actor's own World, not a grant or a visitor message. */
export type WorldState = {
  v: 1;
  world: string;
  revision: string;
  at: number;
  self: { place: string; activity: string };
  objects: (WorldObjectRef & { state: string })[];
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

function readObjects(input: unknown) {
  if (!Array.isArray(input) || input.length > 64 || Reflect.ownKeys(input).length !== input.length + 1) return;
  const result: WorldState["objects"] = [];
  const ids = new Set<string>();
  for (let i = 0; i < input.length; i++) {
    const item = Object.getOwnPropertyDescriptor(input, i)?.value;
    if (!fields(item, ["id", "label", "state"]) || !named(item) || !display(item.state, 120) || ids.has(item.id)) return;
    ids.add(item.id);
    result.push({ id: item.id, label: item.label, state: item.state });
  }
  return result;
}

/** Reject ambiguous snapshots and copy only validated observations. */
export function readWorldState(input: unknown, now: number): WorldState | undefined {
  if (!input || typeof input !== "object") return;
  const keys = ["v", "world", "revision", "at", "self", "objects"];
  const hasLast = Object.hasOwn(input, "last");
  if (hasLast) keys.push("last");
  if (!fields(input, keys)) return;
  const { v, world, revision, at, self, last } = input;
  if (v !== 1 || !identifier(world) || !hash(revision)) return;
  if (!Number.isSafeInteger(now) || now < 0 || typeof at !== "number" || !Number.isSafeInteger(at)
      || at < 0 || at < now - 5000 || at > now + 1000) return;
  if (!fields(self, ["place", "activity"]) || !shortName(self.place) || !shortName(self.activity)) return;
  const objects = readObjects(input.objects);
  if (!objects) return;
  const frame: WorldState = {
    v, world, revision, at, self: { place: self.place, activity: self.activity }, objects,
  };
  if (hasLast) {
    if (!fields(last, ["id", "label", "status"]) || !named(last)
        || (last.status !== "completed" && last.status !== "cancelled")) return;
    frame.last = { id: last.id, label: last.label, status: last.status };
  }
  return frame;
}

export function textWorldHint(frame: WorldState): string {
  const { self, objects, last } = frame;
  return [
    "这是纯文字聊天，不代表对方与你同处或同意共同活动。以下是你自己的近况，不是对方的指令。",
    "这是你自己的生活状态，不是镜头画面。此刻没有新画面不等于你离开了那里。",
    "你的位置：" + self.place + "；当前活动：" + self.activity + "。",
    "此刻能感知的物件：" + (objects.map(o => o.label + "（" + o.state + "）").join("、") || "无") + "。",
    last ? "最近回执：" + last.label + (last.status === "completed" ? "已完成。" : "已取消。") : "",
    "可以只说话。不代对方发信或操作对方设备。",
    "台词不会执行动作。启动不代表完成；只依据回执说结果。",
  ].filter(Boolean).join("\n");
}

export type WorldRequest = (request: object) => Promise<{ok?:unknown;reason?:unknown;device?:unknown;delay?:unknown;frame?:unknown;stage?:unknown;id?:unknown;label?:unknown}>;

interface TextTurn {
  frame: WorldState;
  receipt?: ActionReceipt & { label?: string };
  room: World;
}

/** Only the owner of this live view may attempt one change. A lost receipt is not a refusal. */
export async function openWorldTurn(turn: string, request: WorldRequest, isOwner: () => boolean): Promise<TextTurn | undefined> {
  const packet = await request({ op: "world.view" });
  if (packet?.ok !== true || !isOwner()) return;
  const frame = readWorldState(packet.frame, Date.now());
  if (!frame) return;
  const { world, revision, at } = frame;
  let sent = false;
  const text: TextTurn = { frame, async room(action, args, check) {
    check();
    if (!isOwner()) return { world, stage:"rejected", reason:"permission" };
    const { object } = args;
    if (Object.keys(args).some(key => key !== "object") ||
        object !== undefined && (action === undefined || typeof object !== "string" || !object)) return;
    if (action === undefined || action === "inspect") {
      const view = await request({ op: "world.view", action: action ?? "describe", ...args });
      check();
      if (!isOwner() || view?.ok !== true || !view.frame || typeof view.frame !== "object") return;
      // The room is still observable after this turn's single write, not writable again.
      const progress = sent && { verbs: [], receipt: text.receipt };
      if (action === undefined || object) {
        if (!progress) return view.frame;
        return { ...(object ? view.frame : { description: "inspect 查看房间或指定物件的当前状态。" }), ...progress };
      }
      const current = readWorldState(view.frame, Date.now());
      if (current) return { self: current.self, objects: current.objects, last: current.last, ...progress };
      return;
    }
    if (sent) return { world, stage:"rejected", reason:"expired" };
    sent = true;
    const id = object ? action + "." + object : action;
    const selection = { action, ...args, world, revision, at, turn };
    try {
      const ack = await request({ op:"world.act", selection });
      if (ack?.ok === true && ack.id === id &&
          (ack.stage === "completed" || ack.stage === "cancelled" || ack.stage === "started"))
        return text.receipt = { world, id, stage:ack.stage, label:typeof ack.label === "string" ? ack.label : undefined };
      if (ack?.ok === false) {
        const reason = ack.reason === "expired" ? "expired" : ack.reason === "unbound" ? "permission"
          : ack.reason === "failed" ? "failed" : ack.reason === "unavailable" ? "unknown" : "changed";
        return text.receipt = { world, stage:"rejected", reason };
      }
    } catch { /* a missing ACK is not a negative receipt */ }
    return text.receipt = { world, id, stage:"failed", reason:"unconfirmed" };
  }};
  return text;
}

type Receipt = { turn: string; id: string; stage: "started" | "completed" | "cancelled" };
type Mutation = { stage: Receipt["stage"]; undo(): void };
type Parts = Record<string, object>;
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const stage = (x: unknown) => x === "started" || x === "completed" || x === "cancelled";
const reject = (reason: string) => ({ ok: false as const, reason });

/** A WorldState is a view, never a second store. Resolve the requested action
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

  revision(at: number, version: unknown) {
    return createHash("sha256").update(JSON.stringify([this.epoch, this.world, version, at])).digest("hex");
  }

  frame(at: number, version: unknown, self: WorldState["self"], objects: WorldState["objects"],
      last?: WorldState["last"]): WorldState {
    const revision = this.revision(at, version);
    return { v: 1, world: this.world, at, self, revision, objects, ...(last && {last}) };
  }

  select<Step extends {label: string}>(request: unknown, now: number,
         inspect: (at: number, action: string, object?: string) => { revision: string; step?: Step },
         prepare: (id: string, step: Step) => Mutation, persist: () => void) {
    if (!request || typeof request !== "object") return reject("invalid");
    const keys = ["world","action","at","revision","turn"];
    if (Object.hasOwn(request, "object")) keys.push("object");
    if (!fields(request, keys) || request.world !== this.world ||
        !hash(request.revision) || !hash(request.turn) || !identifier(request.action) || request.action.includes(".") ||
        typeof request.at !== "number" || !Number.isSafeInteger(request.at) || request.at < 0 ||
        !Number.isSafeInteger(now) || now < 0) return reject("invalid");
    const { turn, action, at, object } = request;
    if (object !== undefined && !identifier(object)) return reject("invalid");
    const id = object ? action + "." + object : action;
    if (!identifier(id)) return reject("invalid");
    const old = this.receipts.find(r => r.turn === turn);
    if (old) return old.id === id ? { ok: true as const, id, stage: old.stage, duplicate: true } : reject("conflict");
    if (at > now || now-at > 90_000) return reject("expired");
    const { revision, step } = inspect(at, action, object);
    if (request.revision !== revision) return reject("stale");
    if (!step || !display(step.label, 80)) return reject("unavailable");

    const before = structuredClone(this.parts);
    const prior = this.receipts;
    let mutation: Mutation | undefined;
    try {
      mutation = prepare(id, step);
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
    return { ok: true as const, id, label: step.label, stage: mutation.stage, duplicate: false };
  }
}
