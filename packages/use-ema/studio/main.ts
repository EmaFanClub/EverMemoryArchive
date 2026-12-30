import { mount } from "./view.js";
import { leaveTeacher, sendTeacher } from "./teacher.js";
import {
  LOCAL_API_BASE, currentDesk, editing, inputById, localRoomWorkbench,
  navigateWorkbench, showError, state, textAreaById,
} from "./state.js";
import { leaveStage, stopSpeech } from "./sound-stage.js";
import { loadAvailableModels } from "./models.js";
import { cancelEdit, closeEditor, closeInspector } from "./panels.js";
import {
  cancelPersonaSelection,
  chooseTeacher,
  closeCompanionDropdown,
  fetchPersonaCards,
  fetchPersonasList,
  retryRemoteRoster,
  saveOrCreateIdentity,
  studioActions,
  openTeacher,
  toggleCompanionDropdown,
} from "./personas.js";
import {
  loadChatSession,
  renderUseChatStream,
  stopChatRefresh,
  onTeacherRejected,
  resetChatSession,
  sendChatMessage,
} from "./chat.js";
import {
  addManualMemory,
  consolidateRecentMemory,
  exportPortableBackup,
  importPortableBackupFile,
  loadPersonaArchive,
  switchArchiveTab,
} from "./archive.js";
import { bindTrajectory } from "./trajectory.js";
import { renderWorldCatalog } from "./worlds.js";
import { initAvatarCropper } from "./cropper.js";
import { loadActivitySummary, stopActivityRead } from "./companion-settings.js";
import {
  bindBudgetEditor,
  loadBudgetSummary,
  setBudgetLedgerFilter,
  toggleBudgetLedgerExpanded,
} from "./budget.js";
import type { ArchiveTab } from "./types.js";

document.addEventListener("DOMContentLoaded", async () => {
  try {
    await mount(studioActions);
  } catch {
    const error = document.getElementById("error-banner") ?? document.body.appendChild(document.createElement("p"));
    error.setAttribute("role", "alert");
    error.textContent = "无法加载 Ema 界面，请刷新后重试。";
    error.style.display = "block";
    return;
  }
  bindTrajectory();
  const closeCropper = initAvatarCropper();
  const dismissEditor = () => { cancelPersonaSelection(); void cancelEdit(); };
  document.getElementById("editor-close")!.onclick = dismissEditor;
  document.getElementById("inspector-close")!.onclick = closeInspector;

  // Conversation rail
  const rail = document.getElementById("companion-trigger")!;
  const wrap = document.getElementById("companion-menu-wrap")!;
  const closeRail = () => { closeCompanionDropdown(true); rail.focus(); };
  rail.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleCompanionDropdown();
  });
  document.getElementById("close-rail")!.onclick = closeRail;
  document.getElementById("rail-backdrop")?.addEventListener("click", closeRail);
  wrap.addEventListener("focusout", e => {
    if (e.relatedTarget instanceof Node && !wrap.contains(e.relatedTarget)) closeCompanionDropdown();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
    // Penguin handles Escape on window, after this document listener.
    if (document.querySelector('dialog[open], [aria-haspopup][aria-expanded="true"]')) return;
    if (closeCropper()) return;
    if (editing() && !wrap.contains(document.activeElement)) dismissEditor();
    else if (rail.classList.contains("open")) closeRail();
  });

  document.getElementById("pick-teacher")!.onclick = chooseTeacher;
  document.getElementById("teacher-open")!.onclick = chooseTeacher;
  document.getElementById("btn-new-companion")!.onclick = () => studioActions.open("create");
  document.getElementById("room-open")!.onclick = async () => {
    const target = currentDesk();
    if (!target) return;
    const { id: actor, project, machineId } = target;
    // Older Room builds ignore locations. Ask the local device before switching apps.
    const [room, status] = await Promise.all([
      localRoomWorkbench(project),
      fetch(LOCAL_API_BASE + "/plugins/@penguinharness/ema-world-room/status", {
        method: "POST", mode: "same-origin", redirect: "error",
        headers: { "x-ema-room": "2", "x-ema-actor": actor, "x-ema-project": project,
          ...(machineId ? { "x-ema-machine": machineId } : {}) },
      }).then(async res => {
        const data = await res.json();
        return { paired: res.ok && data.paired, message: data.message };
      }).catch(() => null),
    ]);
    if (currentDesk() !== target) return;
    if (!room) return showError("本机应用中心没有可用的「EMA 房间」，请先安装并启用。");
    if (!status?.paired) return showError(status?.message || "请安装或更新这台电脑的 EMA 房间，再重试。");
    const home = new URLSearchParams({ actor, project });
    if (machineId) home.set("s", machineId);
    stopSpeech();
    navigateWorkbench(room, "/home?" + home);
  };
  document.getElementById("btn-save-identity")!.onclick = saveOrCreateIdentity;
  document.getElementById("btn-identity-to-train")!.onclick = saveOrCreateIdentity;
  document.getElementById("confirm-reset")!.onclick = () => {
    if (editing("reset-editor")) void resetChatSession();
  };

  document.getElementById("model-trigger")?.addEventListener("click", () => {
    studioActions.open("model", state.currentId);
  });

  document.getElementById("btn-refresh-archive")?.addEventListener("click", () => {
    void loadPersonaArchive(state.currentId);
  });

  document.getElementById("btn-export-backup")?.addEventListener("click", () => {
    void exportPortableBackup();
  });

  const backup = inputById("input-import-backup")!;
  document.getElementById("choose-import-backup")!.onclick = () => {
    if (editing("import-backup")) backup.click();
  };
  backup.addEventListener("change", () => {
    const file = backup.files?.[0];
    if (!file || !editing("import-backup")) return;
    document.getElementById("import-confirm")!.hidden = false;
    void importPortableBackupFile(file);
  });

  const archiveTabOrder: ArchiveTab[] = ["memory", "loops", "journal", "memos"];
  document.querySelectorAll(".archive-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-archive-tab") as ArchiveTab | null;
      if (tab) switchArchiveTab(tab);
    });
    btn.addEventListener("keydown", (e) => {
      const ke = e as KeyboardEvent;
      const curTab = btn.getAttribute("data-archive-tab") as ArchiveTab | null;
      const idx = curTab ? archiveTabOrder.indexOf(curTab) : -1;
      if (idx < 0) return;
      if (ke.key === "ArrowRight") {
        ke.preventDefault();
        switchArchiveTab(archiveTabOrder[(idx + 1) % archiveTabOrder.length], true);
      } else if (ke.key === "ArrowLeft") {
        ke.preventDefault();
        switchArchiveTab(
          archiveTabOrder[(idx - 1 + archiveTabOrder.length) % archiveTabOrder.length],
          true,
        );
      }
    });
  });

  document.getElementById("btn-add-memory")?.addEventListener("click", addManualMemory);
  document.getElementById("btn-consolidate-memory")?.addEventListener("click", consolidateRecentMemory);

  const input = textAreaById("use-chat-input")!;
  input.addEventListener("input", () => {
    if (state.step === "teacher") cancelPersonaSelection();
  });
  document.getElementById("btn-use-send")?.addEventListener("click", () => {
    const draft = input.value;
    const val = draft.trim();
    if (!val) return;
    if (state.step === "teacher") {
      cancelPersonaSelection();
      if (sendTeacher(val, onTeacherRejected(draft))) input.value = "";
      return;
    }
    if (!currentDesk() || state.chatSending) return;
    input.value = "";
    void sendChatMessage(val);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      document.getElementById("btn-use-send")?.click();
    }
  });

  // Step 4: World Connectors (List Configuration)
  document.getElementById("btn-open-world-catalog")?.addEventListener("click", () => {
    const panel = document.getElementById("world-catalog-panel");
    if (panel) {
      const nextShow = panel.style.display === "none";
      panel.style.display = nextShow ? "block" : "none";
      if (nextShow) renderWorldCatalog();
    }
  });

  document.getElementById("btn-close-world-catalog")?.addEventListener("click", () => {
    const panel = document.getElementById("world-catalog-panel");
    if (panel) panel.style.display = "none";
  });

  // Per-companion spending
  document.getElementById("topbar-budget-pill")?.addEventListener("click", () => {
    studioActions.open("spending", state.currentId);
  });

  // Both shortcuts lead to the same versioned management form, never a write.
  document.querySelectorAll("[data-open-activity]").forEach(button => button.addEventListener("click", () => {
    if (state.step !== "use") return;
    closeInspector();
    studioActions.open("activity", state.currentId);
  }));
  document.getElementById("btn-refresh-activity")?.addEventListener("click", () => {
    void loadActivitySummary();
  });

  // Budget view actions
  document.getElementById("btn-refresh-budget")?.addEventListener("click", () => {
    void loadBudgetSummary();
  });

  bindBudgetEditor();

  document.querySelectorAll("#budget-ledger-filters .budget-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.getAttribute("data-ledger-filter");
      if (f === "all" || f === "leisure" || f === "essential") {
        setBudgetLedgerFilter(f);
      }
    });
  });

  document.getElementById("btn-budget-ledger-more")?.addEventListener("click", () => {
    toggleBudgetLedgerExpanded();
  });

  chooseTeacher();
  loadAvailableModels();
  fetchPersonaCards();
  void fetchPersonasList();

  window.addEventListener("pagehide", () => {
    stopChatRefresh();
    stopActivityRead();
    cancelPersonaSelection();
    closeInspector();
    closeEditor(undefined, false);
    leaveTeacher();
    leaveStage();
  });
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    if (state.step === "teacher") openTeacher();
    if (state.step === "use") {
      renderUseChatStream("refresh");
      void loadChatSession();
      void loadActivitySummary();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopChatRefresh();
      stopActivityRead();
      stopSpeech();
      return;
    }
    retryRemoteRoster();
    if (state.step === "use") {
      void loadChatSession();
      void loadActivitySummary();
    }
  });
}, { once: true });
