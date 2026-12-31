import path from "node:path";
import { coldArchive } from "@prism-shadow/ema-memory";
import {
  EmaPersonalMemoStore, readPersonalMemoSnapshot, type AddPersonalMemoInput,
  type ListPersonalMemosQuery, type PersonalMemoItem, type UpdatePersonalMemoInput,
} from "@prism-shadow/ema-action/notebook.js";
import {
  legacyMemoryContext, listArchiveScenes, readArchiveIndex, readColdArchiveSceneVerbatim,
  resolveEpochChildScenes,
} from "@prism-shadow/ema-memory/archive/store.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { assertSafeId } from "../shared.js";
import { listPersonaIds } from "../services/persona-store.js";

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
    (ids.length === 1 ? ids[0] : "");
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
  { loadLatestConfig }: { loadLatestConfig(): EmaGlobalConfig },
): void {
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
      try {
        // Verbatim lookup does not depend on a readable index.
        if (resource === "scene") {
          const scene = readColdArchiveSceneVerbatim(coldArchive(dir).archiveDbPath, id);
          return scene ? { ...ok, scene }
            : jsonRes({ error: `Scene "${id}" not found in cold archive.` }, 404);
        }
        const index = readArchiveIndex(dir);
        if (resource === "context") return jsonRes({ ...ok, ...legacyMemoryContext(index) }, 200, true);
        if (resource === "scenes") return { ...ok, ...listArchiveScenes(index) };
        const epoch = resolveEpochChildScenes(index, id);
        return epoch ? { ...ok, ...epoch } : jsonRes({ error: `Epoch "${id}" not found.` }, 404);
      } catch {
        return jsonRes({ error: "Cannot read the memory archive." }, 500, true);
      }
    }, description);
  }
  serveMemory("context", "Inspect legacy Common Ground and Soft Threads");
  serveMemory("scenes", "List L1 epochs and L0 scene pointers for verbatim cold-archive lookup");
  serveMemory("scene", "Read verbatim original turns for a cold-archive sceneId (RFC-0009 r_k=retrieve)");
  serveMemory("epoch", "Expand an L1 epochId into its child L0 scene pointers");

  function writeMemo(raw: unknown, encodedId?: string): Response {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return jsonRes({ error: "JSON object body required." }, 400, true);
    }
    const body = raw as Record<string, unknown>;
    const scope = typeof body.scope === "string" ? body.scope.trim() : "";
    if (!scope) {
      const error = encodedId === undefined ? "Explicit non-empty scope string is required."
        : "Explicit non-empty scope string is required for memo mutations.";
      return jsonRes({ error }, 400, true);
    }
    const cfg = loadLatestConfig();
    const personaId = resolveScopedMemoPersona(cfg, body.personaId, "personaId");
    if (personaId instanceof Response) return personaId;

    let id = "";
    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (encodedId !== undefined) {
      try {
        id = decodeURIComponent(encodedId).trim();
      } catch {
        return jsonRes({ error: "Malformed memo id encoding." }, 400, true);
      }
      if (!id || !action) return jsonRes({ error: "memo id and action are required." }, 400, true);
    }

    let store: EmaPersonalMemoStore | undefined;
    try {
      store = new EmaPersonalMemoStore(path.resolve(cfg.personasDir, personaId, "personal-memo.sqlite"));
      let item: PersonalMemoItem | null = null;
      if (!id) item = store.addItem(raw as AddPersonalMemoInput);
      else if (action === "update") item = store.updateItem(id, raw as UpdatePersonalMemoInput, scope);
      else if (action === "complete") item = store.completeItem(id, scope);
      else if (action === "reopen") item = store.reopenItem(id, scope);
      else if (action === "archive") item = store.archiveItem(id, scope);
      else if (action === "delete") {
        if (store.deleteItem(id, scope)) return jsonRes({ ok: true, personaId, id, deleted: true }, 200, true);
      } else {
        return jsonRes({
          error: `Invalid action '${action}'. Expected complete, reopen, archive, update, or delete.`,
        }, 400, true);
      }
      return item
        ? jsonRes({ ok: true, personaId, item }, 200, true)
        : jsonRes({ error: `Memo "${id}" not found.` }, 404, true);
    } catch (err) {
      const fallback = id ? "Memo action failed." : "Invalid memo payload.";
      return jsonRes({ error: err instanceof Error ? err.message : fallback }, 400, true);
    } finally {
      store?.dispose();
    }
  }

  host.router.serve(
    "/world/personal/memos",
    (ctx) => {
      if (ctx.method === "POST") return writeMemo(ctx.body);
      if (ctx.method !== "GET") return jsonRes({ error: "GET or POST required." }, 405, true);
      const scope = ctx.query.get("scope")?.trim();
      if (!scope) return jsonRes({ error: "Explicit non-empty scope query parameter is required." }, 400, true);
      const cfg = loadLatestConfig();
      const personaId = resolveScopedMemoPersona(cfg, ctx.query.get("persona"), "persona");
      if (personaId instanceof Response) return personaId;
      const raw = ctx.query.get("limit");
      const limit = raw ? Number(raw) : undefined;
      if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
        return jsonRes({ error: "limit must be a positive integer." }, 400, true);
      }
      try {
        const dbPath = path.resolve(cfg.personasDir, personaId, "personal-memo.sqlite");
        const snapshot = readPersonalMemoSnapshot(dbPath, {
          scope, limit,
          kind: ctx.query.get("kind")?.trim() || undefined,
          status: ctx.query.get("status")?.trim() || undefined,
          tag: ctx.query.get("tag")?.trim() || undefined,
          query: ctx.query.get("q")?.trim() || undefined,
        } as ListPersonalMemosQuery);
        return jsonRes({ ok: true, personaId, scope, ...snapshot }, 200, true);
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid query." }, 400, true);
      }
    },
    "Scoped personal todos, memos, and bookmarks (strict explicit scope required)",
  );

  host.router.serve(
    "/world/personal/memos/:id/action",
    (ctx) => ctx.method === "POST"
      ? writeMemo(ctx.body, ctx.params.id || "")
      : jsonRes({ error: "POST required." }, 405, true),
    "Mutate a personal memo/todo with mandatory scope binding (uniform 404 on missing/cross-scope)",
  );
}
