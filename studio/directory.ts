export type Partner = { key: string; name: string; avatar?: string; host?: string; paused?: boolean }
export type Message = { id: string; role: 'user' | 'companion'; text: string; at?: string }
type Persona = {
  id: string; name: string; paused?: boolean
  displayName?: string | null; avatarDataUrl?: string | null
}
type Row = { id?: string; role: string; text: string; at?: string | number; timestamp?: string | number }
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
type Service = 'ema' | 'use-ema'
function site(ctx: Context, machine: string | null, service: Service) {
  const root = machine === null ? ctx.here : `${ctx.root}/server/${segment(machine)}`
  if (service === 'ema') return { base: `${root}/api/ema`, project: `projectId=${segment(ctx.projectId)}` }
  if (service !== 'use-ema' || machine === null) throw new Error('伙伴服务已变化，请刷新目录')
  return { base: `${root}/api/plugins/@penguinharness/use-ema`, project: '' }
}

async function registrations(ctx: Context, machine: string | null, host: string, service: Service = 'ema'): Promise<Partner[]> {
  const { base, project } = site(ctx, machine, service)
  let directory: { personas: Persona[] }
  try {
    directory = await request(base + '/personas' + (project ? '?' + project : ''))
  } catch (error) {
    // 仅新版名单明确返回 404 才可选择远端已发布服务；本机没有服务即空目录。
    if (!(error instanceof NotFound) || service !== 'ema') throw error
    return machine === null ? [] : registrations(ctx, machine, host, 'use-ema')
  }
  return directory.personas.map(({ id, name, displayName, avatarDataUrl, paused }) => ({
    key: JSON.stringify([ctx.here, ctx.projectId, machine, id, service]),
    name: displayName?.trim() || name || id, host, paused: paused === true,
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

// 原项目、主机和服务固定在 key 中；同名、同 ID、切项目或断连均不改投。
async function conversation(key: string, turn?: { message: string; turnId: string }): Promise<Message[]> {
  const ctx = context()
  const [here, projectId, machine, id, service] = JSON.parse(key)
  if (here !== ctx.here || projectId !== ctx.projectId || typeof id !== 'string' || !id) {
    throw new Error('伙伴目录已变化，请刷新')
  }
  const { base, project } = site(ctx, machine, service)
  const path = base + '/persona/chat'
  const read = () => request<Reply>(path + '?id=' + encodeURIComponent(id) + (project ? '&' + project : ''))
  let result = turn ? await request<Reply>(path, { id, projectId, ...turn }) : await read()
  if (turn && result.success && !result.chat) result = await read()
  if (!result.success || !Array.isArray(result.chat?.messages)) throw new Error('暂时无法确认对话，请刷新查看')
  const messages: Message[] = []
  result.chat.messages.forEach((row, index) => {
    if ((row.role !== 'user' && row.role !== 'assistant') || typeof row.text !== 'string') return
    const stamp = row.at ?? row.timestamp
    const at = typeof stamp === 'number' ? new Date(stamp).toISOString() : stamp
    messages.push({
      id: row.id || `${key}:${index}`, role: row.role === 'user' ? 'user' : 'companion', text: row.text,
      ...(at ? { at } : {}),
    })
  })
  return messages
}

export function history(p: Partner): Promise<Message[]> {
  return conversation(p.key)
}

export function send(p: Partner, text: string, id: string): Promise<Message[]> {
  return conversation(p.key, { message: text, turnId: id })
}
