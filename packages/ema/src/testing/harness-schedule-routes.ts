/**
 * @prism-shadow/ema - Isolated `/world/schedule` & `/world/memory/context` routes for EmaTestHarness
 */

import type { EmaActivityStore } from "../activities/store.js";
import {
  formatSelfScheduleLocalTime,
  normalizeSelfScheduleKind,
  parseSelfScheduleTimeSpec,
} from "../activities/self-schedule.js";
import type { CommonGroundMap } from "../cognition/types.js";
import type { Disposable, EmaRouter } from "../interfaces.js";

export function mountHarnessScheduleRoutes(params: {
  router: EmaRouter;
  activityStore: EmaActivityStore;
  personaId: string;
  defaultChannelId: string;
  now: () => number;
  timeZone?: string;
  getSocialContext?: () => {
    commonGround?: CommonGroundMap;
    softThreads?: Array<{ topic: string; context: string; updatedAt?: string }>;
  };
}): Disposable[] {
  const { router, activityStore, personaId, defaultChannelId, now, timeZone, getSocialContext } =
    params;

  const d1 = router.serve(
    "/world/schedule",
    (req) => {
      if (req.method === "GET") {
        const includeAll = req.query.get("all") === "1";
        const channelFilter = req.query.get("channel")?.trim() || undefined;
        const schedules = activityStore.listSelfSchedules({
          ...(channelFilter ? { channelId: channelFilter } : {}),
          ...(!includeAll ? { statuses: ["pending"] } : {}),
          limit: 20,
        });
        return {
          ok: true,
          personaId,
          schedules: schedules.map((s) => ({
            ...s,
            localTime: formatSelfScheduleLocalTime(s.fireAtMs, timeZone),
          })),
        };
      }
      if (req.method === "POST") {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const channelId =
          (typeof body.channelId === "string" && body.channelId.trim()) || defaultChannelId;
        const world =
          (typeof body.world === "string" && body.world.trim()) ||
          (channelId.includes(":") ? channelId.split(":")[0] : "qqbot");
        const scope =
          (typeof body.scope === "string" && body.scope.trim()) || channelId;
        const kind = normalizeSelfScheduleKind(
          typeof body.kind === "string" ? body.kind : undefined,
        );
        const fireAtMs = parseSelfScheduleTimeSpec({
          inSpec: typeof body.in === "string" ? body.in : undefined,
          atSpec: typeof body.at === "string" ? body.at : undefined,
          fireAtMs: typeof body.fireAtMs === "number" ? body.fireAtMs : undefined,
          nowMs: now(),
          timeZone,
        });
        const rec = activityStore.createSelfSchedule({
          personaId,
          world,
          channelId,
          scope,
          kind,
          fireAtMs,
          note: typeof body.note === "string" ? body.note : "",
          ...(typeof body.cancelOnUserReply === "boolean"
            ? { cancelOnUserReply: body.cancelOnUserReply }
            : {}),
          nowMs: now(),
        });
        return {
          ok: true,
          personaId,
          schedule: {
            ...rec,
            localTime: formatSelfScheduleLocalTime(rec.fireAtMs, timeZone),
          },
        };
      }
      if (req.method === "DELETE") {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const id =
          (typeof body.id === "string" && body.id.trim()) || req.query.get("id")?.trim() || "";
        const cancelled = id ? activityStore.cancelSelfSchedule(id, now()) : false;
        return { ok: true, personaId, id, cancelled };
      }
      return { error: "GET, POST, or DELETE required." };
    },
    "Isolated EmaTestHarness self-schedule endpoint",
  );

  const d2 = router.serve(
    "/world/memory/context",
    () => {
      const ctx = getSocialContext?.() ?? {};
      return {
        ok: true,
        personaId,
        commonGround: ctx.commonGround ?? { explored: [], openDimensions: [] },
        softThreads: ctx.softThreads ?? [],
      };
    },
    "Isolated EmaTestHarness memory context endpoint",
  );

  return [d1, d2];
}
