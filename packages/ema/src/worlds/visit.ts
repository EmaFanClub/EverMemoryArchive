export type Presence = Readonly<{
  at: "room" | "near"
  spot: string
  sharing: boolean
  available: boolean
  allows: readonly string[]
}>

export type Offer = {
  readonly valid: boolean
  readonly inPlace: boolean
  can(action: string): boolean
}

type Place = {
  spot: string
  seat: symbol
  gestures: ReadonlyMap<string, symbol>
}

function sameMenu(previous: ReadonlyMap<string, symbol>, next: readonly string[]) {
  if (previous.size !== next.length) return false
  let index = 0
  for (const name of previous.keys()) if (name !== next[index++]) return false
  return true
}

/** One Room's visitor. The world writes what was seen to the shared space it started in. */
export class Visit<T> {
  readonly #create: () => T
  #current: Presence | undefined
  #shared: T | undefined
  #stay = Symbol()
  #talk: symbol | undefined
  #place: Place | undefined
  #reported: Place | undefined

  constructor(create: () => T) {
    this.#create = create
  }

  get current() { return this.#current }
  get shared() { return this.#shared }

  report(here?: Presence) {
    if (here?.at !== "near" || !here.sharing) this.#shared = undefined
    else if (this.#current?.at !== "near" || !this.#current.sharing) this.#shared = this.#create()

    if (!here) this.#stay = Symbol()
    this.#talk = here?.available ? this.#talk ?? Symbol() : undefined
    this.#current = here
    this.#place = this.#locate(here)
    this.#reported = this.#place
  }

  #locate(here?: Presence): Place | undefined {
    if (here?.at !== "near") return
    const same = this.#place?.spot === here.spot ? this.#place : undefined
    if (same && sameMenu(same.gestures, here.allows)) return same

    // A gesture keeps its identity only while it is continuously allowed at this seat.
    const gestures = new Map<string, symbol>()
    for (const name of here.allows) gestures.set(name, same?.gestures.get(name) ?? Symbol(name))
    return { spot: here.spot, seat: same?.seat ?? Symbol(), gestures }
  }

  offer(call?: Presence): Offer {
    // A nearby invitation can revoke an earlier gesture, never extend the standing offer.
    const place = call ? this.#locate(call) : this.#reported
    if (call && place) this.#place = place

    const visit = this
    const invited = call !== undefined
    const stay = invited || this.#current ? this.#stay : undefined
    const talk = this.#talk
    return {
      get valid() { return stay === visit.#stay },
      get inPlace() { return !!place && place.seat === visit.#place?.seat },
      can(action: string) {
        if (action === "say") return invited ? stay === visit.#stay : !!talk && talk === visit.#talk
        const permit = place?.gestures.get(action)
        return !!permit && permit === visit.#place?.gestures.get(action)
      },
    }
  }
}
