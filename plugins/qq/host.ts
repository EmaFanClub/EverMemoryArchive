import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { EmaPluginConfig } from '../../src/main.ts'
import type { Runtime } from '../../src/runtime.ts'
import { qq, type QQBinding } from './index.ts'
import { QQTransport } from './transport.ts'

// Only the operator provisions this row. A fresh resident with the same name
// cannot inherit it, nor can an ambiguous table select a recipient by order.
function grant(db: DatabaseSync, appId: string): (QQBinding & { partner: string; ipcId: string }) | undefined {
  const row = db.prepare(`
    SELECT q.*
    FROM qq_binding q JOIN residents r ON r.id=q.partner AND r.ipcId=q.ipcId
    WHERE q.appId=? AND (SELECT count(*) FROM qq_binding)=1
  `).get(appId)
  if (!row) return
  const { partner, ipcId, kind, targetId, proactive, dailyProactiveCap: limit } = row
  if (typeof partner !== 'string' || !partner || typeof ipcId !== 'string' || !ipcId ||
      (kind !== 'group' && kind !== 'c2c') || typeof targetId !== 'string' || !/^[\w-]{1,256}$/.test(targetId) ||
      (proactive !== 0 && proactive !== 1) ||
      (limit !== null && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0))) return
  return { partner, ipcId, kind, targetId, appId, proactive: proactive === 1,
    welcomesContact: row.welcomesContact === 1,
    ...(limit === null ? {} : { dailyProactiveCap: limit }) }
}

export function mountQQ(config: EmaPluginConfig, projects: ReadonlyMap<string, Runtime>,
  projectDir: (id: string) => string) {
  if (!projects.size) return
  const { projectId, appId, appSecret } = config.get('ema-qq')
  if (!projectId && !appId && !appSecret) return
  const local = typeof projectId === 'string' && projects.get(projectId)
  if (!local || typeof appId !== 'string' || !appId.trim() || typeof appSecret !== 'string' || !appSecret.trim()) {
    return console.warn('EMA: QQ settings incomplete or project not mounted')
  }
  const db = new DatabaseSync(join(projectDir(projectId), 'ema.sqlite'), { readOnly: true })
  let saved
  try { saved = grant(db, appId) } finally { db.close() }
  if (!saved) return console.warn('EMA: QQ needs one matching resident and account binding')

  const { partner, ipcId, ...binding } = saved
  let revoked = false
  const world = qq(binding, new QQTransport({ appId, appSecret }), (port, proactive) => {
    if (revoked || port.partner !== partner) return false
    try {
      const now = grant(port.db, appId)
      if (now?.partner !== partner || now.ipcId !== ipcId || now.kind !== binding.kind ||
          now.targetId !== binding.targetId) return false
      binding.welcomesContact = now.welcomesContact // A preference, never a grant.
      return !proactive || (now.proactive && now.dailyProactiveCap === binding.dailyProactiveCap)
    } catch { return false }
  })
  const unwatch = config.watch('ema-qq', next => {
    if (next.appId === appId && next.appSecret === appSecret && next.projectId === projectId) return
    revoked = true
    world.stop()
  })
  try { local.attach(partner, 'qq', world) } catch (error) { unwatch(); throw error }
  return unwatch
}
