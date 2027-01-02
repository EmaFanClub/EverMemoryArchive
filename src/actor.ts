import type { Trace } from './memory.ts'
import type { Observation } from './perception.ts'

export type Input = {
  kind: 'studio' | 'world' | 'notice'
  text: string
  origin?: string
  places?: Record<string, string>
  id?: string
  recent?: Trace[]
  scene?: Observation[]
  recalled?: Trace[]
}

type Context = Omit<Input, 'kind' | 'text'>

export type Tools = {
  post?: (to: string, messages: string[]) => Promise<unknown>
  act?: (action: string, args?: unknown) => Promise<unknown>
  recall?: (query: string) => Promise<unknown>
}

// The host owns one continuing Penguin session. Its private output stays there.
export interface Session {
  turn(input: Input, tools: Tools): Promise<void>
}

export class Actor {
  readonly id: string
  readonly #session: Session
  #tail = Promise.resolve()
  #closed = false
  #paused = false
  #generation = 0

  constructor(id: string, session: Session) {
    this.id = id
    this.#session = session
  }

  get paused(): boolean {
    return this.#paused
  }

  pause(): void {
    this.#paused = true
    // Resuming must not replay old observations queued behind a conversation.
    this.#generation++
  }

  resume(): void {
    this.#paused = false
  }

  studio(text: string, tools: Tools = {}, context?: Context): Promise<void> {
    return this.#enqueue({ ...context, kind: 'studio', text }, tools)
  }

  world(text: string, tools: Tools = {}, context?: Context): Promise<void> {
    return this.#enqueue({ ...context, kind: 'world', text }, tools)
  }

  notice(text: string, tools: Tools = {}, context?: Context): Promise<void> {
    return this.#enqueue({ ...context, kind: 'notice', text }, tools)
  }

  close(): Promise<void> {
    this.#closed = true
    return this.#tail
  }

  #enqueue(input: Input, { post, act, recall }: Tools): Promise<void> {
    if (this.#closed) return Promise.reject(new Error('Actor closed'))
    const autonomous = input.kind === 'notice'
    if (autonomous && this.#paused) return Promise.resolve()
    const generation = this.#generation
    const current = () => !autonomous || generation === this.#generation

    const turn = this.#tail.then(async () => {
      if (!current()) return

      // Tools belong to this turn, not the lifetime of the session.
      let open = true
      const pending = new Set<Promise<unknown>>()
      const use = (call: () => Promise<unknown>) => {
        if (!open || !current()) return Promise.reject(new Error('Turn inactive'))
        const receipt = call()
        pending.add(receipt)
        const done = () => pending.delete(receipt)
        receipt.then(done, done)
        return receipt
      }

      const tools: Tools = {}
      if (post) tools.post = (to, messages) => use(() => post(to, messages))
      if (act) tools.act = (action, args) => use(() => act(action, args))
      if (recall) tools.recall = query => use(() => recall(query))
      try {
        await this.#session.turn(input, tools)
      } finally {
        open = false
        await Promise.allSettled(pending)
      }
    })
    // Only the submitter receives this failure. Later turns still run.
    this.#tail = turn.catch(() => {})
    return turn
  }
}
