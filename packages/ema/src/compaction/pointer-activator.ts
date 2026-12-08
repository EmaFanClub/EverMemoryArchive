/**
 * @prism-shadow/ema - Memory Step 2: Cold Archive Pointer Activator (`MemoryPointerActivator`)
 *
 * Activates relevant cold-archive episodic evidence from `cold-archive.sqlite` given a query
 * and the companion's compact `MemoryIndex` (L0 + L1), without mutating or hard-hiding memories:
 *
 * - Path A (Strong-LM Pointer Selection): reads the compact `MemoryIndex` (scene pointers, dates,
 *   titles, summaries, keyFacts) with the primary strong model to choose top relevant `sceneIds`
 *   and expanded search cues (handles multi-hop, temporal reasoning, and paraphrases).
 * - Path B (Local BM25-style Lexical + Phrase Scoring): scans `cold_archive_items` read-only in
 *   SQLite, scores raw turns using bilingual English + CJK tokenization, and retrieves contiguous
 *   `±neighborWindow` context turns around pinpoint hits.
 * - Chronological Fusion & Token Budgeting: merges Path A dereferenced scenes + Path B pinpoint
 *   neighborhoods, deduplicates, preserves exact timestamps & `私域` provenance tags, and trims
 *   cleanly within `maxEvidenceTokens`.
 */

import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type {
  EpochMemoryIndexItem,
  SceneMemoryIndexItem,
} from "../cognition/types.js";
import type { LlmCallOptions, LlmCallResponse } from "../cognition/llm-client.js";
import {
  extractJsonFromLlm,
  formatMemoryIndexMarkdown,
  isPrivateMemoryScope,
} from "../cognition/persona-mutator.js";

export interface PointerActivatorLlmLike {
  complete(prompt: string, options?: LlmCallOptions): Promise<LlmCallResponse>;
}

export interface MemoryPointerActivatorOptions {
  archiveDbPath: string;
  memoryIndex: ReadonlyArray<SceneMemoryIndexItem>;
  l1MemoryIndex?: ReadonlyArray<EpochMemoryIndexItem>;
  llmClient?: PointerActivatorLlmLike;
  llmOptions?: LlmCallOptions;
  /** Maximum scenes selected via LM pointer activation (default: 4). */
  maxSelectedScenes?: number;
  /** Maximum pinpoint lexical turn hits to expand with neighbor windows (default: 10). */
  maxTurnHits?: number;
  /** Number of neighboring turns before & after each pinpoint hit (default: 2). */
  neighborWindow?: number;
  /** Approximate token budget for dereferenced cold-archive evidence (default: 2800). */
  maxEvidenceTokens?: number;
  /**
   * Whether to prepend the entire hot MemoryIndex overview ahead of dereferenced turns (default: false).
   * Keeping this false ensures O(1) bounded output tokens (~2-3k) even on 100k+ token haystacks.
   */
  includeMemoryIndexOverview?: boolean;
  /**
   * Maximum candidate scenes fed into the Path A strong-LM pointer selector prompt (default: 70).
   * When `memoryIndex` exceeds this count, pre-ranks scenes by lexical + recency overlap first.
   */
  maxScenesInSelectorPrompt?: number;
  /**
   * Soft character cap for an individual oversized turn (e.g. long assistant essays) when rendering
   * cold-archive evidence, preserving head + query-relevant window + tail (default: 1600; 0 disables).
   */
  maxSingleTurnChars?: number;
}

export interface ActivatedEvidenceItem {
  sceneId: string;
  archiveRef: string;
  title: string;
  setting: string;
  scope?: string;
  isPrivate: boolean;
  turnIndex: number;
  turnId: string;
  text: string;
  source: "lm_pointer" | "lexical_hit" | "neighbor";
  score: number;
}

export interface MemoryPointerActivationResult {
  query: string;
  selectedSceneIds: string[];
  expandedKeywords: string[];
  evidence: ActivatedEvidenceItem[];
  renderedContext: string;
  estimatedTokens: number;
  usedLmPointerSelection: boolean;
  latencyMs: number;
}

interface RawTurnRow {
  sceneId: string;
  sceneOrder: number;
  title: string;
  setting: string;
  turnId: string;
  turnIndex: number;
  text: string;
}

const ENGLISH_STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "do", "does", "did", "done", "have", "has", "had", "having",
  "in", "on", "at", "to", "for", "of", "with", "by", "from", "as", "into",
  "about", "after", "before", "during", "between", "through", "over", "under",
  "and", "or", "but", "if", "so", "than", "that", "this", "these", "those",
  "what", "when", "where", "who", "whom", "whose", "which", "why", "how",
  "i", "me", "my", "you", "your", "he", "him", "his", "she", "her", "it", "its",
  "we", "us", "our", "they", "them", "their", "would", "could", "should", "will",
  "can", "may", "might", "must", "not", "no", "yes", "very", "just", "also",
]);

/**
 * Bilingual tokenizer supporting ASCII words (with light suffix normalization) and CJK bigrams.
 */
export function tokenizeForMemorySearch(text: string): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  // 1. ASCII alphanumeric / hyphenated tokens
  const asciiMatches = lower.match(/[a-z0-9]+(?:'[a-z]+)?/g);
  if (asciiMatches) {
    for (const raw of asciiMatches) {
      const cleaned = raw.replace(/'s$/, "");
      if (cleaned.length <= 1 || ENGLISH_STOPWORDS.has(cleaned)) continue;
      tokens.push(cleaned);
      // Light plural / tense stem for better recall without external stemmers
      if (cleaned.length > 4 && cleaned.endsWith("ies")) {
        tokens.push(cleaned.slice(0, -3) + "y");
      } else if (cleaned.length > 4 && cleaned.endsWith("ing")) {
        tokens.push(cleaned.slice(0, -3));
      } else if (cleaned.length > 4 && cleaned.endsWith("ed")) {
        tokens.push(cleaned.slice(0, -2));
      } else if (cleaned.length > 3 && cleaned.endsWith("s") && !cleaned.endsWith("ss")) {
        tokens.push(cleaned.slice(0, -1));
      }
    }
  }

  // 2. CJK runs -> unigrams + bigrams
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        tokens.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i++) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens;
}

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  // ~4 chars per token for ASCII, ~1.5 chars per token for CJK
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
  }
  const nonCjk = text.length - cjk;
  return Math.ceil(nonCjk / 4 + cjk / 1.5);
}

/**
 * Compacts an oversized single turn (e.g. a 4000-char assistant essay) while keeping short turns
 * 100% verbatim: preserves the header/prefix, a query-centered middle snippet, and the tail.
 */
export function compactLongTurnText(
  text: string,
  queryTerms: ReadonlyArray<string>,
  maxChars: number,
): string {
  if (!maxChars || maxChars <= 0 || text.length <= maxChars) return text;
  const headLen = Math.floor(maxChars * 0.38);
  const tailLen = Math.floor(maxChars * 0.18);
  const midBudget = Math.max(120, maxChars - headLen - tailLen - 16);

  const lower = text.toLowerCase();
  let bestPos = -1;
  let bestHits = 0;
  for (const term of queryTerms) {
    if (term.length < 3) continue;
    const pos = lower.indexOf(term, headLen);
    if (pos >= headLen && pos < text.length - tailLen) {
      // Score local density of query terms around this hit
      const winStart = Math.max(headLen, pos - Math.floor(midBudget / 2));
      const winEnd = Math.min(text.length - tailLen, winStart + midBudget);
      const slice = lower.slice(winStart, winEnd);
      let hits = 0;
      for (const t of queryTerms) {
        if (t.length >= 3 && slice.includes(t)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestPos = pos;
      }
    }
  }

  const head = text.slice(0, headLen).trimEnd();
  const tail = text.slice(text.length - tailLen).trimStart();
  if (bestPos < 0) {
    return `${head} ... ${tail}`;
  }
  const midStart = Math.max(headLen, bestPos - Math.floor(midBudget / 2));
  const midEnd = Math.min(text.length - tailLen, midStart + midBudget);
  const mid = text.slice(midStart, midEnd).trim();
  return `${head} ... ${mid} ... ${tail}`;
}

function loadRawColdArchiveTurns(archiveDbPath: string): {
  turns: RawTurnRow[];
  turnsByScene: Map<string, RawTurnRow[]>;
  sceneMeta: Map<string, { title: string; setting: string; sceneOrder: number }>;
} {
  const turns: RawTurnRow[] = [];
  const turnsByScene = new Map<string, RawTurnRow[]>();
  const sceneMeta = new Map<string, { title: string; setting: string; sceneOrder: number }>();

  if (!archiveDbPath || (archiveDbPath !== ":memory:" && !fs.existsSync(archiveDbPath))) {
    return { turns, turnsByScene, sceneMeta };
  }

  const db = new DatabaseSync(archiveDbPath, { readOnly: true });
  try {
    const sceneRows = db
      .prepare(
        `SELECT rowid, scene_id, title, setting
         FROM cold_archive_scenes
         ORDER BY rowid ASC`,
      )
      .all() as Array<{ rowid: number; scene_id: string; title: string; setting: string }>;

    sceneRows.forEach((s, idx) => {
      sceneMeta.set(s.scene_id, {
        title: s.title,
        setting: s.setting,
        sceneOrder: idx,
      });
    });

    const itemRows = db
      .prepare(
        `SELECT turn_id, scene_id, turn_index_in_scene, input_text, action_text
         FROM cold_archive_items
         ORDER BY rowid ASC`,
      )
      .all() as Array<{
      turn_id: string;
      scene_id: string;
      turn_index_in_scene: number;
      input_text: string;
      action_text: string;
    }>;

    for (const row of itemRows) {
      const meta = sceneMeta.get(row.scene_id) ?? {
        title: row.scene_id,
        setting: "",
        sceneOrder: 999_999,
      };
      const parts: string[] = [];
      if (row.input_text && row.input_text.trim()) parts.push(row.input_text.trim());
      if (row.action_text && row.action_text.trim()) parts.push(row.action_text.trim());
      const combined = parts.join("\n");
      if (!combined) continue;

      const rawTurn: RawTurnRow = {
        sceneId: row.scene_id,
        sceneOrder: meta.sceneOrder,
        title: meta.title,
        setting: meta.setting,
        turnId: row.turn_id,
        turnIndex: Number(row.turn_index_in_scene ?? 0),
        text: combined,
      };
      turns.push(rawTurn);
      let bucket = turnsByScene.get(row.scene_id);
      if (!bucket) {
        bucket = [];
        turnsByScene.set(row.scene_id, bucket);
      }
      bucket.push(rawTurn);
    }
  } finally {
    db.close();
  }

  for (const bucket of turnsByScene.values()) {
    bucket.sort((a, b) => a.turnIndex - b.turnIndex);
  }
  return { turns, turnsByScene, sceneMeta };
}

function buildPointerSelectionPrompt(
  query: string,
  memoryIndex: ReadonlyArray<SceneMemoryIndexItem>,
  l1MemoryIndex: ReadonlyArray<EpochMemoryIndexItem>,
  maxSelectedScenes: number,
): string {
  const indexLines = memoryIndex.map((m) => {
    const facts = m.keyFacts && m.keyFacts.length > 0 ? ` | Facts: ${m.keyFacts.join("; ")}` : "";
    const priv = isPrivateMemoryScope(m.scope) ? " [私域]" : "";
    return `- sceneId="${m.sceneId}" | ${m.title} (${m.setting}${priv}): ${m.summary}${facts}`;
  });
  const l1Block =
    l1MemoryIndex.length > 0
      ? `\nEpoch Summaries:\n${l1MemoryIndex
          .map(
            (e) =>
              `- epochId="${e.epochId}" (scenes: ${e.sourceSceneIds.join(", ")}) | ${e.title} (${e.timeSpan}): ${e.summary}`,
          )
          .join("\n")}\n`
      : "";

  return `You are a memory pointer activator. Given a question/query and a compact index of archived conversation scenes, select which archived scenes should be dereferenced from cold storage to answer the query accurately (especially for specific dates, names, lists, multi-hop connections, or subtle details).

Query: ${query}
${l1Block}
Archived Scene Index:
${indexLines.join("\n")}

Instructions:
1. Pick up to ${maxSelectedScenes} most relevant sceneIds from the Archived Scene Index (ordered from most relevant to least relevant). Include ALL scenes needed for multi-hop, counting, or temporal comparison questions.
2. Provide 3 to 8 concise search keywords/phrases (names, entities, synonyms, topics, dates) to pinpoint exact turns inside the cold archive.
3. Return ONLY valid JSON with no extra text:
\`\`\`json
{
  "sceneIds": ["scene_id_1", "scene_id_2"],
  "keywords": ["keyword1", "keyword2"]
}
\`\`\``;
}

function scoreTurnsBm25(
  turns: ReadonlyArray<RawTurnRow>,
  queryText: string,
  expandedKeywords: ReadonlyArray<string>,
): Map<string, number> {
  const scores = new Map<string, number>();
  if (turns.length === 0) return scores;

  const baseQueryTokens = tokenizeForMemorySearch(queryText);
  const extraTokens = expandedKeywords.flatMap((kw) => tokenizeForMemorySearch(kw));

  const queryTermWeights = new Map<string, number>();
  for (const tok of baseQueryTokens) {
    queryTermWeights.set(tok, (queryTermWeights.get(tok) ?? 0) + 1.5);
  }
  for (const tok of extraTokens) {
    if (!queryTermWeights.has(tok)) {
      queryTermWeights.set(tok, 0.9);
    }
  }
  if (queryTermWeights.size === 0) return scores;

  // Compute document frequency & token counts
  const docFreq = new Map<string, number>();
  const docTokens: Array<{ turn: RawTurnRow; tf: Map<string, number>; len: number }> = [];
  let totalLen = 0;

  for (const turn of turns) {
    const toks = tokenizeForMemorySearch(`${turn.setting} ${turn.text}`);
    const tf = new Map<string, number>();
    for (const t of toks) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    for (const uniqueTok of tf.keys()) {
      if (queryTermWeights.has(uniqueTok)) {
        docFreq.set(uniqueTok, (docFreq.get(uniqueTok) ?? 0) + 1);
      }
    }
    totalLen += toks.length;
    docTokens.push({ turn, tf, len: toks.length });
  }

  const N = turns.length;
  const avgLen = Math.max(1, totalLen / N);
  const k1 = 1.2;
  const b = 0.65;

  const normalizedPhrases = expandedKeywords
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length >= 3);

  for (const doc of docTokens) {
    let score = 0;
    for (const [term, qWeight] of queryTermWeights.entries()) {
      const f = doc.tf.get(term) ?? 0;
      if (f === 0) continue;
      const df = docFreq.get(term) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const denom = f + k1 * (1 - b + b * (doc.len / avgLen));
      score += qWeight * idf * ((f * (k1 + 1)) / denom);
    }

    // Small exact phrase boost for named entities / multi-word concepts
    if (normalizedPhrases.length > 0) {
      const hay = `${doc.turn.setting} ${doc.turn.text}`.toLowerCase();
      for (const phrase of normalizedPhrases) {
        if (hay.includes(phrase)) {
          score += 1.2;
        }
      }
    }

    if (score > 0) {
      scores.set(doc.turn.turnId, score);
    }
  }

  return scores;
}

/**
 * Memory Step 2 Cold Pointer Activator.
 * Dereferences cold-archive evidence from `cold-archive.sqlite` via dual-path activation:
 * strong-LM pointer selection over `MemoryIndex` + BM25 turn neighborhood retrieval.
 */
export class MemoryPointerActivator {
  private readonly archiveDbPath: string;
  private readonly memoryIndex: ReadonlyArray<SceneMemoryIndexItem>;
  private readonly l1MemoryIndex: ReadonlyArray<EpochMemoryIndexItem>;
  private readonly llmClient?: PointerActivatorLlmLike;
  private readonly llmOptions?: LlmCallOptions;
  private readonly maxSelectedScenes: number;
  private readonly maxTurnHits: number;
  private readonly neighborWindow: number;
  private readonly maxEvidenceTokens: number;
  private readonly includeMemoryIndexOverview: boolean;
  private readonly maxScenesInSelectorPrompt: number;
  private readonly maxSingleTurnChars: number;

  private readonly sceneIndexById = new Map<string, SceneMemoryIndexItem>();

  constructor(options: MemoryPointerActivatorOptions) {
    this.archiveDbPath = options.archiveDbPath;
    this.memoryIndex = options.memoryIndex;
    this.l1MemoryIndex = options.l1MemoryIndex ?? [];
    this.llmClient = options.llmClient;
    this.llmOptions = options.llmOptions;
    this.maxSelectedScenes = Math.max(1, options.maxSelectedScenes ?? 6);
    this.maxTurnHits = Math.max(1, options.maxTurnHits ?? 12);
    this.neighborWindow = Math.max(0, options.neighborWindow ?? 2);
    this.maxEvidenceTokens = Math.max(128, options.maxEvidenceTokens ?? 3500);
    this.includeMemoryIndexOverview = options.includeMemoryIndexOverview ?? false;
    this.maxScenesInSelectorPrompt = Math.max(10, options.maxScenesInSelectorPrompt ?? 70);
    this.maxSingleTurnChars = options.maxSingleTurnChars ?? 1600;

    for (const item of this.memoryIndex) {
      this.sceneIndexById.set(item.sceneId, item);
    }
  }

  async activate(query: string): Promise<MemoryPointerActivationResult> {
    const t0 = Date.now();
    const trimmedQuery = (query || "").trim();
    const { turns, turnsByScene } = loadRawColdArchiveTurns(this.archiveDbPath);

    let selectedSceneIds: string[] = [];
    let expandedKeywords: string[] = [];
    let usedLmPointerSelection = false;

    // Path A: Strong-LM pointer selection over compact MemoryIndex (pre-capped for 100k-1M+ timelines)
    if (this.llmClient && trimmedQuery && this.memoryIndex.length > 0) {
      try {
        let candidateScenes: ReadonlyArray<SceneMemoryIndexItem> = this.memoryIndex;
        if (this.memoryIndex.length > this.maxScenesInSelectorPrompt) {
          const qToks = new Set(tokenizeForMemorySearch(trimmedQuery));
          const scored = this.memoryIndex.map((m, idx) => {
            const mToks = tokenizeForMemorySearch(`${m.title} ${m.setting} ${m.summary} ${(m.keyFacts || []).join(" ")}`);
            let overlap = 0;
            for (const t of mToks) {
              if (qToks.has(t)) overlap += 1;
            }
            return { m, idx, score: overlap + (idx / this.memoryIndex.length) * 0.25 };
          });
          scored.sort((a, b) => b.score - a.score);
          candidateScenes = scored
            .slice(0, this.maxScenesInSelectorPrompt)
            .sort((a, b) => a.idx - b.idx)
            .map((x) => x.m);
        }
        const prompt = buildPointerSelectionPrompt(
          trimmedQuery,
          candidateScenes,
          this.l1MemoryIndex,
          this.maxSelectedScenes,
        );
        const resp = await this.llmClient.complete(prompt, this.llmOptions);
        const parsed = extractJsonFromLlm<{ sceneIds?: unknown; keywords?: unknown }>(resp.text);
        if (Array.isArray(parsed?.sceneIds)) {
          selectedSceneIds = parsed.sceneIds
            .map((id) => String(id).trim())
            .filter((id) => id && (this.sceneIndexById.has(id) || turnsByScene.has(id)))
            .slice(0, this.maxSelectedScenes);
        }
        if (Array.isArray(parsed?.keywords)) {
          expandedKeywords = parsed.keywords
            .map((k) => String(k).trim())
            .filter(Boolean)
            .slice(0, 10);
        }
        usedLmPointerSelection = true;
      } catch {
        // Degrade gracefully to Path B lexical scoring on parse/network error
      }
    }

    // Path B: Local BM25 lexical + phrase scoring over all cold_archive_items
    const bm25Scores = scoreTurnsBm25(turns, trimmedQuery, expandedKeywords);
    const rankedHits = turns
      .map((turn) => ({ turn, score: bm25Scores.get(turn.turnId) ?? 0 }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    // If LM didn't select scenes (e.g., offline mode), infer top scenes from BM25 density
    if (selectedSceneIds.length === 0 && rankedHits.length > 0) {
      const sceneScores = new Map<string, number>();
      for (const hit of rankedHits.slice(0, 30)) {
        sceneScores.set(hit.turn.sceneId, (sceneScores.get(hit.turn.sceneId) ?? 0) + hit.score);
      }
      selectedSceneIds = [...sceneScores.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, this.maxSelectedScenes)
        .map(([sid]) => sid);
    }

    // Collect candidate evidence turns with priority scores
    const chosenByKey = new Map<
      string,
      {
        turn: RawTurnRow;
        source: "lm_pointer" | "lexical_hit" | "neighbor";
        priority: number;
      }
    >();

    const recordCandidate = (
      turn: RawTurnRow,
      source: "lm_pointer" | "lexical_hit" | "neighbor",
      priority: number,
    ) => {
      const key = `${turn.sceneId}#${turn.turnIndex}`;
      const existing = chosenByKey.get(key);
      if (!existing || priority > existing.priority) {
        chosenByKey.set(key, { turn, source, priority });
      }
    };

    // 1. Add top pinpoint lexical hits + contiguous ±neighborWindow turns (highest precision!)
    const topHits = rankedHits.slice(0, this.maxTurnHits);
    for (let rank = 0; rank < topHits.length; rank++) {
      const { turn, score } = topHits[rank];
      const hitPriority = 1000 + score * 10 - rank;
      recordCandidate(turn, "lexical_hit", hitPriority);

      const sceneTurns = turnsByScene.get(turn.sceneId) ?? [];
      const pos = sceneTurns.findIndex((t) => t.turnIndex === turn.turnIndex);
      if (pos >= 0 && this.neighborWindow > 0) {
        for (let d = 1; d <= this.neighborWindow; d++) {
          if (pos - d >= 0) {
            recordCandidate(sceneTurns[pos - d], "neighbor", hitPriority - d * 50);
          }
          if (pos + d < sceneTurns.length) {
            recordCandidate(sceneTurns[pos + d], "neighbor", hitPriority - d * 50);
          }
        }
      }
    }

    // 2. Add turns from LM-selected scenes (dereferencing archive://L0/<sceneId>)
    // Use a gentle rank slope and slight user-turn boost so later user turns across multi-session
    // hits are not starved by verbose assistant essays in scene #1.
    for (let sIdx = 0; sIdx < selectedSceneIds.length; sIdx++) {
      const sid = selectedSceneIds[sIdx];
      const sceneTurns = turnsByScene.get(sid) ?? [];
      const baseScenePriority = 700 - sIdx * 20;
      for (const turn of sceneTurns) {
        const lexBoost = (bm25Scores.get(turn.turnId) ?? 0) * 18;
        const userBoost = /\buser:/i.test(turn.text.slice(0, 64)) ? 45 : 0;
        recordCandidate(turn, "lm_pointer", baseScenePriority + lexBoost + userBoost);
      }
    }

    // Prepare compact turn texts so no single giant essay turn can starve multiple scenes
    const queryTermsForExcerpt = [
      ...new Set([
        ...tokenizeForMemorySearch(trimmedQuery),
        ...expandedKeywords.flatMap((kw) => tokenizeForMemorySearch(kw)),
      ]),
    ];
    const renderTurnText = (turn: RawTurnRow): string =>
      compactLongTurnText(turn.text, queryTermsForExcerpt, this.maxSingleTurnChars);

    // Budget selection:
    // Pass 1 (Fair Round-Robin Guarantee): reserve top turns across EVERY LM-selected scene so
    // multi-session aggregation/counting queries never lose sessions #3..#7 to scene #1 bloat.
    // Pass 2 (Greedy Fill): fill remaining budget by global priority (including BM25 hits outside LM scenes).
    const overviewBlock =
      this.includeMemoryIndexOverview && (this.memoryIndex.length > 0 || this.l1MemoryIndex.length > 0)
        ? formatMemoryIndexMarkdown([...this.memoryIndex], [...this.l1MemoryIndex])
        : "";
    const overviewTokens = overviewBlock ? estimateTextTokens(overviewBlock) : 0;
    const rawTurnBudget = Math.max(128, this.maxEvidenceTokens);

    const prioritized = [...chosenByKey.values()].sort((a, b) => b.priority - a.priority);
    const kept: Array<{
      turn: RawTurnRow;
      renderedText: string;
      source: "lm_pointer" | "lexical_hit" | "neighbor";
      priority: number;
    }> = [];
    const keptKeys = new Set<string>();
    let usedEvidenceTokens = 0;

    const tryKeep = (cand: (typeof prioritized)[number]): boolean => {
      const key = `${cand.turn.sceneId}#${cand.turn.turnIndex}`;
      if (keptKeys.has(key)) return false;
      const renderedText = renderTurnText(cand.turn);
      const tTokens = estimateTextTokens(renderedText) + 10;
      if (kept.length > 0 && usedEvidenceTokens + tTokens > rawTurnBudget) {
        return false;
      }
      keptKeys.add(key);
      kept.push({ ...cand, renderedText });
      usedEvidenceTokens += tTokens;
      return true;
    };

    if (selectedSceneIds.length > 1) {
      const candsBySelectedScene = selectedSceneIds.map((sid) =>
        prioritized.filter((c) => c.turn.sceneId === sid),
      );
      const maxFairRounds = 4;
      for (let round = 0; round < maxFairRounds; round++) {
        for (const list of candsBySelectedScene) {
          if (round < list.length) {
            tryKeep(list[round]);
          }
        }
      }
    }

    for (const cand of prioritized) {
      tryKeep(cand);
    }

    // Sort kept turns strictly chronologically: (sceneOrder, turnIndex)
    kept.sort((a, b) => {
      if (a.turn.sceneOrder !== b.turn.sceneOrder) {
        return a.turn.sceneOrder - b.turn.sceneOrder;
      }
      return a.turn.turnIndex - b.turn.turnIndex;
    });

    const evidence: ActivatedEvidenceItem[] = kept.map(({ turn, renderedText, source, priority }) => {
      const indexItem = this.sceneIndexById.get(turn.sceneId);
      const scope = indexItem?.scope;
      return {
        sceneId: turn.sceneId,
        archiveRef: indexItem?.archiveRef || `archive://L0/${turn.sceneId}`,
        title: turn.title,
        setting: turn.setting,
        ...(scope ? { scope } : {}),
        isPrivate: isPrivateMemoryScope(scope),
        turnIndex: turn.turnIndex,
        turnId: turn.turnId,
        text: renderedText,
        source,
        score: Number(priority.toFixed(2)),
      };
    });

    // Render chronologically grouped by scene with explicit date/setting and 私域 provenance
    const renderedSections: string[] = [];
    if (overviewBlock) {
      renderedSections.push(`## Memory Index Overview\n${overviewBlock}`);
    }
    if (evidence.length > 0) {
      const groupedLines: string[] = ["## Activated Cold-Archive Episodic Evidence"];
      let currentSceneId = "";
      for (const ev of evidence) {
        if (ev.sceneId !== currentSceneId) {
          currentSceneId = ev.sceneId;
          const privTag = ev.isPrivate ? " · 私域" : "";
          groupedLines.push(`\n### [${ev.sceneId} | ${ev.title} (${ev.setting}${privTag})]`);
        }
        groupedLines.push(ev.text);
      }
      renderedSections.push(groupedLines.join("\n"));
    }

    const renderedContext = renderedSections.join("\n\n");
    return {
      query: trimmedQuery,
      selectedSceneIds,
      expandedKeywords,
      evidence,
      renderedContext,
      estimatedTokens: estimateTextTokens(renderedContext) || overviewTokens + usedEvidenceTokens,
      usedLmPointerSelection,
      latencyMs: Date.now() - t0,
    };
  }
}
