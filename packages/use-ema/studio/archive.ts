import {
  apiUrl,
  escapeHtml,
  inputById,
  showError,
  showToast,
  state,
  textAreaById,
  toErrorMessage,
} from "./state.js";
import { cancelPersonaSelection, fetchPersonasList } from "./personas.js";
import type { ArchiveTab } from "./types.js";

export function switchArchiveTab(tab: ArchiveTab, focusTab = false): void {
  state.archiveTab = tab;
  document.querySelectorAll<HTMLElement>(".archive-tab").forEach((btn) => {
    const isActive = btn.getAttribute("data-archive-tab") === tab;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
    btn.setAttribute("tabindex", isActive ? "0" : "-1");
    if (isActive && focusTab) btn.focus();
  });
  ["memory", "loops", "journal", "memos"].forEach((t) => {
    const panel = document.getElementById(`archive-panel-${t}`);
    if (panel) panel.style.display = t === tab ? "flex" : "none";
  });
  renderArchivePanels();
}

export async function loadPersonaArchive(personaId = state.currentId) {
  const targetPersonaId = personaId;
  if (!targetPersonaId) return;
  if (state.archiveAbortController) {
    state.archiveAbortController.abort();
  }
  const controller = new AbortController();
  state.archiveAbortController = controller;
  const reqSeq = ++state.archiveRequestSeq;
  try {
    const res = await fetch(apiUrl(`persona/archive?id=${encodeURIComponent(targetPersonaId)}`), {
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (reqSeq !== state.archiveRequestSeq || targetPersonaId !== state.currentId) return;
    state.archive = data;
    state.archivePersonaId = targetPersonaId;
    renderMemoryDrawer();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    if (reqSeq !== state.archiveRequestSeq || targetPersonaId !== state.currentId) return;
    showError(`加载记忆档案失败: ${toErrorMessage(err)}`);
  }
}

// The Penguin workbench frame supports <dialog>, not window.prompt/confirm.
async function backupChoice(suggestedId?: string) {
  const dialog = document.querySelector<HTMLDialogElement>("#backup-dialog")!;
  if (dialog.open) return;
  const importing = suggestedId !== undefined;
  const id = inputById("backup-id")!;
  const open = inputById("backup-switch")!;
  id.value = suggestedId ?? "";
  id.required = importing;
  open.checked = false;
  document.getElementById("backup-heading")!.textContent = importing ? "从备份导入" : "导出备份";
  document.getElementById("backup-hint")!.textContent = importing
    ? "恢复为新伙伴，不会覆盖已有伙伴。ID 只用字母、数字、短横线和下划线。"
    : "完整备份包含冷归档中的原始对话。两种备份都不包含全局密钥，但可能含私密内容，请妥善保管。";
  document.getElementById("backup-name")!.hidden = !importing;
  document.getElementById("backup-open")!.hidden = !importing;
  document.getElementById("backup-full")!.hidden = importing;
  document.getElementById("backup-accept")!.textContent = importing ? "导入" : "轻量快照";
  dialog.returnValue = "";
  dialog.showModal();
  if (importing) id.select();
  await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
  if (dialog.returnValue === "accept" || (!importing && dialog.returnValue === "full")) {
    return { id: id.value.trim(), open: open.checked, full: dialog.returnValue === "full" };
  }
}

export async function exportPortableBackup() {
  const targetPersonaId = state.currentId;
  if (!targetPersonaId) return;
  try {
    const choice = await backupChoice();
    if (!choice) return;
    const query = choice.full
      ? `persona/backup?id=${encodeURIComponent(targetPersonaId)}&includeColdArchive=1`
      : `persona/backup?id=${encodeURIComponent(targetPersonaId)}`;
    const res = await fetch(apiUrl(query));
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }
    const text = await res.text();
    let parsedManifest = null;
    try {
      parsedManifest = JSON.parse(text)?.manifest || null;
    } catch {
      parsedManifest = null;
    }
    const blob = new Blob([text], { type: "application/json;charset=utf-8" });
    const dateTag = new Date().toISOString().slice(0, 10);
    // Always bind downloaded filename to the captured persona ID from request launch (never currentId after await)
    const filename = `ema-${choice.full ? "backup" : "snapshot"}-${targetPersonaId}-${dateTag}.json`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const warnSuffix =
      parsedManifest?.warnings?.length > 0
        ? `（含 ${parsedManifest.warnings.length} 条告警）`
        : parsedManifest?.partialSnapshot
          ? "（部分快照）"
          : "";
    showToast(`已导出 ${filename}${warnSuffix}`);
  } catch (err) {
    showError(`导出备份失败: ${toErrorMessage(err)}`);
  }
}

export async function importPortableBackupFile(file: File | null | undefined): Promise<void> {
  if (!file) return;
  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    const suggestedId = `${String(backup?.personaId || "companion").replace(/[^a-zA-Z0-9_-]/g, "-")}-restored`;
    const choice = await backupChoice(suggestedId);
    if (!choice?.id) return;
    const selection = cancelPersonaSelection();
    const res = await fetch(apiUrl("persona/backup/restore"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPersonaId: choice.id, backup }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const r = data.restored || {};
    const syncNote = data.agentsMdSynced === false ? "（注意：AGENTS.md 同步未完成）" : "";
    showToast(
      `已恢复角色 ${data.personaId}：${r.memoryIndexScenes ?? 0} 条记忆、${r.coldArchiveScenes ?? 0} 条历史归档、${r.openLoops ?? 0} 条待办、${r.dreamJournal ?? 0} 篇日记${syncNote}`,
    );
    await fetchPersonasList(data.personaId, !choice.open, selection);
  } catch (err) {
    showError(`导入备份失败: ${toErrorMessage(err)}`);
  }
}

export async function submitArchiveSceneEdit(
  targetPersonaId: string,
  sceneId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!targetPersonaId) return;
  try {
    const res = await fetch(apiUrl("persona/archive/memory-edit"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetPersonaId, sceneId, ...payload }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (targetPersonaId === state.currentId) {
      state.editingSceneId = null;
      await loadPersonaArchive(targetPersonaId);
    }
    if (data.agentsMdSynced === false) {
      showToast("记忆索引已保存，但 AGENTS.md 同步失败（请稍后重试）");
    } else {
      showToast(
        payload.action === "remove_from_index"
          ? "已移出热记忆索引（冷归档仍无损保留）"
          : "记忆索引已更新并同步至伴侣认知",
      );
    }
  } catch (err) {
    showError(`更新记忆索引失败: ${toErrorMessage(err)}`);
  }
}

export async function submitOpenLoopAction(
  targetPersonaId: string,
  loopId: string,
  action: "resolve" | "dismiss",
): Promise<void> {
  if (!targetPersonaId) return;
  try {
    const res = await fetch(apiUrl("persona/archive/open-loop"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetPersonaId, loopId, action }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (targetPersonaId === state.currentId) {
      await loadPersonaArchive(targetPersonaId);
    }
    showToast(action === "resolve" ? "已标记为完成" : "已忽略该待办");
  } catch (err) {
    showError(`操作待办失败: ${toErrorMessage(err)}`);
  }
}

export function isOpenLoopActionable(status: string | undefined): boolean {
  return status === "open" || status === "due" || status === "followed_up";
}

export function formatArchiveTime(msOrIso: number | string | null | undefined): string {
  if (!msOrIso) return "";
  const d = typeof msOrIso === "number" ? new Date(msOrIso) : new Date(String(msOrIso));
  if (Number.isNaN(d.getTime())) return String(msOrIso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function renderMemoryDrawer() {
  const arch = state.archivePersonaId === state.currentId ? state.archive : null;
  const scenes = arch?.memory?.scenes || [];
  const openLoops = arch?.activities?.openLoops || [];
  const activeLoops = openLoops.filter((l) => isOpenLoopActionable(l.status));
  const userMemories = state.persona?.memories || [];

  const countLabel = document.getElementById("memory-count-label");
  if (countLabel) {
    if (arch) {
      countLabel.textContent = `${scenes.length} 条记忆 · ${activeLoops.length} 条待办`;
    } else {
      countLabel.textContent = `${userMemories.length} 条长期记录`;
    }
  }

  const budgetText = document.getElementById("archive-budget-text");
  const budgetFill = document.getElementById("archive-budget-fill");
  if (budgetText && budgetFill) {
    const bytes = Number(arch?.memory?.indexBytes || 0);
    const maxBytes = Number(arch?.memory?.maxIndexBytes || 32768);
    const pct = Math.min(100, Math.round((bytes / Math.max(1, maxBytes)) * 100));
    budgetText.textContent = `${(bytes / 1024).toFixed(1)} / ${(maxBytes / 1024).toFixed(0)} KB (${pct}%)`;
    budgetFill.style.width = `${pct}%`;
    budgetFill.classList.toggle("over-budget", Boolean(arch?.memory?.overBudget));
  }

  // Update tab badges
  document.querySelectorAll(".archive-tab").forEach((btn) => {
    const tab = btn.getAttribute("data-archive-tab");
    if (tab === "memory") btn.textContent = `记忆 (${scenes.length})`;
    else if (tab === "loops") btn.textContent = `待办 (${activeLoops.length})`;
    else if (tab === "journal") btn.textContent = `日记 (${(arch?.activities?.dreamJournal || []).length})`;
    else if (tab === "memos") btn.textContent = `备忘 (${(arch?.personalMemos?.items || []).length})`;
  });

  renderArchivePanels();
}

export function renderArchivePanels() {
  const arch = state.archivePersonaId === state.currentId ? state.archive : null;
  const boundPersonaId = state.currentId;
  const scenes = (arch?.memory?.scenes || []).filter((s) => !s.rolledUpIntoEpochId);
  const l1Epochs = arch?.memory?.l1Epochs || [];
  const userMemories = state.persona?.memories || [];

  // 1. Memory Index + manual notes panel
  const listEl = document.getElementById("memory-list");
  if (listEl) {
    const blocks = [];

    if (arch?.memory?.state === "read_error") {
      blocks.push(`<div class="meta-label" style="color:var(--status-err);">读取记忆索引失败，请检查 cognitive-state.json。</div>`);
    }

    if (l1Epochs.length > 0) {
      blocks.push(`<div class="archive-section-title">L1 纪元摘要 (${l1Epochs.length})</div>`);
      for (const ep of l1Epochs) {
        blocks.push(`
          <div class="memory-item archive-l1-item">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(ep.title || ep.epochId)}</span>
              <span class="memory-item-tag">${escapeHtml(ep.timeSpan || "L1")}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(ep.summary || "")}</div>
          </div>
        `);
      }
    }

    if (scenes.length > 0) {
      blocks.push(`<div class="archive-section-title">L0 活跃记忆索引 (${scenes.length})</div>`);
      for (const sc of [...scenes].reverse()) {
        const isEditing = state.editingSceneId === sc.sceneId;
        if (isEditing) {
          blocks.push(`
            <div class="memory-item archive-edit-card" data-scene-edit="${escapeHtml(sc.sceneId)}" data-persona-id="${escapeHtml(boundPersonaId)}">
              <input type="text" class="field-input field-input-sm archive-edit-title" value="${escapeHtml(sc.title || "")}" placeholder="标题">
              <textarea class="field-textarea archive-edit-summary" rows="3" placeholder="记忆摘要">${escapeHtml(sc.summary || "")}</textarea>
              <textarea class="field-textarea archive-edit-facts" rows="3" placeholder="关键事实（每行一条）">${escapeHtml((sc.keyFacts || []).join("\n"))}</textarea>
              <div class="archive-item-actions">
                <button class="btn btn-primary btn-sm" data-save-scene="${escapeHtml(sc.sceneId)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">保存</button>
                <button class="btn btn-ghost btn-sm" data-cancel-scene="${escapeHtml(sc.sceneId)}" type="button">取消</button>
              </div>
            </div>
          `);
        } else {
          const factsHtml =
            Array.isArray(sc.keyFacts) && sc.keyFacts.length > 0
              ? `<div class="archive-facts-row">${sc.keyFacts.map((f) => `<span class="archive-fact-chip">${escapeHtml(f)}</span>`).join("")}</div>`
              : "";
          blocks.push(`
            <div class="memory-item">
              <div class="memory-item-head">
                <span class="memory-item-title">${escapeHtml(sc.title || sc.sceneId)}</span>
                <span class="memory-item-tag">${escapeHtml(sc.setting || sc.chapter || "L0")}</span>
              </div>
              <div class="memory-item-body">${escapeHtml(sc.summary || "")}</div>
              ${factsHtml}
              <div class="archive-item-actions">
                <button class="btn btn-ghost btn-sm archive-mini-btn" data-edit-scene="${escapeHtml(sc.sceneId)}" type="button">编辑</button>
                <button class="btn btn-ghost btn-sm archive-mini-btn archive-danger-btn" data-remove-scene="${escapeHtml(sc.sceneId)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">移出热索引</button>
              </div>
            </div>
          `);
        }
      }
    }

    if (userMemories.length > 0) {
      blocks.push(`<div class="archive-section-title">手动写入笔记 (${userMemories.length})</div>`);
      for (const m of userMemories) {
        blocks.push(`
          <div class="memory-item">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(m.title)}</span>
              <span class="memory-item-tag">${m.source === "user" ? "用户笔记" : "经历"} · ${escapeHtml(m.updatedAt)}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(m.description || m.content)}</div>
            ${
              m.source === "user"
                ? `<div class="archive-item-actions">
                    <button class="btn btn-ghost btn-sm archive-mini-btn archive-danger-btn" data-del-mem="${escapeHtml(m.id)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">删除</button>
                  </div>`
                : ""
            }
          </div>
        `);
      }
    }

    if (blocks.length === 0) {
      listEl.innerHTML = `<div class="meta-label">暂无记忆索引条目。后台整理出新的场景后，会显示在这里。</div>`;
    } else {
      listEl.innerHTML = blocks.join("");
    }

    listEl.querySelectorAll("[data-edit-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingSceneId = btn.getAttribute("data-edit-scene");
        renderArchivePanels();
      });
    });
    listEl.querySelectorAll("[data-cancel-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingSceneId = null;
        renderArchivePanels();
      });
    });
    listEl.querySelectorAll("[data-save-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sceneId = btn.getAttribute("data-save-scene");
        const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
        const card = btn.closest(".archive-edit-card");
        if (!sceneId || !card) return;
        const title = card.querySelector<HTMLInputElement>(".archive-edit-title")?.value.trim() || "";
        const summary = card.querySelector<HTMLTextAreaElement>(".archive-edit-summary")?.value.trim() || "";
        const factsRaw = card.querySelector<HTMLTextAreaElement>(".archive-edit-facts")?.value || "";
        const keyFacts = factsRaw
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        void submitArchiveSceneEdit(targetPid, sceneId, { action: "edit", title, summary, keyFacts });
      });
    });
    listEl.querySelectorAll("[data-remove-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sceneId = btn.getAttribute("data-remove-scene");
        const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
        if (!sceneId) return;
        void submitArchiveSceneEdit(targetPid, sceneId, { action: "remove_from_index" });
      });
    });
    listEl.querySelectorAll("[data-del-mem]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const memId = btn.getAttribute("data-del-mem");
        const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
        const res = await fetch(apiUrl("persona/memory"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: targetPid, action: "delete", memoryId: memId }),
        });
        const data = await res.json();
        if (res.ok && data.persona && targetPid === state.currentId) {
          state.persona = data.persona;
          renderMemoryDrawer();
          showToast("已删除笔记");
        }
      });
    });
  }

  // 2. Open Loops panel
  const loopsEl = document.getElementById("archive-loops-list");
  if (loopsEl) {
    if (arch?.activities?.state === "read_error") {
      loopsEl.innerHTML = `<div class="meta-label" style="color:var(--status-err);">读取待办失败。</div>`;
    } else {
      const loops = arch?.activities?.openLoops || [];
      if (loops.length === 0) {
        loopsEl.innerHTML = `<div class="meta-label">暂无待办。聊天中提到约定或要跟进的事时会自动记下。</div>`;
      } else {
        loopsEl.innerHTML = loops
          .map((l) => {
            const isActive = isOpenLoopActionable(l.status);
            return `
              <div class="memory-item">
                <div class="memory-item-head">
                  <span class="memory-item-title">${escapeHtml(l.title || l.id)}</span>
                  <span class="archive-status-pill status-${escapeHtml(l.status)}">${escapeHtml(l.status)}</span>
                </div>
                <div class="memory-item-body">${escapeHtml(l.summary || "")}</div>
                <div class="memory-item-tag">${escapeHtml(l.channelId || l.scope || "")}${l.dueAtMs ? ` · 预期 ${escapeHtml(formatArchiveTime(l.dueAtMs))}` : ""}</div>
                ${
                  isActive
                    ? `<div class="archive-item-actions">
                        <button class="btn btn-secondary btn-sm archive-mini-btn" data-loop-resolve="${escapeHtml(l.id)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">标记完成</button>
                        <button class="btn btn-ghost btn-sm archive-mini-btn" data-loop-dismiss="${escapeHtml(l.id)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">忽略</button>
                      </div>`
                    : ""
                }
              </div>
            `;
          })
          .join("");

        loopsEl.querySelectorAll("[data-loop-resolve]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const lid = btn.getAttribute("data-loop-resolve");
            const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
            if (lid) void submitOpenLoopAction(targetPid, lid, "resolve");
          });
        });
        loopsEl.querySelectorAll("[data-loop-dismiss]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const lid = btn.getAttribute("data-loop-dismiss");
            const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
            if (lid) void submitOpenLoopAction(targetPid, lid, "dismiss");
          });
        });
      }
    }
  }

  // 3. Dream Journal & Social Browse panel
  const journalEl = document.getElementById("archive-journal-list");
  if (journalEl) {
    if (arch?.activities?.state === "read_error") {
      journalEl.innerHTML = `<div class="meta-label" style="color:var(--status-err);">读取梦境与冲浪日志失败。</div>`;
    } else {
      const entries = arch?.activities?.dreamJournal || [];
      if (entries.length === 0) {
        journalEl.innerHTML = `<div class="meta-label">暂无后台梦境或自主冲浪记录。</div>`;
      } else {
        journalEl.innerHTML = entries
          .map(
            (j) => `
            <div class="memory-item">
              <div class="memory-item-head">
                <span class="memory-item-title">${escapeHtml(j.title || j.kind || "记录")}</span>
                <span class="memory-item-tag">${escapeHtml(formatArchiveTime(j.createdAtMs || j.createdAt))}</span>
              </div>
              <div class="memory-item-body">${escapeHtml(j.summary || j.content || "")}</div>
              ${j.activityId ? `<div class="memory-item-tag">${escapeHtml(j.activityId)}</div>` : ""}
            </div>
          `,
          )
          .join("");
      }
    }
  }

  // 4. Personal Memos panel
  const memosEl = document.getElementById("archive-memos-list");
  if (memosEl) {
    if (arch?.personalMemos?.state === "read_error") {
      memosEl.innerHTML = `<div class="meta-label" style="color:var(--status-err);">读取个人备忘失败。</div>`;
    } else {
      const items = arch?.personalMemos?.items || [];
      if (items.length === 0) {
        memosEl.innerHTML = `<div class="meta-label">暂无个人备忘、待办或书签。在对话中让伴侣帮忙记事即可自动入库。</div>`;
      } else {
        memosEl.innerHTML = items
          .map(
            (it) => `
            <div class="memory-item">
              <div class="memory-item-head">
                <span class="memory-item-title">${escapeHtml(it.title)}</span>
                <span class="archive-status-pill status-${escapeHtml(it.status)}">${escapeHtml(it.kind)} · ${escapeHtml(it.status)}</span>
              </div>
              ${it.content ? `<div class="memory-item-body">${escapeHtml(it.content)}</div>` : ""}
              <div class="memory-item-tag">${escapeHtml(it.scope || "")}${it.priority && it.priority !== "normal" ? ` · ${escapeHtml(it.priority)}` : ""}${it.dueAtMs ? ` · 截止 ${escapeHtml(formatArchiveTime(it.dueAtMs))}` : ""}</div>
            </div>
          `,
          )
          .join("");
      }
    }
  }
}

export async function addManualMemory(): Promise<void> {
  const titleEl = inputById("mem-title-input");
  const contentEl = textAreaById("mem-content-input") || inputById("mem-content-input");
  const title = (titleEl?.value || "").trim();
  const content = (contentEl?.value || "").trim();
  if (!title || !content) {
    showError("请填写记忆标题与内容");
    return;
  }
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, action: "add", title, content }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (titleEl) titleEl.value = "";
    if (contentEl) contentEl.value = "";
    state.persona = data.persona;
    renderMemoryDrawer();
    showToast("已写入长期记忆");
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

export async function consolidateRecentMemory(): Promise<void> {
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, action: "consolidate" }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.persona = data.persona;
    renderMemoryDrawer();
    showToast("近期对话已归档至长期记忆");
  } catch (err) {
    showError(toErrorMessage(err));
  }
}
