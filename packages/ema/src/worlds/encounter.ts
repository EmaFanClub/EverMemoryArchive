// A connection already identifies the two peers. Only the page can say who is
// present and what is still welcome there; only the home can confirm a change.
export type View = {
  type: "view"
  at: "room" | "near" | "seat"
  seat?: string
  busy?: true
  share?: string
  activity?: string
  weather?: true | string
  chat?: string
  actions?: Record<string, string>
}

const bookSites = ["shelf", "tray", "table", "night", "sofa"] as const
type BookSite = typeof bookSites[number]
type BookMove = { book: number; source: BookSite; dest: BookSite; layout: number; revision: number }

export type PageFrame =
  | View
  | { type: "leave" }
  | { type: "call"; id: string; text: string }
  | { type: "use"; id: string; skill: string; revision: number; serial: number; bite?: number; share?: string }
  | { type: "use"; id: string; move: BookMove; share?: string }
  | { type: "use"; id: string; turn: string }
  | { type: "seat"; id: string; request: {
    id: string; revision: number; seat: "sofaWindow" | "sofaInner"; kind: "read" | "listen" | "sit" | "tea"
  } }
  | { type: "result"; id: string; shown: boolean; reason?: string }
  | { type: "result"; turn: string; status: string; detail?: { phase: string; cause?: string } }

export type Proposal =
  | ({ type: "offer"; kind: "say"; text: string; voice?: true } & ({ chat: string } | { replyTo: string }))
  | { type: "offer"; kind: string; permit: string }

export type ResidentFrame =
  | (Proposal & { id: string })
  | { type: "used"; id: string; ok: boolean; serial?: number; reason?: string }
  | { type: "used"; id: string; ok: true; layout: number }

type Fields = Record<string, unknown>
const record = (x: unknown): x is Fields => x !== null && typeof x === "object" && !Array.isArray(x)
const only = (x: Fields, ...keys: string[]) => Object.keys(x).every(key => keys.includes(key))
const text = (x: unknown): x is string => typeof x === "string" && x.trim() !== ""
const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0
const id = (x: unknown): x is string => typeof x === "string" && /^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x))

export function isPageFrame(x: unknown): x is PageFrame {
  if (!record(x)) return false
  if (x.type === "view") {
    return only(x, "type", "at", "seat", "busy", "share", "activity", "weather", "chat", "actions")
      && (x.at === "seat" ? text(x.seat) : (x.at === "near" || x.at === "room") && x.seat === undefined)
      && (x.share === undefined ? x.activity === undefined && x.weather === undefined : text(x.share))
      && (x.activity === undefined || text(x.activity))
      && (x.weather === undefined || x.weather === true || text(x.weather))
      && (x.busy === undefined || (x.busy === true && x.chat === undefined && x.actions === undefined))
      && (x.chat === undefined || text(x.chat))
      && (x.actions === undefined || (record(x.actions) && Object.entries(x.actions)
        .every(([kind, permit]) => kind !== "say" && text(kind) && text(permit))))
  }
  if (x.type === "leave") return only(x, "type")
  // Studio resolves the original one-shot grant and checks the reported outcome.
  // The page cannot replace its skill or mix it with a visit receipt.
  if ("turn" in x) {
    if (typeof x.turn !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x.turn)) return false
    if (x.type === "use") return only(x, "type", "id", "turn") && id(x.id)
    const d = x.detail
    return x.type === "result" && only(x, "type", "turn", "status", "detail") && text(x.status)
      && (d === undefined || (record(d) && only(d, "phase", "cause") && text(d.phase)
        && (d.cause === undefined || text(d.cause))))
  }
  if (!id(x.id)) return false
  switch (x.type) {
    case "call": return only(x, "type", "id", "text") && text(x.text)
    case "use":
      if (x.share !== undefined && !text(x.share)) return false
      if ("move" in x) {
        const m = x.move
        return only(x, "type", "id", "move", "share") && record(m)
          && only(m, "book", "source", "dest", "layout", "revision")
          && count(m.book) && m.book < 11 && count(m.layout) && count(m.revision)
          && bookSites.some(s => s === m.source) && bookSites.some(s => s === m.dest) && m.source !== m.dest
      }
      return only(x, "type", "id", "skill", "revision", "serial", "bite", "share")
        && text(x.skill) && count(x.revision) && count(x.serial)
        && (x.bite === undefined || (count(x.bite) && x.bite >= 1 && x.bite <= 4))
    case "seat": {
      const r = x.request
      return only(x, "type", "id", "request") && record(r) && only(r, "id", "revision", "seat", "kind")
        && text(r.id) && count(r.revision) && (r.seat === "sofaWindow" || r.seat === "sofaInner")
        && (r.kind === "read" || r.kind === "listen" || r.kind === "sit" || r.kind === "tea")
    }
    case "result":
      return only(x, "type", "id", "shown", "reason") && typeof x.shown === "boolean"
        && (x.reason === undefined || text(x.reason))
    default: return false
  }
}

export function isResidentFrame(x: unknown): x is ResidentFrame {
  if (!record(x) || !id(x.id)) return false
  if (x.type === "used") {
    if ("layout" in x) return only(x, "type", "id", "ok", "layout") && x.ok === true && count(x.layout)
    return only(x, "type", "id", "ok", "serial", "reason") && typeof x.ok === "boolean"
      && (x.serial === undefined || count(x.serial)) && (x.reason === undefined || text(x.reason))
  }
  if (x.type !== "offer") return false
  if (x.kind !== "say") return only(x, "type", "id", "kind", "permit") && text(x.kind) && text(x.permit)
  return only(x, "type", "id", "kind", "text", "chat", "replyTo", "voice")
    && text(x.text) && (x.voice === undefined || x.voice === true)
    && ("replyTo" in x ? id(x.replyTo) && !("chat" in x) : text(x.chat))
}

// Check at offer and presentation, never for an already displayed line.
// The page consumes the outstanding call once; it never becomes a chat permit.
export function allowed(view: View | undefined, message: Proposal, callId?: string): boolean {
  if ("replyTo" in message) return message.replyTo === callId
  if ("chat" in message) return text(message.chat) && message.chat === view?.chat
  return text(message.permit) && message.permit === view?.actions?.[message.kind]
}
