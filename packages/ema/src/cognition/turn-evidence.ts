import type { LiveConversationTurn, MemoryItem } from "./types.js";

/** Only one leading OS is actor evidence. A quoted, repeated or unfinished
 * annotation is neither inner speech nor text to display. */
export function splitActorText(raw: string) {
  const text = raw.trim();
  const os = text.match(/^<OS>([\s\S]*?)<\/OS>/i);
  const latentOS = os && !/<\/?(?:OS|Action)>/i.test(os[1]) &&
    !/<\/?OS>/i.test(text.slice(os[0].length)) ? os[1].trim() : "";
  return { latentOS, speech: text.replace(/<OS>[\s\S]*?(?:<\/OS>|$)/gi, "").trim() };
}

/** Live transcripts are observations, not evaluated training examples. */
export function liveItem(
  sceneId: string, turns: LiveConversationTurn[], index: number, inputText: string,
  turnId = turns[index].turnId,
): MemoryItem {
  const t = turns[index], previous = turns[index - 1];
  // Only trace replays lack the Actor log's source comparison.
  const adjacent = previous && (t.sameSourceAsPrevious ?? (
    !t.ambiguousSource && !previous.ambiguousSource && t.turnIndex === previous.turnIndex + 1 &&
    t.channel && previous.channel === t.channel && t.sender && previous.sender === t.sender
  ));
  return {
    origin: "live", turnId, sceneId, turnIndexInScene: index + 1, inputText,
    ...(adjacent ? { sameSourceAsPrevious: true } : {}),
    predictedOS: t.latentOS, committedOS: t.latentOS,
    predictedAction: t.actionText, gtActionText: t.actionText,
    osConsistent: null, osScore: null, actionScore: null, combinedScore: null, diagnostic: "",
  };
}

/** Legacy records mixed actor tags, provider reasoning and invented defaults. */
export function observedOS(item: MemoryItem): string | null {
  return item.origin === "live" ? item.committedOS?.trim() || null : null;
}

/** Reordering is fine. A missing or duplicate ID is never positional evidence. */
export function matchedTurn<T extends { turnId?: string }>(rows: T[], id: string): T | undefined {
  const matches = rows.filter(row => row?.turnId === id);
  return id && matches.length === 1 ? matches[0] : undefined;
}
