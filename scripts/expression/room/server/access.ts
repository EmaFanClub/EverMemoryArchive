import { createHash } from 'node:crypto'
import { planFact } from '../../../../packages/ema/src/action-plan.ts'
import {
  hd0Gestures, hd0Join, hd0Writes, isHD0Sky, isHD0VisitorActivity,
  type HD0Motion, type HD0View,
} from '../../../../packages/ema/src/worlds/hd0-actions.ts'
import { bookConflict } from '../../../../packages/ema/src/worlds/hd0-view.ts'
import {
  isPageFrame, isResidentFrame, type ActorFrame, type PageFrame,
} from '../../../../packages/ema/src/worlds/room-wire.ts'
import type { Channel } from './http.ts'

type Link = {
  onEvent(frame: ActorFrame): void | boolean | Promise<void | boolean>
  close(reason?: string): void
}
type Access = {
  transport: { open(channel: Channel): Link | Promise<Link> }
  voice?: {
    register(client: string, key: string, value: { remark: string }): boolean
    revoke(client: string): void
  }
  label: string
  touches: readonly string[]
  objects: boolean
  affection: boolean
  noticeVisit: boolean
  ambient: boolean
  lifeLink: boolean
  reportOutcomes: boolean
  sky?(): Promise<unknown>
}
type Snapshot = {
  status: string
  habitat?: Parameters<typeof bookConflict>[0]
  home?: { rev: number; visitor?: readonly string[] }
}
type Turn = { id: string; room?: HD0View; revision?: number }
type Reply = { ok: boolean; id?: string; motion?: HD0Motion; sceneChanged?: boolean; recovered?: boolean }

// Keep only the choice from the original Studio turn, never the conversation.
function studio({ objects, reportOutcomes }: Access) {
  let latest: { turn: string; use?: { skill: string; revision: number; serial: number } } | undefined
  let invitation: { turn: string; skill: string } | undefined
  const performing = new Map<string, string>()

  function remember({ id, room, revision }: Turn, reply: Reply, snapshot?: Snapshot) {
    if (!reply.ok || id !== reply.id || reply.recovered || id === latest?.turn) return
    latest = { turn: id }
    if (reply.sceneChanged || reply.motion?.answer === 'decline' ||
        (room?.phase !== 'joining' && room?.pending !== invitation?.skill)) invitation = undefined
    const skill = reply.motion?.skill
    if (reply.sceneChanged || !skill || !room) return
    const planned = room.goals?.includes(skill)
    if (!planned && !room.actions.includes(skill)) return
    const writes = hd0Writes(skill)
    if (reportOutcomes && !writes) performing.set(id, skill)
    if (snapshot?.status !== 'ready' || !snapshot.habitat) return
    if (hd0Join[skill] && snapshot.habitat.hand === null) invitation = { turn: id, skill }
    if (objects && snapshot.home && revision === snapshot.habitat.revision && (planned || writes))
      latest.use = { skill: planned ? 'break_activity' : skill, revision, serial: snapshot.home.rev }
  }

  function take(frame: Extract<PageFrame, { turn: string } | { type: 'seat' }>): ActorFrame | undefined {
    // World checks the actual seat and the revision at arrival, not at invitation.
    if (frame.type === 'seat') {
      if (invitation?.turn !== frame.request.id) return
      const kind = hd0Join[invitation.skill]
      invitation = undefined
      return kind === frame.request.kind ? frame : undefined
    }
    const { turn } = frame
    if (latest?.turn === turn && latest.use) {
      const use = latest.use
      delete latest.use
      if (frame.type === 'use') return { type: 'activate', id: frame.id, ...use }
    }
    if (frame.type === 'use') return
    // The page may finish the performance one frame before the seat is occupied.
    if (invitation?.turn === turn && frame.status !== 'completed') invitation = undefined
    const action = performing.get(turn)
    if (!action) return
    performing.delete(turn)
    const fact = planFact({ action, status: frame.status, detail: frame.detail }, [action])
    if (!fact) return
    return { type: 'record', ticket: createHash('sha256').update('studio:' + turn).digest('hex'), ...fact }
  }

  return { remember, take, clear() { performing.clear(); latest = invitation = undefined } }
}

const denied = (id: string, reason = 'permission') => ({ type: 'used', id, ok: false, reason })

export function roomAccess(access: Access) {
  const { voice, objects, affection, touches, ambient, lifeLink, reportOutcomes } = access
  const actions = new Set([...hd0Gestures.map(a => a.id), 'glance', 'listen',
    ...(objects ? ['stand'] : []), ...(affection ? touches : [])])

  // A first object request cannot take over a live page on a stale projection.
  function admit(frame: PageFrame, snapshot: Snapshot | undefined, active: boolean) {
    if (frame.type === 'call') return frame.text === access.label + '？'
    if (frame.type === 'view') return access.noticeVisit &&
      (frame.activity === undefined || isHD0VisitorActivity(frame.activity)) &&
      (frame.place.kind !== 'adjacent' || ['sofaInner', 'sofaWindow'].includes(frame.place.seat))
    if (frame.type !== 'use' || 'turn' in frame) return active
    if (!('move' in frame) && !objects) return denied(frame.id)
    if (active) return true
    if ('move' in frame) {
      const conflict = bookConflict(snapshot?.habitat, frame.move)
      return conflict ? denied(frame.id, conflict) : true
    }
    if (frame.revision !== snapshot?.habitat?.revision || frame.serial !== snapshot.home?.rev)
      return denied(frame.id, 'stale')
    return snapshot.home.visitor?.includes(frame.skill) || denied(frame.id)
  }

  async function open(channel: Channel) {
    const { client, close } = channel
    const grants = studio(access)
    let revision = 0
    let sharing = false
    let closed = false
    const link = await access.transport.open({
      client, close,
      send(frame) {
        if (closed || !isResidentFrame(frame)) return false
        if (frame.type !== 'offer' || frame.kind !== 'say') return channel.send(frame)
        const { voice: _, ...offer } = frame
        const voiced = voice?.register(client, 'encounter:' + frame.id, { remark: frame.text })
        return channel.send(voiced ? { ...offer, voice: true } : offer)
      },
    })
    async function send(frame: ActorFrame) {
      if (await link.onEvent(frame) === false) close()
    }
    async function weather(origin: number) {
      let sky: unknown
      try { sky = await access.sky?.() } catch { return }
      if (sharing && origin === revision && isHD0Sky(sky)) await send({ type: 'weather', revision, weather: sky })
    }
    async function onEvent(frame: PageFrame) {
      if ('turn' in frame || frame.type === 'seat') {
        const allowed = grants.take(frame)
        if (allowed) await send(allowed)
        else if ('id' in frame) channel.send(denied(frame.id))
      } else if (frame.type === 'view') {
        if (frame.revision <= revision) return
        revision = frame.revision
        const { activity, sky, ...view } = frame
        const near = view.place.kind !== 'same'
        sharing = view.sharing && ambient && (near || lifeLink)
        await send({ ...view, sharing, actions: view.actions.filter(a => actions.has(a)),
          ...(sharing && activity && { activity }) })
        if (sharing && near && sky) void weather(view.revision).catch(() => close())
      } else if (frame.type === 'leave') {
        const departure = lifeLink && sharing
        sharing = false
        grants.clear()
        await send({ type: 'leave', ...(departure && { shared: true }) })
      } else if (frame.type === 'result') {
        await send({ ...frame, ...(reportOutcomes && { outcomes: true }) })
      } else await send(frame)
    }

    return {
      onEvent, remember: grants.remember,
      close(reason?: string) {
        closed = true
        sharing = false
        grants.clear()
        voice?.revoke(client)
        link.close(reason)
      },
    }
  }

  return { accept: isPageFrame, admit, open }
}
