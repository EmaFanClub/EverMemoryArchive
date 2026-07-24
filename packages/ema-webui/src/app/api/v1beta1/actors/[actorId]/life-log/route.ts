import { getDefaultLocation, type LifeActivityEntity } from "ema";

import { toCoreActorId } from "@/server/ema-adapter/ids";
import { ensureEmaServer } from "@/server/ema-server";
import type {
  ActorLifeLogActivity,
  ActorLifeLogResponse,
} from "@/types/dashboard/v1beta1";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ actorId: string }> },
) {
  const { actorId } = await context.params;
  try {
    const coreActorId = toCoreActorId(actorId);
    const server = await ensureEmaServer();
    const actor = await server.dbService.actorDB.getActor(coreActorId);
    if (!actor) {
      return Response.json({ message: "Actor not found." }, { status: 404 });
    }

    const snapshot = await server.controller.life.getSnapshot(coreActorId);
    const activities = snapshot.recentActivities.map(toActivity);
    const currentActivity = snapshot.state.currentActivityId
      ? (activities.find(
          (activity) =>
            activity.id === String(snapshot.state.currentActivityId),
        ) ?? null)
      : null;
    const response: ActorLifeLogResponse = {
      apiVersion: "v1beta1",
      actorId,
      generatedAt: new Date().toISOString(),
      world: {
        localDateTime: snapshot.time.localDateTime,
        timezone: snapshot.state.timezone,
        locationId: snapshot.currentLocation.id,
        locationName: snapshot.currentLocation.name,
        weather: {
          condition: snapshot.weather.condition,
          temperatureC: snapshot.weather.temperatureC,
        },
        mood: {
          valence: snapshot.state.mood.valence,
          arousal: snapshot.state.mood.arousal,
          socialEnergy: snapshot.state.mood.socialEnergy,
          curiosity: snapshot.state.mood.curiosity,
          stress: snapshot.state.mood.stress,
        },
      },
      currentActivity,
      activities,
    };
    return Response.json(response);
  } catch (error) {
    return Response.json(
      { message: error instanceof Error ? error.message : String(error) },
      { status: 400 },
    );
  }
}

function toActivity(activity: LifeActivityEntity): ActorLifeLogActivity {
  let locationName = activity.locationId;
  try {
    locationName = getDefaultLocation(
      activity.locationId as Parameters<typeof getDefaultLocation>[0],
    ).name;
  } catch {
    // Preserve custom world location IDs when no built-in label exists.
  }
  return {
    id: String(activity.id),
    title: activity.title,
    type: activity.type,
    status: activity.status,
    locationId: activity.locationId,
    locationName,
    plannedStartAt: activity.plannedStartAt,
    ...(activity.startedAt ? { startedAt: activity.startedAt } : {}),
    ...(activity.completedAt ? { completedAt: activity.completedAt } : {}),
    ...(activity.cancelledAt ? { cancelledAt: activity.cancelledAt } : {}),
    motivation: activity.motivation,
    ...(activity.result ? { result: activity.result } : {}),
    ...(activity.progress ? { progress: activity.progress } : {}),
    ...(activity.nextAttemptAt
      ? { nextAttemptAt: activity.nextAttemptAt }
      : {}),
    ...(activity.lastBlockReason
      ? { lastBlockReason: activity.lastBlockReason }
      : {}),
    ...(activity.autoRetryDisabled ? { autoRetryDisabled: true } : {}),
    ...(activity.needsAttentionAt
      ? { needsAttentionAt: activity.needsAttentionAt }
      : {}),
  };
}
