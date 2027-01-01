// Saved bubble cues are for playback only. Voice and gesture use the same vocabulary.
const styles = ["joy", "care", "sadness", "surprise", "anger"] as const;
type Style = (typeof styles)[number];
export type Delivery = `${Style}.${"soft" | "clear"}`;

// The WebUI reply and the saved bubble must agree. Only legacy bubbles
// without either source field had Studio delivery before routes were tagged.
export function isStudioSource({ world, channel }: { world?: string; channel?: string }) {
  return (world === "webui" && channel === "webui:chat") ||
    (world === undefined && channel === undefined);
}

export function isDelivery(value: unknown): value is Delivery {
  return styles.some(style => value === `${style}.soft` || value === `${style}.clear`);
}

export function deliveryStyle(cue: Delivery): Style {
  return cue.split(".")[0] as Style;
}
