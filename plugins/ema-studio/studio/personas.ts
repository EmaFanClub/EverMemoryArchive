import { loadOrigin, leaveOrigin } from "./origin.js";
import { enterTeacher, leaveTeacher, refreshTeacherLinks, teacherActive } from "./teacher.js";
import { remotePersonas } from "./remote-personas.js";
import { studioEditActions, type StudioEditAction } from "@prism-shadow/ema-workbench/companion.js";
import type { RosterEntry, StudioActions } from "../workbenches/ema/ui/view.js";
import { studioView } from "./view.js";
import { readPersona, saveProfile } from "./profile.js";
import { openVoiceSetup } from "./voice-setup.js";
import { finishCreation, loadActivitySummary, openCompanionSettings, stopActivityRead } from "./companion-settings.js";
import { editFetch, lastStudioEdit } from "./changes.js";
import { renderModelSelector } from "./models.js";
import {
  closeEditor, closeInspector, editFields, editScope, editorSignal, finishEdit, inspect, openEditor, type StudioAnchor,
} from "./panels.js";
import {
  CURRENT_MACHINE_ID,
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  editing,
  escapeHtml,
  imgById,
  inputById,
  inspecting,
  chatKey,
  currentDesk,
  openMachines,
  showError,
  showToast,
  state,
  textAreaById,
  toErrorMessage,
} from "./state.js";
import {
  fillTeacherDraft, teacherExample, switchComposer, loadChatSession,
  renderUseChatStream, renderWorkspaceBar,
} from "./chat.js";
import { leaveStage } from "./sound-stage.js";
import { loadTrajectory, resetTrajectory } from "./trajectory.js";
import { enterArchive, leaveArchive } from "./archive.js";
import { renderTrainView, resetTrain } from "./train.js";
import { loadWorldConfig, stopWorldPolling, syncWorldMode } from "./worlds.js";
import { loadBudgetSummary, refreshCurrentSpending, leaveBudget, syncBudgetMode } from "./budget.js";

let personaLoadSeq = 0;
let personaAbortController: AbortController | null = null;

// A choice (including writing to Teacher during startup) supersedes any pending restore.
export function cancelPersonaSelection() {
  personaAbortController?.abort();
  personaAbortController = null;
  return ++personaLoadSeq;
}

export function openTeacher() {
  enterTeacher(() => { void fetchPersonasList(undefined, true); }, target => {
    studioActions.open(target.page === "budget" ? "spending" : target.page, "id" in target ? target.id : undefined);
  }, attachEditor);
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
    // A machine may have connected since startup. Refresh names, not the active desk.
    void discoverCompanions();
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
    sessionStorage.setItem(deskKey, currentDesk()?.key ?? "");
  } catch { /* Embedded browser without storage */ }
}

function rememberedDesk() {
  try { return sessionStorage.getItem(deskKey); } catch { return null; }
}

function refreshHeader() {
  const target = currentDesk();
  const av = imgById("nav-avatar");
  if (av) {
    const src = target ? state.persona?.avatarDataUrl : "./icon.svg";
    av.hidden = !src;
    if (src) av.src = src;
    else av.removeAttribute("src");
  }
  const label = document.getElementById("nav-companion-name");
  if (label) {
    label.textContent = target ? state.persona?.profile?.displayName || target.name : "Ema";
    label.title = target?.alias ? "来源：" + target.alias : "";
  }
  const shell = document.querySelector<HTMLElement>(".ema-shell")!;
  shell.dataset.view = state.step;
  shell.classList.toggle("has-persona", !!target);
  shell.toggleAttribute("data-remote", !!target?.machineId);
  document.getElementById("pick-teacher")?.setAttribute("aria-current", String(!target));
  if (target || state.personasLoaded) rememberDesk();
}

export function chooseTeacher() {
  cancelPersonaSelection();
  closeCompanionDropdown();
  closeInspector();
  closeEditor(undefined, false);
  leaveStage();
  state.step = "teacher";
  switchComposer(null);
  stopActivityRead();
  refreshHeader();
  openTeacher();
  renderCompanionDropdown();
  textAreaById("use-chat-input")?.focus();
}

export async function choosePersona(person: string | RosterEntry) {
  const id = typeof person === "string" ? person : person.id;
  const remote = typeof person !== "string" && person.source ?
    { machineId: person.source.machineId, alias: person.source.label, name: person.name } : undefined;
  closeCompanionDropdown();
  if (isCurrentCompanion(id, remote?.machineId)) {
    cancelPersonaSelection();
    void loadChatSession();
    void loadActivitySummary();
    return;
  }
  if (remote) {
    // A remote conversation does not select a local profile, even when ids coincide.
    cancelPersonaSelection();
    showError("");
    selectProfile("", null);
  } else if (await loadPersona(id) !== personaLoadSeq || state.currentId !== id) return;
  leaveTeacher();
  state.step = "use";
  switchComposer(id, remote);
  refreshHeader();
  renderCompanionDropdown();
  renderUseChatStream();
  const chat = !state.chatSending && loadChatSession();
  if (remote) return;
  void loadActivitySummary();
  renderModelSelector();
  const selected = state.persona;
  void Promise.all([lastStudioEdit(id), chat]).then(([last]) => {
    if (last && state.step === "use" && state.persona === selected) studioView.renderReceipt(last, true);
  });
  refreshCurrentSpending();
}

function isCurrentCompanion(id: string, machineId = CURRENT_MACHINE_ID) {
  const desk = currentDesk();
  return desk?.id === id && desk.machineId === machineId && desk.project === CURRENT_PROJECT_ID;
}

function companions() {
  return state.personas.map(p => {
    const current = isCurrentCompanion(p.id);
    return {
      id: p.id, name: p.name || p.id, label: p.displayName || p.name || p.id, current,
      avatar: (current && state.persona?.avatarDataUrl) || p.avatarDataUrl,
    };
  });
}

// The combined list is for navigation only. Editors and Teacher use this Studio's own companions.
let remoteRoster: Awaited<ReturnType<typeof remotePersonas>> | undefined;
let remoteRead: Promise<void> | undefined;
function discoverCompanions() {
  if (remoteRead) return remoteRead;
  remoteRead = remotePersonas(people => {
    remoteRoster = { people };
    renderCompanionDropdown();
  }).then(result => { remoteRoster = result; }).finally(() => {
    remoteRead = undefined;
    renderCompanionDropdown();
  });
  if (remoteRoster?.notice) renderCompanionDropdown();
  return remoteRead;
}

export function retryRemoteRoster() {
  if (remoteRoster?.notice) void discoverCompanions();
}

export function renderCompanionDropdown() {
  const people: RosterEntry[] = companions();
  for (const p of remoteRoster?.people ?? []) {
    people.push({ ...p, current: isCurrentCompanion(p.id, p.source?.machineId) });
  }
  if (!people.length && !state.personasLoaded && !remoteRoster) return;
  const status = remoteRead && (!remoteRoster || remoteRoster.notice)
    ? { text: "正在查找伙伴…" }
    : remoteRoster?.notice ? { text: remoteRoster.notice, retry: retryRemoteRoster,
        machines: remoteRoster.disconnected ? openMachines : undefined } : undefined;
  studioView.renderRoster(people, choosePersona, toggleCompanionDropdown, status);
}

// The avatar write cannot replace a more recent profile or an open draft.
export function applyAvatar(id: string, src: string) {
  if (state.currentId !== id || state.persona?.id !== id) return;
  state.persona.avatarDataUrl = src;
  const person = state.personas.find(p => p.id === id);
  if (person) person.avatarDataUrl = src;
  imgById("identity-avatar-preview")!.src = src;
  refreshHeader();
  renderCompanionDropdown();
}

function companionLabel(id: string) {
  const people = companions();
  const person = people.find(p => p.id === id);
  if (!person) throw Error("伙伴不在当前列表中。");
  return people.some(p => p.id !== id && p.label === person.label)
    ? person.label + "（" + id + "）" : person.label;
}

export const studioActions: StudioActions = {
  context() {
    return {
      people: companions(), current: state.step === "use" ? state.currentId : undefined,
      showOs: state.showOsByDefault, example: teacherActive() && !textAreaById("use-chat-input")?.value && !!teacherExample(),
    };
  },

  async open(action, id) {
    if (currentDesk()?.machineId) return;
    closeCompanionDropdown();
    cancelPersonaSelection();
    if (action === "example") return fillTeacherDraft(teacherExample());
    try {
      if (action === "create" || action === "import" || action === "voice") return await openEdit(action);
      if (!id || (state.step === "use" && state.currentId !== id)) return;
      if (action === "activity" && state.step === "use") {
        return inspect("companion-activity", companionLabel(id) + " · 自主活动", () => openCompanionSettings(action, id, "inspector"));
      }
      const edit = studioEditActions.find(key => key === action);
      if (edit) return await openEdit(edit, id);
      const who = companionLabel(id);
      const title = (label: string) => who + " · " + label;
      // Ema's spending links can inspect B while a form for A is still open.
      if (action === "spending") {
        return inspect("step-budget", title("今日开销"), borrowed => {
          syncBudgetMode(id);
          return borrowed ? () => syncBudgetMode() : leaveBudget;
        });
      }
      if (state.step !== "use") return;
      switch (action) {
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
            enterArchive(!borrowed);
            return borrowed ? () => enterArchive(false) : leaveArchive;
          });
        case "worldStatus":
          return inspect("step-world", title("世界状态"), borrowed => {
            if (borrowed) syncWorldMode();
            else void loadWorldConfig();
            return borrowed ? syncWorldMode : stopWorldPolling;
          });
      }
    } catch (error) {
      showError(toErrorMessage(error));
    }
  },
};

// A proposal can borrow the shared editor, never replace a form or an explicit choice.
let pending: StudioAnchor | undefined;
function attachEditor(action: StudioEditAction, id: string | undefined, anchor: StudioAnchor) {
  if (!teacherActive() || editing() || inspecting() || personaAbortController ||
      (pending && !pending.signal.aborted)) return false;
  const seq = personaLoadSeq;
  pending = anchor;
  void anchor.check().then(async () => {
    if (anchor.signal.aborted) return;
    if (seq !== personaLoadSeq || !teacherActive() || editing() || inspecting()) return anchor.settled();
    await openEdit(action, id, anchor);
    if (!anchor.signal.aborted && editScope()?.anchor !== anchor) anchor.settled();
  }).catch(error => {
    if (!anchor.signal.aborted) anchor.settled(undefined, toErrorMessage(error));
  }).finally(() => { if (pending === anchor) pending = undefined; });
  return true;
}

async function openEdit(action: StudioEditAction, id?: string, anchor?: StudioAnchor) {
  const target = { action, persona: id, anchor };
  switch (action) {
    case "create": return openEditor(target, "step-create", "创建伙伴", fillIdentity);
    case "voice": return openEditor(target, "voice-service", "设置语音", openVoiceSetup);
    case "import": return openEditor(target, "import-backup", "从备份导入", openBackupImport);
  }

  if (!id) throw Error("未指定伙伴。");
  const who = companionLabel(id);
  const edit = (node: string, label: string, setup?: () => void | (() => void)) =>
    openEditor(target, node, who + " · " + label, setup);
  // These forms already read and verify their target and revision, without switching companions.
  if (action === "tone" || action === "activity")
    return edit("companion-" + action, action === "tone" ? "音色" : "自主活动", () => openCompanionSettings(action, id));
  if (state.step === "teacher" && (await loadPersona(id, anchor?.signal) !== personaLoadSeq || !teacherActive())) return;
  if (anchor?.signal.aborted || state.currentId !== id) return;
  switch (action) {
    case "persona": return edit("step-create", "资料与称呼", fillIdentity);
    case "origin": return edit("step-origin", "出场设定", () => {
      void loadOrigin();
      return leaveOrigin;
    });
    case "memory": return edit("memory-drawer", "记忆与待办", () => {
      enterArchive();
      return leaveArchive;
    });
    case "world": return edit("step-world", "世界连接", () => {
      void loadWorldConfig();
      return stopWorldPolling;
    });
    case "budget": return edit("step-budget", "预算与模型", () => {
      void loadBudgetSummary();
      return leaveBudget;
    });
    case "workspace": return edit("workspace-editor", "工作区", renderWorkspaceBar);
    case "model": return edit("model-dropdown", "对话模型", renderModelSelector);
    case "reset": return edit("reset-editor", "重置会话");
  }
}

function openBackupImport() {
  const scope = editScope()!;
  const { signal } = scope;
  const form = document.querySelector<HTMLFormElement>("#import-backup")!;
  const picker = inputById("input-import-backup")!;
  const confirm = document.getElementById("import-confirm")!;
  const source = document.getElementById("backup-source")!;
  const id = inputById("backup-id")!;
  const submit = buttonById("backup-import-submit")!;
  let revision = 0, backup: unknown;
  form.onreset = () => {
    ++revision;
    backup = undefined;
    confirm.hidden = submit.disabled = true;
    source.textContent = "";
  };
  form.reset();
  id.required = true;
  buttonById("choose-import-backup")!.addEventListener("click", () => {
    if (editing("import-backup")) picker.click();
  }, { signal });
  picker.addEventListener("change", async () => {
    const file = picker.files?.[0];
    if (!file || scope.busy || !editing("import-backup")) return;
    form.reset();
    const reading = revision;
    confirm.hidden = false;
    source.textContent = file.name + " · 仅导入为新伙伴，不覆盖已有伙伴。ID 可用字母、数字、短横线和下划线。";
    try {
      const data = JSON.parse(await file.text());
      if (reading !== revision || signal.aborted) return;
      backup = data;
      id.value = String(data?.personaId || "companion").replace(/[^a-zA-Z0-9_-]/g, "-") + "-restored";
      id.select();
      submit.disabled = false;
    } catch {
      if (reading === revision && !signal.aborted) source.textContent = "无法读取备份，请重新选择 JSON 文件。";
    }
  }, { signal });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const targetPersonaId = id.value.trim();
    if (submit.disabled || !editing("import-backup") || !targetPersonaId || backup === undefined) return;
    const open = inputById("backup-switch")!.checked;
    const selection = cancelPersonaSelection();
    const submitted = revision;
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
      const active = submitted === revision && !signal.aborted;
      const openNow = open && active;
      if (active) {
        const r = data.restored || {};
        const syncNote = data.agentsMdSynced === false ? "（角色资料同步未完成）" : "";
        showToast(`已恢复 ${data.personaId}：${r.memoryIndexScenes ?? 0} 条记忆、${r.coldArchiveScenes ?? 0} 条历史归档、${r.openLoops ?? 0} 条待办、${r.dreamJournal ?? 0} 篇日记${syncNote}`);
        finishEdit(signal);
      }
      await fetchPersonasList(targetPersonaId, !openNow, selection);
    } catch (err) {
      if (submitted !== revision || signal.aborted) return;
      submit.disabled = false;
      showError(`导入备份失败: ${toErrorMessage(err)}`);
    }
  }, { signal });
  return () => { form.reset(); form.onreset = null; };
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

  if (editScope()?.action !== "create" || state.personaCards.length === 0) {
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
  if (!editing("step-create") || editScope()?.action !== "create") return;
  showError("");
  const signal = editorSignal();
  const origText = triggerBtn ? triggerBtn.textContent : "";
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = "导入中...";
  }
  try {
    const res = await editFetch(apiUrl("persona/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cardId, projectId: CURRENT_PROJECT_ID }),
    });
    const data = await res.json();
    if (!res.ok || !data.success || data.id !== cardId || data.persona?.id !== cardId) {
      throw new Error(data.error || "无法核实角色卡导入结果。");
    }
    if (signal?.aborted) return;
    await Promise.all([fetchPersonaCards(), fetchPersonasList(undefined, true)]);
    finishCreation(signal, data);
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
  const discovery = discoverCompanions();
  try {
    const res = await fetch(apiUrl("personas"));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    // A roster-only refresh can overtake an explicit choice, but cannot cancel it.
    const roster: typeof state.personas = data.personas || [];
    if (request === listRequest) {
      state.personas = roster;
      state.personasLoaded = true;
      refreshTeacherLinks();
      renderCompanionDropdown();
    }
    if (refresh) return;
    const handle = preferredId ?? rememberedDesk();
    if (!handle || choice !== personaLoadSeq) return;
    const local = roster.find(p => p.id === handle || chatKey(p.id) === handle);
    if (local) return await choosePersona(local.id);
    if (preferredId) return showError("这个工坊中找不到所选伙伴。");
    // Restore only through a fresh, authorised roster. Never turn a saved string into a route.
    await discovery;
    if (request !== listRequest || choice !== personaLoadSeq) return;
    const person = remoteRoster?.people.find(p => p.source && chatKey(p.id, p.source.machineId) === handle);
    if (person) await choosePersona(person);
  } catch (err) {
    if (request !== listRequest) return;
    showError(`加载角色列表失败: ${toErrorMessage(err)}`);
  }
}

function selectProfile(id: string, persona: typeof state.persona) {
  closeInspector();
  closeEditor(undefined, false);
  if (!id || state.currentId !== id) {
    leaveStage();
    leaveBudget();
    stopActivityRead();
    state.osToggleIds.clear();
    state.chat = null;
    state.budget = null;
    const cost = document.getElementById("topbar-budget-text");
    if (cost) cost.textContent = "今日 —";
  }
  state.currentId = id;
  state.persona = persona;
}

async function loadPersona(personaId: string, slot?: AbortSignal) {
  showError("");
  const seq = cancelPersonaSelection();
  const ac = new AbortController();
  personaAbortController = ac;
  try {
    const persona = await readPersona(personaId, slot ? AbortSignal.any([ac.signal, slot]) : ac.signal);
    if (seq !== personaLoadSeq || slot?.aborted) return;
    if (!state.personas.some(p => p.id === personaId)) return;
    selectProfile(personaId, persona);
    return seq;
  } catch (err) {
    if (ac.signal.aborted || slot?.aborted || seq !== personaLoadSeq) return;
    if (slot) throw err;
    return showError(`加载角色失败: ${toErrorMessage(err)}`);
  } finally {
    if (personaAbortController === ac) personaAbortController = null;
  }
}

function fillIdentity() {
  const create = editScope()?.action === "create";
  const p = create ? null : state.persona;
  const fields = editFields();
  const id = inputById("input-persona-id")!;
  id.readOnly = !create;
  id.value = p?.id ?? String(fields.partner_id ?? "");
  const name = inputById("input-persona-name")!;
  const owner = inputById("input-persona-owner")!;
  name.defaultValue = p?.profile?.displayName || p?.profile?.name || p?.id || "";
  owner.defaultValue = create ? "主人" : typeof p?.profile?.owner === "string" ? p.profile.owner : "";
  name.value = String((create ? fields.name : fields.display_name) ?? name.defaultValue);
  owner.value = String(fields.owner ?? owner.defaultValue);
  imgById("identity-avatar-preview")!.src = p?.avatarDataUrl || "./icon.svg";
  state.pendingCreateAvatarDataUrl = null;
  const submit = document.getElementById("btn-identity-to-train") as HTMLButtonElement;
  const save = document.getElementById("btn-save-identity") as HTMLButtonElement;
  document.getElementById("creation-activity-note")!.hidden = !create;
  submit.hidden = !create;
  save.hidden = create;
  save.disabled = submit.disabled = false;
  renderPersonaCardsSection();
}

export async function saveOrCreateIdentity() {
  if (!editing("step-create")) return;
  const scope = editScope();
  if (!scope) return;
  const { signal } = scope;
  const create = scope.action === "create";
  const nameInput = inputById("input-persona-name")!;
  const ownerInput = inputById("input-persona-owner")!;
  const name = nameInput.value.trim();
  const owner = ownerInput.value.trim();
  const before = { displayName: nameInput.defaultValue, owner: ownerInput.defaultValue };
  if (!name) return showError("请填写「伙伴名字」");
  if (!create && (!state.currentId || scope.persona !== state.currentId)) return showError("伙伴已切换，请重新核对。");
  const button = document.getElementById(create ? "btn-identity-to-train" : "btn-save-identity") as HTMLButtonElement;
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (create) {
      const field = inputById("input-persona-id")!;
      // Keep the same ID on the card if registration needs a retry.
      if (!field.value.trim()) field.value = "ema-" + crypto.randomUUID().slice(0, 13);
      const id = field.value.trim();
      const res = await editFetch(apiUrl("persona/create"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name, owner: owner || "你", projectId: CURRENT_PROJECT_ID, avatarDataUrl: state.pendingCreateAvatarDataUrl || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || data.persona?.id !== id.toLowerCase().replace(/[^a-z0-9_-]/g, "-")) {
        throw new Error(data.error || "无法核实伙伴创建结果。");
      }
      if (signal.aborted) return;
      void fetchPersonaCards();
      void fetchPersonasList(undefined, true);
      return finishCreation(signal, data);
    }
    await saveProfile(state.currentId, before, { displayName: name, owner });
    if (signal.aborted) return;
    void fetchPersonasList(undefined, true);
    refreshHeader();
    if (name !== before.displayName) renderUseChatStream();
    finishEdit(signal);
  } catch (err) {
    if (!signal.aborted) showError(toErrorMessage(err));
  } finally {
    if (!signal.aborted) button.disabled = false;
  }
}
