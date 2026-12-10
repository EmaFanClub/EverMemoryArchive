import { apiUrl, showError, showToast, state, toErrorMessage } from "./state.js";

interface KernelWorldObject {
  objectId: string;
  placeId: string;
  name: string;
  description: string;
  stateText: string;
  interactionCount: number;
  lastInteractedBy?: string;
  lastInteractedAt?: number;
}

interface KernelCommitReceipt {
  accepted?: boolean;
  reasonCode?: string;
  actionId?: string;
  [key: string]: unknown;
}

interface KernelSnapshotPayload {
  ok: boolean;
  personaId: string | null;
  snapshot: {
    presence: {
      personaId: string;
      currentLocationId: string;
      posture: string;
      factToken: string;
      authorityEpoch: number;
      runtimeGeneration: number;
      enabled: boolean;
    };
    opportunity: {
      currentLocation: { placeId: string; name: string; description: string };
      allowedTransitions: Array<{
        actionId: string;
        kind: string;
        label: string;
        targetLocationId?: string;
        targetObjectId?: string;
      }>;
    };
    objects?: KernelWorldObject[];
    goals: Array<{
      goalId: string;
      title: string;
      status: string;
      progressCount: number;
      targetCount: number;
    }>;
    proposals: Array<{
      proposalId: string;
      title: string;
      suggestedActionId: string;
      status: string;
      rescheduledNote?: string;
    }>;
    recentEvents: Array<{
      eventId: string;
      summary: string;
      factToken: string;
      locationId: string;
    }>;
    episodes: Array<{
      episodeId: string;
      dayDate: string;
      title: string;
      summary: string;
      surfaces: string[];
    }>;
    guardSummary: {
      totalRecords: number;
      completed: number;
      deliveryUnknown: number;
      leased: number;
      needsAttentionActivities: number;
    };
  } | null;
}

let latestSnapshot: KernelSnapshotPayload["snapshot"] = null;

function esc(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function kernelFetch<T>(subPath: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(subPath), {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok && !(data as { receipt?: unknown }).receipt) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function setCycleOutput(opts: {
  text: string;
  statusText: string;
  tone?: "idle" | "ok" | "err";
}): void {
  const wrap = document.getElementById("kernel-cycle-wrap") as HTMLDetailsElement | null;
  const outputEl = document.getElementById("kernel-cycle-output");
  const statusEl = document.getElementById("kernel-cycle-status");
  if (wrap) {
    wrap.style.display = "block";
    wrap.open = true;
  }
  if (outputEl) {
    outputEl.textContent = opts.text;
  }
  if (statusEl) {
    statusEl.textContent = opts.statusText;
    statusEl.classList.remove("is-ok", "is-err");
    if (opts.tone === "ok") statusEl.classList.add("is-ok");
    if (opts.tone === "err") statusEl.classList.add("is-err");
  }
}

function renderObjects(snap: KernelSnapshotPayload["snapshot"]): void {
  const listEl = document.getElementById("kernel-objects-list");
  const countEl = document.getElementById("kernel-objects-count");
  const placeMetaEl = document.getElementById("kernel-objects-place-meta");
  const evolveBtn = document.getElementById("btn-kernel-evolve") as HTMLButtonElement | null;
  const evolveInput = document.getElementById("kernel-evolve-note") as HTMLInputElement | null;

  if (!listEl) return;

  if (!snap) {
    listEl.innerHTML = `<div class="kernel-empty-state">请先创建或导入一位角色，再查看当前地点的可交互事物。</div>`;
    if (countEl) countEl.textContent = "0 项事物";
    if (placeMetaEl) placeMetaEl.textContent = "";
    if (evolveBtn) evolveBtn.disabled = true;
    if (evolveInput) evolveInput.disabled = true;
    return;
  }

  if (evolveBtn) evolveBtn.disabled = false;
  if (evolveInput) evolveInput.disabled = false;

  const loc = snap.opportunity.currentLocation;
  if (placeMetaEl) {
    placeMetaEl.textContent = `${loc.name} · ${loc.description}`;
  }

  const objects = Array.isArray(snap.objects) ? snap.objects : [];
  if (countEl) {
    countEl.textContent = `${objects.length} 项事物`;
  }

  if (objects.length === 0) {
    listEl.innerHTML = `<div class="kernel-empty-state">当前地点暂无可交互事物（可在下方输入对角落的布置或演变想法）。</div>`;
    return;
  }

  listEl.innerHTML = objects
    .map(
      (obj) => `
      <div class="kernel-object-item" data-object-id="${esc(obj.objectId)}">
        <div>
          <div class="kernel-object-top">
            <span class="kernel-object-name">${esc(obj.name)}</span>
            <span class="kernel-object-count">互动 ${obj.interactionCount} 次</span>
          </div>
          <div class="kernel-object-desc">${esc(obj.description)}</div>
          <div class="kernel-object-state">状态：${esc(obj.stateText)}</div>
        </div>
        <div class="kernel-object-actions">
          <input
            type="text"
            class="field-input field-input-sm kernel-object-note"
            data-object-note="${esc(obj.objectId)}"
            aria-label="${esc(obj.name)} 互动附言"
            maxlength="120"
            placeholder="附言（可选，直接点互动使用默认）"
          />
          <button
            class="btn btn-secondary btn-sm"
            type="button"
            data-object-interact="${esc(obj.objectId)}"
          >互动</button>
        </div>
      </div>`,
    )
    .join("");

  listEl.querySelectorAll<HTMLInputElement>("[data-object-note]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        if (e.isComposing || e.keyCode === 229) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const objectId = input.getAttribute("data-object-note") || "";
        const btn = listEl.querySelector<HTMLButtonElement>(
          `[data-object-interact="${CSS.escape(objectId)}"]`,
        );
        btn?.click();
      }
    });
  });

  listEl.querySelectorAll<HTMLButtonElement>("[data-object-interact]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const objectId = btn.getAttribute("data-object-interact") || "";
      if (!objectId) return;
      const noteInput = listEl.querySelector<HTMLInputElement>(
        `[data-object-note="${CSS.escape(objectId)}"]`,
      );
      const note = noteInput?.value.trim() || undefined;
      btn.disabled = true;
      const prevLabel = btn.textContent;
      btn.textContent = "互动中...";
      try {
        const accepted = await submitKernelIntent(`interact:${objectId}`, undefined, note);
        if (accepted && noteInput) {
          noteInput.value = "";
        }
      } finally {
        btn.disabled = false;
        btn.textContent = prevLabel || "互动";
      }
    });
  });
}

function renderSnapshot(snap: KernelSnapshotPayload["snapshot"]): void {
  latestSnapshot = snap;
  const cards = document.getElementById("kernel-presence-cards");
  const tokenEl = document.getElementById("kernel-fact-token");
  const transEl = document.getElementById("kernel-transitions");
  const goalsEl = document.getElementById("kernel-goals-list");
  const propsEl = document.getElementById("kernel-proposals-list");
  const epsEl = document.getElementById("kernel-episodes-list");
  const evtsEl = document.getElementById("kernel-events-list");
  const guardEl = document.getElementById("kernel-guard-summary");

  if (!cards || !tokenEl || !transEl || !goalsEl || !propsEl || !epsEl || !evtsEl || !guardEl) {
    return;
  }

  renderObjects(snap);

  if (!snap) {
    cards.innerHTML = `<div class="kernel-stat"><div class="kernel-stat-label">状态</div><div class="kernel-stat-val">请先创建或导入一位角色</div></div>`;
    tokenEl.textContent = "factToken: -";
    transEl.innerHTML = "";
    goalsEl.innerHTML = "";
    propsEl.innerHTML = "";
    epsEl.innerHTML = "";
    evtsEl.innerHTML = "";
    guardEl.textContent = "";
    return;
  }

  const p = snap.presence;
  const loc = snap.opportunity.currentLocation;
  cards.innerHTML = [
    ["当前位置", `${esc(loc.name)} (${esc(loc.placeId)})`],
    ["状态 / 姿态", `${p.enabled ? "已启用" : "已禁用(保护)"} · ${esc(p.posture)}`],
    ["Authority / Gen", `epoch=${p.authorityEpoch} · gen=${p.runtimeGeneration}`],
    ["位置说明", esc(loc.description)],
  ]
    .map(
      ([label, val]) =>
        `<div class="kernel-stat"><div class="kernel-stat-label">${label}</div><div class="kernel-stat-val">${val}</div></div>`,
    )
    .join("");

  tokenEl.textContent = `factToken: ${p.factToken}`;

  const directTransitions = snap.opportunity.allowedTransitions.filter(
    (t) => t.kind !== "interact" && t.kind !== "evolve",
  );
  transEl.innerHTML = directTransitions
    .map(
      (t) =>
        `<button class="btn btn-secondary btn-sm" type="button" data-kernel-action="${esc(t.actionId)}" data-kernel-target="${esc(t.targetLocationId || "")}">${esc(t.label)}</button>`,
    )
    .join("");

  transEl.querySelectorAll<HTMLButtonElement>("[data-kernel-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const actionId = btn.getAttribute("data-kernel-action") || "";
      const targetLocationId = btn.getAttribute("data-kernel-target") || undefined;
      void submitKernelIntent(actionId, targetLocationId);
    });
  });

  goalsEl.innerHTML = snap.goals.length
    ? snap.goals
        .map(
          (g) => `
      <div class="kernel-row">
        <div>
          <strong>${esc(g.title)}</strong>
          <span class="meta-label"> [${esc(g.status)} · ${g.progressCount}/${g.targetCount}]</span>
        </div>
        <div class="kernel-actions-row">
          ${
            g.status === "active"
              ? `<button class="btn btn-ghost btn-sm" type="button" data-goal-status="paused" data-goal-id="${esc(g.goalId)}">暂停</button>`
              : g.status === "paused"
                ? `<button class="btn btn-ghost btn-sm" type="button" data-goal-status="active" data-goal-id="${esc(g.goalId)}">恢复</button>`
                : ""
          }
        </div>
      </div>`,
        )
        .join("")
    : `<div class="meta-label">暂无目标（目标进度仅随已提交事件推进）</div>`;

  goalsEl.querySelectorAll<HTMLButtonElement>("[data-goal-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const goalId = btn.getAttribute("data-goal-id") || "";
      const status = btn.getAttribute("data-goal-status") || "";
      void updateGoalStatus(goalId, status);
    });
  });

  propsEl.innerHTML = snap.proposals.length
    ? snap.proposals
        .map(
          (pr) => `
      <div class="kernel-row">
        <div>
          <strong>${esc(pr.title)}</strong>
          <span class="meta-label"> [${esc(pr.status)}${pr.rescheduledNote ? ` · ${esc(pr.rescheduledNote)}` : ""}]</span>
        </div>
        ${
          pr.status === "pending" || pr.status === "rescheduled"
            ? `<div class="kernel-actions-row">
                <button class="btn btn-primary btn-sm" type="button" data-prop-dec="accept" data-prop-id="${esc(pr.proposalId)}">接受</button>
                <button class="btn btn-ghost btn-sm" type="button" data-prop-dec="reschedule" data-prop-id="${esc(pr.proposalId)}">改期</button>
                <button class="btn btn-ghost btn-sm" type="button" data-prop-dec="reject" data-prop-id="${esc(pr.proposalId)}">拒绝</button>
              </div>`
            : ""
        }
      </div>`,
        )
        .join("")
    : `<div class="meta-label">暂无提案（未接受的提案不会生成活动）</div>`;

  propsEl.querySelectorAll<HTMLButtonElement>("[data-prop-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const proposalId = btn.getAttribute("data-prop-id") || "";
      const decision = btn.getAttribute("data-prop-dec") as "accept" | "reject" | "reschedule";
      void respondProposal(proposalId, decision);
    });
  });

  epsEl.innerHTML = snap.episodes.length
    ? snap.episodes
        .map(
          (ep) =>
            `<div class="kernel-row"><div><strong>[${esc(ep.dayDate)}] ${esc(ep.title)}</strong><div class="meta-label">${esc(ep.summary)} · 覆盖 ${esc(ep.surfaces.join("/"))}</div></div></div>`,
        )
        .join("")
    : `<div class="meta-label">暂无共享经历</div>`;

  guardEl.textContent = `ExecutionGuard: total=${snap.guardSummary.totalRecords}, completed=${snap.guardSummary.completed}, delivery_unknown=${snap.guardSummary.deliveryUnknown}, needs_attention=${snap.guardSummary.needsAttentionActivities}`;

  evtsEl.innerHTML = snap.recentEvents.length
    ? snap.recentEvents
        .map(
          (ev) =>
            `<div class="kernel-row"><span>${esc(ev.summary)}</span><span class="meta-label">${esc(ev.factToken)}</span></div>`,
        )
        .join("")
    : `<div class="meta-label">暂无已提交事件</div>`;
}

export async function loadKernelSnapshot(): Promise<void> {
  const pid = state.currentId;
  const query = pid ? `?id=${encodeURIComponent(pid)}` : "";
  try {
    const payload = await kernelFetch<KernelSnapshotPayload>(`/kernel/snapshot${query}`);
    renderSnapshot(payload.snapshot);
  } catch (err) {
    showError(`加载轻世界失败：${toErrorMessage(err)}`);
  }
}

async function submitKernelIntent(
  actionId: string,
  targetLocationId?: string,
  note?: string,
): Promise<boolean> {
  if (!state.currentId || !latestSnapshot) {
    showError("请先创建或选择一位角色");
    return false;
  }
  const activeGoal = latestSnapshot.goals.find((g) => g.status === "active");
  try {
    const res = await kernelFetch<{
      receipt: KernelCommitReceipt;
      snapshot: KernelSnapshotPayload["snapshot"];
    }>("/kernel/intent", {
      method: "POST",
      body: JSON.stringify({
        id: state.currentId,
        actionId,
        targetLocationId,
        goalId: activeGoal?.goalId,
        ...(note?.trim() ? { note: note.trim() } : {}),
        idempotencyKey: `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        expectedFactToken: latestSnapshot.presence.factToken,
        expectedGeneration: latestSnapshot.presence.runtimeGeneration,
      }),
    });
    const pre = document.getElementById("kernel-last-receipt");
    if (pre) {
      pre.style.display = "block";
      pre.textContent = JSON.stringify(res.receipt, null, 2);
    }
    if (res.snapshot) renderSnapshot(res.snapshot);
    if (res.receipt?.accepted === false) {
      showError(`动作未提交：${res.receipt.reasonCode || "REJECTED"}`);
      return false;
    }
    if (actionId.startsWith("interact:")) {
      showToast("已完成事物互动并记录世界变化");
    } else if (actionId.startsWith("evolve:")) {
      showToast("已更新当前角落状态");
    }
    return true;
  } catch (err) {
    showError(`提交动作失败：${toErrorMessage(err)}`);
    return false;
  }
}

async function updateGoalStatus(goalId: string, status: string): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/goals/status", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, goalId, status }),
    });
    renderSnapshot(res.snapshot);
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

async function respondProposal(proposalId: string, decision: "accept" | "reject" | "reschedule"): Promise<void> {
  if (!state.currentId) return;
  try {
    const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/proposals/respond", {
      method: "POST",
      body: JSON.stringify({ id: state.currentId, proposalId, decision }),
    });
    renderSnapshot(res.snapshot);
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export function bindKernelControls(): void {
  document.getElementById("btn-kernel-refresh")?.addEventListener("click", () => {
    void loadKernelSnapshot();
  });

  document.getElementById("btn-kernel-auto-cycle")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const prevText = btn.textContent || "自主行动一轮";
    btn.disabled = true;
    btn.textContent = "自主行动中...";
    setCycleOutput({
      text: "正在执行自主行动一轮，请稍候...",
      statusText: "执行中",
      tone: "idle",
    });
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        skipped?: boolean;
        reason?: string;
        snapshot?: KernelSnapshotPayload["snapshot"];
        [key: string]: unknown;
      }>("/kernel/autonomous-cycle", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId }),
      });
      if (res.snapshot) {
        renderSnapshot(res.snapshot);
      }
      await loadKernelSnapshot();
      const statusText =
        res.skipped ? "已跳过" : res.ok === false ? "未提交" : "自主行动完成";
      setCycleOutput({
        text: JSON.stringify(res, null, 2),
        statusText,
        tone: res.ok === false ? "err" : "ok",
      });
      showToast(statusText);
    } catch (err) {
      const msg = toErrorMessage(err);
      setCycleOutput({
        text: `自主行动失败：${msg}`,
        statusText: "失败",
        tone: "err",
      });
      showError(`自主行动失败：${msg}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-kernel-proactive-qq")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (!state.currentId) {
      showError("请先创建或选择一位角色");
      return;
    }
    const prevText = btn.textContent || "主动 QQ 分享今日";
    btn.disabled = true;
    btn.textContent = "分享投递中...";
    setCycleOutput({
      text: "正在汇总今日世界经历并投递 QQ 主动分享...",
      statusText: "投递中",
      tone: "idle",
    });
    try {
      const res = await kernelFetch<{
        ok?: boolean;
        delivered?: boolean;
        skipped?: boolean;
        reason?: string;
        snapshot?: KernelSnapshotPayload["snapshot"];
        [key: string]: unknown;
      }>("/kernel/proactive-share", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId }),
      });
      if (res.snapshot) {
        renderSnapshot(res.snapshot);
      }
      const isSkipped =
        res.status === "no_candidate" ||
        res.status === "no_channel" ||
        res.status === "abstained" ||
        res.delivered === false ||
        res.skipped === true;
      const isDelivered = res.status === "delivered" || (res.ok !== false && !isSkipped);
      const statusText = isDelivered ? "已发送 QQ 分享" : isSkipped ? "已跳过 / 未发送" : "投递失败";
      setCycleOutput({
        text: JSON.stringify(res, null, 2),
        statusText,
        tone: isDelivered ? "ok" : isSkipped ? "idle" : "err",
      });
      await loadKernelSnapshot();
      showToast(statusText);
    } catch (err) {
      const msg = toErrorMessage(err);
      setCycleOutput({
        text: `主动 QQ 分享失败：${msg}`,
        statusText: "失败",
        tone: "err",
      });
      showError(`主动 QQ 分享失败：${msg}`);
    } finally {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  });

  document.getElementById("btn-kernel-toggle-enabled")?.addEventListener("click", async () => {
    if (!state.currentId || !latestSnapshot) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/actor-enabled", {
        method: "POST",
        body: JSON.stringify({ id: state.currentId, enabled: !latestSnapshot.presence.enabled }),
      });
      renderSnapshot(res.snapshot);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  const evolveNoteEl = document.getElementById("kernel-evolve-note") as HTMLInputElement | null;
  evolveNoteEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) {
      e.preventDefault();
    }
  });

  document.getElementById("kernel-evolve-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId || !latestSnapshot) {
      showError("请先创建或选择一位角色");
      return;
    }
    const note = evolveNoteEl?.value.trim() || "";
    if (!note) {
      evolveNoteEl?.focus();
      return;
    }
    const submitBtn = document.getElementById("btn-kernel-evolve") as HTMLButtonElement | null;
    const placeId = latestSnapshot.opportunity.currentLocation.placeId;
    if (submitBtn) submitBtn.disabled = true;
    try {
      const accepted = await submitKernelIntent(`evolve:${placeId}`, undefined, note);
      if (accepted && evolveNoteEl) {
        evolveNoteEl.value = "";
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  document.getElementById("kernel-goal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId) return;
    const titleEl = document.getElementById("kernel-goal-title") as HTMLInputElement | null;
    const targetEl = document.getElementById("kernel-goal-target") as HTMLInputElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/goals", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          title,
          targetCount: Number(targetEl?.value || 3),
        }),
      });
      if (titleEl) titleEl.value = "";
      renderSnapshot(res.snapshot);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("kernel-proposal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentId) return;
    const titleEl = document.getElementById("kernel-proposal-title") as HTMLInputElement | null;
    const actEl = document.getElementById("kernel-proposal-action") as HTMLSelectElement | null;
    const title = titleEl?.value.trim() || "";
    if (!title) return;
    try {
      const res = await kernelFetch<{ snapshot: KernelSnapshotPayload["snapshot"] }>("/kernel/proposals", {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          title,
          suggestedActionId: actEl?.value || "action:read_book",
        }),
      });
      if (titleEl) titleEl.value = "";
      renderSnapshot(res.snapshot);
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("btn-kernel-import-preview")?.addEventListener("click", async () => {
    const pathEl = document.getElementById("kernel-snapshot-path") as HTMLInputElement | null;
    const out = document.getElementById("kernel-import-output");
    if (!pathEl?.value.trim()) return;
    try {
      const res = await kernelFetch<unknown>("/kernel/import-legacy-preview", {
        method: "POST",
        body: JSON.stringify({ snapshotPath: pathEl.value.trim(), actorId: 1 }),
      });
      if (out) {
        out.style.display = "block";
        out.textContent = JSON.stringify(res, null, 2);
      }
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });

  document.getElementById("kernel-import-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pathEl = document.getElementById("kernel-snapshot-path") as HTMLInputElement | null;
    const out = document.getElementById("kernel-import-output");
    if (!pathEl?.value.trim()) return;
    try {
      const res = await kernelFetch<unknown>("/kernel/import-legacy-apply", {
        method: "POST",
        body: JSON.stringify({ snapshotPath: pathEl.value.trim(), actorId: 1 }),
      });
      if (out) {
        out.style.display = "block";
        out.textContent = JSON.stringify(res, null, 2);
      }
      showToast("已从只读快照导入副本角色");
    } catch (err) {
      showError(toErrorMessage(err));
    }
  });
}
