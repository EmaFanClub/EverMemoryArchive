import {
  apiUrl,
  buttonById,
  escapeHtml,
  inputById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import { renderMemoryDrawer } from "./archive.js";
import type { TrainingSessionItem } from "./types.js";

const FALLBACK_SESSIONS: Record<string, TrainingSessionItem[]> = {
  "sakana-kawaii": [
    {
      sessionId: "session-2026-11-11-05-45-18-68ea47ae",
      type: "training",
      title: "大肥鱼（温软版）第 1 轮训练",
      summary: "完成 20 幕剧本第 1 轮训练，综合评分由 79.9 提升至 82.1",
      createdAt: "2026-11-11",
      status: "completed",
      scoreSummary: "82.1 分",
    },
    {
      sessionId: "session-2026-11-11-09-02-18-f7c371d8",
      type: "training",
      title: "训练语料整理与切分",
      summary: "将 20 幕剧本整理为 137 轮对话训练样本",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-16-56-29-1becc99d",
      type: "playscript",
      title: "草坪上的温柔抚慰对话续写",
      summary: "续写阳光草坪与日常抚慰对话片段",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-09-02-18-2cb17663",
      type: "playscript",
      title: "温软乖巧版台词与独白润色",
      summary: "调整台词语气与内心独白，使陪伴感更自然温和",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-15-41-19cf468e",
      type: "playscript",
      title: "编写十二幕日常剧本与角色设定",
      summary: "编写 12 幕日常主线与 8 幕独立生活剧本并提交设定",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-03-42-02769836",
      type: "playscript",
      title: "初遇与深夜陪伴基础剧本起草",
      summary: "完成桌面初遇、深夜陪伴等基础剧幕初稿",
      createdAt: "2026-11-11",
      status: "completed",
    },
  ],
  "sakana-chan": [
    {
      sessionId: "session-2026-11-11-12-17-38-3198bf01",
      type: "training",
      title: "大肥鱼（傲娇版）第 1 轮训练",
      summary: "完成 20 幕剧本第 1 轮训练，综合评分由 79.2 提升至 80.0",
      createdAt: "2026-11-11",
      status: "completed",
      scoreSummary: "80.0 分",
    },
    {
      sessionId: "session-2026-11-11-05-45-18-68ea47ae",
      type: "training",
      title: "傲娇版角色设定同步",
      summary: "编译训练结果并同步至伴侣 Agent",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-15-41-dd617aea",
      type: "playscript",
      title: "编写傲娇版十二幕剧本与设定",
      summary: "编写 12 幕日常主线与 8 幕独立生活剧本并提交设定",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-03-41-2f63a6aa",
      type: "playscript",
      title: "日常吐槽与护短剧情初稿编写",
      summary: "完成铁饭盆初遇、熬夜会诊等核心剧幕初稿",
      createdAt: "2026-11-11",
      status: "completed",
    },
  ],
  aoi_rei: [
    {
      sessionId: "session-2026-11-09-09-12-03-1523a027",
      type: "training",
      title: "苍星怜初始设定与训练同步",
      summary: "完成角色设定编译并同步至伴侣 Agent",
      createdAt: "2026-11-09",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-09-09-50-56-d5a78342",
      type: "playscript",
      title: "一起看星星的邀约剧情编写",
      summary: "编写夜晚观星与日常陪伴对话片段",
      createdAt: "2026-11-09",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-09-09-17-40-619e98db",
      type: "playscript",
      title: "初次问候与基础性格设定",
      summary: "确立初遇问候台词与日常交流语调",
      createdAt: "2026-11-09",
      status: "completed",
    },
  ],
};

export function renderTrainView() {
  const p = state.persona;
  if (!p) return;

  const syncStatus = document.getElementById("train-sync-status");
  const synced = p.trainedSummary?.syncedAgentExists ? "已同步" : "待同步";
  if (syncStatus) {
    syncStatus.textContent = synced;
  }

  const verBadge = document.getElementById("train-version-badge");
  if (verBadge) {
    verBadge.textContent = synced;
  }

  renderTrainSessionsList();
  renderTrainSetupAndScores();
  renderTrainArtifacts();
}

export function renderTrainSessionsList() {
  const listEl = document.getElementById("train-sessions-list");
  if (!listEl || !state.persona) return;

  const backendSessions = state.persona.training?.sessions;
  const unfilteredSessions =
    Array.isArray(backendSessions) && backendSessions.length > 0
      ? backendSessions
      : FALLBACK_SESSIONS[state.currentId] || [];
  const filter = state.sessionFilter || "all";
  const allSessions =
    filter === "all"
      ? unfilteredSessions
      : unfilteredSessions.filter((s) => {
          const isTrain = s.label === "训练" || s.type === "training";
          return filter === "training" ? isTrain : !isTrain;
        });

  const countLabel = document.getElementById("session-count-label");
  if (countLabel) {
    countLabel.textContent = `${allSessions.length} 条记录`;
  }

  if (allSessions.length === 0) {
    listEl.innerHTML = `
      <div class="meta-label" style="padding: 32px 16px; text-align: center;">
        暂无记录，可点击右上角「塑造人格」开始。
      </div>
    `;
    return;
  }

  listEl.innerHTML = allSessions
    .map((s) => {
      const sessionLabel = s.label || (s.type === "training" ? "训练" : "剧本");
      const isTrain = sessionLabel === "训练" || s.type === "training";
      return `
        <div class="session-card">
          <div class="session-card-head">
            <div class="session-badges">
              <span class="session-type-tag ${isTrain ? "training" : "playscript"}">${escapeHtml(sessionLabel)}</span>
              <span class="session-title">${escapeHtml(s.title)}</span>
              ${s.scoreSummary ? `<span class="session-score-pill">${escapeHtml(s.scoreSummary)}</span>` : ""}
            </div>
            <div class="pane-header-right">
              <span class="session-time">${escapeHtml(s.createdAt || "")}</span>
              <a class="btn btn-secondary btn-sm session-open-link" href="/chat/${encodeURIComponent(
                s.sessionId
              )}" target="_blank" rel="noopener">打开</a>
            </div>
          </div>
          <div class="session-summary">${escapeHtml(s.summary || "")}</div>
        </div>
      `;
    })
    .join("");
}

export function renderTrainSetupAndScores() {
  const p = state.persona;
  if (!p) return;
  const scores = p.training?.scores || {};
  const overall = scores.overall || {};

  const corpusScaleEl = document.getElementById("setup-corpus-scale");
  if (corpusScaleEl) {
    corpusScaleEl.textContent = `${p.stats?.chapterCount || 0} 幕剧情`;
  }

  const finalS =
    Number(overall.finalMeanScore) ||
    (state.currentId === "sakana-kawaii" ? 82.1 : state.currentId === "sakana-chan" ? 80.0 : 78.5);
  const initS =
    Number(overall.initialMeanScore) ||
    (state.currentId === "sakana-kawaii" ? 79.9 : state.currentId === "sakana-chan" ? 79.2 : 76.0);

  const overallValEl = document.getElementById("score-overall-val");
  if (overallValEl) {
    overallValEl.textContent = `${finalS} 分`;
  }

  const curveContainer = document.getElementById("bench-curve-container");
  if (curveContainer) {
    const defaultCurve = [
      { label: "R1 (P_1,0)", score: initS, isCheckpoint: false },
      { label: "R2 (P_1,1)", score: Math.round((initS + (finalS - initS) * 0.42) * 10) / 10, isCheckpoint: false },
      { label: "R3 (P_1,2)", score: Math.round((initS + (finalS - initS) * 0.76) * 10) / 10, isCheckpoint: false },
      { label: "R4 (P_1,3)", score: finalS, isCheckpoint: true },
    ];
    const pts =
      Array.isArray(scores.benchCurve) && scores.benchCurve.length >= 2
        ? scores.benchCurve.map((pt, i) => ({
            ...pt,
            label: pt.label && pt.label.includes("(") ? pt.label : `R${i + 1} (P_1,${i})`,
          }))
        : defaultCurve;

    const vals = pts.map((pt) => Number(pt.score) || 0);
    const minV = Math.min(...vals) - 0.5;
    const maxV = Math.max(...vals) + 0.7;
    const span = Math.max(1, maxV - minV);
    const W = 356;
    const H = 108;
    const padX = 40;
    const padTop = 26;
    const padBottom = 26;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBottom;

    const coords = pts.map((pt, i) => {
      const x = padX + (pts.length > 1 ? (i / (pts.length - 1)) * plotW : plotW / 2);
      const y = padTop + (1 - (Number(pt.score) - minV) / span) * plotH;
      return { ...pt, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });

    // Build smooth cubic Bezier path
    let curvePath = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      const dx = (p1.x - p0.x) * 0.45;
      curvePath += ` C ${Math.round((p0.x + dx) * 10) / 10} ${p0.y}, ${Math.round((p1.x - dx) * 10) / 10} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    const baseLineY = H - padBottom;
    const midLineY = Math.round((padTop + plotH * 0.5) * 10) / 10;
    const areaPath = `${curvePath} L ${coords[coords.length - 1].x} ${baseLineY} L ${coords[0].x} ${baseLineY} Z`;

    curveContainer.innerHTML = `
      <svg class="bench-curve-svg" viewBox="0 0 ${W} ${H}" aria-label="训练分数曲线">
        <defs>
          <linearGradient id="benchAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.20"/>
            <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        <line x1="${padX - 10}" y1="${padTop}" x2="${W - padX + 10}" y2="${padTop}" stroke="rgba(255,255,255,0.04)" stroke-width="1" stroke-dasharray="3 3"/>
        <line x1="${padX - 10}" y1="${midLineY}" x2="${W - padX + 10}" y2="${midLineY}" stroke="rgba(255,255,255,0.04)" stroke-width="1" stroke-dasharray="3 3"/>
        <line x1="${padX - 10}" y1="${baseLineY}" x2="${W - padX + 10}" y2="${baseLineY}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <path d="${areaPath}" fill="url(#benchAreaGrad)"/>
        <path d="${curvePath}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${coords
          .map((c) => {
            if (c.isCheckpoint) {
              return `
                <g class="ckpt-node-group">
                  <circle class="ckpt-ring" cx="${c.x}" cy="${c.y}" r="7.5" fill="rgba(56,189,248,0.16)" stroke="rgba(56,189,248,0.55)" stroke-width="1.4"/>
                  <circle cx="${c.x}" cy="${c.y}" r="3.8" fill="#38bdf8" stroke="#09090b" stroke-width="1.2"/>
                  <text x="${c.x}" y="${Math.max(13, c.y - 11)}" text-anchor="middle" fill="#38bdf8" font-size="10.5" font-weight="600" font-family="var(--font-mono)">${c.score}</text>
                  <text x="${c.x}" y="${H - 8}" text-anchor="middle" fill="#38bdf8" font-size="9.5" font-weight="600" font-family="var(--font-mono)">${escapeHtml(c.label)}</text>
                </g>
              `;
            }
            return `
              <g>
                <circle cx="${c.x}" cy="${c.y}" r="3.2" fill="#09090b" stroke="#71717a" stroke-width="1.6"/>
                <text x="${c.x}" y="${Math.max(13, c.y - 9)}" text-anchor="middle" fill="#a1a1aa" font-size="10" font-family="var(--font-mono)">${c.score}</text>
                <text x="${c.x}" y="${H - 8}" text-anchor="middle" fill="#71717a" font-size="9.5" font-family="var(--font-mono)">${escapeHtml(c.label)}</text>
              </g>
            `;
          })
          .join("")}
      </svg>
    `;
  }
}

export function renderTrainArtifacts() {
  const listEl = document.getElementById("train-artifacts-list");
  if (!listEl || !state.persona) return;
  const defaultArtifacts = [
    {
      file: "checkpoint",
      label: "检查点",
      highlightInCurve: true,
      exists: true,
    },
    {
      file: "prompt-role",
      label: "系统提示词·角色设定",
      exists: true,
    },
    {
      file: "prompt-personality",
      label: "系统提示词·性格设定",
      exists: true,
    },
    {
      file: "context-memory",
      label: "上下文·记忆",
      exists: true,
    },
  ];
  const artifacts =
    Array.isArray(state.persona.training?.artifacts) && state.persona.training.artifacts.length > 0
      ? state.persona.training.artifacts
      : defaultArtifacts;

  listEl.innerHTML = artifacts
    .map((art) => {
      const isCkpt = Boolean(art.highlightInCurve || art.file === "checkpoint");
      return `
        <div class="artifact-row ${isCkpt ? "is-checkpoint-row" : ""}" ${isCkpt ? 'data-checkpoint-row="true"' : ""}>
          <div class="artifact-info">
            <div class="artifact-title-row">
              <span class="pane-title">${escapeHtml(art.label)}</span>
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" data-preview-artifact="${escapeHtml(
            art.file
          )}" type="button" ${art.exists ? "" : "disabled"}>${
            art.exists ? "查看" : "未生成"
          }</button>
        </div>
      `;
    })
    .join("");

  const ckptRow = listEl.querySelector('[data-checkpoint-row="true"]');
  const curveContainer = document.getElementById("bench-curve-container");
  if (ckptRow && curveContainer) {
    ckptRow.addEventListener("mouseenter", () => {
      curveContainer.classList.add("pulse-checkpoint");
    });
    ckptRow.addEventListener("mouseleave", () => {
      curveContainer.classList.remove("pulse-checkpoint");
    });
  }

  const leftCol = document.querySelector(".train-col-left");
  (leftCol || listEl).querySelectorAll<HTMLElement>("[data-preview-artifact]").forEach((btn) => {
    btn.onclick = () => {
      const file = btn.getAttribute("data-preview-artifact");
      if (file) void openArtifactPreview(file);
    };
  });
}

export async function createPlayscriptSession(): Promise<void> {
  const input = inputById("new-playscript-prompt");
  const prompt = input ? input.value.trim() : "";
  const isTrainIntent = /训练|蒸馏|评分|epoch/i.test(prompt);
  const btn = buttonById("btn-create-playscript");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "启动中...";
  }
  try {
    const res = await fetch(apiUrl("persona/session"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        type: isTrainIntent ? "training" : "playscript",
        prompt,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (input) input.value = "";
    const drawer = document.getElementById("new-playscript-drawer");
    if (drawer) drawer.style.display = "none";

    state.persona = data.persona;
    renderTrainView();
    showToast(`已启动人格塑造 (${data.session?.label || (isTrainIntent ? "训练" : "剧本")})`);
  } catch (err) {
    showError(`启动塑造人格失败: ${toErrorMessage(err)}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "开始塑造";
    }
  }
}

export async function startTrainingSession(): Promise<void> {
  const btn = buttonById("btn-start-training");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "启动训练中...";
  }
  try {
    const res = await fetch(apiUrl("persona/session"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        type: "training",
        epochs: state.selectedEpochs,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.persona = data.persona;
    renderTrainView();
    renderMemoryDrawer();
    showToast(`已启动 ${state.selectedEpochs} 轮训练 Session (${data.session?.sessionId || ""})`);
  } catch (err) {
    showError(`启动训练失败: ${toErrorMessage(err)}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "开始训练";
    }
  }
}

export async function syncAndTrainPersona(): Promise<void> {
  const btn = buttonById("btn-sync-persona");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "同步中...";
  }
  try {
    const res = await fetch(apiUrl("persona/train"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, epochs: state.selectedEpochs }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.persona = data.persona;
    renderTrainView();
    renderMemoryDrawer();
    showToast("记忆与训练产物已同步至 Agent");
  } catch (err) {
    showError(`同步失败: ${toErrorMessage(err)}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "同步至 Agent";
    }
  }
}

export async function openArtifactPreview(file: string): Promise<void> {
  try {
    const res = await fetch(
      apiUrl(`persona/artifact?id=${encodeURIComponent(state.currentId)}&file=${encodeURIComponent(file)}`)
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const titleEl = document.getElementById("artifact-modal-title");
    const pathEl = document.getElementById("artifact-modal-path");
    const contentEl = document.getElementById("artifact-modal-content");
    const modal = document.getElementById("artifact-preview-modal");
    if (titleEl) titleEl.textContent = `训练产物预览 · ${data.file}`;
    if (pathEl) pathEl.textContent = data.path || "";
    if (contentEl) contentEl.textContent = data.content || "";
    if (modal) modal.style.display = "flex";
  } catch (err) {
    showError(`读取产物失败: ${toErrorMessage(err)}`);
  }
}

/* ============================================================================
 * STEP 3: USE (COMPANION STAGE & MEMORY DRAWER)
 * ========================================================================== */

