import { getDefaultLocation } from "ema";

import { toCoreActorId } from "@/server/ema-adapter/ids";
import { ensureEmaServer } from "@/server/ema-server";
import type {
  ActorLifeLogActivity,
  ActorLifeLogResponse,
} from "@/types/dashboard/v1beta1";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ActivityReadModel = Awaited<
  ReturnType<
    Awaited<
      ReturnType<typeof ensureEmaServer>
    >["controller"]["life"]["getActivity"]
  >
>;
type PresentActivity = NonNullable<ActivityReadModel>;

export async function GET(
  _request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  try {
    const coreActorId = toCoreActorId(actorId);
    const server = await ensureEmaServer();
    const actor = await server.dbService.actorDB.getActor(coreActorId);
    if (!actor)
      return Response.json({ message: "Actor not found." }, { status: 404 });

    // LifeController is the sole application boundary for life/world reads here.
    const [snapshot, activityList, currentReadModel] = await Promise.all([
      server.controller.life.getSnapshot(coreActorId),
      server.controller.life.listActivities(coreActorId, {
        limit: 50,
        sort: "desc",
      }),
      server.controller.life.getCurrentActivity(coreActorId),
    ]);
    const activities = activityList.activities.map(toActivity);
    const currentActivity = currentReadModel
      ? toActivity(currentReadModel)
      : null;
    const response: ActorLifeLogResponse = {
      apiVersion: "v1beta1",
      actorId,
      generatedAt: new Date(activityList.generatedAt).toISOString(),
      revision: Math.max(0, ...activities.map((activity) => activity.revision)),
      world: {
        localDateTime: snapshot.time.localDateTime,
        timezone: snapshot.state.timezone,
        locationId: snapshot.currentLocation.id,
        locationName: snapshot.currentLocation.name,
        weather: {
          condition: snapshot.weather.condition,
          temperatureC: snapshot.weather.temperatureC,
        },
        mood: { ...snapshot.state.mood },
      },
      currentActivity,
      activities,
    };
    return Response.json(response);
  } catch {
    return Response.json(
      { message: "Life log is unavailable." },
      { status: 503 },
    );
  }
}

function toActivity(activity: PresentActivity): ActorLifeLogActivity {
  let locationName = activity.locationId;
  try {
    locationName = getDefaultLocation(
      activity.locationId as Parameters<typeof getDefaultLocation>[0],
    ).name;
  } catch {
    /* custom location id is a safe label */
  }
  return {
    id: String(activity.id),
    title: activity.title,
    type: activity.type,
    status: activity.business.status,
    locationId: activity.locationId,
    locationName,
    plannedStartAt: activity.business.plannedStartAt,
    motivation: activity.business.progress ?? activity.title,
    ...(activity.business.startedAt
      ? { startedAt: activity.business.startedAt }
      : {}),
    ...(activity.business.completedAt
      ? { completedAt: activity.business.completedAt }
      : {}),
    ...(activity.business.result ? { result: activity.business.result } : {}),
    ...(activity.business.progress
      ? { progress: activity.business.progress }
      : {}),
    ...(activity.execution.nextAttemptAt
      ? { nextAttemptAt: activity.execution.nextAttemptAt }
      : {}),
    ...(activity.execution.lastBlockReason
      ? { lastBlockReason: activity.execution.lastBlockReason }
      : {}),
    ...(activity.execution.retryState === "needs_attention"
      ? { autoRetryDisabled: true, needsAttentionAt: activity.revision }
      : {}),
    revision: activity.revision,
    execution: {
      attemptCount: activity.execution.attemptCount,
      retryState: activity.execution.retryState,
    },
    projection: {
      status: activity.projection.status,
      generation: activity.projection.generation,
    },
    effects: { status: activity.effects.status },
  };
}
