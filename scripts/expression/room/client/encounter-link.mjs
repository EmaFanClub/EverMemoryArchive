// One page, one response stream. A new connection never inherits this one's queue.
export function openEncounterLink({
  url, client, connected, disconnected, observe, receive, replaced, fetch: request = globalThis.fetch,
}) {
  const controller = new AbortController()
  const encoder = new TextEncoder()
  let stream
  let seq = 0
  let closing = false
  let departing = false
  let writing = null
  let queuedBytes = 0
  const outbox = []

  function post(body, keepalive = false) {
    return request(url, {
      method: 'POST',
      mode: 'same-origin',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-snow-live': '1' },
      signal: controller.signal,
      body,
      keepalive,
    })
  }

  function finish(reason) {
    if (controller.signal.aborted) return
    stream = null
    outbox.length = 0
    controller.abort()
    disconnected?.(reason)
  }

  function retire() {
    if (!stream) return
    stream = null
    outbox.length = 0
    replaced?.()
  }

  async function flush() {
    try {
      // HTTP/1 requests may use different sockets. Never let one overtake another.
      while (outbox.length) {
        const { body, keepalive, size } = outbox.shift()
        const response = await post(body, keepalive)
        // A stale POST can finish before the replacement marker on the downlink.
        if (response.status === 409) return retire()
        if (response.status !== 204) return finish('lost')
        queuedBytes -= size
      }
    } catch {
      if (stream) finish('lost')
    } finally {
      writing = null
      if (closing) finish('closed')
    }
  }

  function send(frame) {
    if (!stream || closing) return false
    try {
      const body = JSON.stringify({ client, op: 'event', stream, seq: ++seq, frame })
      const size = encoder.encode(body).length
      // Bound the pending writes to one fetch keepalive budget, not a time window.
      if (queuedBytes + size > 64 * 1024) throw new RangeError()
      queuedBytes += size
      departing = frame.type === 'leave'
      outbox.push({ body, size, keepalive: departing })
      if (!writing) writing = flush()
      return true
    } catch {
      finish('lost')
      return false
    }
  }

  async function listen() {
    const response = await post(JSON.stringify({ client, op: 'open' }))
    if (!response.ok || !response.body) return finish('lost')
    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let pending = ''
    while (!controller.signal.aborted) {
      const { done, value } = await reader.read()
      if (done) return finish('lost')
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop()
      if (pending.length > 64 * 1024) return finish('lost')
      for (const line of lines) {
        if (controller.signal.aborted) return
        const packet = JSON.parse(line)
        if (closing) continue
        if (stream === undefined) {
          if (typeof packet.stream !== 'string' || !packet.stream) return finish('lost')
          stream = packet.stream
          connected?.()
        } else if ('public' in packet) observe?.(packet.public)
        else if (packet.replaced) retire()
        else if (stream && packet.frame) receive?.(packet.frame)
      }
    }
  }

  void listen().catch(() => finish('lost'))
  return {
    // A pending handshake is not a displaced visitor. Only the latter may
    // need a new stream when the user explicitly asks to rejoin.
    get stream() { return closing ? null : stream },
    send,
    async close() {
      // Drain an explicit departure. Otherwise cancel even an unfinished handshake.
      closing = true
      if (stream && departing && writing) await writing
      finish('closed')
    },
  }
}
