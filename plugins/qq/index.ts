import { createHash } from 'node:crypto'
import type { World, WorldPort } from '../../src/world.ts'
import type { QQResult, QQTarget, QQTransport } from './transport.ts'

export type QQBinding = QQTarget & {
  proactive: boolean; appId?: string; dailyProactiveCap?: number; welcomesContact?: boolean
}

type Connection = { port: WorldPort; online: boolean; sending: boolean; denied: boolean; calendar?: Intl.DateTimeFormat }

export function qq(binding: QQBinding, transport: Pick<QQTransport, 'start' | 'stop' | 'send'>,
  allowed?: (port: WorldPort, proactive: boolean) => boolean): World {
  const { kind, targetId, appId, dailyProactiveCap: cap } = binding
  if ((kind !== 'c2c' && kind !== 'group') || !targetId.trim()) throw new Error('Invalid QQ binding')
  const channel = createHash('sha256').update(JSON.stringify([appId, kind, targetId])).digest('hex')
  const bound = (port: WorldPort, proactive = false) => binding.kind === kind && binding.targetId === targetId &&
    binding.appId === appId && (!allowed || allowed(port, proactive))
  const active = (live: Connection) => !live.denied && binding.proactive === true && bound(live.port, true) &&
    binding.dailyProactiveCap === cap && (cap === undefined || !!live.calendar)
  const contacts = "SELECT count(*) AS n FROM qq_receipts WHERE partner=? AND quota=? AND status!='rejected'"
  const name = kind === 'group' ? 'QQ 群聊' : 'QQ 私聊'
  let current: Connection | undefined

  function start(port: WorldPort) {
    if (current) throw new Error('QQ already started')
    if (!bound(port)) return
    // The Runtime owns the transcript and input deduplication. Keep only delivery facts here.
    port.db.exec(`
      CREATE TABLE IF NOT EXISTS qq_receipts (
        id INTEGER PRIMARY KEY, partner TEXT NOT NULL, channel TEXT NOT NULL, at INTEGER NOT NULL,
        replyTo TEXT, seq INTEGER, status TEXT NOT NULL, messageId TEXT, quota TEXT,
        UNIQUE(partner, channel, replyTo, seq), UNIQUE(partner, channel, messageId)
      );
      CREATE INDEX IF NOT EXISTS qq_quota ON qq_receipts(partner,quota) WHERE quota IS NOT NULL;
      CREATE TABLE IF NOT EXISTS qq_denied (channel TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID;
    `)
    const denied = !!port.db.prepare('SELECT 1 FROM qq_denied WHERE channel=?').get(channel)
    const live: Connection = { port, online: false, sending: false, denied }
    if (cap !== undefined && Number.isSafeInteger(cap) && cap > 0) {
      try {
        const zone = port.db.prepare('SELECT timeZone FROM allowance WHERE partner=?').get(port.partner)?.timeZone
        if (typeof zone === 'string' && zone) live.calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: zone })
      } catch { /* No reliable local day: keep receiving and replying, but do not initiate. */ }
    }
    current = live
    let announced = false
    transport.start(message => {
      // Binding a group does not grant permission to listen to ordinary group chatter.
      if (live !== current || message.direct === false || message.kind !== kind || message.targetId !== targetId || !bound(port)) return
      const { senderId, messageId, text } = message
      if (!messageId.trim() || !text.trim() || !senderId.trim() || (kind === 'c2c' && senderId !== targetId)) return
      const sender = message.senderName?.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 40)
      const line = kind === 'group' ? (sender || '群友') + '：' + text : text
      void port.direct(messageId, line).catch(() => console.error('EMA: QQ message not accepted'))
    }, state => {
      if (live !== current || !bound(port)) return
      live.online = state === 'online'
      if (live.online && !announced) {
        announced = true
        void port.notice('online:' + channel, name + '已连接。')
          .catch(() => console.error('EMA: QQ availability not accepted'))
      }
    }, change => {
      if (live !== current || change.kind !== kind || change.targetId !== targetId || !bound(port)) return
      // A platform permission change is neither a letter nor an invitation to speak.
      live.denied = true
      try {
        port.db.prepare(change.allowed ? 'DELETE FROM qq_denied WHERE channel=?'
          : 'INSERT OR IGNORE INTO qq_denied(channel) VALUES(?)').run(channel)
        live.denied = !change.allowed
      } catch { /* Without a durable change, keep proactive contact disabled. */ }
    })
  }

  const post: NonNullable<World['post']> = async (messages, replyTo) => {
    const live = current
    let posted = 0
    const reject = (reason: string) => ({ posted, status: 'rejected' as const, reason })
    if (!live?.online || live.sending) return reject('QQ 未连接或正在发送')
    if (!messages.length || messages.some(line => !line.trim())) return reject('消息不能为空')
    const { db, partner } = live.port
    live.sending = true
    try {
      for (const text of messages) {
        if (current !== live || !live.online || !bound(live.port)) return reject('QQ 已断开或改绑')
        // Only the Runtime can supply the original ID from the current direct turn.
        if (replyTo === undefined && !active(live)) return reject('未获准主动联系')
        // Reserve before handing off. A crash or missing response leaves an unknown attempt.
        let id: number | bigint, seq: number | undefined
        try {
          if (replyTo !== undefined) {
            const last = db.prepare(`SELECT seq,status FROM qq_receipts WHERE partner=? AND channel=?
              AND replyTo=? ORDER BY seq DESC LIMIT 1`).get(partner, channel, replyTo)
            if (last?.status === 'unknown') return { posted, status: 'unknown', reason: '上次发送结果不明，请勿重发' }
            seq = Number(last?.seq ?? 0) + 1
          }
          const now = Date.now()
          // Reserve one contact on the first bubble only, atomically with its receipt.
          const day = replyTo === undefined && !posted ? live.calendar?.format(now) ?? null : null
          const reserved = db.prepare(`INSERT INTO qq_receipts(partner,channel,at,replyTo,seq,status,quota)
            SELECT ?,?,?,?,?,'unknown',? WHERE ? IS NULL OR (${contacts}) < ?`)
            .run(partner, channel, now, replyTo ?? null, seq ?? null, day, day, partner, day, cap ?? null)
          if (!reserved.changes) return reject(day ? 'QQ 主动联系已达当日上限' : '无法登记发送，未交给 QQ')
          id = reserved.lastInsertRowid
        } catch {
          return reject('无法登记发送，未交给 QQ')
        }
        let result: QQResult
        try {
          result = await transport.send({ kind, targetId, text, ...(replyTo === undefined ? {} : { replyTo, seq }) })
        } catch {
          return { posted, status: 'unknown', reason: 'QQ 发送结果不明，请勿重发' }
        }
        if (result.status === 'unknown') return { posted, status: 'unknown', reason: result.reason + '，请勿重发' }
        const messageId = result.status === 'confirmed' ? result.messageId : null
        try {
          if (result.status === 'confirmed' && (!messageId?.trim() || db.prepare(
            'SELECT 1 FROM qq_receipts WHERE partner=? AND channel=? AND messageId=?').get(partner, channel, messageId))) {
            return { posted, status: 'unknown', reason: 'QQ 回执缺失或重复，请勿重发' }
          }
          const saved = result.status === 'rejected' && result.submitted === false
            ? db.prepare('DELETE FROM qq_receipts WHERE id=?').run(id)
            : db.prepare('UPDATE qq_receipts SET status=?, messageId=? WHERE id=?').run(result.status, messageId, id)
          if (!saved.changes) throw new Error('Missing QQ receipt')
        } catch {
          if (result.status === 'confirmed') {
            return { posted: posted + 1, status: 'confirmed', reason: 'QQ 已确认，本地回执未保存，请勿重发' }
          }
          return reject('QQ 已拒绝，本地回执未保存')
        }
        if (result.status === 'rejected') return reject(result.reason)
        posted++
      }
      return { posted, status: 'confirmed' }
    } finally {
      live.sending = false
    }
  }

  return {
    describe() {
      if (!current?.online || !bound(current.port)) return
      const { port, calendar } = current
      const available = active(current) && (cap === undefined || (calendar &&
        Number(port.db.prepare(contacts).get(port.partner, calendar.format(Date.now()))?.n) < cap))
      const preference = binding.welcomesContact === true ? '。对方表示过，欢迎我先开口。' : ''
      return name + (available ? '，可回复或主动联系' : '，限回复当次来信') + preference
    },
    start, post,
    stop() {
      if (!current) return
      current = undefined
      transport.stop()
    },
  }
}
