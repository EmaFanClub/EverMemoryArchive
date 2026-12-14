// The Actor describes its outward delivery, not a private thought,
// a conclusion about the listener or an instruction for a specific avatar.
const styles = {
  joy: { emotion: "happy", tempo: 1.04, eyes: 0.5, form: 0.45, gaze: 0.07 },
  care: { emotion: "calm", tempo: 0.98, eyes: 0.12, form: 0.12, gaze: -0.1 },
  sadness: { emotion: "sad", tempo: 0.97, eyes: 0, form: -0.25, gaze: -0.23 },
  surprise: { emotion: "surprised", tempo: 1.03, eyes: 0, form: 0, gaze: 0.21 },
  anger: { emotion: "angry", tempo: 1, eyes: 0, form: -0.3, gaze: 0.02 },
} as const;
export type Delivery = `${keyof typeof styles}.${"soft" | "clear"}`;
export function isDelivery(value: unknown): value is Delivery {
  if (typeof value !== "string" || value.length > 16) return false;
  const pieces = value.split(".");
  return (
    pieces.length === 2 &&
    Object.hasOwn(styles, pieces[0]) &&
    (pieces[1] === "soft" || pieces[1] === "clear")
  );
}
export const DELIVERY_HINT =
  '仅当你想让这句有明确的说法，可给这条 Action 加一个可选属性，如 <Action cue="joy.soft">台词</Action>。' +
  "这是你选择表现出来的语气，不是对方的情绪。前半取 joy、care（宽慰）、sadness、surprise 或 anger，" +
  "后半取 soft（收着）或 clear（明显）。平常可省略；不要把动作、标签或参数写进台词。";

// Only one complete top-level Studio action may have a cue. Never parse chat
// text, history, OS or a World post for one. Extra attributes lose authority.
export function studioEnvelope(raw: string): { raw: string; delivery?: Delivery } {
  if (!/<Action\s+[^<>]*\bcue\s*=/i.test(raw)) return { raw };
  const envelope = /^(?:(<OS>[\s\S]*?<\/OS>)\s*)?<Action\s+([^<>]*)>([\s\S]*?)<\/Action>$/i.exec(
    raw.trim(),
  );
  if (
    !envelope ||
    /<\/?(?:Action|OS|Thinking|Thought)\b/i.test(envelope[3]) ||
    (raw.match(/<Action\b/gi)?.length ?? 0) !== 1
  )
    throw new Error("Invalid Studio delivery envelope");
  const cue = /^cue="([^"]*)"$/.exec(envelope[2].trim())?.[1];
  return {
    raw: (envelope[1] ?? "") + "<Action>" + envelope[3] + "</Action>",
    ...(isDelivery(cue) ? { delivery: cue } : {}),
  };
}

function style(value: Delivery) {
  return styles[value.split(".")[0] as keyof typeof styles];
}
export function voiceDelivery(cue: unknown, baseSpeed: number) {
  if (!isDelivery(cue) || !Number.isFinite(baseSpeed)) return {};
  const { emotion, tempo } = style(cue);
  const relative = cue.endsWith(".soft") ? tempo * 0.96 : tempo;
  return {
    emotion,
    speed: Math.max(0.5, Math.min(2, Math.round(baseSpeed * relative * 100) / 100)),
  };
}

// Replaceable baseline rather than a word -> expression dictionary. Only
// these four normalized numbers cross the Pet frame: eye smile, corners,
// gaze and lid closure. The independent jaw channel stays on the audio clock.
export type Pose = [number, number, number, number];
export function deliveryFrame(cue: unknown, phase: number): Pose {
  if (!isDelivery(cue) || !Number.isFinite(phase) || phase <= 0 || phase >= 1) return [0, 0, 0, 0];
  const { eyes, form, gaze } = style(cue);
  const ease = (x: number) => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  const amount = cue.endsWith(".soft") ? 0.5 : 1;
  const hold = amount * ease(phase / 0.22) * ease((1 - phase) / 0.34);
  const glance = amount * ease(phase / 0.12) * ease((0.7 - phase) / 0.42);
  if (cue === "joy.soft" || cue === "joy.clear") {
    // V3: keep a readable 30% hold for both, rather than compressing
    // soft joy into a blink. Let the gaze return before the corners fall.
    const arc = (from: number, peak: number, release: number, end: number) =>
      ease((phase - from) / (peak - from)) * ease((end - phase) / (end - release));
    const open = cue === "joy.clear";
    const closure = open
      ? 0.977 * arc(0.115, 0.31, 0.61, 0.86)
      : 0.19 * arc(0.105, 0.285, 0.69, 0.89) + 0.615 * arc(0.14, 0.31, 0.61, 0.825);
    return [
      (open ? 1 : 0.96) * arc(0.035, 0.235, 0.685, 0.94),
      (open ? 0.995 : 0.84) * arc(0.01, open ? 0.245 : 0.31, 0.77, 1),
      gaze * glance,
      closure,
    ];
  }
  return [eyes * hold, form * hold, gaze * glance, 0];
}
