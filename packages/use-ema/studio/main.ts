import { mount } from "./view.js";
import { sendTeacher } from "./teacher.js";
import { editing, inputById, selectById, state, textAreaById } from "./state.js";
import { leaveStage, stopSpeech } from "./sound-stage.js";
import { loadAvailableModels } from "./models.js";
import { closeEditor, closeInspector, openEditor } from "./panels.js";
import {
  cancelPersonaSelection,
  choosePersona,
  chooseTeacher,
  closeCompanionDropdown,
  fetchPersonaCards,
  fetchPersonasList,
  saveOrCreateIdentity,
  studioActions,
  syncTeacher,
  toggleCompanionDropdown,
} from "./personas.js";
import {
  renderUseChatStream,
  onTeacherRejected,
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
import {
  saveBudgetField,
  loadBudgetSummary,
  loadActivitySummary,
  onDailyRmbCapInput,
  saveBudgetPolicy,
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
  const dismissEditor = () => { cancelPersonaSelection(); closeEditor(); };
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

  // Companion selector (hidden fallback)
  selectById("companion-select")?.addEventListener("change", (e) => {
    const target = e.target as HTMLSelectElement | null;
    if (target?.value) void choosePersona(target.value);
  });

  document.getElementById("pick-teacher")!.onclick = chooseTeacher;
  document.getElementById("teacher-open")!.onclick = chooseTeacher;
  document.getElementById("btn-new-companion")!.onclick = () => studioActions.open("create");

  document.getElementById("btn-save-identity")!.onclick = saveOrCreateIdentity;
  document.getElementById("btn-identity-to-train")!.onclick = saveOrCreateIdentity;

  document.getElementById("model-trigger")?.addEventListener("click", () => {
    studioActions.open("model", state.currentId);
  });

  document.getElementById("btn-refresh-archive")?.addEventListener("click", () => {
    void loadPersonaArchive(state.currentId);
  });

  document.getElementById("btn-export-backup")?.addEventListener("click", () => {
    void exportPortableBackup();
  });

  inputById("input-import-backup")?.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement | null;
    const file = target?.files?.[0];
    if (!target || !file) return;
    target.value = "";
    cancelPersonaSelection();
    openEditor("import-backup", "从备份导入", () => {
      void importPortableBackupFile(file);
      return () => document.querySelector<HTMLFormElement>("#import-backup")!.reset();
    });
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
    if (!state.currentId || state.step !== "use" || state.chatSending) return;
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

  // World Activity refresh
  document.getElementById("btn-refresh-activity")?.addEventListener("click", () => {
    void loadActivitySummary();
  });

  // Budget view actions
  document.getElementById("btn-refresh-budget")?.addEventListener("click", () => {
    void loadBudgetSummary();
  });

  const wireInlineCap = (id: string, kind: "essential" | "leisure"): void => {
    const el = inputById(id);
    if (!el) return;
    el.addEventListener("input", () => onDailyRmbCapInput(kind));
    el.addEventListener("change", () => saveBudgetField(el));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        el.blur();
      }
    });
  };
  wireInlineCap("input-ess-daily-rmb", "essential");
  wireInlineCap("input-leis-daily-rmb", "leisure");

  document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-budget-mode");
      if (mode) {
        state.budgetMode = mode;
        document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-budget-mode") === mode);
        });
        const modeSummary = document.getElementById("budget-mode-summary");
        if (modeSummary) modeSummary.textContent = btn.textContent || mode;
        void saveBudgetPolicy({ mode });
      }
    });
  });

  document
    .querySelectorAll<HTMLInputElement | HTMLSelectElement>("#budget-advanced-details input, #budget-advanced-details select")
    .forEach((el) => {
      el.addEventListener("change", () => saveBudgetField(el));
    });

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
    cancelPersonaSelection();
    closeInspector();
    closeEditor(undefined, false);
    syncTeacher(false);
    leaveStage();
  });
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    if (state.step === "teacher") syncTeacher(true);
    if (state.step === "use") renderUseChatStream();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopSpeech(); });
}, { once: true });
