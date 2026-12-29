/**
 * @penguinharness/use-ema - Hosted Hub Sticker Vault & Multi-Source Surf Routes
 *
 * Exposes:
 * - `/world/personal/stickers` (`GET`, `POST`, `DELETE`) for companion sticker collection & search
 * - `/world/surf/actions/browse` (`GET`, `POST`) for multi-source public surfing (Bilibili popular, V2EX, HN, Reddit, RSS)
 * - `/world/surf/actions/fetch-image` (`POST`) for SSRF-safe public image caching ready for `--image` posting
 */

import path from "node:path";
import {
  browseSurfFeed,
  type DiscoveryShelf,
  readDiscoveryShelf,
  publicReactions,
  EmaStickerStore,
  fetchSurfImageToCache,
  type EmaGlobalConfig,
  type SimpleEmaRouter,
  type SurfFeedSource,
} from "@prism-shadow/EverMemoryArchive";
import { assertSafeId } from "../shared.js";
import { affinity } from "../origin-taste.js";
import { currentOrigin } from "../services/origin-store.js";
import { listPersonaIds } from "../services/persona-store.js";
import { ReadingDesk } from "../services/reading.js";

function jsonRes(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function resolvePersonaId(
  rawPid: string | undefined,
  cfg: EmaGlobalConfig,
): { ok: true; personaId: string } | { ok: false; response: Response } {
  const validIds = new Set(listPersonaIds(cfg.personasDir));
  const candidate =
    rawPid?.trim() ||
    cfg.world.qqbot?.defaultPersona?.trim() ||
    (validIds.size === 1 ? [...validIds][0] : "");
  if (!candidate) {
    return { ok: false, response: jsonRes({ error: "personaId is required." }, 400) };
  }
  let safeId: string;
  try {
    safeId = assertSafeId(candidate, "persona id");
  } catch {
    return { ok: false, response: jsonRes({ error: `Invalid persona id "${candidate}".` }, 400) };
  }
  if (!validIds.has(safeId)) {
    return { ok: false, response: jsonRes({ error: `Persona "${safeId}" not found.` }, 404) };
  }
  return { ok: true, personaId: safeId };
}

export function registerHubStickerAndSurfRoutes(
  host: { router: SimpleEmaRouter },
  companion: { loadLatestConfig(): EmaGlobalConfig },
  shelf?: DiscoveryShelf,
) {
  const reading = new ReadingDesk(() => companion.loadLatestConfig(), shelf);
  const stores = new Map<string, { personaDir: string; store: EmaStickerStore }>();

  const getStore = (personaId: string, cfg: EmaGlobalConfig): EmaStickerStore => {
    const personaDir = path.resolve(cfg.personasDir, personaId);
    const cached = stores.get(personaId);
    if (cached && cached.personaDir === personaDir) return cached.store;
    if (cached) {
      try {
        cached.store.close();
      } catch {
        // Ignore close failure
      }
    }
    const store = new EmaStickerStore(personaDir);
    stores.set(personaId, { personaDir, store });
    return store;
  };

  host.router.serve(
    "/world/personal/reactions",
    (ctx) => {
      if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405);
      const cfg = companion.loadLatestConfig();
      const id = ctx.query.get("persona")?.trim();
      if (!id) return jsonRes({ error: "persona required." }, 400);
      const resolved = resolvePersonaId(id, cfg);
      if (!resolved.ok) return resolved.response;
      if (!cfg.activities?.personas[resolved.personaId]?.stickerDrawer)
        return jsonRes({ error: "Drawer disabled." }, 404);
      const q = (ctx.query.get("q") || "").slice(0, 64).trim().toLowerCase();
      const offset = Math.max(0, Math.floor(Number(ctx.query.get("offset")) || 0));
      const rows = publicReactions(cfg.world.dataDir).filter(r => r.name.toLowerCase().includes(q));
      const items = rows.slice(offset, offset + 12).map(r => ({ name: r.name, path: r.filePath, sha256: r.sha256 }));
      return { ok: true, source: "Microsoft Fluent Emoji (MIT)", personal: false, count: rows.length, items };
    },
    "Browse public reactions without importing them into a personal collection",
  );

  host.router.serve(
    "/world/personal/discoveries",
    (ctx) => {
      if (ctx.method !== "GET") return jsonRes({ error: "GET required." }, 405);
      const cfg = companion.loadLatestConfig();
      const id = ctx.query.get("persona")?.trim();
      if (!id) return jsonRes({ error: "persona required." }, 400);
      const resolved = resolvePersonaId(id, cfg);
      if (!resolved.ok) return resolved.response;
      const pin = cfg.activities?.personas[resolved.personaId];
      if (!pin?.publicShelf) return jsonRes({ error: "Shelf disabled." }, 404);
      const q = (ctx.query.get("q") || "").slice(0, 64).toLowerCase();
      const dir = path.join(cfg.personasDir, resolved.personaId);
      const origin = currentOrigin(dir);
      if (!origin || ctx.query.has("recent") || ctx.query.has("page"))
        return jsonRes({ error: "Unavailable." }, 404);
      const taste = origin.editions[0]?.taste;
      const items = readDiscoveryShelf(dir, pin).filter(c =>
        (!taste || affinity(c, taste) !== "pass") &&
        (!q || (c.source + " " + c.title + " " + c.excerpt).toLowerCase().includes(q)));
      return jsonRes({ ok: true, externalData: true, count: items.length, items: items.slice(0, 24) });
    },
    "Browse cached public headlines, not user messages or personal memories",
  );

  host.router.serve(
    "/world/personal/stickers",
    (ctx) => {
      const latestCfg = companion.loadLatestConfig();

      if (ctx.method === "GET") {
        const resolved = resolvePersonaId(ctx.query.get("persona") || undefined, latestCfg);
        if (!resolved.ok) return resolved.response;
        const limitRaw = ctx.query.get("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;
        if (limitRaw && (!Number.isInteger(limit) || (limit as number) <= 0)) {
          return jsonRes({ error: "limit must be a positive integer." }, 400);
        }
        const store = getStore(resolved.personaId, latestCfg);
        const stickers = store.list({
          query: ctx.query.get("q") || undefined,
          tag: ctx.query.get("tag") || undefined,
          limit,
        });
        return {
          ok: true,
          personaId: resolved.personaId,
          stickersDir: store.stickersDir,
          count: stickers.length,
          stickers: stickers.map((s) => ({
            id: s.id,
            path: s.filePath,
            mimeType: s.mimeType,
            tags: s.tags,
            note: s.note,
            source: s.source,
          })),
        };
      }

      if (ctx.method === "POST") {
        if (!ctx.body || typeof ctx.body !== "object" || Array.isArray(ctx.body)) {
          return jsonRes({ error: "JSON object body required." }, 400);
        }
        const body = ctx.body as Record<string, unknown>;
        const resolved = resolvePersonaId(
          typeof body.personaId === "string" ? body.personaId : undefined,
          latestCfg,
        );
        if (!resolved.ok) return resolved.response;
        const rawPath =
          typeof body.filePath === "string"
            ? body.filePath.trim()
            : typeof body.path === "string"
              ? body.path.trim()
              : "";
        if (!rawPath) {
          return jsonRes({ error: "filePath is required." }, 400);
        }
        const tags = Array.isArray(body.tags)
          ? body.tags.map((t) => String(t))
          : typeof body.tags === "string"
            ? [body.tags]
            : [];
        try {
          const store = getStore(resolved.personaId, latestCfg);
          const rec = store.save({
            filePath: rawPath,
            tags,
            note: typeof body.note === "string" ? body.note : undefined,
            source: typeof body.source === "string" ? body.source : undefined,
          });
          return {
            ok: true,
            personaId: resolved.personaId,
            sticker: {
              id: rec.id,
              path: rec.filePath,
              mimeType: rec.mimeType,
              tags: rec.tags,
              note: rec.note,
              source: rec.source,
            },
          };
        } catch (err) {
          return jsonRes(
            { error: err instanceof Error ? err.message : "Failed to save sticker." },
            400,
          );
        }
      }

      if (ctx.method === "DELETE") {
        const body =
          ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)
            ? (ctx.body as Record<string, unknown>)
            : {};
        const resolved = resolvePersonaId(
          ctx.query.get("persona") ||
            (typeof body.personaId === "string" ? body.personaId : undefined),
          latestCfg,
        );
        if (!resolved.ok) return resolved.response;
        const id = (ctx.query.get("id") || (typeof body.id === "string" ? body.id : "")).trim();
        if (!id) {
          return jsonRes({ error: "id is required." }, 400);
        }
        const store = getStore(resolved.personaId, latestCfg);
        const removed = store.remove(id);
        return { ok: true, personaId: resolved.personaId, id, removed };
      }

      return jsonRes({ error: "GET, POST, or DELETE required." }, 405);
    },
    "Manage companion sticker & meme vault (list, save/steal, remove)",
  );

  host.router.serve(
    "/world/surf/actions/browse",
    async (ctx) => {
      if (ctx.method !== "GET" && ctx.method !== "POST") {
        return jsonRes({ error: "GET or POST required." }, 405);
      }
      const body =
        ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)
          ? (ctx.body as Record<string, unknown>)
          : {};
      const rawSource =
        (typeof body.source === "string" ? body.source : ctx.query.get("source"))?.trim() ||
        "bilibili_popular";
      const validSources = new Set<SurfFeedSource>([
        "bilibili_popular",
        "v2ex",
        "hn",
        "reddit",
        "rss",
      ]);
      if (!validSources.has(rawSource as SurfFeedSource)) {
        return jsonRes(
          { error: `Invalid source "${rawSource}". Expected bilibili_popular | v2ex | hn | reddit | rss.` },
          400,
        );
      }
      const limitRaw =
        body.limit !== undefined ? Number(body.limit) : Number(ctx.query.get("limit") || 8);
      const subreddit =
        (typeof body.subreddit === "string" ? body.subreddit : ctx.query.get("subreddit"))?.trim() ||
        undefined;
      const rssUrl =
        (typeof body.rssUrl === "string" ? body.rssUrl : ctx.query.get("rssUrl"))?.trim() ||
        undefined;

      try {
        return await browseSurfFeed({
          source: rawSource as SurfFeedSource,
          limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 8,
          subreddit,
          rssUrl,
        });
      } catch (err) {
        return jsonRes(
          { error: err instanceof Error ? err.message : "Failed to browse surf feed." },
          502,
        );
      }
    },
    "Browse public hot/fun feeds (bilibili_popular, v2ex, hn, reddit, rss)",
  );

  host.router.serve(
    "/world/surf/actions/fetch-image",
    async (ctx) => {
      if (ctx.method !== "POST") {
        return jsonRes({ error: "POST required." }, 405);
      }
      const body =
        ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)
          ? (ctx.body as Record<string, unknown>)
          : {};
      const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
      if (!rawUrl) {
        return jsonRes({ error: "url is required." }, 400);
      }
      const latestCfg = companion.loadLatestConfig();
      const cacheDir = path.join(latestCfg.world.dataDir, "surf-cache");
      try {
        return await fetchSurfImageToCache(rawUrl, cacheDir);
      } catch (err) {
        return jsonRes(
          { error: err instanceof Error ? err.message : "Failed to cache image." },
          400,
        );
      }
    },
    "Cache a public HTTPS image (cover/meme) locally without sending it",
  );

  return {
    releaseActor: (persona: string, instance: string) => reading.releaseActor(persona, instance),
    // This capability is only on the private World channel, never on the public router.
    async ownerRequest(req: Request) {
      if (req.method !== "POST" || new URL(req.url).pathname !== "/world/personal/discoveries")
        return jsonRes({ error: "Not found." }, 404);
      const body = await req.json().catch(() => null);
      const result = body && typeof body === "object" && reading.request(body);
      return result ? jsonRes(result) : jsonRes({ error: "Reading unavailable." }, 404);
    },
    dispose: () => {
      reading.dispose();
      for (const entry of stores.values()) {
        try {
          entry.store.close();
        } catch {
          // Ignore close failure
        }
      }
      stores.clear();
    },
  };
}
