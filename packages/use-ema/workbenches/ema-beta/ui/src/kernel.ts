import { apiUrl, showToast, state, toErrorMessage } from "./state.js";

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
      }>;
    };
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
  if (!res.ok && !(data as any).receipt) {
    throw new Error((data as any).error || `HTTP ${res.status}`);
  }
  return data;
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

  if (!snap) {
    cards.innerHTML = `<div class="kernel-stat"><div class="kernel-stat-label">状态</div><div class="kernel-stat-val">请先创建或导入一位角色</div></div>`;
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

  transEl.innerHTML = snap.opportunity.allowedTransitions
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
    showToast(`加载轻世界失败：${toErrorMessage(err)}`);
  }
}

async function submitKernelIntent(actionId: string, targetLocationId?: string): Promise<void> {
  if (!state.currentId || !latestSnapshot) return;
  const activeGoal = latestSnapshot.goals.find((g) => g.status === "active");
  try {
    const res = await kernelFetch<{ receipt: unknown; snapshot: KernelSnapshotPayload["snapshot"] }>(
      "/kernel/intent",
      {
        method: "POST",
        body: JSON.stringify({
          id: state.currentId,
          actionId,
          targetLocationId,
          goalId: activeGoal?.goalId,
          idempotencyKey: `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          expectedFactToken: latestSnapshot.presence.factToken,
          expectedGeneration: latestSnapshot.presence.runtimeGeneration,
        }),
      },
    );
    const pre = document.getElementById("kernel-last-receipt");
    if (pre) {
      pre.style.display = "block";
      pre.textContent = JSON.stringify(res.receipt, null, 2);
    }
    if (res.snapshot) renderSnapshot(res.snapshot);
  } catch (err) {
    showToast(`提交动作失败：${toErrorMessage(err)}`);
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
    showToast(toErrorMessage(err));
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
    showToast(toErrorMessage(err));
  }
}

export function bindKernelControls(): void {
  document.getElementById("btn-kernel-refresh")?.addEventListener("click", () => {
    void loadKernelSnapshot();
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
      showToast(toErrorMessage(err));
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
      showToast(toErrorMessage(err));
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
      showToast(toErrorMessage(err));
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
      showToast(toErrorMessage(err));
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
      showToast(toErrorMessage(err));
    }
  });
}
