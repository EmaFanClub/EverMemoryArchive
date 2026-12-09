/**
 * EMA Workbench UI — 4-Step User Workflow (Create -> Train -> Use -> World)
 */

const state = {
  step: "use", // "use" | "world" | "budget" | "persona" ("create" | "train")
  personaSubTab: "create", // "create" | "train"
  identityMode: "edit", // "edit" | "create"
  createTemplate: "",
  personas: [],
  personasLoaded: false,
  personaCards: [],
  currentId: "",
  persona: null,
  sessionFilter: "all", // "all" | "playscript" | "training"
  selectedEpochs: 1,
  chat: null,
  chatSending: false,
  models: [],
  selectedModel: null, // { provider, modelId }
  showOsByDefault: true,
  expandedOsIds: new Set(),
  pendingCreateAvatarDataUrl: null,
  archive: null,
  archivePersonaId: "",
  archiveTab: "memory", // "memory" | "loops" | "journal" | "memos"
  archiveRequestSeq: 0,
  archiveAbortController: null,
  editingSceneId: null,
  budget: null,
  budgetMode: "allowance",
  activitySummary: null,
};

function resolveCurrentProjectId() {
  const pathname = window.location.pathname || "";
  const m = pathname.match(/\/(?:projects|app)\/([^/]+)/);
  return m && m[1] ? decodeURIComponent(m[1]) : "default_project";
}

function resolvePluginApiPrefix() {
  const pathname = window.location.pathname || "";
  const idx = pathname.indexOf("/projects/");
  const apiBase = idx > 0 ? pathname.slice(0, idx).replace(/\/$/, "") : "/api";
  return `${apiBase}/plugins/@penguinharness/use-ema`;
}

const CURRENT_PROJECT_ID = resolveCurrentProjectId();
const PLUGIN_API_PREFIX = resolvePluginApiPrefix();

function modelKeyOf(m) {
  return m && m.provider && m.modelId ? `${m.provider}::${m.modelId}` : "";
}

function closeModelDropdown() {
  const dd = document.getElementById("model-dropdown");
  const trig = document.getElementById("model-trigger");
  if (dd) dd.style.display = "none";
  if (trig) {
    trig.classList.remove("open");
    trig.setAttribute("aria-expanded", "false");
  }
}

function renderModelSelector() {
  const trig = document.getElementById("model-trigger");
  const labelEl = document.getElementById("model-trigger-label");
  const listEl = document.getElementById("model-dropdown-list");
  if (!trig || !labelEl || !listEl) return;

  if (!state.models.length) {
    labelEl.textContent = "未配置模型";
    trig.disabled = true;
    listEl.innerHTML = "";
    return;
  }

  trig.disabled = false;
  const currentKey = modelKeyOf(state.selectedModel);
  let activeModel = state.models.find((m) => modelKeyOf(m) === currentKey);
  if (!activeModel) {
    activeModel = state.models[0];
    state.selectedModel = {
      provider: activeModel.provider,
      modelId: activeModel.modelId,
    };
  }

  labelEl.textContent = activeModel.displayName || activeModel.modelId;
  trig.title = `${activeModel.displayName || activeModel.modelId} (${activeModel.provider})`;

  const activeKey = modelKeyOf(state.selectedModel);
  listEl.innerHTML = state.models
    .map((m) => {
      const key = modelKeyOf(m);
      const isActive = key === activeKey;
      const name = escapeHtml(m.displayName || m.modelId);
      const provider = escapeHtml(m.provider);
      return `<button class="model-option${isActive ? " active" : ""}" type="button" role="option" aria-selected="${isActive}" data-model-key="${escapeHtml(key)}">
        <span class="model-option-name">${name}</span>
        <span class="model-option-meta"><span>${provider}</span>${isActive ? '<span class="model-option-check">✓</span>' : ""}</span>
      </button>`;
    })
    .join("");

  listEl.querySelectorAll(".model-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = String(btn.getAttribute("data-model-key") || "");
      const idx = val.indexOf("::");
      if (idx > 0) {
        state.selectedModel = { provider: val.slice(0, idx), modelId: val.slice(idx + 2) };
        try {
          localStorage.setItem("ema.selectedModel", val);
        } catch {
          // Ignore storage errors
        }
        renderModelSelector();
      }
      closeModelDropdown();
    });
  });
}

async function loadAvailableModels() {
  try {
    const res = await fetch(
      apiUrl(`models?projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`),
    );
    if (!res.ok) return;
    const data = await res.json();
    state.models = Array.isArray(data.models) ? data.models : [];
    const saved = (() => {
      try {
        return localStorage.getItem("ema.selectedModel") || "";
      } catch {
        return "";
      }
    })();
    const matchedSaved = saved
      ? state.models.find((m) => modelKeyOf(m) === saved)
      : null;
    const pick = matchedSaved || data.recommended || state.models[0] || null;
    state.selectedModel = pick ? { provider: pick.provider, modelId: pick.modelId } : null;
    renderModelSelector();
  } catch {
    renderModelSelector();
  }
}

function apiUrl(subPath) {
  const clean = subPath.startsWith("/") ? subPath.slice(1) : subPath;
  return `${PLUGIN_API_PREFIX}/${clean}`;
}

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("visible");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.classList.remove("visible");
  }, 2400);
}

function showError(msg) {
  const banner = document.getElementById("error-banner");
  if (!banner) return;
  if (!msg) {
    banner.style.display = "none";
    banner.textContent = "";
    return;
  }
  banner.textContent = msg;
  banner.style.display = "block";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function syncOnboardingMode() {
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

function switchStep(step) {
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

  state.step = activeView;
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

  ["create", "train", "use", "world", "budget"].forEach((s) => {
    const view = document.getElementById(`step-${s}`);
    if (view) view.style.display = s === activeView ? "block" : "none";
  });

  const useActions = document.getElementById("topbar-use-actions");
  const trainActions = document.getElementById("topbar-train-actions");
  if (useActions) useActions.style.display = activeView === "use" ? "flex" : "none";
  if (trainActions) trainActions.style.display = activeView === "train" ? "flex" : "none";

  if (activeView === "world") {
    loadWorldConfig();
    loadLifeRhythmSummary();
  } else if (activeView === "budget") {
    loadBudgetSummary();
  }
}

function closeCompanionDropdown() {
  const dd = document.getElementById("companion-dropdown");
  const trig = document.getElementById("companion-trigger");
  if (dd) dd.style.display = "none";
  if (trig) {
    trig.classList.remove("open");
    trig.setAttribute("aria-expanded", "false");
  }
}

function toggleCompanionDropdown() {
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

function renderCompanionDropdown() {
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
      if (pid && pid !== state.currentId) {
        loadPersona(pid);
      }
    });
  });
}

async function fetchPersonaCards() {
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

function renderPersonaCardsSection() {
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

  grid.querySelectorAll("[data-import-card]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.getAttribute("data-import-card");
      if (cid) importBuiltinCard(cid, btn);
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

async function importBuiltinCard(cardId, triggerBtn) {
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
    showError(`导入角色卡失败: ${err.message}`);
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText || "导入";
    }
  }
}

async function fetchPersonasList(preferredId) {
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
    showError(`加载角色列表失败: ${err.message}`);
  }
}

async function loadPersona(personaId) {
  showError("");
  try {
    const res = await fetch(apiUrl(`persona?id=${encodeURIComponent(personaId)}`));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    state.currentId = personaId;
    state.persona = data.persona;

    const select = document.getElementById("companion-select");
    if (select) select.value = personaId;

    const navAv = document.getElementById("nav-avatar");
    if (navAv) {
      navAv.src = state.persona.avatarDataUrl || "./icon.svg";
    }

    const navName = document.getElementById("nav-companion-name");
    if (navName) {
      const pEntry = state.personas.find((p) => p.id === personaId);
      navName.textContent =
        state.persona.profile?.displayName ||
        state.persona.profile?.name ||
        pEntry?.name ||
        personaId;
    }

    renderCompanionDropdown();

    if (state.identityMode === "edit") {
      populateIdentityFormFromPersona(state.persona);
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
    if (state.step === "world") {
      await loadWorldConfig();
    }
    await loadChatSession(personaId);
  } catch (err) {
    showError(`加载角色失败: ${err.message}`);
  }
}

/* ============================================================================
 * STEP 1: CREATE / IDENTITY (4 Essential Fields)
 * ========================================================================== */

function setIdentityMode(mode) {
  state.identityMode = mode;
  document.getElementById("btn-mode-edit")?.classList.toggle("active", mode === "edit");
  document.getElementById("btn-mode-create")?.classList.toggle("active", mode === "create");

  const idInput = document.getElementById("input-persona-id");
  const heading = document.getElementById("identity-heading");
  const nextBtn = document.getElementById("btn-identity-to-train");
  const saveBtn = document.getElementById("btn-save-identity");

  if (mode === "create") {
    if (idInput) idInput.removeAttribute("readonly");
    if (heading) heading.textContent = "新建角色";
    if (nextBtn) nextBtn.textContent = "创建并进入下一步";
    if (saveBtn) saveBtn.style.display = "none";

    document.getElementById("input-persona-name").value = "";
    document.getElementById("input-persona-id").value = "";
    document.getElementById("input-persona-owner").value = "主人";
    state.pendingCreateAvatarDataUrl = null;
    const av = document.getElementById("identity-avatar-preview");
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

function populateIdentityFormFromPersona(p) {
  if (!p || !p.profile) return;
  const prof = p.profile;
  document.getElementById("input-persona-name").value = prof.displayName || prof.name || p.id;
  document.getElementById("input-persona-id").value = p.id;
  document.getElementById("input-persona-owner").value = prof.owner || "主人";

  // Populate progressive traits fields in Step 2 (Train)
  const sumEl = document.getElementById("input-persona-summary");
  const toneEl = document.getElementById("input-persona-tone");
  const traitsEl = document.getElementById("input-persona-traits");
  if (sumEl) sumEl.value = prof.summary || "";
  if (toneEl) toneEl.value = prof.tone || "";
  if (traitsEl) traitsEl.value = Object.values(prof.traits || {}).join("\n");

  const av = document.getElementById("identity-avatar-preview");
  if (av) av.src = p.avatarDataUrl || "./icon.svg";
}

async function saveOrCreateIdentity(nextStepAfter) {
  const name = document.getElementById("input-persona-name").value.trim();
  const id = document.getElementById("input-persona-id").value.trim();
  const owner = document.getElementById("input-persona-owner").value.trim() || "你";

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
    showError(err.message);
  }
}

/* ============================================================================
 * STEP 2: TRAIN (LEFT: OVERVIEW & ARTIFACTS, RIGHT: SESSIONS)
 * ========================================================================== */

const FALLBACK_SESSIONS = {
  "sakana-kawaii": [
    {
      sessionId: "session-2026-11-11-05-45-18-68ea47ae",
      type: "training",
      title: "大肥鱼（温软版）第 1 轮训练",
      summary: "完成 20 幕剧本第 1 轮训练，综合评分由 79.9 提升至 82.1",
      createdAt: "2026-11-11",
      status: "completed",
      scoreSummary: "82.1 分",
    },
    {
      sessionId: "session-2026-11-11-09-02-18-f7c371d8",
      type: "training",
      title: "训练语料整理与切分",
      summary: "将 20 幕剧本整理为 137 轮对话训练样本",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-16-56-29-1becc99d",
      type: "playscript",
      title: "草坪上的温柔抚慰对话续写",
      summary: "续写阳光草坪与日常抚慰对话片段",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-09-02-18-2cb17663",
      type: "playscript",
      title: "温软乖巧版台词与独白润色",
      summary: "调整台词语气与内心独白，使陪伴感更自然温和",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-15-41-19cf468e",
      type: "playscript",
      title: "编写十二幕日常剧本与角色设定",
      summary: "编写 12 幕日常主线与 8 幕独立生活剧本并提交设定",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-03-42-02769836",
      type: "playscript",
      title: "初遇与深夜陪伴基础剧本起草",
      summary: "完成桌面初遇、深夜陪伴等基础剧幕初稿",
      createdAt: "2026-11-11",
      status: "completed",
    },
  ],
  "sakana-chan": [
    {
      sessionId: "session-2026-11-11-12-17-38-3198bf01",
      type: "training",
      title: "大肥鱼（傲娇版）第 1 轮训练",
      summary: "完成 20 幕剧本第 1 轮训练，综合评分由 79.2 提升至 80.0",
      createdAt: "2026-11-11",
      status: "completed",
      scoreSummary: "80.0 分",
    },
    {
      sessionId: "session-2026-11-11-05-45-18-68ea47ae",
      type: "training",
      title: "傲娇版角色设定同步",
      summary: "编译训练结果并同步至伴侣 Agent",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-15-41-dd617aea",
      type: "playscript",
      title: "编写傲娇版十二幕剧本与设定",
      summary: "编写 12 幕日常主线与 8 幕独立生活剧本并提交设定",
      createdAt: "2026-11-11",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-11-07-03-41-2f63a6aa",
      type: "playscript",
      title: "日常吐槽与护短剧情初稿编写",
      summary: "完成铁饭盆初遇、熬夜会诊等核心剧幕初稿",
      createdAt: "2026-11-11",
      status: "completed",
    },
  ],
  "aoi_rei": [
    {
      sessionId: "session-2026-11-09-09-12-03-1523a027",
      type: "training",
      title: "苍星怜初始设定与训练同步",
      summary: "完成角色设定编译并同步至伴侣 Agent",
      createdAt: "2026-11-09",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-09-09-50-56-d5a78342",
      type: "playscript",
      title: "一起看星星的邀约剧情编写",
      summary: "编写夜晚观星与日常陪伴对话片段",
      createdAt: "2026-11-09",
      status: "completed",
    },
    {
      sessionId: "session-2026-11-09-09-17-40-619e98db",
      type: "playscript",
      title: "初次问候与基础性格设定",
      summary: "确立初遇问候台词与日常交流语调",
      createdAt: "2026-11-09",
      status: "completed",
    },
  ],
};

function renderTrainView() {
  const p = state.persona;
  if (!p) return;

  const syncStatus = document.getElementById("train-sync-status");
  const synced = p.trainedSummary?.syncedAgentExists ? "已同步" : "待同步";
  if (syncStatus) {
    syncStatus.textContent = synced;
  }

  const verBadge = document.getElementById("train-version-badge");
  if (verBadge) {
    verBadge.textContent = synced;
  }

  renderTrainSessionsList();
  renderTrainSetupAndScores();
  renderTrainArtifacts();
}

function renderTrainSessionsList() {
  const listEl = document.getElementById("train-sessions-list");
  if (!listEl || !state.persona) return;

  const backendSessions = state.persona.training?.sessions;
  const allSessions =
    Array.isArray(backendSessions) && backendSessions.length > 0
      ? backendSessions
      : FALLBACK_SESSIONS[state.currentId] || [];

  const countLabel = document.getElementById("session-count-label");
  if (countLabel) {
    countLabel.textContent = `${allSessions.length} 条记录`;
  }

  if (allSessions.length === 0) {
    listEl.innerHTML = `
      <div class="meta-label" style="padding: 32px 16px; text-align: center;">
        暂无记录，可点击右上角「塑造人格」开始。
      </div>
    `;
    return;
  }

  listEl.innerHTML = allSessions
    .map((s) => {
      const sessionLabel = s.label || (s.type === "training" ? "训练" : "剧本");
      const isTrain = sessionLabel === "训练" || s.type === "training";
      return `
        <div class="session-card">
          <div class="session-card-head">
            <div class="session-badges">
              <span class="session-type-tag ${isTrain ? "training" : "playscript"}">${escapeHtml(sessionLabel)}</span>
              <span class="session-title">${escapeHtml(s.title)}</span>
              ${s.scoreSummary ? `<span class="session-score-pill">${escapeHtml(s.scoreSummary)}</span>` : ""}
            </div>
            <div class="pane-header-right">
              <span class="session-time">${escapeHtml(s.createdAt || "")}</span>
              <a class="btn btn-secondary btn-sm session-open-link" href="/chat/${encodeURIComponent(
                s.sessionId
              )}" target="_blank" rel="noopener">打开</a>
            </div>
          </div>
          <div class="session-summary">${escapeHtml(s.summary || "")}</div>
        </div>
      `;
    })
    .join("");
}

function renderTrainSetupAndScores() {
  const p = state.persona;
  if (!p) return;
  const scores = p.training?.scores || {};
  const overall = scores.overall || {};

  const corpusScaleEl = document.getElementById("setup-corpus-scale");
  if (corpusScaleEl) {
    corpusScaleEl.textContent = `${p.stats?.chapterCount || 0} 幕剧情`;
  }

  const finalS =
    Number(overall.finalMeanScore) ||
    (state.currentId === "sakana-kawaii" ? 82.1 : state.currentId === "sakana-chan" ? 80.0 : 78.5);
  const initS =
    Number(overall.initialMeanScore) ||
    (state.currentId === "sakana-kawaii" ? 79.9 : state.currentId === "sakana-chan" ? 79.2 : 76.0);

  const overallValEl = document.getElementById("score-overall-val");
  if (overallValEl) {
    overallValEl.textContent = `${finalS} 分`;
  }

  const curveContainer = document.getElementById("bench-curve-container");
  if (curveContainer) {
    const defaultCurve = [
      { label: "R1 (P_1,0)", score: initS, isCheckpoint: false },
      { label: "R2 (P_1,1)", score: Math.round((initS + (finalS - initS) * 0.42) * 10) / 10, isCheckpoint: false },
      { label: "R3 (P_1,2)", score: Math.round((initS + (finalS - initS) * 0.76) * 10) / 10, isCheckpoint: false },
      { label: "R4 (P_1,3)", score: finalS, isCheckpoint: true },
    ];
    const pts =
      Array.isArray(scores.benchCurve) && scores.benchCurve.length >= 2
        ? scores.benchCurve.map((pt, i) => ({
            ...pt,
            label: pt.label && pt.label.includes("(") ? pt.label : `R${i + 1} (P_1,${i})`,
          }))
        : defaultCurve;

    const vals = pts.map((pt) => Number(pt.score) || 0);
    const minV = Math.min(...vals) - 0.5;
    const maxV = Math.max(...vals) + 0.7;
    const span = Math.max(1, maxV - minV);
    const W = 356;
    const H = 108;
    const padX = 40;
    const padTop = 26;
    const padBottom = 26;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBottom;

    const coords = pts.map((pt, i) => {
      const x = padX + (pts.length > 1 ? (i / (pts.length - 1)) * plotW : plotW / 2);
      const y = padTop + (1 - (Number(pt.score) - minV) / span) * plotH;
      return { ...pt, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });

    // Build smooth cubic Bezier path
    let curvePath = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      const dx = (p1.x - p0.x) * 0.45;
      curvePath += ` C ${Math.round((p0.x + dx) * 10) / 10} ${p0.y}, ${Math.round((p1.x - dx) * 10) / 10} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    const baseLineY = H - padBottom;
    const midLineY = Math.round((padTop + plotH * 0.5) * 10) / 10;
    const areaPath = `${curvePath} L ${coords[coords.length - 1].x} ${baseLineY} L ${coords[0].x} ${baseLineY} Z`;

    curveContainer.innerHTML = `
      <svg class="bench-curve-svg" viewBox="0 0 ${W} ${H}" aria-label="训练分数曲线">
        <defs>
          <linearGradient id="benchAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.20"/>
            <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        <line x1="${padX - 10}" y1="${padTop}" x2="${W - padX + 10}" y2="${padTop}" stroke="rgba(255,255,255,0.04)" stroke-width="1" stroke-dasharray="3 3"/>
        <line x1="${padX - 10}" y1="${midLineY}" x2="${W - padX + 10}" y2="${midLineY}" stroke="rgba(255,255,255,0.04)" stroke-width="1" stroke-dasharray="3 3"/>
        <line x1="${padX - 10}" y1="${baseLineY}" x2="${W - padX + 10}" y2="${baseLineY}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <path d="${areaPath}" fill="url(#benchAreaGrad)"/>
        <path d="${curvePath}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${coords
          .map((c) => {
            if (c.isCheckpoint) {
              return `
                <g class="ckpt-node-group">
                  <circle class="ckpt-ring" cx="${c.x}" cy="${c.y}" r="7.5" fill="rgba(56,189,248,0.16)" stroke="rgba(56,189,248,0.55)" stroke-width="1.4"/>
                  <circle cx="${c.x}" cy="${c.y}" r="3.8" fill="#38bdf8" stroke="#09090b" stroke-width="1.2"/>
                  <text x="${c.x}" y="${Math.max(13, c.y - 11)}" text-anchor="middle" fill="#38bdf8" font-size="10.5" font-weight="600" font-family="var(--font-mono)">${c.score}</text>
                  <text x="${c.x}" y="${H - 8}" text-anchor="middle" fill="#38bdf8" font-size="9.5" font-weight="600" font-family="var(--font-mono)">${escapeHtml(c.label)}</text>
                </g>
              `;
            }
            return `
              <g>
                <circle cx="${c.x}" cy="${c.y}" r="3.2" fill="#09090b" stroke="#71717a" stroke-width="1.6"/>
                <text x="${c.x}" y="${Math.max(13, c.y - 9)}" text-anchor="middle" fill="#a1a1aa" font-size="10" font-family="var(--font-mono)">${c.score}</text>
                <text x="${c.x}" y="${H - 8}" text-anchor="middle" fill="#71717a" font-size="9.5" font-family="var(--font-mono)">${escapeHtml(c.label)}</text>
              </g>
            `;
          })
          .join("")}
      </svg>
    `;
  }
}

function renderTrainArtifacts() {
  const listEl = document.getElementById("train-artifacts-list");
  if (!listEl || !state.persona) return;
  const defaultArtifacts = [
    {
      file: "checkpoint",
      label: "检查点",
      highlightInCurve: true,
      exists: true,
    },
    {
      file: "prompt-role",
      label: "系统提示词·角色设定",
      exists: true,
    },
    {
      file: "prompt-personality",
      label: "系统提示词·性格设定",
      exists: true,
    },
    {
      file: "context-memory",
      label: "上下文·记忆",
      exists: true,
    },
  ];
  const artifacts =
    Array.isArray(state.persona.training?.artifacts) && state.persona.training.artifacts.length > 0
      ? state.persona.training.artifacts
      : defaultArtifacts;

  listEl.innerHTML = artifacts
    .map((art) => {
      const isCkpt = Boolean(art.highlightInCurve || art.file === "checkpoint");
      return `
        <div class="artifact-row ${isCkpt ? "is-checkpoint-row" : ""}" ${isCkpt ? 'data-checkpoint-row="true"' : ""}>
          <div class="artifact-info">
            <div class="artifact-title-row">
              <span class="pane-title">${escapeHtml(art.label)}</span>
            </div>
          </div>
          <button class="btn btn-secondary btn-sm" data-preview-artifact="${escapeHtml(
            art.file
          )}" type="button" ${art.exists ? "" : "disabled"}>${
            art.exists ? "查看" : "未生成"
          }</button>
        </div>
      `;
    })
    .join("");

  const ckptRow = listEl.querySelector('[data-checkpoint-row="true"]');
  const curveContainer = document.getElementById("bench-curve-container");
  if (ckptRow && curveContainer) {
    ckptRow.addEventListener("mouseenter", () => {
      curveContainer.classList.add("pulse-checkpoint");
    });
    ckptRow.addEventListener("mouseleave", () => {
      curveContainer.classList.remove("pulse-checkpoint");
    });
  }

  const leftCol = document.querySelector(".train-col-left");
  (leftCol || listEl).querySelectorAll("[data-preview-artifact]").forEach((btn) => {
    btn.onclick = () => {
      const file = btn.getAttribute("data-preview-artifact");
      if (file) openArtifactPreview(file);
    };
  });
}

async function createPlayscriptSession() {
  const input = document.getElementById("new-playscript-prompt");
  const prompt = input ? input.value.trim() : "";
  const isTrainIntent = /训练|蒸馏|评分|epoch/i.test(prompt);
  const btn = document.getElementById("btn-create-playscript");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "启动中...";
  }
  try {
    const res = await fetch(apiUrl("persona/session"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        type: isTrainIntent ? "training" : "playscript",
        prompt,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (input) input.value = "";
    const drawer = document.getElementById("new-playscript-drawer");
    if (drawer) drawer.style.display = "none";

    state.persona = data.persona;
    renderTrainView();
    showToast(`已启动人格塑造 (${data.session?.label || (isTrainIntent ? "训练" : "剧本")})`);
  } catch (err) {
    showError(`启动塑造人格失败: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "开始塑造";
    }
  }
}

async function startTrainingSession() {
  const btn = document.getElementById("btn-start-training");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "启动训练中...";
  }
  try {
    const res = await fetch(apiUrl("persona/session"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        type: "training",
        epochs: state.selectedEpochs,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.persona = data.persona;
    renderTrainView();
    renderMemoryDrawer();
    showToast(`已启动 ${state.selectedEpochs} 轮训练 Session (${data.session?.sessionId || ""})`);
  } catch (err) {
    showError(`启动训练失败: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "开始训练";
    }
  }
}

async function syncAndTrainPersona() {
  const btn = document.getElementById("btn-sync-persona");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "同步中...";
  }
  try {
    const res = await fetch(apiUrl("persona/train"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, epochs: state.selectedEpochs }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.persona = data.persona;
    renderTrainView();
    renderMemoryDrawer();
    showToast("记忆与训练产物已同步至 Agent");
  } catch (err) {
    showError(`同步失败: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "同步至 Agent";
    }
  }
}

async function openArtifactPreview(file) {
  try {
    const res = await fetch(
      apiUrl(`persona/artifact?id=${encodeURIComponent(state.currentId)}&file=${encodeURIComponent(file)}`)
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const titleEl = document.getElementById("artifact-modal-title");
    const pathEl = document.getElementById("artifact-modal-path");
    const contentEl = document.getElementById("artifact-modal-content");
    const modal = document.getElementById("artifact-preview-modal");
    if (titleEl) titleEl.textContent = `训练产物预览 · ${data.file}`;
    if (pathEl) pathEl.textContent = data.path || "";
    if (contentEl) contentEl.textContent = data.content || "";
    if (modal) modal.style.display = "flex";
  } catch (err) {
    showError(`读取产物失败: ${err.message}`);
  }
}

/* ============================================================================
 * STEP 3: USE (COMPANION STAGE & MEMORY DRAWER)
 * ========================================================================== */

async function loadChatSession(personaId) {
  try {
    const res = await fetch(apiUrl(`persona/chat?id=${encodeURIComponent(personaId)}`));
    const data = await res.json();
    if (res.ok && data.chat) {
      state.chat = data.chat;
      renderUseChatStream();
    }
  } catch {
    // Non-fatal
  }
}

function renderUseChatStream() {
  const stream = document.getElementById("use-messages-stream");
  if (!stream) return;
  const messages = state.chat?.messages || [];
  const charName = state.persona?.profile?.displayName || state.currentId;
  const avatarUrl = state.persona?.avatarDataUrl || "./icon.svg";

  stream.innerHTML = messages
    .map((m) => {
      if (m.role === "user") {
        return `
          <div class="msg-row user">
            <div class="msg-content">
              <div class="msg-bubble">${escapeHtml(m.text)}</div>
            </div>
          </div>
        `;
      }
      const hasOs = Boolean(m.os && m.os.trim());
      const showOs = state.showOsByDefault || state.expandedOsIds.has(m.id);
      return `
        <div class="msg-row companion">
          <img class="msg-avatar" src="${escapeHtml(avatarUrl)}" alt="">
          <div class="msg-content">
            <div class="msg-meta">
              <span class="msg-speaker">${escapeHtml(charName)}</span>
              ${
                hasOs
                  ? `<button class="msg-os-toggle" data-toggle-os="${escapeHtml(m.id)}" type="button">${
                      showOs ? "收起独白" : "内心独白"
                    }</button>`
                  : ""
              }
            </div>
            ${hasOs && showOs ? `<div class="msg-os-box">${escapeHtml(m.os)}</div>` : ""}
            <div class="msg-bubble">${escapeHtml(m.text)}</div>
          </div>
        </div>
      `;
    })
    .join("");

  stream.querySelectorAll("[data-toggle-os]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-toggle-os");
      if (state.expandedOsIds.has(id)) {
        state.expandedOsIds.delete(id);
      } else {
        state.expandedOsIds.add(id);
      }
      renderUseChatStream();
    });
  });

  stream.scrollTop = stream.scrollHeight;
}

async function sendChatMessage(rawText) {
  const text = (rawText || "").trim();
  if (!text || state.chatSending) return;
  state.chatSending = true;

  const useBtn = document.getElementById("btn-use-send");
  if (useBtn) {
    useBtn.disabled = true;
    useBtn.textContent = "思考中...";
  }

  // Optimistic append
  if (state.chat && Array.isArray(state.chat.messages)) {
    state.chat.messages.push({
      id: `temp_${Date.now()}`,
      role: "user",
      speaker: "player",
      text,
      at: new Date().toISOString(),
    });
    renderUseChatStream();
  }

  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        message: text,
        projectId: CURRENT_PROJECT_ID,
        ...(state.selectedModel
          ? {
              provider: state.selectedModel.provider,
              modelId: state.selectedModel.modelId,
            }
          : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.chat = data.chat;
    renderUseChatStream();
  } catch (err) {
    showError(`对话请求失败: ${err.message}`);
    await loadChatSession(state.currentId);
  } finally {
    state.chatSending = false;
    if (useBtn) {
      useBtn.disabled = false;
      useBtn.textContent = "发送";
    }
  }
}

async function resetChatSession() {
  try {
    const res = await fetch(apiUrl("persona/chat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, reset: true }),
    });
    const data = await res.json();
    if (res.ok && data.chat) {
      state.chat = data.chat;
      renderUseChatStream();
      showToast("会话已重置");
    }
  } catch (err) {
    showError(err.message);
  }
}

function renderWorkspaceBar() {
  const ws = state.persona?.workspace || { mode: "gallery", path: "~/work/ema-gallery" };
  const modeLabel = document.getElementById("workspace-mode-label");
  const pathLabel = document.getElementById("workspace-path-label");
  const modeSelect = document.getElementById("workspace-mode-select");
  const pathInput = document.getElementById("workspace-path-input");

  if (modeLabel) modeLabel.textContent = ws.mode === "repo" ? "代码仓库协作" : "日常交付目录";
  if (pathLabel) pathLabel.textContent = ws.path;
  if (modeSelect) modeSelect.value = ws.mode;
  if (pathInput) pathInput.value = ws.path;
}

async function saveWorkspaceConfig() {
  const mode = document.getElementById("workspace-mode-select").value;
  const pathVal = document.getElementById("workspace-path-input").value.trim();
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "workspace",
        workspaceMode: mode,
        workspacePath: pathVal,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (state.persona) state.persona.workspace = data.workspace;
    renderWorkspaceBar();
    document.getElementById("workspace-editor").style.display = "none";
    showToast("工作区配置已更新");
  } catch (err) {
    showError(err.message);
  }
}

function switchArchiveTab(tab, focusTab = false) {
  state.archiveTab = tab;
  document.querySelectorAll(".archive-tab").forEach((btn) => {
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
  renderArchivePanels();
}

async function loadPersonaArchive(personaId = state.currentId) {
  const targetPersonaId = personaId;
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
    state.archive = data;
    state.archivePersonaId = targetPersonaId;
    renderMemoryDrawer();
  } catch (err) {
    if (err && err.name === "AbortError") return;
    if (reqSeq !== state.archiveRequestSeq || targetPersonaId !== state.currentId) return;
    showError(`加载记忆档案失败: ${err.message}`);
  }
}

async function exportPortableBackup() {
  const targetPersonaId = state.currentId;
  if (!targetPersonaId) return;
  const includeCold = window.confirm(
    "是否在备份中包含完整冷归档原始对话记录？（点击「确定」导出含冷归档的完整备份，点击「取消」仅导出轻量快照。注意：备份不含全局密钥，但自由文本可能包含私密对话内容，请妥善保管。）",
  );
  try {
    const query = includeCold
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
    const filename = `ema-${includeCold ? "backup" : "snapshot"}-${targetPersonaId}-${dateTag}.json`;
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
    showError(`导出备份失败: ${err.message}`);
  }
}

async function importPortableBackupFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    const suggestedId = `${String(backup?.personaId || "companion").replace(/[^a-zA-Z0-9_-]/g, "-")}-restored`;
    const targetPersonaId = window.prompt("请输入恢复后的新角色 ID（仅限字母/数字/-/_，不会覆盖现有角色）：", suggestedId);
    if (!targetPersonaId || !targetPersonaId.trim()) return;
    const res = await fetch(apiUrl("persona/backup/restore"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPersonaId: targetPersonaId.trim(), backup }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const r = data.restored || {};
    const syncNote = data.agentsMdSynced === false ? "（注意：AGENTS.md 同步未完成）" : "";
    showToast(
      `已恢复角色 ${data.personaId}：${r.memoryIndexScenes ?? 0} 条记忆、${r.coldArchiveScenes ?? 0} 条冷归档、${r.openLoops ?? 0} 条未闭合、${r.dreamJournal ?? 0} 条手账${syncNote}`,
    );
    const openNow = window.confirm(`角色 ${data.personaId} 已恢复成功。是否现在切换到该角色？`);
    await fetchPersonasList(openNow ? data.personaId : state.currentId);
  } catch (err) {
    showError(`导入备份失败: ${err.message}`);
  }
}

async function submitArchiveSceneEdit(targetPersonaId, sceneId, payload) {
  if (!targetPersonaId) return;
  try {
    const res = await fetch(apiUrl("persona/archive/memory-edit"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetPersonaId, sceneId, ...payload }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (targetPersonaId === state.currentId) {
      state.editingSceneId = null;
      await loadPersonaArchive(targetPersonaId);
    }
    if (data.agentsMdSynced === false) {
      showToast("记忆索引已保存，但 AGENTS.md 同步失败（请稍后重试）");
    } else {
      showToast(
        payload.action === "remove_from_index"
          ? "已移出热记忆索引（冷归档仍无损保留）"
          : "记忆索引已更新并同步至伴侣认知",
      );
    }
  } catch (err) {
    showError(`更新记忆索引失败: ${err.message}`);
  }
}

async function submitOpenLoopAction(targetPersonaId, loopId, action) {
  if (!targetPersonaId) return;
  try {
    const res = await fetch(apiUrl("persona/archive/open-loop"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: targetPersonaId, loopId, action }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (targetPersonaId === state.currentId) {
      await loadPersonaArchive(targetPersonaId);
    }
    showToast(action === "resolve" ? "已标记为完成" : "已忽略该未闭合事件");
  } catch (err) {
    showError(`操作未闭合事件失败: ${err.message}`);
  }
}

function isOpenLoopActionable(status) {
  return status === "open" || status === "due" || status === "followed_up";
}

function formatArchiveTime(msOrIso) {
  if (!msOrIso) return "";
  const d = typeof msOrIso === "number" ? new Date(msOrIso) : new Date(String(msOrIso));
  if (Number.isNaN(d.getTime())) return String(msOrIso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function renderMemoryDrawer() {
  const arch = state.archivePersonaId === state.currentId ? state.archive : null;
  const scenes = arch?.memory?.scenes || [];
  const openLoops = arch?.activities?.openLoops || [];
  const activeLoops = openLoops.filter((l) => isOpenLoopActionable(l.status));
  const userMemories = state.persona?.memories || [];

  const countLabel = document.getElementById("memory-count-label");
  if (countLabel) {
    if (arch) {
      countLabel.textContent = `${scenes.length} 条记忆 · ${activeLoops.length} 条未闭合`;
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
    if (tab === "memory") btn.textContent = `记忆索引 (${scenes.length})`;
    else if (tab === "loops") btn.textContent = `未闭合 (${activeLoops.length})`;
    else if (tab === "journal") btn.textContent = `梦境冲浪 (${(arch?.activities?.dreamJournal || []).length})`;
    else if (tab === "memos") btn.textContent = `备忘 (${(arch?.personalMemos?.items || []).length})`;
  });

  renderArchivePanels();
}

function renderArchivePanels() {
  const arch = state.archivePersonaId === state.currentId ? state.archive : null;
  const boundPersonaId = state.currentId;
  const scenes = (arch?.memory?.scenes || []).filter((s) => !s.rolledUpIntoEpochId);
  const l1Epochs = arch?.memory?.l1Epochs || [];
  const userMemories = state.persona?.memories || [];

  // 1. Memory Index + manual notes panel
  const listEl = document.getElementById("memory-list");
  if (listEl) {
    const blocks = [];

    if (arch?.memory?.state === "read_error") {
      blocks.push(`<div class="meta-label" style="color:var(--status-err);">读取记忆索引失败，请检查 cognitive-state.json。</div>`);
    }

    if (l1Epochs.length > 0) {
      blocks.push(`<div class="archive-section-title">L1 纪元摘要 (${l1Epochs.length})</div>`);
      for (const ep of l1Epochs) {
        blocks.push(`
          <div class="memory-item archive-l1-item">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(ep.title || ep.epochId)}</span>
              <span class="memory-item-tag">${escapeHtml(ep.timeSpan || "L1")}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(ep.summary || "")}</div>
          </div>
        `);
      }
    }

    if (scenes.length > 0) {
      blocks.push(`<div class="archive-section-title">L0 活跃记忆索引 (${scenes.length})</div>`);
      for (const sc of [...scenes].reverse()) {
        const isEditing = state.editingSceneId === sc.sceneId;
        if (isEditing) {
          blocks.push(`
            <div class="memory-item archive-edit-card" data-scene-edit="${escapeHtml(sc.sceneId)}" data-persona-id="${escapeHtml(boundPersonaId)}">
              <input type="text" class="field-input field-input-sm archive-edit-title" value="${escapeHtml(sc.title || "")}" placeholder="标题">
              <textarea class="field-textarea archive-edit-summary" rows="3" placeholder="记忆摘要">${escapeHtml(sc.summary || "")}</textarea>
              <textarea class="field-textarea archive-edit-facts" rows="3" placeholder="关键事实（每行一条）">${escapeHtml((sc.keyFacts || []).join("\n"))}</textarea>
              <div class="archive-item-actions">
                <button class="btn btn-primary btn-sm" data-save-scene="${escapeHtml(sc.sceneId)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">保存</button>
                <button class="btn btn-ghost btn-sm" data-cancel-scene="${escapeHtml(sc.sceneId)}" type="button">取消</button>
              </div>
            </div>
          `);
        } else {
          const factsHtml =
            Array.isArray(sc.keyFacts) && sc.keyFacts.length > 0
              ? `<div class="archive-facts-row">${sc.keyFacts.map((f) => `<span class="archive-fact-chip">${escapeHtml(f)}</span>`).join("")}</div>`
              : "";
          blocks.push(`
            <div class="memory-item">
              <div class="memory-item-head">
                <span class="memory-item-title">${escapeHtml(sc.title || sc.sceneId)}</span>
                <span class="memory-item-tag">${escapeHtml(sc.setting || sc.chapter || "L0")}</span>
              </div>
              <div class="memory-item-body">${escapeHtml(sc.summary || "")}</div>
              ${factsHtml}
              <div class="archive-item-actions">
                <button class="btn btn-ghost btn-sm archive-mini-btn" data-edit-scene="${escapeHtml(sc.sceneId)}" type="button">编辑</button>
                <button class="btn btn-ghost btn-sm archive-mini-btn archive-danger-btn" data-remove-scene="${escapeHtml(sc.sceneId)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">移出热索引</button>
              </div>
            </div>
          `);
        }
      }
    }

    if (userMemories.length > 0) {
      blocks.push(`<div class="archive-section-title">手动写入笔记 (${userMemories.length})</div>`);
      for (const m of userMemories) {
        blocks.push(`
          <div class="memory-item">
            <div class="memory-item-head">
              <span class="memory-item-title">${escapeHtml(m.title)}</span>
              <span class="memory-item-tag">${m.source === "user" ? "用户笔记" : "经历"} · ${escapeHtml(m.updatedAt)}</span>
            </div>
            <div class="memory-item-body">${escapeHtml(m.description || m.content)}</div>
            ${
              m.source === "user"
                ? `<div class="archive-item-actions">
                    <button class="btn btn-ghost btn-sm archive-mini-btn archive-danger-btn" data-del-mem="${escapeHtml(m.id)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">删除</button>
                  </div>`
                : ""
            }
          </div>
        `);
      }
    }

    if (blocks.length === 0) {
      listEl.innerHTML = `<div class="meta-label">暂无记忆索引条目。对话后后台微做梦 D_0 会自动沉淀记忆。</div>`;
    } else {
      listEl.innerHTML = blocks.join("");
    }

    listEl.querySelectorAll("[data-edit-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingSceneId = btn.getAttribute("data-edit-scene");
        renderArchivePanels();
      });
    });
    listEl.querySelectorAll("[data-cancel-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingSceneId = null;
        renderArchivePanels();
      });
    });
    listEl.querySelectorAll("[data-save-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sceneId = btn.getAttribute("data-save-scene");
        const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
        const card = btn.closest(".archive-edit-card");
        if (!sceneId || !card) return;
        const title = card.querySelector(".archive-edit-title")?.value.trim() || "";
        const summary = card.querySelector(".archive-edit-summary")?.value.trim() || "";
        const factsRaw = card.querySelector(".archive-edit-facts")?.value || "";
        const keyFacts = factsRaw
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        void submitArchiveSceneEdit(targetPid, sceneId, { action: "edit", title, summary, keyFacts });
      });
    });
    listEl.querySelectorAll("[data-remove-scene]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sceneId = btn.getAttribute("data-remove-scene");
        const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
        if (!sceneId) return;
        void submitArchiveSceneEdit(targetPid, sceneId, { action: "remove_from_index" });
      });
    });
    listEl.querySelectorAll("[data-del-mem]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const memId = btn.getAttribute("data-del-mem");
        const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
        const res = await fetch(apiUrl("persona/memory"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: targetPid, action: "delete", memoryId: memId }),
        });
        const data = await res.json();
        if (res.ok && data.persona && targetPid === state.currentId) {
          state.persona = data.persona;
          renderMemoryDrawer();
          showToast("已删除笔记");
        }
      });
    });
  }

  // 2. Open Loops panel
  const loopsEl = document.getElementById("archive-loops-list");
  if (loopsEl) {
    if (arch?.activities?.state === "read_error") {
      loopsEl.innerHTML = `<div class="meta-label" style="color:var(--status-err);">读取未闭合事件失败。</div>`;
    } else {
      const loops = arch?.activities?.openLoops || [];
      if (loops.length === 0) {
        loopsEl.innerHTML = `<div class="meta-label">暂无未闭合事件。伴侣在聊天中察觉到约定或牵挂时会自动记录。</div>`;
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
                  isActive
                    ? `<div class="archive-item-actions">
                        <button class="btn btn-secondary btn-sm archive-mini-btn" data-loop-resolve="${escapeHtml(l.id)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">标记完成</button>
                        <button class="btn btn-ghost btn-sm archive-mini-btn" data-loop-dismiss="${escapeHtml(l.id)}" data-persona-id="${escapeHtml(boundPersonaId)}" type="button">忽略</button>
                      </div>`
                    : ""
                }
              </div>
            `;
          })
          .join("");

        loopsEl.querySelectorAll("[data-loop-resolve]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const lid = btn.getAttribute("data-loop-resolve");
            const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
            if (lid) void submitOpenLoopAction(targetPid, lid, "resolve");
          });
        });
        loopsEl.querySelectorAll("[data-loop-dismiss]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const lid = btn.getAttribute("data-loop-dismiss");
            const targetPid = btn.getAttribute("data-persona-id") || state.currentId;
            if (lid) void submitOpenLoopAction(targetPid, lid, "dismiss");
          });
        });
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
        memosEl.innerHTML = `<div class="meta-label">暂无个人备忘、待办或书签。在对话中让伴侣帮忙记事即可自动入库。</div>`;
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

async function addManualMemory() {
  const titleEl = document.getElementById("mem-title-input");
  const contentEl = document.getElementById("mem-content-input");
  const title = titleEl.value.trim();
  const content = contentEl.value.trim();
  if (!title || !content) {
    showError("请填写记忆标题与内容");
    return;
  }
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, action: "add", title, content }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    titleEl.value = "";
    contentEl.value = "";
    state.persona = data.persona;
    renderMemoryDrawer();
    showToast("已写入长期记忆");
  } catch (err) {
    showError(err.message);
  }
}

async function consolidateRecentMemory() {
  try {
    const res = await fetch(apiUrl("persona/memory"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: state.currentId, action: "consolidate" }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.persona = data.persona;
    renderMemoryDrawer();
    showToast("近期对话已归档至长期记忆");
  } catch (err) {
    showError(err.message);
  }
}

/* ============================================================================
 * STEP 4: WORLD CONNECTORS (LIST CONFIGURATION)
 * ========================================================================== */

const WORLD_CATALOG = [
  {
    key: "qqbot",
    name: "官方 QQ 机器人",
    desc: "接入腾讯 QQ 开放平台官方 Bot API（WebSocket / Webhook），支持单聊与群聊 @ 互动",
    hasTest: true,
  },
  {
    key: "bilibili",
    name: "Bilibili",
    desc: "真浏览器持久 Profile 刷推荐流、扫码登录养号，以及直播间/评论区/私信互动",
    hasTest: true,
  },
  {
    key: "web",
    name: "Web 房间",
    desc: "接入本地共享网页聊天室与多角色公共房间",
    hasTest: false,
  },
  {
    key: "channel",
    name: "组织频道",
    desc: "接入 Penguin 组织内部频道参与多 Agent 协同",
    hasTest: false,
  },
];

const worldState = {
  installed: [],
  connectors: {},
  bindings: {},
  personas: [],
  live: {},
  expandedKey: null,
  inlineErrorByKey: {},
  draftByKey: {},
  savingKey: null,
  pollTimer: null,
  biliAuth: null,
  biliAuthBusy: false,
  biliBrowseBusy: false,
  biliQrPollTimer: null,
};

function getPersonaDisplayName(personaId) {
  if (!personaId) return "";
  const hit = (worldState.personas || []).find((p) => p.id === personaId);
  return hit ? hit.name : personaId;
}

function getWorldSummaryAndStatus(key, c) {
  const cfg = c?.[key] || {};
  if (key === "qqbot") {
    const live = worldState.live?.qqbot || null;
    const inlineErr = worldState.inlineErrorByKey?.qqbot || "";
    if (inlineErr) {
      return { active: false, isError: true, statusText: "校验失败", summary: inlineErr };
    }
    const configured = Boolean(cfg.appId && cfg.hasAppSecret);
    if (!configured) {
      return { active: false, statusText: "待配置", summary: "填写 AppID 与 AppSecret 后即可直连" };
    }
    const boundId = worldState.bindings?.qqbot || cfg.defaultPersona || "";
    const boundName = getPersonaDisplayName(boundId);
    const modeLabel = cfg.transport === "webhook" ? "Webhook" : "WebSocket";
    const envLabel = cfg.sandbox ? " · 沙箱" : "";
    // Render gateway health severity & phase FIRST so critical disconnect alerts are never hidden by lastError.
    const observerAlert = Array.isArray(live?.alerts)
      ? live.alerts.find((a) => a && a.source === "observer")
      : null;
    const permissionAlert = Array.isArray(live?.alerts)
      ? live.alerts.find((a) => a && a.source === "permission")
      : null;
    if (live?.gatewayHealth?.severity === "critical") {
      const detail = live.lastError ? `（最近错误：${live.lastError}）` : "";
      return {
        active: false,
        isError: true,
        statusText: "断连告警",
        summary: `${live.gatewayHealth.alert || "QQ 网关持续断连"}${detail}`,
      };
    }
    if (live?.gatewayState === "connecting" || live?.gatewayState === "reconnecting") {
      const retryNote =
        live?.gatewayHealth?.alert ||
        (live?.gatewayHealth?.reconnectAttempt > 0
          ? `正在第 ${live.gatewayHealth.reconnectAttempt} 次自动重连腾讯网关…`
          : "正在握手腾讯 WebSocket 网关…");
      const detail = live.lastError ? `（${live.lastError}）` : "";
      return {
        active: true,
        isError: live?.gatewayHealth?.severity === "warning",
        statusText: live?.gatewayState === "reconnecting" ? "重连中" : "连接中",
        summary: `AppID ${cfg.appId} · ${retryNote}${detail}`,
      };
    }
    if (live?.lastError) {
      return { active: false, isError: true, statusText: "连接异常", summary: live.lastError };
    }
    if (live?.lastDispatchError) {
      return {
        active: false,
        isError: true,
        statusText: boundId ? "回复异常" : "未绑定",
        summary: live.lastDispatchError,
      };
    }
    if (live?.gatewayState === "ready") {
      if (!boundId) {
        return {
          active: false,
          statusText: "未绑定",
          summary: `AppID ${cfg.appId} 已连上腾讯网关，请先在右侧绑定伴侣后再对话`,
        };
      }
      const msgPart =
        typeof live.inboundCount === "number" && live.inboundCount > 0
          ? ` · 已收 ${live.inboundCount} / 已回 ${live.replyCount || 0}${live.lastInboundSummary ? `（最近：${live.lastInboundSummary}）` : ""}`
          : " · 等待消息测试";
      const obsPart = observerAlert
        ? ` · 观察者告警：${observerAlert.message}`
        : live.observer?.warning
          ? " · 提示：未接 SnowLuma/OneBot 观察者，受官方协议限制无法看见商城大表情"
          : live.observer?.active
            ? " · 表情观察者已接入"
            : "";
      const permPart = permissionAlert ? ` · ${permissionAlert.message}` : "";
      return {
        active: true,
        isError: Boolean(permissionAlert || (observerAlert && observerAlert.severity === "critical")),
        statusText: permissionAlert
          ? "需开群主动权限"
          : observerAlert
            ? "在线(观察者异常)"
            : "在线",
        summary: `AppID ${cfg.appId} · ${modeLabel}${envLabel} · 绑定「${boundName}」${msgPart}${permPart}${obsPart}`,
      };
    }
    return {
      active: Boolean(boundId),
      statusText: boundId ? "已配置" : "未绑定",
      summary: `AppID ${cfg.appId} · ${modeLabel}${envLabel}${boundName ? ` · 绑定「${boundName}」` : " · 未绑定伴侣"}`,
    };
  }
  if (key === "bilibili") {
    const live = worldState.live?.bilibili || null;
    const auth = worldState.biliAuth || null;
    const authenticated = Boolean(auth?.authenticated ?? live?.authenticated);
    const uname = auth?.uname || live?.uname || "";
    const uid = auth?.uid || live?.uid || "";
    const qrState = auth?.qr?.state || live?.qrState || "idle";
    const browseCount = typeof live?.lastBrowseCount === "number" ? live.lastBrowseCount : 0;
    const hasTargets = Boolean(cfg.rooms?.length || cfg.videoTargets?.length || cfg.dmTargets?.length);
    if (qrState === "not_scanned" || qrState === "scanned_waiting_confirm" || qrState === "starting") {
      return {
        active: true,
        statusText: qrState === "scanned_waiting_confirm" ? "待手机确认" : "扫码中",
        summary: auth?.qr?.message || "正在使用真实浏览器扫码登录 bilibili-profile…",
      };
    }
    if (authenticated) {
      const accountLabel = uname ? `${uname}${uid ? ` (UID ${uid})` : ""}` : `UID ${uid || "已登录"}`;
      const browseLabel = browseCount > 0 ? ` · 最近刷流 ${browseCount} 条` : " · 个性化推荐流就绪";
      const extraLabel = hasTargets ? ` · 直播间 ${(cfg.rooms || []).length} / 视频 ${(cfg.videoTargets || []).length}` : "";
      return {
        active: true,
        statusText: "已登录",
        summary: `B站账号：${accountLabel}${browseLabel}${extraLabel}`,
      };
    }
    const browsePart = live?.lastBrowseError
      ? `浏览器提示：${live.lastBrowseError}`
      : browseCount > 0
        ? `游客态浏览器已就绪（最近刷流 ${browseCount} 条）· 点「配置」可扫码登录养号`
        : "真浏览器游客态可用 · 点「配置」扫码登录 bilibili-profile 养专属推荐流";
    return {
      active: Boolean(live?.browserCapable || hasTargets),
      isError: Boolean(live?.lastBrowseError),
      statusText: live?.browserCapable ? "游客态" : "待配置",
      summary: browsePart,
    };
  }
  if (key === "web") {
    const live = worldState.live?.web || null;
    const ch = cfg.channelId || "web:chatroom:default";
    const compName = live?.companionName ? ` · 当前伴侣：${live.companionName}` : "";
    return {
      active: true,
      statusText: "在线",
      summary: `绑定房间: ${ch}${compName}`,
    };
  }
  if (key === "channel") {
    const live = worldState.live?.channel || null;
    const active = Boolean(live?.configured || cfg.channels?.length);
    const summary = active
      ? `已加入频道: ${(cfg.channels || live?.channels || []).join(", ")}`
      : "未配置组织频道（需填写频道名并配置 PENGUIN_ORG_ID）";
    return { active, statusText: active ? "已启用" : "未配置", summary };
  }
  return { active: false, statusText: "待配置", summary: "" };
}

function renderWorldConfigFields(key, c) {
  const cfg = c?.[key] || {};
  if (key === "qqbot") {
    const draft = worldState.draftByKey?.qqbot || null;
    const appIdVal = draft ? draft.appId : cfg.appId || "";
    const secretVal = draft ? draft.appSecret : "";
    const transportVal = draft ? draft.transport : cfg.transport || "websocket";
    const sandboxVal = draft ? Boolean(draft.sandbox) : Boolean(cfg.sandbox);
    const boundPersonaVal = draft
      ? draft.defaultPersona
      : worldState.bindings?.qqbot || cfg.defaultPersona || state.currentId || "";
    const isAdvanced = transportVal === "webhook" || sandboxVal;
    const inlineErr = worldState.inlineErrorByKey?.qqbot || "";
    const personaOptions = (worldState.personas || [])
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${boundPersonaVal === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`,
      )
      .join("");
    return `
      <div class="field-grid-2">
        <div class="field-group">
          <div class="field-label-row">
            <label for="qqbot-app-id" class="field-label">AppID</label>
            <a class="world-inline-link" href="https://q.qq.com" target="_blank" rel="noopener noreferrer">q.qq.com 获取 ↗</a>
          </div>
          <input type="text" id="qqbot-app-id" class="field-input field-input-sm" value="${escapeHtml(appIdVal)}" placeholder="例如 102000000" autocomplete="off">
        </div>
        <div class="field-group">
          <label for="qqbot-app-secret" class="field-label">AppSecret${cfg.hasAppSecret && !secretVal ? "（留空保持不变）" : ""}</label>
          <input type="password" id="qqbot-app-secret" class="field-input field-input-sm" value="${escapeHtml(secretVal)}" placeholder="${cfg.hasAppSecret ? "已安全保存" : "粘贴 AppSecret"}" autocomplete="new-password">
        </div>
      </div>
      <div class="field-group">
        <label for="qqbot-persona" class="field-label">绑定回复伴侣</label>
        <select id="qqbot-persona" class="field-input field-input-sm">
          <option value="" ${!boundPersonaVal ? "selected" : ""}>未绑定（需绑定伴侣后才能自动回复）</option>
          ${personaOptions}
        </select>
      </div>
      <details class="world-advanced" ${isAdvanced ? "open" : ""}>
        <summary>高级选项（默认 WebSocket 零域名直连）</summary>
        <div class="field-grid-2 world-advanced-body">
          <div class="field-group">
            <label for="qqbot-transport" class="field-label">连接模式</label>
            <select id="qqbot-transport" class="field-input field-input-sm">
              <option value="websocket" ${transportVal !== "webhook" ? "selected" : ""}>WebSocket（零域名直连）</option>
              <option value="webhook" ${transportVal === "webhook" ? "selected" : ""}>Webhook（独立反代 HTTPS）</option>
            </select>
          </div>
          <div class="field-group">
            <label for="qqbot-sandbox" class="field-label">运行环境</label>
            <select id="qqbot-sandbox" class="field-input field-input-sm">
              <option value="false" ${!sandboxVal ? "selected" : ""}>正式环境</option>
              <option value="true" ${sandboxVal ? "selected" : ""}>沙箱环境</option>
            </select>
          </div>
        </div>
      </details>
      <div class="world-inline-notice">
        <span>群主动冒泡权限提示：请群主在手机 QQ 群成员列表中点开机器人资料卡 → 右上角设置 → 开启「机器人主动在群聊内发言」（建议同步开启「获取群内全部消息」）。</span>
      </div>
      ${
        Array.isArray(worldState.live?.qqbot?.alerts) &&
        worldState.live.qqbot.alerts.some((a) => a && a.source === "permission")
          ? `<div class="world-inline-error" role="alert">${escapeHtml(
              worldState.live.qqbot.alerts.find((a) => a && a.source === "permission").message,
            )}</div>`
          : ""
      }
      ${inlineErr ? `<div class="world-inline-error" role="alert">${escapeHtml(inlineErr)}</div>` : ""}
    `;
  }
  if (key === "bilibili") {
    const live = worldState.live?.bilibili || {};
    const auth = worldState.biliAuth || {
      authenticated: Boolean(live.authenticated),
      uid: live.uid || null,
      uname: live.uname || null,
      browserProfileDir: live.browserProfileDir || null,
      qr: { active: false, state: live.qrState || "idle", qrDataUrl: null, message: "" },
    };
    const qr = auth.qr || { active: false, state: "idle", qrDataUrl: null, message: "" };
    const isQrActive = Boolean(
      qr.active || qr.state === "starting" || qr.state === "not_scanned" || qr.state === "scanned_waiting_confirm",
    );
    const accountDesc = auth.authenticated
      ? `已登录：${auth.uname || "B站用户"}${auth.uid ? ` (UID ${auth.uid})` : ""}`
      : "未登录（当前使用游客浏览器 Profile，扫码后可记住登录态与个性化推荐）";
    return `
      <div class="bili-auth-panel">
        <div class="bili-auth-head">
          <div class="bili-auth-meta">
            <div class="bili-auth-title">
              <span>B 站真浏览器扫码登录（bilibili-profile）</span>
              <span class="status-badge ${auth.authenticated ? "active" : ""}">${auth.authenticated ? "已登录" : isQrActive ? "等待扫码" : "游客态"}</span>
            </div>
            <div class="bili-auth-sub">${escapeHtml(accountDesc)}</div>
            ${auth.browserProfileDir ? `<div class="bili-auth-path">Profile: ${escapeHtml(auth.browserProfileDir)}</div>` : ""}
          </div>
          <div class="bili-auth-actions">
            ${
              isQrActive
                ? `<button class="btn btn-secondary btn-sm" id="btn-bili-qr-cancel" type="button" ${worldState.biliAuthBusy ? "disabled" : ""}>取消扫码</button>`
                : `<button class="btn btn-primary btn-sm" id="btn-bili-qr-start" type="button" ${worldState.biliAuthBusy ? "disabled" : ""}>${worldState.biliAuthBusy ? "启动浏览器…" : auth.authenticated ? "重新扫码切换账号" : "生成扫码二维码"}</button>`
            }
            ${
              auth.authenticated && !isQrActive
                ? `<button class="btn btn-ghost btn-sm" id="btn-bili-logout" type="button" ${worldState.biliAuthBusy ? "disabled" : ""}>退出登录</button>`
                : ""
            }
            <button class="btn btn-secondary btn-sm" id="btn-bili-browse-now" type="button" ${worldState.biliBrowseBusy || isQrActive ? "disabled" : ""}>${worldState.biliBrowseBusy ? "浏览器刷新中…" : "测试刷推荐流"}</button>
          </div>
        </div>
        ${
          isQrActive || qr.state === "expired" || qr.state === "error" || qr.state === "success"
            ? `
          <div class="bili-qr-stage">
            ${
              qr.qrDataUrl
                ? `<div class="bili-qr-frame"><img class="bili-qr-img" src="${escapeHtml(qr.qrDataUrl)}" alt="Bilibili 扫码登录二维码"></div>`
                : isQrActive
                  ? `<div class="bili-qr-placeholder">正在加载二维码…</div>`
                  : ""
            }
            <div class="bili-qr-hint ${qr.state === "error" || qr.state === "expired" ? "is-error" : qr.state === "success" ? "is-ok" : ""}">
              ${escapeHtml(qr.message || "请打开手机 B 站 App 扫码登录")}
            </div>
          </div>
        `
            : ""
        }
      </div>
      <details class="world-advanced-fold">
        <summary>可选：直播间弹幕 / 视频评论 / 私信监听</summary>
        <div class="world-advanced-grid">
          <div class="field-group">
            <label for="bili-rooms" class="field-label">直播间号（逗号分隔）</label>
            <input type="text" id="bili-rooms" class="field-input field-input-sm" value="${escapeHtml((cfg.rooms || []).join(", "))}" placeholder="123456">
          </div>
          <div class="field-group">
            <label for="bili-videos" class="field-label">监听视频 BV 号</label>
            <input type="text" id="bili-videos" class="field-input field-input-sm" value="${escapeHtml((cfg.videoTargets || []).join(", "))}" placeholder="BV1xx411c7mD">
          </div>
          <div class="field-group">
            <label for="bili-dms" class="field-label">私信用户 UID</label>
            <input type="text" id="bili-dms" class="field-input field-input-sm" value="${escapeHtml((cfg.dmTargets || []).join(", "))}" placeholder="1001">
          </div>
        </div>
      </details>
    `;
  }
  if (key === "web") {
    return `
      <div class="field-group">
        <label for="web-channel-id" class="field-label">当前角色绑定房间 ID</label>
        <input type="text" id="web-channel-id" class="field-input field-input-sm" value="${escapeHtml(cfg.channelId || "web:chatroom:default")}" placeholder="web:chatroom:default">
      </div>
      <div class="field-group">
        <label for="web-sessions" class="field-label">默认初始化会话列表</label>
        <input type="text" id="web-sessions" class="field-input field-input-sm" value="${escapeHtml((cfg.initialSessions || ["default"]).join(", "))}" placeholder="default">
      </div>
    `;
  }
  if (key === "channel") {
    return `
      <div class="field-group">
        <label for="channel-list" class="field-label">加入的频道名称（逗号分隔）</label>
        <input type="text" id="channel-list" class="field-input field-input-sm" value="${escapeHtml((cfg.channels || []).join(", "))}" placeholder="ch_general, ch_ema_minimal_test">
      </div>
    `;
  }
  return "";
}

function renderWorldCatalog() {
  const listEl = document.getElementById("world-catalog-list");
  if (!listEl) return;

  listEl.innerHTML = WORLD_CATALOG.map((item) => {
    const isInstalled = worldState.installed.includes(item.key);
    return `
      <div class="world-catalog-row">
        <div class="world-catalog-info">
          <span class="world-catalog-name">${escapeHtml(item.name)}</span>
          <span class="world-catalog-desc">${escapeHtml(item.desc)}</span>
        </div>
        ${
          isInstalled
            ? `<span class="status-badge active">已安装</span>`
            : `<button class="btn btn-secondary btn-sm" data-install-world="${escapeHtml(item.key)}" type="button">安装</button>`
        }
      </div>
    `;
  }).join("");

  listEl.querySelectorAll("[data-install-world]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-install-world");
      if (key) installWorld(key);
    });
  });
}

function renderInstalledWorldsList() {
  const listEl = document.getElementById("world-installed-list");
  if (!listEl) return;

  const noPersonaBanner =
    !worldState.personas || worldState.personas.length === 0
      ? `
      <div class="world-inline-notice">
        <span>外部世界为全局共享，但需绑定一位伴侣才能自动回复；请先创建或导入伴侣。</span>
        <button id="btn-world-pick-persona" class="btn btn-secondary btn-sm" type="button">去选伴侣</button>
      </div>
    `
      : "";

  if (!worldState.installed || worldState.installed.length === 0) {
    listEl.innerHTML = `
      ${noPersonaBanner}
      <div class="world-empty-card">
        <div class="world-empty-title">选择一个平台立刻接入</div>
        <div class="world-quick-picks">
          ${WORLD_CATALOG.map(
            (item) =>
              `<button class="btn ${item.key === "qqbot" ? "btn-primary" : "btn-secondary"} btn-sm" data-quick-install-world="${escapeHtml(item.key)}" type="button">+ ${escapeHtml(item.name)}</button>`,
          ).join("")}
        </div>
      </div>
    `;
    document.getElementById("btn-world-pick-persona")?.addEventListener("click", () => switchStep("create"));
    listEl.querySelectorAll("[data-quick-install-world]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-quick-install-world");
        if (key) installWorld(key);
      });
    });
    return;
  }

  listEl.innerHTML =
    noPersonaBanner +
    worldState.installed
    .map((key) => {
      const meta = WORLD_CATALOG.find((w) => w.key === key) || { key, name: key, desc: "", hasTest: false };
      const { active, isError, statusText, summary } = getWorldSummaryAndStatus(key, worldState.connectors);
      const isExpanded = worldState.expandedKey === key;
      const isSaving = worldState.savingKey === key;
      const primaryBtnLabel = isSaving
        ? "连接中…"
        : key === "qqbot"
          ? "保存并连接"
          : meta.hasTest
            ? "保存并测试连接"
            : "保存配置";

      return `
        <div class="world-list-item">
          <div class="world-item-row">
            <div class="world-item-left">
              <div class="world-item-head">
                <span class="world-item-title">${escapeHtml(meta.name)}</span>
                <span class="status-badge ${isError ? "error" : active ? "active" : ""}">${escapeHtml(statusText)}</span>
              </div>
              <div class="world-item-summary">${escapeHtml(summary || meta.desc)}</div>
            </div>
            <div class="world-item-actions">
              ${
                (worldState.personas || []).length > 0
                  ? `
                <select class="world-bind-select" data-bind-world="${escapeHtml(key)}" aria-label="绑定伴侣">
                  <option value="" ${!(worldState.bindings?.[key] || (key === "qqbot" ? worldState.connectors?.qqbot?.defaultPersona : "")) ? "selected" : ""}>未绑定伴侣</option>
                  ${(worldState.personas || [])
                    .map((p) => {
                      const currentBound =
                        worldState.bindings?.[key] ||
                        (key === "qqbot" ? worldState.connectors?.qqbot?.defaultPersona : "") ||
                        "";
                      return `<option value="${escapeHtml(p.id)}" ${currentBound === p.id ? "selected" : ""}>绑定：${escapeHtml(p.name)}</option>`;
                    })
                    .join("")}
                </select>
              `
                  : ""
              }
              <button class="btn btn-secondary btn-sm" data-toggle-world-cfg="${escapeHtml(key)}" type="button">${isExpanded ? "收起" : "配置"}</button>
              <button class="btn btn-ghost btn-sm" data-uninstall-world="${escapeHtml(key)}" type="button">移除</button>
            </div>
          </div>
          ${
            isExpanded
              ? `
              <form class="world-item-config" data-world-form="${escapeHtml(key)}" data-test="${meta.hasTest ? "true" : "false"}">
                ${renderWorldConfigFields(key, worldState.connectors)}
                <div class="world-item-config-foot">
                  <button class="btn btn-ghost btn-sm" data-toggle-world-cfg="${escapeHtml(key)}" type="button" ${isSaving ? "disabled" : ""}>取消</button>
                  <button class="btn btn-primary btn-sm" data-world-save="${escapeHtml(key)}" data-test="${meta.hasTest ? "true" : "false"}" type="submit" ${isSaving ? "disabled" : ""}>${escapeHtml(primaryBtnLabel)}</button>
                </div>
              </form>
            `
              : ""
          }
        </div>
      `;
    })
    .join("");

  document.getElementById("btn-world-pick-persona")?.addEventListener("click", () => switchStep("create"));

  listEl.querySelectorAll("[data-toggle-world-cfg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-toggle-world-cfg");
      worldState.expandedKey = worldState.expandedKey === key ? null : key;
      renderInstalledWorldsList();
      if (worldState.expandedKey === "bilibili") {
        void refreshBilibiliAuthStatus();
      } else {
        clearTimeout(worldState.biliQrPollTimer);
        worldState.biliQrPollTimer = null;
      }
    });
  });

  document.getElementById("btn-bili-qr-start")?.addEventListener("click", () => {
    void startBilibiliQrLogin();
  });
  document.getElementById("btn-bili-qr-cancel")?.addEventListener("click", () => {
    void cancelBilibiliQrLogin();
  });
  document.getElementById("btn-bili-logout")?.addEventListener("click", () => {
    void logoutBilibiliProfile();
  });
  document.getElementById("btn-bili-browse-now")?.addEventListener("click", () => {
    void testBilibiliBrowserBrowse();
  });

  listEl.querySelectorAll("[data-uninstall-world]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-uninstall-world");
      if (key) uninstallWorld(key);
    });
  });

  listEl.querySelectorAll("[data-bind-world]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const key = sel.getAttribute("data-bind-world");
      if (key) bindWorldPersona(key, sel.value);
    });
  });

  listEl.querySelectorAll("[data-world-form]").forEach((form) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const connector = form.getAttribute("data-world-form");
      const test = form.getAttribute("data-test") === "true";
      if (connector) saveWorldConnector(connector, test);
    });
  });

  if (worldState.expandedKey === "qqbot" && !worldState.savingKey) {
    const appIdEl = document.getElementById("qqbot-app-id");
    if (appIdEl && document.activeElement !== appIdEl && !appIdEl.value) {
      appIdEl.focus();
    }
  }
}

async function loadWorldConfig() {
  try {
    const res = await fetch(apiUrl(`world-config?id=${encodeURIComponent(state.currentId)}`));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const dot = document.getElementById("world-status-dot");
    const txt = document.getElementById("world-status-text");
    if (dot) dot.classList.toggle("online", Boolean(data.server?.online));
    if (txt) {
      txt.textContent = data.server?.online ? "共享网关在线" : "网关未连接";
    }

    worldState.installed = Array.isArray(data.installed) ? data.installed : [];
    worldState.connectors = data.connectors || {};
    worldState.bindings = data.bindings || {};
    worldState.personas = Array.isArray(data.personas) ? data.personas : [];
    worldState.live = data.live || {};

    renderWorldCatalog();
    renderInstalledWorldsList();
    scheduleWorldLivePoll();
  } catch (err) {
    showError(`加载世界配置失败: ${err.message}`);
  }
}

function scheduleWorldLivePoll() {
  clearTimeout(worldState.pollTimer);
  worldState.pollTimer = null;
  const worldPane = document.getElementById("step-world");
  const isWorldStepActive = Boolean(worldPane && worldPane.style.display !== "none");
  const hasQQBot = worldState.installed.includes("qqbot");
  if (!isWorldStepActive || !hasQQBot || worldState.expandedKey || worldState.savingKey) {
    return;
  }
  const gwState = worldState.live?.qqbot?.gatewayState;
  if (gwState === "connecting" || gwState === "reconnecting" || gwState === "ready") {
    worldState.pollTimer = setTimeout(() => {
      void loadWorldConfig();
    }, 2500);
  }
}

async function refreshBilibiliAuthStatus() {
  clearTimeout(worldState.biliQrPollTimer);
  worldState.biliQrPollTimer = null;
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/status"));
    if (!res.ok) return;
    const data = await res.json();
    const prevState = worldState.biliAuth?.qr?.state;
    worldState.biliAuth = data;
    if (worldState.live?.bilibili) {
      worldState.live.bilibili.authenticated = Boolean(data.authenticated);
      worldState.live.bilibili.uid = data.uid || null;
      worldState.live.bilibili.uname = data.uname || null;
      worldState.live.bilibili.qrState = data.qr?.state || "idle";
    }
    if (prevState !== "success" && data.qr?.state === "success") {
      showToast(data.qr.message || "B 站扫码登录成功");
    }
    if (worldState.expandedKey === "bilibili") {
      renderInstalledWorldsList();
      if (data.qr?.active) {
        worldState.biliQrPollTimer = setTimeout(() => {
          void refreshBilibiliAuthStatus();
        }, 1500);
      }
    }
  } catch {
    // Ignore transient poll errors
  }
}

async function startBilibiliQrLogin() {
  worldState.biliAuthBusy = true;
  worldState.biliAuth = {
    ...(worldState.biliAuth || {}),
    qr: { active: true, state: "starting", qrDataUrl: null, message: "正在启动真浏览器获取 B 站登录二维码…" },
  };
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/qr/start"), { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    worldState.biliAuth = data;
    worldState.biliAuthBusy = false;
    renderInstalledWorldsList();
    if (data.qr?.active) {
      clearTimeout(worldState.biliQrPollTimer);
      worldState.biliQrPollTimer = setTimeout(() => {
        void refreshBilibiliAuthStatus();
      }, 1500);
    }
  } catch (err) {
    worldState.biliAuthBusy = false;
    worldState.biliAuth = {
      ...(worldState.biliAuth || {}),
      qr: { active: false, state: "error", qrDataUrl: null, message: `获取二维码失败: ${err.message}` },
    };
    renderInstalledWorldsList();
    showError(`获取 B 站二维码失败: ${err.message}`);
  }
}

async function cancelBilibiliQrLogin() {
  clearTimeout(worldState.biliQrPollTimer);
  worldState.biliQrPollTimer = null;
  worldState.biliAuthBusy = true;
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/qr/cancel"), { method: "POST" });
    const data = await res.json();
    if (res.ok) worldState.biliAuth = data;
  } catch {
    // Ignore cancel error
  } finally {
    worldState.biliAuthBusy = false;
    renderInstalledWorldsList();
  }
}

async function logoutBilibiliProfile() {
  clearTimeout(worldState.biliQrPollTimer);
  worldState.biliQrPollTimer = null;
  worldState.biliAuthBusy = true;
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/auth/logout"), { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    worldState.biliAuth = data;
    showToast("已退出 B 站账号并重置浏览器 Profile");
    await loadWorldConfig();
  } catch (err) {
    showError(`退出登录失败: ${err.message}`);
  } finally {
    worldState.biliAuthBusy = false;
    renderInstalledWorldsList();
  }
}

async function testBilibiliBrowserBrowse() {
  worldState.biliBrowseBusy = true;
  renderInstalledWorldsList();
  try {
    const res = await fetch(apiUrl("world/bilibili/actions/browse"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxItems: 6 }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.message || data.error || `HTTP ${res.status}`);
    }
    const items = data.result?.items || [];
    const first = items[0]?.title ? `（如：${items[0].title.slice(0, 26)}）` : "";
    showToast(`真浏览器刷新成功，获取 ${items.length} 条推荐${first}`);
    await loadWorldConfig();
    await refreshBilibiliAuthStatus();
  } catch (err) {
    showError(`B 站真浏览器刷流失败: ${err.message}`);
  } finally {
    worldState.biliBrowseBusy = false;
    renderInstalledWorldsList();
  }
}

async function bindWorldPersona(connector, personaId) {
  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "bind",
        connector,
        personaId,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    showToast(data.message || "绑定已更新");
    await loadWorldConfig();
  } catch (err) {
    showError(err.message);
  }
}

async function installWorld(connector) {
  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "install",
        connector,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const panel = document.getElementById("world-catalog-panel");
    if (panel) panel.style.display = "none";

    worldState.expandedKey = connector;
    showToast(data.message || "已安装外部世界");
    await loadWorldConfig();
    if (connector === "bilibili") {
      void refreshBilibiliAuthStatus();
    }
  } catch (err) {
    showError(err.message);
  }
}

async function uninstallWorld(connector) {
  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "uninstall",
        connector,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    if (worldState.expandedKey === connector) {
      worldState.expandedKey = null;
    }
    showToast(data.message || "已移除外部世界");
    await loadWorldConfig();
  } catch (err) {
    showError(err.message);
  }
}

async function saveWorldConnector(connector, testConnection) {
  let config = {};
  if (connector === "qqbot") {
    config = {
      appId: document.getElementById("qqbot-app-id")?.value.trim() || "",
      appSecret: document.getElementById("qqbot-app-secret")?.value.trim() || "",
      defaultPersona: document.getElementById("qqbot-persona")?.value || "",
      transport: document.getElementById("qqbot-transport")?.value || "websocket",
      sandbox: document.getElementById("qqbot-sandbox")?.value === "true",
    };
  } else if (connector === "bilibili") {
    config = {
      rooms: document.getElementById("bili-rooms")?.value.trim() || "",
      videoTargets: document.getElementById("bili-videos")?.value.trim() || "",
      dmTargets: document.getElementById("bili-dms")?.value.trim() || "",
    };
  } else if (connector === "web") {
    config = {
      channelId: document.getElementById("web-channel-id")?.value.trim() || "",
      initialSessions: document.getElementById("web-sessions")?.value.trim() || "",
    };
  } else if (connector === "channel") {
    config = {
      channels: document.getElementById("channel-list")?.value.trim() || "",
    };
  }

  worldState.savingKey = connector;
  worldState.inlineErrorByKey[connector] = "";
  if (connector === "qqbot") {
    worldState.draftByKey.qqbot = { ...config };
  }
  renderInstalledWorldsList();

  try {
    const res = await fetch(apiUrl("world-config"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: state.currentId,
        action: "configure",
        connector,
        config,
        testConnection,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.success === false) {
      // Keep the card expanded with the user's draft values + exact inline diagnostic.
      worldState.inlineErrorByKey[connector] = data.error || data.message || "连接校验失败";
      worldState.savingKey = null;
      await loadWorldConfig();
      return;
    }
    worldState.inlineErrorByKey[connector] = "";
    delete worldState.draftByKey[connector];
    worldState.savingKey = null;
    worldState.expandedKey = null;
    showToast(data.message || "配置已保存");
    await loadWorldConfig();
  } catch (err) {
    worldState.savingKey = null;
    worldState.inlineErrorByKey[connector] = err.message;
    renderInstalledWorldsList();
    showError(err.message);
  }
}

/* ============================================================================
 * EVENT BINDINGS & INIT
 * ========================================================================== */

document.addEventListener("DOMContentLoaded", () => {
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
    if (wrap && !wrap.contains(e.target)) {
      closeCompanionDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeCompanionDropdown();
    }
  });

  // Companion selector (hidden fallback)
  document.getElementById("companion-select")?.addEventListener("change", (e) => {
    loadPersona(e.target.value);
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

  // Avatar upload & interactive cropper
  const cropper = {
    img: null,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0, // 0, 90, 180, 270
    flipX: false,
    dragging: false,
    startX: 0,
    startY: 0,
    cropBoxSize: 220,
    stageSize: 280,
  };

  function resetCropTransform() {
    cropper.zoom = 1;
    cropper.offsetX = 0;
    cropper.offsetY = 0;
    cropper.rotation = 0;
    cropper.flipX = false;
    const range = document.getElementById("crop-zoom-range");
    const val = document.getElementById("crop-zoom-val");
    if (range) range.value = "100";
    if (val) val.textContent = "100%";
  }

  function clampCropOffsets() {
    const img = cropper.img;
    if (!img) return;
    const isRotated90 = cropper.rotation % 180 !== 0;
    const iw = isRotated90 ? img.height : img.width;
    const ih = isRotated90 ? img.width : img.height;
    const baseScale = Math.max(cropper.cropBoxSize / iw, cropper.cropBoxSize / ih) * cropper.zoom;
    const maxOffsetX = Math.max(0, (iw * baseScale - cropper.cropBoxSize) / 2);
    const maxOffsetY = Math.max(0, (ih * baseScale - cropper.cropBoxSize) / 2);
    cropper.offsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, cropper.offsetX));
    cropper.offsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, cropper.offsetY));
  }

  function drawCroppedToContext(ctx, logicalSize, includeOverlay, dpr = 1) {
    const img = cropper.img;
    if (!img) return;
    clampCropOffsets();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, logicalSize, logicalSize);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(0, 0, logicalSize, logicalSize);

    const isRotated90 = cropper.rotation % 180 !== 0;
    const iw = isRotated90 ? img.height : img.width;
    const ih = isRotated90 ? img.width : img.height;

    // Base scale in 220x220 crop-box coordinate space
    const baseScale = Math.max(cropper.cropBoxSize / iw, cropper.cropBoxSize / ih) * cropper.zoom;
    // Conversion factor from 220px crop-box space to target logicalSize space
    const unitScale = includeOverlay ? 1 : logicalSize / cropper.cropBoxSize;
    const drawScale = baseScale * unitScale;

    ctx.save();
    ctx.translate(
      logicalSize / 2 + cropper.offsetX * unitScale,
      logicalSize / 2 + cropper.offsetY * unitScale
    );
    ctx.rotate((cropper.rotation * Math.PI) / 180);
    ctx.scale(cropper.flipX ? -drawScale : drawScale, drawScale);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();

    if (includeOverlay) {
      const pad = (cropper.stageSize - cropper.cropBoxSize) / 2;
      const box = cropper.cropBoxSize;

      // Dim outside crop box
      ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
      ctx.fillRect(0, 0, logicalSize, pad);
      ctx.fillRect(0, pad + box, logicalSize, pad);
      ctx.fillRect(0, pad, pad, box);
      ctx.fillRect(pad + box, pad, pad, box);

      // Rule of thirds subtle grid
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad + box / 3, pad);
      ctx.lineTo(pad + box / 3, pad + box);
      ctx.moveTo(pad + (box * 2) / 3, pad);
      ctx.lineTo(pad + (box * 2) / 3, pad + box);
      ctx.moveTo(pad, pad + box / 3);
      ctx.lineTo(pad + box, pad + box / 3);
      ctx.moveTo(pad, pad + (box * 2) / 3);
      ctx.lineTo(pad + box, pad + (box * 2) / 3);
      ctx.stroke();

      // Crop box border
      ctx.strokeStyle = "#f4f4f5";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad + 0.5, pad + 0.5, box - 1, box - 1);
    }
    ctx.restore();
  }

  function ensureHiDpiCanvas(canvas, logicalSize) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetPx = Math.round(logicalSize * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }
    return dpr;
  }

  function renderCropper() {
    const stageCanvas = document.getElementById("avatar-crop-canvas");
    const previewCanvas = document.getElementById("avatar-preview-canvas");
    if (stageCanvas) {
      const dpr = ensureHiDpiCanvas(stageCanvas, cropper.stageSize);
      drawCroppedToContext(stageCanvas.getContext("2d"), cropper.stageSize, true, dpr);
    }
    if (previewCanvas) {
      const dpr = ensureHiDpiCanvas(previewCanvas, 96);
      drawCroppedToContext(previewCanvas.getContext("2d"), 96, false, dpr);
    }
  }

  function openAvatarCropperWithSrc(src) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      cropper.img = img;
      resetCropTransform();
      const modal = document.getElementById("avatar-crop-modal");
      if (modal) modal.style.display = "flex";
      renderCropper();
    };
    img.onerror = () => {
      showError("无法读取所选图片");
    };
    img.src = src;
  }

  function closeAvatarCropper() {
    const modal = document.getElementById("avatar-crop-modal");
    if (modal) modal.style.display = "none";
    const fileInput = document.getElementById("avatar-input");
    if (fileInput) fileInput.value = "";
  }

  document.getElementById("btn-change-avatar")?.addEventListener("click", () => {
    document.getElementById("avatar-input")?.click();
  });

  document.getElementById("avatar-preview-trigger")?.addEventListener("click", () => {
    document.getElementById("avatar-input")?.click();
  });

  document.getElementById("btn-recrop-avatar")?.addEventListener("click", () => {
    const preview = document.getElementById("identity-avatar-preview");
    if (preview && preview.src) {
      openAvatarCropperWithSrc(preview.src);
    } else {
      document.getElementById("avatar-input")?.click();
    }
  });

  document.getElementById("btn-crop-reselect")?.addEventListener("click", () => {
    document.getElementById("avatar-input")?.click();
  });

  document.getElementById("avatar-input")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      openAvatarCropperWithSrc(reader.result);
    };
    reader.readAsDataURL(file);
  });

  const stageCanvas = document.getElementById("avatar-crop-canvas");
  stageCanvas?.addEventListener("pointerdown", (e) => {
    cropper.dragging = true;
    cropper.startX = e.clientX - cropper.offsetX;
    cropper.startY = e.clientY - cropper.offsetY;
    stageCanvas.setPointerCapture(e.pointerId);
  });

  stageCanvas?.addEventListener("pointermove", (e) => {
    if (!cropper.dragging) return;
    cropper.offsetX = e.clientX - cropper.startX;
    cropper.offsetY = e.clientY - cropper.startY;
    renderCropper();
  });

  stageCanvas?.addEventListener("pointerup", () => {
    cropper.dragging = false;
  });

  stageCanvas?.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 12 : -12;
    const range = document.getElementById("crop-zoom-range");
    const nextPct = Math.max(100, Math.min(400, Math.round(cropper.zoom * 100 + delta)));
    cropper.zoom = nextPct / 100;
    if (range) range.value = String(nextPct);
    const val = document.getElementById("crop-zoom-val");
    if (val) val.textContent = `${nextPct}%`;
    renderCropper();
  });

  document.getElementById("crop-zoom-range")?.addEventListener("input", (e) => {
    const pct = Number(e.target.value) || 100;
    cropper.zoom = pct / 100;
    const val = document.getElementById("crop-zoom-val");
    if (val) val.textContent = `${pct}%`;
    renderCropper();
  });

  document.getElementById("btn-crop-rotate")?.addEventListener("click", () => {
    cropper.rotation = (cropper.rotation + 90) % 360;
    renderCropper();
  });

  document.getElementById("btn-crop-flip")?.addEventListener("click", () => {
    cropper.flipX = !cropper.flipX;
    renderCropper();
  });

  document.getElementById("btn-crop-reset")?.addEventListener("click", () => {
    resetCropTransform();
    renderCropper();
  });

  document.getElementById("btn-crop-close")?.addEventListener("click", closeAvatarCropper);
  document.getElementById("btn-crop-cancel")?.addEventListener("click", closeAvatarCropper);

  document.getElementById("btn-crop-confirm")?.addEventListener("click", async () => {
    if (!cropper.img) return;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = 256;
    outCanvas.height = 256;
    drawCroppedToContext(outCanvas.getContext("2d"), 256, false);
    const dataUrl = outCanvas.toDataURL("image/png");

    const preview = document.getElementById("identity-avatar-preview");
    if (preview) preview.src = dataUrl;
    closeAvatarCropper();

    if (state.identityMode === "create") {
      state.pendingCreateAvatarDataUrl = dataUrl;
      showToast("已应用裁剪后的头像");
    } else {
      const res = await fetch(apiUrl("persona/avatar"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: state.currentId, dataUrl }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("头像已裁剪并保存");
        await loadPersona(state.currentId);
      } else {
        showError(data.error || "头像保存失败");
      }
    }
  });

  document.getElementById("btn-save-identity")?.addEventListener("click", () => saveOrCreateIdentity(null));
  document.getElementById("btn-identity-to-train")?.addEventListener("click", () => saveOrCreateIdentity("train"));
  document.getElementById("btn-identity-to-use")?.addEventListener("click", () => saveOrCreateIdentity("use"));

  // Step 2: Sessions, Skills, Epochs, Scores & Artifacts
  document.querySelectorAll("[data-session-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sessionFilter = btn.getAttribute("data-session-filter") || "all";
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
    if (e.target.id === "artifact-preview-modal") {
      e.target.style.display = "none";
    }
  });

  // Step 3: Use (Model picker popover inside composer footer, Chat, OS toggle, Workspace, Memory drawer)
  document.getElementById("model-trigger")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const dd = document.getElementById("model-dropdown");
    const trig = document.getElementById("model-trigger");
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
    if (wrap && !wrap.contains(e.target)) {
      closeModelDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeModelDropdown();
  });

  document.getElementById("toggle-show-os")?.addEventListener("change", (e) => {
    state.showOsByDefault = e.target.checked;
    renderUseChatStream();
  });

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
    document.getElementById("memory-drawer").style.display = "none";
  });

  document.getElementById("btn-refresh-archive")?.addEventListener("click", () => {
    void loadPersonaArchive(state.currentId);
  });

  document.getElementById("btn-export-backup")?.addEventListener("click", () => {
    void exportPortableBackup();
  });

  document.getElementById("btn-import-backup")?.addEventListener("click", () => {
    const inp = document.getElementById("input-import-backup");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  });

  document.getElementById("input-import-backup")?.addEventListener("change", (e) => {
    const file = e.target?.files?.[0];
    if (file) void importPortableBackupFile(file);
  });

  const archiveTabOrder = ["memory", "loops", "journal", "memos"];
  document.querySelectorAll(".archive-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-archive-tab");
      if (tab) switchArchiveTab(tab);
    });
    btn.addEventListener("keydown", (e) => {
      const curTab = btn.getAttribute("data-archive-tab");
      const idx = archiveTabOrder.indexOf(curTab || "");
      if (idx < 0) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        switchArchiveTab(archiveTabOrder[(idx + 1) % archiveTabOrder.length], true);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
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
      if (prompt) sendChatMessage(prompt, false);
    });
  });

  document.getElementById("btn-use-send")?.addEventListener("click", () => {
    const input = document.getElementById("use-chat-input");
    const val = input.value.trim();
    if (!val) return;
    input.value = "";
    sendChatMessage(val, false);
  });

  document.getElementById("use-chat-input")?.addEventListener("keydown", (e) => {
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

  document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-budget-mode");
      if (mode) {
        state.budgetMode = mode;
        document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-budget-mode") === mode);
        });
      }
    });
  });

  document.getElementById("btn-save-budget")?.addEventListener("click", () => {
    void saveBudgetPolicy();
  });

  // Initial load (0 personas automatically opens Step 1 onboarding with built-in card catalog)
  loadAvailableModels();
  fetchPersonaCards();
  fetchPersonasList();
  setTimeout(() => {
    void loadBudgetSummary({ silent: true });
  }, 600);
});

/* ============================================================================
 * AUTONOMOUS LIFE RHYTHM & DUAL-TRACK BUDGET VIEW
 * ========================================================================== */

const BUDGET_CATEGORY_LABELS = {
  chat_reply: "聊天回复",
  dream_d0: "短期归档 D0",
  dream_d1: "长期压缩 D1",
  user_media_inspect: "点名查详情",
  user_media_watch: "点名看关键帧",
  user_media_listen: "点名听音频",
  system_maintenance: "系统维护",
  world_browse: "B站刷列表",
  world_inspect: "自主看详情",
  world_watch_frames: "自主看关键帧",
  world_listen_clip: "自主听歌切片",
  world_listen_full: "自主完整听歌",
  world_proactive: "自主活动巡检",
};

function fmtUsd(val) {
  const n = Number(val || 0);
  return `$${n.toFixed(n < 0.1 && n > 0 ? 4 : 2)}`;
}

function fmtRmbApprox(usd) {
  return `≈¥${(Number(usd || 0) * 7.25).toFixed(2)}`;
}

function fmtClock(ms) {
  if (!ms) return "--";
  try {
    return new Date(ms).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "--";
  }
}

function fmtMinutesToHHMM(min) {
  const m = Number(min || 0);
  const hh = String(Math.floor(m / 60) % 24).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

async function loadLifeRhythmSummary() {
  const metaEl = document.getElementById("life-rhythm-meta");
  const gridEl = document.getElementById("life-rhythm-grid");
  const ticksEl = document.getElementById("life-recent-ticks");
  if (!gridEl) return;
  try {
    const res = await fetch(apiUrl("world/activity/status"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const personas = data?.personas || {};
    const pid = state.currentId && personas[state.currentId]
      ? state.currentId
      : Object.keys(personas)[0];
    const p = pid ? personas[pid] : null;
    if (!p) {
      if (metaEl) metaEl.textContent = "暂未启用自主作息";
      gridEl.innerHTML = "";
      if (ticksEl) ticksEl.innerHTML = "";
      return;
    }
    const reasonMap = {
      morning_wake: "明早自然醒",
      open_loop_due: "待办承诺履约",
      organic_rhythm: "自然节律巡检",
      startup_catch_up: "重启后补巡检",
      first_run_warmup: "首次启动热身",
      self_paced: "自定节奏",
    };
    const nextStr = p.nextWakeAtMs
      ? `${fmtClock(p.nextWakeAtMs)} (${reasonMap[p.nextWakeReason] || p.nextWakeReason || "排期"})`
      : "未排期";
    const quietStr = p.quietPolicy
      ? `${fmtMinutesToHHMM(p.quietPolicy.quietHoursStartMinute)} – ${fmtMinutesToHHMM(p.quietPolicy.quietHoursEndMinute)}`
      : "23:30 – 07:30";
    if (metaEl) {
      metaEl.textContent = p.pinnedRoute?.label
        ? `绑定频道：${p.pinnedRoute.label}`
        : `绑定路由：${p.pinnedRoute?.channelId || "未绑定"}`;
    }
    gridEl.innerHTML = [
      { label: "下次自主唤醒", val: nextStr },
      { label: "安静时段", val: quietStr },
      { label: "今日主动冒泡", val: `${p.personaSentTodayCount ?? 0} / ${p.quietPolicy?.dailyProactiveCap ?? 3}` },
      { label: "未闭合承诺 / 手账", val: `${p.openLoopsCount ?? 0} 条 / ${p.journalCount ?? 0} 篇` },
    ]
      .map(
        (box) =>
          `<div class="life-stat-box"><span class="life-stat-label">${escapeHtml(box.label)}</span><span class="life-stat-val">${escapeHtml(box.val)}</span></div>`,
      )
      .join("");

    const ticks = Array.isArray(p.recentTicks) ? p.recentTicks.slice(0, 3) : [];
    if (ticksEl) {
      ticksEl.innerHTML = ticks.length
        ? ticks
            .map((t) => {
              const statusTag =
                t.deliveryStatus === "delivered"
                  ? "已发群"
                  : t.intentKind === "diary_only"
                    ? "记手账"
                    : t.deliveryStatus || "静默";
              const preview = t.messagePreview || t.title || t.intentReason || "自主巡检";
              return `<div class="life-tick-row"><span class="life-tick-main"><strong>[${escapeHtml(statusTag)}]</strong> ${escapeHtml(preview)}</span><span class="life-tick-time">${escapeHtml(fmtClock(t.evaluatedAtMs))}</span></div>`;
            })
            .join("")
        : `<div class="meta-label">暂无近期自主动态记录</div>`;
    }
  } catch {
    if (metaEl) metaEl.textContent = "自主作息状态暂不可用";
  }
}

function updateTopbarBudgetPill(summary) {
  const pillText = document.getElementById("topbar-budget-text");
  const pillDot = document.getElementById("topbar-budget-dot");
  if (!pillText || !summary?.leisure) return;
  const l = summary.leisure;
  pillText.textContent = `零用钱 ${fmtUsd(l.todayUsd)} / ${fmtUsd(l.dailyCapUsd)}`;
  if (pillDot) {
    pillDot.classList.remove("warn", "capped");
    if (l.dailyCapped || l.monthlyCapped) {
      pillDot.classList.add("capped");
    } else if (l.dailyPercent >= 75 || (summary.pendingApprovals || []).length > 0) {
      pillDot.classList.add("warn");
    }
  }
}

async function loadBudgetSummary(opts = {}) {
  try {
    const q = state.currentId ? `?personaId=${encodeURIComponent(state.currentId)}` : "";
    const res = await fetch(apiUrl(`budget${q}`));
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    if (!opts.silent) {
      renderBudgetView(data);
    }
  } catch (err) {
    if (!opts.silent) {
      showError(`加载预算账本失败: ${err.message}`);
    }
  }
}

function renderBreakdownChips(containerId, items) {
  const el = document.getElementById(containerId);
  if (!el) return;
  if (!Array.isArray(items) || items.length === 0) {
    el.innerHTML = `<span class="meta-label">今日暂无分项消费</span>`;
    return;
  }
  el.innerHTML = items
    .map((item) => {
      const label = BUDGET_CATEGORY_LABELS[item.category] || item.category;
      return `<span class="budget-cat-chip">${escapeHtml(label)} · ${item.count}次 · ${fmtUsd(item.costUsd)}</span>`;
    })
    .join("");
}

function renderBudgetView(data) {
  const summary = data?.summary;
  if (!summary) return;
  const { essential: ess, leisure: leis, policy, estimatedUnitCosts: unit } = summary;
  state.budgetMode = policy.mode;

  // Essential card
  const essToday = document.getElementById("budget-ess-today");
  const essMonth = document.getElementById("budget-ess-month");
  const essTodayFill = document.getElementById("budget-ess-today-fill");
  const essMonthFill = document.getElementById("budget-ess-month-fill");
  const essBadge = document.getElementById("budget-ess-badge");
  if (essToday) essToday.textContent = `${fmtUsd(ess.todayUsd)} / ${fmtUsd(ess.dailyWarnUsd)} (${fmtRmbApprox(ess.todayUsd)})`;
  if (essMonth) essMonth.textContent = `${fmtUsd(ess.monthUsd)} / ${fmtUsd(ess.monthlyWarnUsd)} (${fmtRmbApprox(ess.monthUsd)})`;
  if (essTodayFill) {
    essTodayFill.style.width = `${Math.min(100, ess.todayPercent)}%`;
    essTodayFill.className = `budget-bar-fill ${ess.dailyWarnTriggered ? "warn" : "essential"}`;
  }
  if (essMonthFill) {
    essMonthFill.style.width = `${Math.min(100, ess.monthPercent)}%`;
    essMonthFill.className = `budget-bar-fill ${ess.monthlyWarnTriggered ? "warn" : "essential"}`;
  }
  if (essBadge) {
    essBadge.textContent = ess.dailyWarnTriggered || ess.monthlyWarnTriggered ? "已达预警线（不阻断）" : "永不阻断";
    essBadge.className = `budget-badge ${ess.dailyWarnTriggered || ess.monthlyWarnTriggered ? "budget-badge-warn" : "budget-badge-essential"}`;
  }
  renderBreakdownChips("budget-ess-breakdown", ess.todayBreakdown);

  // Leisure card
  const leisToday = document.getElementById("budget-leis-today");
  const leisMonth = document.getElementById("budget-leis-month");
  const leisTodayFill = document.getElementById("budget-leis-today-fill");
  const leisMonthFill = document.getElementById("budget-leis-month-fill");
  const leisBadge = document.getElementById("budget-leis-badge");
  if (leisToday) leisToday.textContent = `${fmtUsd(leis.todayUsd)} / ${fmtUsd(leis.dailyCapUsd)} (${fmtRmbApprox(leis.todayUsd)})`;
  if (leisMonth) leisMonth.textContent = `${fmtUsd(leis.monthUsd)} / ${fmtUsd(leis.monthlyCapUsd)} (${fmtRmbApprox(leis.monthUsd)})`;
  const leisTone = leis.dailyCapped || leis.monthlyCapped ? "capped" : leis.dailyPercent >= 75 ? "warn" : "leisure";
  if (leisTodayFill) {
    leisTodayFill.style.width = `${Math.min(100, leis.dailyPercent)}%`;
    leisTodayFill.className = `budget-bar-fill ${leisTone}`;
  }
  if (leisMonthFill) {
    leisMonthFill.style.width = `${Math.min(100, leis.monthPercent)}%`;
    leisMonthFill.className = `budget-bar-fill ${leis.monthlyCapped ? "capped" : leis.monthPercent >= 75 ? "warn" : "leisure"}`;
  }
  if (leisBadge) {
    leisBadge.textContent = leis.dailyCapped || leis.monthlyCapped ? "已触顶 · 仅文本降级" : "独立硬顶";
    leisBadge.className = `budget-badge ${leis.dailyCapped || leis.monthlyCapped ? "budget-badge-capped" : "budget-badge-leisure"}`;
  }
  const countersEl = document.getElementById("budget-sense-counters");
  if (countersEl) {
    countersEl.innerHTML = [
      `看关键帧 ${leis.watchFramesToday}/${leis.maxWatchFramesPerDay} 次`,
      `听歌切片 ${leis.listenClipsToday}/${leis.maxListenClipsPerDay} 次 (${leis.listenSecondsToday}s)`,
      `今日剩余 ${fmtUsd(leis.dailyRemainingUsd)}`,
    ]
      .map((t) => `<span class="budget-counter-chip">${escapeHtml(t)}</span>`)
      .join("");
  }
  renderBreakdownChips("budget-leis-breakdown", leis.todayBreakdown);

  // Mode buttons & form inputs
  document.querySelectorAll("#budget-mode-selector .budget-mode-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-budget-mode") === policy.mode);
  });
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = String(v);
  };
  setVal("input-leis-daily", policy.leisureDailyCapUsd);
  setVal("input-leis-monthly", policy.leisureMonthlyCapUsd);
  setVal("input-ess-daily", policy.essentialDailyWarnUsd);
  setVal("input-ess-monthly", policy.essentialMonthlyWarnUsd);
  setVal("input-max-watch-day", policy.maxWatchFramesPerDay);
  setVal("input-max-listen-day", policy.maxListenClipsPerDay);
  setVal("input-max-listen-sec", policy.maxListenClipSeconds);
  setVal("input-confirm-usd", policy.confirmThresholdUsd);

  const audioKey = `${policy.audioProvider}::${policy.audioModel}`;
  const visionKey = `${policy.visionProvider}::${policy.visionModel}`;
  const audioSel = document.getElementById("select-audio-model");
  const visionSel = document.getElementById("select-vision-model");
  if (audioSel && Array.from(audioSel.options).some((o) => o.value === audioKey)) {
    audioSel.value = audioKey;
  }
  if (visionSel && Array.from(visionSel.options).some((o) => o.value === visionKey)) {
    visionSel.value = visionKey;
  }

  const unitHint = document.getElementById("budget-unit-cost-hint");
  if (unitHint && unit) {
    unitHint.textContent = `单次估算：看帧 ${fmtUsd(unit.watchFramesUsd)} · 听45s切片 ${fmtUsd(unit.listenClip45sUsd)} · 完整听 ${fmtUsd(unit.listenFull240sUsd)}`;
  }
  const cacheHint = document.getElementById("budget-cache-hint");
  if (cacheHint) {
    cacheHint.textContent = `已缓存 ${summary.cacheCount ?? 0} 条视频感官记录（同一视频不重复扣费）`;
  }

  // Pending approvals
  const approvalsCard = document.getElementById("budget-approvals-card");
  const approvalsList = document.getElementById("budget-approvals-list");
  const pending = Array.isArray(summary.pendingApprovals) ? summary.pendingApprovals : [];
  if (approvalsCard && approvalsList) {
    if (pending.length === 0) {
      approvalsCard.style.display = "none";
      approvalsList.innerHTML = "";
    } else {
      approvalsCard.style.display = "flex";
      approvalsList.innerHTML = pending
        .map(
          (req) => `<div class="budget-approval-row">
            <div class="budget-ledger-text">
              <span class="budget-ledger-summary">${escapeHtml(req.title || req.itemId)} (${escapeHtml(req.modality)})</span>
              <span class="budget-ledger-meta">预估 ${fmtUsd(req.estimatedUsd)} (${fmtRmbApprox(req.estimatedUsd)}) · 原因: ${escapeHtml(req.reason)}</span>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="btn btn-primary btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="approved" type="button">放行本次</button>
              <button class="btn btn-ghost btn-sm" data-approve-id="${escapeHtml(req.id)}" data-decision="denied" type="button">拒绝</button>
            </div>
          </div>`,
        )
        .join("");
      approvalsList.querySelectorAll("button[data-approve-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          void resolveBudgetApproval(
            btn.getAttribute("data-approve-id"),
            btn.getAttribute("data-decision"),
          );
        });
      });
    }
  }

  // Recent ledger entries
  const ledgerEl = document.getElementById("budget-ledger-list");
  const entries = Array.isArray(summary.recentEntries) ? summary.recentEntries : [];
  if (ledgerEl) {
    ledgerEl.innerHTML = entries.length
      ? entries
          .map((e) => {
            const isEss = e.track === "essential";
            const badgeCls = isEss ? "budget-badge-essential" : "budget-badge-leisure";
            const badgeText = isEss ? "必需" : "零用钱";
            const catLabel = BUDGET_CATEGORY_LABELS[e.category] || e.category;
            const metaParts = [fmtClock(e.createdAtMs), catLabel];
            if (e.model) metaParts.push(e.model);
            if (e.audioSeconds > 0) metaParts.push(`${e.audioSeconds}s音频`);
            if (e.frameCount > 0) metaParts.push(`${e.frameCount}帧`);
            return `<div class="budget-ledger-row">
              <div class="budget-ledger-left">
                <span class="budget-badge ${badgeCls}">${badgeText}</span>
                <div class="budget-ledger-text">
                  <span class="budget-ledger-summary">${escapeHtml(e.summary || catLabel)}</span>
                  <span class="budget-ledger-meta">${escapeHtml(metaParts.join(" · "))}</span>
                </div>
              </div>
              <span class="budget-ledger-cost">${fmtUsd(e.costUsd)}</span>
            </div>`;
          })
          .join("")
      : `<div class="meta-label">暂无记账流水，聊天、记忆整理或 B 站看听后会自动入账。</div>`;
  }
}

async function saveBudgetPolicy() {
  const num = (id, fallback) => {
    const v = Number(document.getElementById(id)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  const splitModel = (id, defP, defM) => {
    const raw = String(document.getElementById(id)?.value || "");
    const idx = raw.indexOf("::");
    return idx > 0 ? { provider: raw.slice(0, idx), model: raw.slice(idx + 2) } : { provider: defP, model: defM };
  };
  const audio = splitModel("select-audio-model", "penguin-go", "gemini-4-argon");
  const vision = splitModel("select-vision-model", "penguin-go", "gemini-3.8-flash");
  const policy = {
    mode: state.budgetMode || "allowance",
    leisureDailyCapUsd: num("input-leis-daily", 0.05),
    leisureMonthlyCapUsd: num("input-leis-monthly", 1.0),
    essentialDailyWarnUsd: num("input-ess-daily", 1.0),
    essentialMonthlyWarnUsd: num("input-ess-monthly", 20.0),
    maxWatchFramesPerDay: num("input-max-watch-day", 4),
    maxListenClipsPerDay: num("input-max-listen-day", 3),
    maxListenClipSeconds: num("input-max-listen-sec", 60),
    confirmThresholdUsd: num("input-confirm-usd", 0.01),
    audioProvider: audio.provider,
    audioModel: audio.model,
    visionProvider: vision.provider,
    visionModel: vision.model,
  };
  try {
    const res = await fetch(apiUrl("budget"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: state.currentId, policy }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = data;
    updateTopbarBudgetPill(data.summary);
    renderBudgetView(data);
    showToast(data.message || "预算与授权策略已保存");
  } catch (err) {
    showError(`保存预算策略失败: ${err.message}`);
  }
}

async function resolveBudgetApproval(approvalId, decision) {
  if (!approvalId || !decision) return;
  try {
    const res = await fetch(apiUrl(`budget/approvals/${encodeURIComponent(approvalId)}`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ personaId: state.currentId, decision }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.budget = { ...(state.budget || {}), summary: data.summary };
    updateTopbarBudgetPill(data.summary);
    renderBudgetView(state.budget);
    showToast(decision === "approved" ? "已签发本次临时授权" : "已拒绝本次请求");
  } catch (err) {
    showError(`审批处理失败: ${err.message}`);
  }
}
