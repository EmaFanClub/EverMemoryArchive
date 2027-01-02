export type Partner = { key: string; name: string; avatar?: string; host?: string; paused?: boolean }
export type Message = { id: string; role: 'user' | 'companion'; text: string; at: string }
type Persona = { id: string; name: string; paused: boolean; avatarDataUrl?: string | null }
type Row = { id: string; role: 'user' | 'assistant'; text: string; at: number }
type Reply = { success: boolean; chat?: { messages: Row[] } }

type Machine = {
  machineId: string | null
  alias: string
  local: boolean
  member?: boolean
  installed: unknown
  connection: unknown
  reconnect?: unknown
}

function segment(value: string) {
  if (typeof value !== 'string' || !value || value === '.' || value === '..') {
    throw new Error('目录标识无效')
  }
  return encodeURIComponent(value)
}

class NotFound extends Error {}
async function request<T>(path: string, payload?: object): Promise<T> {
  const response = await fetch(path, {
    mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    ...(payload === undefined
      ? { signal: AbortSignal.timeout(8000) }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const Failure = response.status === 404 ? NotFound : Error
    throw new Failure(typeof body?.error === 'string' ? body.error : `请求失败（${response.status}）`)
  }
  return response.json()
}

// 工作台可以挂在路径前缀下，也可由宿主代理另一台机器上的工作台。
function context() {
  const mount = /^(.*?)(?:\/server\/([^/]+))?\/api\/(?:projects\/([^/]+)\/)?/.exec(location.pathname)
  const root = mount?.[1] ?? ''
  const current = mount?.[2] ? decodeURIComponent(mount[2]) : null
  const projectId = mount?.[3] ? decodeURIComponent(mount[3]) : document.documentElement.dataset.projectId
  if (!projectId || root.startsWith('//')) throw new Error('请从 Penguin 项目打开工作台')
  const here = current === null ? root : `${root}/server/${segment(current)}`
  return { root, current, projectId, here }
}

type Context = ReturnType<typeof context>
function site(ctx: Context, machine: string | null) {
  const root = machine === null ? ctx.here : `${ctx.root}/server/${segment(machine)}`
  return `${root}/api/ema`
}

async function registrations(ctx: Context, machine: string | null, host: string): Promise<Partner[]> {
  let directory: { personas: Persona[] }
  try {
    directory = await request(`${site(ctx, machine)}/personas?projectId=${segment(ctx.projectId)}`)
  } catch (error) {
    // 只装工作台时本机可以没有 EMA；原机名单仍独立读取。
    if (machine === null && error instanceof NotFound) return []
    throw error
  }
  return directory.personas.map(({ id, name, avatarDataUrl, paused }) => ({
    key: JSON.stringify([ctx.here, ctx.projectId, machine, id]),
    name, host, paused: paused === true,
    ...(avatarDataUrl && /^data:image\/(png|webp|jpeg|gif);base64,/i.test(avatarDataUrl)
      ? { avatar: avatarDataUrl } : {}),
  }))
}

// 只用当前项目已有的连接，不探测、配对或重连；名单请求不读对话。
async function peers(ctx: Context) {
  const path = `${ctx.root}/api/projects/${segment(ctx.projectId)}/machines`
  const { machines } = await request<{ machines: Machine[] }>(path)
  const hosts = new Map<string, string>()
  for (const m of machines) {
    if (m.local || m.member === false || !m.machineId || m.machineId === ctx.current ||
        m.installed == null || m.connection == null || m.reconnect) continue
    hosts.set(m.machineId, m.alias || m.machineId)
  }
  return Promise.allSettled(Array.from(hosts, ([id, alias]) => registrations(ctx, id, alias)))
}

export async function list(): Promise<Partner[]> {
  const ctx = context()
  const [local, remote] = await Promise.allSettled([registrations(ctx, null, '本机'), peers(ctx)])
  const results = [local, ...(remote.status === 'fulfilled' ? remote.value : [])]
  if (local.status === 'rejected' && results.every(r => r.status === 'rejected')) throw local.reason
  const partners = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
  const counts = new Map<string, number>()
  for (const p of partners) counts.set(p.name, (counts.get(p.name) ?? 0) + 1)
  for (const p of partners) if (counts.get(p.name) === 1) delete p.host
  return partners
}

// 固定工作台站点、项目、原机和伙伴；同名、同 ID、切项目或断连均不改投。
function target(key: string) {
  const ctx = context()
  const source = JSON.parse(key)
  if (!Array.isArray(source) || source.length !== 4) throw new Error('伙伴目录已变化，请刷新')
  const [here, projectId, machine, id] = source
  if (here !== ctx.here || projectId !== ctx.projectId || typeof id !== 'string' || !id) {
    throw new Error('伙伴目录已变化，请刷新')
  }
  const query = `id=${encodeURIComponent(id)}&projectId=${segment(projectId)}`
  return { path: `${site(ctx, machine)}/persona`, id, projectId, query }
}

export function events(p: Partner) {
  const { path, query } = target(p.key)
  return new EventSource(`${path}/events?${query}`)
}

export async function wave(p: Partner, turnId: string) {
  if (p.paused) throw new Error('已暂停')
  const { path, projectId, id } = target(p.key)
  const result = await request<Reply>(`${path}/gesture`, { projectId, id, turnId, gesture: 'wave' })
  if (!result.success) throw new Error('挥手未确认')
}

export async function shareStatus(p: Partner, turnId: string, value: string) {
  if (p.paused || !value.trim() || value.length > 120) throw new Error('无法分享近况')
  const { path, projectId, id } = target(p.key)
  const result = await request<Reply>(`${path}/status`, { projectId, id, turnId, value })
  if (!result.success) throw new Error('分享未确认')
}

async function conversation(key: string, turn?: { message: string; turnId: string }): Promise<Message[]> {
  const { path, projectId, id, query } = target(key)
  const result = turn
    ? await request<Reply>(`${path}/chat`, { id, projectId, ...turn })
    : await request<Reply>(`${path}/chat?${query}`)
  if (!result.success || !Array.isArray(result.chat?.messages)) throw new Error('暂时无法确认对话，请刷新查看')
  const messages: Message[] = []
  for (const { id, role, text, at } of result.chat.messages) {
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') continue
    messages.push({ id, role: role === 'user' ? 'user' : 'companion', text, at: new Date(at).toISOString() })
  }
  return messages
}

export function history(p: Partner): Promise<Message[]> {
  return conversation(p.key)
}

export function send(p: Partner, text: string, id: string): Promise<Message[]> {
  return conversation(p.key, { message: text, turnId: id })
}
