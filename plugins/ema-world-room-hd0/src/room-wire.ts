import type { PlanEvidence } from "@prism-shadow/ema-world/action-plan.js";
import type { RoomCall, RoomDelivery, RoomPage, RoomPlace, RoomReport } from "./room.ts";

export const FRAME_BYTES = 60 * 1024;
export const projectionBytes = (monitor: boolean) => monitor ? 2048 : 768;
export const encounterGreeting = "room-v2";

// Objects are events in both directions. Only the transport can write a
// terminal string; it cannot collide with a field in a visitor's event.
export const replaced = '"replaced"';

type Fields = Record<string, unknown>;
const record = (x: unknown): x is Fields => x !== null && typeof x === "object" && !Array.isArray(x);

function object(value: unknown): object {
  if (!record(value) || !Object.keys(value).length) throw Error("invalid frame");
  return value;
}

function encode(value: unknown, limit: number): string {
  const text = JSON.stringify(object(value));
  if (text?.[0] !== "{" || text === "{}") throw Error("invalid frame");
  if (Buffer.byteLength(text) > limit) throw Error("bad length");
  return text + "\n";
}

export const roomFrame = (value: unknown) => encode(value, FRAME_BYTES);
export const projectionFrame = (value: unknown, monitor: boolean) => encode(value, projectionBytes(monitor));
export const readFrame = (text: string) => object(JSON.parse(text));

// Split before decoding: the limits are byte counts, not character counts.
export async function frames(stream: AsyncIterable<Uint8Array>, limit: number, onFrame: (text: string) => void) {
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const tail = new Uint8Array(limit);
  let length = 0;
  for await (const bytes of stream) {
    let start = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);
      const part = bytes.subarray(start, end < 0 ? bytes.length : end);
      if (length + part.length > limit) throw Error("bad length");
      tail.set(part, length);
      length += part.length;
      if (end < 0) break;
      onFrame(utf8.decode(tail.subarray(0, length)));
      length = 0;
      start = end + 1;
    }
  }
  if (length) throw Error("incomplete frame");
}

type BookMove = { book: number; source: string; dest: string; layout: number; revision: number };
type Report = { type: "result" } & RoomReport;

// A page may request a sky reading, never supply the condition itself.
export type PageFrame =
  | ({ type: "view"; place: RoomPlace; sky?: true } & Omit<RoomPage, "weather">)
  | { type: "leave" }
  | ({ type: "call" } & RoomCall)
  | { type: "use"; id: string; skill: string; revision: number; serial: number; bite?: number }
  | { type: "use"; id: string; move: BookMove }
  | { type: "use"; id: string; turn: string }
  | { type: "seat"; id: string; request: { id: string; revision: number; seat: string; kind: string } }
  | Report
  | { type: "result"; turn: string; status: string; detail?: { phase: string; cause?: string } };

// Studio resolves its own turn before passing anything to the resident.
export type ResidentInput =
  | Exclude<PageFrame, { turn: string } | { type: "leave" | "result" }>
  | { type: "leave"; shared?: boolean }
  | (Report & { outcomes?: boolean })
  | { type: "weather"; revision: number; weather: string }
  | { type: "activate"; id: string; revision: number; serial: number; skill: string }
  | ({ type: "record"; ticket: string } & Omit<PlanEvidence, "at">);

export type ResidentFrame =
  | ({ type: "offer"; voice?: true } & RoomDelivery)
  | { type: "used"; id: string; ok: boolean; serial?: number; reason?: string }
  | { type: "used"; id: string; ok: true; layout: number };

const only = (x: Fields, ...keys: string[]) => Object.keys(x).every(key => keys.includes(key));
const text = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const id = (x: unknown): x is string => typeof x === "string" && /^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x));

export function isPageFrame(x: unknown): x is PageFrame {
  if (!record(x)) return false;
  if (x.type === "view") {
    const p = x.place;
    return only(x, "type", "place", "revision", "sharing", "listening", "busy", "activity", "sky", "actions")
      && record(p) && (p.kind === "adjacent" ? only(p, "kind", "seat") && text(p.seat)
        : only(p, "kind") && (p.kind === "near" || p.kind === "same"))
      && count(x.revision) && x.revision > 0 && typeof x.sharing === "boolean" && typeof x.listening === "boolean"
      && typeof x.busy === "boolean" && Array.isArray(x.actions) && x.actions.every(text)
      && (x.activity === undefined || x.sharing && text(x.activity))
      && (x.sky === undefined || x.sharing && x.sky === true);
  }
  if (x.type === "leave") return only(x, "type");
  if ("turn" in x) {
    if (typeof x.turn !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.turn)) return false;
    if (x.type === "use") return only(x, "type", "id", "turn") && id(x.id);
    const d = x.detail;
    return x.type === "result" && only(x, "type", "turn", "status", "detail") && text(x.status)
      && (d === undefined || (record(d) && only(d, "phase", "cause") && text(d.phase)
        && (d.cause === undefined || text(d.cause))));
  }
  if (!id(x.id)) return false;
  switch (x.type) {
    case "call": return only(x, "type", "id", "text") && text(x.text);
    case "use":
      if ("move" in x) {
        const m = x.move;
        return only(x, "type", "id", "move") && record(m)
          && only(m, "book", "source", "dest", "layout", "revision")
          && count(m.book) && count(m.layout) && count(m.revision) && text(m.source) && text(m.dest);
      }
      return only(x, "type", "id", "skill", "revision", "serial", "bite")
        && text(x.skill) && count(x.revision) && count(x.serial)
        && (x.bite === undefined || count(x.bite));
    case "seat": {
      const r = x.request;
      return only(x, "type", "id", "request") && record(r) && only(r, "id", "revision", "seat", "kind")
        && text(r.id) && count(r.revision) && text(r.seat) && text(r.kind);
    }
    case "result": return only(x, "type", "id", "shown") && typeof x.shown === "boolean";
    default: return false;
  }
}

export function isResidentFrame(x: unknown): x is ResidentFrame {
  if (!record(x) || !id(x.id)) return false;
  if (x.type === "used") {
    if ("layout" in x) return only(x, "type", "id", "ok", "layout") && x.ok === true && count(x.layout);
    return only(x, "type", "id", "ok", "serial", "reason") && typeof x.ok === "boolean"
      && (x.serial === undefined || count(x.serial)) && (x.reason === undefined || text(x.reason));
  }
  if (x.type !== "offer" || !count(x.revision)) return false;
  if (x.kind === "act") return x.revision > 0 && only(x, "type", "id", "revision", "kind", "action") && text(x.action);
  return x.kind === "say" && only(x, "type", "id", "revision", "kind", "text", "replyTo", "voice")
    && text(x.text) && (x.voice === undefined || x.voice === true)
    && (x.replyTo === undefined ? x.revision > 0 : id(x.replyTo));
}
