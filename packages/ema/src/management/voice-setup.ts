import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { updateEmaSensesSection } from "@prism-shadow/ema-penguin/project-write.js";

// Studio administers only its own service entry. Teacher can choose an
// individual voice, but never receives a credential or a file path.
function state(settings: Record<string, unknown>) {
  if (!Object.keys(settings).length) return { service: "missing" };
  const revision = settings.studio_setup;
  if (
    typeof revision === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(revision) &&
    settings.provider === "minimax" && typeof settings.api_key === "string" &&
    Object.keys(settings).every(k => ["provider", "studio_setup", "api_key"].includes(k))
  ) return { service: "linked", revision };
  return { service: "external" };
}

export function voiceStatus(path: string) {
  const { senses } = parse(readFileSync(path, "utf8")) as { senses?: { tts?: Record<string, unknown> } };
  return state(senses?.tts ?? {});
}

export function setVoiceService(path: string, action: "link" | "unlink", key: unknown, revision: unknown) {
  const link = action === "link";
  if (link && (typeof key !== "string" || !/^[A-Za-z0-9._~+/=-]{12,2048}$/.test(key)))
    return { stage: "invalid" } as const;
  const conflict = Error("stale_settings");
  const next = link ? { provider: "minimax", studio_setup: randomUUID(), api_key: key } : {};
  try {
    updateEmaSensesSection(path, "tts", prev => {
      const current = state(prev);
      if (link ? current.service !== "missing" :
        current.service !== "linked" || current.revision !== revision) throw conflict;
      return next;
    }, { chmod0600: true });
    return { stage: "saved", state: state(next) } as const;
  } catch (e) {
    if (e === conflict) return { stage: "stale" } as const;
    throw e;
  }
}
