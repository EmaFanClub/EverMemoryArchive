import {
  CURRENT_PROJECT_ID,
  apiUrl,
  clearToast,
  escapeHtml,
  imgById,
  inputById,
  selectById,
  showError,
  showToast,
  state,
  textAreaById,
  toErrorMessage,
} from "./state.js";
import {
  invalidatePendingChatActivity,
  loadChatSession,
  renderUseChatStream,
  renderWorkspaceBar,
} from "./chat.js";
import {
  isPersonaModelSaving,
  loadPersonaModel,
  parseModelKey,
  renderModelSelector,
  renderPersonaModelSettings,
} from "./models.js";
import { loadPersonaArchive, renderMemoryDrawer } from "./archive.js";
import { renderTrainView } from "./train.js";
import { loadWorldConfig } from "./worlds.js";
import { loadKernelSnapshot } from "./kernel.js";
import { loadBudgetSummary, loadLifeRhythmSummary } from "./budget.js";
import type { IdentityMode, PersonaDetail, StudioStep } from "./types.js";

export function syncOnboardingMode() {
  const isOnboarding = state.personasLoaded && Array.isArray(state.personas) && state.personas.length === 0;
  const shell = document.querySelector(".ema-shell");
  if (shell) {
    shell.classList.toggle("onboarding-mode", isOnboarding);
  }
  const pill = document.getElementById("onboarding-header-pill");
  if (pill) {
    pill.style.display = isOnboarding ? "inline-flex" : "none";
  }
}

export function switchStep(step: string | null | undefined): void {
  if (!step) return;
  if (state.personasLoaded && Array.isArray(state.personas) && state.personas.length === 0 && step !== "create") {
    step = "create";
  }
  let activeView = step;
  let activeNav = step;
  if (step === "persona") {
    activeView = state.personaSubTab || "create";
    activeNav = "persona";
  } else if (step === "create" || step === "train") {
    state.personaSubTab = step;
    activeView = step;
    activeNav = "persona";
  }

  state.step = activeView as StudioStep;
  document.querySelectorAll(".wf-step").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-step") === activeNav);
  });

  const subnav = document.getElementById("persona-subnav");
  if (subnav) {
    subnav.style.display = activeNav === "persona" ? "flex" : "none";
    subnav.querySelectorAll(".persona-subtab").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-persona-sub") === activeView);
    });
  }

  ["create", "train", "use", "kernel", "world", "budget"].forEach((s) => {
    const view = document.getElementById(`step-${s}`);
    if (view) view.style.display = s === activeView ? "block" : "none";
  });

  const useActions = document.getElementById("topbar-use-actions");
  const trainActions = document.getElementById("topbar-train-actions");
  if (useActions) useActions.style.display = activeView === "use" ? "flex" : "none";
  if (trainActions) trainActions.style.display = activeView === "train" ? "flex" : "none";

  if (activeView === "kernel") {
    void loadKernelSnapshot();
  } else if (activeView === "world") {
    loadWorldConfig();
  } else if (activeView === "create" && state.identityMode !== "create") {
    void loadLifeRhythmSummary();
  } else if (activeView === "budget") {
    loadBudgetSummary();
  }
}

export function closeCompanionDropdown() {
  const dd = document.getElementById("companion-dropdown");
  const trig = document.getElementById("companion-trigger");
  if (dd) dd.style.display = "none";
  if (trig) {
    trig.classList.remove("open");
    trig.setAttribute("aria-expanded", "false");
  }
}

export function toggleCompanionDropdown() {
  const dd = document.getElementById("companion-dropdown");
  const trig = document.getElementById("companion-trigger");
  if (!dd) return;
  const isOpen = dd.style.display !== "none";
  if (isOpen) {
    closeCompanionDropdown();
  } else {
    renderCompanionDropdown();
    dd.style.display = "flex";
    if (trig) {
      trig.classList.add("open");
      trig.setAttribute("aria-expanded", "true");
    }
  }
}

export function renderCompanionDropdown() {
  const listEl = document.getElementById("companion-dropdown-list");
  if (!listEl) return;

  listEl.innerHTML = state.personas
    .map((p) => {
      const isActive = p.id === state.currentId;
      const avatarSrc =
        (isActive && state.persona?.avatarDataUrl) ||
        p.avatarDataUrl ||
        "./icon.svg";
      return `
        <button class="companion-option ${isActive ? "active" : ""}" data-persona-id="${escapeHtml(p.id)}" role="option" aria-selected="${isActive}" type="button">
          <div class="companion-option-left">
            <img class="companion-option-avatar" src="${escapeHtml(avatarSrc)}" alt="" onerror="this.src='./icon.svg'">
            <div class="companion-option-text">
              <span class="companion-option-name">${escapeHtml(p.name || p.id)}</span>
              <span class="companion-option-id">${escapeHtml(p.id)}</span>
            </div>
          </div>
          ${isActive ? '<span class="companion-option-check">✓</span>' : ""}
        </button>
      `;
    })
    .join("");

  listEl.querySelectorAll(".companion-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-persona-id");
      closeCompanionDropdown();
      const activeOrLoadingId = state.loadingPersonaId || state.currentId;
      if (pid && pid !== activeOrLoadingId) {
        void loadPersona(pid);
      }
    });
  });
}

export async function fetchPersonaCards() {
  try {
    const res = await fetch(apiUrl("persona-cards"));
    if (!res.ok) return;
    const data = await res.json();
    state.personaCards = Array.isArray(data.cards) ? data.cards : [];
    renderPersonaCardsSection();
  } catch {
    // Ignore transient catalog load failure
  }
}

export function renderPersonaCardsSection() {
  const section = document.getElementById("persona-cards-section");
  const grid = document.getElementById("persona-cards-grid");
  const titleEl = section?.querySelector(".persona-cards-header .field-label");
  if (!section || !grid) return;

  if (state.personaCards.length === 0) {
    section.style.display = "none";
    return;
  }

  if (titleEl) {
    titleEl.textContent =
      state.identityMode === "edit" && state.currentId
        ? `角色卡插件库（可套用到「${state.currentId}」并保留记忆与对话）`
        : "从角色卡导入";
  }

  section.style.display = "flex";
  grid.innerHTML = state.personaCards
    .map((card) => {
      const av = escapeHtml(card.avatarDataUrl || "./icon.svg");
      const name = escapeHtml(card.displayName || card.name || card.id);
      const desc = escapeHtml(card.description || card.id);
      const idAttr = escapeHtml(card.id);
      let btn = "";
      if (state.identityMode === "edit" && state.currentId) {
        btn = `<button class="btn btn-secondary btn-sm persona-card-action" type="button" data-apply-card="${idAttr}">套用角色卡</button>`;
        if (card.imported && card.id !== state.currentId) {
          btn += ` <button class="btn btn-ghost btn-sm persona-card-action" type="button" data-open-persona="${idAttr}">切换</button>`;
        }
      } else {
        btn = card.imported
          ? `<button class="btn btn-ghost btn-sm persona-card-action" type="button" data-open-persona="${idAttr}">打开</button>`
          : `<button class="btn btn-secondary btn-sm persona-card-action" type="button" data-import-card="${idAttr}">导入</button>`;
      }
      return `<div class="persona-card-tile" data-card-id="${idAttr}">
        <img class="persona-card-avatar" src="${av}" alt="">
        <div class="persona-card-meta">
          <div class="persona-card-name">${name}</div>
          <div class="persona-card-desc" title="${desc}">${desc}</div>
        </div>
        ${btn}
      </div>`;
    })
    .join("");

  grid.querySelectorAll<HTMLButtonElement>("[data-import-card]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.getAttribute("data-import-card");
      if (cid) void importBuiltinCard(cid, btn);
    });
  });

  grid.querySelectorAll<HTMLButtonElement>("[data-apply-card]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.getAttribute("data-apply-card");
      if (cid && state.currentId) void applyBuiltinCardToCurrent(cid, state.currentId, btn);
    });
  });

  grid.querySelectorAll("[data-open-persona]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.getAttribute("data-open-persona");
      if (!pid) return;
      setIdentityMode("edit");
      await loadPersona(pid);
      switchStep("use");
    });
  });
}


export async function applyBuiltinCardToCurrent(
  cardId: string,
  targetId: string,
  triggerBtn: HTMLButtonElement | null,
): Promise<void> {
  const card = state.personaCards.find((c) => c.id === cardId);
  const cardLabel = card?.name || cardId;
  if (
    typeof window !== "undefined" &&
    typeof window.confirm === "function" &&
    !window.confirm(`确定将角色卡「${cardLabel}」套用到当前角色「${targetId}」吗？\n这将更新人设、头像与剧本，但会完整保留现有记忆、对话与世界状态。`)
  ) {
    return;
  }
  clearToast();
  const origText = triggerBtn ? triggerBtn.textContent : "";
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "套用中...";
  }
  try {
    const res = await fetch(apiUrl("persona/apply-card"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId, targetId, projectId: CURRENT_PROJECT_ID }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    await fetchPersonaCards();
    await fetchPersonasList(data.id || targetId);
    const label = data.persona?.profile?.displayName || data.id || targetId;
    showToast(`已为「${label}」套用角色卡（记忆与对话已保留）`);
  } catch (err) {
    showError(`套用角色卡失败: ${toErrorMessage(err)}`);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText || "套用角色卡";
    }
  }
}

export async function importBuiltinCard(
  cardId: string,
  triggerBtn: HTMLButtonElement | null,
): Promise<void> {
  clearToast();
  const origText = triggerBtn ? triggerBtn.textContent : "";
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "导入中...";
  }
  try {
    const res = await fetch(apiUrl("persona/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId, projectId: CURRENT_PROJECT_ID }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    setIdentityMode("edit");
    await fetchPersonaCards();
    await fetchPersonasList(data.id || cardId);
    switchStep("use");
    const label = data.persona?.profile?.displayName || data.id || cardId;
    showToast(`已导入角色卡「${label}」`);
  } catch (err) {
    showError(`导入角色卡失败: ${toErrorMessage(err)}`);
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText || "导入";
    }
  }
}

export async function fetchPersonasList(preferredId?: string): Promise<void> {
  try {
    const res = await fetch(apiUrl("personas"));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.personas = data.personas || [];
    state.personasLoaded = true;

    const select = document.getElementById("companion-select");
    if (select) {
      select.innerHTML = state.personas
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`)
        .join("");
    }

    syncOnboardingMode();
    if (state.personas.length === 0) {
      setIdentityMode("create");
      switchStep("create");
      return;
    }

    const targetId =
      preferredId && state.personas.some((p) => p.id === preferredId)
        ? preferredId
        : state.personas.some((p) => p.id === state.currentId)
          ? state.currentId
          : state.personas[0].id;

    await loadPersona(targetId);
  } catch (err) {
    showError(`加载角色列表失败: ${toErrorMessage(err)}`);
  }
}

export async function loadPersona(personaId: string): Promise<void> {
  clearToast();
  if (state.personaAbortController) {
    state.personaAbortController.abort();
  }
  if (state.personaModelAbortController) {
    state.personaModelAbortController.abort();
    state.personaModelAbortController = null;
  }
  invalidatePendingChatActivity();
  const controller = new AbortController();
  state.personaAbortController = controller;
  state.loadingPersonaId = personaId;
  const reqSeq = ++state.personaRequestSeq;

  try {
    const res = await fetch(apiUrl(`persona?id=${encodeURIComponent(personaId)}`), {
      signal: controller.signal,
    });
    const data = await res.json();
    if (reqSeq !== state.personaRequestSeq) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const persona: PersonaDetail = data.persona;
    state.currentId = personaId;
    state.persona = persona;
    state.chat = null;
    state.expandedOsIds.clear();
    renderUseChatStream();

    if (!isPersonaModelSaving(personaId)) {
      if (persona.model?.provider && persona.model?.modelId) {
        state.selectedModel = {
          provider: persona.model.provider,
          modelId: persona.model.modelId,
        };
        state.personaModelSource = "configured";
      } else if (state.recommendedModel) {
        state.selectedModel = {
          provider: state.recommendedModel.provider,
          modelId: state.recommendedModel.modelId,
        };
        state.personaModelSource = "recommended";
      } else if (state.models[0]) {
        state.selectedModel = {
          provider: state.models[0].provider,
          modelId: state.models[0].modelId,
        };
        state.personaModelSource = "fallback";
      } else {
        state.selectedModel = null;
        state.personaModelSource = null;
      }

      if (persona.lightModel?.provider && persona.lightModel?.modelId) {
        state.selectedLightModel = {
          provider: persona.lightModel.provider,
          modelId: persona.lightModel.modelId,
        };
        state.personaLightModelSource = "configured";
      } else {
        state.selectedLightModel = null;
        if (state.recommendedLight) {
          state.personaLightModelSource = "auto_light";
        } else if (state.recommendedModel) {
          state.personaLightModelSource = "recommended";
        } else if (state.models[0]) {
          state.personaLightModelSource = "fallback";
        } else {
          state.personaLightModelSource = null;
        }
      }
    }
    renderModelSelector();
    renderPersonaModelSettings();

    const select = selectById("companion-select");
    if (select) select.value = personaId;

    const navAv = imgById("nav-avatar");
    if (navAv) {
      navAv.src = persona.avatarDataUrl || "./icon.svg";
    }

    const navName = document.getElementById("nav-companion-name");
    if (navName) {
      const pEntry = state.personas.find((p) => p.id === personaId);
      navName.textContent =
        persona.profile?.displayName ||
        persona.profile?.name ||
        pEntry?.name ||
        personaId;
    }

    renderCompanionDropdown();

    if (state.identityMode === "edit") {
      populateIdentityFormFromPersona(persona);
    }
    renderPersonaCardsSection();

    renderTrainView();
    state.archiveRequestSeq += 1;
    if (state.archiveAbortController) {
      state.archiveAbortController.abort();
      state.archiveAbortController = null;
    }
    state.archive = null;
    state.archivePersonaId = personaId;
    state.editingSceneId = null;
    renderMemoryDrawer();
    const drawer = document.getElementById("memory-drawer");
    if (drawer && drawer.style.display !== "none") {
      void loadPersonaArchive(personaId);
    }
    renderWorkspaceBar();
    if (state.step === "world") {
      await loadWorldConfig();
      if (reqSeq !== state.personaRequestSeq || state.currentId !== personaId) return;
    } else if (state.step === "create" && state.identityMode !== "create") {
      void loadLifeRhythmSummary();
    }
    await Promise.all([loadPersonaModel(personaId), loadChatSession(personaId)]);
    if (reqSeq !== state.personaRequestSeq || state.currentId !== personaId) return;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    if (reqSeq !== state.personaRequestSeq) return;
    showError(`加载角色失败: ${toErrorMessage(err)}`);
  } finally {
    if (reqSeq === state.personaRequestSeq) {
      state.loadingPersonaId = null;
    }
  }
}

/* ============================================================================
 * STEP 1: CREATE / IDENTITY (4 Essential Fields)
 * ========================================================================== */

export function setIdentityMode(mode: IdentityMode): void {
  state.identityMode = mode;
  document.getElementById("btn-mode-edit")?.classList.toggle("active", mode === "edit");
  document.getElementById("btn-mode-create")?.classList.toggle("active", mode === "create");

  const idInput = inputById("input-persona-id");
  const nameInput = inputById("input-persona-name");
  const ownerInput = inputById("input-persona-owner");
  const heading = document.getElementById("identity-heading");
  const nextBtn = document.getElementById("btn-identity-to-train");
  const saveBtn = document.getElementById("btn-save-identity");

  if (mode === "create") {
    if (idInput) idInput.removeAttribute("readonly");
    if (heading) heading.textContent = "新建角色";
    if (nextBtn) nextBtn.textContent = "创建并进入下一步";
    if (saveBtn) saveBtn.style.display = "none";

    if (nameInput) nameInput.value = "";
    if (idInput) idInput.value = "";
    if (ownerInput) ownerInput.value = "主人";
    state.pendingCreateAvatarDataUrl = null;
    state.createModel = null;
    state.createModelPreset = false;
    const av = imgById("identity-avatar-preview");
    if (av) av.src = "./icon.svg";
  } else {
    if (idInput) idInput.setAttribute("readonly", "readonly");
    if (heading) heading.textContent = "基础身份";
    if (nextBtn) nextBtn.textContent = "下一步";
    if (saveBtn) saveBtn.style.display = "inline-flex";
    if (state.persona) populateIdentityFormFromPersona(state.persona);
  }
  const editBtn = document.getElementById("btn-mode-edit");
  if (editBtn) {
    editBtn.style.display = state.personas.length === 0 ? "none" : "";
  }
  const rhythmCard = document.getElementById("persona-rhythm-card");
  if (rhythmCard) {
    const showRhythm = mode === "edit" && state.personas.length > 0;
    rhythmCard.style.display = showRhythm ? "flex" : "none";
    if (showRhythm) {
      void loadLifeRhythmSummary();
    }
  }
  renderPersonaCardsSection();
  renderPersonaModelSettings();
  renderModelSelector();
}

export function populateIdentityFormFromPersona(p: PersonaDetail | null | undefined): void {
  if (!p || !p.profile) return;
  const prof = p.profile;
  const nameInput = inputById("input-persona-name");
  const idInput = inputById("input-persona-id");
  const ownerInput = inputById("input-persona-owner");
  if (nameInput) nameInput.value = prof.displayName || prof.name || p.id;
  if (idInput) idInput.value = p.id;
  if (ownerInput) ownerInput.value = String(prof.owner || "主人");

  // Populate progressive traits fields in Step 2 (Train)
  const sumEl = textAreaById("input-persona-summary") || inputById("input-persona-summary");
  const toneEl = inputById("input-persona-tone");
  const traitsEl = textAreaById("input-persona-traits") || inputById("input-persona-traits");
  if (sumEl) sumEl.value = String(prof.summary || "");
  if (toneEl) toneEl.value = String(prof.tone || "");
  if (traitsEl) {
    const traitsObj = (prof.traits && typeof prof.traits === "object" ? prof.traits : {}) as Record<string, unknown>;
    traitsEl.value = Object.values(traitsObj).map(String).join("\n");
  }

  const av = imgById("identity-avatar-preview");
  if (av) av.src = p.avatarDataUrl || "./icon.svg";
}

export async function saveOrCreateIdentity(nextStepAfter: StudioStep | null): Promise<void> {
  const name = (inputById("input-persona-name")?.value || "").trim();
  const id = (inputById("input-persona-id")?.value || "").trim();
  const owner = (inputById("input-persona-owner")?.value || "").trim() || "你";

  if (!name) {
    showError("请填写「对方是谁」");
    return;
  }

  try {
    if (state.identityMode === "create") {
      if (!id) {
        showError("请填写「对方 ID」");
        return;
      }
      const initModel =
        state.createModel || parseModelKey(selectById("select-persona-model")?.value || "");
      const res = await fetch(apiUrl("persona/create"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name,
          owner,
          projectId: CURRENT_PROJECT_ID,
          avatarDataUrl: state.pendingCreateAvatarDataUrl || undefined,
          ...(initModel ? { provider: initModel.provider, modelId: initModel.modelId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      showToast(`已创建角色 ${name}`);
      state.identityMode = "edit";
      setIdentityMode("edit");
      await fetchPersonaCards();
      await fetchPersonasList(data.persona.id);
    } else {
      const res = await fetch(apiUrl("persona/profile"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: state.currentId,
          displayName: name,
          owner,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      showToast("基础身份已保存");
      await fetchPersonasList(state.currentId);
    }

    if (nextStepAfter) {
      switchStep(nextStepAfter);
    }
  } catch (err) {
    showError(toErrorMessage(err));
  }
}

