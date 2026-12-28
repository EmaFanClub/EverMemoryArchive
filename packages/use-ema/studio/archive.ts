import {
  apiUrl,
  editing,
  inspecting,
  escapeHtml,
  inputById,
  showError,
  showToast,
  state,
  textAreaById,
  toErrorMessage,
} from "./state.js";
import { cancelPersonaSelection, fetchPersonasList } from "./personas.js";
import { editFetch } from "./changes.js";
import { editFields, editScope, editorSignal, finishEdit } from "./panels.js";
import type { ArchiveSceneEntry, ArchiveTab } from "./types.js";

let owner = "";
let sceneForm: HTMLFormElement | undefined;

function editable(id: string) {
  const scope = editScope();
  return !!id && owner === id && state.currentId === id && scope?.action === "memory" &&
    scope.persona === id && editing("memory-drawer");
}

// The same panel moves between the conversation and the read-only inspector.
// Keep unsaved fields on that panel, never on a different companion's page.
export function enterArchive(refresh = true) {
  const id = state.currentId;
  const note = document.querySelector<HTMLDetailsElement>("#memory-editor")!;
  const title = inputById("mem-title-input")!, content = textAreaById("mem-content-input")!;
  if (owner !== id) {
    owner = id;
    sceneForm = undefined;
    state.archiveTab = "memory";
    title.value = content.value = "";
  }
  const write = editable(id);
  if (write && refresh) {
    const draft = editFields();
    if (draft.title || draft.content) {
      state.archiveTab = "memory";
      if (title.value || content.value) showToast("保留了尚未写入的笔记，未替换为建议内容。");
      else {
        title.value = String(draft.title ?? "");
        content.value = String(draft.content ?? "");
        const initialTitle = title.value, initialContent = content.value;
        editorSignal()?.addEventListener("abort", () => {
          if (owner === id && title.value === initialTitle && content.value === initialContent)
            title.value = content.value = "";
        }, { once: true });
      }
    }
  }
  note.hidden = !write;
  note.open = write;
  switchArchiveTab(write ? state.archiveTab : "memory");
  renderArchive();
  if (refresh) void loadPersonaArchive(id);
}

export function switchArchiveTab(tab: ArchiveTab, focusTab = false): void {
  if (editable(state.currentId)) state.archiveTab = tab;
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
}

export async function loadPersonaArchive(targetPersonaId = state.currentId) {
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
    if (data.personaId !== targetPersonaId) throw Error("返回的档案与所选伙伴不符。");
    state.archive = data;
    state.archivePersonaId = targetPersonaId;
    renderArchive();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    if (reqSeq !== state.archiveRequestSeq || targetPersonaId !== state.currentId) return;
    showError(`加载记忆档案失败: ${toErrorMessage(err)}`);
  }
}

export async function exportPortableBackup() {
  const targetPersonaId = state.currentId;
  if (!targetPersonaId) return;
  try {
    const dialog = document.querySelector<HTMLDialogElement>("#backup-dialog")!;
    if (dialog.open) return;
    dialog.returnValue = "";
    dialog.showModal();
    await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
    if (state.currentId !== targetPersonaId || !["accept", "full"].includes(dialog.returnValue)) return;
    const full = dialog.returnValue === "full";
    const query = full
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
    const filename = `ema-${full ? "backup" : "snapshot"}-${targetPersonaId}-${dateTag}.json`;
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

export async function importPortableBackupFile(file: File) {
  const scope = editScope();
  if (scope?.action !== "import" || scope.busy || !editing("import-backup")) return;
  const { signal } = scope;
  const form = document.querySelector<HTMLFormElement>("#import-backup")!;
  const source = document.getElementById("backup-source")!;
  const id = inputById("backup-id")!;
  const submit = document.querySelector<HTMLButtonElement>("#backup-import-submit")!;
  form.reset();
  submit.disabled = true;
  id.required = true;
  let active = true;
  form.onreset = () => {
    active = false;
    form.onsubmit = null;
    form.onreset = null;
    source.textContent = "";
    submit.disabled = true;
  };
  source.textContent = file.name + " · 仅导入为新伙伴，不覆盖已有伙伴。ID 可用字母、数字、短横线和下划线。";
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    if (active) source.textContent = "无法读取备份，请重新选择 JSON 文件。";
    return;
  }
  if (!active || signal.aborted) return;
  id.value = String(backup?.personaId || "companion").replace(/[^a-zA-Z0-9_-]/g, "-") + "-restored";
  id.select();
  submit.disabled = false;
  form.onsubmit = async event => {
    event.preventDefault();
    const targetPersonaId = id.value.trim();
    if (!active || signal.aborted || submit.disabled || !editing("import-backup") || !targetPersonaId) return;
    const open = inputById("backup-switch")!.checked;
    const selection = cancelPersonaSelection();
    submit.disabled = true;
    try {
      const res = await editFetch(apiUrl("persona/backup/restore"), {
        method: "POST", signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPersonaId, backup }),
      });
      const data = await res.json();
      if (res.status !== 201 || data.ok !== true || data.personaId !== targetPersonaId) {
        throw Error(data.error || "未能确认新伙伴已恢复。");
      }
      const openNow = open && active;
      if (active) {
        const r = data.restored || {};
        const syncNote = data.agentsMdSynced === false ? "（角色资料同步未完成）" : "";
        showToast(`已恢复 ${data.personaId}：${r.memoryIndexScenes ?? 0} 条记忆、${r.coldArchiveScenes ?? 0} 条历史归档、${r.openLoops ?? 0} 条待办、${r.dreamJournal ?? 0} 篇日记${syncNote}`);
        finishEdit(signal);
      }
      await fetchPersonasList(data.personaId, !openNow, selection);
    } catch (err) {
      if (active) {
        submit.disabled = false;
        showError(`导入备份失败: ${toErrorMessage(err)}`);
      }
    }
  };
}

async function save(
  id: string,
  path: string,
  fields: Record<string, unknown>,
  message: string,
) {
  const person = state.persona;
  const signal = editorSignal();
  if (!signal || !editable(id) || person?.id !== id) return;
  try {
    const res = await editFetch(apiUrl(path), {
      method: "POST", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, id }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (signal.aborted || state.currentId !== id || state.persona !== person) return;
    if (path === "persona/memory") {
      if (data.success !== true || data.persona?.id !== id ||
        (fields.action === "delete" && typeof data.changed !== "boolean"))
        throw Error(data.error || "未能确认伙伴笔记已保存。");
      person.memories = data.persona.memories;
      renderArchive();
    } else {
      if (data.ok !== true || data.personaId !== id || data.action !== fields.action ||
        (fields.sceneId ? data.committed !== true || data.sceneId !== fields.sceneId
          : typeof data.alreadyTerminal !== "boolean" || data.loopId !== fields.loopId)) {
        throw Error(data.error || "未能确认档案已更新。");
      }
      if (editing("memory-drawer") || inspecting("memory-drawer")) void loadPersonaArchive(id);
    }
    if (data.alreadyTerminal || data.changed === false) return showToast("该项已处理，未重复修改。");
    showToast(data.agentsMdSynced === false ? "记忆索引已保存，但角色资料同步失败" : message);
    finishEdit(signal, true);
    return true;
  } catch (err) {
    if (!signal.aborted && state.persona === person) showError(toErrorMessage(err));
  }
}

export async function addManualMemory() {
  const title = inputById("mem-title-input")!;
  const content = textAreaById("mem-content-input")!;
  const fields = { action: "add", title: title.value.trim(), content: content.value.trim() };
  if (!fields.title || !fields.content) return showError("请填写笔记标题与内容");
  const saved = await save(owner, "persona/memory", fields, "已写入笔记");
  if (saved && title.value.trim() === fields.title && content.value.trim() === fields.content) {
    title.value = content.value = "";
  }
}

export function consolidateRecentMemory() {
  return save(owner, "persona/memory", { action: "consolidate" }, "已生成对话笔记");
}

// Detach the actual draft while inspecting. Refreshing a list must not recreate its inputs.
function editScene(id: string, scene: ArchiveSceneEntry) {
  const form = document.createElement("form");
  form.className = "memory-item archive-edit-card";
  form.dataset.sceneEdit = scene.sceneId;
  form.innerHTML = `
    <input class="field-input field-input-sm archive-edit-title" required aria-label="标题" placeholder="标题">
    <textarea class="field-textarea archive-edit-summary" required rows="3" aria-label="记忆摘要" placeholder="记忆摘要"></textarea>
    <textarea class="field-textarea archive-edit-facts" rows="3" aria-label="关键事实" placeholder="关键事实（每行一条）"></textarea>
    <div class="archive-item-actions">
      <button class="btn btn-primary btn-sm" data-save-scene type="submit">保存</button>
      <button class="btn btn-ghost btn-sm" data-cancel-scene type="button">取消</button>
    </div>`;
  const title = form.querySelector<HTMLInputElement>(".archive-edit-title")!;
  const summary = form.querySelector<HTMLTextAreaElement>(".archive-edit-summary")!;
  const facts = form.querySelector<HTMLTextAreaElement>(".archive-edit-facts")!;
  title.value = scene.title ?? "";
  summary.value = scene.summary ?? "";
  facts.value = (scene.keyFacts ?? []).join("\n");
  form.querySelector<HTMLButtonElement>("[data-cancel-scene]")!.onclick = () => {
    sceneForm = undefined;
    renderArchive();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const submitted = [title.value, summary.value, facts.value];
    const fields = {
      sceneId: scene.sceneId, action: "edit", title: title.value.trim(), summary: summary.value.trim(),
      keyFacts: facts.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean),
    };
    const saved = await save(id, "persona/archive/memory-edit", fields, "记忆索引已更新");
    if (saved && sceneForm === form && [title, summary, facts].every((input, i) => input.value === submitted[i])) {
      sceneForm = undefined;
      renderArchive();
    }
  };
  sceneForm = form;
  renderArchive();
  title.focus();
}

function isOpenLoopActionable(status: string | undefined): boolean {
  return status === "open" || status === "due" || status === "followed_up";
}

function formatArchiveTime(msOrIso: number | string | null | undefined): string {
  if (!msOrIso) return "";
  const d = typeof msOrIso === "number" ? new Date(msOrIso) : new Date(String(msOrIso));
  if (Number.isNaN(d.getTime())) return String(msOrIso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function renderArchive() {
  const arch = state.archivePersonaId === state.currentId ? state.archive : null;
  const scenes = (arch?.memory?.scenes || []).filter(s => !s.rolledUpIntoEpochId);
  const l1Epochs = arch?.memory?.l1Epochs || [];
  const openLoops = arch?.activities?.openLoops || [];
  const activeLoops = openLoops.filter((l) => isOpenLoopActionable(l.status));
  const userMemories = state.persona?.memories || [];
  const count = scenes.length + l1Epochs.length + userMemories.length;

  const countLabel = document.getElementById("memory-count-label");
  if (countLabel) {
    if (arch) {
      countLabel.textContent = `${count} 条记忆与笔记 · ${activeLoops.length} 条待办`;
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
    if (tab === "memory") btn.textContent = `记忆 (${count})`;
    else if (tab === "loops") btn.textContent = `待办 (${activeLoops.length})`;
    else if (tab === "journal") btn.textContent = `日记 (${(arch?.activities?.dreamJournal || []).length})`;
    else if (tab === "memos") btn.textContent = `备忘 (${(arch?.personalMemos?.items || []).length})`;
  });

  const boundPersonaId = state.currentId;
  const write = editable(boundPersonaId);

  // 1. Memory Index + manual notes panel
  const listEl = document.getElementById("memory-list");
  if (listEl) {
    const blocks = [];

    if (arch?.memory?.state === "read_error") {
      blocks.push(`<div class="meta-label" style="color:var(--status-err);">暂时无法读取记忆索引。</div>`);
    }

    if (l1Epochs.length > 0) {
      blocks.push(`<div class="archive-section-title">阶段回顾 (${l1Epochs.length})</div>`);
      for (const ep of l1Epochs) {
        blocks.push(`
          <div class="memory-item archive-l1-item">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(ep.title || ep.epochId)}</span>
              <span class="memory-item-tag">${escapeHtml(ep.timeSpan || "阶段")}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(ep.summary || "")}</div>
          </div>
        `);
      }
    }

    if (scenes.length > 0) {
      blocks.push(`<div class="archive-section-title">近期记忆 (${scenes.length})</div>`);
      for (const sc of [...scenes].reverse()) {
        const factsHtml =
          Array.isArray(sc.keyFacts) && sc.keyFacts.length > 0
            ? `<div class="archive-facts-row">${sc.keyFacts.map((f) => `<span class="archive-fact-chip">${escapeHtml(f)}</span>`).join("")}</div>`
            : "";
        blocks.push(`
          <div class="memory-item" data-scene="${escapeHtml(sc.sceneId)}">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(sc.title || sc.sceneId)}</span>
              <span class="memory-item-tag">${escapeHtml(sc.setting || sc.chapter || "记忆")}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(sc.summary || "")}</div>
            ${factsHtml}
            ${write ? `<div class="archive-item-actions">
              <button class="btn btn-ghost btn-sm archive-mini-btn" data-edit-scene="${escapeHtml(sc.sceneId)}" type="button">编辑</button>
              <button class="btn btn-ghost btn-sm archive-mini-btn archive-danger-btn" data-remove-scene="${escapeHtml(sc.sceneId)}" type="button">移出索引</button>
            </div>` : ""}
          </div>
        `);
      }
    }

    if (userMemories.length > 0) {
      blocks.push(`<div class="archive-section-title">笔记与经历 (${userMemories.length})</div>`);
      for (const m of userMemories) {
        blocks.push(`
          <div class="memory-item">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(m.title)}</span>
              <span class="memory-item-tag">${m.source === "user" ? "用户笔记" : "经历"} · ${escapeHtml(m.updatedAt)}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(m.content || m.summary)}</div>
            ${
              write && m.source === "user"
                ? `<div class="archive-item-actions">
                    <button class="btn btn-ghost btn-sm archive-mini-btn archive-danger-btn" data-del-mem="${escapeHtml(m.id)}" type="button">删除</button>
                  </div>`
                : ""
            }
          </div>
        `);
      }
    }

    if (blocks.length === 0) {
      listEl.innerHTML = `<div class="meta-label">暂无记忆和笔记。</div>`;
    } else {
      listEl.innerHTML = blocks.join("");
    }

    if (write && sceneForm) {
      const card = Array.from(listEl.querySelectorAll<HTMLElement>("[data-scene]"))
        .find(el => el.dataset.scene === sceneForm!.dataset.sceneEdit);
      card?.replaceWith(sceneForm);
    }
    listEl.onclick = event => {
      const btn = (event.target as HTMLElement).closest("button");
      if (!btn || !editable(boundPersonaId)) return;
      const { editScene: edit, removeScene, delMem } = btn.dataset;
      if (edit) {
        const scene = scenes.find(s => s.sceneId === edit);
        if (scene) editScene(boundPersonaId, scene);
      } else if (removeScene) {
        void save(boundPersonaId, "persona/archive/memory-edit", { action: "remove_from_index", sceneId: removeScene }, "已移出记忆索引，原始归档仍保留");
      } else if (delMem) {
        void save(boundPersonaId, "persona/memory", { action: "delete", memoryId: delMem }, "已删除笔记");
      }
    };
  }

  // 2. Open Loops panel
  const loopsEl = document.getElementById("archive-loops-list");
  if (loopsEl) {
    if (arch?.activities?.state === "read_error") {
      loopsEl.innerHTML = `<div class="meta-label" style="color:var(--status-err);">读取待办失败。</div>`;
    } else {
      const loops = arch?.activities?.openLoops || [];
      if (loops.length === 0) {
        loopsEl.innerHTML = `<div class="meta-label">暂无待办。</div>`;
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
                  write && isActive
                    ? `<div class="archive-item-actions">
                        <button class="btn btn-secondary btn-sm archive-mini-btn" data-loop-resolve="${escapeHtml(l.id)}" type="button">标记完成</button>
                        <button class="btn btn-ghost btn-sm archive-mini-btn" data-loop-dismiss="${escapeHtml(l.id)}" type="button">忽略</button>
                      </div>`
                    : ""
                }
              </div>
            `;
          })
          .join("");

        loopsEl.onclick = event => {
          const btn = (event.target as HTMLElement).closest("button");
          if (!btn) return;
          const { loopResolve, loopDismiss } = btn.dataset;
          const loopId = loopResolve || loopDismiss;
          if (loopId) void save(boundPersonaId, "persona/archive/open-loop",
            { loopId, action: loopResolve ? "resolve" : "dismiss" }, loopResolve ? "已标记为完成" : "已忽略该待办");
        };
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
        memosEl.innerHTML = `<div class="meta-label">暂无个人备忘、待办或书签。</div>`;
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
