import { buttonById, inputById, selectById, state, textAreaById } from "./state.js";
import {
  closeModelDropdown,
  loadAvailableModels,
  onPersonaLightModelSelectChange,
  onPersonaModelSelectChange,
  savePersonaModelFromSettings,
} from "./models.js";
import {
  closeCompanionDropdown,
  fetchPersonaCards,
  fetchPersonasList,
  loadPersona,
  saveOrCreateIdentity,
  setIdentityMode,
  switchStep,
  toggleCompanionDropdown,
} from "./personas.js";
import {
  createPlayscriptSession,
  renderTrainSessionsList,
  startTrainingSession,
  syncAndTrainPersona,
} from "./train.js";
import {
  renderUseChatStream,
  resetChatSession,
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
import { renderWorldCatalog } from "./worlds.js";
import { bindKernelControls } from "./kernel.js";
import { initAvatarCropper } from "./cropper.js";
import {
  flushBudgetAutoSave,
  loadBudgetSummary,
  loadLifeRhythmSummary,
  onDailyRmbCapInput,
  scheduleBudgetAutoSave,
  setBudgetLedgerFilter,
  toggleBudgetLedgerExpanded,
} from "./budget.js";
import type { ArchiveTab, SessionFilter } from "./types.js";

document.addEventListener("DOMContentLoaded", () => {
  bindKernelControls();
  // Top workflow step navigation
  document.querySelectorAll(".wf-step").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchStep(btn.getAttribute("data-step"));
    });
  });

  // Companion trigger & custom dropdown
  document.getElementById("companion-trigger")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleCompanionDropdown();
  });

  document.addEventListener("click", (e) => {
    const wrap = document.getElementById("companion-menu-wrap");
    if (wrap && e.target instanceof Node && !wrap.contains(e.target)) {
      closeCompanionDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCompanionDropdown();
    }
  });

  // Companion selector (hidden fallback)
  selectById("companion-select")?.addEventListener("change", (e) => {
    const target = e.target as HTMLSelectElement | null;
    if (target?.value) void loadPersona(target.value);
  });

  // Quick "New Companion" button in companion dropdown
  document.getElementById("btn-new-companion")?.addEventListener("click", () => {
    closeCompanionDropdown();
    setIdentityMode("create");
    switchStep("create");
  });

  // Step 1: Identity mode buttons
  document.getElementById("btn-mode-edit")?.addEventListener("click", () => setIdentityMode("edit"));
  document.getElementById("btn-mode-create")?.addEventListener("click", () => setIdentityMode("create"));


  initAvatarCropper();

  selectById("select-persona-model")?.addEventListener("change", () => {
    onPersonaModelSelectChange();
  });
  selectById("select-persona-light-model")?.addEventListener("change", () => {
    onPersonaLightModelSelectChange();
  });
  document.getElementById("btn-save-persona-model")?.addEventListener("click", () => {
    void savePersonaModelFromSettings();
  });

  document.getElementById("btn-save-identity")?.addEventListener("click", () => saveOrCreateIdentity(null));
  document.getElementById("btn-identity-to-train")?.addEventListener("click", () => saveOrCreateIdentity("train"));
  document.getElementById("btn-identity-to-use")?.addEventListener("click", () => saveOrCreateIdentity("use"));

  // Step 2: Sessions, Skills, Epochs, Scores & Artifacts
  document.querySelectorAll("[data-session-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const filter = btn.getAttribute("data-session-filter");
      state.sessionFilter = (filter === "playscript" || filter === "training" ? filter : "all") as SessionFilter;
      document.querySelectorAll("[data-session-filter]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderTrainSessionsList();
    });
  });

  document.getElementById("btn-toggle-new-playscript")?.addEventListener("click", () => {
    const drawer = document.getElementById("new-playscript-drawer");
    if (drawer) {
      const nextShow = drawer.style.display === "none";
      drawer.style.display = nextShow ? "flex" : "none";
      if (nextShow) {
        document.getElementById("new-playscript-prompt")?.focus();
      }
    }
  });

  document.getElementById("btn-cancel-playscript")?.addEventListener("click", () => {
    const drawer = document.getElementById("new-playscript-drawer");
    if (drawer) drawer.style.display = "none";
  });

  document.getElementById("btn-create-playscript")?.addEventListener("click", createPlayscriptSession);
  document.getElementById("new-playscript-prompt")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      createPlayscriptSession();
    }
  });

  document.querySelectorAll("[data-epochs]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedEpochs = Number(btn.getAttribute("data-epochs")) || 1;
      document.querySelectorAll("[data-epochs]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
    });
  });

  document.getElementById("btn-start-training")?.addEventListener("click", startTrainingSession);
  document.getElementById("btn-sync-persona")?.addEventListener("click", syncAndTrainPersona);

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

  document.getElementById("btn-open-model-settings")?.addEventListener("click", () => {
    closeModelDropdown();
    if (state.personas.length > 0 && state.identityMode !== "edit") {
      setIdentityMode("edit");
    }
    switchStep("create");
    const card = document.getElementById("persona-model-card");
    if (card) {
      const reduceMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      card.classList.add("is-highlighted");
      setTimeout(() => card.classList.remove("is-highlighted"), 1200);
    }
    selectById("select-persona-model")?.focus();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModelDropdown();
  });

  const toggleShowOs = inputById("toggle-show-os");
  if (toggleShowOs) {
    toggleShowOs.checked = state.showOsByDefault;
    toggleShowOs.addEventListener("change", (e) => {
      const target = e.target as HTMLInputElement | null;
      state.showOsByDefault = Boolean(target?.checked);
      renderUseChatStream();
    });
  }

  document.getElementById("btn-reset-chat")?.addEventListener("click", resetChatSession);

  document.getElementById("btn-toggle-memory")?.addEventListener("click", () => {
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
    const ed = document.getElementById("workspace-editor");
    if (ed) ed.style.display = ed.style.display === "none" ? "flex" : "none";
  });

  document.getElementById("btn-save-workspace")?.addEventListener("click", saveWorkspaceConfig);

  document.querySelectorAll(".prompt-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const prompt = chip.getAttribute("data-prompt");
      if (prompt) void sendChatMessage(prompt);
    });
  });

  document.getElementById("btn-use-send")?.addEventListener("click", () => {
    const input = textAreaById("use-chat-input") || inputById("use-chat-input");
    if (!input) return;
    const val = input.value.trim();
    if (!val) return;
    input.value = "";
    void sendChatMessage(val);
  });

  document.getElementById("use-chat-input")?.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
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
      if (sub === "create" || sub === "train") {
        switchStep(sub);
      }
    });
  });

  // Topbar Budget Pill -> jump straight to Budget view
  document.getElementById("topbar-budget-pill")?.addEventListener("click", () => {
    switchStep("budget");
  });

  // World Autonomous Life Rhythm refresh
  document.getElementById("btn-refresh-activity")?.addEventListener("click", () => {
    void loadLifeRhythmSummary();
  });

  // Budget view actions
  document.getElementById("btn-refresh-budget")?.addEventListener("click", () => {
    void loadBudgetSummary();
  });

  const wireInlineCap = (id: string, kind: "essential" | "leisure" | "image_gen"): void => {
    const el = inputById(id);
    if (!el) return;
    el.addEventListener("input", () => onDailyRmbCapInput(kind));
    el.addEventListener("blur", () => flushBudgetAutoSave());
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        el.blur();
      }
    });
  };
  wireInlineCap("input-ess-daily-rmb", "essential");
  wireInlineCap("input-leis-daily-rmb", "leisure");
  wireInlineCap("input-img-daily-rmb", "image_gen");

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
        scheduleBudgetAutoSave(250);
      }
    });
  });

  document
    .querySelectorAll("#budget-advanced-details input, #budget-advanced-details select")
    .forEach((el) => {
      el.addEventListener("change", () => {
        scheduleBudgetAutoSave(400);
      });
    });

  document.querySelectorAll("#budget-ledger-filters .budget-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.getAttribute("data-ledger-filter");
      if (f === "all" || f === "leisure" || f === "essential" || f === "image_gen") {
        setBudgetLedgerFilter(f);
      }
    });
  });

  document.getElementById("btn-budget-ledger-more")?.addEventListener("click", () => {
    toggleBudgetLedgerExpanded();
  });

  // Initial load (0 personas automatically opens Step 1 onboarding with built-in card catalog)
  loadAvailableModels();
  fetchPersonaCards();
  fetchPersonasList();
  setTimeout(() => {
    void loadBudgetSummary({ silent: true });
  }, 600);
});
