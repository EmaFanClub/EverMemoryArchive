import { SAFE_SEGMENT_RE } from "../shared.js";

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}

function change(action: string, id: unknown, text: string, accepted: (result: Fields) => boolean,
  partial?: (result: Fields) => string | undefined) {
  if (typeof id !== "string" || (id !== "" && !SAFE_SEGMENT_RE.test(id))) return;
  return {
    action, id,
    summary(status: number, body: unknown) {
      const result = fields(body);
      if ((status !== 200 && status !== 201) || result.ok === false || result.changed === false) return;
      if (result.error || result.success === false) return partial?.(result);
      return accepted(result) ? text : undefined;
    },
  };
}

// A Studio link is not proof of an edit. Only these writes have receipts;
// keep the returned description independent of free text and credentials.
export function classifyStudioChange(route: string, method: string, body: unknown, query: Record<string, string>) {
  if (method !== "POST" && !(method === "PUT" && route === "/budget")) return;
  const input = fields(body);
  const { action, revision, owner, displayName, connector, enabled, inherit, targetPersonaId, personaId } = input;
  const id = input.id || undefined;
  const personaSaved = (r: Fields) => r.success === true && fields(r.persona).id === id;
  const ok = (r: Fields) => r.ok === true && r.id === id;

  switch (route) {
    case "/persona/create":
      return change("create", "", "已创建伙伴", r => r.success === true && r.stage === "ready" &&
        r.replayed === false && typeof fields(r.persona).id === "string");
    case "/persona/import":
      return change("create", "", "已从伙伴卡创建伙伴", r => r.success === true && r.replayed === false && !!r.id && fields(r.persona).id === r.id);
    case "/persona/backup/restore":
      if (typeof targetPersonaId !== "string" || !SAFE_SEGMENT_RE.test(targetPersonaId)) return;
      return change("import", "", "已从备份导入伙伴", r => r.ok === true && r.personaId === targetPersonaId);
    case "/settings/voice":
      if (action === "link") return change("voice", "", "已连接语音服务", r => r.service === "linked");
      if (action === "unlink") return change("voice", "", "已断开语音服务", r => r.service === "missing");
      return;
    case "/persona/profile": {
      const expected = fields(input.expected);
      const name = typeof displayName === "string" && displayName !== expected.displayName;
      const label = typeof owner === "string" && owner !== expected.owner;
      if (!name && !label) return;
      return change("persona", id, name ? (label ? "已修改名字和称呼" : "已修改名字") : "已修改称呼", r => {
        const profile = fields(fields(r.persona).profile);
        return personaSaved(r) && (!label || profile.owner === owner) && (!name || profile.displayName === displayName);
      });
    }
    case "/persona/avatar":
      return change("persona", id, "已修改头像", r => r.success === true && r.id === id);
    case "/persona/origin-taste":
      if (input.confirm !== true || query.id !== id || typeof revision !== "number") return;
      return change("origin", id, "已更新出场设定", r => r.id === id && r.revision === revision + 1);
    case "/persona/memory":
      if (action === "workspace") return change("workspace", id, "已保存工作区设置",
        r => r.success === true && !!r.workspace);
      if (action === "add") return change("memory", id, "已添加笔记", personaSaved);
      if (action === "delete" && input.memoryId) return change("memory", id, "已删除笔记",
        r => personaSaved(r) && r.changed === true);
      if (action === "consolidate") return change("memory", id, "已摘录最近一条来信", personaSaved);
      return;
    case "/persona/archive/memory-edit":
      if (action !== "edit" && action !== "remove_from_index") return;
      return change("memory", id, action === "edit" ? "已修改记忆索引" : "已从记忆索引移除",
        r => r.ok === true && r.committed === true && r.personaId === id && r.action === action);
    case "/persona/archive/open-loop":
      if (action !== "resolve" && action !== "dismiss") return;
      return change("memory", id, action === "resolve" ? "已完成待办" : "已忽略待办",
        r => r.ok === true && r.alreadyTerminal === false && r.personaId === id && r.action === action);
    case "/world-config": {
      if (typeof connector !== "string" || !SAFE_SEGMENT_RE.test(connector)) return;
      if (action === "bind") {
        const target = personaId ?? "";
        return change("world", target, target ? "已保存默认伙伴设置" : "已清除默认伙伴设置",
          r => r.saved === true && r.boundPersona === target);
      }
      // Installation and configuration are project-wide, not owned by the open companion.
      if (action === "configure" && Object.keys(fields(input.config)).length)
        return change("world", "", "已保存世界配置", r => r.success === true,
          r => connector === "qqbot" && r.success === false && r.saved === true && r.probeOk === true && r.connected === false
            ? "QQ 配置已保存，网关未连接" : undefined);
      if (action !== "install" && action !== "uninstall") return;
      return change("world", "", action === "install" ? "已添加世界" : "已移除世界",
        r => r.success === true && Array.isArray(r.installed) && r.installed.includes(connector) === (action === "install"));
    }
    case "/budget":
      if (!Object.keys(fields(input.policy)).length) return;
      return change("budget", personaId || undefined, "已保存预算设置",
        r => r.ok === true && r.personaId === personaId && !!r.policy);
    case "/persona/model":
      return change("model", id, "已修改对话模型", r => ok(r) && r.changed === true);
    case "/persona/activity":
      if (input.confirm !== true || typeof enabled !== "boolean") return;
      return change("activity", id, enabled ? "已开启自主活动" : "已暂停自主活动",
        r => ok(r) && (enabled ? r.stage === "starting" || r.stage === "online" : r.stage === "paused"));
    case "/persona/tone":
      if (input.confirm !== true || (inherit !== true && typeof input.voice_id !== "string")) return;
      return change("tone", id, "已修改音色", r => ok(r) && r.stage === (inherit ? "inherited" : "selected"));
    case "/persona/chat":
      if (input.reset !== true && action !== "reset") return;
      return change("reset", id, "已重置会话", r => r.success === true && fields(r.chat).personaId === id);
  }
  return;
}
