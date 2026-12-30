/// <reference lib="dom.asynciterable" />
import { frames } from '../../../../packages/ema/src/worlds/room-wire.ts'

const limit = 64 * 1024

export function openFeed(options: {
  url: string
  client: string
  connected(): void
  disconnected(reason: string): void
  observe(snapshot: unknown): void
  receive?(frame: unknown): void
  replaced?(): void
  fetch?: typeof fetch
}) {
  const request = options.fetch ?? fetch
  const { url, client } = options
  const controller = new AbortController()
  const encoder = new TextEncoder()
  let stream: string | null | undefined
  let closing = false, seq = 0, queued = 0
  let pending = Promise.resolve()

  const post = (body: string, keepalive = false) => request(url, {
    method: 'POST', mode: 'same-origin', redirect: 'error', signal: controller.signal,
    headers: { 'content-type': 'application/json', 'x-snow-live': '1' }, body, keepalive,
  })

  function stop(reason: unknown) {
    const notify = !closing
    closing = true
    stream = null
    controller.abort()
    if (notify) options.disconnected(String(reason))
  }
  function replace() {
    if (!stream) return
    stream = null
    if (!closing) options.replaced?.()
  }
  function receive(line: string) {
    if (closing) return
    const message: unknown = JSON.parse(line)
    if (!message || typeof message !== 'object') throw new Error('invalid feed message')
    if (stream === undefined) {
      if (!('stream' in message) || typeof message.stream !== 'string' || !message.stream) {
        throw new Error('missing feed identity')
      }
      stream = message.stream
      options.connected()
    } else if ('public' in message) options.observe(message.public)
    else if ('replaced' in message && message.replaced === true) replace()
    else if (stream && 'frame' in message) options.receive?.(message.frame)
  }

  async function listen() {
    const body = JSON.stringify({ op: 'open', client })
    if (encoder.encode(body).length > limit) throw new Error('feed request too large')
    const response = await post(body)
    if (!response.ok || !response.body) throw new Error('feed unavailable')
    await frames(response.body, limit - 1, receive)
    if (!closing) throw new Error('feed ended')
  }
  void listen().catch(stop)

  return {
    get stream() { return stream },
    send(frame: unknown): boolean {
      if (!stream || closing) return false
      let body: string
      try { body = JSON.stringify({ op: 'event', client, stream, seq: seq + 1, frame }) }
      catch { return false }
      const bytes = encoder.encode(body).length
      if (queued + bytes > limit) return false
      queued += bytes
      seq++
      pending = pending.then(async () => {
        if (!stream) return
        const response = await post(body, true)
        if (response.status === 409) replace()
        else if (response.status !== 204) throw new Error('feed event failed')
      }).catch(stop).finally(() => { queued -= bytes })
      return true
    },
    async close() {
      closing = true
      await pending
      stop('closed')
    },
  }
}
