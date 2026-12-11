/**
 * @prism-shadow/ema - Multi-Moment Proactive Life Engine (Models 3, 4, 5, 6)
 *
 * Prevents an AI companion from collapsing into a 100% Bilibili link-push RSS bot by
 * deterministically selecting one of five authentic proactive companionship moments:
 * - `care_checkin`: warm time-of-day or user-state care (0 links)
 * - `memory_callback`: gentle cross-day callback to a `softThread` or memory (Model 5, 0 links)
 * - `life_snippet`: cozy reciprocal self-disclosure opening `commonGround` (Model 3, 0 links)
 * - `seeking_input`: Franklin-effect small opinion/choice request (Model 6, 0 links)
 * - `world_discovery`: Bilibili co-experience (Model 4; hard-blocked back-to-back!)
 */

import {
  DEFAULT_COMMON_GROUND_DIMENSIONS,
  type CommonGroundMap,
} from "../cognition/types.js";
import { getLocalTimeParts } from "./quiet-policy.js";
import type {
  OpenLoopRecord,
  ProactiveDeliveryRecord,
  ProactiveMomentKind,
  ProactiveMomentSelection,
} from "./types.js";

const WORLD_DISCOVERY_LOOP_RE = /(b站|bilibili|搜|视频|歌|翻唱|曲|番|bv1|听歌|刷)/i;
const LINK_IN_PREVIEW_RE = /(https?:\/\/|bilibili\.com|BV1[a-zA-Z0-9]+)/i;

function inferDeliveryMomentKind(d: ProactiveDeliveryRecord): ProactiveMomentKind {
  if (d.momentKind) return d.momentKind;
  if (d.activityId === "builtin-social-browse" || LINK_IN_PREVIEW_RE.test(d.messagePreview || "")) {
    return "world_discovery";
  }
  return "care_checkin";
}

export interface SelectProactiveMomentInput {
  nowMs: number;
  timeZone?: string;
  hoursSinceLastUserMessage: number | null;
  consecutiveUnansweredCount: number;
  policyReason?: string;
  dueOpenLoops?: ReadonlyArray<OpenLoopRecord>;
  softThreads?: ReadonlyArray<{ topic: string; context: string; updatedAt?: string }>;
  commonGround?: CommonGroundMap;
  recentDeliveries?: ReadonlyArray<ProactiveDeliveryRecord>;
  /** Optional deterministic rotation index override for tests. */
  rotationSeed?: number;
}

export function selectProactiveMoment(input: SelectProactiveMomentInput): ProactiveMomentSelection {
  const { minuteOfDay } = getLocalTimeParts(input.nowMs, input.timeZone);
  const hour = Math.floor(minuteOfDay / 60);
  const recent = input.recentDeliveries ?? [];
  const recentKinds = recent.slice(0, 4).map(inferDeliveryMomentKind);
  const lastKind = recentKinds[0] ?? null;
  const recentWorldCount = recentKinds.slice(0, 3).filter((k) => k === "world_discovery").length;
  const recentCareCount = recentKinds.slice(0, 2).filter((k) => k === "care_checkin").length;

  const isNightlightCheckin =
    input.consecutiveUnansweredCount >= 2 ||
    input.policyReason === "allowed_graceful_decay_checkin" ||
    input.policyReason === "allowed_nightlight_checkin";

  const openDimensions =
    input.commonGround?.openDimensions && input.commonGround.openDimensions.length > 0
      ? input.commonGround.openDimensions
      : [...DEFAULT_COMMON_GROUND_DIMENSIONS];

  const seed =
    input.rotationSeed ??
    Math.abs(Math.floor(input.nowMs / (60 * 60_000)) + recent.length);

  // 1. Nightlight / Graceful Decay for a quiet ("闷葫芦") or busy user:
  //    NEVER dump external links; send a gentle, zero-pressure warm presence check-in.
  if (isNightlightCheckin) {
    const useLifeSnippet = lastKind === "care_checkin";
    return {
      kind: useLifeSnippet ? "life_snippet" : "care_checkin",
      reason: "graceful_decay_nightlight_zero_pressure",
      allowExternalBrowse: false,
      isNightlightCheckin: true,
      ...(useLifeSnippet && openDimensions.length > 0
        ? { focusCommonGroundDimension: openDimensions[seed % openDimensions.length] }
        : {}),
    };
  }

  // 2. Due Open Loop takes priority: song/video loop -> world_discovery, care/personal loop -> care_checkin
  const dueLoop = input.dueOpenLoops?.[0];
  if (dueLoop) {
    const loopText = `${dueLoop.title} ${dueLoop.summary}`;
    if (WORLD_DISCOVERY_LOOP_RE.test(loopText)) {
      return {
        kind: "world_discovery",
        reason: `due_open_loop_media:${dueLoop.id}`,
        allowExternalBrowse: true,
        isNightlightCheckin: false,
        focusLoop: dueLoop,
      };
    }
    return {
      kind: "care_checkin",
      reason: `due_open_loop_care:${dueLoop.id}`,
      allowExternalBrowse: false,
      isNightlightCheckin: false,
      focusLoop: dueLoop,
    };
  }

  // 3. Morning (07:30..09:59) or late evening (21:00..23:29) allows a warm 0-link care_checkin
  //    ONLY when no care_checkin occurred in the last 2 proactive deliveries (prevents meal/water nanny loops).
  if ((hour >= 7 && hour < 10) || (hour >= 21 && hour < 23)) {
    if (recentCareCount === 0) {
      return {
        kind: "care_checkin",
        reason: hour < 10 ? "morning_warm_checkin" : "evening_winddown_checkin",
        allowExternalBrowse: false,
        isNightlightCheckin: false,
      };
    }
  }

  // 4. Build weighted candidate pool while strictly enforcing anti-consecutive-link-push invariant:
  //    - Never pick `world_discovery` twice in a row.
  //    - Cap `world_discovery` at <= 1 of every 3 proactive messages (~33% max).
  const canPickWorld = lastKind !== "world_discovery" && recentWorldCount === 0;
  const threads = input.softThreads ?? [];

  const candidates: ProactiveMomentKind[] = [];
  if (threads.length > 0 && lastKind !== "memory_callback") {
    candidates.push("memory_callback");
  }
  if (lastKind !== "life_snippet") {
    candidates.push("life_snippet");
  }
  if (lastKind !== "seeking_input") {
    candidates.push("seeking_input");
  }
  if (recentCareCount === 0) {
    candidates.push("care_checkin");
  }
  if (canPickWorld) {
    candidates.push("world_discovery");
  }

  const chosen: ProactiveMomentKind =
    candidates.length > 0 ? candidates[seed % candidates.length] : "care_checkin";

  if (chosen === "memory_callback" && threads.length > 0) {
    const thread = threads[seed % threads.length];
    return {
      kind: "memory_callback",
      reason: `soft_thread_callback:${thread.topic}`,
      allowExternalBrowse: false,
      isNightlightCheckin: false,
      focusThread: thread,
    };
  }

  if (chosen === "life_snippet") {
    const dim = openDimensions.length > 0 ? openDimensions[seed % openDimensions.length] : undefined;
    return {
      kind: "life_snippet",
      reason: dim ? `common_ground_micro_disclosure:${dim}` : "life_snippet_share",
      allowExternalBrowse: false,
      isNightlightCheckin: false,
      ...(dim ? { focusCommonGroundDimension: dim } : {}),
    };
  }

  if (chosen === "seeking_input") {
    const dim = openDimensions.length > 0 ? openDimensions[seed % openDimensions.length] : undefined;
    return {
      kind: "seeking_input",
      reason: "franklin_effect_light_input",
      allowExternalBrowse: false,
      isNightlightCheckin: false,
      ...(dim ? { focusCommonGroundDimension: dim } : {}),
    };
  }

  if (chosen === "world_discovery") {
    return {
      kind: "world_discovery",
      reason: "balanced_world_discovery_slot",
      allowExternalBrowse: true,
      isNightlightCheckin: false,
    };
  }

  return {
    kind: "care_checkin",
    reason: "warm_everyday_presence",
    allowExternalBrowse: false,
    isNightlightCheckin: false,
  };
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Renders a concise, purely factual `<Moment>` XML element injected into `<Event type="idle_wakeup">`.
 */
export function formatProactiveMomentXml(selection: ProactiveMomentSelection): string {
  const attrs = [
    `kind="${escapeXml(selection.kind)}"`,
    `allowExternalBrowse="${selection.allowExternalBrowse ? "true" : "false"}"`,
    ...(selection.isNightlightCheckin ? [`nightlight="true"`] : []),
  ];
  const inner: string[] = [];
  if (selection.focusLoop) {
    inner.push(
      `    <FocusLoop id="${escapeXml(selection.focusLoop.id)}" title="${escapeXml(selection.focusLoop.title)}">${escapeXml(selection.focusLoop.summary)}</FocusLoop>`,
    );
  }
  if (selection.focusThread) {
    inner.push(
      `    <FocusThread topic="${escapeXml(selection.focusThread.topic)}">${escapeXml(selection.focusThread.context)}</FocusThread>`,
    );
  }
  if (selection.focusCommonGroundDimension) {
    inner.push(
      `    <CommonGroundDimension>${escapeXml(selection.focusCommonGroundDimension)}</CommonGroundDimension>`,
    );
  }
  if (inner.length === 0) {
    return `  <Moment ${attrs.join(" ")} />`;
  }
  return [`  <Moment ${attrs.join(" ")}>`, ...inner, `  </Moment>`].join("\n");
}
