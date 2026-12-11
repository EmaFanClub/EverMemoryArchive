import {
  CURRENT_PROJECT_ID,
  apiUrl,
  buttonById,
  escapeHtml,
  selectById,
  showError,
  showToast,
  state,
  toErrorMessage,
} from "./state.js";
import type {
  ChatModelOption,
  PersonaDetail,
  PersonaEffectiveLightModel,
  PersonaEffectiveModel,
  PersonaLightModelSource,
  PersonaModelConfig,
  PersonaModelSource,
} from "./types.js";

export type LightModelSelection =
  | { mode: "auto" }
  | { mode: "custom"; provider: string; modelId: string };

export function isPersonaModelSaving(personaId: string = state.currentId): boolean {
  return Boolean(personaId && state.savingModelPersonaIds.has(personaId));
}

export function modelKeyOf(
  m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined,
): string {
  return m && m.provider && m.modelId ? `${m.provider}::${m.modelId}` : "";
}

export function parseModelKey(val: string): PersonaModelConfig | null {
  const idx = val.indexOf("::");
  if (idx <= 0 || idx + 2 >= val.length) return null;
  const provider = val.slice(0, idx).trim();
  const modelId = val.slice(idx + 2).trim();
  if (!provider || !modelId) return null;
  return { provider, modelId };
}

export function findModelOption(
  m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined,
): ChatModelOption | undefined {
  const key = modelKeyOf(m);
  if (!key) return undefined;
  return state.models.find((item) => modelKeyOf(item) === key);
}

export function modelDisplayName(
  m: Pick<ChatModelOption, "provider" | "modelId"> | null | undefined,
): string {
  if (!m) return "";
  return findModelOption(m)?.displayName || m.modelId;
}

export function closeModelDropdown(): void {
  const dd = document.getElementById("model-dropdown");
  const trig = document.getElementById("model-trigger");
  if (dd) dd.style.display = "none";
  if (trig) {
    trig.classList.remove("open");
    trig.setAttribute("aria-expanded", "false");
  }
}

function getPersonaModelBadgeMeta(
  pendingChanges: boolean,
): { text: string; toneClass: "" | "status-configured" | "status-pending" } {
  if (state.identityMode === "create") {
    if (!state.models.length) {
      return { text: "未配置模型", toneClass: "" };
    }
    if (state.createModelPreset) {
      return { text: "已预设初始模型", toneClass: "status-configured" };
    }
    const targetKey = modelKeyOf(state.createModel || state.recommendedModel || state.models[0]);
    const recKey = modelKeyOf(state.recommendedModel);
    if (recKey && targetKey === recKey) {
      return { text: "系统推荐默认", toneClass: "" };
    }
    return { text: "待确认初始模型", toneClass: "status-pending" };
  }

  if (isPersonaModelSaving()) {
    return { text: "保存中...", toneClass: "" };
  }
  if (pendingChanges) {
    return { text: "待保存", toneClass: "status-pending" };
  }
  const source = state.personaModelSource;
  if (source === "configured") {
    return { text: "已设为角色默认", toneClass: "status-configured" };
  }
  if (source === "override") {
    return { text: "会话临时覆盖", toneClass: "" };
  }
  if (source === "recommended") {
    return { text: "系统推荐默认", toneClass: "" };
  }
  if (source === "fallback") {
    return { text: "系统兜底默认", toneClass: "" };
  }
  if (!state.models.length) {
    return { text: "未配置模型", toneClass: "" };
  }
  return { text: "加载中...", toneClass: "" };
}

function getPersonaLightModelBadgeMeta(
  pendingChanges: boolean,
): { text: string; toneClass: "" | "status-configured" | "status-pending" | "status-auto" } {
  const autoTarget = state.recommendedLight || state.recommendedModel || state.models[0] || null;
  const autoTargetName = autoTarget ? modelDisplayName(autoTarget) : "";

  if (state.identityMode === "create") {
    if (!state.models.length) {
      return { text: "未配置模型", toneClass: "" };
    }
    return {
      text: autoTargetName ? `自动低价 (${autoTargetName})` : "自动低价",
      toneClass: "status-auto",
    };
  }

  if (isPersonaModelSaving()) {
    return { text: "保存中...", toneClass: "" };
  }
  if (pendingChanges) {
    return { text: "待保存", toneClass: "status-pending" };
  }
  const source = state.personaLightModelSource;
  if (source === "configured" && state.selectedLightModel) {
    return { text: "已指定", toneClass: "status-configured" };
  }
  if (source === "auto_light" || source === "recommended" || source === "fallback") {
    return {
      text: autoTargetName ? `自动低价 (${autoTargetName})` : "自动低价",
      toneClass: "status-auto",
    };
  }
  if (!state.models.length) {
    return { text: "未配置模型", toneClass: "" };
  }
  return { text: "加载中...", toneClass: "" };
}

export function renderPersonaModelSettings(preserveSelectValue = false): void {
  const select = selectById("select-persona-model");
  const statusEl = document.getElementById("persona-model-status");
  const saveBtn = buttonById("btn-save-persona-model");
  if (!select || !statusEl || !saveBtn) return;

  const isCreate = state.identityMode === "create";
  const savingCurrent = !isCreate && isPersonaModelSaving();
  const targetModel: PersonaModelConfig | null = isCreate
    ? state.createModel || state.recommendedModel || state.models[0] || null
    : state.selectedModel ||
      state.persona?.model ||
      state.recommendedModel ||
      state.models[0] ||
      null;

  const currentSelectVal = preserveSelectValue ? select.value : "";
  const chosenKey =
    preserveSelectValue && parseModelKey(currentSelectVal)
      ? currentSelectVal
      : modelKeyOf(targetModel);

  const options: ChatModelOption[] = [...state.models];
  const parsedChosen = parseModelKey(chosenKey);
  if (parsedChosen && !options.some((m) => modelKeyOf(m) === chosenKey)) {
    options.push({
      provider: parsedChosen.provider,
      modelId: parsedChosen.modelId,
    });
  }

  if (!options.length) {
    select.innerHTML = `<option value="">未配置可用模型</option>`;
    select.value = "";
    select.disabled = true;
    saveBtn.disabled = true;
  } else {
    select.innerHTML = options
      .map((m) => {
        const key = modelKeyOf(m);
        const label = `${m.displayName || m.modelId} (${m.provider})`;
        return `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`;
      })
      .join("");
    select.value = chosenKey || modelKeyOf(options[0]);
    const disabled = savingCurrent || (!isCreate && !state.currentId);
    select.disabled = disabled;
    saveBtn.disabled = disabled;
  }

  saveBtn.textContent = savingCurrent ? "保存中..." : "保存模型";

  const activeKey = modelKeyOf(targetModel);
  const pendingChanges =
    !isCreate && Boolean(select.value) && Boolean(activeKey) && select.value !== activeKey;
  const badge = getPersonaModelBadgeMeta(pendingChanges);
  statusEl.textContent = badge.text;
  statusEl.classList.remove("status-configured", "status-pending");
  if (badge.toneClass) {
    statusEl.classList.add(badge.toneClass);
  }

  const lightSelect = selectById("select-persona-light-model");
  const lightStatusEl = document.getElementById("persona-light-model-status");
  const lightHintEl = document.getElementById("persona-light-model-hint");
  if (lightSelect && lightStatusEl) {
    const autoTarget = state.recommendedLight || state.recommendedModel || state.models[0] || null;
    const autoLabel = autoTarget
      ? `自动选择低价模型（推荐：${modelDisplayName(autoTarget)}）`
      : "自动选择低价模型";

    const activeLightKey =
      !isCreate && state.selectedLightModel ? modelKeyOf(state.selectedLightModel) : "auto";
    const currentLightVal = preserveSelectValue ? lightSelect.value : "";
    const chosenLightKey = isCreate
      ? "auto"
      : preserveSelectValue &&
          (currentLightVal === "auto" || Boolean(parseModelKey(currentLightVal)))
        ? currentLightVal
        : activeLightKey;

    const lightOptions: ChatModelOption[] = [...state.models];
    const parsedChosenLight = chosenLightKey !== "auto" ? parseModelKey(chosenLightKey) : null;
    if (parsedChosenLight && !lightOptions.some((m) => modelKeyOf(m) === chosenLightKey)) {
      lightOptions.push({
        provider: parsedChosenLight.provider,
        modelId: parsedChosenLight.modelId,
      });
    }

    lightSelect.innerHTML = [
      `<option value="auto">${escapeHtml(autoLabel)}</option>`,
      ...lightOptions.map((m) => {
        const key = modelKeyOf(m);
        const label = `${m.displayName || m.modelId} (${m.provider})`;
        return `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`;
      }),
    ].join("");
    lightSelect.value = chosenLightKey || "auto";
    lightSelect.disabled = isCreate || savingCurrent || !state.currentId || !state.models.length;

    if (lightHintEl) {
      lightHintEl.style.display = isCreate ? "block" : "none";
    }

    const pendingLightChanges =
      !isCreate && Boolean(lightSelect.value) && lightSelect.value !== activeLightKey;
    const lightBadge = getPersonaLightModelBadgeMeta(pendingLightChanges);
    lightStatusEl.textContent = lightBadge.text;
    lightStatusEl.classList.remove("status-configured", "status-pending", "status-auto");
    if (lightBadge.toneClass) {
      lightStatusEl.classList.add(lightBadge.toneClass);
    }
  }
}

export function onPersonaModelSelectChange(): void {
  const select = selectById("select-persona-model");
  if (!select) return;
  const picked = parseModelKey(select.value);
  if (state.identityMode === "create") {
    state.createModel = picked ? { provider: picked.provider, modelId: picked.modelId } : null;
    state.createModelPreset = false;
    renderPersonaModelSettings();
    return;
  }
  renderPersonaModelSettings(true);
}

export function onPersonaLightModelSelectChange(): void {
  if (state.identityMode === "create") {
    renderPersonaModelSettings();
    return;
  }
  renderPersonaModelSettings(true);
}

export async function persistPersonaModel(
  personaId: string,
  model: PersonaModelConfig,
  lightSelection?: LightModelSelection,
): Promise<{
  model: PersonaEffectiveModel;
  lightModel: PersonaEffectiveLightModel | null;
  switchedSession: boolean;
}> {
  const payload: Record<string, unknown> = {
    id: personaId,
    provider: model.provider,
    modelId: model.modelId,
    projectId: CURRENT_PROJECT_ID,
  };
  if (lightSelection) {
    if (lightSelection.mode === "auto") {
      payload.lightMode = "auto";
    } else {
      payload.lightMode = "custom";
      payload.lightProvider = lightSelection.provider;
      payload.lightModelId = lightSelection.modelId;
    }
  }

  const res = await fetch(apiUrl("persona/model"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }

  const effective: PersonaEffectiveModel = {
    provider: data.model?.provider || model.provider,
    modelId: data.model?.modelId || model.modelId,
    source: (data.model?.source as PersonaModelSource) || "configured",
  };
  const effectiveLight: PersonaEffectiveLightModel | null =
    data.lightModel?.provider && data.lightModel?.modelId
      ? {
          provider: data.lightModel.provider,
          modelId: data.lightModel.modelId,
          source: (data.lightModel.source as PersonaLightModelSource) || "auto_light",
        }
      : null;

  if (state.currentId === personaId) {
    state.selectedModel = {
      provider: effective.provider,
      modelId: effective.modelId,
    };
    state.personaModelSource = effective.source;

    if (effectiveLight) {
      state.personaLightModelSource = effectiveLight.source;
      state.selectedLightModel =
        effectiveLight.source === "configured"
          ? { provider: effectiveLight.provider, modelId: effectiveLight.modelId }
          : null;
    } else if (lightSelection?.mode === "auto") {
      state.selectedLightModel = null;
      state.personaLightModelSource = state.recommendedLight ? "auto_light" : "recommended";
    }

    const nextPersona: PersonaDetail =
      data.persona && typeof data.persona === "object"
        ? { ...(state.persona || {}), ...data.persona }
        : { ...(state.persona || { id: personaId, name: personaId }) };
    nextPersona.model = {
      provider: effective.provider,
      modelId: effective.modelId,
    };
    if (effectiveLight && effectiveLight.source === "configured") {
      nextPersona.lightModel = {
        provider: effectiveLight.provider,
        modelId: effectiveLight.modelId,
      };
    } else if (
      (data.persona && typeof data.persona === "object" && !("lightModel" in data.persona)) ||
      lightSelection?.mode === "auto" ||
      (effectiveLight && effectiveLight.source !== "configured")
    ) {
      delete nextPersona.lightModel;
    }
    state.persona = nextPersona;
  }

  const listEntry = state.personas.find((p) => p.id === personaId);
  if (listEntry) {
    listEntry.model = {
      provider: effective.provider,
      modelId: effective.modelId,
    };
    if (effectiveLight && effectiveLight.source === "configured") {
      listEntry.lightModel = {
        provider: effectiveLight.provider,
        modelId: effectiveLight.modelId,
      };
    } else if (
      (data.persona && typeof data.persona === "object" && !("lightModel" in data.persona)) ||
      lightSelection?.mode === "auto" ||
      (effectiveLight && effectiveLight.source !== "configured")
    ) {
      delete listEntry.lightModel;
    }
  }

  return {
    model: effective,
    lightModel: effectiveLight,
    switchedSession: Boolean(data.switchedSession),
  };
}

export async function savePersonaModelFromSettings(): Promise<void> {
  const select = selectById("select-persona-model");
  const picked = parseModelKey(select?.value || "");
  if (!picked) {
    showError("请选择一个可用模型");
    return;
  }

  if (state.identityMode === "create") {
    state.createModel = { provider: picked.provider, modelId: picked.modelId };
    state.createModelPreset = true;
    renderPersonaModelSettings();
    showToast(`已预设新建角色初始模型：${modelDisplayName(picked)}`);
    return;
  }

  const lightSelect = selectById("select-persona-light-model");
  const lightVal = lightSelect?.value || "auto";
  let lightSelection: LightModelSelection;
  if (lightVal === "auto" || !lightVal) {
    lightSelection = { mode: "auto" };
  } else {
    const pickedLight = parseModelKey(lightVal);
    if (!pickedLight) {
      showError("请选择一个可用的后台轻量模型");
      return;
    }
    lightSelection = {
      mode: "custom",
      provider: pickedLight.provider,
      modelId: pickedLight.modelId,
    };
  }

  const targetPersonaId = state.currentId;
  if (!targetPersonaId) {
    showError("请先选择或创建角色");
    return;
  }
  if (isPersonaModelSaving(targetPersonaId)) return;

  const prevModel = state.selectedModel ? { ...state.selectedModel } : null;
  const prevSource = state.personaModelSource;
  const prevPersonaModel = state.persona?.model ? { ...state.persona.model } : undefined;
  const prevLightModel = state.selectedLightModel ? { ...state.selectedLightModel } : null;
  const prevLightSource = state.personaLightModelSource;
  const prevPersonaLightModel = state.persona?.lightModel
    ? { ...state.persona.lightModel }
    : undefined;

  state.savingModelPersonaIds.add(targetPersonaId);
  renderModelSelector();
  renderPersonaModelSettings(true);

  try {
    await persistPersonaModel(targetPersonaId, picked, lightSelection);
    if (state.currentId === targetPersonaId) {
      const pEntry = state.personas.find((p) => p.id === targetPersonaId);
      const personaName =
        state.persona?.profile?.displayName ||
        state.persona?.profile?.name ||
        pEntry?.name ||
        targetPersonaId;
      showToast(`已保存「${personaName}」的模型配置`);
    }
  } catch (err) {
    if (state.currentId === targetPersonaId) {
      state.selectedModel = prevModel;
      state.personaModelSource = prevSource;
      state.selectedLightModel = prevLightModel;
      state.personaLightModelSource = prevLightSource;
      if (state.persona) {
        state.persona.model = prevPersonaModel;
        if (prevPersonaLightModel) {
          state.persona.lightModel = prevPersonaLightModel;
        } else {
          delete state.persona.lightModel;
        }
      }
      showError(`保存模型失败: ${toErrorMessage(err)}`);
    }
  } finally {
    state.savingModelPersonaIds.delete(targetPersonaId);
    if (state.currentId === targetPersonaId) {
      renderModelSelector();
      renderPersonaModelSettings();
    }
  }
}

export async function switchChatModel(nextModel: PersonaModelConfig): Promise<void> {
  const targetPersonaId = state.currentId;
  if (targetPersonaId && isPersonaModelSaving(targetPersonaId)) return;

  const activeKey = modelKeyOf(state.selectedModel);
  const nextKey = modelKeyOf(nextModel);
  if (!nextKey) return;

  if (!targetPersonaId) {
    state.selectedModel = { ...nextModel };
    renderModelSelector();
    renderPersonaModelSettings();
    closeModelDropdown();
    return;
  }

  if (nextKey === activeKey && state.personaModelSource === "configured") {
    closeModelDropdown();
    return;
  }

  closeModelDropdown();

  const prevModel = state.selectedModel ? { ...state.selectedModel } : null;
  const prevSource = state.personaModelSource;
  const prevPersonaModel = state.persona?.model ? { ...state.persona.model } : undefined;

  state.savingModelPersonaIds.add(targetPersonaId);
  state.selectedModel = { ...nextModel };
  renderModelSelector();
  renderPersonaModelSettings();

  try {
    const result = await persistPersonaModel(targetPersonaId, nextModel);
    if (state.currentId === targetPersonaId) {
      showToast(`已切换默认模型：${modelDisplayName(result.model)}`);
    }
  } catch (err) {
    if (state.currentId === targetPersonaId) {
      state.selectedModel = prevModel;
      state.personaModelSource = prevSource;
      if (state.persona) {
        state.persona.model = prevPersonaModel;
      }
      showError(`切换模型失败: ${toErrorMessage(err)}`);
    }
  } finally {
    state.savingModelPersonaIds.delete(targetPersonaId);
    if (state.currentId === targetPersonaId) {
      renderModelSelector();
      renderPersonaModelSettings();
    }
  }
}

export function renderModelSelector(): void {
  const trig = buttonById("model-trigger");
  const labelEl = document.getElementById("model-trigger-label");
  const listEl = document.getElementById("model-dropdown-list");
  if (!trig || !labelEl || !listEl) return;

  if (!state.models.length) {
    labelEl.textContent = "未配置模型";
    trig.disabled = true;
    listEl.innerHTML = "";
    return;
  }

  const savingCurrent = isPersonaModelSaving();
  trig.disabled = savingCurrent;

  const currentKey = modelKeyOf(state.selectedModel);
  let activeModel = state.models.find((m) => modelKeyOf(m) === currentKey);
  if (!activeModel && state.persona?.model) {
    const personaKey = modelKeyOf(state.persona.model);
    activeModel = state.models.find((m) => modelKeyOf(m) === personaKey);
  }
  if (!activeModel && state.recommendedModel) {
    const recKey = modelKeyOf(state.recommendedModel);
    activeModel = state.models.find((m) => modelKeyOf(m) === recKey);
  }
  if (!activeModel) {
    activeModel = state.models[0];
  }

  state.selectedModel = {
    provider: activeModel.provider,
    modelId: activeModel.modelId,
  };

  const displayTitle = activeModel.displayName || activeModel.modelId;
  labelEl.textContent = savingCurrent ? "切换中..." : displayTitle;
  trig.title = `${displayTitle} (${activeModel.provider})`;

  const activeKey = modelKeyOf(state.selectedModel);
  listEl.innerHTML = state.models
    .map((m) => {
      const key = modelKeyOf(m);
      const isActive = key === activeKey;
      const name = escapeHtml(m.displayName || m.modelId);
      const provider = escapeHtml(m.provider);
      return `<button class="model-option${isActive ? " active" : ""}" type="button" role="option" aria-selected="${isActive}" data-model-key="${escapeHtml(key)}"${savingCurrent ? " disabled" : ""}>
        <span class="model-option-name">${name}</span>
        <span class="model-option-meta"><span>${provider}</span>${isActive ? '<span class="model-option-check">✓</span>' : ""}</span>
      </button>`;
    })
    .join("");

  listEl.querySelectorAll(".model-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const parsed = parseModelKey(String(btn.getAttribute("data-model-key") || ""));
      if (parsed) {
        void switchChatModel(parsed);
      } else {
        closeModelDropdown();
      }
    });
  });
}

export async function loadPersonaModel(personaId: string): Promise<void> {
  if (!personaId) return;
  if (state.personaModelAbortController) {
    state.personaModelAbortController.abort();
  }
  const controller = new AbortController();
  state.personaModelAbortController = controller;
  const reqSeq = ++state.personaModelRequestSeq;

  try {
    const res = await fetch(
      apiUrl(
        `persona/model?id=${encodeURIComponent(personaId)}&projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`,
      ),
      { signal: controller.signal },
    );
    const data = await res.json();
    if (reqSeq !== state.personaModelRequestSeq || state.currentId !== personaId) return;
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    if (Array.isArray(data.available?.models)) {
      state.models = data.available.models;
    }
    if (data.available && "recommended" in data.available) {
      state.recommendedModel = data.available.recommended || null;
    }
    if (data.available && "recommendedLight" in data.available) {
      state.recommendedLight = data.available.recommendedLight || null;
    }
    if (!isPersonaModelSaving(personaId)) {
      if (data.model?.provider && data.model?.modelId) {
        state.selectedModel = {
          provider: data.model.provider,
          modelId: data.model.modelId,
        };
        state.personaModelSource = (data.model.source as PersonaModelSource) || "recommended";
        if (state.persona && state.personaModelSource === "configured") {
          state.persona.model = {
            provider: data.model.provider,
            modelId: data.model.modelId,
          };
        }
      }

      if (data.lightModel && typeof data.lightModel === "object") {
        const lightSource =
          (data.lightModel.source as PersonaLightModelSource) || "auto_light";
        state.personaLightModelSource = lightSource;
        if (
          lightSource === "configured" &&
          data.lightModel.provider &&
          data.lightModel.modelId
        ) {
          state.selectedLightModel = {
            provider: data.lightModel.provider,
            modelId: data.lightModel.modelId,
          };
          if (state.persona) {
            state.persona.lightModel = {
              provider: data.lightModel.provider,
              modelId: data.lightModel.modelId,
            };
          }
        } else {
          state.selectedLightModel = null;
          if (
            !state.recommendedLight &&
            lightSource === "auto_light" &&
            data.lightModel.provider &&
            data.lightModel.modelId
          ) {
            state.recommendedLight = {
              provider: data.lightModel.provider,
              modelId: data.lightModel.modelId,
            };
          }
          if (state.persona) {
            delete state.persona.lightModel;
          }
        }
      } else {
        state.selectedLightModel = null;
        state.personaLightModelSource = state.recommendedLight
          ? "auto_light"
          : state.recommendedModel
            ? "recommended"
            : state.models[0]
              ? "fallback"
              : null;
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return;
    if (reqSeq !== state.personaModelRequestSeq || state.currentId !== personaId) return;
    if (!isPersonaModelSaving(personaId)) {
      if (state.persona?.model?.provider && state.persona?.model?.modelId) {
        state.selectedModel = { ...state.persona.model };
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
      }

      if (state.persona?.lightModel?.provider && state.persona?.lightModel?.modelId) {
        state.selectedLightModel = { ...state.persona.lightModel };
        state.personaLightModelSource = "configured";
      } else {
        state.selectedLightModel = null;
        state.personaLightModelSource = state.recommendedLight
          ? "auto_light"
          : state.recommendedModel
            ? "recommended"
            : state.models[0]
              ? "fallback"
              : null;
      }
    }
  }

  if (reqSeq !== state.personaModelRequestSeq || state.currentId !== personaId) return;
  renderModelSelector();
  renderPersonaModelSettings();
}

export async function loadAvailableModels(): Promise<void> {
  try {
    const res = await fetch(
      apiUrl(`models?projectId=${encodeURIComponent(CURRENT_PROJECT_ID)}`),
    );
    if (!res.ok) return;
    const data = await res.json();
    state.models = Array.isArray(data.models) ? data.models : [];
    state.recommendedModel = data.recommended || null;
    state.recommendedLight = data.recommendedLight || null;

    if (!state.selectedModel) {
      if (state.currentId && state.persona?.model) {
        state.selectedModel = { ...state.persona.model };
        state.personaModelSource = "configured";
      } else {
        const pick = state.recommendedModel || state.models[0] || null;
        state.selectedModel = pick ? { provider: pick.provider, modelId: pick.modelId } : null;
        if (!state.personaModelSource && pick) {
          state.personaModelSource = state.recommendedModel ? "recommended" : "fallback";
        }
      }
    }

    if (!state.personaLightModelSource) {
      if (
        state.currentId &&
        state.persona?.lightModel?.provider &&
        state.persona?.lightModel?.modelId
      ) {
        state.selectedLightModel = { ...state.persona.lightModel };
        state.personaLightModelSource = "configured";
      } else {
        state.selectedLightModel = null;
        if (state.recommendedLight) {
          state.personaLightModelSource = "auto_light";
        } else if (state.recommendedModel) {
          state.personaLightModelSource = "recommended";
        } else if (state.models[0]) {
          state.personaLightModelSource = "fallback";
        }
      }
    }

    renderModelSelector();
    renderPersonaModelSettings(state.identityMode === "edit");
  } catch {
    renderModelSelector();
    renderPersonaModelSettings(state.identityMode === "edit");
  }
}
