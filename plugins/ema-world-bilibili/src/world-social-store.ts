import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  createTemporalEnvelope, formatAgentRelativeTime, type EmaChannelItem, type EmaNode,
  type EmaTemporalContext,
} from "@prism-shadow/ema-world/channel.js";
import type { BilibiliChannel, BilibiliChannelKind } from "./types.js";

export interface BilibiliSocialStoreOptions {
  dbPath?: string;
  userDataDir?: string;
  ownerUid?: string;
  ownerName?: string;
  rooms: string[];
  videoTargets: string[];
  timezone: string;
}

/**
 * Owns SQLite persistence for seen Bilibili event IDs and RFC-0002 read-through
 * social primitives (Nodes, Channels, Items & threaded replies).
 */
export class BilibiliSocialStore {
  private readonly dbPath?: string;
  private readonly userDataDir?: string;
  private readonly ownerUid?: string;
  private readonly ownerName?: string;
  private readonly rooms: string[];
  private readonly videoTargets: string[];
  private readonly timezone: string;

  readonly seenIds: Set<string> = new Set();

  private db: DatabaseSync | null = null;
  private insertSeenStmt: StatementSync | null = null;
  private selectAllSeenStmt: StatementSync | null = null;

  private insertSocialNodeStmt: StatementSync | null = null;
  private selectSocialNodeStmt: StatementSync | null = null;
  private selectSocialNodeByHandleStmt: StatementSync | null = null;

  private insertSocialChannelStmt: StatementSync | null = null;
  private selectAllSocialChannelsStmt: StatementSync | null = null;

  private insertSocialItemStmt: StatementSync | null = null;
  private selectSocialItemStmt: StatementSync | null = null;
  private selectSocialItemsByChannelStmt: StatementSync | null = null;
  private selectSocialRepliesStmt: StatementSync | null = null;

  constructor(options: BilibiliSocialStoreOptions) {
    this.dbPath = options.dbPath;
    this.userDataDir = options.userDataDir;
    this.ownerUid = options.ownerUid;
    this.ownerName = options.ownerName;
    this.rooms = options.rooms;
    this.videoTargets = options.videoTargets;
    this.timezone = options.timezone;
    this.initSqlite();
    this.loadState();
    this.initSocialPrimitives();
  }

  initSqlite(): void {
    if (!this.dbPath) return;
    try {
      if (this.dbPath !== ":memory:") {
        const dir = path.dirname(this.dbPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      }
      this.db = new DatabaseSync(this.dbPath);
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS seen_bilibili_events (
          id TEXT PRIMARY KEY,
          type TEXT,
          part_id TEXT,
          timestamp INTEGER
        );
        CREATE TABLE IF NOT EXISTS bilibili_world_state (
          key TEXT PRIMARY KEY,
          value TEXT,
          updated_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS seen_social_nodes (
          id TEXT PRIMARY KEY,
          world TEXT NOT NULL,
          node_kind TEXT NOT NULL,
          name TEXT NOT NULL,
          handle TEXT,
          avatar_url TEXT,
          metadata_json TEXT,
          fetched_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS seen_social_channels (
          id TEXT PRIMARY KEY,
          world TEXT NOT NULL,
          channel_kind TEXT NOT NULL,
          owner_node_id TEXT,
          name TEXT NOT NULL,
          description TEXT,
          linked_channels_json TEXT,
          metadata_json TEXT,
          fetched_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS seen_social_items (
          id TEXT PRIMARY KEY,
          channel_id TEXT NOT NULL,
          author_node_id TEXT NOT NULL,
          name TEXT,
          content TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          fetched_at_ms INTEGER NOT NULL,
          parent_item_id TEXT,
          url TEXT,
          metadata_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_social_items_channel ON seen_social_items(channel_id, created_at_ms DESC);
      `);
      this.insertSeenStmt = this.db.prepare(
        "INSERT OR IGNORE INTO seen_bilibili_events (id, type, part_id, timestamp) VALUES (?, ?, ?, ?)",
      );
      this.selectAllSeenStmt = this.db.prepare("SELECT id FROM seen_bilibili_events");

      this.insertSocialNodeStmt = this.db.prepare(
        `INSERT INTO seen_social_nodes (id, world, node_kind, name, handle, avatar_url, metadata_json, fetched_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           handle=COALESCE(excluded.handle, seen_social_nodes.handle),
           avatar_url=COALESCE(excluded.avatar_url, seen_social_nodes.avatar_url),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_nodes.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`,
      );
      this.selectSocialNodeStmt = this.db.prepare("SELECT * FROM seen_social_nodes WHERE id = ?");
      this.selectSocialNodeByHandleStmt = this.db.prepare(
        "SELECT * FROM seen_social_nodes WHERE handle = ?",
      );

      this.insertSocialChannelStmt = this.db.prepare(
        `INSERT INTO seen_social_channels (id, world, channel_kind, owner_node_id, name, description, linked_channels_json, metadata_json, fetched_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           description=COALESCE(excluded.description, seen_social_channels.description),
           linked_channels_json=COALESCE(excluded.linked_channels_json, seen_social_channels.linked_channels_json),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_channels.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`,
      );
      this.selectAllSocialChannelsStmt = this.db.prepare("SELECT * FROM seen_social_channels");

      this.insertSocialItemStmt = this.db.prepare(
        `INSERT INTO seen_social_items (id, channel_id, author_node_id, name, content, created_at_iso, created_at_ms, fetched_at_ms, parent_item_id, url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           content=excluded.content,
           name=COALESCE(excluded.name, seen_social_items.name),
           parent_item_id=COALESCE(excluded.parent_item_id, seen_social_items.parent_item_id),
           url=COALESCE(excluded.url, seen_social_items.url),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_items.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`,
      );
      this.selectSocialItemStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE id = ?");
      this.selectSocialItemsByChannelStmt = this.db.prepare(
        "SELECT * FROM seen_social_items WHERE channel_id = ? ORDER BY created_at_ms DESC",
      );
      this.selectSocialRepliesStmt = this.db.prepare(
        "SELECT * FROM seen_social_items WHERE parent_item_id = ? ORDER BY created_at_ms ASC",
      );
    } catch (err) {
      console.error("[BilibiliWorld] Failed to initialize SQLite database:", err);
    }
  }

  loadState(): void {
    if (!this.db || !this.selectAllSeenStmt) return;
    try {
      const rows = this.selectAllSeenStmt.all() as Array<{ id: string }>;
      for (const row of rows) {
        if (row && typeof row.id === "string") {
          this.seenIds.add(row.id);
        }
      }
    } catch (err) {
      console.error("[BilibiliWorld] Failed to load state from SQLite:", err);
    }
  }

  saveState(id: string, type: string, partId: string): void {
    this.seenIds.add(id);
    while (this.seenIds.size > 50_000) {
      const oldest = this.seenIds.values().next().value;
      if (!oldest) break;
      this.seenIds.delete(oldest);
    }
    if (!this.db || !this.insertSeenStmt) return;
    try {
      this.insertSeenStmt.run(id, type, partId, Date.now());
    } catch (err) {
      console.error("[BilibiliWorld] Failed to save seen event to SQLite:", err);
    }
  }

  initSocialPrimitives(): void {
    const ownerUid = this.ownerUid || "default";
    const ownerNodeId = this.ownerUid
      ? `bilibili:person:${this.ownerUid}`
      : "bilibili:person:default";
    const spaceChannelId = `bilibili:space:${ownerUid}`;
    const dynamicChannelId = `bilibili:dynamic:${ownerUid}`;
    const feedChannelId = `bilibili:feed:${ownerUid}`;
    const liveRoomChannelIds = this.rooms.map((r) => `bilibili:live_room:${r}`);
    const videoChannelIds = this.videoTargets.map(
      (v) => `bilibili:video:${v.replace(/^(video|opus):/, "")}`,
    );

    const allChannelIds = [
      spaceChannelId,
      dynamicChannelId,
      feedChannelId,
      ...liveRoomChannelIds,
      ...videoChannelIds,
    ];

    const ownerName = this.ownerName
      ? this.ownerName
      : this.ownerUid
        ? `Bilibili Creator (${this.ownerUid})`
        : "Bilibili Companion";

    this.indexSocialNode({
      id: ownerNodeId,
      world: "bilibili",
      node_kind: "person",
      name: ownerName,
      handle: this.ownerUid || "default",
      channelIds: allChannelIds,
      metadata: {
        ownerUid: this.ownerUid,
      },
    });

    this.indexSocialChannel({
      id: spaceChannelId,
      world: "bilibili",
      channel_kind: "space",
      ownerNodeId,
      name: `${ownerName}的空间`,
      description: "Bilibili 个人主页与空间聚合频道",
      linkedChannelIds: [dynamicChannelId, ...liveRoomChannelIds],
      metadata: { ownerUid: this.ownerUid },
    });

    this.indexSocialChannel({
      id: dynamicChannelId,
      world: "bilibili",
      channel_kind: "dynamic",
      ownerNodeId,
      name: `${ownerName}的动态`,
      description: "Bilibili 动态发布与交互流",
      linkedChannelIds: [spaceChannelId, feedChannelId, ...liveRoomChannelIds],
      metadata: { ownerUid: this.ownerUid },
    });

    this.indexSocialChannel({
      id: feedChannelId,
      world: "bilibili",
      channel_kind: "feed",
      ownerNodeId,
      name: `${ownerName}的B站推荐流`,
      description: "通过真实 Playwright 浏览器浏览的 B 站首页推荐与关键词搜索信息流",
      linkedChannelIds: [spaceChannelId, dynamicChannelId],
      metadata: { ownerUid: this.ownerUid, userDataDir: this.userDataDir || null },
    });

    for (const room of this.rooms) {
      this.indexSocialChannel({
        id: `bilibili:live_room:${room}`,
        world: "bilibili",
        channel_kind: "live_room",
        ownerNodeId,
        name: `直播间 ${room}`,
        description: `Bilibili 直播间弹幕互动频道 (${room})`,
        linkedChannelIds: [spaceChannelId, dynamicChannelId],
        metadata: { roomId: room },
      });
    }

    for (const target of this.videoTargets) {
      const cleanBvid = target.replace(/^(video|opus):/, "");
      this.indexSocialChannel({
        id: `bilibili:video:${cleanBvid}`,
        world: "bilibili",
        channel_kind: "video",
        ownerNodeId,
        name: `视频 ${cleanBvid}`,
        description: `Bilibili 视频评论与互动频道 (${cleanBvid})`,
        linkedChannelIds: [spaceChannelId],
        metadata: { bvid: cleanBvid, targetId: target },
      });
    }
  }

  indexSocialNode(node: EmaNode): EmaNode {
    const fetchedAtMs = Date.now();
    if (this.db && this.insertSocialNodeStmt) {
      this.insertSocialNodeStmt.run(
        node.id,
        node.world,
        node.node_kind,
        node.name,
        node.handle ?? null,
        node.avatarUrl ?? null,
        node.metadata ? JSON.stringify(node.metadata) : null,
        fetchedAtMs,
      );
    }
    return node;
  }

  getSocialNode(id: string): EmaNode | null {
    if (this.db && this.selectSocialNodeStmt) {
      let row = this.selectSocialNodeStmt.get(id) as Record<string, unknown> | undefined;
      if (!row && !id.startsWith("bilibili:person:")) {
        row = this.selectSocialNodeStmt.get(`bilibili:person:${id}`) as
          Record<string, unknown> | undefined;
      }
      if (!row && this.selectSocialNodeByHandleStmt) {
        row = this.selectSocialNodeByHandleStmt.get(id) as Record<string, unknown> | undefined;
      }
      if (row) {
        const channelRows = this.selectAllSocialChannelsStmt?.all() as
          Array<Record<string, unknown>> | undefined;
        const channelIds = (channelRows || [])
          .filter((c) => c.owner_node_id === row!.id)
          .map((c) => String(c.id));

        return {
          id: String(row.id),
          world: String(row.world),
          node_kind: String(row.node_kind),
          name: String(row.name),
          handle: row.handle ? String(row.handle) : undefined,
          avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
          channelIds: channelIds.length > 0 ? channelIds : undefined,
          metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : undefined,
        };
      }
    }
    return null;
  }

  indexSocialChannel(channel: BilibiliChannel): BilibiliChannel {
    const fetchedAtMs = Date.now();
    if (this.db && this.insertSocialChannelStmt) {
      this.insertSocialChannelStmt.run(
        channel.id,
        channel.world,
        channel.channel_kind,
        channel.ownerNodeId ?? null,
        channel.name,
        channel.description ?? null,
        channel.linkedChannelIds ? JSON.stringify(channel.linkedChannelIds) : null,
        channel.metadata ? JSON.stringify(channel.metadata) : null,
        fetchedAtMs,
      );
    }
    return channel;
  }

  getSocialChannel(id: string): BilibiliChannel | null {
    const channels = this.listSocialChannels();
    let found = channels.find((c) => c.id === id);
    if (found) return found;

    const norm = id.toLowerCase();
    const cleanTarget = norm.replace(/^(bilibili:)?(live_room:|room:|video:|opus:)/, "");
    found = channels.find((c) => {
      const cIdLower = c.id.toLowerCase();
      if (cIdLower === norm) return true;
      if (norm === "dynamic" && c.channel_kind === "dynamic") return true;
      if (norm === "space" && c.channel_kind === "space") return true;
      if (
        (norm === "feed" || norm === "bilibili:feed" || norm === "bilibili:feed:default") &&
        c.channel_kind === "feed"
      )
        return true;
      if (
        (norm === "room" ||
          norm.startsWith("room:") ||
          norm.startsWith("live_room:") ||
          norm.startsWith("bilibili:live_room:")) &&
        c.channel_kind === "live_room" &&
        cIdLower.includes(cleanTarget)
      ) {
        return true;
      }
      if (
        (norm.startsWith("video:") ||
          norm.startsWith("opus:") ||
          norm.startsWith("bilibili:video:") ||
          norm.startsWith("bv")) &&
        c.channel_kind === "video" &&
        cIdLower.includes(cleanTarget)
      ) {
        return true;
      }
      return false;
    });
    return found || null;
  }

  listSocialChannels(): BilibiliChannel[] {
    if (this.db && this.selectAllSocialChannelsStmt) {
      const rows = this.selectAllSocialChannelsStmt.all() as Array<Record<string, unknown>>;
      if (rows && rows.length > 0) {
        return rows.map((row) => ({
          id: String(row.id),
          world: "bilibili" as const,
          channel_kind: String(row.channel_kind) as BilibiliChannelKind,
          ownerNodeId: row.owner_node_id ? String(row.owner_node_id) : undefined,
          name: String(row.name),
          description: row.description ? String(row.description) : undefined,
          linkedChannelIds: row.linked_channels_json
            ? JSON.parse(String(row.linked_channels_json))
            : undefined,
          metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : undefined,
        }));
      }
    }
    return [];
  }

  indexSocialItem(item: {
    id: string;
    channelId: string;
    authorNodeId: string;
    name?: string;
    content: string;
    createdAtIso?: string;
    createdAtMs?: number;
    fetchedAtMs?: number;
    parentItemId?: string;
    url?: string;
    metadata?: Record<string, unknown>;
  }): EmaChannelItem {
    const createdAtMs =
      item.createdAtMs ?? (item.createdAtIso ? new Date(item.createdAtIso).getTime() : Date.now());
    const createdAtIso = item.createdAtIso ?? new Date(createdAtMs).toISOString();
    const fetchedAtMs = item.fetchedAtMs ?? Date.now();

    if (this.db && this.insertSocialItemStmt) {
      this.insertSocialItemStmt.run(
        item.id,
        item.channelId,
        item.authorNodeId,
        item.name ?? null,
        item.content,
        createdAtIso,
        createdAtMs,
        fetchedAtMs,
        item.parentItemId ?? null,
        item.url ?? null,
        item.metadata ? JSON.stringify(item.metadata) : null,
      );
    }

    const resultItem: EmaChannelItem = {
      id: item.id,
      channelId: item.channelId,
      authorNodeId: item.authorNodeId,
      name: item.name,
      content: item.content,
      createdAtIso,
      createdAt: formatAgentRelativeTime(createdAtMs, fetchedAtMs),
      fetchedAtMs,
      fetchedAt: formatAgentRelativeTime(fetchedAtMs, fetchedAtMs),
      parentItemId: item.parentItemId,
      url: item.url,
      metadata: item.metadata,
    };
    return resultItem;
  }

  listSocialItems(channelId: string, referenceMs: number = Date.now()): EmaChannelItem[] {
    if (this.db && this.selectSocialItemsByChannelStmt) {
      const rows = this.selectSocialItemsByChannelStmt.all(channelId) as Array<
        Record<string, unknown>
      >;
      if (rows) {
        return rows.map((row) => this.mapRowToChannelItem(row, referenceMs));
      }
    }
    return [];
  }

  getSocialItem(id: string, referenceMs: number = Date.now()): EmaChannelItem | null {
    if (this.db && this.selectSocialItemStmt) {
      const row = this.selectSocialItemStmt.get(id) as Record<string, unknown> | undefined;
      if (row) {
        return this.mapRowToChannelItem(row, referenceMs);
      }
    }
    return null;
  }

  getSocialItemWithReplies(
    id: string,
    referenceMs: number = Date.now(),
  ):
    | ({
        context: EmaTemporalContext;
        item: EmaChannelItem;
        replies: EmaChannelItem[];
      } & EmaChannelItem)
    | null {
    const item = this.getSocialItem(id, referenceMs);
    if (!item) return null;

    let replies: EmaChannelItem[] = [];
    if (this.db && this.selectSocialRepliesStmt) {
      try {
        const rows = this.selectSocialRepliesStmt.all(id) as Array<Record<string, unknown>>;
        if (rows) {
          replies = rows.map((r) => this.mapRowToChannelItem(r, referenceMs));
        }
      } catch (err) {
        console.error("[BilibiliWorld] Failed to get replies for item:", err);
      }
    }

    const envelope = createTemporalEnvelope([item], referenceMs, this.timezone);
    return {
      ...item,
      context: envelope.context,
      item,
      replies,
    };
  }

  private mapRowToChannelItem(row: Record<string, unknown>, referenceMs: number): EmaChannelItem {
    const createdAtMs = Number(row.created_at_ms || Date.now());
    const fetchedAtMs = Number(row.fetched_at_ms || Date.now());
    const createdAtIso = String(row.created_at_iso || new Date(createdAtMs).toISOString());

    return {
      id: String(row.id),
      channelId: String(row.channel_id),
      authorNodeId: String(row.author_node_id),
      name: row.name ? String(row.name) : undefined,
      content: String(row.content),
      createdAtIso,
      createdAt: formatAgentRelativeTime(createdAtMs, referenceMs),
      fetchedAtMs,
      fetchedAt: formatAgentRelativeTime(fetchedAtMs, referenceMs),
      parentItemId: row.parent_item_id ? String(row.parent_item_id) : undefined,
      url: row.url ? String(row.url) : undefined,
      metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : undefined,
    };
  }

  getDb(): DatabaseSync | null {
    return this.db;
  }

  close(): void {
    if (this.db) {
      try {
        this.insertSeenStmt = null;
        this.selectAllSeenStmt = null;
        this.db.close();
      } catch (err) {
        console.error("[BilibiliWorld] Error closing SQLite database:", err);
      }
      this.db = null;
    }
  }
}
