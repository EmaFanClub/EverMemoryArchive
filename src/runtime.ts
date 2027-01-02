import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Actor, type Input, type Session } from './actor.ts'
import { selectAttention, type Attention } from './attention.ts'
import { Dreaming } from './dreaming.ts'
import { localMemory, type Memory, type Trace } from './memory.ts'
import { Perception, type Observation, type Percept } from './perception.ts'
import { PlanInputError, planItems, schedule, type PlanItem } from './plan.ts'
import type { World } from './world.ts'

type Registration = {
  id: string
  name: string
  persona: string
  agentId: string
  provider: string
  modelId: string
  ipcId: string
  sessionId: string | null
  avatarDataUrl: string | null
}
type Open = (resident: Registration, save: (id: string) => void) => Promise<Session & { close?(): void | Promise<void> }>
type Cost = (ids: string[], from: string, to: string) => Promise<number | undefined>
type Observer = (seq: number | null) => void
type Source = 'studio' | 'world' | 'passive' | 'notice' | 'day' | 'plan'
type Resident = {
  actor: Actor
  profile: Registration
  memory: Memory
  perception: Perception
  worlds: Map<string, World>
  epoch: number
  dreaming?: Dreaming
  stage: 'off' | 'idle' | 'pending' | 'ready'
  clue?: string
  speech?: Trace
  intention?: Trace
  plan?: Input['plan']
  observers: Set<Observer>
  timer?: NodeJS.Timeout
  close(): Promise<void>
}
type Message = {
  seq: number
  role: 'user' | 'partner'
  text: string
  at: number
  requestId: string
}

function required(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected non-empty text')
  return value
}

function disconnect(r: Resident) {
  r.epoch++
  for (const world of r.worlds.values()) {
    try { world.stop() } catch { console.error('EMA: could not stop world') }
  }
}

// One database per project. Registration is done by the operator, never by a chat request.
export class Runtime {
  readonly #locals = new Map<string, Resident>()
  readonly #attached = new WeakSet<World>()
  readonly #db: DatabaseSync
  #closing?: Promise<void>

  constructor(file: string, open: Open, cost: Cost, memoryFactory: (db: DatabaseSync, id: string) => Memory = localMemory) {
    const db = this.#db = new DatabaseSync(file, { timeout: 5000 })
    try {
      db.exec(`
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS residents (
          id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, persona TEXT NOT NULL, avatarDataUrl TEXT,
          provider TEXT NOT NULL, modelId TEXT NOT NULL,
          agentId TEXT UNIQUE NOT NULL, ipcId TEXT UNIQUE NOT NULL, sessionId TEXT UNIQUE
        );
        CREATE TABLE IF NOT EXISTS paused (partner TEXT PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS requests (
          partner TEXT NOT NULL, requestId TEXT NOT NULL,
          PRIMARY KEY (partner, requestId)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS messages (
          seq INTEGER PRIMARY KEY, partner TEXT NOT NULL, requestId TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'partner')),
          text TEXT NOT NULL, at INTEGER NOT NULL,
          FOREIGN KEY (partner, requestId) REFERENCES requests(partner, requestId)
        );
        CREATE INDEX IF NOT EXISTS conversation ON messages(partner, seq);
        CREATE TABLE IF NOT EXISTS experiences (
          seq INTEGER PRIMARY KEY, partner TEXT NOT NULL, origin TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS experienced ON experiences(partner, at);
        CREATE TABLE IF NOT EXISTS plans (partner TEXT PRIMARY KEY NOT NULL, items TEXT);
        CREATE TABLE IF NOT EXISTS allowance (
          partner TEXT PRIMARY KEY NOT NULL, timeZone TEXT NOT NULL, daily REAL NOT NULL, monthly REAL NOT NULL,
          reserve REAL NOT NULL CHECK (reserve > 0)
        );
        CREATE TABLE IF NOT EXISTS expenses (
          seq INTEGER PRIMARY KEY, partner TEXT NOT NULL, day TEXT NOT NULL, usd REAL
        );
      `)
      const profiles = db.prepare('SELECT * FROM residents').all() as Registration[]
      for (const profile of profiles) {
        const id = required(profile.id)
        const memory = memoryFactory(db, id)
        const zone = db.prepare('SELECT timeZone FROM allowance WHERE partner=?').get(id)
        const perception = new Perception(zone?.timeZone as string | undefined, day => {
          void this.#deliver(id, 'day', day).catch(() => console.error('EMA: could not observe date'))
        })
        // The worker reads a separate local archive. A replacement memory never falls back to it.
        const dreaming = memoryFactory === localMemory && file && file !== ':memory:'
          ? new Dreaming(file, id, (hits, cue) => this.#surface(local, hits, cue), () => { local.stage = 'idle' })
          : undefined
        let session: Awaited<ReturnType<Open>> | undefined
        const actor = new Actor(id, {
          turn: async (input, tools) => {
            // A queued conversation or an explicit recall may have taken this hit first.
            const surfaced = input.recalled?.[0]
            if (surfaced && !dreaming?.pending(surfaced.key)) return
            // The plan could have changed while this reminder waited behind another turn.
            if (input.plan && input.plan !== local.plan) return
            const autonomous = input.kind === 'notice'
            const charge = autonomous ? this.#approve(id) : undefined
            if (autonomous && !charge) return
            if (input.plan) db.prepare("UPDATE plans SET items='[]' WHERE partner=? AND items IS NULL").run(id)
            if (local.plan) {
              const now = new Date().toLocaleString('sv-SE', { timeZone: local.plan.timeZone })
              input.plan = { ...local.plan, now }
            }
            if (profile.sessionId) delete input.recent
            input.scene = perception.scene()
            const known = [...input.recent ?? [], ...input.recalled ?? []]
            const recalled = dreaming?.take([input, ...input.scene, ...known])
            if (recalled?.length) input.recalled = [...input.recalled ?? [], ...recalled]
            const previous = profile.sessionId
            try {
              input.places = { studio: 'Studio 对话窗口，可以留言。' }
              for (const [place, world] of local.worlds) {
                const fact = this.#describe(local, world)
                if (fact) input.places[place] = fact
              }
              session ??= await open(profile, sessionId => {
                db.prepare('UPDATE residents SET sessionId=? WHERE id=?').run(required(sessionId), id)
                profile.sessionId = sessionId
              })
              await session.turn(input, tools)
            } finally {
              if (charge) {
                const ids = new Set([previous, profile.sessionId])
                const sessions = [...ids].filter((v): v is string => v !== null)
                const usd = session ? await cost(sessions, charge.from, new Date().toISOString()).catch(() => undefined) : 0
                if (usd !== undefined) db.prepare('UPDATE expenses SET usd=? WHERE seq=?').run(usd, charge.seq)
                else console.error('EMA: autonomous cost unresolved; no further draw this month')
              }
            }
          },
        })
        if (db.prepare('SELECT 1 FROM paused WHERE partner=?').get(id)) actor.pause()
        const local: Resident = {
          profile, actor, memory, perception, dreaming, stage: 'off', observers: new Set(), worlds: new Map(), epoch: 0,
          async close() {
            clearTimeout(local.timer)
            if (!actor.paused) disconnect(local)
            perception.close()
            await Promise.all([actor.close(), dreaming?.close()])
            await session?.close?.()
          },
        }
        this.#locals.set(id, local)
      }
      for (const local of this.#locals.values()) if (!local.actor.paused) this.#resume(local)
    } catch (error) {
      for (const r of this.#locals.values()) void r.close()
      db.close()
      throw error
    }
  }

  list() {
    return Array.from(this.#locals, ([id, { profile: { name, avatarDataUrl }, actor }]) =>
      ({ id, name, avatarDataUrl, paused: actor.paused }))
  }

  #resident(id: string): Resident {
    if (this.#closing) throw new Error('Runtime closed')
    const local = this.#locals.get(id)
    if (!local) throw new Error('Unknown local partner')
    return local
  }

  #describe(r: Resident, world: World) {
    if (r.actor.paused || this.#closing) return
    try { return world.describe() } catch { console.error('EMA: could not describe world') }
  }

  health(id: string) {
    const r = this.#resident(id)
    const places: Record<string, boolean> = {}
    for (const [place, world] of r.worlds) places[place] = !!this.#describe(r, world)
    return { awake: !r.actor.paused, scene: r.perception.scene().length, dreaming: r.stage, places }
  }

  attach(partner: string, place: string, world: World) {
    const r = this.#resident(partner)
    if (!/^[a-z][a-z0-9_-]*$/i.test(place) || place === 'studio' || r.worlds.has(place) || this.#attached.has(world)) {
      throw new Error('Invalid or occupied place')
    }
    r.worlds.set(place, world)
    this.#attached.add(world)
    if (!r.actor.paused) this.#start(r, place, world)
  }

  #start(r: Resident, place: string, world: World) {
    const { epoch, actor: { id: partner } } = r
    const emit = async (source: 'world' | 'passive' | 'notice', input: Omit<Percept, 'origin'>) => {
      if (epoch !== r.epoch || r.worlds.get(place) !== world) return 'paused'
      const event = { ...input, id: `world:${place}:${required(input.id)}`, origin: place }
      return this.#deliver(partner, source, event, source === 'world' ? input.id : undefined)
    }
    try {
      world.start({
        partner, db: this.#db,
        direct: (id, text) => emit('world', { id, text }),
        observe: input => emit('passive', input),
        notice: (id, text) => emit('notice', { id, text }),
      })
    } catch (error) {
      r.worlds.delete(place)
      this.#attached.delete(world)
      world.stop()
      throw error
    }
  }

  #resume(r: Resident) {
    r.actor.resume()
    r.perception.resume()
    if (r.dreaming) {
      r.dreaming.resume()
      r.stage = 'idle'
      r.clue = undefined
      // Warming the archive is neither attending to a live event nor delivering a trace.
      const recent = r.memory.recent()
      r.speech = recent.findLast(row => row.origin.endsWith(':partner'))
      const last = recent.at(-1)
      if (last) {
        r.stage = 'pending'
        r.dreaming.warm({ id: last.key, origin: last.origin, text: last.text, at: last.at })
      }
    }
    this.#arm(r)
    for (const [place, world] of r.worlds) {
      try { this.#start(r, place, world) } catch { console.error('EMA: could not restart world') }
    }
  }

  pause(id: string, paused: boolean): void {
    const r = this.#resident(id)
    if (paused === r.actor.paused) return
    if (paused) {
      this.#db.prepare('INSERT INTO paused VALUES (?)').run(id)
      clearTimeout(r.timer)
      r.actor.pause()
      disconnect(r)
      r.perception.pause()
      r.dreaming?.pause()
      r.stage = 'off'
    } else {
      this.#db.prepare('DELETE FROM paused WHERE partner = ?').run(id)
      this.#resume(r)
    }
  }

  history(id: string, after = 0, limit = 100): Message[] {
    this.#resident(id)
    return this.#db.prepare(`
      SELECT seq, role, text, at, requestId FROM messages
      WHERE partner = ? AND seq > ? ORDER BY seq LIMIT ?
    `).all(id, after, limit) as Message[]
  }

  watch(id: string, reply: Observer): () => void {
    const { observers } = this.#resident(id)
    const row = this.#db.prepare('SELECT max(seq) AS last FROM messages WHERE partner=?').get(id)
    reply(Number(row?.last ?? 0))
    observers.add(reply)
    return () => { observers.delete(reply) }
  }

  #publish(r: Resident, seq: number | null) {
    for (const reply of r.observers) {
      try { reply(seq) } catch { r.observers.delete(reply) }
    }
    if (seq === null) r.observers.clear()
  }

  #transaction<T>(write: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.#db.exec('COMMIT')
      return result
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }

  #append(id: string, requestId: string, role: Message['role'], lines: string[]) {
    const insert = this.#db.prepare('INSERT INTO messages(partner,requestId,role,text,at) VALUES (?,?,?,?,?)')
    const at = Date.now()
    const rows = Array.from(lines, line => Number(insert.run(id, requestId, role, required(line), at).lastInsertRowid))
    return { seq: rows.at(-1)!, keys: rows.map(seq => 'm:' + seq), at }
  }

  // Admission is checked once, inside the actor queue. A completed turn is never rejected for its price.
  #approve(id: string) {
    const limit = this.#db.prepare('SELECT * FROM allowance WHERE partner=?').get(id)
    if (!limit) return
    const { timeZone, daily, monthly, reserve } = limit as { timeZone: string; daily: number; monthly: number; reserve: number }
    const now = new Date()
    const day = now.toLocaleDateString('sv-SE', { timeZone })
    const used = this.#db.prepare(`
      SELECT total(usd) AS month, total(usd) FILTER (WHERE day=?) AS today, count(*)-count(usd) AS pending
      FROM expenses WHERE partner=? AND day LIKE ?
    `).get(day, id, day.slice(0, 7) + '%') as { month: number; today: number; pending: number }
    if (used.pending || used.today + reserve > daily || used.month + reserve > monthly) return
    const row = this.#db.prepare('INSERT INTO expenses(partner,day) VALUES(?,?)').run(id, day)
    return { from: now.toISOString(), seq: row.lastInsertRowid }
  }

  #plan(r: Resident, args: unknown) {
    const id = r.actor.id
    if (!this.#db.prepare('SELECT 1 FROM allowance WHERE partner=?').get(id)) throw Error('No autonomous allowance')
    const now = Date.now()
    let items: PlanItem[]
    try {
      items = planItems((args as { items?: unknown } | undefined)?.items, now)
    } catch (error) {
      if (!(error instanceof PlanInputError)) throw error
      return `日程未保存：${error.message}。原计划保持不变。`
    }
    this.#db.prepare('INSERT OR REPLACE INTO plans(partner,items) VALUES(?,?)').run(id, JSON.stringify(items))
    this.#arm(r, now)
    return { items }
  }

  // NULL is an operator's one-time invitation; [] is a choice to leave the calendar empty.
  #arm(r: Resident, at = 0): number | undefined {
    clearTimeout(r.timer)
    if (this.#closing || r.actor.paused) return
    const id = r.actor.id
    const saved = this.#db.prepare(`
      SELECT a.timeZone, p.partner, p.items FROM allowance a LEFT JOIN plans p USING(partner) WHERE a.partner=?
    `).get(id)
    if (!saved) {
      r.intention = r.plan = undefined
      return
    }
    const { timeZone, items: raw } = saved as { timeZone: string; items: string | null }
    const now = Date.now()
    const all: PlanItem[] = JSON.parse(raw ?? '[]')
    const items = all.filter(({ at }) => at.length === 5 || Date.parse(at) > now)
    if (items.length !== all.length) {
      this.#db.prepare('UPDATE plans SET items=? WHERE partner=?').run(JSON.stringify(items), id)
    }
    const { current, next } = schedule(items, timeZone, now)
    const point = (p?: PlanItem) => p && { at: p.at, text: p.text }
    r.plan = {
      now: new Date(now).toLocaleString('sv-SE', { timeZone }), timeZone, items, current: point(current), next: point(next),
    }
    const key = randomUUID()
    r.intention = next && { key, origin: 'self', text: next.text, at }
    if (!next && !(saved.partner && raw === null)) return
    r.timer = setTimeout(() => {
      if (next) {
        const since = this.#arm(r, at) // Continue even when silent or out of budget.
        if (next.due > Date.now() || (since !== undefined && since > next.due)) return
      }
      const text = next ? `计划提醒：${next.at} ${next.text}`
        : '这是我给自己安排日常的时间。从醒来，到吃饭、休息、入睡，我想怎样过一天？我用 act 的 plan 记下自己选的作息，之后随时能改，也可以留空。'
      void this.#deliver(id, 'plan', { id: key, origin: 'self', text })
        .catch(() => console.error('EMA: could not attend to plan'))
    }, next ? Math.max(0, Math.min(next.due - Date.now(), 2_147_483_647)) : 0).unref()
    return current?.due
  }

  send(id: string, requestId: string, text: string) {
    return this.#deliver(id, 'studio', { id: requestId, origin: 'studio', text })
  }

  wave(id: string, requestId: string) {
    return this.#deliver(id, 'world', { id: requestId, origin: 'studio', text: '动作：对方向我挥手。' })
  }

  status(id: string, requestId: string, value: string) {
    return this.#deliver(id, 'passive', { id: requestId, origin: 'studio', subject: '近况', value })
  }

  #focus(r: Resident, event: Observation, clue?: string) {
    if (!r.dreaming) return
    r.stage = 'pending'
    r.clue = clue
    r.dreaming.focus(event)
  }

  #concerns(r: Resident): Trace[] {
    return [r.speech, r.intention].filter((item): item is Trace => !!item)
  }

  async #surface(r: Resident, hits: Trace[], cue: Observation) {
    if (this.#closing || r.actor.paused) return
    r.stage = 'ready'
    if (!hits.length || !r.clue) return
    if (!this.#db.prepare('SELECT 1 FROM allowance WHERE partner=?').get(r.actor.id)) return
    const concerns = this.#concerns(r)
    const detail = cue.subject ? [cue.subject, cue.value, cue.text].join(' ') : cue.text
    const related = [{ key: r.clue, origin: cue.origin, text: detail, at: cue.at }]
    const hit = hits.findLast(item => item.at < cue.at && selectAttention({ ...item, id: item.key },
      { kind: 'association', concerns, related }) === 'foreground')
    // Only the original may interrupt. It is neither re-recorded nor used as another clue.
    if (hit) await this.#accept(r, 'association', {
      id: 'association:' + hit.key, origin: 'association', at: cue.at, text: cue.text,
    }, 'foreground', { hit })
  }

  #claim(id: string, requestId: string) {
    return this.#db.prepare('INSERT INTO requests VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, requestId).changes
  }

  async #deliver(id: string, source: Source, input: Percept, replyTo?: string) {
    const r = this.#resident(id)
    if (r.actor.paused) return 'paused'
    const { event, previous, commit } = source === 'day' ? { event: input as Observation } : r.perception.observe(input)
    if (!event) {
      // A discrete request needs a receipt even if the value is unchanged.
      // Timestamped samples already have a watermark and need no row per reading.
      if (input.at === undefined && !this.#claim(id, input.id)) return 'duplicate'
      commit?.()
      return 'unchanged'
    }
    const kind = source === 'passive' ? (event.subject ? 'sample' : 'event')
      : source === 'studio' || source === 'world' ? 'direct' : source === 'plan' ? 'notice' : source
    const attention = selectAttention(event, { kind, previous,
      concerns: source === 'passive' ? this.#concerns(r) : undefined })
    return this.#accept(r, source, event, attention, { commit, replyTo })
  }

  #experience(id: string, origin: string, text: string, at: number) {
    const insert = this.#db.prepare('INSERT INTO experiences(partner,origin,text,at) VALUES(?,?,?,?)')
    return Number(insert.run(id, origin, text, at).lastInsertRowid)
  }

  async #accept(r: Resident, source: Source | 'association', event: Observation, attention: Attention,
    { hit, commit, replyTo }: { hit?: Trace; commit?(): void; replyTo?: string }) {
    const { actor, profile, memory, epoch } = r
    const { id } = profile
    const { id: requestId, origin, text, at } = event
    const recent = !profile.sessionId && attention === 'foreground' ? memory.recent().filter(item =>
      !hit || (item.key !== hit.key && item.key !== r.clue)) : undefined
    const seq = this.#transaction(() => {
      if (!this.#claim(id, requestId)) return
      if (source === 'studio') return this.#append(id, requestId, 'user', [text]).seq
      if (source === 'association' || source === 'plan') return 0
      return this.#experience(id, origin, text, at)
    })
    if (seq === undefined) return 'duplicate'
    commit?.()
    if (source === 'studio') this.#publish(r, seq)
    if (source !== 'association' && source !== 'plan' && attention !== 'record') {
      const key = (source === 'studio' ? 'm:' : 'e:') + seq
      if (attention === 'foreground') r.dreaming?.seen(key)
      this.#focus(r, { ...event, id: key }, source === 'day' || source === 'notice' ? undefined : key)
    }
    if (attention !== 'foreground') return attention
    const kind = source === 'studio' || source === 'world' ? source : 'notice'
    const connected = (place: string) => epoch === r.epoch ? r.worlds.get(place) : undefined
    const turn = actor.enqueue({
      kind, text, origin, recent, recalled: hit ? [hit] : undefined, plan: source === 'plan' ? r.plan : undefined,
    }, {
      recall: async query => {
        const found = memory.recall(query)
        r.dreaming?.seen(...found.map(item => item.key))
        return found
      },
      act: async (action, args) => {
        if (action === 'plan') return this.#plan(r, args)
        const dot = action.indexOf('.')
        const world = dot > 0 && connected(action.slice(0, dot))
        if (!world || !world.act || dot === action.length - 1) throw new Error('Unknown action')
        return world.act(action.slice(dot + 1), args)
      },
      post: async (to, messages) => {
        if (!Array.isArray(messages) || !messages.length) throw new Error('Missing messages')
        const lines = Array.from(messages, required)
        const from = to + ':partner'
        let receipt
        let posted: { keys: string[]; at: number; seq?: number }
        if (to === 'studio') {
          posted = this.#transaction(() => this.#append(id, requestId, 'partner', lines))
        } else {
          const world = connected(to)
          if (!world?.post) throw new Error('No destination available')
          receipt = await world.post([...lines], to === origin ? replyTo : undefined)
          if (!Number.isInteger(receipt.posted) || receipt.posted < 0 || receipt.posted > lines.length) {
            throw new Error('Invalid delivery receipt')
          }
          if (!receipt.posted) return receipt
          lines.length = receipt.posted
          const at = Date.now()
          try {
            const keys = this.#transaction(() => lines.map(text => 'e:' + this.#experience(id, from, text, at)))
            posted = { keys, at }
          } catch {
            return { ...receipt, reason: [receipt.reason, '已确认部分未归档，勿重发'].filter(Boolean).join('；') }
          }
        }
        r.speech = { key: posted.keys.at(-1)!, origin: from, text: lines.at(-1)!, at: posted.at }
        r.dreaming?.seen(...posted.keys)
        if (posted.seq !== undefined) this.#publish(r, posted.seq)
        return receipt ?? { posted: lines.length }
      },
    })
    if (source === 'world' || source === 'passive' || source === 'notice') {
      void turn.catch(() => console.error('EMA: could not complete accepted event'))
      return 'accepted'
    }
    await turn
    return 'done'
  }

  close(): Promise<void> {
    return this.#closing ??= Promise.allSettled(Array.from(this.#locals.values(), local => {
      return local.close().finally(() => this.#publish(local, null))
    })).then(results => {
      this.#locals.clear()
      this.#db.close()
      const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
      if (errors.length) throw new AggregateError(errors, 'Closing local sessions failed')
    })
  }
}
