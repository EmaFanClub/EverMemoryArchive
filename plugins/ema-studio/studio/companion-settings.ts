import type { ActorStatus as Actor } from "@prism-shadow/ema-actor/host.js";
import { editFetch } from "./changes.js";
import { editScope, finishEdit } from "./panels.js";
import { CURRENT_MACHINE_ID, apiUrl, escapeHtml, fmtClock, inspecting, personaUrl, showError, showToast, state } from "./state.js";

const activity = { online: "正在运行", starting: "正在启动", paused: "已暂停", offline: "当前离线", unmanaged: "尚未启动" };
const reasons: Record<string, string> = {
  pricing_missing: "尚未配置模型价格", model_missing: "尚未配置模型", budget_limit: "预算不足",
  disconnected: "连接已断开", host_missing: "运行服务不可用", busy: "服务繁忙",
  storage: "无法访问存档", invalid_binding: "无法核实伙伴归属",
  setup: "配置不可用", stream: "回复中断", format: "回复格式异常", auth: "授权失败",
  quota: "额度不可用", rate: "请求受限", upstream: "上游异常", request: "请求未通过",
  timeout: "决策超时", connection: "连接失败", usage: "用量未确认", action: "行动失败", transport: "通信中断",
};
function reason(key?: string) {
  return key && Object.hasOwn(reasons, key) ? reasons[key] : "";
}
function describeActivity(actor: Actor) {
  if (!Object.hasOwn(activity, actor.state)) return "状态未知";
  const detail = reason(actor.reason);
  return activity[actor.state] + (detail ? " · " + detail : "");
}

function activityLabel(actor: Actor) {
  return "自主活动" + describeActivity(actor) + (actor.state === "paused" ? "，仍可聊天" : "");
}

let activityRead: { id: string; controller: AbortController } | undefined;
function cancelActivityRead() {
  activityRead?.controller.abort();
  activityRead = undefined;
}

export function stopActivityRead() {
  cancelActivityRead();
  // A remote desk never requests this local status, even for the same actor id.
  document.getElementById("room-open")?.removeAttribute("hidden");
}

function showActivityNotice(actor?: Actor) {
  const notice = document.getElementById("activity-notice")!;
  notice.hidden = actor?.state === "online" || actor?.state === "starting";
  if (!notice.hidden) notice.firstElementChild!.textContent = actor ? activityLabel(actor) : "自主活动状态暂不可用";
}

// One snapshot for the visible conversation and its optional routine inspector.
export async function loadActivitySummary() {
  const id = state.currentId;
  const notice = document.getElementById("activity-notice");
  if (CURRENT_MACHINE_ID || state.step !== "use" || !id || !notice || inspecting("companion-activity")) return;
  const meta = document.getElementById("activity-rhythm-meta")!;
  const grid = document.getElementById("activity-rhythm-grid")!;
  if (inspecting("step-routine")) {
    meta.textContent = "正在读取作息…";
    grid.replaceChildren();
  }
  if (activityRead?.id === id) return;
  cancelActivityRead();
  notice.hidden = true;
  const controller = new AbortController(), { signal } = controller;
  activityRead = { id, controller };
  try {
    const res = await fetch(apiUrl("world/activity/status?persona=" + encodeURIComponent(id)), { cache: "no-store", signal });
    if (!res.ok) throw Error();
    const { ok, personaId, status }: { ok: boolean; personaId: string; status?: Actor | { actor?: Actor } } = await res.json();
    if (signal.aborted) return;
    const actor = status && ("state" in status ? status : status.actor);
    if (ok !== true || personaId !== id || !actor || !Object.hasOwn(activity, actor.state)) throw Error();
    document.getElementById("room-open")?.toggleAttribute("hidden", actor.canVisit === false);
    showActivityNotice(actor);
    if (!inspecting("step-routine")) return;
    meta.textContent = activityLabel(actor);
    if (actor.state !== "online") return;
    const attention: Record<string, string> = {
      ready: "待命", deciding: "思考中", deferred: "稍后再看",
    };
    const rows = [
      ["当前活动", actor.activityLabel ?? "—"],
      ["注意力", attention[actor.attention ?? ""] ?? "—"],
      ["常规定时", fmtClock((actor.nextAt ?? 0) * 1000)],
    ];
    grid.innerHTML = rows.map(([label, value]) =>
      `<div class="activity-stat-box"><span class="activity-stat-label">${label}</span><span class="activity-stat-val">${escapeHtml(value)}</span></div>`
    ).join("");
  } catch {
    if (signal.aborted) return;
    showActivityNotice();
    if (inspecting("step-routine")) meta.textContent = "作息状态暂不可用";
  } finally {
    if (!signal.aborted) activityRead = undefined;
  }
}

export function finishCreation(signal: AbortSignal | undefined, data: { actor?: Actor; replayed?: boolean }) {
  const scope = editScope();
  if (!scope || scope.signal !== signal) return;
  const { actor, replayed } = data;
  if (actor && Object.hasOwn(activity, actor.state)) {
    const message = (replayed ? "伙伴已存在，未重复创建。" : "伙伴已创建，") + describeActivity(actor);
    if (actor.state === "offline" || actor.state === "unmanaged") {
      showError(message + "。请在伙伴的「查看 → 自主活动」中重试。");
    } else showToast(message + "。");
  }
  // Re-reading an existing partner does not settle another proposal.
  if (!replayed || !scope.anchor || scope.result) finishEdit(signal);
}

const publicId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9_. ()-]{0,127}$/.test(id) && !/^(sk[-_]|bearer )/i.test(id);

// Both panels use the same versioned read and explicit save. A proposal can
// suggest a direction, but never supply the revision or cause a write.
export function openCompanionSettings(action: "tone" | "activity", id: string, origin?: "inspector") {
  const scope = origin ? undefined : editScope();
  if (!origin && (scope?.action !== action || scope.persona !== id)) throw Error("请重新选择伙伴。");
  const controller = new AbortController(), { signal } = controller;
  const draft = scope?.anchor?.fields ?? {};
  const url = action === "tone" ? personaUrl(id, "/voice") : apiUrl("actors/" + encodeURIComponent(id) + "/activity");
  const form = document.querySelector<HTMLFormElement>("#companion-" + action)!;
  const current = form.querySelector<HTMLElement>("[data-current]")!;
  const status = form.querySelector<HTMLElement>("[role=status]")!;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const input = form.querySelector<HTMLInputElement>("[name=voice_id]");
  const inherit = form.querySelector<HTMLInputElement>("[name=inherit]");
  const hint = form.querySelector<HTMLElement>("[data-start-hint]");
  let revision = "", selected = "", canSelect = false, enabled = false;

  function updateTone() {
    if (!input || !inherit || !revision) return;
    const value = input.value.trim();
    inherit.disabled = !selected;
    input.disabled = inherit.checked || !canSelect;
    submit.disabled = inherit.checked ? !selected : !canSelect || !publicId(value) || selected === value;
    status.textContent = !canSelect && !inherit.checked ? "请管理员在 Penguin「设置 → 插件 → EMA 服务」配置 MiniMax。项目已单独配置时，请在原处检查。" :
      value && !inherit.checked && !publicId(value) ? "请填写公开音色 ID，不要填写密钥或链接。" : "";
  }

  function showActivity(actor: Actor, version: string) {
    if (!Object.hasOwn(activity, actor.state)) throw Error();
    revision = version;
    const retry = actor.state === "offline" && actor.reason !== "invalid_binding";
    if (origin) {
      // The management response supersedes the routine, not the room capability.
      cancelActivityRead();
      showActivityNotice(actor);
    }
    current.textContent = activityLabel(actor) + (retry
      ? "。自主活动已启用，未暂停。解决问题后可手动重试；Penguin 重启时也会自动重试。" : "");
    const running = actor.state === "online" || actor.state === "starting";
    enabled = typeof draft.enabled === "boolean" ? draft.enabled : !running;
    submit.textContent = !enabled ? "暂停" : retry ? "重试启动" : "启动";
    submit.disabled = enabled ? running : actor.state === "paused" || actor.state === "unmanaged";
    if (hint) hint.hidden = !enabled || submit.disabled;
    if (submit.disabled && !status.textContent) status.textContent = "当前无需执行此操作。";
  }

  async function load(notice = "") {
    revision = "";
    submit.disabled = true;
    if (input && inherit) input.disabled = inherit.disabled = true;
    if (hint) {
      hint.hidden = true;
      submit.textContent = "读取中…";
    }
    current.textContent = "";
    status.textContent = notice;
    let error = "暂时无法读取设置，请重试。";
    try {
      const res = await fetch(url, {
        cache: "no-store", mode: "same-origin", redirect: "error", signal,
      });
      const data = await res.json();
      if (signal.aborted) return;
      if (!res.ok || !data.ok || data.id !== id || data.stage !== "status" || typeof data.revision !== "string" || !data.revision) {
        if (res.status === 403) error = "请用 Penguin 管理员账号打开。";
        else if (data.stage === "unmanaged") error = "无法核实伙伴归属。";
        else error = reason(data.reason ?? data.stage) || error;
        throw Error();
      }
      if (input && inherit) {
        revision = data.revision;
        selected = data.selected ?? "";
        canSelect = data.canSelectVoice === true;
        current.textContent = "当前：" + (selected || "跟随默认音色") + (data.configured ? "" : "（语音暂不可用）");
        inherit.checked = draft.inherit === true && !!selected;
        input.value = typeof draft.voice_id === "string" && publicId(draft.voice_id) ? draft.voice_id : selected;
        submit.textContent = "确认保存音色";
        updateTone();
      } else showActivity(data, data.revision);
    } catch {
      if (signal.aborted) return;
      status.textContent = notice + error;
      submit.textContent = "重试";
      submit.disabled = false;
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (signal.aborted || submit.disabled) return;
    if (!revision) return load(); // Failed reads can only retry the read.
    const toggle = action === "activity";
    const change = toggle ? { enabled } : inherit?.checked ? { inherit: true } : { voice_id: input!.value.trim() };
    const expected = toggle ? enabled ? ["online", "starting"] : ["paused"] : [inherit?.checked ? "inherited" : "selected"];
    const body = JSON.stringify({ revision, confirm: true, ...change });
    revision = "";
    submit.disabled = true;
    if (input && inherit) input.disabled = inherit.disabled = true;
    status.textContent = "正在保存…";
    let notice = "未能确认更改，请核对当前状态。";
    try {
      const res = await editFetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" }, signal, body,
      }, origin);
      const data = await res.json();
      if (signal.aborted) return;
      if (res.ok && data.ok && data.id === id && expected.includes(data.stage)) {
        if (scope) return finishEdit(scope.signal);
        status.textContent = "";
        if (typeof data.revision === "string" && data.revision) return showActivity({ state: data.stage }, data.revision);
        return load();
      }
      if (data.stage === "stale" || data.stage === "unchanged") notice = "状态已变化，请重新核对。";
      else if (data.stage === "invalid_voice") notice = "音色 ID 无效，请重新打开并填写公开 ID。";
      else if (reason(data.reason)) notice = reason(data.reason) + "。";
    } catch { /* A lost reply permits a read, never an automatic resend. */ }
    if (signal.aborted) return;
    if (toggle) return load(notice);
    status.textContent = notice;
  }

  form.reset();
  form.addEventListener("submit", save, { signal });
  form.addEventListener("input", updateTone, { signal });
  form.addEventListener("change", updateTone, { signal });
  submit.addEventListener("click", event => { if (event.detail > 1) event.preventDefault(); }, { signal });
  void load();
  return () => {
    controller.abort();
    form.reset();
  };
}
