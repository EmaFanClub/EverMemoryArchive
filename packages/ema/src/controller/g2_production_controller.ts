import type { Server } from "../server.js";
import type {
  G2ProductionRequest,
  G2ProductionService,
  G2ProductionStore,
} from "../s1-grounded-conversation/g2-production.js";

type HistoricalG2Server = Server & {
  readonly g2ProductionStore: G2ProductionStore;
  readonly g2ProductionService: G2ProductionService;
};

/** Authenticated WebUI application boundary; transport authentication remains middleware-owned. */
/**
 * Historical, disconnected G2 application adapter.
 *
 * RB2 intentionally keeps this class private to this module: it is not a
 * composition root and cannot be constructed through the package API.
 */
class G2ProductionController {
  constructor(private readonly server: HistoricalG2Server) {}
  async setConsent(input: {
    ownerId: number;
    actorId: number;
    consented: boolean;
    surface: "webui";
  }) {
    await this.assertOwner(input.ownerId, input.actorId, input.surface);
    if (!input.consented) {
      // Revocation never depends on a still-readable life scope.
      const existing = await this.server.g2ProductionStore.peek({
        ...input,
        clickId: "consent-revoke",
        surface: "webui",
      });
      if (!existing) return { consented: false };
      await this.server.g2ProductionStore.setConsent({
        ...existing.read,
        consented: false,
      });
      return { consented: false };
    }
    // Binding credentials come from the life/world authority collection, never from WebUI input.
    const scope = await this.server.dbService.mongo
      .getDb()
      .collection("life_activity_fact_controls_v1")
      .findOne(
        {
          ownerId: input.ownerId,
          actorId: input.actorId,
          revoked: { $ne: true },
        },
        { sort: { updatedAt: -1 } },
      );
    if (
      !scope ||
      typeof scope.realmId !== "string" ||
      typeof scope.worldId !== "string" ||
      !Number.isSafeInteger(scope.authorityEpoch) ||
      !Number.isSafeInteger(scope.privacyRevision) ||
      !Number.isSafeInteger(scope.bindingRevision) ||
      typeof scope.bindingToken !== "string"
    )
      throw new Error("G2_CANONICAL_SCOPE_UNAVAILABLE");
    await this.server.g2ProductionStore.setConsent({
      ownerId: input.ownerId,
      actorId: input.actorId,
      realmId: scope.realmId,
      worldId: scope.worldId,
      authorityEpoch: scope.authorityEpoch,
      privacyRevision: scope.privacyRevision,
      bindingRevision: scope.bindingRevision,
      bindingToken: scope.bindingToken,
      consented: true,
    });
    return { consented: true };
  }
  async request(input: G2ProductionRequest) {
    await this.assertOwner(input.ownerId, input.actorId, input.surface);
    return await this.server.g2ProductionService.request(input);
  }
  private async assertOwner(ownerId: number, actorId: number, surface: string) {
    if (surface !== "webui") throw new Error("G2_WEBUI_ONLY");
    const owner = await this.server.dbService.getDefaultUser();
    if (!owner || owner.id !== ownerId)
      throw new Error("G2_OWNER_AUTH_REQUIRED");
    const relations =
      await this.server.dbService.userOwnActorDB.listUserOwnActorRelations({
        userId: ownerId,
      });
    if (!relations.some((x) => x.actorId === actorId))
      throw new Error("G2_ACTOR_NOT_OWNED");
  }
}
