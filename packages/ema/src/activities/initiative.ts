/**
 * A route-local, reversible preference over openings, not a persona rewrite.
 * Store only a category with the supporting scene. Replaying the small vote stream
 * means deleting a scene also removes its contribution; no second training corpus.
 */
import type { LiveConversationTurn, SceneMemoryIndexItem } from "../cognition/types.js";
import { getLocalTimeParts } from "./quiet-policy.js";

export const openingStyles = ["discovery", "banter", "continuation", "balanced"] as const;
export type OpeningStyle = (typeof openingStyles)[number];
export interface OpeningVote {
  style: OpeningStyle;
  day: number;
}

export function groundedOpeningVote(
  raw: unknown,
  turns: readonly LiveConversationTurn[],
  timeZone?: string,
): OpeningVote | undefined {
  if (!raw || typeof raw !== "object") return;
  const { style, quote } = raw as Record<string, unknown>;
  if (!openingStyles.includes(style as OpeningStyle) || typeof quote !== "string") return;
  // A greeting, lack of reply, the model's own prose or a meta-event is not feedback.
  const evidence = quote.trim();
  if (evidence.length < 4 || evidence.length > 120) return;
  const source = turns.find(
    (t) => !/<Event\s|<Input[\s>]/i.test(t.inputText) && t.inputText.includes(evidence),
  );
  if (!source) return;
  const ms = Date.parse(source.timestamp);
  if (!Number.isFinite(ms)) return;
  return { style: style as OpeningStyle, day: getLocalTimeParts(ms, timeZone).dayStartMs };
}

export function learnOpeningStyle(
  scenes: readonly Pick<SceneMemoryIndexItem, "scope" | "openingVote">[],
  scope: string,
): OpeningStyle {
  const byDay = new Map<number, OpeningStyle>();
  for (const s of scenes) {
    const v = s.openingVote;
    if (
      scope &&
      s.scope === scope &&
      v &&
      Number.isFinite(v.day) &&
      openingStyles.includes(v.style)
    ) {
      byDay.set(v.day, v.style);
    }
  }
  const dayMs = 86_400_000;
  let lastChange = -Infinity;
  let active: OpeningStyle = "balanced";
  let recent: OpeningVote[] = [];
  for (const [day, style] of [...byDay].sort(([a], [b]) => a - b)) {
    recent = [...recent, { style, day }].filter((v) => day - v.day < 28 * dayMs).slice(-5);
    if (style === active || day - lastChange < 7 * dayMs) continue;
    if (recent.filter((v) => v.style === style).length >= 3) {
      active = style;
      lastChange = day;
      recent = [];
    }
  }
  return active;
}

export const openingFeedbackTask =
  "可额外返回 openingFeedback: {style, quote}。仅当本批对方明确说喜欢哪种主动开场时，style 可为 discovery（分享新发现）、banter（开玩笑）、continuation（接续旧事）或 balanced（恢复自然多样）；quote 必须逐字引用支持这一判断的对方原话。普通回应、沉默、你的感受和推测都不算，不确定就省略。不要据此改写身份或生成话术。";
