import { lstatSync, mkdirSync } from 'node:fs'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The dedicated Agent and its resident share a local address, not an authority.
export function address(id: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw new Error('Invalid EMA IPC id')
  if (process.platform === 'win32') return '\\\\.\\pipe\\ema-' + id
  const uid = process.getuid!()
  const dir = join(tmpdir(), 'ema-' + uid)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = lstatSync(dir)
  if (!stat.isDirectory() || stat.uid !== uid || stat.mode & 0o077) throw new Error('Unsafe EMA IPC directory')
  return join(dir, id + '.sock')
}

export async function read(socket: Socket): Promise<unknown> {
  socket.setTimeout(30_000, () => socket.destroy())
  socket.setEncoding('utf8')
  let body = ''
  // Windows named pipes cannot half-close to delimit a request and then read a reply.
  for await (const part of socket.iterator({ destroyOnReturn: false })) {
    body += part
    if (body.length > 1_048_576) throw new Error('EMA IPC message too large')
    if (body.endsWith('\n')) return JSON.parse(body)
  }
  throw new Error('EMA IPC closed')
}
