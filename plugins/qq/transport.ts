import { setTimeout as wait } from 'node:timers/promises'

export type QQConfig = { appId: string; appSecret: string }
export type QQTarget = { kind: 'c2c' | 'group'; targetId: string }
export type QQPermission = QQTarget & { allowed: boolean }
export type QQMessage = QQTarget & {
  senderId: string; senderName?: string; messageId: string; text: string; timestamp: string; direct?: boolean
}
export type QQSend = QQTarget & { text: string; replyTo?: string; seq?: number }
export type QQResult = { status: 'confirmed'; messageId: string } |
  { status: 'rejected' | 'unknown'; reason: string; submitted?: false }
export type QQState = 'connecting' | 'online' | 'reconnecting' | 'offline'

type Fields = Record<string, unknown>
type Link = {
  controller: AbortController
  receive: (message: QQMessage) => void
  state: (status: QQState) => void
  permission: (change: QQPermission) => void
  token?: { value: string; expires: number }
  pending?: Promise<string>
  authAfter?: number
  session?: string
  seq?: number
  self?: string
}

function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
}

function id(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s\0]{1,1024}$/u.test(value)
}

function notify<T>(callback: (value: T) => void, value: T) {
  const failed = () => console.error('EMA: QQ event not accepted')
  try { void Promise.resolve(callback(value)).catch(failed) } catch { failed() }
}

function incoming(event: unknown, data: Fields, self?: string): QQMessage | undefined {
  const c2c = event === 'C2C_MESSAGE_CREATE'
  if (!c2c && event !== 'GROUP_AT_MESSAGE_CREATE' && event !== 'GROUP_MESSAGE_CREATE') return
  const author = fields(data.author)
  const senderId = c2c ? author.user_openid : author.member_openid
  const targetId = c2c ? senderId : data.group_openid
  if (!id(senderId) || !id(targetId) || !id(data.id) || senderId === self || author.bot === true ||
      typeof data.content !== 'string' || !data.content.trim() || typeof data.timestamp !== 'string') return
  const name = typeof author.username === 'string' ? author.username.trim() : ''
  const senderName = name && !name.includes(senderId) && !name.includes(targetId) ? name : undefined
  return { kind: c2c ? 'c2c' : 'group', targetId, senderId, senderName, messageId: data.id,
    text: data.content, timestamp: data.timestamp, direct: event !== 'GROUP_MESSAGE_CREATE' }
}

// A platform push setting is neither a chat message nor a local grant.
function permissionChange(event: unknown, data: Fields): QQPermission | undefined {
  if (event === 'GROUP_MSG_REJECT' || event === 'GROUP_MSG_RECEIVE') {
    if (id(data.group_openid)) {
      return { kind: 'group', targetId: data.group_openid, allowed: event === 'GROUP_MSG_RECEIVE' }
    }
  } else if (event === 'C2C_MSG_REJECT' || event === 'C2C_MSG_RECEIVE') {
    const targetId = data.openid ?? data.user_openid
    if (!data.group_openid && id(targetId)) return { kind: 'c2c', targetId, allowed: event === 'C2C_MSG_RECEIVE' }
  }
}

function businessCode(data: Fields) {
  for (const raw of [data.code, data.err_code]) {
    if (raw === undefined) continue
    if (typeof raw !== 'number' && !(typeof raw === 'string' && /^\d+$/.test(raw))) return NaN
    if (Number(raw) !== 0) return Number(raw)
  }
  return 0
}

// Keep credentials on Tencent's origin. Never expose response bodies or transport exceptions.
async function request(link: Link, path: string, token?: string, body?: Fields) {
  const response = await fetch('https://api.bot.qq.com' + path, {
    method: body ? 'POST' : 'GET', redirect: 'error',
    signal: AbortSignal.any([link.controller.signal, AbortSignal.timeout(10_000)]),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'QQBot ' + token }) },
    body: JSON.stringify(body),
  })
  const data = fields(await response.json().catch(() => null))
  const code = businessCode(data)
  if (token && token === link.token?.value && (response.status === 401 || code === 40011027)) {
    link.token = undefined
  }
  return { data, code, http: response.status, ok: response.ok && code === 0 }
}

// One socket per attempt. Only the gateway may reconnect; message POSTs are never replayed.
function gateway(link: Link, url: URL, token: string) {
  return new Promise<number>(resolve => {
    const socket = new WebSocket(url)
    const signal = link.controller.signal
    let heartbeat: NodeJS.Timeout | undefined
    let awaiting = false, closed = false, online = false, resuming = false
    const deadline = setTimeout(stop, 30_000)
    function stop() { finish(1000) }
    function finish(code: number) {
      if (closed) return
      closed = true
      clearTimeout(deadline)
      clearInterval(heartbeat)
      signal.removeEventListener('abort', stop)
      socket.close()
      resolve(code)
    }
    function write(op: number, d: unknown) {
      try { socket.send(JSON.stringify({ op, d })) } catch { stop() }
    }
    function beat() {
      if (awaiting) return stop()
      awaiting = true
      write(1, link.seq ?? null)
    }
    signal.addEventListener('abort', stop, { once: true })
    socket.onclose = event => finish(event.code)
    socket.onerror = stop
    socket.onmessage = ({ data }) => {
      if (closed || typeof data !== 'string') return
      let packet: Fields
      try { packet = fields(JSON.parse(data)) } catch { return stop() }
      const d = fields(packet.d)
      switch (packet.op) {
        case 10: { // HELLO → IDENTIFY or RESUME
          const interval = Number(d.heartbeat_interval)
          if (heartbeat || !Number.isSafeInteger(interval) || interval < 1000 || interval > 300_000) return stop()
          heartbeat = setInterval(beat, interval)
          const auth = 'QQBot ' + token
          if (link.session && link.seq !== undefined) {
            resuming = true
            write(6, { token: auth, session_id: link.session, seq: link.seq })
          } else {
            write(2, { token: auth, intents: 1 << 25, shard: [0, 1] })
          }
          return
        }
        case 1: return beat()
        case 11: awaiting = false; return
        case 7: return stop()
        case 9: // Invalid session; only resume if the gateway explicitly permits it.
          if (packet.d !== true) link.session = link.seq = undefined
          return finish(9)
        case 0: {
          if (!heartbeat) return stop()
          if (packet.t === 'RESUMED' && !resuming) return stop()
          if (typeof packet.s === 'number' && Number.isSafeInteger(packet.s)) link.seq = packet.s
          if (packet.t === 'READY' || packet.t === 'RESUMED') {
            if (packet.t === 'READY') {
              if (!id(d.session_id)) return stop()
              link.session = d.session_id
              const self = fields(d.user).id
              link.self = id(self) ? self : undefined
            }
            clearTimeout(deadline)
            online = true
            notify(link.state, 'online')
          } else if (online || resuming) { // Missed dispatches may precede RESUMED.
            const change = permissionChange(packet.t, d)
            if (change) return notify(link.permission, change)
            const message = incoming(packet.t, d, link.self)
            if (message) notify(link.receive, message)
          }
        }
      }
    }
  })
}

export class QQTransport {
  readonly #config: QQConfig
  #link?: Link

  constructor({ appId, appSecret }: QQConfig) {
    if (!appId.trim() || !appSecret.trim()) throw new Error('Missing QQ credentials')
    this.#config = { appId, appSecret }
  }

  start(receive: Link['receive'], state: Link['state'] = () => {}, permission: Link['permission'] = () => {}) {
    if (this.#link) return
    const link: Link = { controller: new AbortController(), receive, state, permission }
    this.#link = link
    void this.#listen(link)
  }

  stop() {
    const link = this.#link
    if (!link) return
    this.#link = undefined
    link.controller.abort()
    notify(link.state, 'offline')
  }

  async #token(link: Link): Promise<string> {
    if (link.token && link.token.expires > Date.now()) return link.token.value
    if (link.authAfter && link.authAfter > Date.now()) throw new Error('QQ auth paused')
    if (link.pending) return link.pending
    const { appId, appSecret } = this.#config
    link.pending = request(link, '/app/getAppAccessToken', undefined, { appId, clientSecret: appSecret })
      .then(({ ok, data, http, code }) => {
        const seconds = Number(data.expires_in ?? 7200)
        if (!ok || !id(data.access_token) || !(seconds > 0 && Number.isFinite(seconds))) {
          if ((http >= 400 && http < 500) || code === 100001) link.authAfter = Date.now() + 60_000
          throw new Error('QQ token unavailable')
        }
        link.token = { value: data.access_token, expires: Date.now() + Math.max(seconds - 60, seconds / 2) * 1000 }
        return data.access_token
      }).finally(() => { link.pending = undefined })
    return link.pending
  }

  async #listen(link: Link) {
    const { signal } = link.controller
    let delay = 1000
    notify(link.state, 'connecting')
    while (!signal.aborted) {
      let code = 0
      const started = Date.now()
      try {
        const token = await this.#token(link)
        if (signal.aborted) return
        const result = await request(link, '/gateway', token)
        if (result.http === 429 || result.code === 40011003 || result.code === 40023001) delay = 60_000
        if (result.ok && typeof result.data.url === 'string' && !signal.aborted) {
          const url = new URL(result.data.url)
          if (url.protocol === 'wss:' && url.hostname.endsWith('.qq.com') && !url.username && !url.password) {
            code = await gateway(link, url, token)
          }
        }
      } catch { /* Discovery and connection failures use the same bounded backoff. */ }
      if (signal.aborted) return
      if (code === 4914 || code === 4915) return this.stop()
      if (code === 4006 || code === 4007 || code === 4009 || (code >= 4900 && code <= 4913)) {
        link.session = link.seq = link.token = undefined
      }
      if (code === 4004) link.token = undefined
      if (code && Date.now() - started > 30_000) delay = 1000
      if (code === 4008 || (link.authAfter && link.authAfter > Date.now())) delay = 60_000
      notify(link.state, 'reconnecting')
      await wait(code === 9 ? Math.max(3000, delay) : delay, undefined, { signal, ref: false }).catch(() => {})
      delay = Math.min(60_000, delay * 2)
    }
  }

  async send({ kind, targetId, text, replyTo, seq }: QQSend): Promise<QQResult> {
    const link = this.#link
    if (!link) return { status: 'rejected', submitted: false, reason: 'QQ 未连接' }
    if ((kind !== 'c2c' && kind !== 'group') || !id(targetId) || !/^[\w-]{1,256}$/.test(targetId) ||
        typeof text !== 'string' || !text.trim() ||
        (replyTo !== undefined && !id(replyTo)) ||
        (seq !== undefined && (!replyTo || !Number.isSafeInteger(seq) || seq < 1))) {
      return { status: 'rejected', submitted: false, reason: 'QQ 消息参数无效' }
    }
    const path = '/v2/' + (kind === 'c2c' ? 'users/' : 'groups/') + targetId + '/messages'
    const body = { msg_type: 0, content: text, ...(replyTo && { msg_id: replyTo, msg_seq: seq ?? 1 }) }
    const token = await this.#token(link).catch(() => undefined)
    if (!token || link.controller.signal.aborted) {
      return { status: 'rejected', submitted: false, reason: '未提交给 QQ' }
    }
    try {
      const { ok, http, code, data } = await request(link, path, token, body)
      if (ok && http !== 202 && id(data.id)) return { status: 'confirmed', messageId: data.id }
      // Pending audit and duplicate notices cannot tell us if a message reached the recipient.
      const uncertain = [304023, 40034120, 40034014, 40034136, 40054005].includes(code)
      const refused = !uncertain && http !== 408 && http !== 409 && http < 500 &&
        (http >= 400 || (http < 300 && Number.isSafeInteger(code) && code > 0))
      if (refused && !replyTo && this.#link === link &&
          (kind === 'group' ? code === 40034105 : code === 40034102 || code === 40034035)) {
        notify(link.permission, { kind, targetId, allowed: false })
      }
      const detail = Number.isSafeInteger(code) && code > 0 ? 'QQ ' + code : 'HTTP ' + http
      return refused ? { status: 'rejected', reason: 'QQ 已拒绝：' + detail }
        : { status: 'unknown', reason: 'QQ 结果不明，请勿重发：' + detail }
    } catch {
      return { status: 'unknown', reason: 'QQ 未返回确认，请勿重发' }
    }
  }
}
