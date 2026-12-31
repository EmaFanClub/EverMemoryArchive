import { apiUrl, byId, escapeHtml, inspecting, state, toErrorMessage } from "./state.js";
import type { PersonaDetail } from "./types.js";

let closePreview: (() => void) | undefined;

export function resetTrain() {
  closePreview?.();
  const left = document.querySelector<HTMLElement>(".train-col-left");
  if (left) left.onclick = null;
  for (const id of [
    "train-sessions-list", "session-count-label", "setup-corpus-scale",
    "score-overall-val", "train-artifacts-list",
  ]) byId(id)?.replaceChildren();
}

export function renderTrainView() {
  const p = state.persona;
  if (!p || p.id !== state.currentId || !inspecting("step-train")) return;

  renderTrainSessionsList(p);
  renderTrainSetupAndScores(p);
  renderTrainArtifacts(p);

  const { id } = p;
  const left = document.querySelector<HTMLElement>(".train-col-left")!;
  left.onclick = (event) => {
    const button = (event.target as Element).closest<HTMLElement>("[data-preview-artifact]");
    if (button?.dataset.previewArtifact && id === state.currentId && inspecting("step-train"))
      void openArtifactPreview(id, button.dataset.previewArtifact, button);
  };
}

function renderTrainSessionsList(p: PersonaDetail) {
  const listEl = byId("train-sessions-list")!;
  const allSessions = p.training?.sessions ?? [];
  byId("session-count-label")!.textContent = `${allSessions.length} 条记录`;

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

function renderTrainSetupAndScores(p: PersonaDetail) {
  byId("setup-corpus-scale")!.textContent = `${p.stats?.chapterCount || 0} 幕剧情`;
  const { initialMeanScore: initial, finalMeanScore: final } = p.training?.scores?.overall ?? {};
  byId("score-overall-val")!.textContent = [initial, final].every(Number.isFinite)
    ? `${initial} → ${final} 分`
    : Number.isFinite(final) ? `${final} 分` : "未评测";
}

function renderTrainArtifacts(p: PersonaDetail) {
  byId("train-artifacts-list")!.innerHTML = (p.training?.artifacts ?? [])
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
}

async function openArtifactPreview(id: string, file: string, button: HTMLElement) {
  closePreview?.();
  const task = new AbortController();
  const current = () => !task.signal.aborted && state.currentId === id && inspecting("step-train");
  const list = document.querySelector<HTMLElement>(".train-split")!;
  const preview = byId("artifact-preview-modal")!;
  const back = byId("btn-artifact-close")!;
  const title = byId("artifact-modal-title")!;
  const path = byId("artifact-modal-path")!;
  const content = byId("artifact-modal-content")!;
  closePreview = () => {
    task.abort();
    preview.hidden = true;
    list.hidden = false;
    title.textContent = path.textContent = content.textContent = "";
    back.onclick = null;
    closePreview = undefined;
  };
  back.onclick = () => {
    closePreview?.();
    button.focus();
  };
  list.hidden = true;
  preview.hidden = false;
  title.textContent = "正在读取产物…";
  back.focus();
  try {
    const res = await fetch(
      apiUrl(`persona/artifact?id=${encodeURIComponent(id)}&file=${encodeURIComponent(file)}`),
      { signal: task.signal, cache: "no-store" },
    );
    const data = await res.json();
    if (!current()) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    title.textContent = data.file;
    path.textContent = data.path || "";
    content.textContent = data.content || "";
  } catch (err) {
    if (!current()) return;
    title.textContent = "读取产物失败";
    content.textContent = toErrorMessage(err);
  }
}
