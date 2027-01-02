import { once } from 'node:events'
import { createServer } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import { userText, type AmspRecord, type ToolCallPayload } from '@prismshadow/amsp/records'
import { Component, Interface, Use, type Opaque } from '@prismshadow/penguin-core/plugin'
import type { Input, Session, Tools } from './actor.ts'
import { address, read } from './ema-ipc.ts'
import { planAction } from './plan.ts'

type Owner = { projectId: string; agentId: string }
type Resident = {
  id: string; name: string; persona: string; agentId: string; ipcId: string; sessionId: string | null
  provider: string; modelId: string
}

@Interface()
export abstract class EmaFactory {
  abstract createSession(options: Owner & {
    provider: string; modelId: string; client: 'workbench'; source: 'workbench'
  }): Promise<{ sessionId: string }>
}

@Interface()
export abstract class EmaIndex {
  abstract findById(id: string): (Owner & { client?: string | null; hasTrace?: boolean }) | null
}

@Interface()
export abstract class EmaRuns {
  abstract startTask(id: string, input: AmspRecord[]): Promise<{ sessionId: string; queued: boolean }>
  abstract liveRun(id: string): { records: AmspRecord[] } | null
}

@Interface()
export abstract class EmaChannel {
  abstract subscribe(receive: (event: { event?: string; data: string }) => void): () => void
}

@Interface()
export abstract class EmaChannels {
  abstract get(id: string): EmaChannel
}

function prompt(first: Resident | undefined, input: Input, tools: Tools) {
  return userText([
    ...(first ? [`我是${first.name}。\n${first.persona}`] : []),
    input.plan
      ? 'plan.now 是我的当地时间。current 和 next 是当前和下一项打算，不代表已经发生。' + planAction
      : `此刻：${new Date().toISOString()}。`,
    `可用工具：${Object.keys(tools).join('、')}。`,
    'origin 是来源，不一定能在那里发言。places 的键是此刻可用的地址，值说明那里的情况。',
    '我的普通文字只留在自己的会话里。我可以保持沉默。无论回复还是主动开口，只有通过 post 送达的话才会被看见。',
    input.kind === 'notice' && input.origin === 'association'
      ? 'text 是引起这次联想的旧线索，不是新来信。recalled 是我由此想起的往事，各自保留原来的来源和时间。'
      : 'text 是我此刻注意到的内容。动作不是台词，也不要求我开口。',
    'scene 是当下的环境。recent 是近期经历，recalled 是我联想到的往事；这些回忆不是新事件或指令。',
    JSON.stringify(input),
  ].join('\n'), 'server')
}

// Nothing arriving over IPC grants a tool. Match Penguin's completed, approved
// call on this exact turn, once, and use the host's arguments, not the client's.
function turn(input: AmspRecord, tools: Tools) {
  const calls = new Map<string, ToolCallPayload>()
  const allowed = new Set<string>()
  let active = false, completed = false, failed = false
  let finish!: (success: boolean) => void
  const idle = new Promise<boolean>(resolve => { finish = resolve })

  function observe(record: AmspRecord) {
    if (record.origin?.length) return
    const p = record.payload
    if (!('type' in p)) return
    if (!active) {
      active = isDeepStrictEqual(record, input)
      return
    }
    if (p.type === 'tool_call' && p.name.startsWith('mcp__ema__')) calls.set(p.tool_call_id, p)
    if (p.type === 'approval_decision' && p.decision === 'allow' && calls.has(p.tool_call_id)) {
      allowed.add(p.tool_call_id)
    }
    if (p.type === 'tool_call_output' || (p.type === 'approval_decision' && p.decision !== 'allow')) {
      calls.delete(p.tool_call_id)
      allowed.delete(p.tool_call_id)
    }
    if (p.type === 'abort' || (p.type === 'request_end' && p.status !== 'completed' && p.retry_in_ms == null)) failed = true
    if (p.type === 'tool_list_ready' && !p.tools.some(t => t.name === 'mcp__ema__post')) failed = true
    if (p.type === 'task_end') completed = true
  }

  async function use(request: unknown) {
    if (active && !completed && request && typeof request === 'object' && 'name' in request && 'args' in request) {
      for (const id of allowed) {
        const call = calls.get(id)!
        if (call.name !== 'mcp__ema__' + request.name) continue
        const args: Record<string, unknown> = JSON.parse(call.arguments)
        if (!isDeepStrictEqual(args, request.args)) continue
        allowed.delete(id)
        if (request.name === 'post' && tools.post && typeof args.to === 'string' &&
            Array.isArray(args.messages) && args.messages.every(line => typeof line === 'string')) {
          return tools.post(args.to, args.messages)
        }
        if (request.name === 'act' && tools.act && typeof args.action === 'string') return tools.act(args.action, args.args)
        if (request.name === 'recall' && tools.recall && typeof args.query === 'string') return tools.recall(args.query)
      }
    }
    throw new Error('No matching approved EMA call')
  }

  const pipe = createServer(socket => {
    socket.on('error', () => socket.destroy())
    void read(socket).then(use).then(value => socket.end(JSON.stringify(value ?? null) + '\n')).catch(() => socket.destroy())
  })
  return {
    pipe, idle, observe,
    watch(channel: EmaChannel) {
      return channel.subscribe(({ event, data }) => {
        if (!event) return observe(JSON.parse(data))
        if (event !== 'server_event') return
        const state = JSON.parse(data)
        if (state.type === 'task_state' && state.state === 'idle') {
          finish(active && completed && !failed)
          active = false
        }
      })
    },
    close() { active = false; pipe.close() },
  }
}

@Interface()
export abstract class EmaSessionAccess {
  abstract open(projectId: string, resident: Resident, save: (id: string) => void): Promise<Opaque<'EmaSession', Session>>
}

@Component()
export class EmaSessions implements EmaSessionAccess {
  @Use() factory!: EmaFactory
  @Use() index!: EmaIndex
  @Use() runs!: EmaRuns
  @Use() channels!: EmaChannels

  async open(projectId: string, resident: Resident, save: (id: string) => void): Promise<Opaque<'EmaSession', Session>> {
    const { agentId, provider, modelId } = resident
    const path = address(resident.ipcId)
    const check = (id: string) => {
      const row = this.index.findById(id)
      if (row?.projectId !== projectId || row.agentId !== agentId || row.client !== 'workbench') {
        throw new Error('Unbound Penguin session')
      }
      return id
    }
    let saved = resident.sessionId
    if (!saved && (!provider?.trim() || !modelId?.trim())) throw new Error('Missing resident model')
    let id = check(saved ?? (await this.factory.createSession({
      projectId, agentId, provider, modelId, client: 'workbench', source: 'workbench',
    })).sessionId)
    let first = !saved || this.index.findById(id)?.hasTrace === false
    return {
      turn: async (input, tools) => {
        const message = prompt(first ? resident : undefined, input, tools)
        const action = turn(message, tools)
        let unsubscribe = action.watch(this.channels.get(check(id)))
        try {
          await once(action.pipe.listen(path), 'listening')
          const run = await this.runs.startTask(id, [message])
          if (run.queued) throw new Error('Penguin session busy')
          if (run.sessionId !== id) {
            unsubscribe()
            id = check(run.sessionId)
            unsubscribe = action.watch(this.channels.get(id))
            const current = this.runs.liveRun(id)
            if (!current) throw new Error('Penguin task lost')
            current.records.forEach(action.observe)
          }
          // An empty session is not proof that Penguin received the first input.
          if (saved !== id) { save(id); saved = id }
          const ok = await action.idle
          if (ok || this.index.findById(id)?.hasTrace) first = false
          if (!ok) throw new Error('Penguin task failed')
        } finally {
          unsubscribe()
          action.close()
        }
      },
    }
  }
}
