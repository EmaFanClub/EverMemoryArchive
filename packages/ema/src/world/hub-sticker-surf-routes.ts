import path from "node:path";
import {
  browseSurfFeed, readDiscoveryShelf, fetchSurfImageToCache, DiscoveryShelf, surfFeedSources,
} from "@prism-shadow/ema-world/reading/index.js";
import { publicReactions } from "@prism-shadow/ema-action/public-reactions.js";
import { EmaStickerStore, type StickerRecord } from "@prism-shadow/ema-action/sticker-store.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaRouteContext } from "@prism-shadow/ema-world/interfaces.js";
import type { SimpleEmaRouter } from "@prism-shadow/ema-world/router.js";
import { asRecord, SAFE_SEGMENT_RE } from "@prism-shadow/ema-core/config.js";
import { jsonRes } from "@prism-shadow/ema-world/world-http.js";
import { findPersonaId } from "@prism-shadow/ema-persona/store.js";
import { publishedInstance } from "@prism-shadow/ema-penguin/paths.js";

function error(message: string, status = 400) {
  return jsonRes({ error: message }, status, true);
}

function resolvePersonaId(raw: unknown, cfg: EmaGlobalConfig) {
  const persona = findPersonaId(raw, cfg.personasDir);
  if (persona) return persona;
  const id = typeof raw === "string" && raw.trim();
  if (!id) return error("personaId is required.");
  if (!SAFE_SEGMENT_RE.test(id)) return error(`Invalid persona id "${id}".`);
  return error(`Persona "${id}" not found.`, 404);
}

function sticker({ id, filePath, mimeType, tags, note, source }: StickerRecord) {
  return { id, path: filePath, mimeType, tags, note, source };
}

export function registerHubStickerAndSurfRoutes(
  host: { router: SimpleEmaRouter },
  loadLatestConfig: () => EmaGlobalConfig,
  shelf?: DiscoveryShelf,
) {
  function browse({ method, query }: EmaRouteContext) {
    if (method !== "GET") return error("GET required.", 405);
    const id = query.get("persona")?.trim();
    if (!id) return error("persona required.");
    const cfg = loadLatestConfig();
    const persona = resolvePersonaId(id, cfg);
    if (persona instanceof Response) return persona;
    const q = (query.get("q") ?? "").slice(0, 64).toLowerCase();
    const offset = Math.max(0, Math.floor(Number(query.get("offset")) || 0));
    return { cfg, persona, pin: cfg.activities?.personas[persona], q, offset };
  }

  host.router.serve(
    "/world/personal/reactions",
    (ctx) => {
      const page = browse(ctx);
      if (page instanceof Response) return page;
      const { cfg, pin, offset } = page;
      if (!pin?.stickerDrawer) return error("Drawer disabled.", 404);
      const q = page.q.trim();
      const rows = publicReactions(cfg.world.dataDir).filter(r => r.name.toLowerCase().includes(q));
      const items = rows.slice(offset, offset + 12).map(r => ({ name: r.name, path: r.filePath, sha256: r.sha256 }));
      return { ok: true, source: "Microsoft Fluent Emoji (MIT)", personal: false, count: rows.length, items };
    },
    "Browse public reactions without importing them into a personal collection",
  );

  host.router.serve(
    "/world/personal/discoveries",
    (ctx) => {
      const page = browse(ctx);
      if (page instanceof Response) return page;
      const { cfg, persona, pin, q, offset } = page;
      if (!pin?.publicShelf || !pin.scope?.trim()) return error("Shelf disabled.", 404);
      if ([...ctx.query.keys()].some(key => !["persona", "q", "offset"].includes(key)))
        return error("Unavailable.", 404);
      const items = readDiscoveryShelf(path.join(cfg.personasDir, persona), pin)
        .filter(c => !q || (c.source + " " + c.title + " " + c.excerpt).toLowerCase().includes(q));
      return jsonRes({ ok: true, externalData: true, count: items.length, items: items.slice(offset, offset + 24) }, 200, true);
    },
    "Browse cached public headlines, not user messages or personal memories",
  );

  host.router.serve("/world/personal/stickers", ({ method, query, body: raw }) => {
    const cfg = loadLatestConfig();
    if (method !== "GET" && method !== "POST" && method !== "DELETE")
      return error("GET, POST, or DELETE required.", 405);
    if (method === "POST" && (!raw || typeof raw !== "object" || Array.isArray(raw)))
      return error("JSON object body required.");
    const body = asRecord(raw);
    const personaId = resolvePersonaId(method === "POST" ? body.personaId
      : query.get("persona") || (method === "DELETE" && body.personaId), cfg);
    if (personaId instanceof Response) return personaId;
    try {
      using store = new EmaStickerStore(path.resolve(cfg.personasDir, personaId));
      if (method === "GET") {
        const limit = query.get("limit") ? Number(query.get("limit")) : undefined;
        if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0))
          return error("limit must be a positive integer.");
        const stickers = store.list({ query: query.get("q") || undefined, tag: query.get("tag") || undefined, limit });
        return { ok: true, personaId, stickersDir: store.stickersDir, count: stickers.length, stickers: stickers.map(sticker) };
      }
      if (method === "DELETE") {
        const id = (query.get("id") || (typeof body.id === "string" ? body.id : "")).trim();
        if (!id) return error("id is required.");
        return { ok: true, personaId, id, removed: store.remove(id) };
      }
      const file = typeof body.filePath === "string" ? body.filePath : body.path;
      if (typeof file !== "string" || !file.trim()) return error("filePath is required.");
      const saved = store.save({
        filePath: file.trim(),
        tags: Array.isArray(body.tags) ? body.tags.map(String) : typeof body.tags === "string" ? [body.tags] : [],
        note: typeof body.note === "string" ? body.note : undefined,
        source: typeof body.source === "string" ? body.source : undefined,
      });
      return { ok: true, personaId, sticker: sticker(saved) };
    } catch (err) {
      if (method !== "POST") throw err;
      return error(err instanceof Error ? err.message : "Failed to save sticker.");
    }
  }, "Manage companion sticker & meme vault (list, save/steal, remove)");

  host.router.serve("/world/surf/actions/browse", async ({ method, body: raw, query }) => {
    if (method !== "GET" && method !== "POST") return error("GET or POST required.", 405);
    const body = asRecord(raw);
    const option = (key: string) => {
      const field = body[key];
      return (typeof field === "string" ? field : query.get(key))?.trim() || undefined;
    };
    const name = option("source") ?? surfFeedSources[0];
    const source = surfFeedSources.find(id => id === name);
    if (!source) return error(`Invalid source "${name}". Expected ${surfFeedSources.join(" | ")}.`);
    const limit = Number(body.limit !== undefined ? body.limit : query.get("limit"));
    try {
      return await browseSurfFeed({
        source, limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
        subreddit: option("subreddit"), rssUrl: option("rssUrl"),
      });
    } catch (err) {
      return error(err instanceof Error ? err.message : "Failed to browse surf feed.", 502);
    }
  }, "Browse public hot/fun feeds (bilibili_popular, v2ex, hn, reddit, rss)");

  host.router.serve("/world/surf/actions/fetch-image", async ({ method, body }) => {
    if (method !== "POST") return error("POST required.", 405);
    const { url } = asRecord(body);
    if (typeof url !== "string" || !url.trim()) return error("url is required.");
    const cache = path.join(loadLatestConfig().world.dataDir, "surf-cache");
    try {
      return await fetchSurfImageToCache(url.trim(), cache);
    } catch (err) {
      return error(err instanceof Error ? err.message : "Failed to cache image.");
    }
  }, "Cache a public HTTPS image (cover/meme) locally without sending it");

  return readingDesk(loadLatestConfig, shelf);
}

// The host verifies the published identity. The World owns what can be read and when to record a page.
export function readingDesk(config: () => EmaGlobalConfig, shelf = new DiscoveryShelf()) {
  function resolve(persona: string, instance: string) {
    if (!SAFE_SEGMENT_RE.test(persona)) return;
    const cfg = config();
    const pin = cfg.activities?.personas[persona];
    if (pin?.publicShelf && pin.scope?.trim() && publishedInstance(cfg.personasDir, persona) === instance)
      return { dir: path.join(cfg.personasDir, persona), pin };
    return undefined;
  }
  const request = (input: Record<string, unknown>, now?: number) => shelf.request(input, resolve, now);
  return {
    request,
    releaseActor: (persona: string, instance: string) => shelf.release(JSON.stringify([persona, instance])),
    // This capability is only on the private World channel, never on the public router.
    async ownerRequest(req: Request) {
      if (req.method !== "POST" || new URL(req.url).pathname !== "/world/personal/discoveries")
        return error("Not found.", 404);
      const body = await req.json().catch(() => null);
      const result = body && typeof body === "object" && request(body);
      return result ? jsonRes(result, 200, true) : error("Reading unavailable.", 404);
    },
    dispose: () => shelf.dispose(),
  };
}
