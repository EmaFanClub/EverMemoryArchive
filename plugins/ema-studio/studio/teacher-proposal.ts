import { studioEditActions, type StudioEditAction, type StudioReceipt as Receipt } from "@prism-shadow/ema-workbench/companion.js";
import type { StudioEdit, StudioPropose, StudioProposal } from "../workbenches/ema/ui/view.js";
import { cancelReceipt, pinReceipt, readReceipts, type ReceiptKey, type ReceiptList } from "./changes.js";
import type { StudioAnchor } from "./panels.js";
import { CURRENT_PROJECT_ID, state } from "./state.js";
import { checkTeacherScope, type TeacherSession } from "./teacher-session.js";

export type AttachEdit = (action: StudioEditAction, id: string | undefined, anchor: StudioAnchor) => boolean;
type Field = "string" | "number" | "boolean" | string[];

// Only prefill controls in the same editors the user opens from the menu.
const editors: Record<StudioEditAction, [string, Record<string, Field>]> = {
  create: ["创建伙伴", { name: "string", partner_id: "string", owner: "string" }],
  import: ["导入伙伴", {}],
  voice: ["设置语音", {}],
  persona: ["资料与称呼", { display_name: "string", owner: "string" }],
  origin: ["出场设定", { seek: "string", skip: "string", facets: "string", skip_gags: "boolean" }],
  memory: ["记忆与待办", { title: "string", content: "string" }],
  world: ["世界连接", { world: ["qqbot", "bilibili", "web", "channel"] }],
  budget: ["预算与模型", {
    mode: ["allowance", "text_only", "ask_before_heavy"],
    daily_cny: "number", monthly_cny: "number", essential_daily_cny: "number", essential_monthly_cny: "number",
    max_watch_frames_per_day: "number", max_listen_clips_per_day: "number", max_listen_clip_seconds: "number",
    confirm_threshold_usd: "number", audio_model: "string", vision_model: "string",
  }],
  workspace: ["工作区", { mode: ["gallery", "repo"], path: "string" }],
  model: ["对话模型", { provider: "string", model: "string" }],
  activity: ["自主活动", { enabled: "boolean" }],
  tone: ["音色", { voice_id: "string", inherit: "boolean" }],
  reset: ["重置对话", {}],
};

function allowed(edit: StudioEdit): edit is StudioEdit & { action: StudioEditAction } {
  const { fields, persona } = edit;
  const action = studioEditActions.find(id => id === edit.action);
  if (!action) return false;
  const global = action === "create" || action === "import" || action === "voice";
  if (global ? persona !== undefined : !persona?.trim() || persona.trim() !== persona) return false;
  if (action === "tone" && fields.inherit && fields.voice_id !== undefined) return false;
  const rules = editors[action][1];
  return Object.entries(fields).every(([key, value]) => {
    const rule = rules[key];
    if (Array.isArray(rule)) return typeof value === "string" && rule.includes(value);
    return typeof value === rule && (rule !== "number" || Number.isFinite(value));
  });
}

function resolve(target: string) {
  if (!target) return;
  const exact = state.personas.find(p => p.id === target);
  if (exact) return exact;
  const matches = state.personas.filter(p => p.displayName?.includes(target) || p.name?.includes(target));
  return matches.length === 1 ? matches[0] : undefined;
}

export async function teacherProposals(session: TeacherSession, active: (turn: string) => boolean,
  current: (turn: string) => boolean, open: AttachEdit, recent?: (list: ReceiptList) => void): Promise<StudioPropose> {
  const { sessionId, userId } = session;
  const list = await readReceipts(sessionId, userId, !!recent);
  recent?.(list);
  const history = new Map(list.receipts.filter(r => r.turn).map(r => [r.turn, r]));
  const pending = new Map<string, Promise<Receipt>>();
  const stale = "伙伴或提议已变化，请让 Ema 重新提议。";

  return (turn, edit) => {
    if (!turn || !active(turn) || !allowed(edit)) return;
    const { action, persona: target = "", fields } = edit;
    const key = JSON.stringify([userId, CURRENT_PROJECT_ID, sessionId, turn]);
    const disabled = (label: string): StudioProposal => ({ key, label, disabled: true });
    const past = history.get(turn);
    if (past && (past.editAction !== action || past.target !== target)) return disabled(stale);
    if (past?.result) return { key, label: past.name, result: { ...past.result, name: past.name } };
    if (!past && !current(turn)) return disabled("这条历史提议未绑定，请让 Ema 重新提议。");
    const person = resolve(target);
    const id = person?.id ?? "";
    if (past && past.id !== id) return disabled(stale);
    if (target && !id) return disabled("还不能确定你说的是哪位伙伴，请告诉我完整名字。");
    const proposal: ReceiptKey = { sessionId, userId, turn, target, id, editAction: action };
    const label = (person ? (person.displayName || person.name || id) + " · " : "") + editors[action][0];
    return {
      key, label, auto: !past && current(turn),
      attach(slot, settled) {
        const controller = new AbortController();
        const { signal } = controller;
        function verify() {
          if (signal.aborted || !active(turn)) throw Error("会话已变化，请重新打开。");
          checkTeacherScope(session);
          if ((resolve(target)?.id ?? "") !== id) throw Error(stale);
        }
        function remember(row: Receipt) {
          if (row.turn !== turn || row.editAction !== action || row.target !== target ||
              (row.id !== id && (id || row.result?.state !== "saved")))
            throw Error(stale);
          history.set(turn, row);
          return row;
        }
        async function check() {
          verify();
          let record = history.get(turn);
          if (!record) {
            if (!current(turn)) throw Error(stale);
            const pin = pending.get(turn) ?? pinReceipt(proposal).finally(() => pending.delete(turn));
            pending.set(turn, pin);
            record = await pin;
          }
          remember(record);
          verify();
          if (record.result) {
            controller.abort();
            settled({ ...record.result, name: record.name });
            throw Error("这项提议已处理。");
          }
        }
        const opened = open(action, id || undefined, {
          slot, signal, fields, proposal, check,
          async cancel() {
            await check();
            const row = remember(await cancelReceipt(proposal));
            if (!row.result) throw Error("未能确认取消结果。");
            return { ...row.result, name: row.name };
          },
          settled(result, error) {
            const row = history.get(turn);
            if (result && row) {
              row.result = result;
              if (result.name) row.name = result.name;
            }
            if (!signal.aborted && active(turn)) settled(result, error);
          },
        });
        if (!opened) return;
        return () => controller.abort();
      },
    };
  };
}
