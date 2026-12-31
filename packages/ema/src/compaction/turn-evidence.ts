import type { LiveConversationTurn, MemoryItem } from "#actor/cognition/types.js";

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
    origin: "live", turnId, sceneId, turnIndexInScene: index + 1,
    ...(t.speech ? {speech:t.speech, inputText:t.inputText} : {inputText}),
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
