import { connect } from 'node:net'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { address, read } from './ema-ipc.ts'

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
  description: '向指定地点发送消息；对话窗口的地址为 studio。只有送达的消息会被看见。',
  inputSchema: z.strictObject({ to: text, messages: z.array(text).min(1) }),
}, forward('post'))
server.registerTool('act', {
  description: '执行已授权的动作。约定自己稍后回来：return_at，args 为 {at: 带时区的 ISO 时间, reason: 原因}。',
  inputSchema: z.strictObject({ action: text, args: z.record(z.string(), z.unknown()).optional() }),
}, forward('act'))
server.registerTool('recall', {
  description: '按线索回忆自己的经历。',
  inputSchema: z.strictObject({ query: text }),
}, forward('recall'))

await server.connect(new StdioServerTransport())
