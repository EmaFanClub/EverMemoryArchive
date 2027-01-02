import { terms, type Trace } from './memory.ts'
import type { Observation } from './perception.ts'

export type AttentionContext = {
  // Routing is supplied by the host, never inferred from a sender's words.
  kind: 'direct' | 'notice' | 'return_at' | 'day' | 'sample' | 'event' | 'association'
  previous?: Observation
  concerns?: readonly Trace[]
  related?: readonly Trace[]
}
export type Attention = 'foreground' | 'background' | 'record'

function fold(text: string) {
  return text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
}

// Don't turn the boundary between two short words into a topic. Unlike a
// free-standing event, the change of state itself already supplies novelty.
const words = new Intl.Segmenter('und', { granularity: 'word' })
function introduced(value: Observation['value'], previous: Observation['value']) {
  if (typeof value !== 'string') return []
  const before = terms(String(previous ?? ''))
  const parts = Array.from(words.segment(value), part => part.segment)
  return [...terms(parts.join(' '))].filter(word => word.length > 1 && !before.has(word))
}

// Single characters are useful in a named state, but one incidental character
// in two sentences isn't enough to interrupt a conversation.
function linked(detail: Set<string>, source: Set<string>) {
  let shared = false
  let added = false
  for (const word of detail) {
    if (!source.has(word)) added = true
    else if (word.length > 1 || source.size === 1) shared = true
  }
  return shared && added
}

export function selectAttention(event: Observation, {
  kind, previous, concerns = [], related = [],
}: AttentionContext): Attention {
  if (kind === 'direct' || kind === 'notice' || kind === 'return_at') return 'foreground'
  if (kind === 'day') return 'background'

  // Perception already suppresses unchanged measurements. A first reading is
  // a baseline; every real transition can evoke a memory, even without words.
  if (kind === 'sample') {
    if (!previous) return 'record'
    if (!concerns.length) return 'background'
    const subject = [...terms(event.subject ?? '')]
    const endpoint = [...terms(String(event.value ?? ''))]
    const change = introduced(event.value, previous.value)
    const expected = concerns.some(care => {
      const focus = terms(care.text)
      const named = subject.length > 0 && subject.every(word => focus.has(word))
      // Interest can be in the measurement or in what newly appeared in it.
      // A standing topic in the old value isn't a fresh reason to interrupt.
      if (care.at >= previous.at && (named || change.some(word => focus.has(word)))) return true
      return named && endpoint.length > 0 && endpoint.every(word => focus.has(word))
    })
    return expected ? 'foreground' : 'background'
  }

  const surfaced = kind === 'association'
  if (surfaced && previous?.id === event.id) return 'record'
  const detail = terms(event.text)
  const matters = concerns.some(care => care.key !== event.id && linked(detail, terms(care.text)))
  if (!surfaced) return matters ? 'foreground' : 'background'

  // A surfaced original must add something to both a current concern and the
  // experience that evoked it. Replaying our own words is not external evidence.
  // The caller consumes the original once; never request further associations.
  if (!matters) return 'record'
  const known = new Set([event.id, ...concerns.map(row => row.key)])
  const echoes = new Set([fold(event.text), ...concerns.map(row => fold(row.text))])
  const evoked = related.some(row => !known.has(row.key) && !echoes.has(fold(row.text))
    && linked(detail, terms(row.text)))
  return evoked ? 'foreground' : 'record'
}
