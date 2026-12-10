import crypto from "node:crypto";
import {
  authorizeBudgetSpend,
  ensureEmaGlobalConfig,
  estimateMediaSenseCostUsd,
  getOrCreateSharedWorldHub,
  validateBudgetPolicyConfig,
  type BilibiliEvidenceTier,
  type CommitReceipt,
  type EmaGlobalConfig,
  type EmaMediaModality,
  type KernelSnapshot,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getDataRootOverride,
  resolveEmaConfig,
  toErrorMessage,
  type UseEmaRuntimeOptions,
} from "../shared.js";
import { getOrCreateKernelStore } from "../routes/kernel-world.js";
import { getOrCreateBudgetLedgerForPersona } from "./budget-ledger.js";

export type BilibiliSenseMode = "browse" | "inspect" | "watch" | "listen";

export interface BilibiliSensingFixtureItem {
  bvid: string;
  title: string;
  author?: string;
  summary?: string;
  observation?: string;
  desc?: string;
  costUsd?: number;
  promptTokens?: number;
  responseTokens?: number;
}

export interface RunBilibiliSensingTurnOptions {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
  worldHub?: SharedWorldHub;
  mode?: BilibiliSenseMode;
  keyword?: string;
  bvid?: string;
  trigger?: "user_request" | "idle_wakeup" | "manual_test";
  idempotencyKey?: string;
  naturalKey?: string;
  fixtureItem?: BilibiliSensingFixtureItem;
}

export interface RunBilibiliSensingTurnResult {
  ok: boolean;
  status:
    | "recorded"
    | "rejected"
    | "actor_disabled"
    | "kill_switch_blocked"
    | "execution_guard_blocked"
    | "budget_exhausted"
    | "bilibili_unavailable";
  reason?: string;
  evidenceTier: BilibiliEvidenceTier;
  degradedByBudget: boolean;
  bvid?: string;
  title?: string;
  author?: string;
  summary?: string;
  receipt?: CommitReceipt;
  snapshot?: KernelSnapshot;
}

function resolveEffectiveConfig(options?: {
  personasDir?: string;
  globalCfg?: EmaGlobalConfig;
  runtime?: UseEmaRuntimeOptions;
}): { effectiveCfg: EmaGlobalConfig; personasDir: string } {
  if (options?.globalCfg) {
    return {
      effectiveCfg: options.globalCfg,
      personasDir: options.personasDir ?? options.globalCfg.personasDir,
    };
  }
  const effectiveCfg = options?.runtime
    ? resolveEmaConfig({
        ...options.runtime,
        personasDir: options.personasDir ?? options.runtime.personasDir,
      })
    : ensureEmaGlobalConfig({
        dataRoot: getDataRootOverride() ?? undefined,
        personasDir: options?.personasDir,
      });
  return {
    effectiveCfg,
    personasDir: options?.personasDir ?? effectiveCfg.personasDir,
  };
}

export async function runBilibiliSensingTurn(
  personaId: string,
  options: RunBilibiliSensingTurnOptions = {},
): Promise<RunBilibiliSensingTurnResult> {
  const safeId = assertSafeId(personaId, "personaId");
  const { effectiveCfg, personasDir } = resolveEffectiveConfig(options);
  const kernelStore = getOrCreateKernelStore(effectiveCfg);

  const presence = kernelStore.ensurePresence(safeId);
  if (!presence.enabled) {
    return {
      ok: false,
      status: "actor_disabled",
      reason: "ACTOR_DISABLED_FAIL_CLOSED",
      evidenceTier: "title_only",
      degradedByBudget: false,
    };
  }

  if (kernelStore.isKillSwitchDisabled("bilibili_sense")) {
    return {
      ok: false,
      status: "kill_switch_blocked",
      reason: "KILL_SWITCH_ACTIVE:bilibili_sense",
      evidenceTier: "title_only",
      degradedByBudget: false,
    };
  }

  const requestedMode: BilibiliSenseMode =
    options.mode ?? (options.bvid?.trim() ? "inspect" : "browse");
  const turnStartMs = Date.now();
  const keySuffix =
    options.naturalKey?.trim() ||
    options.idempotencyKey?.trim() ||
    `${requestedMode}:${turnStartMs.toString(36)}_${crypto.randomUUID().slice(0, 6)}`;
  const execNaturalKey = `bilibili-sense:${safeId}:${keySuffix}`;
  const idempotencyKey = options.idempotencyKey?.trim() || execNaturalKey;

  const lease = kernelStore.tryAcquireExecution(execNaturalKey, 1, 120_000, turnStartMs);
  if (!lease.admitted || !lease.tokenId) {
    return {
      ok: false,
      status: "execution_guard_blocked",
      reason: `EXECUTION_GUARD_BLOCKED:${lease.reasonCode}`,
      evidenceTier: "title_only",
      degradedByBudget: false,
      snapshot: kernelStore.getSnapshot(safeId),
    };
  }
  const tokenId = lease.tokenId;

  try {
    const trigger: "user_request" | "idle_wakeup" =
      options.trigger === "user_request" ? "user_request" : "idle_wakeup";
    const ledger = getOrCreateBudgetLedgerForPersona(safeId, personasDir);
    const policy = validateBudgetPolicyConfig(effectiveCfg.budget);

    let effectiveAction: BilibiliSenseMode = requestedMode;
    let degradedByBudget = false;
    let budgetReason = "";

    if (requestedMode === "watch" || requestedMode === "listen") {
      const targetModality: EmaMediaModality =
        requestedMode === "watch" ? "frames" : "audio_clip";
      const estUsd = estimateMediaSenseCostUsd({
        modality: targetModality,
        frameCount: targetModality === "frames" ? policy.maxFramesPerWatch : undefined,
        audioSeconds:
          targetModality === "audio_clip" ? policy.maxListenClipSeconds : undefined,
      });

      if (ledger) {
        const summary = ledger.getSummary(policy, turnStartMs);
        const auth = authorizeBudgetSpend(
          {
            track: "leisure",
            category: requestedMode === "watch" ? "world_watch_frames" : "world_listen_clip",
            world: "bilibili",
            itemId: options.bvid?.trim() || options.fixtureItem?.bvid?.trim() || undefined,
            modality: targetModality,
            estimatedUsd: estUsd,
            trigger,
            nowMs: turnStartMs,
          },
          policy,
          ledger,
        );

        if (
          !auth.allow ||
          summary.leisure.dailyCapped ||
          summary.leisure.monthlyCapped ||
          summary.leisure.dailyRemainingUsd <= 0
        ) {
          effectiveAction = "inspect";
          degradedByBudget = true;
          budgetReason = auth.reason || "leisure_budget_exhausted";
        }
      }
    }

    const usesMultimodal = effectiveAction === "watch" || effectiveAction === "listen";
    const taskBudget = kernelStore.tryConsumeTaskBudget({
      naturalKey: execNaturalKey,
      taskType: "autonomous_life",
      personaId: safeId,
      delta: {
        textAttempts: usesMultimodal ? 1 : 0,
        inputTokens: usesMultimodal ? 800 : 0,
        outputTokens: usesMultimodal ? 200 : 0,
        contextItems: 1,
      },
    });
    if (!taskBudget.allowed) {
      kernelStore.settleExecution(tokenId, "completed", Date.now());
      return {
        ok: false,
        status: "budget_exhausted",
        reason: taskBudget.reasonCode,
        evidenceTier: "title_only",
        degradedByBudget,
        snapshot: kernelStore.getSnapshot(safeId),
      };
    }

    let bvid = options.bvid?.trim() || options.fixtureItem?.bvid?.trim() || "";
    let title = "";
    let author = "";
    let summary = "";
    let evidenceTier: BilibiliEvidenceTier =
      effectiveAction === "browse"
        ? "title_only"
        : effectiveAction === "watch"
          ? "frames"
          : effectiveAction === "listen"
            ? "audio_clip"
            : "metadata_only";
    let costUsd = 0;
    let promptTokens = 0;
    let responseTokens = 0;

    if (options.fixtureItem) {
      const fx = options.fixtureItem;
      bvid = bvid || fx.bvid;
      title = fx.title || bvid;
      author = fx.author || "未知UP主";
      if (effectiveAction === "browse") {
        evidenceTier = "title_only";
        summary = fx.summary || `仅浏览标题：《${title}》`;
      } else if (effectiveAction === "inspect") {
        evidenceTier = "metadata_only";
        const baseDesc = fx.desc || fx.summary || `查看简介与元信息：《${title}》`;
        summary = degradedByBudget
          ? `零用钱轨预算耗尽，已降级为元信息查看（${budgetReason}）：${baseDesc}`
          : baseDesc;
      } else if (effectiveAction === "watch") {
        evidenceTier = "frames";
        summary = fx.observation || fx.summary || `已查看视频关键帧画面：《${title}》`;
      } else {
        evidenceTier = "audio_clip";
        summary = fx.observation || fx.summary || `已试听视频音频片段：《${title}》`;
      }
      if (evidenceTier === "frames" || evidenceTier === "audio_clip") {
        costUsd =
          fx.costUsd ??
          estimateMediaSenseCostUsd({
            modality: evidenceTier,
            frameCount: evidenceTier === "frames" ? policy.maxFramesPerWatch : undefined,
            audioSeconds:
              evidenceTier === "audio_clip" ? policy.maxListenClipSeconds : undefined,
          });
        promptTokens = fx.promptTokens ?? 800;
        responseTokens = fx.responseTokens ?? 180;
      }
    } else {
      const worldHub =
        options.worldHub ??
        options.runtime?.worldHub ??
        getOrCreateSharedWorldHub({ configPath: effectiveCfg.configPath });

      if (effectiveAction === "browse") {
        let browseRes: Record<string, unknown>;
        try {
          browseRes = (await worldHub.router.read("/world/bilibili/actions/browse", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ...(options.keyword?.trim() ? { keyword: options.keyword.trim() } : {}),
              maxItems: 5,
              trigger,
            }),
          })) as Record<string, unknown>;
        } catch (err) {
          kernelStore.settleExecution(tokenId, "failed", Date.now());
          return {
            ok: false,
            status: "bilibili_unavailable",
            reason: toErrorMessage(err),
            evidenceTier: "title_only",
            degradedByBudget,
            snapshot: kernelStore.getSnapshot(safeId),
          };
        }

        const inner =
          browseRes?.result && typeof browseRes.result === "object"
            ? (browseRes.result as Record<string, unknown>)
            : browseRes;
        const items = Array.isArray(inner?.items)
          ? (inner.items as Array<Record<string, unknown>>)
          : [];
        if (browseRes?.success === false || inner?.success === false || items.length === 0) {
          kernelStore.settleExecution(tokenId, "completed", Date.now());
          return {
            ok: false,
            status: "bilibili_unavailable",
            reason: String(inner?.message || browseRes?.message || "NO_BILIBILI_ITEMS"),
            evidenceTier: "title_only",
            degradedByBudget,
            snapshot: kernelStore.getSnapshot(safeId),
          };
        }

        const top = items[0]!;
        bvid = String(top.bvid || bvid || "BV_UNKNOWN").trim();
        title = String(top.title || bvid).trim();
        author = String(top.author || "未知UP主").trim();
        evidenceTier = "title_only";
        const statsText = typeof top.stats === "string" && top.stats.trim() ? `（${top.stats.trim()}）` : "";
        summary = `刷到视频标题：《${title}》${statsText}`;
      } else {
        if (!bvid) {
          try {
            const browseRes = (await worldHub.router.read("/world/bilibili/actions/browse", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                ...(options.keyword?.trim() ? { keyword: options.keyword.trim() } : {}),
                maxItems: 5,
                trigger,
              }),
            })) as Record<string, unknown>;
            const inner =
              browseRes?.result && typeof browseRes.result === "object"
                ? (browseRes.result as Record<string, unknown>)
                : browseRes;
            const items = Array.isArray(inner?.items)
              ? (inner.items as Array<Record<string, unknown>>)
              : [];
            if (items[0]) {
              bvid = String(items[0].bvid || "").trim();
              title = String(items[0].title || "").trim();
              author = String(items[0].author || "").trim();
            }
          } catch {
            // handled below if bvid remains empty
          }
        }

        if (!bvid) {
          kernelStore.settleExecution(tokenId, "completed", Date.now());
          return {
            ok: false,
            status: "bilibili_unavailable",
            reason: "MISSING_BVID_FOR_SENSE",
            evidenceTier,
            degradedByBudget,
            snapshot: kernelStore.getSnapshot(safeId),
          };
        }

        let actionRes: Record<string, unknown>;
        try {
          actionRes = (await worldHub.router.read(
            `/world/bilibili/actions/${effectiveAction}`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ bvid, trigger }),
            },
          )) as Record<string, unknown>;
        } catch (err) {
          kernelStore.settleExecution(tokenId, "failed", Date.now());
          return {
            ok: false,
            status: "bilibili_unavailable",
            reason: toErrorMessage(err),
            evidenceTier,
            degradedByBudget,
            bvid,
            snapshot: kernelStore.getSnapshot(safeId),
          };
        }

        const inner =
          actionRes?.result && typeof actionRes.result === "object"
            ? (actionRes.result as Record<string, unknown>)
            : actionRes;
        if (actionRes?.success === false || inner?.success === false) {
          kernelStore.settleExecution(tokenId, "completed", Date.now());
          return {
            ok: false,
            status: "bilibili_unavailable",
            reason: String(inner?.message || actionRes?.message || "BILIBILI_SENSE_FAILED"),
            evidenceTier,
            degradedByBudget,
            bvid,
            snapshot: kernelStore.getSnapshot(safeId),
          };
        }

        const meta =
          inner?.metadata && typeof inner.metadata === "object"
            ? (inner.metadata as Record<string, unknown>)
            : {};
        bvid = String(inner?.bvid || meta?.bvid || bvid).trim();
        title = String(meta?.title || inner?.title || title || bvid).trim();
        author = String(meta?.author || inner?.author || author || "未知UP主").trim();

        const returnedModality = String(inner?.modality || "");
        if (returnedModality === "frames") {
          evidenceTier = "frames";
        } else if (returnedModality === "audio_clip" || returnedModality === "audio_full") {
          evidenceTier = "audio_clip";
        } else if (returnedModality === "metadata_only") {
          evidenceTier = "metadata_only";
        }

        const baseSummary = String(
          inner?.observation ||
            meta?.desc ||
            inner?.summary ||
            inner?.message ||
            actionRes?.message ||
            `感知视频《${title}》`,
        ).trim();
        summary =
          degradedByBudget && evidenceTier === "metadata_only"
            ? `零用钱轨预算耗尽，已降级为元信息查看（${budgetReason}）：${baseSummary}`
            : baseSummary;
        costUsd = Number(inner?.costUsd ?? 0);
        promptTokens = Number(inner?.promptTokens ?? 0);
        responseTokens = Number(inner?.responseTokens ?? 0);
      }
    }

    if (ledger && (evidenceTier === "frames" || evidenceTier === "audio_clip")) {
      const modality: EmaMediaModality =
        evidenceTier === "frames" ? "frames" : "audio_clip";
      const alreadyRecorded = ledger
        .listRecentEntries(10)
        .some((e) => e.itemId === bvid && e.modality === modality && e.createdAtMs >= turnStartMs);
      if (!alreadyRecorded) {
        const recordedCost =
          costUsd > 0
            ? costUsd
            : estimateMediaSenseCostUsd({
                modality,
                frameCount: modality === "frames" ? policy.maxFramesPerWatch : undefined,
                audioSeconds:
                  modality === "audio_clip" ? policy.maxListenClipSeconds : undefined,
              });
        ledger.recordSpend({
          track: "leisure",
          category: modality === "frames" ? "world_watch_frames" : "world_listen_clip",
          world: "bilibili",
          itemId: bvid,
          modality,
          promptTokens,
          responseTokens,
          frameCount: modality === "frames" ? policy.maxFramesPerWatch : 0,
          audioSeconds:
            modality === "audio_clip" ? policy.maxListenClipSeconds : 0,
          costUsd: recordedCost,
          summary: `B站感知(${evidenceTier})：${title}`,
          trigger,
        });
      }
    }

    const receipt = kernelStore.recordBilibiliObservation({
      personaId: safeId,
      bvid,
      title,
      author,
      evidenceTier,
      summary,
      idempotencyKey,
    });
    kernelStore.settleExecution(
      tokenId,
      receipt.accepted ? "completed" : "failed",
      Date.now(),
    );

    return {
      ok: receipt.accepted,
      status: receipt.accepted ? "recorded" : "rejected",
      ...(receipt.accepted ? {} : { reason: receipt.reasonCode }),
      evidenceTier,
      degradedByBudget,
      bvid,
      title,
      author,
      summary,
      receipt,
      snapshot: kernelStore.getSnapshot(safeId),
    };
  } catch (err) {
    kernelStore.settleExecution(tokenId, "failed", Date.now());
    throw err;
  }
}
