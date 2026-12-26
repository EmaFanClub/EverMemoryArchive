import {loadOrigin,leaveOrigin} from "./origin.js";
import { placeTeacherEntry } from "./teacher-session.js";
import {
  CURRENT_PROJECT_ID,
  apiUrl,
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
import { switchComposer, loadChatSession, renderUseChatStream, renderWorkspaceBar } from "./chat.js";
import { leaveStage } from "./sound-stage.js";
import { loadTrajectory, resetTrajectory } from "./trajectory.js";
import { loadPersonaArchive, renderMemoryDrawer } from "./archive.js";
import { renderTrainView } from "./train.js";
import { loadWorldConfig, stopWorldPolling } from "./worlds.js";
import { loadBudgetSummary, refreshCurrentSpending, loadActivitySummary } from "./budget.js";
import type { IdentityMode, PersonaDetail, StudioStep } from "./types.js";

export function syncOnboardingMode() {
  const isOnboarding = state.personasLoaded && Array.isArray(state.personas) && state.personas.length === 0;
  const shell = document.querySelector(".ema-shell");
  if (shell) {
    shell.classList.toggle("onboarding-mode", isOnboarding);
  }
}

export function switchStep(step: string | null | undefined): void {
  if (!step) return;
  if (!state.currentId && step !== "teacher" && step !== "create") step = "teacher";
  let activeView = step;
  let activeNav = step;
  if (step === "persona") {
    activeView = state.personaSubTab || "create";
    activeNav = "persona";
  } else if (step === "create" || step === "origin" || step === "train") {
    state.personaSubTab = step;
    activeView = step;
    activeNav = "persona";
  }

  state.step = activeView as StudioStep;
  if (state.step === "use") document.getElementById("studio-more")?.removeAttribute("open");
  refreshHeader();
  if (activeView !== "use") leaveStage();
  else if (state.currentId) renderUseChatStream();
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

  ["teacher", "create", "origin", "train", "use", "trajectory", "world", "budget"].forEach((s) => {
    const view = document.getElementById(`step-${s}`);
    if (view) view.style.display = s === activeView ? "block" : "none";
  });

  const useActions = document.getElementById("topbar-use-actions");
  if (useActions) useActions.style.display = activeView === "use" ? "flex" : "none";

  if (activeView === "origin") void loadOrigin();
  else leaveOrigin();
  if (activeView === "trajectory") void loadTrajectory();
  else resetTrajectory();
  if (activeView === "world") {
    void loadWorldConfig();
  } else {
    stopWorldPolling();
    if (activeView === "create" && state.identityMode !== "create") {
      void loadActivitySummary();
    } else if (activeView === "budget") {
      void loadBudgetSummary();
    }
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

// Only the selected handle is remembered. The host owns the two kinds of history.
const deskKey = "ema:desk:" + location.pathname;
function rememberDesk() {
  try {
    sessionStorage.setItem(deskKey, state.step === "teacher" ? "" : state.currentId);
  } catch { /* Embedded browser without storage */ }
}

function rememberedDesk() {
  try { return sessionStorage.getItem(deskKey); } catch { return null; }
}

function refreshHeader() {
  const teacher = state.step === "teacher" || !state.currentId;
  placeTeacherEntry(state.step === "teacher");
  const back = document.getElementById("back-to-chat");
  if (back) back.textContent = state.currentId ? "回到对话" : "返回首页";
  const av = imgById("nav-avatar");
  if (av) av.src = (!teacher && state.persona?.avatarDataUrl) || "./icon.svg";
  const label = document.getElementById("nav-companion-name");
  if (label) label.textContent = state.step === "teacher" ? "Teacher" : !state.currentId ? "添加伙伴" :
    state.persona?.profile?.displayName || state.personas.find(p => p.id === state.currentId)?.name || state.currentId;
  const shell = document.querySelector<HTMLElement>(".ema-shell")!;
  shell.dataset.view = state.step;
  shell.classList.toggle("has-persona", !!state.currentId);
  document.getElementById("pick-teacher")?.setAttribute("aria-current", String(teacher));
  if (state.personasLoaded && (state.currentId || state.step === "teacher")) rememberDesk();
}

export function chooseTeacher() {
  personaLoadSeq++;
  personaAbortController?.abort();
  closeCompanionDropdown();
  switchStep("teacher");
  renderCompanionDropdown();
}

export function renderCompanionDropdown() {
  const list = document.getElementById("companion-dropdown-list");
  const resume = document.getElementById("resume-list");
  if (!list || !resume) return;
  list.replaceChildren();
  resume.replaceChildren();
  for (const [i,p] of state.personas.entries()) {
    const active = p.id === state.currentId && state.step !== "teacher";
    const button = document.createElement("button");
    button.className = "rail-item";
    button.dataset.personaId = p.id;
    button.setAttribute("aria-current", String(active));
    const avatar = new Image();
    avatar.alt = "";
    avatar.src = (active && state.persona?.avatarDataUrl) || p.avatarDataUrl || "./icon.svg";
    button.append(avatar, p.displayName || p.name || p.id);
    const select = async () => {
      closeCompanionDropdown();
      if (p.id !== state.currentId) {
        const seq = personaLoadSeq + 1;
        await loadPersona(p.id);
        if (personaLoadSeq !== seq || state.currentId !== p.id) return;
      } else {
        personaLoadSeq++;
        personaAbortController?.abort();
      }
      setIdentityMode("edit");
      switchStep("use");
    };
    button.onclick = select;
    list.append(button);
    if (i < 3) {
      const chip = button.cloneNode(true) as HTMLButtonElement;
      chip.removeAttribute("data-persona-id");
      chip.removeAttribute("aria-current");
      chip.setAttribute("aria-label", "与" + (p.name || p.id) + "对话");
      chip.onclick = select;
      resume.append(chip);
    }
  }
  if (state.personas.length > 3) {
    const more = document.createElement("button");
    more.textContent = "全部伙伴";
    more.onclick = () => document.getElementById("companion-trigger")?.click();
    resume.append(more);
  }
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
  if (!section || !grid) return;

  if (state.identityMode !== "create" || state.personaCards.length === 0) {
    section.style.display = "none";
    return;
  }

  section.style.display = "flex";
  grid.innerHTML = state.personaCards
    .map((card) => {
      const av = escapeHtml(card.avatarDataUrl || "./icon.svg");
      const name = escapeHtml(card.displayName || card.name || card.id);
      const desc = escapeHtml(card.description || card.id);
      const idAttr = escapeHtml(card.id);
      const btn = card.imported
        ? `<button class="btn btn-ghost btn-sm persona-card-action" type="button" data-open-persona="${idAttr}">打开</button>`
        : `<button class="btn btn-secondary btn-sm persona-card-action" type="button" data-import-card="${idAttr}">导入</button>`;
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

export async function importBuiltinCard(
  cardId: string,
  triggerBtn: HTMLButtonElement | null,
): Promise<void> {
  showError("");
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

let listRequest = 0;
export async function fetchPersonasList(preferredId?: string, refresh = false): Promise<void> {
  const request = ++listRequest;
  try {
    const res = await fetch(apiUrl("personas"));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (request !== listRequest) return;
    state.personas = data.personas || [];
    state.personasLoaded = true;

    const select = selectById("companion-select");
    if (select) {
      select.innerHTML = state.personas
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`)
        .join("");
      if (state.currentId) select.value = state.currentId;
    }

    syncOnboardingMode();
    if (!refresh && !preferredId && state.step === "create") return;
    renderCompanionDropdown();
    if (refresh) return;
    const id = preferredId ?? rememberedDesk();
    if (!id || !state.personas.some(p => p.id === id)) {
      chooseTeacher();
      return;
    }
    const seq = personaLoadSeq + 1;
    await loadPersona(id);
    if (seq === personaLoadSeq && state.currentId === id && state.step === "teacher") switchStep("use");
  } catch (err) {
    if (request !== listRequest) return;
    showError(`加载角色列表失败: ${toErrorMessage(err)}`);
  }
}

let personaLoadSeq = 0;
let personaAbortController: AbortController | null = null;

export async function loadPersona(personaId: string): Promise<void> {
  showError("");
  resetTrajectory();
  const seq = ++personaLoadSeq;
  if (personaAbortController) {
    personaAbortController.abort();
  }
  const ac = new AbortController();
  personaAbortController = ac;
  try {
    const res = await fetch(apiUrl(`persona?id=${encodeURIComponent(personaId)}`), {
      signal: ac.signal,
    });
    const data = await res.json();
    if (seq !== personaLoadSeq) return;
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const persona: PersonaDetail = data.persona;
    if (state.currentId !== personaId) {
      leaveStage();
      switchComposer(personaId);
      state.expandedOsIds.clear();
      state.budget = null;
      const cost = document.getElementById("topbar-budget-text");
      if (cost) cost.textContent = "今日 —";
      state.chat = null;
      document.getElementById("use-messages-stream")?.replaceChildren();
    }
    state.currentId = personaId;
    state.persona = persona;

    const select = selectById("companion-select");
    if (select) select.value = personaId;

    refreshHeader();
    renderCompanionDropdown();

    if (state.identityMode === "edit") {
      populateIdentityFormFromPersona(persona);
    }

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
    refreshCurrentSpending();
    if (state.step === "origin") void loadOrigin();
    if (state.step === "trajectory") void loadTrajectory();
    if (state.step === "world") {
      await loadWorldConfig();
      if (seq !== personaLoadSeq) return;
    } else if (state.step === "create" && state.identityMode !== "create") {
      void loadActivitySummary();
    }
    await loadChatSession(personaId);
  } catch (err) {
    if (ac.signal.aborted || seq !== personaLoadSeq) return;
    showError(`加载角色失败: ${toErrorMessage(err)}`);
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
      void loadActivitySummary();
    }
  }
  renderPersonaCardsSection();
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
      const res = await fetch(apiUrl("persona/create"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name,
          owner,
          projectId: CURRENT_PROJECT_ID,
          avatarDataUrl: state.pendingCreateAvatarDataUrl || undefined,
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

