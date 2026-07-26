import { describe, expect, test } from "vitest";
import {
  createInvalidation,
  FRESH_FACT_PAYLOAD,
  FRESH_SNAPSHOT,
  projectSurfaceSnapshot,
  PUBLIC_PLACES,
  snapshotFor,
} from "./model";

const PRIVATE_OR_CURRENT_HINTS =
  /客厅|厨房|阳台|街道|公园|咖啡馆|读书|短篇集|马克杯|绿植|午后/u;

function serializedProjection(
  envelope: Parameters<typeof projectSurfaceSnapshot>[0],
) {
  return JSON.stringify(projectSurfaceSnapshot(envelope, FRESH_FACT_PAYLOAD));
}

describe("S2 coherent synthetic surface projection", () => {
  test("exposes one bounded topology only for an atomically matching generation", () => {
    const projection = projectSurfaceSnapshot(
      FRESH_SNAPSHOT,
      FRESH_FACT_PAYLOAD,
    );

    expect(projection.state).toBe("fresh");
    expect(projection.publicPlaces).toHaveLength(6);
    expect(new Set(PUBLIC_PLACES.map((place) => place.id)).size).toBe(6);
    expect(projection.generation).toEqual(FRESH_FACT_PAYLOAD.generation);
    expect(projection.chat.sourceRef).toBe(FRESH_SNAPSHOT.sourceEventId);
  });

  test.each([
    ["stale envelope", snapshotFor("stale")],
    ["unknown envelope", snapshotFor("unknown")],
    ["token gap", { ...FRESH_SNAPSHOT, factSnapshotToken: "older-token" }],
    ["authority epoch change", { ...FRESH_SNAPSHOT, authorityEpoch: 1 }],
    ["privacy revision change", { ...FRESH_SNAPSHOT, privacyRevision: 6 }],
    ["source reorder", { ...FRESH_SNAPSHOT, sourceEventId: "older-event" }],
    ["unknown revision", { ...FRESH_SNAPSHOT, privacyRevision: Number.NaN }],
  ])("neutralizes topology and all fact fields for %s", (_label, envelope) => {
    const projection = projectSurfaceSnapshot(envelope, FRESH_FACT_PAYLOAD);
    const serialized = JSON.stringify(projection);

    expect(projection.state).not.toBe("fresh");
    expect(projection.generation).toBeNull();
    expect(projection.sourceEventId).toBeNull();
    expect(projection.publicPlaces).toEqual([]);
    expect(projection.presence.location).toBeNull();
    expect(projection.room).toBeNull();
    expect(projection.chat).toMatchObject({
      claimClass: "unknown",
      sourceRef: null,
    });
    expect(serialized).not.toMatch(PRIVATE_OR_CURRENT_HINTS);
  });

  test("does not let a newer payload survive under an older envelope", () => {
    const oldEnvelope = {
      ...FRESH_SNAPSHOT,
      authorityEpoch: 1,
      privacyRevision: 4,
      factSnapshotToken: "synthetic-fact-token-04",
      sourceEventId: "synthetic-event-presence-04",
    };

    expect(serializedProjection(oldEnvelope)).not.toContain(
      FRESH_FACT_PAYLOAD.generation.factSnapshotToken,
    );
    expect(serializedProjection(oldEnvelope)).not.toContain(
      FRESH_FACT_PAYLOAD.sourceEventId,
    );
  });

  test("invalidation contains only opaque refs and requires full refetch", () => {
    const notice = createInvalidation();
    expect(notice.hint).toBe("refetch_page");
    expect(JSON.stringify(notice)).not.toMatch(
      /location|activity|label|prose|privateId|room/u,
    );
    expect(
      Object.values(notice.scope).every((value) => value.startsWith("opaque-")),
    ).toBe(true);
  });
});
