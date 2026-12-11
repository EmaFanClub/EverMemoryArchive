import fs from "node:fs";
import path from "node:path";
import {
  readColdArchiveSceneVerbatim,
  readPersonalMemoSnapshot,
  resolveEpochChildScenes,
  type EmaGlobalConfig,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId, listPersonas } from "../module.js";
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
  const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
  if (rawPersona && rawPersona.trim()) {
    const safe = assertSafeId(rawPersona.trim(), "persona");
    return validIds.has(safe) ? safe : null;
  }
  const pinned = Object.keys(latestCfg.activities?.personas || {}).find((id) => validIds.has(id));
  if (pinned) return pinned;
  return [...validIds][0] || null;
}

function resolveScopedMemoPersona(
  rawPid: string,
  fieldName: string,
  validIds: Set<string>,
): { ok: true; personaId: string } | { ok: false; response: Response } {
  if (!rawPid) {
    return { ok: false, response: jsonRes({ error: `${fieldName} is required.` }, 400, true) };
  }
  let safeId: string;
  try {
    safeId = assertSafeId(rawPid, fieldName);
  } catch (err) {
    return {
      ok: false,
      response: jsonRes(
        { error: err instanceof Error ? err.message : `Invalid ${fieldName}.` },
        400,
        true,
      ),
    };
  }
  if (!validIds.has(safeId)) {
    return {
      ok: false,
      response: jsonRes({ error: `Persona "${safeId}" not found.` }, 404, true),
    };
  }
  return { ok: true, personaId: safeId };
}

/**
 * Registers cold-archive memory lookup routes (`/world/memory/*`) and scoped personal
 * memo/todo routes (`/world/personal/memos*`) on the shared `WorldHub`.
 */
export function registerHubMemoryAndMemoRoutes(
  hub: SharedWorldHub,
  companion: CompanionRuntime,
): void {
  const { loadLatestConfig, personalMemoStores, getOrCreatePersonalMemoStore } = companion;

  hub.router.serve(
    "/world/memory/context",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405);
      }
      const latestCfg = loadLatestConfig();
      let personaId: string | null;
      try {
        personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid persona." }, 400);
      }
      if (!personaId) {
        return jsonRes({ error: "Persona not found." }, 404);
      }
      const statePath = path.join(latestCfg.personasDir, personaId, "cognitive-state.json");
      let commonGround: { explored: any[]; openDimensions: string[] } = {
        explored: [],
        openDimensions: [],
      };
      let softThreads: any[] = [];
      if (fs.existsSync(statePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as {
            commonGround?: { explored?: any[]; openDimensions?: string[] };
            softThreads?: any[];
          };
          if (parsed.commonGround && typeof parsed.commonGround === "object") {
            commonGround = {
              explored: Array.isArray(parsed.commonGround.explored)
                ? parsed.commonGround.explored
                : [],
              openDimensions: Array.isArray(parsed.commonGround.openDimensions)
                ? parsed.commonGround.openDimensions
                : [],
            };
          }
          if (Array.isArray(parsed.softThreads)) {
            softThreads = parsed.softThreads;
          }
        } catch {
          // Ignore malformed JSON
        }
      }
      return jsonRes({ ok: true, personaId, commonGround, softThreads }, 200, true);
    },
    "Read-only on-demand lookup of companion Common Ground and Soft Threads",
  );

  hub.router.serve(
    "/world/memory/scenes",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405);
      }
      const latestCfg = loadLatestConfig();
      let personaId: string | null;
      try {
        personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid persona." }, 400);
      }
      if (!personaId) {
        return jsonRes({ error: "Persona not found." }, 404);
      }
      const statePath = path.join(latestCfg.personasDir, personaId, "cognitive-state.json");
      let state: { memoryIndex?: any[]; l1MemoryIndex?: any[] } = {
        memoryIndex: [],
        l1MemoryIndex: [],
      };
      if (fs.existsSync(statePath)) {
        try {
          state = JSON.parse(fs.readFileSync(statePath, "utf8")) as {
            memoryIndex?: any[];
            l1MemoryIndex?: any[];
          };
        } catch {
          return jsonRes({ error: "Corrupted cognitive-state.json." }, 500);
        }
      }
      return {
        ok: true,
        personaId,
        l1Epochs: state.l1MemoryIndex || [],
        scenes: (state.memoryIndex || []).map((s: any) => ({
          sceneId: s.sceneId,
          order: s.order,
          title: s.title,
          setting: s.setting,
          scope: s.scope,
          rolledUpIntoEpochId: s.rolledUpIntoEpochId,
        })),
      };
    },
    "List L1 epochs and L0 scene pointers for verbatim cold-archive lookup",
  );

  hub.router.serve(
    "/world/memory/scene",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405);
      }
      const latestCfg = loadLatestConfig();
      let personaId: string | null;
      try {
        personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid persona." }, 400);
      }
      if (!personaId) {
        return jsonRes({ error: "Persona not found." }, 404);
      }
      const sceneId = (
        ctx.query.get("sceneId") || ctx.path.replace(/^\/world\/memory\/scene\/?/, "")
      ).trim();
      if (!sceneId) {
        return jsonRes({ error: "sceneId is required." }, 400);
      }
      const archiveDbPath = path.join(latestCfg.personasDir, personaId, "cold-archive.sqlite");
      const scene = readColdArchiveSceneVerbatim(archiveDbPath, sceneId);
      if (!scene) {
        return jsonRes({ error: `Scene "${sceneId}" not found in cold archive.` }, 404);
      }
      return { ok: true, personaId, scene };
    },
    "Read verbatim original turns for a cold-archive sceneId (RFC-0009 r_k=retrieve)",
  );

  hub.router.serve(
    "/world/memory/epoch",
    (ctx) => {
      if (ctx.method !== "GET") {
        return jsonRes({ error: "GET required." }, 405);
      }
      const latestCfg = loadLatestConfig();
      let personaId: string | null;
      try {
        personaId = resolveMemoryPersonaId(ctx.query.get("persona"), latestCfg);
      } catch (err) {
        return jsonRes({ error: err instanceof Error ? err.message : "Invalid persona." }, 400);
      }
      if (!personaId) {
        return jsonRes({ error: "Persona not found." }, 404);
      }
      const epochId = (
        ctx.query.get("epochId") || ctx.path.replace(/^\/world\/memory\/epoch\/?/, "")
      ).trim();
      if (!epochId) {
        return jsonRes({ error: "epochId is required." }, 400);
      }
      const statePath = path.join(latestCfg.personasDir, personaId, "cognitive-state.json");
      if (!fs.existsSync(statePath)) {
        return jsonRes({ error: `Epoch "${epochId}" not found.` }, 404);
      }
      let state: any;
      try {
        state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      } catch {
        return jsonRes({ error: "Corrupted cognitive-state.json." }, 500);
      }
      const resolved = resolveEpochChildScenes(state, epochId);
      if (!resolved) {
        return jsonRes({ error: `Epoch "${epochId}" not found.` }, 404);
      }
      return { ok: true, personaId, epoch: resolved.epoch, childScenes: resolved.childScenes };
    },
    "Expand an L1 epochId into its child L0 scene pointers",
  );

  hub.router.serve(
    "/world/personal/memos",
    (ctx) => {
      const latestCfg = loadLatestConfig();
      const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));

      if (ctx.method === "GET") {
        const explicitScope = ctx.query.get("scope")?.trim() || "";
        if (!explicitScope) {
          return jsonRes(
            { error: "Explicit non-empty scope query parameter is required." },
            400,
            true,
          );
        }
        const rawPid =
          ctx.query.get("persona")?.trim() ||
          latestCfg.world.qqbot?.defaultPersona?.trim() ||
          (validIds.size === 1 ? [...validIds][0] : "");
        const resolved = resolveScopedMemoPersona(rawPid, "persona", validIds);
        if (!resolved.ok) return resolved.response;

        const limitRaw = ctx.query.get("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;
        if (limitRaw && (!Number.isInteger(limit) || (limit as number) <= 0)) {
          return jsonRes({ error: "limit must be a positive integer." }, 400, true);
        }
        const dbPath = path.resolve(
          latestCfg.personasDir,
          resolved.personaId,
          "personal-memo.sqlite",
        );
        try {
          const cached = personalMemoStores.get(resolved.personaId);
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
            { ok: true, personaId: resolved.personaId, scope: explicitScope, ...snap },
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
      const rawPid =
        (typeof body.personaId === "string" && body.personaId.trim()) ||
        latestCfg.world.qqbot?.defaultPersona?.trim() ||
        (validIds.size === 1 ? [...validIds][0] : "");
      const resolved = resolveScopedMemoPersona(rawPid, "personaId", validIds);
      if (!resolved.ok) return resolved.response;

      try {
        const store = getOrCreatePersonalMemoStore(resolved.personaId, latestCfg);
        const item = store.addItem({
          kind: body.kind as any,
          title: body.title as string,
          content: body.content as string | undefined,
          tags: body.tags as string[] | undefined,
          priority: body.priority as any,
          dueAtMs: body.dueAtMs as number | null | undefined,
          scope: explicitScope,
        });
        return jsonRes({ ok: true, personaId: resolved.personaId, item }, 200, true);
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

  hub.router.serve(
    "/world/personal/memos/:id/action",
    (ctx) => {
      if (ctx.method !== "POST") {
        return jsonRes({ error: "POST required." }, 405, true);
      }
      if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
        return jsonRes({ error: "JSON object body required." }, 400, true);
      }
      const latestCfg = loadLatestConfig();
      const validIds = new Set(listPersonas(latestCfg.personasDir).map((p) => p.id));
      const body = ctx.body as Record<string, unknown>;
      const explicitScope = typeof body.scope === "string" ? body.scope.trim() : "";
      if (!explicitScope) {
        return jsonRes(
          { error: "Explicit non-empty scope string is required for memo mutations." },
          400,
          true,
        );
      }
      const rawPid =
        (typeof body.personaId === "string" && body.personaId.trim()) ||
        latestCfg.world.qqbot?.defaultPersona?.trim() ||
        (validIds.size === 1 ? [...validIds][0] : "");
      const resolved = resolveScopedMemoPersona(rawPid, "personaId", validIds);
      if (!resolved.ok) return resolved.response;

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
      const store = getOrCreatePersonalMemoStore(resolved.personaId, latestCfg);
      try {
        if (action === "delete") {
          const deleted = store.deleteItem(memoId, explicitScope);
          if (!deleted) {
            return jsonRes({ error: `Memo "${memoId}" not found.` }, 404, true);
          }
          return jsonRes(
            { ok: true, personaId: resolved.personaId, id: memoId, deleted: true },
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
        return jsonRes({ ok: true, personaId: resolved.personaId, item: updated }, 200, true);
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
