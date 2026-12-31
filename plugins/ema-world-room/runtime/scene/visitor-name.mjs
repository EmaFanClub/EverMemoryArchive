import { residentLabel } from "../scene/label.mjs";
// Display only. Do not rewrite stored text, action keys, or actor identities.
export const companionLabel = typeof document !== "undefined" &&
  document.documentElement?.hasAttribute?.("data-together") ? residentLabel : "Astra";
