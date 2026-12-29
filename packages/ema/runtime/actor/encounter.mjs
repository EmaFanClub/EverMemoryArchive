import { allowed } from '../../src/worlds/encounter.ts'

// The resident can see what is offered, not the page's bearer keys.
function visible({ view, call }) {
  const { type, share, chat, actions, ...place } = view ?? {}
  return {
    visitor: share ? Object.freeze(place) : undefined,
    busy: !!place.busy,
    addressed: !!(chat || call),
    actions: Object.freeze(Object.keys(actions ?? {})),
  }
}

// The transport opens a link only on an active request, never for a spectator.
export function createEncounter({ perform, beside, record = () => {} }) {
  let page
  let visiting = false

  // The actor keeps one observation while thinking. A newer menu cannot supply
  // a permission absent from that observation, or replace a withdrawn one.
  function observe() {
    if (!page?.view && !page?.call) return
    const { scene, view, call, speech } = page
    const snapshot = visible(page)
    function isCurrent() {
      // A direct call grants a reply, not permission to submit a withdrawn view.
      return page?.scene === scene && call === page.call &&
        view?.share === page.view?.share && view?.busy === page.view?.busy
    }

    function finish() {
      if (!call || page?.call !== call) return false
      page.call = undefined
      return true
    }

    // The menu and the eventual offer must use the same original grant.
    function proposal(kind) {
      const frame = { type: 'offer', kind }
      if (kind === 'say') {
        if (!speech || speech !== page?.speech) return
        frame.chat = view.chat
      } else {
        if (scene !== page?.scene) return
        frame.permit = view?.actions?.[kind]
      }
      if (allowed(page.view, frame)) return frame
    }

    function offer(key, kind, text) {
      let frame
      if (kind === 'say' && call) {
        if (!finish()) return false
        frame = { type: 'offer', kind, replyTo: call.id }
      } else {
        frame = proposal(kind)
        if (!frame) return false
      }
      if (kind === 'say') frame.text = text
      frame.id = String(++page.offered)
      // A page may answer synchronously. Sending is not evidence of presentation.
      page.pending.set(frame.id, { key, kind, text })
      return send(page, frame)
    }

    return Object.freeze({ ...snapshot, call, isCurrent, offer, finish,
      get actions() { return Object.freeze(snapshot.actions.filter(proposal)) },
    })
  }

  // Check the raw seat even when the visitor didn't share it with the resident.
  // Losing a position cannot withdraw an uninterrupted invitation to speak.
  function setView(link, view, moved = false) {
    if (view?.chat !== link.view?.chat) link.speech = view?.chat && {}
    if (moved || view?.at === 'seat' && !beside?.(view.seat)) {
      link.scene = {}
      if (view) view = { type: 'view', at: 'room', busy: view.busy, chat: view.chat }
    }
    link.view = view
  }

  function clear(link, type, shared = false) {
    // Standing up ends the old position, not a direct invitation or the
    // ability to acknowledge what was already presented on the same link.
    setView(link, type === 'invalidate' ? link.view : undefined, true)
    if (type !== 'invalidate') {
      link.call = undefined
      // The page sends completed receipts before leave and cancels the rest.
      link.pending.clear()
    }
    const event = { type }
    if (type === 'leave') {
      if (!link.present) return
      // The pairing service, not physical proximity, confirms life sharing.
      event.shared = shared
      link.present = false
      visiting = false
    }
    record(event)
  }

  function send(link, frame) {
    if (link !== page) return false
    try {
      if (link.send(frame) !== false) return true
    } catch {
      // The stream is no longer usable. Do not replay a possibly delivered action.
    }
    link.disconnect()
    return false
  }

  function report(link, frame) {
    const previous = link.view
    const arrived = !visiting
    visiting = true
    link.present = true
    setView(link, structuredClone(frame))
    const reset = !!previous?.share && previous.share !== link.view.share
    record({ type: 'view', ...visible(link), arrived, reset })
  }

  async function operate(link, frame) {
    const { type, id, share, ...request } = frame
    const scene = link.scene
    // A page may use a cup even if nobody is watching. Only this particular
    // stretch of shared proximity can turn the world's change into a sighting.
    const witnessed = type === 'use' && share && share === link.view?.share && link.view.at !== 'room'
    let outcome
    try {
      outcome = await perform({ ...(type === 'seat' ? request.request : request), op: type })
    } catch {
      outcome = { ok: false, reason: 'unconfirmed' }
    }
    // Moving the resident can invalidate the scene, not a completed home request.
    if (page !== link) return
    if (witnessed && link.scene === scene && link.view?.share === share && link.view.at !== 'room' &&
        outcome?.ok === true && outcome.fact?.changes?.length) {
      record({ type: 'seen', fact: outcome.fact })
    }
    const receipt = { type: 'used', id, ok: outcome?.ok === true }
    if (receipt.ok) {
      if (Number.isSafeInteger(outcome.layout)) receipt.layout = outcome.layout
      else if (Number.isSafeInteger(outcome.serial)) receipt.serial = outcome.serial
    } else {
      receipt.reason = ['busy', 'stale', 'invalid', 'moved', 'covered', 'full', 'surface'].includes(outcome?.reason)
        ? outcome.reason : 'unconfirmed'
    }
    send(link, receipt)
  }

  function receive(link, frame) {
    // Pairing checks the page frame and adds its own outcome-recording grant.
    if (link !== page) return
    switch (frame.type) {
      case 'view': return report(link, frame)
      case 'weather': {
        // A late reading can enrich this visit, never start or restore one.
        const view = link.view
        if (frame.share && frame.share === view?.share && view.at !== 'room' && !view.busy)
          view.weather = frame.weather
        return
      }
      case 'leave': return clear(link, 'leave', frame.shared)
      case 'record':
        record(frame)
        return
      case 'result': {
        const pending = link.pending.get(frame.id)
        if (!pending) return
        link.pending.delete(frame.id)
        record({ ...frame, ...pending })
        return
      }
    }
    // Ordered requests share a sequence, whereas actual results can arrive out of order.
    if (Number(frame.id) <= link.requested) return
    link.requested = Number(frame.id)
    if (frame.type === 'call') {
      link.call = Object.freeze({ id: frame.id, text: frame.text })
      record({ type: 'call' })
    } else if (frame.type === 'use' || frame.type === 'seat' || frame.type === 'activate') {
      // Keep the ordered input free for withdrawal while the home is busy.
      void operate(link, frame)
    }
  }

  function open({ send, close: closePeer }) {
    // All transports meet here. Detach before closing the old peer, which can
    // synchronously call its own close hook back into this resident.
    close('replaced')
    const link = { send, close: closePeer, scene: {}, requested: 0, offered: 0, pending: new Map() }
    page = link
    link.disconnect = () => {
      if (page !== link) return
      page = undefined
      // A broken link withdraws capabilities, but is not an observed departure.
      clear(link, 'disconnect')
    }
    return { onEvent: frame => receive(link, frame), close: link.disconnect }
  }

  function close(reason = 'closed') {
    const link = page
    if (!link) return
    link.disconnect()
    link.close?.(reason)
  }

  return { open, observe, close, invalidate: () => page && clear(page, 'invalidate') }
}
