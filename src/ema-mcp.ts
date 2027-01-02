import { connect } from 'node:net'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { address, read } from './ema-ipc.ts'
import { planAction } from './plan.ts'

const path = address(process.argv[2])
const server = new McpServer({ name: 'ema', version: '1.0.0' })

function forward(name: string) {
  return async (args: unknown) => {
    const socket = connect(path)
    try {
      socket.write(JSON.stringify({ name, args }) + '\n')
      const value = await read(socket)
      return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] }
    } catch {
      return { isError: true, content: [{ type: 'text' as const, text: 'EMA tool unavailable for this turn' }] }
    } finally {
      socket.destroy()
    }
  }
}

const text = z.string().min(1)
server.registerTool('post', {
  description: '回复或主动发言。从本轮 places 里选能说话的地方，把它的键填入 to。messages 按顺序发送，是否送达以回执为准。',
  inputSchema: z.strictObject({ to: text, messages: z.array(text).min(1) }),
}, forward('post'))
server.registerTool('act', {
  description: planAction + '地点动作按本轮 places 的说明用 place.action。',
  inputSchema: z.strictObject({ action: text, args: z.record(z.string(), z.unknown()).optional() }),
}, forward('act'))
server.registerTool('recall', {
  description: '按线索回忆自己的经历。',
  inputSchema: z.strictObject({ query: text }),
}, forward('recall'))

await server.connect(new StdioServerTransport())
