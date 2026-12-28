import { mount } from "./view.js";
import { bindVoiceSetup } from "./voice-setup.js";
import { sendTeacher } from "./teacher.js";
import { buttonById, inputById, selectById, state, textAreaById } from "./state.js";
import { leaveStage, stopSpeech } from "./sound-stage.js";
import { closeModelDropdown, loadAvailableModels } from "./models.js";
import {
  cancelPersonaSelection,
  choosePersona,
  chooseTeacher,
  closeCompanionDropdown,
  fetchPersonaCards,
  fetchPersonasList,
  saveOrCreateIdentity,
  setIdentityMode,
  switchStep,
  syncTeacher,
  toggleCompanionDropdown,
} from "./personas.js";
import {
  renderUseChatStream,
  resetChatSession,
  onTeacherRejected,
  saveWorkspaceConfig,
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
    await mount();
  } catch {
    const error = document.getElementById("error-banner") ?? document.body.appendChild(document.createElement("p"));
    error.setAttribute("role", "alert");
    error.textContent = "无法加载 Ema 界面，请刷新后重试。";
    error.style.display = "block";
    return;
  }
  bindTrajectory();
  bindVoiceSetup();
  // Companion tools share one pane.
  document.querySelectorAll(".wf-step").forEach((btn) => {
    btn.addEventListener("click", () => {
      const step = btn.getAttribute("data-step");
      if (step === "teacher") chooseTeacher();
      else switchStep(step);
    });
  });

  // Conversation rail
  document.getElementById("companion-trigger")?.addEventListener("click", (e) => {
    e.stopPropagation();
    document.querySelector<HTMLDetailsElement>("#studio-more")!.open = false;
    toggleCompanionDropdown();
  });

  document.addEventListener("click", (e) => {
    const wrap = document.getElementById("companion-menu-wrap");
    if (wrap && e.target instanceof Node && !wrap.contains(e.target)) {
      closeCompanionDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && rail.classList.contains("open")) {
      closeRail();
    }
  });

  // Companion selector (hidden fallback)
  selectById("companion-select")?.addEventListener("change", (e) => {
    const target = e.target as HTMLSelectElement | null;
    if (target?.value) void choosePersona(target.value);
  });

  const more = document.querySelector<HTMLDetailsElement>("#studio-more")!;
  const rail = document.getElementById("companion-trigger")!;
  const closeRail = () => { closeCompanionDropdown(); rail.focus(); };
  document.getElementById("companion-menu-wrap")!.addEventListener("focusout", e => {
    if (e.relatedTarget instanceof Node && !(e.currentTarget as Element).contains(e.relatedTarget)) closeCompanionDropdown();
  });
  document.getElementById("close-rail")!.onclick = closeRail;
  document.getElementById("pick-teacher")!.onclick = chooseTeacher;
  document.getElementById("teacher-open")!.onclick = chooseTeacher;
  const manualCreate = () => {
    closeCompanionDropdown();
    setIdentityMode("create");
    switchStep("create");
  };
  document.getElementById("btn-new-companion")!.onclick = manualCreate;
  document.getElementById("manual-create")!.onclick = manualCreate;
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && more.open) { more.open = false; more.querySelector("summary")?.focus(); }
  });
  document.addEventListener("click", e => {
    if (!(e.target instanceof Element) || !more.contains(e.target) || e.target.closest("button")) more.open = false;
  });

  // Step 1: Identity mode buttons
  document.getElementById("btn-mode-edit")?.addEventListener("click", () => setIdentityMode("edit"));
  document.getElementById("btn-mode-create")?.addEventListener("click", () => setIdentityMode("create"));


  initAvatarCropper();

  document.getElementById("btn-save-identity")?.addEventListener("click", () => saveOrCreateIdentity(null));
  document.getElementById("btn-identity-to-train")?.addEventListener("click", () => saveOrCreateIdentity("train"));
  document.getElementById("btn-identity-to-use")?.addEventListener("click", () => saveOrCreateIdentity("use"));

  document.getElementById("btn-artifact-close")?.addEventListener("click", () => {
    const modal = document.getElementById("artifact-preview-modal");
    if (modal) modal.style.display = "none";
  });
  document.getElementById("artifact-preview-modal")?.addEventListener("click", (e) => {
    if (e.target instanceof HTMLElement && e.target.id === "artifact-preview-modal") {
      e.target.style.display = "none";
    }
  });

  // Step 3: Use (Model picker popover inside composer footer, Chat, OS toggle, Workspace, Memory drawer)
  document.getElementById("model-trigger")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const dd = document.getElementById("model-dropdown");
    const trig = buttonById("model-trigger");
    if (!dd || !trig || trig.disabled) return;
    const isOpen = dd.style.display !== "none";
    if (isOpen) {
      closeModelDropdown();
    } else {
      dd.style.display = "block";
      trig.classList.add("open");
      trig.setAttribute("aria-expanded", "true");
    }
  });

  document.addEventListener("click", (e) => {
    const wrap = document.getElementById("model-picker-wrap");
    if (wrap && e.target instanceof Node && !wrap.contains(e.target)) {
      closeModelDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModelDropdown();
  });

  inputById("toggle-show-os")?.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement | null;
    state.showOsByDefault = Boolean(target?.checked);
    state.osToggleIds.clear();
    renderUseChatStream();
  });

  document.getElementById("btn-reset-chat")?.addEventListener("click", resetChatSession);

  document.getElementById("btn-toggle-memory")?.addEventListener("click", () => {
    if (state.step !== "use") return;
    const drawer = document.getElementById("memory-drawer");
    if (drawer) {
      const willOpen = drawer.style.display === "none";
      drawer.style.display = willOpen ? "flex" : "none";
      if (willOpen) {
        void loadPersonaArchive(state.currentId);
      }
    }
  });

  document.getElementById("btn-close-memory")?.addEventListener("click", () => {
    const drawer = document.getElementById("memory-drawer");
    if (drawer) drawer.style.display = "none";
  });

  document.getElementById("btn-refresh-archive")?.addEventListener("click", () => {
    void loadPersonaArchive(state.currentId);
  });

  document.getElementById("btn-export-backup")?.addEventListener("click", () => {
    void exportPortableBackup();
  });

  document.getElementById("btn-import-backup")?.addEventListener("click", () => {
    const inp = inputById("input-import-backup");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  });

  inputById("input-import-backup")?.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement | null;
    const file = target?.files?.[0];
    if (file) void importPortableBackupFile(file);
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

  document.getElementById("btn-toggle-workspace")?.addEventListener("click", () => {
    if (state.step !== "use") return;
    const ed = document.getElementById("workspace-editor");
    if (ed) ed.style.display = ed.style.display === "none" ? "flex" : "none";
  });

  document.getElementById("btn-save-workspace")?.addEventListener("click", saveWorkspaceConfig);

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

  // Unified Persona sub-tabs
  document.querySelectorAll(".persona-subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sub = btn.getAttribute("data-persona-sub");
      if (sub === "create" || sub === "origin" || sub === "train") {
        switchStep(sub);
      }
    });
  });

  // Per-companion spending
  document.getElementById("topbar-budget-pill")?.addEventListener("click", () => {
    switchStep("budget");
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

  switchStep("teacher");
  loadAvailableModels();
  fetchPersonaCards();
  void fetchPersonasList();

  window.addEventListener("pagehide", () => {
    cancelPersonaSelection();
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
