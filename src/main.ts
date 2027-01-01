import { join } from 'node:path'
import { Hono } from 'hono'
import {
  Bind, Component, Interface, Use, type ClassCtx, type Opaque, type Plugin, type Slot,
} from '@prismshadow/penguin-core/plugin'
import { Runtime, type Event, type Partner } from './runtime.ts'

// Only Penguin modules can register a local resident. Their bound factory owns
// the native session, tool permissions and approvals; a client cannot supply one.
export type LocalBinding = Pick<Partner, 'open' | 'tools'>
export interface EmaSlots {
  locals: Slot<{ projectId: string; personaId: string; name: string }, Opaque<'LocalBinding', LocalBinding>>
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

function registry({ contributions, effect }: ClassCtx, layout: EmaLayout) {
  const projects = new Map<string, Partner[]>()
  const active = new Map<string, Runtime>()
  for (const { data, code } of contributions.locals ?? []) {
    const { projectId, personaId: id, name } = data
    const binding = code as LocalBinding | undefined
    if (!valid(projectId) || !valid(id) || !valid(name) || typeof binding?.open !== 'function') {
      throw new Error('Invalid Ema.locals registration')
    }
    const locals = projects.get(projectId) ?? []
    if (locals.some(local => local.id === id)) throw new Error('Duplicate Ema.locals registration')
    locals.push({ id, name, open: binding.open.bind(binding), tools: binding.tools })
    projects.set(projectId, locals)
  }
  effect(() => {
    projects.clear()
    for (const runtime of active.values()) {
      void runtime.close().catch(() => console.error('EMA session shutdown failed'))
    }
    active.clear()
  })
  return (projectId: string) => {
    const locals = projects.get(projectId)
    if (!locals) return
    let runtime = active.get(projectId)
    if (!runtime) {
      const file = join(layout.projectDir(projectId), 'ema.sqlite')
      runtime = new Runtime(file, locals)
      active.set(projectId, runtime)
    }
    return runtime
  }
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
    'PluginLibraryModule.cards': [{ id: 'ema.card', title: 'EMA Studio', onboarding: 'ema-studio' }],
    'PluginLibraryModule.workbenches': [{ id: 'ema.studio', name: 'ema-studio', path: 'workbenches/ema-studio' }],
    'HttpModule.routes': [{ id: 'ema.routes', prefix: '/api/ema', auth: 'user', order: 45 }],
  },
})
export class Ema {
  @Use() access!: EmaAccess
  @Use() layout!: EmaLayout
  @Bind('ema.routes') routes!: Hono<Env>
  #localFor!: ReturnType<typeof registry>

  // Penguin component methods only. World producers never supply a session or tools.
  async world(projectId: string, id: string, input: Event) {
    const local = this.#localFor(projectId)
    if (!local) throw new Error('No local partners')
    return local.world(id, input)
  }

  async notice(projectId: string, id: string, input: Event) {
    const local = this.#localFor(projectId)
    if (!local) throw new Error('No local partners')
    return local.notice(id, input)
  }

  setup(ctx: ClassCtx) {
    this.#localFor = registry(ctx, this.layout)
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
      c.set('local', this.#localFor(input.projectId))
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
        await local.send(id, turnId, message)
      }
      return c.json(conversation(local, id))
    })
  }
}

export default { modules: [Ema] } satisfies Plugin
