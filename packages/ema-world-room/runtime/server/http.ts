import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

const limit = 64 * 1024

type Peer<Frame> = {
  onEvent(frame: Frame): void | Promise<void>
  close(reason?: string): void
}
export type Channel = { client: string; send(frame: unknown): boolean; close(reason?: string): void }
type Context = { req: IncomingMessage; res: ServerResponse; principal: string }
type PageKey = { principal: string; client: string; stream: string }
type RequestBody = { client: string; op?: unknown; stream?: unknown; seq?: unknown; frame?: unknown }

export function serveFeed<S, Frame, P extends Peer<Frame>>(hooks: {
  subscribe?(publish: (snapshot: S | null, readCurrent?: () => S | null | undefined) => void): () => void
  open?(channel: Channel): Promise<P>
  accept?(frame: unknown): frame is Frame
  admit?(frame: Frame, snapshot: S | undefined, alreadyActive: boolean): boolean | object
}) {
  const pages = new Map<string, ReturnType<typeof connect>>()
  let closed = false
  let unsubscribe: (() => void) | undefined
  let read: () => S | undefined = () => undefined

  function connect({ res, principal }: Context, client: string) {
    const stream = randomUUID()
    let retired: string | undefined
    let expected: number | undefined = 1
    let peer: P | null = null
    let opening: Promise<void> | undefined
    const live = () => retired === undefined && !res.destroyed && !res.writableEnded

    function retire(reason = 'replaced') {
      if (retired !== undefined) return
      retired = reason
      opening = undefined
      if (reason === 'replaced') write({ replaced: true })
      peer?.close(reason)
      peer = null
    }
    function end(reason = 'closed') {
      if (!pages.delete(stream)) return
      retire(reason)
      res.end()
      if (!pages.size) {
        read = () => undefined
        unsubscribe?.()
        unsubscribe = undefined
      }
    }
    function write(message: object): boolean {
      const line = JSON.stringify(message) + '\n'
      if (res.destroyed || res.writableEnded || res.writableLength + Buffer.byteLength(line) > limit) {
        end()
        return false
      }
      res.write(line)
      return true
    }

    const channel: Channel = {
      client: randomUUID(),
      send: frame => live() && write({ frame }),
      close(reason) {
        if (!live()) return
        if (reason === 'replaced') retire()
        else end(reason)
      },
    }
    async function activate(): Promise<P | null> {
      const { open } = hooks
      if (!live() || !open) return null
      opening ??= open(channel).then(next => {
        if (live()) peer = next
        else next.close(retired)
      }).catch(() => retire())
      await opening
      return live() ? peer : null
    }
    async function event(seq: unknown, frame: unknown) {
      if (typeof seq !== 'number' || seq !== expected || !hooks.accept?.(frame)) return false
      expected = undefined
      const allow = hooks.admit?.(frame, read(), peer !== null) ?? true
      if (allow === false) return false
      if (allow === true) {
        const target = peer ?? await activate()
        if (!target || !live()) return false
        void Promise.resolve(target.onEvent(frame)).catch(() => retire())
      } else if (!channel.send(allow)) return false
      expected = seq + 1
      return true
    }
    const page = {
      get client() { return live() ? channel.client : null },
      get peer() { return live() ? peer : null },
      read: () => live() ? read() : undefined,
      activate,
    }
    return { principal, client, stream, page, event, write, retire, end }
  }

  function find({ stream, client, principal }: PageKey) {
    const entry = pages.get(stream)
    return entry && entry.principal === principal && entry.client === client && entry.page.client ? entry : null
  }
  function publish(value: S | null, current?: () => S | null | undefined) {
    if (value !== null) read = current ? () => current() ?? undefined : () => value
    for (const entry of pages.values()) {
      if (value === null) entry.end()
      else entry.write({ public: value })
    }
  }
  function start(ctx: Context, client: string) {
    const entry = connect(ctx, client)
    pages.set(entry.stream, entry)
    ctx.res.once('close', entry.end)
    ctx.res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
    if (!entry.write({ stream: entry.stream })) return
    if (pages.size === 1 && hooks.subscribe) {
      const cancel = hooks.subscribe(publish)
      if (pages.size) unsubscribe = cancel
      else cancel()
    } else {
      const value = read()
      if (value !== undefined) entry.write({ public: value })
    }
  }

  return {
    get size() { return pages.size },
    close() { closed = true; publish(null) },
    page(key: PageKey) { return find(key)?.page ?? null },
    async handle({ client, op, stream, seq, frame }: RequestBody, ctx: Context) {
      let status = 409
      if (!closed && ctx.principal) {
        if (op === 'open') return start(ctx, client)
        if (op === 'event' && typeof stream === 'string') {
          const entry = find({ client, stream, principal: ctx.principal })
          if (await entry?.event(seq, frame).catch(() => false)) status = 204
          else entry?.retire()
        }
      }
      ctx.res.writeHead(status).end()
    },
  }
}
