import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import {
  Bind, Interface, Module, Use, type ClassCtx, type Plugin,
} from '@prismshadow/penguin-core/plugin'
import { Runtime } from './runtime.ts'
import { EmaSessions, EmaSessionAccess } from './session.ts'
import { mountQQ } from '../plugins/qq/host.ts'

@Interface()
export abstract class EmaPluginConfig {
  abstract get(name: string): Record<string, unknown>
  abstract watch(name: string, cb: (values: Record<string, unknown>) => void): () => void
}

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

@Module({
  contributes: {
    'PluginLibraryModule.cards': [{ id: 'ema.card', title: 'EMA Studio' }],
    'PluginLibraryModule.workbenches': [{ id: 'ema.studio', name: 'ema-studio', path: 'workbenches/ema-studio' }],
    'PluginConfigProvider.groups': [{
      id: 'ema-qq', title: 'EMA · QQ Bot', titleZh: 'EMA · 官方 QQ 机器人',
      properties: {
        projectId: { type: 'string', title: 'Project ID', titleZh: '原机项目 ID',
          description: 'One authorized project. Reload the plugin after editing.',
          descriptionZh: '仅连接已授权的原机项目。修改后请重载插件。' },
        appId: { type: 'string', title: 'AppID' },
        appSecret: { type: 'secret', title: 'AppSecret' },
      },
    }],
    'HttpModule.routes': [{ id: 'ema.routes', prefix: '/api/ema', auth: 'user', order: 45 }],
  },
})
export class Ema {
  @Use() access!: EmaAccess
  @Use() layout!: EmaLayout
  @Use() projects!: EmaProjects
  @Use() modules!: EmaModules
  @Use() pluginConfig!: EmaPluginConfig
  @Use() sessions!: EmaSessionAccess
  @Use() usage!: EmaUsage
  @Bind('ema.routes') routes!: Hono<Env>
  readonly #active = new Map<string, Runtime>()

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
    try {
      const unwatch = mountQQ(this.pluginConfig, this.#active, id => this.layout.projectDir(id))
      if (unwatch) ctx.effect(unwatch)
    } catch {
      // A failed optional connection must not prevent Studio or other projects starting.
      console.warn('EMA: QQ unavailable; check Penguin settings and the authorized project binding')
    }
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
    app.get('/personas', c => {
      const { local } = c.var
      const personas = local?.list().map(p => ({ ...p, awareness: local.health(p.id) })) ?? []
      return c.json({ personas })
    })
    const paths = ['/persona/chat', '/persona/pause', '/persona/gesture', '/persona/status', '/persona/events']
    app.on(['GET', 'POST'], paths, async c => {
      const { local, input: { id, message, turnId, paused, gesture, value } } = c.var
      if (!valid(id)) return c.json({ error: 'invalid_request' }, 400)
      const persona = local?.list().find(p => p.id === id)
      if (!local || !persona) return c.json({ error: 'not_found' }, 404)
      if (c.req.path.endsWith('/events')) {
        if (c.req.method !== 'GET') return c.json({ error: 'method_not_allowed' }, 405)
        return streamSSE(c, async stream => {
          const { signal } = c.req.raw
          if (signal.aborted) return
          let finish!: () => void
          const closed = new Promise<void>(resolve => { finish = resolve })
          const stop = local.watch(id, seq => {
            if (seq === null) finish()
            else void stream.writeSSE({ data: String(seq) })
          })
          stream.onAbort(finish)
          signal.addEventListener('abort', finish, { once: true })
          await closed
          signal.removeEventListener('abort', finish)
          stop()
        })
      }
      if (c.req.path.endsWith('/status')) {
        if (c.req.method !== 'POST') return c.json({ error: 'method_not_allowed' }, 405)
        if (!valid(turnId) || !valid(value, 120)) return c.json({ error: 'invalid_request' }, 400)
        if (persona.paused) return c.json({ error: 'paused' }, 409)
        await local.status(id, turnId, value)
        return c.json({ success: true })
      }
      if (c.req.path.endsWith('/gesture')) {
        if (c.req.method !== 'POST') return c.json({ error: 'method_not_allowed' }, 405)
        if (gesture !== 'wave' || !valid(turnId)) return c.json({ error: 'invalid_request' }, 400)
        if (persona.paused) return c.json({ error: 'paused' }, 409)
        // A direct gesture, not a chat line. A reply, if any, arrives through the usual stream.
        await local.wave(id, turnId)
        return c.json({ success: true })
      }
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
