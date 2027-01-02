export type Observation = {
  id: string
  origin: string
  text: string
  at: number
  subject?: string
  value?: string | number | boolean
}

export type Percept = Omit<Observation, 'at' | 'text'> & { at?: number; text?: string }
type Change = { event?: Observation; previous?: Observation; commit?(): void }

// One resident's surroundings. Discrete events pass through; only named
// measurements persist in the scene. The caller owns event IDs and attention.
export class Perception {
  readonly #states = new Map<string, { current: Observation; sampledAt: number }>()
  readonly #calendar: Intl.DateTimeFormat
  readonly #onDate: (day: Observation) => void
  #today?: Observation
  #timer?: NodeJS.Timeout
  #closed = false

  constructor(timeZone: string | undefined, onDate: (day: Observation) => void) {
    this.#calendar = new Intl.DateTimeFormat('sv-SE', { timeZone })
    this.#onDate = onDate
  }

  // The caller commits synchronously after durable admission, never on a failed write or retry.
  observe({ id, origin, at = Date.now(), text, subject, value }: Percept): Change {
    if (!this.#timer) return {}
    if (typeof id !== 'string' || !id.trim() || typeof origin !== 'string' || !origin.trim()
      || !Number.isSafeInteger(at) || (text !== undefined && (typeof text !== 'string' || !text.trim()))) {
      throw new Error('Invalid observation')
    }
    if (subject === undefined && value === undefined) {
      if (!text) throw new Error('Missing event text')
      return { event: { id, origin, at, text } }
    }
    if (typeof subject !== 'string' || !subject.trim() || (origin === 'calendar' && subject === 'date')
      || (typeof value !== 'boolean' && typeof value !== 'string' && !Number.isFinite(value))) {
      throw new Error('Invalid measurement')
    }

    const key = JSON.stringify([origin, subject])
    const previous = this.#states.get(key)
    if (previous) {
      if (at < previous.sampledAt) return {}
      if (previous.current.value === value) {
        // Keep the onset of this state, but reject older samples arriving late.
        return { commit: () => { previous.sampledAt = at } }
      }
    }
    const current = { id, origin, at, subject, value, text: text ?? `${subject}: ${value}` }
    return {
      event: { ...current }, previous: previous && { ...previous.current },
      commit: () => { this.#states.set(key, { current, sampledAt: at }) },
    }
  }

  scene(): Observation[] {
    const scene = Array.from(this.#states.values(), ({ current }) => ({ ...current }))
    if (this.#today) scene.unshift({ ...this.#today })
    return scene
  }

  resume(): void {
    if (!this.#closed && !this.#timer) this.#syncDate(false)
  }

  pause(): void {
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  close(): void {
    this.pause()
    this.#closed = true
    this.#states.clear()
    this.#today = undefined
  }

  #syncDate(notify: boolean): void {
    const at = Date.now()
    const day = this.#calendar.format(at)
    // Find the first millisecond outside this local date, not "now + 24h".
    // This handles short/long days and zones that skip local midnight.
    let left = at
    let right = at + 48 * 60 * 60 * 1000
    while (right - left > 1) {
      const mid = Math.floor((left + right) / 2)
      if (this.#calendar.format(mid) === day) left = mid
      else right = mid
    }
    this.#timer = setTimeout(() => this.#syncDate(true), Math.max(1, right - Date.now())).unref()
    if (this.#today?.value === day) return
    this.#today = {
      id: `calendar:${day}`, origin: 'calendar', at, subject: 'date', value: day, text: `Local date: ${day}`,
    }
    // Starting or resuming refreshes context silently, never replaying missed days.
    if (notify) this.#onDate({ ...this.#today })
  }
}
