import type { ModelExitKind } from "./registry.js";
/** Static coverage oracle maintained from provider call sites, not generated from the registry. */
export const OBSERVED_MODEL_PROVIDER_CALLSITES = [
  {
    callsite: "settings.llm.probe",
    id: "ema.settings.llm-probe.text",
    kind: "text",
  },
  { callsite: "actor.chat.agent", id: "ema.actor.chat.text", kind: "text" },
  {
    callsite: "scheduler.actor.agent",
    id: "ema.scheduler.actor.text",
    kind: "text",
  },
  {
    callsite: "settings.embedding.probe",
    id: "ema.settings.embedding-probe.embedding",
    kind: "embedding",
  },
  {
    callsite: "memory.index.bootstrap",
    id: "ema.memory.index.embedding",
    kind: "embedding",
  },
  {
    callsite: "memory.index.write",
    id: "ema.memory.index.embedding",
    kind: "embedding",
  },
  {
    callsite: "memory.search",
    id: "ema.memory.search.embedding",
    kind: "embedding",
  },
  {
    callsite: "s1.g2.runner",
    id: "ema.s1.g2-runner.tool-call",
    kind: "tool_call",
  },
  {
    callsite: "s1.g2.production",
    id: "ema.s1.g2-production.tool-call",
    kind: "tool_call",
  },
] as const satisfies readonly {
  callsite: string;
  id: string;
  kind: ModelExitKind;
}[];
