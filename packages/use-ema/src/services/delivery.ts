import { deliveryStyle, isDelivery } from "../companion-contract.js";

const styles = {
  joy: { emotion: "happy", tempo: 1.04 },
  care: { emotion: "calm", tempo: 0.98 },
  sadness: { emotion: "sad", tempo: 0.97 },
  surprise: { emotion: "surprised", tempo: 1.03 },
  anger: { emotion: "angry", tempo: 1 },
} as const;

export function voiceDelivery(cue: unknown, baseSpeed: number) {
  if (!isDelivery(cue) || !Number.isFinite(baseSpeed)) return {};
  const { emotion, tempo } = styles[deliveryStyle(cue)];
  const relative = cue.endsWith(".soft") ? tempo * 0.96 : tempo;
  return {
    emotion,
    speed: Math.max(0.5, Math.min(2, Math.round(baseSpeed * relative * 100) / 100)),
  };
}
