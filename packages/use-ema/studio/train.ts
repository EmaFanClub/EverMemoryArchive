import {
  apiUrl,
  escapeHtml,
  showError,
  state,
  toErrorMessage,
} from "./state.js";

export function renderTrainView() {
  const p = state.persona;
  if (!p) return;

  renderTrainSessionsList();
  renderTrainSetupAndScores();
  renderTrainArtifacts();
}

function renderTrainSessionsList() {
  const listEl = document.getElementById("train-sessions-list");
  if (!listEl || !state.persona) return;

  const allSessions = state.persona.training?.sessions ?? [];
  const countLabel = document.getElementById("session-count-label");
  if (countLabel) {
    countLabel.textContent = `${allSessions.length} 条记录`;
  }

  if (allSessions.length === 0) {
    listEl.innerHTML = `
      <div class="meta-label" style="padding: 32px 16px; text-align: center;">
        还没有塑造记录。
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

function renderTrainSetupAndScores() {
  const p = state.persona;
  if (!p) return;
  const scores = p.training?.scores || {};
  const overall = scores.overall || {};

  const corpusScaleEl = document.getElementById("setup-corpus-scale");
  if (corpusScaleEl) {
    corpusScaleEl.textContent = `${p.stats?.chapterCount || 0} 幕剧情`;
  }

  const badge = document.getElementById("score-overall-val");
  if (!badge) return;
  const { initialMeanScore: initial, finalMeanScore: final } = overall;
  badge.textContent = [initial, final].every(Number.isFinite)
    ? `${initial} → ${final} 分`
    : Number.isFinite(final) ? `${final} 分` : "未评测";
}

export function renderTrainArtifacts() {
  const listEl = document.getElementById("train-artifacts-list");
  if (!listEl || !state.persona) return;
  const artifacts = state.persona.training?.artifacts ?? [];

  listEl.innerHTML = artifacts
    .map((art) => {
      const isCkpt = art.file === "checkpoint";
      return `
        <div class="artifact-row ${isCkpt ? "is-checkpoint-row" : ""}">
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

  const leftCol = document.querySelector(".train-col-left");
  (leftCol || listEl).querySelectorAll<HTMLElement>("[data-preview-artifact]").forEach((btn) => {
    btn.onclick = () => {
      const file = btn.getAttribute("data-preview-artifact");
      if (file) void openArtifactPreview(file);
    };
  });
}

async function openArtifactPreview(file: string): Promise<void> {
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
