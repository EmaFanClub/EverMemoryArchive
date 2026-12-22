import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { EmaGlobalConfig } from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  toAgentId,
  type UseEmaRuntimeOptions,
  type WorkbenchResponse,
} from "../shared.js";
import { enqueueCompanionTurn, registerPenguinAgent } from "./chat-session.js";
import {
  compileAndSyncPersona,
  getPersona,
  listPersonas,
  newPersonaId,
  pendingPersonaDir,
  sanitizeSingleLineText,
  writePersonaDraft,
  type PersonaDraft,
} from "./persona-store.js";

// The same project, normalized persona and original inputs identify one creation.
// Only publish after registration and sync. A replay reads the *current* persona.
export async function provisionPersona(
  body: PersonaDraft & { projectId?: string },
  cfg: EmaGlobalConfig,
  runtime?: UseEmaRuntimeOptions,
): Promise<WorkbenchResponse> {
  const id = newPersonaId(body);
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
  const name = sanitizeSingleLineText(body.name ?? "", id);
  if (name.length > 100) throw new Error("角色名不能超过 100 个字符。");
  const key = createHash("sha256")
    .update(
      JSON.stringify([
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
  function published(syncResult: ReturnType<typeof compileAndSyncPersona>, replayed: boolean) {
    return {
      status: 200,
      body: {
        success: true,
        stage: "ready",
        replayed,
        persona: getPersona(id, root, cfg),
        syncResult,
      },
    };
  }
  const conflict = blocked(409, "conflict", "这个标识属于另一次创建或已有 Agent，请核对角色 ID。");
  return enqueueCompanionTurn(agentId, async () => {
    const ready = fs.existsSync(live);
    const hasCollision = () => listPersonas(root).some((p) => toAgentId(p.id) === agentId);
    if (!ready && hasCollision()) return conflict;
    const file = path.join(ready ? live : draft, marker);
    const save = (value: object) => {
      fs.writeFileSync(file + ".tmp", JSON.stringify({ key, ...value }), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    };
    if (ready || fs.existsSync(pending)) {
      if (!fs.existsSync(file)) return conflict;
      const receipt = JSON.parse(fs.readFileSync(file, "utf8"));
      if (receipt.key !== key) return conflict;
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
        writePersonaDraft(body, id, dir, root);
        fs.writeFileSync(path.join(dir, marker), JSON.stringify({ key }), { mode: 0o600 });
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
