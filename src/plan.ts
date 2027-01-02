export type PlanItem = { at: string; reason: string }
type Point = PlanItem & { due: number }
const day = 86_400_000
const iso = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/

// A daily time has no absolute instant until paired with a local date.
function once(item: PlanItem): number | undefined {
  if (typeof item?.at !== 'string' || typeof item.reason !== 'string' || !item.reason.trim()) {
    throw new Error('Expected at and reason')
  }
  const { at } = item
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(at)) return
  const due = Date.parse(at)
  const date = at.slice(0, 10)
  if (!iso.test(at) || !Number.isFinite(due) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Expected HH:mm or ISO time with offset')
  }
  return due
}

export function planItems(value: unknown, now: number): PlanItem[] {
  if (!Array.isArray(value)) throw new Error('Expected plan items')
  const seen = new Set<number | string>()
  return Array.from(value, item => {
    const due = once(item)
    if (due !== undefined && due <= now) throw new Error('Choose a future time')
    const key = due ?? item.at
    if (seen.has(key)) throw new Error('Duplicate plan time')
    seen.add(key)
    return { at: item.at, reason: item.reason }
  })
}

export function schedule(items: PlanItem[], zone: string, now: number) {
  const plan: { current?: Point; next?: Point } = {}
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  })
  // Treat local fields as UTC for calendar arithmetic only, not elapsed time.
  function wall(at: number) {
    const p = Object.fromEntries(clock.formatToParts(at).map(({ type, value }) => [type, Number(value)]))
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  }
  const today = Math.floor(wall(now) / day) * day
  const offsets = new Set<number>()
  for (let t = today - 3 * day; t <= today + 3 * day; t += day) offsets.add(wall(t) - t)

  for (const item of items) {
    const instant = once(item)
    if (instant !== undefined) {
      if (instant > now && (!plan.next || instant <= plan.next.due)) plan.next = { ...item, due: instant }
      continue
    }
    const [hour, minute] = item.at.split(':').map(Number)
    // An adjacent day can miss this time. Skip gaps; use only the first occurrence in a fold.
    for (let d = -2; d <= 2; d++) {
      const target = today + d * day + (hour * 60 + minute) * 60_000
      const due = Math.min(...Array.from(offsets, offset => target - offset).filter(t => wall(t) === target))
      if (!Number.isFinite(due)) continue
      if (due <= now && (!plan.current || due > plan.current.due)) plan.current = { ...item, due }
      if (due > now && (!plan.next || due < plan.next.due)) plan.next = { ...item, due }
    }
  }
  return plan
}
