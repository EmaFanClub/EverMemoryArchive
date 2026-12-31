/**
 * @penguinharness/ema-world-web - SQLite Persistence & RFC-0002 Social Index Store
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  formatAgentRelativeTime,
  type EmaChannelItem,
  type EmaNode,
} from "@prism-shadow/EverMemoryArchive/world-sdk";
import type {
  WebChannel,
  WebChannelKind,
  WebClientMetadata,
  WebSessionPart,
  WebWorldOptions,
} from "./types.js";

export class WebWorldStorage {
  private db: DatabaseSync | null = null;
  private insertSessionStmt: StatementSync | null = null;
  private insertEventStmt: StatementSync | null = null;
  private insertSocialNodeStmt: StatementSync | null = null;
  private selectSocialNodeStmt: StatementSync | null = null;
  private selectSocialNodeByHandleStmt: StatementSync | null = null;
  private selectSocialChannelsByOwnerStmt: StatementSync | null = null;
  private selectSocialChannelByIdStmt: StatementSync | null = null;
  private insertSocialChannelStmt: StatementSync | null = null;
  private selectAllSocialChannelsStmt: StatementSync | null = null;
  private insertSocialItemStmt: StatementSync | null = null;
  private selectSocialItemStmt: StatementSync | null = null;
  private selectSocialItemsByChannelStmt: StatementSync | null = null;
  private selectSocialRepliesStmt: StatementSync | null = null;

  constructor(dbPath: string) {
    if (!dbPath) return;
    try {
      if (dbPath !== ":memory:") {
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      }
      this.db = new DatabaseSync(dbPath);
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS web_sessions (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          client_metadata TEXT,
          created_at INTEGER NOT NULL,
          last_active_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS web_events (
          id TEXT PRIMARY KEY,
          seq_id INTEGER NOT NULL,
          part_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          direction TEXT NOT NULL,
          modality TEXT NOT NULL,
          payload TEXT NOT NULL,
          timestamp INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_web_events_part ON web_events(part_id, seq_id);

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

      this.insertSessionStmt = this.db.prepare(`
        INSERT OR REPLACE INTO web_sessions (
          id, session_id, name, type, client_metadata, created_at, last_active_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      this.insertEventStmt = this.db.prepare(`
        INSERT OR REPLACE INTO web_events (
          id, seq_id, part_id, session_id, direction, modality, payload, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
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
        "SELECT * FROM seen_social_items WHERE channel_id = ? ORDER BY created_at_ms ASC",
      );
      this.selectSocialRepliesStmt = this.db.prepare(
        "SELECT * FROM seen_social_items WHERE parent_item_id = ? ORDER BY created_at_ms ASC",
      );
      this.selectSocialChannelsByOwnerStmt = this.db.prepare(
        "SELECT id FROM seen_social_channels WHERE owner_node_id = ?",
      );
      this.selectSocialChannelByIdStmt = this.db.prepare(
        "SELECT * FROM seen_social_channels WHERE id = ? LIMIT 1",
      );
    } catch (err) {
      console.error("[WebWorld] Failed to initialize SQLite database:", err);
    }
  }

  hydrateIdentity(
    options: WebWorldOptions,
    current: { companionId: string; companionName: string; ownerName: string },
  ): { companionId: string; companionName: string; ownerName: string } {
    const next = { ...current };
    if (!this.db) return next;
    try {
      if (options.companionId) {
        this.db
          .prepare(
            "DELETE FROM seen_social_nodes WHERE world = 'web' AND node_kind = 'bot' AND id != ?",
          )
          .run(`web:bot:${options.companionId}`);
      }
      if (!options.companionId || !options.companionName) {
        const botRow = this.db
          .prepare(
            "SELECT id, name, handle FROM seen_social_nodes WHERE world = 'web' AND node_kind = 'bot' ORDER BY CASE WHEN handle = 'aoi_rei' THEN 1 ELSE 0 END ASC, fetched_at_ms DESC LIMIT 1",
          )
          .get() as { id?: string; name?: string; handle?: string } | undefined;
        if (botRow) {
          if (!options.companionId) {
            const derivedId =
              typeof botRow.id === "string" && botRow.id.startsWith("web:bot:")
                ? botRow.id.slice("web:bot:".length)
                : botRow.handle || "";
            if (derivedId) next.companionId = derivedId;
          }
          if (!options.companionName && botRow.name) {
            next.companionName = String(botRow.name);
          }
        }
      }
      if (!options.ownerName) {
        const ownerRow = this.db
          .prepare(
            "SELECT name FROM seen_social_nodes WHERE world = 'web' AND node_kind = 'person' ORDER BY CASE WHEN name = 'Rei' THEN 1 ELSE 0 END ASC, fetched_at_ms DESC LIMIT 1",
          )
          .get() as { name?: string } | undefined;
        if (ownerRow?.name) {
          next.ownerName = String(ownerRow.name);
        }
      }
    } catch {
      // ignore if table is empty or unavailable
    }
    return next;
  }

  loadPersistedSessions(limit = 500): WebSessionPart[] {
    if (!this.db) return [];
    const out: WebSessionPart[] = [];
    try {
      const stmt = this.db.prepare(
        "SELECT * FROM web_sessions ORDER BY last_active_at DESC LIMIT ?",
      );
      const rows = stmt.all(Math.max(1, limit)) as Array<{
        id: string;
        session_id: string;
        name: string;
        type: string;
        client_metadata: string | null;
        created_at: number;
        last_active_at: number;
      }>;
      for (const row of rows) {
        let meta: WebClientMetadata | undefined;
        if (row.client_metadata) {
          try {
            meta = JSON.parse(row.client_metadata) as WebClientMetadata;
          } catch {}
        }
        out.push({
          id: row.id,
          sessionId: row.session_id,
          name: row.name,
          type: (row.type as "session" | "room" | "channel") || "session",
          clientMetadata: meta,
          createdAt: row.created_at,
          lastActiveAt: row.last_active_at,
          activeConnections: 0,
        });
      }
    } catch (err) {
      console.error("[WebWorld] Failed to load sessions from SQLite:", err);
    }
    return out;
  }

  persistSession(part: WebSessionPart): void {
    if (!this.db || !this.insertSessionStmt) return;
    try {
      this.insertSessionStmt.run(
        part.id,
        part.sessionId,
        part.name,
        part.type,
        part.clientMetadata ? JSON.stringify(part.clientMetadata) : null,
        part.createdAt,
        part.lastActiveAt,
      );
    } catch (err) {
      console.error("[WebWorld] Failed to persist session to SQLite:", err);
    }
  }

  deleteSession(canonicalId: string): void {
    if (!this.db) return;
    try {
      this.db.prepare("DELETE FROM web_sessions WHERE id = ?").run(canonicalId);
    } catch {}
  }

  persistEvent(
    direction: "inbound" | "outbound",
    id: string,
    seqId: number,
    partId: string,
    sessionId: string,
    modality: string,
    payload: unknown,
    timestamp: number,
  ): void {
    if (!this.db || !this.insertEventStmt) return;
    try {
      this.insertEventStmt.run(
        id,
        seqId,
        partId,
        sessionId,
        direction,
        modality,
        JSON.stringify(payload),
        timestamp,
      );
    } catch (err) {
      console.error("[WebWorld] Failed to persist event to SQLite:", err);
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
    if (!this.db || !this.selectSocialNodeStmt) return null;
    let row = this.selectSocialNodeStmt.get(id) as Record<string, unknown> | undefined;
    if (!row && !id.startsWith("web:")) {
      row =
        (this.selectSocialNodeStmt.get(`web:person:${id}`) as
          | Record<string, unknown>
          | undefined) ??
        (this.selectSocialNodeStmt.get(`web:bot:${id}`) as Record<string, unknown> | undefined);
    }
    if (!row && this.selectSocialNodeByHandleStmt) {
      row = this.selectSocialNodeByHandleStmt.get(id) as Record<string, unknown> | undefined;
    }
    if (!row) return null;
    const channelRows = this.selectSocialChannelsByOwnerStmt?.all(String(row.id)) as
      | Array<{ id?: unknown }>
      | undefined;
    const channelIds = (channelRows || []).map((c) => String(c.id));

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

  indexSocialChannel(channel: WebChannel): WebChannel {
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

  getSocialChannelById(id: string): WebChannel | null {
    if (!this.db || !this.selectSocialChannelByIdStmt) return null;
    const row = this.selectSocialChannelByIdStmt.get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      world: "web" as const,
      channel_kind: String(row.channel_kind) as WebChannelKind,
      ownerNodeId: row.owner_node_id ? String(row.owner_node_id) : undefined,
      name: String(row.name),
      description: row.description ? String(row.description) : undefined,
      linkedChannelIds: row.linked_channels_json
        ? JSON.parse(String(row.linked_channels_json))
        : undefined,
      metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : undefined,
    };
  }

  loadMaxEventSeqByPart(): Map<string, number> {
    const out = new Map<string, number>();
    if (!this.db) return out;
    try {
      const rows = this.db
        .prepare("SELECT part_id, MAX(seq_id) AS max_seq FROM web_events GROUP BY part_id")
        .all() as Array<{ part_id?: string; max_seq?: number }>;
      for (const r of rows) {
        if (typeof r.part_id === "string" && typeof r.max_seq === "number" && r.max_seq > 0) {
          out.set(r.part_id, r.max_seq);
        }
      }
    } catch {
      // Ignore if table unavailable
    }
    return out;
  }

  listSocialChannels(): WebChannel[] {
    if (!this.db || !this.selectAllSocialChannelsStmt) return [];
    const rows = this.selectAllSocialChannelsStmt.all() as Array<Record<string, unknown>>;
    if (!rows || rows.length === 0) return [];
    return rows.map((row) => ({
      id: String(row.id),
      world: "web" as const,
      channel_kind: String(row.channel_kind) as WebChannelKind,
      ownerNodeId: row.owner_node_id ? String(row.owner_node_id) : undefined,
      name: String(row.name),
      description: row.description ? String(row.description) : undefined,
      linkedChannelIds: row.linked_channels_json
        ? JSON.parse(String(row.linked_channels_json))
        : undefined,
      metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : undefined,
    }));
  }

  insertSocialItem(item: {
    id: string;
    canonicalChannelId: string;
    authorNodeId: string;
    name?: string;
    content: string;
    createdAtIso: string;
    createdAtMs: number;
    fetchedAtMs: number;
    parentItemId?: string;
    url?: string;
    metadata?: Record<string, unknown>;
  }): void {
    if (!this.db || !this.insertSocialItemStmt) return;
    this.insertSocialItemStmt.run(
      item.id,
      item.canonicalChannelId,
      item.authorNodeId,
      item.name ?? null,
      item.content,
      item.createdAtIso,
      item.createdAtMs,
      item.fetchedAtMs,
      item.parentItemId ?? null,
      item.url ?? null,
      item.metadata ? JSON.stringify(item.metadata) : null,
    );
  }

  listSocialItems(canonicalChannelId: string, referenceMs: number): EmaChannelItem[] {
    if (!this.db || !this.selectSocialItemsByChannelStmt) return [];
    const rows = this.selectSocialItemsByChannelStmt.all(canonicalChannelId) as Array<
      Record<string, unknown>
    >;
    return rows ? rows.map((row) => this.mapRowToChannelItem(row, referenceMs)) : [];
  }

  getSocialItem(id: string, referenceMs: number): EmaChannelItem | null {
    if (!this.db || !this.selectSocialItemStmt) return null;
    const row = this.selectSocialItemStmt.get(id) as Record<string, unknown> | undefined;
    return row ? this.mapRowToChannelItem(row, referenceMs) : null;
  }

  getSocialReplies(id: string, referenceMs: number): EmaChannelItem[] {
    if (!this.db || !this.selectSocialRepliesStmt) return [];
    try {
      const rows = this.selectSocialRepliesStmt.all(id) as Array<Record<string, unknown>>;
      return rows ? rows.map((r) => this.mapRowToChannelItem(r, referenceMs)) : [];
    } catch (err) {
      console.error("[WebWorld] Failed to get replies for item:", err);
      return [];
    }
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

  dispose(): void {
    if (!this.db) return;
    try {
      this.insertSessionStmt = null;
      this.insertEventStmt = null;
      this.insertSocialNodeStmt = null;
      this.selectSocialNodeStmt = null;
      this.selectSocialNodeByHandleStmt = null;
      this.insertSocialChannelStmt = null;
      this.selectAllSocialChannelsStmt = null;
      this.insertSocialItemStmt = null;
      this.selectSocialItemStmt = null;
      this.selectSocialItemsByChannelStmt = null;
      this.selectSocialRepliesStmt = null;
      this.db.close();
    } catch (err) {
      console.error("[WebWorld] Error closing SQLite database:", err);
    }
    this.db = null;
  }
}
