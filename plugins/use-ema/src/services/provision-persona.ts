import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { inActorTurn } from "@prism-shadow/ema-actor";
import type { EmaBudgetPolicyConfig } from "@prism-shadow/ema-budget/pricing-policy.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import {
  actorQueueKey,
  assertSafeId,
  getAgentStateDir,
  toAgentId,
  type UseEmaRuntimeOptions,
  type WorkbenchResponse,
} from "../shared.js";
import { resolvePenguinServerConnection } from "./model-catalog.js";
import { actorResult } from "./companion-settings.js";
import {
  compileAndSyncPersona,
  getPersona,
  listPersonaIds,
  newPersonaId,
  pendingPersonaDir,
  sanitizeSingleLineText,
  writePersonaCard,
  writePersonaDraft,
  type parsePersonaCard,
  type PersonaDraft,
} from "./persona-store.js";

async function registerPenguinAgent(
  projectId: string, agentId: string, charName: string, runtime?: UseEmaRuntimeOptions,
) {
  const { baseUrl, token } = resolvePenguinServerConnection(runtime?.dataRoot);
  return fetch(
    `${baseUrl}/api/projects/${encodeURIComponent(projectId)}/agents`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ agentId, name: charName, defaultPlugins: false }),
      signal: AbortSignal.timeout(4000),
    },
  );
}

// The same project, normalized persona and original inputs identify one creation.
// Only publish after registration and sync. A replay reads the *current* persona.
export async function provisionPersona(
  body: PersonaDraft & { projectId?: string },
  cfg: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
  { card, host = runtime?.actors, pause, budget }: {
    card?: ReturnType<typeof parsePersonaCard>;
    host?: Parameters<typeof actorResult>[0];
    pause?: boolean;
    budget?: { limits: Partial<EmaBudgetPolicyConfig>; save(id: string): boolean };
  } = {},
): Promise<WorkbenchResponse> {
  const id = card?.id ?? newPersonaId(body);
  const agentId = toAgentId(id);
  // newPersonaId already checks the length and characters. Penguin also requires
  // a leading letter and excludes reserved device names on all platforms.
  if (!/^[a-z]/.test(agentId) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(agentId)) {
    throw new Error("角色 ID 必须以字母开头，且不能使用系统保留名。");
  }
  const projectId = assertSafeId(body.projectId?.trim() || "default_project", "projectId");
  if (
    path.basename(path.dirname(cfg.appDataDir)) === "projects" &&
    path.basename(cfg.appDataDir) !== projectId
  ) {
    throw new Error("当前 EMA 存档不属于这个 Penguin 项目。");
  }
  const name = sanitizeSingleLineText(card?.name ?? body.name ?? "", id);
  if (name.length > 100) throw new Error("角色名不能超过 100 个字符。");
  const key = createHash("sha256")
    .update(
      JSON.stringify(card ? ["card", projectId, id, card.cardId, card.importedFrom] : [
        projectId,
        id,
        body.name,
        body.owner,
        body.summary,
        body.tone,
        body.traits,
        body.greeting,
        body.templateId,
        body.avatarDataUrl,
      ]),
    )
    .digest("hex");
  // A pending retry must preserve the original consent. Once published,
  // a replay only inspects current status, even if these settings changed.
  const launch = pause || budget
    ? createHash("sha256").update(JSON.stringify([!!pause, budget?.limits])).digest("hex")
    : undefined;
  const root = cfg.personasDir;
  const live = path.join(root, id);
  // The hidden directory is not discoverable as a persona, even after a restart.
  const pending = pendingPersonaDir(root, agentId);
  const draft = path.join(pending, id);
  const marker = ".creation.json";
  function blocked(status: number, stage: string, error: string, upstreamStatus?: number) {
    return {
      status,
      body: {
        success: false,
        stage,
        id,
        agentId,
        retryable: status === 503,
        error,
        upstreamStatus,
      },
    };
  }
  async function published(syncResult: ReturnType<typeof compileAndSyncPersona>, replayed: boolean) {
    // Publication is durable. Only its first successful writer can enrol the
    // actor, and any explicit allowance must be saved before the clock starts.
    let funded = true;
    if (!replayed && budget) {
      try { funded = budget.save(id); } catch { funded = false; }
    }
    const actor = await actorResult(host, id, replayed ? undefined : { action: "create", enabled: funded && !pause });
    if (!funded) return { status: 503, body: { success: false, stage: "budget_not_saved", replayed, actor } };
    return {
      status: 200,
      body: {
        success: true,
        stage: "ready",
        replayed,
        actor,
        ...(card && { id, importedFrom: card.importedFrom }),
        persona: getPersona(id, root, cfg),
        syncResult,
      },
    };
  }
  const conflict = blocked(409, "conflict", "这个标识属于另一次创建或已有 Agent，请核对角色 ID。");
  // No live directory to lease yet. Keep the actor's place through enrolment.
  return inActorTurn(actorQueueKey(live), async () => {
    const ready = fs.existsSync(live);
    const hasCollision = () => listPersonaIds(root).some(existing => toAgentId(existing) === agentId);
    if (!ready && hasCollision()) return conflict;
    const file = path.join(ready ? live : draft, marker);
    const save = (value: object) => {
      fs.writeFileSync(file + ".tmp", JSON.stringify({ key, launch, ...value }), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    };
    if (ready || fs.existsSync(pending)) {
      if (!fs.existsSync(file)) return conflict;
      const receipt = JSON.parse(fs.readFileSync(file, "utf8"));
      if (receipt.key !== key || (!ready && receipt.launch !== launch)) return conflict;
      if (ready) {
        if (!receipt.syncResult) return conflict;
        return published(receipt.syncResult, true);
      }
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
        else writePersonaDraft(body, id, dir, root);
        fs.writeFileSync(path.join(dir, marker), JSON.stringify({ key, launch }), { mode: 0o600 });
        fs.renameSync(temp, pending);
      } catch (err) {
        fs.rmSync(temp, { recursive: true, force: true });
        throw err;
      }
    }
    const receipt = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!receipt.registered) {
      const unknown = blocked(
        409,
        "registration_unknown",
        "未收到匹配的创建回执。请先在 Penguin 核对 Agent，未发布角色。",
      );
      if (fs.existsSync(path.dirname(getAgentStateDir(id, cfg)))) return unknown;
      const res = await registerPenguinAgent(projectId, agentId, name, runtime).catch(() => null);
      // A name collision alone is never proof that the other agent is ours.
      if (res?.status === 409) return conflict;
      if (!res) return unknown;
      if (!res.ok) {
        const retryable = res.status >= 500 || [408, 429].includes(res.status);
        return blocked(
          retryable ? 503 : 424,
          "registration_pending",
          "角色草稿已保存，Penguin 未确认注册。请检查连接和权限后重试原请求。",
          res.status,
        );
      }
      const result = (await res.json().catch(() => null)) as {
        agent?: { agentId?: string };
      } | null;
      if (res.status !== 201 || result?.agent?.agentId !== agentId) return unknown;
      save({ registered: true });
    }
    if (hasCollision()) return conflict;
    let syncResult;
    try {
      syncResult = compileAndSyncPersona(id, pending, cfg);
      syncResult.personaAgentsMdPath = path.join(live, "AGENTS.md");
      save({ registered: true, syncResult, instance: randomUUID() });
      fs.renameSync(draft, live);
    } catch {
      return blocked(503, "sync_pending", "Penguin 已确认注册，角色同步未完成。请重试原请求。");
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
