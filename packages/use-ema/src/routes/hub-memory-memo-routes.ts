import path from "node:path";
import {
  legacyMemoryContext,
  listArchiveScenes,
  readArchiveIndex,
  readColdArchiveSceneVerbatim,
  readPersonalMemoSnapshot,
  resolveEpochChildScenes,
  type EmaGlobalConfig,
  type SimpleEmaRouter,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId } from "../shared.js";
import { listPersonaIds } from "../services/persona-store.js";
import type { CompanionRuntime } from "../services/companion-runtime.js";

function jsonRes(body: unknown, status: number, noStore = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: noStore
      ? { "content-type": "application/json", "cache-control": "no-store" }
      : { "content-type": "application/json" },
  });
}

function resolveMemoryPersonaId(
  rawPersona: string | null,
  latestCfg: EmaGlobalConfig,
): string | null {
  const validIds = listPersonaIds(latestCfg.personasDir);
  if (rawPersona && rawPersona.trim()) {
    const safe = assertSafeId(rawPersona.trim(), "persona");
    return validIds.includes(safe) ? safe : null;
  }
  const pinned = Object.keys(latestCfg.activities?.personas || {}).find((id) => validIds.includes(id));
  return pinned ?? validIds[0] ?? null;
}

// Memos need an explicit scope and cannot choose an arbitrary first persona.
function resolveScopedMemoPersona(
  cfg: EmaGlobalConfig, raw: unknown, field: "persona" | "personaId",
): string | Response {
  const ids = listPersonaIds(cfg.personasDir);
  const candidate = (typeof raw === "string" && raw.trim()) ||
    cfg.world.qqbot?.defaultPersona?.trim() || (ids.length === 1 ? ids[0] : "");
  if (!candidate) return jsonRes({ error: field + " is required." }, 400, true);
  try {
    const id = assertSafeId(candidate, field);
    return ids.includes(id) ? id : jsonRes({ error: `Persona "${id}" not found.` }, 404, true);
  } catch (err) {
    return jsonRes({ error: err instanceof Error ? err.message : `Invalid ${field}.` }, 400, true);
  }
}

/**
 * Registers cold-archive memory lookup routes (`/world/memory/*`) and scoped personal
 * memo/todo routes (`/world/personal/memos*`) in UseEma.
 */
export function registerHubMemoryAndMemoRoutes(
  host: { router: SimpleEmaRouter },
  companion: CompanionRuntime,
): void {
  const { loadLatestConfig, personalMemoStores, getOrCreatePersonalMemoStore } = companion;

  function serveMemory(resource: "context" | "scenes" | "scene" | "epoch", description: string) {
    const route = "/world/memory/" + resource;
    host.router.serve(route, (ctx) => {
      if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405);
      const cfg = loadLatestConfig();
      let personaId: string | null;
      try {
        personaId = resolveMemoryPersonaId(ctx.query.get("persona"), cfg);
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid persona." }, 400);
      }
      if (!personaId) return jsonRes({ error: "Persona not found." }, 404);

      const dir = path.join(cfg.personasDir, personaId);
      const ok = { ok: true, personaId };
      const key = resource + "Id";
      const id = (ctx.query.get(key) || ctx.path.slice(route.length).replace(/^\//, "")).trim();
      if ((resource === "scene" || resource === "epoch") && !id) {
        return jsonRes({ error: key + " is required." }, 400);
      }
      // Verbatim lookup does not depend on a readable index.
      if (resource === "scene") {
        const scene = readColdArchiveSceneVerbatim(path.join(dir, "cold-archive.sqlite"), id);
        return scene ? { ...ok, scene }
          : jsonRes({ error: `Scene "${id}" not found in cold archive.` }, 404);
      }

      let index;
      try {
        index = readArchiveIndex(dir);
      } catch {
        if (resource !== "context") return jsonRes({ error: "Corrupted cognitive-state.json." }, 500);
      }
      if (resource === "context") return jsonRes({ ...ok, ...legacyMemoryContext(index) }, 200, true);
      if (resource === "scenes") return { ...ok, ...listArchiveScenes(index) };
      const epoch = resolveEpochChildScenes(index, id);
      return epoch ? { ...ok, ...epoch } : jsonRes({ error: `Epoch "${id}" not found.` }, 404);
    }, description);
  }
  serveMemory("context", "Inspect legacy Common Ground and Soft Threads");
  serveMemory("scenes", "List L1 epochs and L0 scene pointers for verbatim cold-archive lookup");
  serveMemory("scene", "Read verbatim original turns for a cold-archive sceneId (RFC-0009 r_k=retrieve)");
  serveMemory("epoch", "Expand an L1 epochId into its child L0 scene pointers");

  host.router.serve(
    "/world/personal/memos",
    (ctx) => {
      const latestCfg = loadLatestConfig();

      if (ctx.method === "GET") {
        const explicitScope = ctx.query.get("scope")?.trim() || "";
        if (!explicitScope) {
          return jsonRes(
            { error: "Explicit non-empty scope query parameter is required." },
            400,
            true,
          );
        }
        const personaId = resolveScopedMemoPersona(latestCfg, ctx.query.get("persona"), "persona");
        if (personaId instanceof Response) return personaId;

        const limitRaw = ctx.query.get("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;
        if (limitRaw && (!Number.isInteger(limit) || (limit as number) <= 0)) {
          return jsonRes({ error: "limit must be a positive integer." }, 400, true);
        }
        const dbPath = path.resolve(
          latestCfg.personasDir,
          personaId,
          "personal-memo.sqlite",
        );
        try {
          const cached = personalMemoStores.get(personaId);
          const query = {
            kind: (ctx.query.get("kind")?.trim() || undefined) as any,
            status: (ctx.query.get("status")?.trim() || undefined) as any,
            tag: ctx.query.get("tag")?.trim() || undefined,
            query: ctx.query.get("q")?.trim() || undefined,
            scope: explicitScope,
            limit,
          };
          const snap =
            cached && cached.dbPath === dbPath
              ? cached.store.readConsistentSnapshot(query)
              : readPersonalMemoSnapshot(dbPath, query);
          return jsonRes(
            { ok: true, personaId, scope: explicitScope, ...snap },
            200,
            true,
          );
        } catch (err) {
          return jsonRes(
            { error: err instanceof Error ? err.message : "Invalid query." },
            400,
            true,
          );
        }
      }

      if (ctx.method !== "POST") {
        return jsonRes({ error: "GET or POST required." }, 405, true);
      }
      if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
        return jsonRes({ error: "JSON object body required." }, 400, true);
      }
      const body = ctx.body as Record<string, unknown>;
      const explicitScope = typeof body.scope === "string" ? body.scope.trim() : "";
      if (!explicitScope) {
        return jsonRes({ error: "Explicit non-empty scope string is required." }, 400, true);
      }
      const personaId = resolveScopedMemoPersona(latestCfg, body.personaId, "personaId");
      if (personaId instanceof Response) return personaId;

      try {
        const store = getOrCreatePersonalMemoStore(personaId, latestCfg);
        const item = store.addItem({
          kind: body.kind as any,
          title: body.title as string,
          content: body.content as string | undefined,
          tags: body.tags as string[] | undefined,
          priority: body.priority as any,
          dueAtMs: body.dueAtMs as number | null | undefined,
          scope: explicitScope,
        });
        return jsonRes({ ok: true, personaId, item }, 200, true);
      } catch (err) {
        return jsonRes(
          { error: err instanceof Error ? err.message : "Invalid memo payload." },
          400,
          true,
        );
      }
    },
    "Scoped personal todos, memos, and bookmarks (strict explicit scope required)",
  );

  host.router.serve(
    "/world/personal/memos/:id/action",
    (ctx) => {
      if (ctx.method !== "POST") {
        return jsonRes({ error: "POST required." }, 405, true);
      }
      if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
        return jsonRes({ error: "JSON object body required." }, 400, true);
      }
      const latestCfg = loadLatestConfig();
      const body = ctx.body as Record<string, unknown>;
      const explicitScope = typeof body.scope === "string" ? body.scope.trim() : "";
      if (!explicitScope) {
        return jsonRes(
          { error: "Explicit non-empty scope string is required for memo mutations." },
          400,
          true,
        );
      }
      const personaId = resolveScopedMemoPersona(latestCfg, body.personaId, "personaId");
      if (personaId instanceof Response) return personaId;

      let memoId = "";
      try {
        memoId = decodeURIComponent(ctx.params.id || "").trim();
      } catch {
        return jsonRes({ error: "Malformed memo id encoding." }, 400, true);
      }
      const action = typeof body.action === "string" ? body.action.trim() : "";
      if (!memoId || !action) {
        return jsonRes({ error: "memo id and action are required." }, 400, true);
      }
      const store = getOrCreatePersonalMemoStore(personaId, latestCfg);
      try {
        if (action === "delete") {
          const deleted = store.deleteItem(memoId, explicitScope);
          if (!deleted) {
            return jsonRes({ error: `Memo "${memoId}" not found.` }, 404, true);
          }
          return jsonRes(
            { ok: true, personaId, id: memoId, deleted: true },
            200,
            true,
          );
        }
        let updated;
        if (action === "complete") {
          updated = store.completeItem(memoId, explicitScope);
        } else if (action === "reopen") {
          updated = store.reopenItem(memoId, explicitScope);
        } else if (action === "archive") {
          updated = store.archiveItem(memoId, explicitScope);
        } else if (action === "update") {
          updated = store.updateItem(
            memoId,
            {
              title: body.title as string | undefined,
              content: body.content as string | undefined,
              tags: body.tags as string[] | undefined,
              priority: body.priority as any,
              status: body.status as any,
              dueAtMs: body.dueAtMs as number | null | undefined,
            },
            explicitScope,
          );
        } else {
          return jsonRes(
            {
              error: `Invalid action '${action}'. Expected complete, reopen, archive, update, or delete.`,
            },
            400,
            true,
          );
        }
        if (!updated) {
          return jsonRes({ error: `Memo "${memoId}" not found.` }, 404, true);
        }
        return jsonRes({ ok: true, personaId, item: updated }, 200, true);
      } catch (err) {
        return jsonRes(
          { error: err instanceof Error ? err.message : "Memo action failed." },
          400,
          true,
        );
      }
    },
    "Mutate a personal memo/todo with mandatory scope binding (uniform 404 on missing/cross-scope)",
  );
}
