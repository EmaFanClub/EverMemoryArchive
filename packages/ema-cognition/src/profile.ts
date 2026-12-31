import type { DialogueMode } from "./world-turn.js";

/** Assembly choices are independent of the identity and of the pinned route. */
export interface CognitionProfile {
  dialogue: DialogueMode;
  memory: "standard" | "actor";
}

export interface EmaCognitionConfig {
  personas: Record<string, CognitionProfile>;
}

const DEFAULT_PROFILE: CognitionProfile = { dialogue: "assisted", memory: "standard" };

function table(input: unknown, field: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`[EMA Config Panic] Expected table: ${field}`);
  }
  return input as Record<string, unknown>;
}

export function parseCognitionConfig(raw: unknown): EmaCognitionConfig | undefined {
  if (raw === undefined) return;
  const section = table(raw, "cognition");
  const personas: Record<string, CognitionProfile> = Object.create(null);
  for (const [id, value] of Object.entries(table(section.personas, "cognition.personas"))) {
    const key = "cognition.personas." + id;
    const row = table(value, key);
    const { dialogue = "assisted", memory = "standard" } = row;
    if (dialogue !== "native" && dialogue !== "assisted")
      throw new Error("Invalid " + key + ".dialogue");
    if (memory !== "actor" && memory !== "standard") throw new Error("Invalid " + key + ".memory");
    if (Object.keys(row).some((k) => k !== "dialogue" && k !== "memory")) {
      throw new Error("Unknown cognitive choice in " + key);
    }
    personas[id] = { dialogue, memory };
  }
  return { personas };
}

export function cognitionFor<C extends object>(
  cfg: (C & { cognition?: EmaCognitionConfig }) | undefined,
  id: string,
): Readonly<CognitionProfile> {
  return cfg?.cognition?.personas[id] ?? DEFAULT_PROFILE;
}
