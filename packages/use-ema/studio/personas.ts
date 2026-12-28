import {loadOrigin,leaveOrigin} from "./origin.js";
import { enterTeacher, leaveTeacher, refreshTeacherLinks } from "./teacher.js";
import type { StudioActions } from "../workbenches/ema/ui/view.js";
import { studioView } from "./view.js";
import { openVoiceSetup } from "./voice-setup.js";
import { closeModelDropdown } from "./models.js";
import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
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
  fillTeacherDraft, teacherExample, switchComposer, loadChatSession,
  renderUseChatStream, renderWorkspaceBar, resetChatSession,
} from "./chat.js";
import { leaveStage } from "./sound-stage.js";
import { loadTrajectory, resetTrajectory } from "./trajectory.js";
import { loadPersonaArchive, renderMemoryDrawer, switchArchiveTab } from "./archive.js";
import { renderTrainView } from "./train.js";
import { loadWorldConfig, stopWorldPolling } from "./worlds.js";
import { loadBudgetSummary, refreshCurrentSpending, loadActivitySummary } from "./budget.js";
import type { IdentityMode, PersonaDetail, StudioStep } from "./types.js";

let personaLoadSeq = 0;
let personaAbortController: AbortController | null = null;

// A choice (including writing to Teacher during startup) supersedes any pending restore.
export function cancelPersonaSelection() {
  personaAbortController?.abort();
  personaAbortController = null;
  return ++personaLoadSeq;
}

let teacherActive = false;
export function syncTeacher(active: boolean) {
  if (active === teacherActive) return;
  teacherActive = active;
  if (active) enterTeacher(() => { void fetchPersonasList(undefined, true); }, target => {
    if (!teacherActive || state.step !== "teacher") return;
    studioActions.open(target.page === "budget" ? "spending" : target.page, "id" in target ? target.id : undefined);
  });
  else leaveTeacher();
}

function cancelArchiveLoad() {
  ++state.archiveRequestSeq;
  state.archiveAbortController?.abort();
  state.archiveAbortController = null;
}

export function syncOnboardingMode() {
  const isOnboarding = state.personasLoaded && Array.isArray(state.personas) && state.personas.length === 0;
  const shell = document.querySelector(".ema-shell");
  if (shell) {
    shell.classList.toggle("onboarding-mode", isOnboarding);
  }
}

export function switchStep(step: string | null | undefined): void {
  if (!step) return;
  const choice = cancelPersonaSelection();
  const previous = state.step;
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

  if (activeView !== "teacher") syncTeacher(false);
  state.step = activeView as StudioStep;
  const chat = activeView === "use" || activeView === "teacher";
  const back = document.getElementById("back-to-chat");
  if (back) {
    const toTeacher = !chat && (previous === "teacher" || !state.currentId || back.dataset.step === "teacher");
    back.dataset.step = toTeacher ? "teacher" : "use";
    back.textContent = toTeacher ? "返回 Ema" : "回到对话";
  }
  closeModelDropdown();
  refreshHeader();
  if (activeView !== "use") leaveStage();
  if (activeView === "teacher") {
    switchComposer(null);
    cancelArchiveLoad();
    document.querySelector(".workspace-fold")?.removeAttribute("open");
    for (const id of ["memory-drawer", "workspace-editor"]) {
      const panel = document.getElementById(id);
      if (panel) panel.style.display = "none";
    }
    syncTeacher(true);
  } else if (activeView === "use") {
    switchComposer(state.currentId);
    renderUseChatStream();
    if (previous !== "use" && !state.chatSending) void loadChatSession(state.currentId);
  }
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

  ["create", "origin", "train", "use", "trajectory", "routine", "world", "budget"].forEach((s) => {
    const view = document.getElementById(`step-${s}`);
    if (view) view.style.display = s === (chat ? "use" : activeView) ? "block" : "none";
  });

  if (activeView === "origin") void loadOrigin();
  else leaveOrigin();
  if (activeView === "trajectory") void loadTrajectory();
  else resetTrajectory();
  if (activeView === "world") {
    void loadWorldConfig();
  } else {
    stopWorldPolling();
    if (activeView === "routine") {
      void loadActivitySummary();
    } else if (activeView === "budget") {
      const details = document.querySelector<HTMLDetailsElement>("#budget-advanced-details");
      if (details) details.open = false;
      const pane = document.getElementById("step-budget");
      if (pane) pane.scrollTop = 0;
      void loadBudgetSummary().then(() => {
        if (choice === personaLoadSeq && details?.open) details.scrollIntoView({ block: "start" });
      });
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
    document.getElementById("close-rail")?.focus();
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
  const av = imgById("nav-avatar");
  if (av) {
    const src = teacher ? "./icon.svg" : state.persona?.avatarDataUrl;
    av.hidden = !src;
    if (src) av.src = src;
    else av.removeAttribute("src");
  }
  const label = document.getElementById("nav-companion-name");
  if (label) label.textContent = state.step === "teacher" ? "Ema" : !state.currentId ? "添加伙伴" :
    state.persona?.profile?.displayName || state.personas.find(p => p.id === state.currentId)?.name || state.currentId;
  const shell = document.querySelector<HTMLElement>(".ema-shell")!;
  shell.dataset.view = state.step;
  shell.classList.toggle("has-persona", !!state.currentId);
  document.getElementById("pick-teacher")?.setAttribute("aria-current", String(teacher));
  if (state.personasLoaded && (state.currentId || state.step === "teacher")) rememberDesk();
}

export function chooseTeacher() {
  closeCompanionDropdown();
  switchStep("teacher");
  renderCompanionDropdown();
  textAreaById("use-chat-input")?.focus();
}

export async function choosePersona(id: string, destination?: StudioStep) {
  closeCompanionDropdown();
  if (id !== state.currentId || destination) {
    if (await loadPersona(id, destination) !== personaLoadSeq || state.currentId !== id) return;
  }
  if (destination && (!teacherActive || state.step !== "teacher")) return;
  setIdentityMode("edit");
  switchStep(destination ?? "use");
  return personaLoadSeq;
}

function companions() {
  return state.personas.map(p => {
    const current = p.id === state.currentId && state.step !== "teacher";
    return {
      id: p.id, name: p.name || p.id, label: p.displayName || p.name || p.id, current,
      avatar: (current && state.persona?.avatarDataUrl) || p.avatarDataUrl,
    };
  });
}

export function renderCompanionDropdown() {
  studioView.renderRoster(companions(), choosePersona, toggleCompanionDropdown);
}

export const studioActions: StudioActions = {
  context() {
    const draft = teacherActive && !!textAreaById("use-chat-input")?.value;
    return {
      people: companions(), current: state.step === "use" ? state.currentId : undefined,
      showOs: state.showOsByDefault, draft, example: teacherActive && !draft && !!teacherExample(),
    };
  },

  async open(action, id) {
    closeCompanionDropdown();
    cancelPersonaSelection();
    switch (action) {
      case "create":
        setIdentityMode("create");
        return switchStep("create");
      case "import": {
        const file = inputById("input-import-backup")!;
        file.value = "";
        return file.showPicker();
      }
      case "voice": return openVoiceSetup();
      case "example": return fillTeacherDraft(teacherExample());
    }

    // Never infer an Ema menu target from the previously selected chat.
    const teacher = teacherActive && state.step === "teacher";
    if (!teacher && (state.step !== "use" || state.currentId !== id)) return;
    const people = companions();
    const person = people.find(p => p.id === id);
    if (!person || !id) return showError("伙伴不在当前列表中。");
    if (action === "voiceDraft" || action === "activityDraft") {
      if (!teacher) return;
      const who = people.some(p => p.id !== id && p.label === person.label)
        ? person.label + "（" + id + "）" : person.label;
      return fillTeacherDraft(action === "voiceDraft"
        ? "请帮我给" + who + "选一个合适的音色，先给我几个建议。"
        : "我想调整" + who + "的自主活动。先和我确认是暂停还是恢复。");
    }
    if (action === "reset") {
      if (!teacher) void resetChatSession();
      return;
    }
    if (action === "showOs") {
      if (teacher) return;
      state.showOsByDefault = !state.showOsByDefault;
      state.osToggleIds.clear();
      return renderUseChatStream();
    }
    const page = {
      persona: "create", origin: "origin", routine: "routine", training: "train",
      spending: "budget", budget: "budget", world: "world", worldStatus: "world",
      trajectory: "trajectory", memory: "use", archive: "use", workspace: "use", model: "use",
    } as const;
    const destination = page[action];
    if (teacher) {
      if (await choosePersona(id, destination) !== personaLoadSeq) return;
    } else if (destination !== "use") {
      if (destination === "create") setIdentityMode("edit");
      switchStep(destination);
    }

    switch (action) {
      case "budget":
        document.querySelector<HTMLDetailsElement>("#budget-advanced-details")!.open = true;
        break;
      case "memory":
      case "archive":
        document.getElementById("memory-drawer")!.style.display = "flex";
        document.querySelector<HTMLDetailsElement>("#memory-editor")!.open = action === "memory";
        switchArchiveTab("memory", action === "archive");
        if (action === "memory") inputById("mem-title-input")?.focus();
        void loadPersonaArchive(id);
        break;
      case "workspace":
        document.querySelector<HTMLDetailsElement>(".workspace-fold")!.open = true;
        document.getElementById("workspace-editor")!.style.display = "flex";
        inputById("workspace-path-input")?.focus();
        break;
      case "model": {
        const trigger = buttonById("model-trigger")!;
        const picker = document.getElementById("model-dropdown")!;
        if (trigger.disabled) return showError("暂时没有可用的对话模型。");
        if (picker.style.display !== "none") return closeModelDropdown();
        picker.style.display = "block";
        trigger.classList.add("open");
        trigger.setAttribute("aria-expanded", "true");
        break;
      }
    }
  },
};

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
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-open-persona");
      if (pid) void choosePersona(pid);
    });
  });
}

export async function importBuiltinCard(
  cardId: string,
  triggerBtn: HTMLButtonElement | null,
): Promise<void> {
  showError("");
  const choice = cancelPersonaSelection();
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
    await fetchPersonaCards();
    if (!await fetchPersonasList(data.id || cardId, false, choice)) return;
    setIdentityMode("edit");
    switchStep("use");
    const label = data.persona?.profile?.displayName || data.id || cardId;
    showToast(`已导入角色卡「${label}」`);
  } catch (err) {
    if (choice === personaLoadSeq) showError(`导入角色卡失败: ${toErrorMessage(err)}`);
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText || "导入";
    }
  }
}

let listRequest = 0;
export async function fetchPersonasList(preferredId?: string, refresh = false, choice = personaLoadSeq) {
  const request = ++listRequest;
  try {
    const res = await fetch(apiUrl("personas"));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    // A roster-only refresh can overtake an explicit choice, but cannot cancel it.
    const roster: typeof state.personas = data.personas || [];
    if (request === listRequest) {
      state.personas = roster;
      state.personasLoaded = true;
      if (teacherActive) refreshTeacherLinks();
      const select = selectById("companion-select");
      if (select) {
        select.innerHTML = roster
          .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name || p.id)}</option>`)
          .join("");
        if (state.currentId) select.value = state.currentId;
      }
      syncOnboardingMode();
      renderCompanionDropdown();
    }
    if (refresh) return;
    const id = preferredId ?? rememberedDesk();
    if (choice !== personaLoadSeq || !id || !roster.some(p => p.id === id)) {
      if (state.step === "teacher") rememberDesk();
      return;
    }
    if (await loadPersona(id) !== personaLoadSeq || state.currentId !== id) return;
    if (state.step === "teacher") switchStep("use");
    return true;
  } catch (err) {
    if (request !== listRequest) return;
    showError(`加载角色列表失败: ${toErrorMessage(err)}`);
  }
}

export async function loadPersona(personaId: string, destination?: StudioStep) {
  showError("");
  resetTrajectory();
  const seq = cancelPersonaSelection();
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
    if (persona?.id !== personaId) throw Error("返回的伙伴与所选伙伴不符。");
    if (state.step === "teacher" && !state.personas.some(p => p.id === personaId)) return;
    if (state.currentId !== personaId) {
      leaveStage();
      if (state.step === "use") switchComposer(personaId);
      state.osToggleIds.clear();
      state.budget = null;
      const cost = document.getElementById("topbar-budget-text");
      if (cost) cost.textContent = "今日 —";
      state.chat = null;
      renderUseChatStream("clear");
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
    cancelArchiveLoad();
    state.archive = null;
    state.archivePersonaId = personaId;
    state.editingSceneId = null;
    renderMemoryDrawer();
    const drawer = document.getElementById("memory-drawer");
    if (drawer && drawer.style.display !== "none") {
      void loadPersonaArchive(personaId);
    }
    renderWorkspaceBar();
    if (destination !== "budget") refreshCurrentSpending();
    if (state.step === "origin") void loadOrigin();
    if (state.step === "trajectory") void loadTrajectory();
    if (state.step === "world") {
      await loadWorldConfig();
      if (seq !== personaLoadSeq) return;
    }
    if (state.step === "use") void loadChatSession(personaId);
    return seq;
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

  const choice = cancelPersonaSelection();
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
      await fetchPersonaCards();
      if (!await fetchPersonasList(data.persona.id, false, choice)) return;
      setIdentityMode("edit");
      showToast(`已创建角色 ${name}`);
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
      if (!await fetchPersonasList(state.currentId, false, choice)) return;
      showToast("基础身份已保存");
    }

    if (nextStepAfter) {
      switchStep(nextStepAfter);
    }
  } catch (err) {
    if (choice === personaLoadSeq) showError(toErrorMessage(err));
  }
}

