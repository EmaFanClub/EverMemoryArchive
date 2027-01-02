import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData, Worker } from 'node:worker_threads'
import { localMemory, type Trace } from './memory.ts'
import type { Observation } from './perception.ts'

// The same module is bundled as a standalone worker. Only the selected clues
// cross into it; archive reads and ranking never run on the actor's thread.
const port = parentPort
if (port && workerData?.emaDream === true) {
  const db = new DatabaseSync(workerData.file, { readOnly: true })
  const memory = localMemory(db, workerData.partner)
  port.on('message', ({ query, sourceKeys }: { query: string; sourceKeys: string[] }) => {
    try { port.postMessage(memory.associate(query, sourceKeys)) } catch { port.postMessage(null) }
  })
  port.on('close', () => db.close())
}

type Ready = (hits: Trace[], cue: Observation) => void

export class Dreaming {
  readonly #file: string
  readonly #partner: string
  readonly #onReady?: Ready
  readonly #onError?: () => void
  readonly #delivered = new Set<string>()
  readonly #context: Observation[] = []
  readonly #ready = new Map<string, Trace>()
  #state: 'paused' | 'active' | 'closed' = 'paused'
  #worker?: Worker
  #scheduled?: NodeJS.Immediate
  #idle?: NodeJS.Timeout
  #running?: Observation
  #stopping?: Promise<void>

  constructor(file: string, partner: string, onReady?: Ready, onError?: () => void) {
    this.#file = file
    this.#partner = partner
    this.#onReady = onReady
    this.#onError = onError
  }

  // A restart can prime the worker, but is neither delivery nor a live focus.
  warm(cue: Observation): void {
    if (this.#state !== 'active' || this.#context.length || this.#scheduled || this.#running) return
    const seed = { ...cue }
    this.#scheduled = setImmediate(() => this.#run(seed))
  }

  // Keep a small window of actual attention, never the unfiltered scene.
  focus(cue: Observation): void {
    if (this.#state !== 'active' || this.#context.some(c => c.id === cue.id && c.origin === cue.origin)) return
    this.#context.push({ ...cue })
    if (this.#context.length > 3) this.#context.shift()
    if (!this.#scheduled && !this.#running) this.#scheduled = setImmediate(() => this.#run())
  }

  pending(key: string): boolean {
    return this.#ready.has(key)
  }

  seen(...keys: string[]): void {
    if (this.#state === 'closed') return
    for (const key of keys) {
      this.#delivered.add(key)
      this.#ready.delete(key)
    }
  }

  take(exclude: readonly { text: string; key?: string }[] = []): Trace[] {
    if (this.#state !== 'active') return []
    // Equal words need not be the same experience. An unkeyed live cue
    // suppresses an echo in this input only, never in a subsequent turn.
    const current = new Set<string>()
    for (const { key, text } of exclude) {
      if (key !== undefined) this.seen(key)
      else current.add(text)
    }
    const hits = [...this.#ready.values()].filter(t => !current.has(t.text))
    this.#ready.clear()
    for (const hit of hits) this.#delivered.add(hit.key)
    return hits.sort((a, b) => a.at - b.at)
  }

  #run(seed?: Observation): void {
    this.#scheduled = undefined
    clearTimeout(this.#idle)
    const context = seed && !this.#context.length ? [seed] : this.#context
    this.#running = context.at(-1)
    const query = context.toReversed().map(({ text, subject, value }, index) => {
      const measurement = subject ? `${subject.slice(0, 128)}: ${String(value ?? '').slice(0, 128)}` : ''
      const words = text.slice(0, index ? 256 : 1024)
      return measurement && measurement !== words ? `${measurement}\n${words}` : words
    }).join('\n')
    try {
      this.#worker ??= this.#start()
      this.#worker.postMessage({ query, sourceKeys: context.map(cue => cue.id) })
    } catch {
      void this.#failed()
    }
  }

  #start(): Worker {
    const source = new URL(import.meta.url).pathname.endsWith('.ts') ? './dreaming.ts' : './dreaming.js'
    const worker = new Worker(new URL(source, import.meta.url), {
      workerData: { emaDream: true, file: this.#file, partner: this.#partner },
      execArgv: ['--disable-warning=ExperimentalWarning'],
    })
    worker.on('error', () => { /* Neither archive paths nor content belong in host errors. */ })
    worker.on('exit', () => {
      if (worker !== this.#worker) return
      this.#worker = undefined
      if (this.#running) void this.#failed()
    })
    worker.on('message', async (hits: Trace[] | null) => {
      if (worker !== this.#worker || !this.#running) return
      const cue = this.#running
      this.#running = undefined
      // One job in flight, at most one replacement. Obsolete answers never surface.
      const live = this.#context.at(-1)
      if (live && cue !== live) return this.#run()
      this.#idle = setTimeout(() => this.#stop(), 30_000).unref()
      if (!hits) return this.#failed()
      const available: Trace[] = []
      for (const hit of hits) {
        if (this.#delivered.has(hit.key)) continue
        // A warm-up can prepare a trace without having shown it to the actor.
        this.#ready.delete(hit.key)
        this.#ready.set(hit.key, hit)
        if (live) available.push({ ...hit })
      }
      // Bound idle accumulation, not the length of any individual quotation.
      while (this.#ready.size > 8) this.#ready.delete(this.#ready.keys().next().value!)
      try { await this.#onReady?.(available, { ...cue }) } catch { /* Best effort. */ }
    })
    worker.unref()
    return worker
  }

  async #failed(): Promise<void> {
    this.#stop()
    try { await this.#onError?.() } catch { /* Best effort. */ }
  }

  #stop(): void {
    clearTimeout(this.#idle)
    const worker = this.#worker
    this.#worker = undefined
    this.#running = undefined
    if (worker) this.#stopping = Promise.allSettled([this.#stopping, worker.terminate()]).then(() => {})
  }

  pause(): void {
    if (this.#state === 'closed') return
    this.#state = 'paused'
    clearImmediate(this.#scheduled)
    this.#scheduled = undefined
    this.#stop()
    this.#context.length = 0
    this.#ready.clear()
  }

  resume(): void {
    if (this.#state !== 'closed') this.#state = 'active'
  }

  async close(): Promise<void> {
    this.pause()
    this.#state = 'closed'
    this.#delivered.clear()
    await this.#stopping
  }
}
