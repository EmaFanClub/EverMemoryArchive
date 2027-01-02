import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import {
  Bind, Component, Interface, Use, type ClassCtx, type Plugin,
} from '@prismshadow/penguin-core/plugin'
import { Runtime, type Event } from './runtime.ts'
import { EmaSessions, EmaSessionAccess } from './session.ts'

@Interface()
export abstract class EmaProjects {
  abstract listAll(): { projectId: string; ownerUserId: string; createdAt: string }[]
}

@Interface()
export abstract class EmaModules {
  abstract status(projectId: string, viewer: { userId: string; isAdmin: boolean }):
    Promise<{ package: string; listed: boolean; state: string }[]>
}

@Interface()
export abstract class EmaUsage {
  abstract dailyCostForSessions(projectId: string, sessions: readonly string[], from: string, to: string):
    Promise<{ date: string; cost: number }[]>
}

@Interface()
export abstract class EmaAccess {
  abstract canAccess(userId: string, projectId: string): boolean
}

@Interface()
export abstract class EmaLayout {
  abstract projectDir(projectId: string): string
}

type Fields = Record<string, unknown>
type Env = { Variables: { user: { userId: string }; input: Fields; local?: Runtime } }

function valid(value: unknown, max = 256): value is string {
  return typeof value === 'string' && value.length <= max && !!value.trim() && !value.includes('\0')
}

function conversation(local: Runtime, id: string) {
  const messages = []
  let after = 0
  for (;;) {
    const page = local.history(id, after, 500)
    for (const row of page) {
      messages.push({ id: String(row.seq), role: row.role === 'partner' ? 'assistant' : 'user',
        text: row.text, at: row.at })
      after = row.seq
    }
    if (page.length < 500) return { success: true, chat: { messages } }
  }
}

@Component({
  contributes: {
    'PluginLibraryModule.cards': [{ id: 'ema.card', title: 'EMA Studio' }],
    'PluginLibraryModule.workbenches': [{ id: 'ema.studio', name: 'ema-studio', path: 'workbenches/ema-studio' }],
    'HttpModule.routes': [{ id: 'ema.routes', prefix: '/api/ema', auth: 'user', order: 45 }],
  },
})
export class Ema {
  @Use() access!: EmaAccess
  @Use() layout!: EmaLayout
  @Use() projects!: EmaProjects
  @Use() modules!: EmaModules
  @Use() sessions!: EmaSessionAccess
  @Use() usage!: EmaUsage
  @Bind('ema.routes') routes!: Hono<Env>
  readonly #active = new Map<string, Runtime>()

  // Penguin component methods only. World producers never supply a session or tools.
  async world(projectId: string, id: string, input: Event) {
    const local = this.#active.get(projectId)
    if (!local) throw new Error('No local partners')
    return local.world(id, input)
  }

  async notice(projectId: string, id: string, input: Event) {
    const local = this.#active.get(projectId)
    if (!local) throw new Error('No local partners')
    return local.notice(id, input)
  }

  async #mount(projectId: string, userId: string) {
    const file = join(this.layout.projectDir(projectId), 'ema.sqlite')
    if (!existsSync(file)) return
    const enabled = await this.modules.status(projectId, { userId, isAdmin: false })
    if (!enabled.some(m => m.package === '@penguinharness/ema' && m.listed)) return
    if (!this.#active.has(projectId)) {
      this.#active.set(projectId, new Runtime(file,
        (resident, save) => this.sessions.open(projectId, resident, save),
        async (ids, from, to) => {
          const days = await this.usage.dailyCostForSessions(projectId, ids, from, to)
          if (days.length) return days.reduce((total, day) => total + day.cost, 0)
        }))
    }
    return this.#active.get(projectId)
  }

  async setup(ctx: ClassCtx) {
    // Opening Studio is not a prerequisite for a resident to be awake.
    ctx.effect(async () => {
      const closing = Array.from(this.#active.values(), runtime => runtime.close())
      this.#active.clear()
      await Promise.all(closing).catch(() => console.error('EMA: session shutdown failed'))
    })
    for (const p of this.projects.listAll()) await this.#mount(p.projectId, p.ownerUserId)
    const app = this.routes = new Hono<Env>()
    app.onError((_error, c) => c.json({ error: 'local_session_unavailable' }, 503))
    app.use('*', async (c, next) => {
      c.header('Cache-Control', 'no-store')
      const userId = c.get('user')?.userId
      if (!userId) return c.json({ error: 'unauthorized' }, 401)
      const input: unknown = c.req.method === 'POST'
        ? await c.req.json<unknown>().catch(() => null) : c.req.query()
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          !('projectId' in input) || !valid(input.projectId)) {
        return c.json({ error: 'invalid_request' }, 400)
      }
      if (!this.access.canAccess(userId, input.projectId)) return c.json({ error: 'forbidden' }, 403)
      c.set('input', input as Fields)
      c.set('local', this.#active.get(input.projectId) ?? await this.#mount(input.projectId, userId))
      await next()
    })
    app.get('/personas', c => c.json({ personas: c.var.local?.list() ?? [] }))
    app.on(['GET', 'POST'], ['/persona/chat', '/persona/pause'], async c => {
      const { local, input: { id, message, turnId, paused } } = c.var
      if (!valid(id)) return c.json({ error: 'invalid_request' }, 400)
      if (!local?.list().some(persona => persona.id === id)) return c.json({ error: 'not_found' }, 404)
      if (c.req.path.endsWith('/pause')) {
        if (c.req.method !== 'POST') return c.json({ error: 'method_not_allowed' }, 405)
        if (typeof paused !== 'boolean') return c.json({ error: 'invalid_request' }, 400)
        local.pause(id, paused)
        return c.json({ success: true, paused })
      }
      if (c.req.method === 'POST') {
        if (!valid(turnId) || !valid(message, 65536)) return c.json({ error: 'invalid_request' }, 400)
        if (await local.send(id, turnId, message) === 'paused') return c.json({ error: 'paused' }, 409)
      }
      return c.json(conversation(local, id))
    })
  }
}

export default { modules: [EmaSessions, Ema] } satisfies Plugin
