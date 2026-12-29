import { allowed, isResidentFrame } from "../../../../packages/ema/src/worlds/encounter.ts"

// read() supplies a fresh local observation. Only these public facts and
// permissions go on the wire, never the observation itself.
function describe(now, before, previous, key) {
  const sameResident = previous && now.resident === before.resident
  const sameRange = sameResident && (now.at === "room") === (before.at === "room")
  const sameSpot = sameResident && now.at === before.at && now.seat === before.seat && now.place === before.place
  const view = { type: "view", at: now.at }
  if (now.at === "seat") view.seat = now.seat
  if (now.share === true) {
    view.share = (sameRange && previous.share) || key()
    if (typeof now.activity === "string" && now.activity.trim()) view.activity = now.activity
    if (now.weather === true) view.weather = true
  }
  if (now.busy === true) return { ...view, busy: true }
  if (now.chat === true) view.chat = previous?.chat ?? key()
  const menu = now.enabled === false ? [] : (now.actions ?? []).filter(kind => kind !== "say").sort()
  if (menu.length) {
    const old = sameSpot && previous.actions
    view.actions = Object.fromEntries(menu.map(kind => [
      kind, old && Object.hasOwn(old, kind) ? old[kind] : key(),
    ]))
  }
  return view
}

// One page owns the choices. A new connection never inherits its grants,
// unanswered invitation, pending home requests or unfinished presentations.
export function createEncounter({ send, read, present, changed, close }) {
  let online = false, here = false, reading, view
  let sequence = 0, grant = 0, lastOffer = 0, invitation
  const key = () => String(++grant)
  const id = () => String(++sequence)
  const waiting = new Map()
  const presenting = new Set()
  const active = () => view || invitation || waiting.size || presenting.size
  const visitorPlace = () => reading.place ?? (reading.at === "seat" ? reading.seat : reading.at)

  function clear() {
    view = invitation = undefined
    for (const finish of waiting.values()) finish({ ok: false, reason: "unconfirmed" })
    waiting.clear()
    for (const job of presenting) job.controller.abort()
    presenting.clear()
  }

  function disconnected(reason) {
    online = false
    here = false
    reading = undefined
    lastOffer = 0
    clear()
    changed?.(page, reason)
  }

  function transmit(frame) {
    if (online && send(frame) === false) disconnected()
    return online
  }

  function revoke() {
    for (const job of presenting) if (!job.valid()) job.controller.abort()
  }

  function sample() {
    const before = reading
    reading = read()
    if (!reading) {
      if (online && active()) {
        close?.()
        if (online) disconnected()
      } else changed?.(page)
      return false
    }
    if (online && here) {
      const next = describe(reading, before, view, key)
      // A resident who moved has put away the previous view, even if the
      // only thing the next view says is that the visitor is still here.
      if (before?.resident !== reading.resident || JSON.stringify(next) !== JSON.stringify(view)) {
        view = next
        if (!transmit(next)) return false
      }
      revoke()
    }
    changed?.(page)
    return online
  }

  function connected() {
    online = true
    sample()
  }

  function enter() {
    here = true
    sample()
  }

  function leave() {
    const announce = active()
    here = false
    clear()
    if (announce) transmit({ type: "leave" })
    changed?.(page)
  }

  function call(text) {
    if (typeof text !== "string" || !text.trim() || !sample()) return
    const frame = { type: "call", id: id(), text }
    invitation = { id: frame.id, claimed: false }
    if (!transmit(frame)) return
    revoke()
    return frame.id
  }

  function request(frame) {
    if (!sample()) return Promise.resolve({ ok: false, reason: "unconfirmed" })
    frame.id = id()
    // Studio authorizes its own turn, not a near-by visitor's observation.
    if (frame.type === "use" && !("turn" in frame) && view?.share && view.at !== "room") frame.share = view.share
    return new Promise(resolve => {
      waiting.set(frame.id, resolve)
      transmit(frame)
    })
  }

  function use({ move, skill, revision, serial, bite }) {
    if (move) {
      const { book, source, dest, layout, revision } = move
      return request({ type: "use", move: { book, source, dest, layout, revision } })
    }
    const frame = { type: "use", skill, revision, serial }
    if (bite !== undefined) frame.bite = bite
    return request(frame)
  }

  function seat({ id, revision, seat, kind }) {
    return request({ type: "seat", request: { id, revision, seat, kind } })
  }

  function activate(turn) {
    return request({ type: "use", turn })
  }

  function outcome(turn, status, detail) {
    const frame = { type: "result", turn, status }
    if (detail) {
      frame.detail = { phase: detail.phase }
      if (detail.cause !== undefined) frame.detail.cause = detail.cause
    }
    return transmit(frame)
  }

  function receive(frame) {
    if (!online || !isResidentFrame(frame)) return
    if (frame.type === "used") {
      const { type, id, ...result } = frame
      const finish = waiting.get(id)
      waiting.delete(id)
      finish?.(result)
      return
    }
    if (Number(frame.id) <= lastOffer) return
    lastOffer = Number(frame.id)
    if (!sample()) return

    const report = (shown, reason) => transmit({
      type: "result", id: frame.id, shown, ...(reason ? { reason } : {}),
    })
    const reply = frame.replyTo !== undefined ? invitation : undefined
    if (reply?.claimed || !allowed(view, frame, reply?.id)) return report(false, "rejected")
    if (reply) reply.claimed = true

    // The renderer checks current() immediately before committing an async
    // effect. Withdrawing one grant does not cancel an unrelated presentation.
    const controller = new AbortController()
    let runningAt
    const job = {
      controller,
      valid: () => runningAt !== undefined
        ? !reading.busy && reading.enabled !== false && visitorPlace() === runningAt
        : (!reply || reply === invitation) && allowed(view, frame, reply?.id),
    }
    presenting.add(job)
    const current = () => presenting.has(job) && sample() && !controller.signal.aborted
    // Commit once, synchronously with starting the real action. Its own motion
    // can change the menu. Starting is not an acknowledgement of completion.
    function started() {
      if (frame.kind === "say" || runningAt !== undefined || !current()) return false
      runningAt = visitorPlace()
      return true
    }
    function finish(value) {
      if (!presenting.delete(job)) return
      if (reply === invitation) invitation = undefined
      if (controller.signal.aborted) return report(false, "cancelled")
      if (value === true) return report(true)
      report(false, ["cancelled", "rejected", "failed"].includes(value) ? value : "failed")
    }
    try {
      const result = present?.(frame, { current, started, signal: controller.signal })
      if (result?.then) return Promise.resolve(result).then(finish, () => finish("failed"))
      finish(result)
    } catch {
      finish("failed")
    }
  }

  const page = {
    get online() { return online },
    get here() { return here },
    get reading() { return reading },
    connected, disconnected, receive, enter, leave, sample, call, use, seat, activate, outcome,
  }
  return page
}
