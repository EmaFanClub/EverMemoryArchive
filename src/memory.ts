import type { DatabaseSync } from 'node:sqlite'

export type Trace = { key: string; origin: string; text: string; at: number }

export interface Memory {
  recent(): Trace[]
  recall(query: string): Trace[]
  associate(cue: string, sourceKeys?: readonly string[]): Trace[]
}

export const noMemory: Memory = {
  recent: () => [],
  recall: () => [],
  associate: () => [],
}

const day = 86_400_000
const budget = 32 * 1024

// Ranking decides admission, never presentation order. An oversized first
// item stays accessible even if it alone exceeds the presentation budget.
function pack(rows: Trace[], order: number[], background = false): Trace[] {
  const selected: number[] = []
  let bytes = 2
  for (const index of order) {
    const size = Buffer.byteLength(JSON.stringify(rows[index])) + Number(selected.length > 0)
    if (bytes + size > budget && selected.length) continue
    selected.push(index)
    bytes += size
    if (bytes >= budget || (background && selected.length === 8)) break
  }
  return selected.sort((a, b) => b - a).map(index => rows[index])
}

function fold(text: string) {
  return text.normalize('NFKC').toLowerCase().trim()
}

// Overlapping pairs avoid requiring either a dictionary or the exact word
// boundary in a name. Keep single characters as weaker, independent clues.
const script = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)/u

export function terms(text: string): Set<string> {
  return tokens(text, false)
}

// Longer contiguous matches earn their extra weight through overlapping
// windows: a shared prefix alone counts less than the full name.
function tokens(text: string, phrases: boolean): Set<string> {
  const result = new Set<string>()
  for (const part of fold(text).split(script)) {
    const chars = script.test(part)
    const words = chars ? [...part] : part.match(/[\p{L}\p{N}]+|\p{Extended_Pictographic}/gu) ?? []
    const window = (chars ? 2 : 1) * (phrases ? 2 : 1)
    for (let i = 0; i < words.length; i++) {
      let token = words[i]
      result.add(token)
      for (let j = i + 1; j < Math.min(i + window, words.length); j++) {
        token += (chars ? '' : ' ') + words[j]
        result.add(token)
      }
    }
  }
  return result
}

function weight(term: string) {
  if (/\p{Extended_Pictographic}/u.test(term)) return 1
  const size = [...term].length
  if (script.test(term)) return size === 1 ? 0.08 : 1
  return Math.min(1, (size / 4) ** 2)
}

// Build a disposable index from one resident's current snapshot. No learned
// facts, rewritten summaries or links are persisted alongside the testimony.
function rank(rows: Trace[], cue: string): number[] {
  const text = rows.map(row => fold(row.text))
  const postings = new Map<string, number[]>()
  const length = new Float64Array(rows.length)
  for (const [i, line] of text.entries()) {
    const words = tokens(line, true)
    length[i] = 1 + Math.log1p(words.size / 96)
    for (const term of words) {
      const list = postings.get(term)
      if (list) list.push(i)
      else postings.set(term, [i])
    }
  }

  const scores = new Float64Array(rows.length)
  const query = tokens(cue, true)
  const rarity = (count: number) => Math.log((rows.length + 1) / (count + 0.5))
  // Learn weak/common words from this resident rather than a stop-word list.
  const rare = rarity(Math.min(rows.length, 2))
  const gain = (term: string, count: number) => weight(term) * Math.min(1, rarity(count) / rare) ** 2
  for (const term of query) {
    const hits = postings.get(term)
    if (!hits) continue
    const strength = gain(term, hits.length)
    for (const i of hits) scores[i] += strength
  }
  const roots: number[] = []
  let peak = 0
  for (const [i, line] of text.entries()) {
    if (line.includes(cue)) scores[i] += 1
    if (scores[i] < 0.4) scores[i] = 0
    scores[i] /= length[i]
    if (scores[i] > 0) {
      roots.push(i)
      if (line !== cue) peak = Math.max(peak, scores[i])
    }
  }
  if (!roots.length) return []

  // Follow new clues, not repeated occurrences of the original query. A
  // bridge needs a shared detail; adjacency alone isn't evidence. Use the
  // strongest path rather than letting cycles or repetitions amplify it.
  const byScore = (a: number, b: number) => scores[b] - scores[a] || a - b
  const candidates = new Set(roots.filter(i => text[i] === cue || scores[i] >= peak * 0.45))
  const used = new Set(query)
  let frontier = [...candidates]
  for (let hop = 0; hop < 2 && frontier.length; hop++) {
    const next = new Map<number, number>()
    const seen = new Set<string>()
    for (const source of frontier.sort(byScore).slice(0, 8)) {
      const links = new Map<number, number>()
      let best = 0
      for (const term of tokens(text[source], true)) {
        if (used.has(term)) continue
        seen.add(term)
        const hits = postings.get(term)!
        if (hits.length < 2 || hits.length > Math.max(4, rows.length / 8)) continue
        const strength = gain(term, hits.length)
        for (const i of hits) {
          if (candidates.has(i)) continue
          const value = (links.get(i) ?? 0) + strength
          links.set(i, value)
          best = Math.max(best, value)
        }
      }
      for (const [i, strength] of links) {
        if (strength < Math.max(0.4, best * 0.55)) continue
        const value = scores[source] * 0.75 * strength / best
        next.set(i, Math.max(next.get(i) ?? 0, value))
      }
    }
    for (const term of seen) used.add(term)
    frontier = []
    for (const [i, value] of next) {
      scores[i] = value
      candidates.add(i)
      frontier.push(i)
    }
  }
  return [...candidates].sort(byScore)
}

export function localMemory(db: DatabaseSync, id: string): Memory {
  // Works on an independent read-only connection too. seq breaks timestamp
  // ties within a stream; the prefix keeps the two key spaces disjoint.
  const source = `
    SELECT key, origin, text, at FROM (
      SELECT 'm:' || seq AS key, 'studio:' || role AS origin, text, at, seq, partner FROM messages
      UNION ALL
      SELECT 'e:' || seq, origin, text, at, seq, partner FROM experiences
    )
    WHERE partner = ? AND at BETWEEN ? AND ?
  `
  const order = ' ORDER BY at DESC, seq DESC, key DESC'
  const timeline = db.prepare(source + order)
  const last = db.prepare(source + order + ' LIMIT 1')
  const archive = db.prepare(source + ' AND instr(lower(text), lower(?))' + order + ' LIMIT 512')
  function recent() {
    const now = Date.now()
    const rows = timeline.all(id, now - 3 * day, now) as Trace[]
    // A quiet week is not amnesia. Reopen on the last trace, not a backlog.
    if (!rows.length) return last.all(id, Number.MIN_SAFE_INTEGER, now) as Trace[]
    return pack(rows, [...rows.keys()])
  }
  function search(input: string, background: boolean, sourceKeys?: readonly string[]) {
    const cue = fold(input)
    if (!cue) return background ? [] : recent()
    const now = Date.now()
    const since = now - 30 * day
    let rows = timeline.all(id, since, now) as Trace[]
    // The cue's sources must not set the ranking threshold for their own matches.
    if (sourceKeys?.length) {
      const sources = new Set(sourceKeys)
      rows = rows.filter(row => !sources.has(row.key))
    }
    // A manual lookup can still reach older words without tokenizing the
    // whole lifetime. Only exact archive hits enter the working set.
    if (!background) rows.push(...archive.all(id, Number.MIN_SAFE_INTEGER, since - 1, input.trim()) as Trace[])
    return pack(rows, rank(rows, cue), background)
  }
  return {
    recent,
    recall: query => search(query, false),
    associate: (cue, sourceKeys) => search(cue, true, sourceKeys),
  }
}
