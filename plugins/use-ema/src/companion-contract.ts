// Browser-safe parts of the existing companion API. No host runtime or account state.
export { allowanceUsd, USD_TO_RMB } from "@prism-shadow/ema-budget/pricing-policy.js";
export type { ActorStatus } from "@prism-shadow/ema-actor/host.js";
export type { Trajectory, TrailEvent } from "@prism-shadow/ema-cognition/weekly-trail.js";
export { deliveryStyle, isDelivery, isStudioSource, type Delivery } from "@prism-shadow/ema-transcript/bubble.js";
