import { createHash } from "node:crypto";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaTtsSynthesizer } from "@prism-shadow/ema-cognition/senses/index.js";
import { SAFE_SEGMENT_RE, type WorkbenchResponse } from "../shared.js";
import type { ActorHost, ActorStatus, Actors } from "./actor-host.js";
import { listPersonaIds, publishedInstance } from "./persona-store.js";
import { canSelectStudioVoice, studioVoice } from "./studio-voice.js";

type Control = Pick<ActorHost, "status"> & Partial<Pick<ActorHost, "create" | "setEnabled">>;
const MANAGED_STATES = new Set(["online", "offline", "paused", "starting"]);
const tag = (value?: string) =>
  value && /^[a-z][a-z0-9_]{0,47}$/.test(value) ? value : undefined;

// Return only bounded status fields. A host failure must not hide a committed
// persona, expose its private state, or turn an inspection into a restart.
export async function actorResult(
  host: Control | undefined,
  id: string,
  change?: { action: "create" | "setEnabled"; enabled: boolean },
): Promise<ActorStatus> {
  if (!host) return { state: "offline", reason: "host_missing" };
  try {
    let status: ActorStatus;
    if (change?.action === "create") {
      if (!host.create) return { state: "offline", reason: "host_missing" };
      status = await host.create(id, change.enabled);
    } else {
      status = host.status(id);
      if (change && MANAGED_STATES.has(status.state)) {
        if (!host.setEnabled) return { state: "offline", reason: "host_missing" };
        status = await host.setEnabled(id, change.enabled);
      }
    }
    const { state, reason, nextAt, activity, attention } = status;
    if (state !== "unmanaged" && !MANAGED_STATES.has(state))
      return { state: "offline", reason: "disconnected" };
    return {
      state,
      reason: tag(reason),
      nextAt: Number.isSafeInteger(nextAt) ? nextAt : undefined,
      activity: tag(activity),
      attention: tag(attention),
    };
  } catch {
    return { state: "offline", reason: "disconnected" };
  }
}

const reached = (state: ActorStatus["state"], enabled: boolean) =>
  enabled ? state === "online" || state === "starting" : state === "paused";

export async function setActivity(host: Control | undefined, id: string, enabled: boolean) {
  const actor = await actorResult(host, id, { action: "setEnabled", enabled });
  return { ok: reached(actor.state, enabled), id, stage: actor.state, actor };
}

type Tone = { voice_id: string } | { inherit: true };
export function toneSetting(cfg: EmaGlobalConfig, id: string, tts?: EmaTtsSynthesizer | null, change?: Tone) {
  const voice = studioVoice(cfg, id);
  if (!voice) return { ok: false, stage: "unmanaged" };
  const canSelectVoice = canSelectStudioVoice(tts);
  // Clearing an override must still work after the provider was disabled.
  const select = change && "voice_id" in change ? change.voice_id : undefined;
  if (select !== undefined && !canSelectVoice) return { ok: false, stage: "not_configured" };
  const result = change ? voice.change(select) : { ok: true, stage: "status" };
  const selected = voice.read() ?? null;
  const configured = selected ? canSelectVoice : !!tts?.isConfigured;
  return { ...result, id, configured, canSelectVoice, selected };
}

// Only the signed-in Studio administrator route calls this. An editor belongs
// to one published companion and the setting it displayed, not just a folder ID.
export async function studioActorSetting(
  cfg: EmaGlobalConfig, actors: Actors | undefined, route: "/persona/tone" | "/persona/activity",
  method: string, query: Record<string, string>, body: unknown, tts?: EmaTtsSynthesizer | null,
): Promise<WorkbenchResponse> {
  const fail = (status: number, stage = "invalid_request") => ({ status, body: { ok: false, stage } });
  if (method !== "GET" && method !== "POST") return fail(405);
  const read = method === "GET";
  const headers = { "Cache-Control": "no-store" };
  const fields = (body ?? {}) as Record<string, unknown>;
  const id = read ? query.id : fields.id;
  if (typeof id !== "string" || !SAFE_SEGMENT_RE.test(id)) return fail(400);
  if (!read && (fields.confirm !== true || typeof fields.revision !== "string")) return fail(400);
  try {
    if (!listPersonaIds(cfg.personasDir).includes(id)) return fail(404, "unmanaged");
    const instance = publishedInstance(cfg.personasDir, id);
    if (!instance) return fail(409, "unmanaged");
    const revision = (value: unknown) => createHash("sha256")
      .update(JSON.stringify([route, id, instance, value])).digest("hex");
    const only = (key: string) => Object.keys(fields).every(k => ["id", "revision", "confirm", key].includes(k));
    if (route === "/persona/tone") {
      const before = toneSetting(cfg, id, tts);
      if (!("selected" in before)) return fail(409, before.stage);
      const rev = revision(before.selected);
      if (read) return { status: 200, headers, body: { ...before, revision: rev } };
      if (fields.revision !== rev) return fail(409, "stale");
      const change: Tone | undefined =
        only("inherit") && fields.inherit === true ? { inherit: true } :
        only("voice_id") && typeof fields.voice_id === "string" ? { voice_id: fields.voice_id } : undefined;
      if (!change) return fail(400);
      const saved = toneSetting(cfg, id, tts, change);
      return saved.ok ? { status: 200, body: { ok: true, id, stage: saved.stage } } : fail(400, saved.stage);
    }
    if (!actors?.setEnabled) return fail(503, "host_missing");
    const current = actors.status(id);
    const { state, reason } = current;
    const enrol = state === "unmanaged" && actors.create && actors.canEnrol?.(id);
    if (!enrol && !MANAGED_STATES.has(state)) return fail(409, "unmanaged");
    const activityRevision = ({state, version}: ActorStatus) => revision(version ? [state, version] : state);
    const rev = activityRevision(current);
    if (read) return { status: 200, headers, body: { ok: true, id, stage: "status", state, revision: rev,
      ...(state === "offline" && { reason: tag(reason) }) } };
    if (fields.revision !== rev) return fail(409, "stale");
    if (!only("enabled") || typeof fields.enabled !== "boolean") return fail(400);
    if (enrol && !fields.enabled) return fail(409, "unmanaged");
    if (reached(state, fields.enabled))
      return { status: 200, body: { ok: true, id, stage: "unchanged", revision: rev } };
    const actor = enrol ? await actors.create!(id, true) : await actors.setEnabled(id, fields.enabled);
    return reached(actor.state, fields.enabled)
      ? { status: 200, body: { ok: true, id, stage: actor.state, revision: activityRevision(actor) } }
      : { status: 503, body: { ok: false, stage: actor.state, reason: tag(actor.reason) } };
  } catch {
    return fail(503, "unavailable");
  }
}
