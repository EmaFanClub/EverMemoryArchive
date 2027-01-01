import { DatabaseSync } from 'node:sqlite'
import { Actor, type Input, type Session, type Tools } from './actor.ts'

export type Partner = { id: string; name: string }
export type Message = {
  seq: number
  role: 'user' | 'partner'
  text: string
  at: number
  requestId: string
}
export type Event = { id: string; origin: string; text: string }
type LocalSession = Session & { close?(): void | Promise<void> }
type Factory = (id: string) => LocalSession | Promise<LocalSession>
type Resident = { name: string; actor: Actor; close(): Promise<void> }

function required(value: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected non-empty text')
  return value
}

// Only the host's local registry supplies identities. Stored rows never publish a partner.
export class Runtime {
  readonly #locals = new Map<string, Resident>()
  readonly #database?: DatabaseSync
  #closing?: Promise<void>

  constructor(file: string, locals: readonly Partner[], factory: Factory) {
    if (locals.length === 0) return
    const db = this.#database = new DatabaseSync(file, { timeout: 5000 })
    try {
      db.exec(`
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
      `)
      const paused = db.prepare('SELECT 1 FROM paused WHERE partner = ?')
      for (const { id, name } of locals) {
        if (this.#locals.has(required(id))) throw new Error('Duplicate local partner')
        let session: LocalSession | undefined
        const actor = new Actor(id, {
          // Inside the actor queue: concurrent first turns share one session.
          async turn(input, tools) {
            session ??= await factory(id)
            await session.turn(input, tools)
          },
        })
        if (paused.get(id)) actor.pause()
        this.#locals.set(id, {
          name: required(name), actor,
          async close() {
            await actor.close()
            await session?.close?.()
          },
        })
      }
    } catch (error) {
      db.close()
      throw error
    }
  }

  list() {
    return Array.from(this.#locals, ([id, { name, actor }]) => ({ id, name, paused: actor.paused }))
  }

  get #db(): DatabaseSync {
    if (!this.#database) throw new Error('No local partners')
    return this.#database
  }

  #actor(id: string): Actor {
    if (this.#closing) throw new Error('Runtime closed')
    const local = this.#locals.get(id)
    if (!local) throw new Error('Unknown local partner')
    return local.actor
  }

  pause(id: string, paused: boolean): void {
    const actor = this.#actor(id)
    if (paused === actor.paused) return
    if (paused) {
      this.#db.prepare('INSERT OR IGNORE INTO paused VALUES (?)').run(id)
      actor.pause()
    } else {
      this.#db.prepare('DELETE FROM paused WHERE partner = ?').run(id)
      actor.resume()
    }
  }

  history(id: string, after = 0, limit = 100): Message[] {
    this.#actor(id)
    if (!Number.isSafeInteger(after) || after < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Invalid page')
    return this.#db.prepare(`
      SELECT seq, role, text, at, requestId FROM messages
      WHERE partner = ? AND seq > ? ORDER BY seq LIMIT ?
    `).all(id, after, limit) as Message[]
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

  #append(id: string, requestId: string, role: Message['role'], lines: string[]): void {
    const insert = this.#db.prepare(`
      INSERT INTO messages(partner, requestId, role, text, at) VALUES (?, ?, ?, ?, ?)
    `)
    for (const line of lines) insert.run(id, requestId, role, required(line), Date.now())
  }

  send(id: string, requestId: string, text: string, tools?: Tools) {
    return this.#deliver(id, 'studio', { id: requestId, origin: 'studio', text }, tools)
  }

  world(id: string, input: Event, tools?: Tools) {
    return this.#deliver(id, 'world', input, tools)
  }

  notice(id: string, input: Event, tools?: Tools) {
    return this.#deliver(id, 'notice', input, tools)
  }

  async #deliver(id: string, kind: Input['kind'], { id: requestId, origin, text }: Event,
                 { post, ...tools }: Tools = {}): Promise<'done' | 'duplicate'> {
    const actor = this.#actor(id)
    required(origin)
    required(text)
    // Commit before external effects. Even a failed or interrupted turn cannot be replayed.
    const fresh = this.#transaction(() => {
      const result = this.#db.prepare(`
        INSERT INTO requests VALUES (?, ?) ON CONFLICT DO NOTHING
      `).run(id, required(requestId))
      if (!result.changes) return false
      if (kind === 'studio') this.#append(id, requestId, 'user', [text])
      return true
    })
    if (!fresh) return 'duplicate'

    await actor[kind](text, {
      ...tools,
      post: async (to, messages) => {
        if (to !== 'studio') {
          if (!post) throw new Error('No destination available')
          return post(to, messages)
        }
        if (!Array.isArray(messages) || !messages.length) throw new Error('Missing messages')
        this.#transaction(() => this.#append(id, requestId, 'partner', messages))
        return { posted: messages.length }
      },
    }, { id: requestId, origin })
    return 'done'
  }

  close(): Promise<void> {
    return this.#closing ??= Promise.allSettled(Array.from(this.#locals.values(), local => local.close()))
      .then(results => {
        this.#database?.close()
        const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
        if (errors.length) throw new AggregateError(errors, 'Closing local sessions failed')
      })
  }
}
