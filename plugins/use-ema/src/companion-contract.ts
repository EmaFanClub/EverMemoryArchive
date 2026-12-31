// Browser-safe parts of the existing companion API. No host runtime or account state.
export { allowanceUsd, USD_TO_RMB } from "./currency.js";
export { facets, descriptions, describe, validTaste, type Facet, type Taste, type OriginState } from "./origin-taste.js";
export type { ActorStatus } from "./services/actor-host.js";
export type { Trajectory, TrailEvent } from "./services/trajectory.js";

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
  if (typeof value !== "string" || value.length > 16) return false;
  const pieces = value.split(".");
  return (
    pieces.length === 2 &&
    styles.includes(pieces[0] as Style) &&
    (pieces[1] === "soft" || pieces[1] === "clear")
  );
}

export function deliveryStyle(cue: Delivery): Style {
  return cue.split(".")[0] as Style;
}
