import { randomUUID } from 'node:crypto'

// Only the authenticated route supplies principal. Neither a page's client label
// nor the actor's private connection id is an address for sending to a page.
export function createEncounterLinkServer({ open, accept = () => true, admit = () => true, subscribe }) {
  const streams = new Map()
  let stopped = false
  let source = null

  // Only public projections are shared. Encode them at the HTTP boundary.
  const projection = snapshot => JSON.stringify({ public: snapshot }) + '\n'

  function watch(slot) {
    if (!subscribe) return
    if (source) {
      if (source.read) slot.write(projection(source.read()))
      return
    }
    const live = source = {}
    try {
      live.cancel = subscribe((snapshot, readCurrent) => {
        if (source !== live) return
        if (snapshot === null) {
          for (const page of streams.values()) page.close()
          return
        }
        // Only the source knows how a quiet scene progresses for a later viewer.
        live.read = readCurrent ?? (() => snapshot)
        const line = projection(snapshot)
        for (const page of streams.values()) page.write(line)
      })
      // A source can end synchronously inside subscribe().
      if (source !== live) live.cancel?.()
    } catch {
      slot.close()
    }
  }

  function lookup({ principal, client, stream }) {
    const slot = streams.get(stream)
    return slot?.page.client && slot.principal === principal && slot.label === client ? slot : null
  }

  function listen(res, principal, label) {
    const stream = randomUUID()
    let client = randomUUID(), peer = null, opening
    // A page can read before it takes the seat. Retiring that seat revokes
    // even a handle held across an await, without ending the public stream.
    const page = {
      get client() { return client },
      get peer() { return peer },
      read: () => client ? source?.read?.() : undefined,
      async activate() {
        if (!open || !client) return null
        opening ??= connect()
        await opening
        return peer
      },
    }
    const slot = { principal, label, page, close, write, send, seq: 0, busy: false }

    function retire(reason) {
      if (!client) return
      client = null
      const old = peer
      peer = null
      try {
        old?.close(reason)
      } catch {
        // The transport may already have gone away.
      }
      if (reason === 'replaced') write('{"replaced":true}\n')
      else close()
    }

    function close() {
      if (!streams.delete(stream)) return
      retire('lost')
      if (!res.destroyed && !res.writableEnded) res.end()
      if (!streams.size && source) {
        const old = source
        source = null
        old.cancel?.()
      }
    }

    function write(line) {
      try {
        if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain &&
            Buffer.byteLength(line) <= 64 * 1024) {
          res.write(line)
          return true
        }
      } catch {
        // A broken private stream must not redirect an offer to the next page.
      }
      close()
      return false
    }

    function send(frame) {
      return !!client && write(JSON.stringify({ frame }) + '\n')
    }

    async function connect() {
      try {
        const session = await open({ client, send, close: retire })
        if (!client) session?.close?.()
        else if (typeof session?.onEvent === 'function') peer = session
        else close()
      } catch {
        if (client) close()
      }
    }

    streams.set(stream, slot)
    res.once('close', close)
    res.once('error', close)
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'private, no-store, no-transform',
      'x-accel-buffering': 'no',
    })
    res.write(JSON.stringify({ stream }) + '\n')
    watch(slot)
  }

  async function handle(body, { req, res, principal }) {
    function reply(status) {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, { 'cache-control': 'no-store' })
      res.end()
    }

    if (stopped) return reply(503)
    if (req.method !== 'POST' || req.headers['x-snow-live'] !== '1' ||
        typeof principal !== 'string' || !principal) return reply(403)
    const { client, op, stream, seq, frame } = body ?? {}
    if (typeof client !== 'string' || !client) return reply(400)
    if (op === 'open') return listen(res, principal, client)
    if (!open) return reply(403)
    if (op !== 'event' || !frame || typeof frame !== 'object' || Array.isArray(frame) ||
        !Number.isSafeInteger(seq) || !accept(frame) ||
        Buffer.byteLength(JSON.stringify(body)) > 64 * 1024) {
      return reply(400)
    }
    const slot = lookup({ principal, client, stream })
    if (!slot || slot.busy || seq !== slot.seq + 1) return reply(409)
    const { page } = slot
    // The pairing policy, not this delivery channel, knows what may
    // establish an interaction. A rejected event cannot displace a visitor.
    const admission = admit(frame, page.read(), !!page.peer)
    if (!admission) return reply(409)
    slot.seq = seq
    if (admission !== true) return reply(slot.send(admission) ? 204 : 409)
    slot.busy = true
    try {
      const peer = await page.activate()
      if (!peer || peer !== page.peer) return reply(409)
      const accepted = await peer.onEvent(frame)
      if (accepted !== false) return reply(204)
    } catch {
      // Do not expose upstream exceptions or invite a retry of a consumed event.
    } finally {
      slot.busy = false
    }
    if (!page.client) return reply(409)
    slot.close()
    reply(502)
  }

  function close() {
    stopped = true
    for (const slot of streams.values()) slot.close()
  }

  function page(binding) {
    return lookup(binding)?.page ?? null
  }

  return { handle, page, close, get size() { return streams.size } }
}
