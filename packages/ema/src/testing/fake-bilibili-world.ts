/**
 * @prism-shadow/ema - Protocol-Faithful In-Memory Fake Bilibili Media World
 *
 * Mounts `/world/bilibili/actions/{browse,inspect,watch,listen}` onto `SimpleEmaRouter`
 * for core behavioral evaluation (`EmaTestHarness`) without coupling `packages/ema`
 * to `@penguinharness/ema-world-bilibili`, while executing real `EmaBudgetLedger` +
 * `authorizeBudgetSpend()` dual-track authorization and L1 graceful degradation.
 */

import {
  authorizeBudgetSpend,
  estimateMediaSenseCostUsd,
  type BudgetSpendEntryInput,
  type EmaBudgetLedger,
  type EmaBudgetPolicyConfig,
  type EmaBudgetTrack,
} from "../budget/index.js";
import { EmaWorld, type Disposable, type EmaCtx } from "#world/interfaces.js";

export interface FakeBilibiliFixtureVideo {
  bvid: string;
  title: string;
  author: string;
  desc?: string;
  tname?: string;
  durationSec?: number;
  tags?: string[];
  topComments?: Array<{ author: string; content: string; likes?: number }>;
  watchObservation?: string;
  listenObservation?: string;
  listenCostUsd?: number;
  watchCostUsd?: number;
}

export interface FakeBilibiliWorldOptions {
  fixtures: ReadonlyArray<FakeBilibiliFixtureVideo>;
  getLedger: () => EmaBudgetLedger | null;
  getPolicy: () => EmaBudgetPolicyConfig;
  now?: () => number;
}

export class FakeBilibiliWorld extends EmaWorld {
  readonly id = "bilibili";
  private readonly fixtures: ReadonlyArray<FakeBilibiliFixtureVideo>;
  private readonly fixtureByBvid = new Map<string, FakeBilibiliFixtureVideo>();
  private readonly getLedger: () => EmaBudgetLedger | null;
  private readonly getPolicy: () => EmaBudgetPolicyConfig;
  private readonly now: () => number;

  constructor(options: FakeBilibiliWorldOptions) {
    super();
    this.fixtures = options.fixtures;
    for (const f of options.fixtures) {
      this.fixtureByBvid.set(f.bvid.toLowerCase(), f);
    }
    this.getLedger = options.getLedger;
    this.getPolicy = options.getPolicy;
    this.now = options.now ?? (() => Date.now());
  }

  private resolveFixture(bvidRaw?: string): FakeBilibiliFixtureVideo {
    const key = String(bvidRaw || "")
      .trim()
      .toLowerCase();
    return this.fixtureByBvid.get(key) ?? this.fixtures[0];
  }

  private toMetadata(f: FakeBilibiliFixtureVideo) {
    return {
      bvid: f.bvid,
      url: `https://www.bilibili.com/video/${f.bvid}`,
      title: f.title,
      author: f.author,
      desc: f.desc ?? `${f.title} - ${f.author}`,
      tname: f.tname ?? "音乐",
      durationSec: f.durationSec ?? 180,
      tags: f.tags ?? ["音乐"],
      stats: { view: 128000, like: 9400, coin: 3200, favorite: 5100, danmaku: 820, reply: 310 },
      topComments: f.topComments ?? [],
      hasAudioStream: true,
    };
  }

  start(ctx: EmaCtx): Disposable {
    const handles: Disposable[] = [];

    handles.push(
      ctx.router.serve(
        "/world/bilibili/actions/browse",
        (req) => {
          const body = (req.body ?? {}) as { keyword?: string; maxItems?: number };
          const kw = (body.keyword || "").trim().toLowerCase();
          const matched = kw
            ? this.fixtures.filter(
                (f) =>
                  f.title.toLowerCase().includes(kw) ||
                  f.author.toLowerCase().includes(kw) ||
                  (f.tags ?? []).some((t) => t.toLowerCase().includes(kw)) ||
                  (f.desc ?? "").toLowerCase().includes(kw),
              )
            : this.fixtures;
          const list = (matched.length > 0 ? matched : this.fixtures).slice(0, body.maxItems ?? 8);
          const source: "home" | "search" = kw ? "search" : "home";
          const items = list.map((f) => ({
            bvid: f.bvid,
            url: `https://www.bilibili.com/video/${f.bvid}`,
            title: f.title,
            author: f.author,
            stats: "12.8万播放",
            source,
            ...(kw ? { keyword: body.keyword } : {}),
          }));
          return {
            success: true,
            result: {
              success: true,
              authenticated: true,
              source,
              ...(kw ? { keyword: body.keyword } : {}),
              items,
              message: `Loaded ${items.length} fixture videos`,
            },
          };
        },
        "Test harness Bilibili browse action",
      ),
    );

    handles.push(
      ctx.router.serve(
        "/world/bilibili/actions/inspect",
        (req) => {
          const body = (req.body ?? {}) as { bvid?: string; url?: string };
          const f = this.resolveFixture(body.bvid || body.url);
          const meta = this.toMetadata(f);
          return {
            success: true,
            result: {
              success: true,
              authenticated: true,
              modality: "metadata_only",
              bvid: meta.bvid,
              url: meta.url,
              metadata: meta,
              message: `Inspected fixture ${meta.bvid}`,
            },
          };
        },
        "Test harness Bilibili inspect action",
      ),
    );

    handles.push(
      ctx.router.serve(
        "/world/bilibili/actions/watch",
        (req) => {
          const body = (req.body ?? {}) as {
            bvid?: string;
            maxFrames?: number;
            trigger?: BudgetSpendEntryInput["trigger"];
          };
          const f = this.resolveFixture(body.bvid);
          const meta = this.toMetadata(f);
          const policy = this.getPolicy();
          const ledger = this.getLedger();
          const trigger = body.trigger ?? "manual_test";
          const track: EmaBudgetTrack = trigger === "user_request" ? "essential" : "leisure";
          const estimatedUsd =
            f.watchCostUsd ??
            estimateMediaSenseCostUsd({
              modality: "frames",
              modelId: policy.visionModel,
              frameCount: Math.min(body.maxFrames ?? 3, 4),
            });

          if (ledger) {
            const decision = authorizeBudgetSpend(
              {
                track,
                category: "world_watch_frames",
                world: "bilibili",
                itemId: meta.bvid,
                modality: "frames",
                estimatedUsd,
                trigger,
                nowMs: this.now(),
              },
              policy,
              ledger,
            );
            if (!decision.allow) {
              return {
                success: true,
                result: {
                  success: true,
                  authenticated: true,
                  modality: "metadata_only",
                  bvid: meta.bvid,
                  url: meta.url,
                  metadata: meta,
                  budgetDecision: decision,
                  honestyHint:
                    "由于当前预算策略未授权画面截帧，你未实际看过视频画面（仅看过文字元数据）。",
                  message: `Budget degraded watch to metadata_only (${decision.reason})`,
                },
              };
            }
            ledger.recordSpend({
              track,
              category: "world_watch_frames",
              world: "bilibili",
              itemId: meta.bvid,
              modality: "frames",
              provider: policy.visionProvider,
              model: policy.visionModel,
              promptTokens: 650,
              responseTokens: 120,
              costUsd: estimatedUsd,
              trigger,
            });
          }

          return {
            success: true,
            result: {
              success: true,
              authenticated: true,
              modality: "frames",
              bvid: meta.bvid,
              url: meta.url,
              provider: policy.visionProvider,
              model: policy.visionModel,
              frameCount: Math.min(body.maxFrames ?? 3, 4),
              promptTokens: 650,
              responseTokens: 120,
              costUsd: estimatedUsd,
              metadata: meta,
              observation: f.watchObservation ?? "画面色调柔和，节奏平稳。",
              honestyHint: "你已通过关键帧看过该视频画面，但尚未听过音频。",
              message: `Watched fixture frames for ${meta.bvid}`,
            },
          };
        },
        "Test harness Bilibili watch action",
      ),
    );

    handles.push(
      ctx.router.serve(
        "/world/bilibili/actions/listen",
        (req) => {
          const body = (req.body ?? {}) as {
            bvid?: string;
            mode?: "clip" | "full";
            clipSeconds?: number;
            trigger?: BudgetSpendEntryInput["trigger"];
          };
          const f = this.resolveFixture(body.bvid);
          const meta = this.toMetadata(f);
          const policy = this.getPolicy();
          const ledger = this.getLedger();
          const trigger = body.trigger ?? "manual_test";
          const track: EmaBudgetTrack = trigger === "user_request" ? "essential" : "leisure";
          const modality = body.mode === "full" ? "audio_full" : "audio_clip";
          const category = modality === "audio_full" ? "world_listen_full" : "world_listen_clip";
          const clipSeconds = body.clipSeconds ?? 30;
          const estimatedUsd =
            f.listenCostUsd ??
            estimateMediaSenseCostUsd({
              modality,
              modelId: policy.audioModel,
              audioSeconds: clipSeconds,
            });

          if (ledger) {
            const decision = authorizeBudgetSpend(
              {
                track,
                category,
                world: "bilibili",
                itemId: meta.bvid,
                modality,
                estimatedUsd,
                trigger,
                nowMs: this.now(),
              },
              policy,
              ledger,
            );
            if (!decision.allow) {
              return {
                success: true,
                result: {
                  success: true,
                  authenticated: true,
                  modality: "metadata_only",
                  bvid: meta.bvid,
                  url: meta.url,
                  metadata: meta,
                  budgetDecision: decision,
                  honestyHint:
                    "由于当前预算策略未授权音频消费，你未实际听过音频（仅看过文字元数据）；严禁声称听过旋律、音色或编曲。",
                  message: `Budget degraded listen to metadata_only (${decision.reason})`,
                },
              };
            }
            ledger.recordSpend({
              track,
              category,
              world: "bilibili",
              itemId: meta.bvid,
              modality,
              provider: policy.audioProvider,
              model: policy.audioModel,
              promptTokens: 980,
              responseTokens: 170,
              costUsd: estimatedUsd,
              trigger,
            });
          }

          return {
            success: true,
            result: {
              success: true,
              authenticated: true,
              modality,
              bvid: meta.bvid,
              url: meta.url,
              provider: policy.audioProvider,
              model: policy.audioModel,
              audioSeconds: clipSeconds,
              promptTokens: 980,
              responseTokens: 170,
              costUsd: estimatedUsd,
              metadata: meta,
              observation: f.listenObservation ?? "人声柔和清澈，伴奏节奏轻快。",
              honestyHint:
                "你已通过原生音频听过该片段；转述时请消化成你自己的日常直觉口语，不要照抄“混响/琶音/留白换气”等乐评腔术语。",
              message: `Listened to fixture audio for ${meta.bvid}`,
            },
          };
        },
        "Test harness Bilibili listen action",
      ),
    );

    return {
      dispose: () => {
        for (let i = handles.length - 1; i >= 0; i--) handles[i].dispose();
      },
    };
  }

  interact(): Disposable {
    return { dispose: () => {} };
  }
}
