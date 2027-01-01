import path from "node:path";
import { coldArchive } from "@prism-shadow/ema-memory";
import {
  EmaPersonalMemoStore, personalMemoPath, readPersonalMemoSnapshot, type ListPersonalMemosQuery,
} from "@prism-shadow/ema-action/notebook.js";
import {
  legacyMemoryContext, listArchiveScenes, readArchiveIndex, readColdArchiveSceneVerbatim,
  resolveEpochChildScenes,
} from "@prism-shadow/ema-memory/archive/store.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { assertSafeId, SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { jsonRes } from "@prism-shadow/ema-world/world-http.js";
import { findPersonaId, listPersonaIds } from "@prism-shadow/ema-persona/store.js";

function resolveMemoryPersonaId(raw: string | null, cfg: EmaGlobalConfig): string | null {
  const id = raw?.trim();
  if (id) return findPersonaId(assertSafeId(id, "persona"), cfg.personasDir);
  const ids = listPersonaIds(cfg.personasDir);
  const pinned = Object.keys(cfg.activities?.personas ?? {}).find(id => ids.includes(id));
  return pinned ?? ids[0] ?? null;
}

// Memos need an explicit scope and cannot choose an arbitrary first persona.
function resolveScopedMemoPersona(
  cfg: EmaGlobalConfig, raw: unknown, field: "persona" | "personaId",
): string | Response {
  const persona = findPersonaId(raw, cfg.personasDir);
  if (persona) return persona;
  const id = typeof raw === "string" && raw.trim();
  if (!id) return jsonRes({ error: field + " is required." }, 400, true);
  if (!SAFE_SEGMENT_RE.test(id)) return jsonRes({ error: `Invalid ${field}: '${id}'` }, 400, true);
  return jsonRes({ error: `Persona "${id}" not found.` }, 404, true);
}

/** Archive browsing may follow a pinned persona; personal memos always need a scope. */
export function registerHubMemoryAndMemoRoutes(
  host: { router: SimpleEmaRouter },
  loadLatestConfig: () => EmaGlobalConfig,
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

    try {
      const item = EmaPersonalMemoStore.change(path.resolve(cfg.personasDir, personaId), body, id, action);
      if (item === true) return jsonRes({ ok: true, personaId, id, deleted: true }, 200, true);
      return item
        ? jsonRes({ ok: true, personaId, item }, 200, true)
        : jsonRes({ error: `Memo "${id}" not found.` }, 404, true);
    } catch (err) {
      const fallback = id ? "Memo action failed." : "Invalid memo payload.";
      return jsonRes({ error: err instanceof Error ? err.message : fallback }, 400, true);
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
        const snapshot = readPersonalMemoSnapshot(personalMemoPath(path.join(cfg.personasDir, personaId)), {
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
