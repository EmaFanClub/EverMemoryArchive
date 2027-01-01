import { hash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { assertSafeId, sanitizeSingleLineText } from "@prism-shadow/ema-core/config.js";
import { USD_TO_RMB, type EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  actorQueueKey, DEFAULT_PENGUIN_PROJECT_ID, getAgentStateDir, publishedInstance, toAgentId,
} from "@prism-shadow/ema-penguin/paths.js";
import { companionBudget } from "@prism-shadow/ema-penguin/meter.js";
import { resolvePenguinServerConnection } from "@prism-shadow/ema-penguin/model-catalog.js";
import { writePersonaCard, type PersonaDraft } from "@prism-shadow/ema-persona/card.js";
import {
  compileAndSyncPersona, listPersonaIds, newPersonaId, pendingPersonaDir, writePersonaDraft, type parsePersonaCard,
} from "@prism-shadow/ema-persona/store.js";
import type { ActorStatus, Actors } from "./host.js";
import { inActorTurn } from "./session.js";

export type ActorControl = Pick<Actors, "status" | "create" | "setEnabled" | "canEnrol">;
const MANAGED_STATES = new Set(["online", "offline", "paused", "starting"]);
const tag = <T extends string>(value?: T) =>
  value && /^[a-z][a-z0-9_]{0,47}$/.test(value) ? value : undefined;

// Return only bounded status fields. A host failure must not hide a committed
// persona, expose its private state, or turn an inspection into a restart.
export async function actorResult(
  host: ActorControl | undefined,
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

export async function setActivity(host: ActorControl | undefined, id: string, enabled: boolean) {
  const actor = await actorResult(host, id, { action: "setEnabled", enabled });
  return { ok: reached(actor.state, enabled), id, stage: actor.state, actor };
}

// Only Studio can explicitly enrol an already published but unmanaged profile.
// Looking at it (or asking Teacher to resume it) never grants that permission.
export async function studioActivity(
  actors: ActorControl | undefined, cfg: EmaGlobalConfig, id: string, expected?: string, enabled?: boolean,
) {
  const instance = publishedInstance(cfg.personasDir, id);
  const unmanaged = { ok: false, stage: "unmanaged" };
  if (!instance) return unmanaged;
  if (!actors?.setEnabled) return { ok: false, stage: "host_missing" };
  const current = actors.status(id);
  const enrol = current.state === "unmanaged";
  const set = enrol
    ? actors.canEnrol?.(id) && actors.create?.bind(actors)
    : MANAGED_STATES.has(current.state) && actors.setEnabled.bind(actors);
  if (!set) return unmanaged;
  const revision = ({ state, version }: ActorStatus) =>
    hash("sha256", JSON.stringify(["/persona/activity", id, instance, version ? [state, version] : state]));
  if (expected === undefined) return {
    ok: true, id, stage: "status", state: current.state, revision: revision(current),
    ...(current.state === "offline" && { reason: tag(current.reason) }),
  };
  if (expected !== revision(current)) return { ok: false, stage: "stale" };
  if (enabled === undefined) return { ok: false, stage: "invalid_request" };
  if (enrol && !enabled) return unmanaged;
  if (reached(current.state, enabled)) return { ok: true, id, stage: "unchanged", revision: expected };
  const actor = await set(id, enabled);
  return reached(actor.state, enabled)
    ? { ok: true, id, stage: actor.state, revision: revision(actor) }
    : { ok: false, stage: actor.state, reason: tag(actor.reason) };
}

export function allowance(cfg: EmaGlobalConfig, id: string, patch: Partial<EmaBudgetPolicyConfig>) {
  const instance = publishedInstance(cfg.personasDir, id);
  const change = Object.keys(patch).length > 0;
  const result = instance && companionBudget(cfg, id, change ? patch : undefined, instance);
  if (!result) return { ok: false, stage: "unmanaged" };
  if ("error" in result) throw result.error;
  const { changed, policy, summary: { leisure } } = result;
  const cny = (amount: number) => Number((amount * USD_TO_RMB).toFixed(2));
  return {
    ok: true, id, stage: changed ? "saved" : change ? "unchanged" : "status",
    leisure: { mode: policy.mode, dailyCny: cny(leisure.dailyCapUsd), monthlyCny: cny(leisure.monthlyCapUsd),
      dailyCapped: leisure.dailyCapped, monthlyCapped: leisure.monthlyCapped, cnyPerUsd: USD_TO_RMB },
  };
}

type SyncResult = ReturnType<typeof compileAndSyncPersona>;
type Blocked = {
  stage: "conflict" | "registration_unknown" | "registration_pending" | "sync_pending";
  retryable: boolean;
  upstreamStatus?: number;
};
type Publication = { id: string } & (
  | ({ ok: false; agentId: string } & Blocked)
  | { ok: false; stage: "budget_not_saved"; replayed: false; actor: ActorStatus }
  | { ok: true; stage: "ready"; replayed: boolean; actor: ActorStatus; syncResult: SyncResult;
      agentId: string; path: string; name: string }
);

// Only the exact creation receipt establishes ownership. A conflict, timeout
// or mismatched response never authorizes a sync into an existing agent.
async function registerPenguinAgent(
  projectId: string, agentId: string, name: string, dataRoot?: string,
): Promise<Blocked | undefined> {
  try {
    const { baseUrl, token } = resolvePenguinServerConnection(dataRoot);
    const res = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ agentId, name, defaultPlugins: false }),
      signal: AbortSignal.timeout(4000),
    });
    if (res.status === 409) return { stage: "conflict", retryable: false };
    if (!res.ok) return {
      stage: "registration_pending", upstreamStatus: res.status,
      retryable: res.status >= 500 || [408, 429].includes(res.status),
    };
    if (res.status === 201 && (await res.json())?.agent?.agentId === agentId) return;
  } catch { /* No verifiable receipt. */ }
  return { stage: "registration_unknown", retryable: false };
}

// The same project, normalized persona and original inputs identify one creation.
// Only publish after registration and sync. Replays inspect, never restart.
export async function provisionPersona(
  draft: PersonaDraft & { projectId?: string },
  cfg: EmaGlobalConfig,
  { dataRoot, actors, card, pause, budget }: {
    dataRoot?: string;
    actors?: ActorControl;
    card?: ReturnType<typeof parsePersonaCard>;
    pause?: boolean;
    budget?: Partial<EmaBudgetPolicyConfig>;
  },
): Promise<Publication> {
  const id = card?.id ?? newPersonaId(draft);
  const agentId = toAgentId(id);
  // newPersonaId already checks the length and characters. Penguin also requires
  // a leading letter and excludes reserved device names on all platforms.
  if (!/^[a-z]/.test(agentId) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(agentId)) {
    throw new Error("角色 ID 必须以字母开头，且不能使用系统保留名。");
  }
  const projectId = assertSafeId(draft.projectId?.trim() || DEFAULT_PENGUIN_PROJECT_ID, "projectId");
  if (
    path.basename(path.dirname(cfg.appDataDir)) === "projects" &&
    path.basename(cfg.appDataDir) !== projectId
  ) {
    throw new Error("当前 EMA 存档不属于这个 Penguin 项目。");
  }
  const name = sanitizeSingleLineText(card?.name ?? draft.name ?? "", id);
  if (name.length > 100) throw new Error("角色名不能超过 100 个字符。");
  // Field order is the on-disk .creation.json key, including old pending drafts.
  const key = hash("sha256", JSON.stringify(card ? ["card", projectId, id, card.cardId, card.importedFrom] : [
    projectId, id, draft.name, draft.owner, draft.summary, draft.tone, draft.traits,
    draft.greeting, draft.templateId, draft.avatarDataUrl,
  ]));
  // A pending retry must preserve the original consent. Once published,
  // a replay only inspects current status, even if these settings changed.
  const launch = pause || budget ? hash("sha256", JSON.stringify([!!pause, budget])) : undefined;
  const root = cfg.personasDir;
  const live = path.join(root, id);
  // The hidden directory is not discoverable as a persona, even after a restart.
  const pending = pendingPersonaDir(root, agentId);
  const staged = path.join(pending, id);
  const marker = ".creation.json";
  const blocked = (reason: Blocked): Publication => ({ ok: false, id, agentId, ...reason });
  async function published(syncResult: SyncResult, replayed: boolean): Promise<Publication> {
    // Publication is durable. Only its first successful writer can enrol the
    // actor, and any explicit allowance must be saved before the clock starts.
    let funded = true;
    if (!replayed && budget) {
      try { funded = allowance(cfg, id, budget).ok; } catch { funded = false; }
    }
    const actor = await actorResult(actors, id, replayed ? undefined : { action: "create", enabled: funded && !pause });
    if (!funded) return { ok: false, id, stage: "budget_not_saved", replayed: false, actor };
    return { ok: true, id, stage: "ready", replayed, actor, syncResult, agentId, path: live, name };
  }
  const conflict = blocked({ stage: "conflict", retryable: false });
  // No live directory to lease yet. Keep the actor's place through enrolment.
  return inActorTurn(actorQueueKey(live), async () => {
    const ready = fs.existsSync(live);
    const hasCollision = () => listPersonaIds(root).some(existing => toAgentId(existing) === agentId);
    if (!ready && hasCollision()) return conflict;
    const file = path.join(ready ? live : staged, marker);
    const save = (value: object) => {
      fs.writeFileSync(file + ".tmp", JSON.stringify({ key, launch, ...value }), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    };
    let registered = false;
    if (ready || fs.existsSync(pending)) {
      if (!fs.existsSync(file)) return conflict;
      const receipt = JSON.parse(fs.readFileSync(file, "utf8"));
      if (receipt.key !== key || (!ready && receipt.launch !== launch)) return conflict;
      if (ready) {
        if (!receipt.syncResult) return conflict;
        return published(receipt.syncResult, true);
      }
      registered = receipt.registered === true;
    } else {
      if (
        ["system_agent", "default_agent"].includes(agentId) ||
        fs.existsSync(path.dirname(getAgentStateDir(id, cfg)))
      )
        return conflict;
      fs.mkdirSync(root, { recursive: true });
      const temp = fs.mkdtempSync(path.join(root, ".new-"));
      try {
        const dir = path.join(temp, id);
        if (card) writePersonaCard(card, dir);
        else writePersonaDraft(draft, id, dir, root);
        fs.writeFileSync(path.join(dir, marker), JSON.stringify({ key, launch }), { mode: 0o600 });
        fs.renameSync(temp, pending);
      } catch (err) {
        fs.rmSync(temp, { recursive: true, force: true });
        throw err;
      }
    }
    if (!registered) {
      if (fs.existsSync(path.dirname(getAgentStateDir(id, cfg))))
        return blocked({ stage: "registration_unknown", retryable: false });
      const issue = await registerPenguinAgent(projectId, agentId, name, dataRoot);
      if (issue) return blocked(issue);
      save({ registered: true });
    }
    if (hasCollision()) return conflict;
    let syncResult;
    try {
      syncResult = compileAndSyncPersona(id, pending, cfg);
      syncResult.personaAgentsMdPath = path.join(live, "AGENTS.md");
      save({ registered: true, syncResult, instance: randomUUID() });
      fs.renameSync(staged, live);
    } catch {
      return blocked({ stage: "sync_pending", retryable: true });
    }
    // Publication is final even if cleanup of the empty staging folder fails.
    try {
      fs.rmdirSync(pending);
    } catch {
      /* no live data */
    }
    return published(syncResult, false);
  });
}
