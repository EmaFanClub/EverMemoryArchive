import type { LiveConversationTurn, SceneMemoryIndexItem } from "../cognition/types.js";
import { extractJsonFromLlm } from "../cognition/persona-mutator.js";
import { formatTurnsSnippet, type ExtractedOpenLoopDraft } from "./micro-dream-types.js";

export interface ParsedMicroDreamD0Output {
  title: string;
  summary: string;
  innerOSArc: string;
  keyFacts: string[];
  extractedOpenLoops: ExtractedOpenLoopDraft[];
  resolvedLoopIds: string[];
  extractedSoftThreads: Array<{ topic: string; context: string; updatedAt: string }>;
  extractedCommonGround: Array<{ dimension: string; summary: string; updatedAt: string }>;
  chemistryLesson: string;
}

export function buildMicroDreamD0Prompt(params: {
  singleExplicitScope: boolean;
  targetCharacter: string;
  protagonistName?: string;
  firstTurnIndex: number;
  lastTurnIndex: number;
  primaryChannel: string;
  channels: string[];
  archiveRef: string;
  newTurns: LiveConversationTurn[];
  existingOpenLoops: ReadonlyArray<{ id: string; title: string; summary: string }>;
}): string {
  const {
    singleExplicitScope,
    targetCharacter,
    protagonistName,
    firstTurnIndex,
    lastTurnIndex,
    primaryChannel,
    channels,
    archiveRef,
    newTurns,
    existingOpenLoops,
  } = params;
  const protagonistLabel = protagonistName || "主人";
  const evidence = "区分我自己的兴致、对方当时的反应和对方明确的长期习惯。一次反应不是长期偏好或双方约定；无新来信不能当作回应。保留更正的时间与主体，不给沉默补含义。";
  const existingLoopsHint =
    singleExplicitScope && existingOpenLoops.length > 0
      ? [
          ``,
          `【当前该频道未闭合事件（如本组对话已明确完成/取消/答复结果，请把其 id 填入 resolvedLoopIds）】`,
          ...existingOpenLoops.map((l) => `- [${l.id}] ${l.title}: ${l.summary}`),
        ].join("\n")
      : "";

  return singleExplicitScope
    ? [
        `[EMA 后台微做梦 D_0 — 仅整理记忆索引，严禁调用任何工具或发送消息]`,
        `你刚刚处理完一组新消息（回合 ${firstTurnIndex}..${lastTurnIndex}，频道：${primaryChannel}，冷归档指针：${archiveRef}）。`,
        `请以「${targetCharacter}」的第一人称视角，把刚刚这组新互动浓缩成一条极简、高信息密度的 Memory Index 项，要求保留客观事实、人物/频道上下文、时间约定、用户更正与情绪变化，绝不编造；提到关系主角时保持与人设一致的称呼（优先用「${protagonistLabel}」，不要生硬改叫「对方」）。`,
        `重要：keyFacts 仅记录客观发生过的事实、人物关系与用户明确偏好；严禁写入任何命令式行为模板或固定话术（如「需提醒面包+热牛奶」「早安话术固定」「先抱住摸摸头最管用」「催饭固定说法」）。`,
        `同时仅基于下方【本组新增轨迹摘要】判断是否有明确的「未闭合承诺（openLoops）」（没有则填空数组，绝不要混入其他频道的历史）：仅记录双方明确约定的待办或请求（如「帮我淘几首歌」「两分钟后喊我」，dueInMinutes 填实际约定时长或 3~15）；不要把「忙/没吃饭/困/委屈」自动拆成定时催促钩子。`,
        ``,
        evidence,
        `【本组新增轨迹摘要】`,
        formatTurnsSnippet(newTurns),
        existingLoopsHint,
        ``,
        `请严格输出纯 JSON（不要多余文本）：`,
        `{"title":"12字以内短标题","summary":"120字以内高密度摘要","innerOSArc":"60字以内内心情绪变化","keyFacts":["客观事实/约定/偏好1"],"openLoops":[{"title":"10字以内钩子","summary":"一句具体背景","dueInMinutes":5}],"resolvedLoopIds":[]}`,
      ].join("\n")
    : [
        `[EMA 后台微做梦 D_0 — 仅整理记忆索引，严禁调用任何工具或发送消息]`,
        `你刚刚处理完一组新消息（回合 ${firstTurnIndex}..${lastTurnIndex}，频道：${channels.join(", ") || "direct"}，冷归档指针：${archiveRef}）。`,
        `请以「${targetCharacter}」的第一人称视角，把刚刚这组新互动浓缩成一条极简、高信息密度的 Memory Index 项，要求保留所有关键事实、人物/频道上下文、时间约定、更正与情绪变化，绝不编造。`,
        ``,
        evidence,
        `【本组新增轨迹摘要】`,
        formatTurnsSnippet(newTurns),
        ``,
        `请严格输出纯 JSON（不要多余文本）：`,
        `{"title":"12字以内短标题","summary":"120字以内高密度摘要","innerOSArc":"60字以内内心情绪变化","keyFacts":["关键事实/约定/偏好1","关键事实2"]}`,
      ].join("\n");
}

export function parseMicroDreamD0Output(
  rawText: string,
  singleExplicitScope: boolean,
  existingOpenLoops: ReadonlyArray<{ id: string; title: string; summary: string }>,
): ParsedMicroDreamD0Output {
  let title = "";
  let summary = "";
  let innerOSArc = "";
  let keyFacts: string[] = [];
  let extractedOpenLoops: ExtractedOpenLoopDraft[] = [];
  let resolvedLoopIds: string[] = [];
  let extractedSoftThreads: Array<{ topic: string; context: string; updatedAt: string }> = [];
  let extractedCommonGround: Array<{ dimension: string; summary: string; updatedAt: string }> = [];
  let chemistryLesson = "";

  try {
    const parsed = extractJsonFromLlm<{
      title?: unknown;
      summary?: unknown;
      innerOSArc?: unknown;
      keyFacts?: unknown;
      openLoops?: unknown;
      resolvedLoopIds?: unknown;
      softThreads?: unknown;
      commonGroundUpdates?: unknown;
      chemistryLesson?: unknown;
    }>(rawText);
    title = typeof parsed?.title === "string" ? parsed.title.trim().slice(0, 40) : "";
    summary = typeof parsed?.summary === "string" ? parsed.summary.trim() : "";
    innerOSArc = typeof parsed?.innerOSArc === "string" ? parsed.innerOSArc.trim() : "";
    if (Array.isArray(parsed?.keyFacts)) {
      keyFacts = parsed.keyFacts
        .map((f) => String(f || "").trim())
        .filter(Boolean)
        .slice(0, 5);
    }
    if (singleExplicitScope && Array.isArray(parsed?.openLoops)) {
      extractedOpenLoops = parsed.openLoops
        .filter(
          (item: any) =>
            item &&
            typeof item === "object" &&
            typeof item.title === "string" &&
            item.title.trim() &&
            typeof item.summary === "string" &&
            item.summary.trim(),
        )
        .map((item: any) => ({
          title: String(item.title).trim().slice(0, 80),
          summary: String(item.summary).trim().slice(0, 300),
          ...(typeof item.dueInMinutes === "number" &&
          Number.isFinite(item.dueInMinutes) &&
          item.dueInMinutes > 0
            ? { dueInMinutes: Math.min(item.dueInMinutes, 14 * 24 * 60) }
            : {}),
        }))
        .slice(0, 4);
    }
    if (singleExplicitScope && Array.isArray(parsed?.resolvedLoopIds)) {
      const validIds = new Set(existingOpenLoops.map((l) => l.id));
      resolvedLoopIds = parsed.resolvedLoopIds
        .map((id) => String(id || "").trim())
        .filter((id) => validIds.has(id));
    }
    if (Array.isArray(parsed?.softThreads)) {
      const nowIso = new Date().toISOString();
      const NOOP_THREAD_RE = /(?:静默守候|安静守候|静候|不打扰|配额已满|冷却期)/;
      extractedSoftThreads = parsed.softThreads
        .filter(
          (item: any) =>
            item &&
            typeof item === "object" &&
            typeof item.topic === "string" &&
            item.topic.trim() &&
            typeof item.context === "string" &&
            item.context.trim() &&
            !NOOP_THREAD_RE.test(`${item.topic} ${item.context}`),
        )
        .map((item: any) => ({
          topic: String(item.topic).trim().slice(0, 32),
          context: String(item.context).trim().slice(0, 120),
          updatedAt: nowIso,
        }))
        .slice(0, 3);
    }
    if (Array.isArray(parsed?.commonGroundUpdates)) {
      const nowIso = new Date().toISOString();
      extractedCommonGround = parsed.commonGroundUpdates
        .filter(
          (item: any) =>
            item &&
            typeof item === "object" &&
            typeof item.dimension === "string" &&
            item.dimension.trim() &&
            typeof item.summary === "string" &&
            item.summary.trim(),
        )
        .map((item: any) => ({
          dimension: String(item.dimension).trim().slice(0, 24),
          summary: String(item.summary).trim().slice(0, 120),
          updatedAt: nowIso,
        }))
        .slice(0, 3);
    }
    if (typeof parsed?.chemistryLesson === "string" && parsed.chemistryLesson.trim()) {
      chemistryLesson = parsed.chemistryLesson.trim().slice(0, 80);
    }
  } catch {
    // Handled by caller strict validation
  }

  return {
    title,
    summary,
    innerOSArc,
    keyFacts,
    extractedOpenLoops,
    resolvedLoopIds,
    extractedSoftThreads,
    extractedCommonGround,
    chemistryLesson,
  };
}

export function buildCompressionDreamD1Prompt(params: {
  attempt: number;
  maxAttempts: number;
  bytesBefore: number;
  maxIndexBytes: number;
  targetIndexBytes: number;
  lastRejectHint: string;
  feedbackMissingFacts: string[];
  currentIndexMarkdown: string;
  /** Only epoch keys are exposed in the hot view; the engine expands their lineage. */
  priorEpochIds?: readonly string[];
  activeL0: ReadonlyArray<SceneMemoryIndexItem>;
}): string {
  const {
    attempt,
    maxAttempts,
    bytesBefore,
    maxIndexBytes,
    targetIndexBytes,
    lastRejectHint,
    feedbackMissingFacts,
    currentIndexMarkdown,
    activeL0,
  } = params;
  const targetCharsHint = Math.floor(targetIndexBytes / 3);
  return [
    `[EMA_D1_COMPRESS]`,
    `你是 EverMemoryArchive (EMA) 的记忆压缩与整理引擎（D_1 遗忘门控压缩，第 ${attempt}/${maxAttempts} 轮）。`,
    `当前记忆索引体积为 ${bytesBefore} 字节（触发上限 ${maxIndexBytes} 字节）。`,
    `请将下面的全部记忆整理压缩至 **严格不超过 ${targetIndexBytes} 字节（且严格小于 ${bytesBefore} 字节，约 ${targetCharsHint} 个汉字/字符以内）**：`,
    `1. 把较早的连续 L0 场景归并整理为紧凑的 L1 阶段记忆（l1MemoryIndex），保留近期重要场景为 L0（activeL0）；`,
    `2. **严格闭包要求**：下方列出的每一个现有活跃 L0 sceneId，必须且仅能出现在 \`activeL0\` 或某个 \`l1MemoryIndex[].sourceSceneIds\` 中一次（绝不遗漏、不重复、不编造新 ID）；`,
    `3. 合并重复事实时保留最新有效值，保留关键人物、频道/受众边界、承诺约定、喜好禁忌与核心情绪脉络。`,
    ...(lastRejectHint ? [`\n【上一轮未通过原因】\n${lastRejectHint}`] : []),
    ...(feedbackMissingFacts.length > 0
      ? [
          `\n【上一轮 Fact Teacher 检出的遗忘事实（本轮必须补回）】`,
          ...feedbackMissingFacts.map((f, idx) => `${idx + 1}. ${f}`),
        ]
      : []),
    ``,
    "归并时保留谁说过什么；区分一时状态、本人明示习惯和角色猜测。旧推断不可覆盖后来的更正，我的兴趣不是双方共识。",
    `【当前完整记忆索引（${bytesBefore} bytes）】`,
    currentIndexMarkdown,
    ``,
    ...(params.priorEpochIds?.length ? [
      "【必须完整覆盖的旧 L1 epochId 列表】",
      JSON.stringify(params.priorEpochIds),
      "每个旧 epochId 必须且只能出现在某一条输出 L1 的 sourceEpochIds 中一次，保留原有事实和约定。可合并多个旧章节。沿用原 epochId 也必须显式引用。由系统展开旧章节的子场景，不要猜测其 ID。",
      "sourceSceneIds 只填本轮要归并的活跃 L0；仅合并旧章节时填空数组。不引用旧章节时 sourceEpochIds 填空数组。",
    ] : []),
    `【必须完整覆盖的活跃 L0 sceneId 列表】`,
    activeL0.map((s) => `${s.sceneId} (${s.archiveRef || `archive://L0/${s.sceneId}`})`).join(", "),
    ``,
    `请严格输出纯 JSON：`,
    `{"l1MemoryIndex":[{"epochId":"L1_001","title":"...","timeSpan":"...","sourceEpochIds":[],"sourceSceneIds":["..."],"summary":"...","emotionalEvolutionArc":"...","consolidatedKeyFacts":["..."]}],"activeL0":[{"sceneId":"...","title":"...","setting":"...","summary":"...","innerOSArc":"...","keyFacts":["..."]}]}`,
  ].join("\n");
}
