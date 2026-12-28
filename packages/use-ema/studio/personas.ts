import { loadOrigin, leaveOrigin } from "./origin.js";
import { enterTeacher, leaveTeacher, refreshTeacherLinks } from "./teacher.js";
import type { StudioActions } from "../workbenches/ema/ui/view.js";
import { studioView } from "./view.js";
import { readPersona, saveProfile } from "./profile.js";
import { openVoiceSetup } from "./voice-setup.js";
import { renderModelSelector } from "./models.js";
import { closeEditor, closeInspector, editorSignal, inspect, openEditor } from "./panels.js";
import {
  CURRENT_PROJECT_ID,
  apiUrl,
  editing,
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
import { enterArchive } from "./archive.js";
import { renderTrainView, resetTrain } from "./train.js";
import { loadWorldConfig, stopWorldPolling, syncWorldMode } from "./worlds.js";
import { loadBudgetSummary, refreshCurrentSpending, loadActivitySummary, leaveBudget, syncBudgetMode } from "./budget.js";
import type { IdentityMode } from "./types.js";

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

export function closeCompanionDropdown(explicit = false) {
  if (!explicit && window.matchMedia?.("(min-width: 860px)").matches) return;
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
    closeCompanionDropdown(true);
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
  cancelPersonaSelection();
  closeCompanionDropdown();
  closeInspector();
  closeEditor(undefined, false);
  leaveStage();
  state.step = "teacher";
  switchComposer(null);
  refreshHeader();
  syncTeacher(true);
  renderCompanionDropdown();
  textAreaById("use-chat-input")?.focus();
}

export async function choosePersona(id: string) {
  closeCompanionDropdown();
  if (state.step === "use" && id === state.currentId) {
    cancelPersonaSelection();
    closeEditor();
    return;
  }
  if (await loadPersona(id, true) !== personaLoadSeq || state.currentId !== id) return;
  syncTeacher(false);
  state.step = "use";
  switchComposer(id);
  refreshHeader();
  renderCompanionDropdown();
  renderUseChatStream();
  if (!state.chatSending) void loadChatSession(id);
  refreshCurrentSpending();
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
        return openEditor("step-create", "创建伙伴", () => setIdentityMode("create"));
      case "import": {
        const file = inputById("input-import-backup")!;
        file.value = "";
        return file.showPicker();
      }
      case "voice": return openEditor("voice-service", "设置语音", openVoiceSetup);
      case "example": return fillTeacherDraft(teacherExample());
    }

    // Never infer an Ema menu target from the previously selected chat.
    const teacher = teacherActive && state.step === "teacher";
    if (!teacher && (state.step !== "use" || state.currentId !== id)) return;
    const people = companions();
    const person = people.find(p => p.id === id);
    if (!person || !id) return showError("伙伴不在当前列表中。");
    const who = people.some(p => p.id !== id && p.label === person.label)
      ? person.label + "（" + id + "）" : person.label;
    const title = (label: string) => who + " · " + label;
    if (action === "voiceDraft" || action === "activityDraft") {
      if (teacher) fillTeacherDraft(action === "voiceDraft"
        ? "请帮我给" + who + "选一个合适的音色，先给我几个建议。"
        : "我想调整" + who + "的自主活动。先和我确认是暂停还是恢复。");
      return;
    }

    // Ema's spending links can inspect B while a form for A is still open.
    if (action === "spending") {
      return inspect("step-budget", title("今日开销"), borrowed => {
        syncBudgetMode(id);
        return borrowed ? () => syncBudgetMode() : leaveBudget;
      });
    }
    if (!teacher) {
      switch (action) {
        case "reset": return void resetChatSession();
        case "showOs":
          state.showOsByDefault = !state.showOsByDefault;
          state.osToggleIds.clear();
          return renderUseChatStream();
        case "routine":
          return inspect("step-routine", title("日常作息"), () => void loadActivitySummary());
        case "trajectory":
          return inspect("step-trajectory", title("活动足迹"), () => {
            void loadTrajectory();
            return resetTrajectory;
          });
        case "training":
          return inspect("step-train", title("塑造记录"), () => {
            renderTrainView();
            return resetTrain;
          });
        case "archive":
          return inspect("memory-drawer", title("记忆档案"), borrowed => {
            enterArchive();
            return borrowed ? () => enterArchive(false) : cancelArchiveLoad;
          });
        case "worldStatus":
          return inspect("step-world", title("世界状态"), borrowed => {
            if (borrowed) syncWorldMode();
            else void loadWorldConfig();
            return borrowed ? syncWorldMode : stopWorldPolling;
          });
      }
    }

    // Binding a settings target is not the same as entering their conversation.
    const pane = {
      persona: "step-create", origin: "step-origin", memory: "memory-drawer",
      budget: "step-budget", world: "step-world", workspace: "workspace-editor", model: "model-dropdown",
    };
    if (!(action in pane)) return;
    if (teacher && (await loadPersona(id, true) !== personaLoadSeq || !teacherActive)) return;
    switch (action) {
      case "persona": return openEditor(pane.persona, title("资料与称呼"), () => setIdentityMode("edit"));
      case "origin": return openEditor(pane.origin, title("出场设定"), () => {
        void loadOrigin();
        return leaveOrigin;
      });
      case "memory": return openEditor(pane.memory, title("记忆与待办"), () => {
        enterArchive();
        return cancelArchiveLoad;
      });
      case "world": return openEditor(pane.world, title("世界连接"), () => {
        void loadWorldConfig();
        return stopWorldPolling;
      });
      case "budget": return openEditor(pane.budget, title("预算与模型"), () => {
        void loadBudgetSummary();
        return leaveBudget;
      });
      case "workspace": return openEditor(pane.workspace, title("工作区"), renderWorkspaceBar);
      case "model": return openEditor(pane.model, title("对话模型"), renderModelSelector);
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
  const signal = editorSignal();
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
    await Promise.all([fetchPersonaCards(), fetchPersonasList(undefined, true)]);
    if (signal?.aborted) return;
    closeEditor("step-create");
    const label = data.persona?.profile?.displayName || data.id || cardId;
    showToast(`已导入角色卡「${label}」`);
  } catch (err) {
    if (!signal?.aborted) showError(`导入角色卡失败: ${toErrorMessage(err)}`);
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
    await choosePersona(id);
  } catch (err) {
    if (request !== listRequest) return;
    showError(`加载角色列表失败: ${toErrorMessage(err)}`);
  }
}

// Explicit selections own the sequence. An avatar refresh cannot cancel a newer choice.
export async function loadPersona(personaId: string, select = false) {
  showError("");
  const seq = select ? cancelPersonaSelection() : personaLoadSeq;
  const ac = new AbortController();
  if (select) personaAbortController = ac;
  try {
    const persona = await readPersona(personaId, ac.signal);
    if (seq !== personaLoadSeq) return;
    if (!state.personas.some(p => p.id === personaId)) return;
    if (select) {
      closeInspector();
      closeEditor(undefined, false);
    } else if (state.currentId !== personaId) return;
    if (state.currentId !== personaId) {
      leaveStage();
      state.osToggleIds.clear();
      state.budget = null;
      const cost = document.getElementById("topbar-budget-text");
      if (cost) cost.textContent = "今日 —";
      state.chat = null;
      cancelArchiveLoad();
      state.archive = null;
      state.archivePersonaId = personaId;
    }
    state.currentId = personaId;
    state.persona = persona;
    const dropdown = selectById("companion-select");
    if (dropdown) dropdown.value = personaId;
    renderModelSelector();
    if (!select) {
      refreshHeader();
      renderCompanionDropdown();
    }
    return seq;
  } catch (err) {
    if (ac.signal.aborted || seq !== personaLoadSeq) return;
    showError(`加载角色失败: ${toErrorMessage(err)}`);
  }
}

function setIdentityMode(mode: IdentityMode) {
  state.identityMode = mode;
  const create = mode === "create";
  const p = create ? null : state.persona;
  const id = inputById("input-persona-id")!;
  id.readOnly = !create;
  id.value = p?.id ?? "";
  const name = inputById("input-persona-name")!;
  const owner = inputById("input-persona-owner")!;
  name.defaultValue = name.value = p?.profile?.displayName || p?.profile?.name || p?.id || "";
  owner.defaultValue = owner.value = create ? "主人" : typeof p?.profile?.owner === "string" ? p.profile.owner : "";
  imgById("identity-avatar-preview")!.src = p?.avatarDataUrl || "./icon.svg";
  state.pendingCreateAvatarDataUrl = null;
  document.getElementById("btn-identity-to-train")!.hidden = !create;
  document.getElementById("btn-save-identity")!.hidden = create;
  renderPersonaCardsSection();
}

export async function saveOrCreateIdentity() {
  if (!editing("step-create")) return;
  const signal = editorSignal();
  const create = state.identityMode === "create";
  const nameInput = inputById("input-persona-name")!;
  const ownerInput = inputById("input-persona-owner")!;
  const name = nameInput.value.trim();
  const id = create ? inputById("input-persona-id")!.value.trim() : state.currentId;
  const owner = ownerInput.value.trim();
  const before = { displayName: nameInput.defaultValue, owner: ownerInput.defaultValue };
  if (!name) return showError("请填写「伙伴名字」");
  if (!id) return showError("请填写「伙伴 ID」");
  const button = document.getElementById(create ? "btn-identity-to-train" : "btn-save-identity") as HTMLButtonElement;
  button.disabled = true;
  try {
    if (create) {
      const res = await fetch(apiUrl("persona/create"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name, owner: owner || "你", projectId: CURRENT_PROJECT_ID, avatarDataUrl: state.pendingCreateAvatarDataUrl || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      void fetchPersonaCards();
    } else {
      await saveProfile(id, before, { displayName: name, owner }, async () => {
        if (signal?.aborted || id !== state.currentId) throw Error("伙伴已切换，请重新核对。");
      });
    }
    void fetchPersonasList(undefined, true);
    if (signal?.aborted) return;
    if (!create) {
      renderModelSelector();
      refreshHeader();
    }
    closeEditor("step-create");
    if (create) return showToast(`已创建角色 ${name}`);
    const changes = [];
    if (before.displayName !== name) changes.push(`伙伴名字：${before.displayName} → ${name}`);
    if (before.owner !== owner) changes.push(`${name}对你的称呼：${before.owner || "未设置"} → ${owner}`);
    if (changes.length) studioView.renderReceipt("已修改 · " + changes.join("；"));
  } catch (err) {
    if (!signal?.aborted) showError(toErrorMessage(err));
  } finally {
    button.disabled = false;
  }
}

