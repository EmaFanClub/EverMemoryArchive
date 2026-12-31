import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { parse as parseToml } from "smol-toml";
import { EmaPersonalMemoStore, readPersonalMemoSnapshot } from "@prism-shadow/ema-action/notebook.js";
import {
  coldArchive, type ColdArchiveEntry, type EpochMemoryIndexItem, type MemoryItem,
  type SceneMemoryIndexItem,
} from "@prism-shadow/ema-memory";
import {
  exportFullActivityBackup, restoreFullActivityBackup,
} from "@prism-shadow/ema-actor/activities/store-backup.js";
import { generatePenguinSystemConfigYaml } from "@prism-shadow/ema-persona";
import {
  loadOrCreateCognitiveState, readArchiveSnapshot, saveCognitiveState, type CompanionCognitiveState,
} from "@prism-shadow/ema-persona/state.js";
import { syncCompanionAgentState } from "@prism-shadow/ema-persona/sync.js";
import type { DreamJournalEntry, OpenLoopRecord } from "@prism-shadow/ema-actor/activities/types.js";
import {
  assertSafeId,
  getAgentStateDir,
  getErrorCode,
  toAgentId,
  warnNonFatal,
  type WorkbenchResponse,
} from "../shared.js";
import { syncCompanionWorldSkill } from "../services/persona-sync.js";
import type { ArchiveRouteContext } from "./archive-backup.js";

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === "object" && !Array.isArray(val));
}

const MAX_ARCHIVE_SCENES = 500;

// Export and restore must agree on which v1 indices can round-trip. Older
// snapshots may omit either level, but a damaged one must not turn into [].
function indexRows<K extends "sceneId" | "epochId">(raw: unknown, key: K) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new TypeError("Invalid memory index");
  if (raw.length > (key === "sceneId" ? 2000 : 200)) throw new RangeError("Memory index exceeds cap");
  const seen = new Set<string>();
  for (const row of raw) {
    if (!isPlainRecord(row) || typeof row.summary !== "string") throw new TypeError("Invalid index entry");
    const id = row[key];
    if (typeof id !== "string" || !id.trim() || seen.has(id.trim())) throw new TypeError("Invalid index ID");
    seen.add(id.trim());
  }
  return raw as Array<Record<K | "summary", string> & Record<string, unknown>>;
}

// Legacy v1 snapshots may have no archive or omit archivedAt. Do not silently
// discard malformed rows or let a second scene overwrite an earlier one.
type RestoreScene = Omit<ColdArchiveEntry, "archivedAt"> & { archivedAt?: string };

function portableScenes(raw: unknown): RestoreScene[] | undefined {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_ARCHIVE_SCENES) return;
  const scenes = new Set<string>(), archives = new Set<string>();
  const records: RestoreScene[] = [];
  for (const entry of raw) {
    if (!isPlainRecord(entry)) return;
    const archiveId = typeof entry.archiveId === "string" ? entry.archiveId.trim() : "";
    const sceneId = typeof entry.sceneId === "string" ? entry.sceneId.trim() : "";
    if (!archiveId || !sceneId || archives.has(archiveId) || scenes.has(sceneId)) return;
    if (!Array.isArray(entry.items) || !entry.items.every(item =>
      isPlainRecord(item) && typeof item.turnId === "string" && item.turnId.length > 0 &&
      Number.isSafeInteger(item.turnIndexInScene) && typeof item.inputText === "string"
    )) return;
    archives.add(archiveId);
    scenes.add(sceneId);
    records.push({
      archiveId, sceneId,
      title: typeof entry.title === "string" ? entry.title : sceneId,
      setting: typeof entry.setting === "string" ? entry.setting : "",
      ...(typeof entry.archivedAt === "string" ? { archivedAt: entry.archivedAt } : {}),
      items: entry.items as MemoryItem[],
    });
  }
  return records;
}

function readRegularFileBoundedNoFollow(
  trustedRoot: string,
  relSegments: string[],
  maxBytes: number,
): { ok: true; text: string; bytes: number } | { ok: false; reason: string } {
  if (!fs.existsSync(trustedRoot)) return { ok: false, reason: "root_missing" };
  let rootReal: string;
  try {
    rootReal = fs.realpathSync(trustedRoot);
  } catch {
    return { ok: false, reason: "root_unresolvable" };
  }
  const targetPath = path.resolve(rootReal, ...relSegments);
  if (targetPath !== rootReal && !targetPath.startsWith(`${rootReal}${path.sep}`)) {
    return { ok: false, reason: "outside_trusted_root" };
  }
  let cursor = rootReal;
  for (let i = 0; i < relSegments.length - 1; i++) {
    cursor = path.join(cursor, relSegments[i]);
    try {
      const st = fs.lstatSync(cursor);
      if (!st.isDirectory() || st.isSymbolicLink()) {
        return { ok: false, reason: "ancestor_not_real_dir" };
      }
    } catch {
      return { ok: false, reason: "missing" };
    }
  }
  let fd: number | null = null;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    fd = fs.openSync(targetPath, flags);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false, reason: "not_regular_file" };
    if (st.size > maxBytes) return { ok: false, reason: "exceeds_byte_limit" };
    const buf = Buffer.alloc(st.size);
    const n = fs.readSync(fd, buf, 0, st.size, 0);
    return { ok: true, text: buf.subarray(0, n).toString("utf-8"), bytes: n };
  } catch (err: unknown) {
    if (getErrorCode(err) === "ENOENT") return { ok: false, reason: "missing" };
    if (getErrorCode(err) === "ELOOP") return { ok: false, reason: "symlink_rejected" };
    return { ok: false, reason: "read_failed" };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (err) {
        warnNonFatal("routes:backup-snapshot", err);
      }
    }
  }
}

export async function handleBackupSnapshotRoute(
  ctx: ArchiveRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg } = ctx;

  // Portable Companion Snapshot Export (ArchiveView 1-Click Snapshot; excludes global config.toml)
  if (req.method === "GET" && routePath === "/persona/backup") {
    const rawId = (req.query?.id || req.query?.persona || "").trim();
    if (!rawId) {
      return { status: 400, body: { error: "id query parameter is required." } };
    }
    let safeId: string;
    try {
      safeId = assertSafeId(rawId, "persona id");
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : "Invalid persona id." },
      };
    }

    const personaDir = path.join(personasDir, safeId);
    let personaExists = false;
    try {
      const rootReal = fs.realpathSync(personasDir);
      const dirSt = fs.lstatSync(personaDir);
      if (dirSt.isDirectory() && !dirSt.isSymbolicLink()) {
        const dirReal = fs.realpathSync(personaDir);
        if (dirReal.startsWith(`${rootReal}${path.sep}`)) {
          personaExists =
            fs.existsSync(path.join(dirReal, "package.json")) ||
            fs.existsSync(path.join(dirReal, "persona.toml"));
        }
      }
    } catch {
      personaExists = false;
    }
    if (!personaExists) {
      return { status: 404, body: { error: `Persona "${safeId}" not found.` } };
    }

    const exportedAt = new Date().toISOString();
    const dateTag = exportedAt.slice(0, 10);
    const warnings: string[] = [];

    const tomlRes = readRegularFileBoundedNoFollow(personasDir, [safeId, "persona.toml"], 128 * 1024);
    const personaToml = tomlRes.ok ? tomlRes.text : "";
    if (!tomlRes.ok && tomlRes.reason !== "missing") {
      warnings.push(`persona.toml skipped (${tomlRes.reason})`);
    }

    // A light export reads the index only. In a full export the index and its
    // verbatim scenes must belong to the same SQLite read transaction.
    const includeColdArchive =
      req.query?.includeColdArchive === "1" || req.query?.includeColdArchive === "true";
    let state: CompanionCognitiveState | undefined;
    let coldArchive: RestoreScene[];
    try {
      const snapshot = readArchiveSnapshot(personaDir, {
        maxScenes: includeColdArchive ? MAX_ARCHIVE_SCENES : 0,
        maxBytes: 3 * 1024 * 1024,
        maxStateBytes: 2 * 1024 * 1024,
      });
      if (snapshot.truncated) throw new RangeError();
      const scenes = portableScenes(snapshot.records);
      if (!scenes || scenes.length !== snapshot.totalCount) throw new Error("Incomplete archive");
      coldArchive = scenes;
      state = snapshot.state;
      indexRows(state?.memoryIndex, "sceneId");
      indexRows(state?.l1MemoryIndex, "epochId");
    } catch (err) {
      const oversized = err instanceof RangeError;
      return {
        status: oversized ? 413 : 500,
        headers: { "cache-control": "no-store" },
        body: { error: oversized
          ? "Cognitive state or cold archive exceeds the portable snapshot limit."
          : "Cannot export a consistent cognitive state and cold archive." },
      };
    }
    // v1 is portable data, not a live session. Never copy session handles,
    // replay positions, or other unlisted state into a new persona.
    const cognitiveState = state ? {
      agentId: typeof state.agentId === "string" ? state.agentId : toAgentId(safeId),
      companionName: "companionName" in state && typeof state.companionName === "string"
        ? state.companionName
        : state.personality?.name || safeId,
      protagonistName: typeof state.protagonistName === "string" ? state.protagonistName : "",
      personality: state.personality ?? null,
      memoryIndex: state.memoryIndex ?? [],
      l1MemoryIndex: state.l1MemoryIndex ?? [],
      sessionTurnCursors: {},
      updatedAt: typeof state.updatedAt === "string" ? state.updatedAt : null,
    } : null;

    let activities: { openLoops: unknown[]; dreamJournal: unknown[] } = {
      openLoops: [],
      dreamJournal: [],
    };
    let openLoopsTruncated = false;
    let dreamJournalTruncated = false;
    try {
      const actDbPath = path.join(personaDir, "activities.sqlite");
      const actBackup = exportFullActivityBackup(actDbPath, {
        maxOpenLoops: 200,
        maxJournalEntries: 200,
      });
      if (actBackup.exists) {
        activities = {
          openLoops: actBackup.openLoops,
          dreamJournal: actBackup.dreamJournal,
        };
        openLoopsTruncated = actBackup.openLoopsTruncated;
        dreamJournalTruncated = actBackup.dreamJournalTruncated;
      }
    } catch {
      warnings.push("activities.sqlite backup failed");
    }

    let personalMemos: { items: unknown[]; summary: unknown } = {
      items: [],
      summary: { total: 0, openTodos: 0, doneTodos: 0, memos: 0, bookmarks: 0, overdueTodos: 0 },
    };
    const memoDbPath = path.join(personaDir, "personal-memo.sqlite");
    try {
      const memoSnap = readPersonalMemoSnapshot(memoDbPath, { limit: 200 });
      personalMemos = {
        items: memoSnap.items,
        summary: memoSnap.summary,
      };
    } catch {
      warnings.push("personal-memo.sqlite snapshot failed");
    }

    const userMemoryNotes: Array<{ file: string; content: string }> = [];
    let notesTruncated = false;
    const MAX_NOTES_COUNT = 100;
    const MAX_NOTE_BYTES = 64 * 1024;
    const MAX_NOTES_TOTAL_BYTES = 1024 * 1024;
    let notesBytesTotal = 0;
    const agentStateRoot = getAgentStateDir(safeId, globalCfg);
    const memDir = path.join(agentStateRoot, "memory", "user");
    if (fs.existsSync(memDir)) {
      try {
        const memDirSt = fs.lstatSync(memDir);
        if (memDirSt.isDirectory() && !memDirSt.isSymbolicLink()) {
          const allFiles = fs
            .readdirSync(memDir)
            .filter((f) => f.endsWith(".md"))
            .sort();
          if (allFiles.length > MAX_NOTES_COUNT) notesTruncated = true;
          for (const file of allFiles.slice(0, MAX_NOTES_COUNT)) {
            const noteRes = readRegularFileBoundedNoFollow(
              agentStateRoot,
              ["memory", "user", file],
              MAX_NOTE_BYTES,
            );
            if (!noteRes.ok) {
              if (noteRes.reason !== "missing") {
                warnings.push(`note '${file}' skipped (${noteRes.reason})`);
              }
              continue;
            }
            if (notesBytesTotal + noteRes.bytes > MAX_NOTES_TOTAL_BYTES) {
              notesTruncated = true;
              break;
            }
            notesBytesTotal += noteRes.bytes;
            userMemoryNotes.push({ file, content: noteRes.text });
          }
        }
      } catch {
        warnings.push("memory/user directory unreadable");
      }
    }

    const totalMemosCount = Number(
      (personalMemos.summary as { total?: number } | null)?.total ?? personalMemos.items.length,
    );
    const truncated = {
      openLoops: openLoopsTruncated,
      dreamJournal: dreamJournalTruncated,
      personalMemos: totalMemosCount > personalMemos.items.length,
      userMemoryNotes: notesTruncated,
      ...(includeColdArchive ? { coldArchive: false } : {}),
    };
    const corePayload = {
      schemaVersion: "ema-portable-snapshot/v1",
      excludesGlobalConfig: true,
      containsUserFreeText: true,
      exportedAt,
      personaId: safeId,
      personaToml,
      cognitiveState,
      activities,
      personalMemos,
      userMemoryNotes,
      ...(includeColdArchive ? { coldArchive } : {}),
    };
    const integritySha256 = crypto
      .createHash("sha256")
      .update(JSON.stringify(corePayload), "utf8")
      .digest("hex");

    return {
      status: 200,
      headers: {
        "cache-control": "no-store",
        "content-disposition": `attachment; filename="ema-snapshot-${safeId}-${dateTag}.json"`,
      },
      body: {
        ...corePayload,
        integrity: { algorithm: "sha256", sha256: integritySha256 },
        manifest: {
          partialSnapshot:
            !includeColdArchive ||
            truncated.openLoops ||
            truncated.dreamJournal ||
            truncated.personalMemos ||
            truncated.userMemoryNotes ||
            warnings.length > 0,
          coldArchiveIncluded: includeColdArchive,
          counts: {
            memoryIndexScenes: cognitiveState?.memoryIndex.length ?? 0,
            l1Epochs: cognitiveState?.l1MemoryIndex.length ?? 0,
            openLoops: activities.openLoops.length,
            dreamJournal: activities.dreamJournal.length,
            personalMemos: personalMemos.items.length,
            userMemoryNotes: userMemoryNotes.length,
            ...(includeColdArchive ? { coldArchiveScenes: coldArchive.length } : {}),
          },
          truncated,
          warnings,
        },
      },
    };
  }

  // Verified Companion Backup Restore (strictly creates a NEW persona ID; never overwrites live personas or global config)
  if (req.method === "POST" && routePath === "/persona/backup/restore") {
    const body = (req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {}) as {
      targetPersonaId?: unknown;
      backup?: unknown;
    };
    const rawTargetId = typeof body.targetPersonaId === "string" ? body.targetPersonaId.trim() : "";
    if (!rawTargetId) {
      return { status: 400, body: { error: "targetPersonaId is required." } };
    }
    let safeTargetId: string;
    try {
      safeTargetId = assertSafeId(rawTargetId, "targetPersonaId");
    } catch (err) {
      return {
        status: 400,
        body: { error: err instanceof Error ? err.message : "Invalid targetPersonaId." },
      };
    }

    const finalPersonaDir = path.join(personasDir, safeTargetId);
    const targetAgentId = toAgentId(safeTargetId);
    const targetAgentRoot = path.join(globalCfg.appDataDir, "agents", targetAgentId);

    if (fs.existsSync(finalPersonaDir) || fs.existsSync(targetAgentRoot)) {
      return {
        status: 409,
        body: {
          error: `Persona "${safeTargetId}" or its canonical agent "${targetAgentId}" already exists. Choose a new unused persona ID.`,
        },
      };
    }
    try {
      for (const existingEntry of fs.readdirSync(personasDir)) {
        if (existingEntry.startsWith(".")) continue;
        if (toAgentId(existingEntry) === targetAgentId) {
          return {
            status: 409,
            body: {
              error: `Canonical agent ID "${targetAgentId}" collides with existing persona "${existingEntry}".`,
            },
          };
        }
      }
    } catch (err) {
      warnNonFatal("routes:backup-snapshot", err);
    }

    if (!body.backup || typeof body.backup !== "object" || Array.isArray(body.backup)) {
      return { status: 400, body: { error: "backup object is required." } };
    }
    const backup = body.backup as Record<string, unknown>;
    if (backup.schemaVersion !== "ema-portable-snapshot/v1") {
      return {
        status: 400,
        body: { error: "Unsupported backup schemaVersion (expected 'ema-portable-snapshot/v1')." },
      };
    }

    const integ = backup.integrity as { algorithm?: unknown; sha256?: unknown } | null | undefined;
    if (
      !integ ||
      integ.algorithm !== "sha256" ||
      typeof integ.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(integ.sha256.trim())
    ) {
      return {
        status: 400,
        body: { error: "Valid integrity.sha256 checksum is required for backup restore." },
      };
    }
    {
      const coreForCheck: Record<string, unknown> = {
        schemaVersion: backup.schemaVersion,
        excludesGlobalConfig: backup.excludesGlobalConfig,
        containsUserFreeText: backup.containsUserFreeText,
        exportedAt: backup.exportedAt,
        personaId: backup.personaId,
        personaToml: backup.personaToml,
        cognitiveState: backup.cognitiveState,
        activities: backup.activities,
        personalMemos: backup.personalMemos,
        userMemoryNotes: backup.userMemoryNotes,
        ...(backup.coldArchive !== undefined ? { coldArchive: backup.coldArchive } : {}),
      };
      const expectedHash = crypto
        .createHash("sha256")
        .update(JSON.stringify(coreForCheck), "utf8")
        .digest("hex");
      const a = Buffer.from(integ.sha256.trim().toLowerCase(), "utf8");
      const b = Buffer.from(expectedHash, "utf8");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { status: 400, body: { error: "Backup integrity checksum mismatch." } };
      }
    }

    const personaToml = typeof backup.personaToml === "string" ? backup.personaToml : "";
    if (Buffer.byteLength(personaToml, "utf8") > 128 * 1024) {
      return { status: 400, body: { error: "personaToml exceeds 128 KiB cap." } };
    }
    let parsedToml: Record<string, unknown> = {};
    if (personaToml.trim()) {
      try {
        parsedToml = parseToml(personaToml) as Record<string, unknown>;
      } catch {
        return { status: 400, body: { error: "personaToml is not valid TOML." } };
      }
    }

    const srcState = backup.cognitiveState ?? {};
    if (!isPlainRecord(srcState)) {
      return { status: 400, body: { error: "cognitiveState must be an object or null." } };
    }
    let validatedMemoryIndex: SceneMemoryIndexItem[];
    let validatedL1Index: EpochMemoryIndexItem[];
    try {
      validatedMemoryIndex = indexRows(srcState.memoryIndex, "sceneId").map((sc, i) => ({
        sceneId: sc.sceneId.trim(),
        order: typeof sc.order === "number" ? sc.order : i + 1,
        chapter: typeof sc.chapter === "string" ? sc.chapter : "live_runtime",
        title: typeof sc.title === "string" ? sc.title : sc.sceneId.trim(),
        setting: typeof sc.setting === "string" ? sc.setting : "",
        summary: sc.summary,
        innerOSArc: typeof sc.innerOSArc === "string" ? sc.innerOSArc : "",
        keyFacts: Array.isArray(sc.keyFacts) ? sc.keyFacts.map(String) : [],
        ...(typeof sc.reflectionScore === "number" ? { reflectionScore: sc.reflectionScore } : {}),
        ...(typeof sc.archiveRef === "string" ? { archiveRef: sc.archiveRef } : {}),
        ...(typeof sc.scope === "string" ? { scope: sc.scope } : {}),
        ...(typeof sc.rolledUpIntoEpochId === "string" ? { rolledUpIntoEpochId: sc.rolledUpIntoEpochId } : {}),
      }));
      validatedL1Index = indexRows(srcState.l1MemoryIndex, "epochId") as unknown as EpochMemoryIndexItem[];
    } catch {
      return { status: 400, body: { error: "Expected at most 2000 distinct memory scenes and 200 distinct epochs." } };
    }

    const SAFE_NOTE_FILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.md$/;
    const rawNotes = Array.isArray(backup.userMemoryNotes) ? backup.userMemoryNotes : [];
    if (rawNotes.length > 100) {
      return { status: 400, body: { error: "userMemoryNotes exceeds 100-file cap." } };
    }
    const validatedNotes: Array<{ file: string; content: string }> = [];
    const seenNoteFiles = new Set<string>();
    let totalNoteBytes = 0;
    for (const n of rawNotes) {
      if (!n || typeof n !== "object") {
        return { status: 400, body: { error: "Invalid entry in userMemoryNotes." } };
      }
      const rec = n as { file?: unknown; content?: unknown };
      if (
        typeof rec.file !== "string" ||
        !SAFE_NOTE_FILE_RE.test(rec.file) ||
        seenNoteFiles.has(rec.file)
      ) {
        return {
          status: 400,
          body: { error: `Invalid or duplicate userMemoryNotes filename: ${String(rec.file)}` },
        };
      }
      if (typeof rec.content !== "string") {
        return { status: 400, body: { error: `Invalid content for note: ${rec.file}` } };
      }
      const bytes = Buffer.byteLength(rec.content, "utf8");
      if (bytes > 64 * 1024 || totalNoteBytes + bytes > 1024 * 1024) {
        return { status: 400, body: { error: "userMemoryNotes exceeds byte cap." } };
      }
      seenNoteFiles.add(rec.file);
      totalNoteBytes += bytes;
      validatedNotes.push({ file: rec.file, content: rec.content });
    }

    const records = portableScenes(backup.coldArchive);
    if (!records) {
      return { status: 400, body: { error: "Expected at most 500 valid, distinct coldArchive scenes." } };
    }
    const rawActivities =
      backup.activities && typeof backup.activities === "object"
        ? (backup.activities as { openLoops?: unknown; dreamJournal?: unknown })
        : {};
    const rawLoops = Array.isArray(rawActivities.openLoops) ? rawActivities.openLoops : [];
    const rawJournal = Array.isArray(rawActivities.dreamJournal) ? rawActivities.dreamJournal : [];
    if (rawLoops.length > 500 || rawJournal.length > 500) {
      return { status: 400, body: { error: "activities backup exceeds 500-item cap." } };
    }
    const rawMemosSection =
      backup.personalMemos && typeof backup.personalMemos === "object"
        ? (backup.personalMemos as { items?: unknown })
        : {};
    const rawMemos = Array.isArray(rawMemosSection.items) ? rawMemosSection.items : [];
    if (rawMemos.length > 500) {
      return { status: 400, body: { error: "personalMemos exceeds 500-item cap." } };
    }

    const tomlPersona = isPlainRecord(parsedToml.persona) ? parsedToml.persona : {};
    const tomlIdentity = isPlainRecord(parsedToml.identity) ? parsedToml.identity : {};
    const companionName = typeof srcState.companionName === "string" ? srcState.companionName : "";
    const displayName =
      String(
        tomlPersona.display_name || tomlPersona.name || tomlIdentity.name || companionName || safeTargetId,
      ).trim() || safeTargetId;
    const cogProtagonist = typeof srcState.protagonistName === "string" ? srcState.protagonistName : "";
    const protagonistName = String(cogProtagonist || tomlPersona.owner || "你").trim() || "你";

    const nonce = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
    const stagingDir = path.join(personasDir, `.restore-${nonce}`);
    const agentsParentDir = path.join(globalCfg.appDataDir, "agents");
    const stagingAgentRoot = path.join(agentsParentDir, `.restore-agent-${nonce}`);
    let publishedAgentRoot = false;
    let restoredOpenLoops = 0;
    let restoredDreamJournal = 0;
    let restoredMemos = 0;
    let restoredNotes = 0;

    try {
      fs.mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
      fs.mkdirSync(path.join(stagingAgentRoot, "agent_state", "memory", "user"), {
        recursive: true,
        mode: 0o700,
      });

      fs.writeFileSync(
        path.join(stagingDir, "package.json"),
        JSON.stringify(
          {
            name: safeTargetId,
            fullName: displayName,
            restoredFrom: typeof backup.personaId === "string" ? backup.personaId : undefined,
            restoredAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        { encoding: "utf-8", mode: 0o600 },
      );
      if (personaToml.trim()) {
        fs.writeFileSync(path.join(stagingDir, "persona.toml"), personaToml, {
          encoding: "utf-8",
          mode: 0o600,
        });
      }

      const archive = coldArchive(stagingDir);
      const initial = srcState.personality;
      const restoredState = loadOrCreateCognitiveState({
        ...archive,
        agentId: targetAgentId,
        companionName: displayName,
        protagonistName,
        initialPersonality: isPlainRecord(initial)
          ? initial as unknown as CompanionCognitiveState["personality"]
          : undefined,
      });
      restoredState.memoryIndex = validatedMemoryIndex;
      restoredState.l1MemoryIndex = validatedL1Index;
      // One transaction writes the state and every scene before staging is published.
      saveCognitiveState(archive, restoredState, records);

      if (rawLoops.length > 0 || rawJournal.length > 0) {
        const actRes = restoreFullActivityBackup(path.join(stagingDir, "activities.sqlite"), {
          openLoops: rawLoops as ReadonlyArray<Partial<OpenLoopRecord>>,
          dreamJournal: rawJournal as ReadonlyArray<Partial<DreamJournalEntry>>,
        });
        restoredOpenLoops = actRes.restoredOpenLoops;
        restoredDreamJournal = actRes.restoredDreamJournal;
      }

      if (rawMemos.length > 0) {
        const memoStore = new EmaPersonalMemoStore(path.join(stagingDir, "personal-memo.sqlite"));
        try {
          for (const item of rawMemos) {
            if (!item || typeof item !== "object") continue;
            const m = item as Record<string, unknown>;
            const title = typeof m.title === "string" ? m.title.trim() : "";
            const scope = typeof m.scope === "string" ? m.scope.trim() : "";
            const kind =
              m.kind === "todo" || m.kind === "memo" || m.kind === "bookmark" ? m.kind : "memo";
            if (!title || !scope) continue;
            const created = memoStore.addItem({
              kind,
              title,
              content: typeof m.content === "string" ? m.content : undefined,
              tags: Array.isArray(m.tags) ? m.tags.map(String) : undefined,
              priority:
                m.priority === "low" || m.priority === "normal" || m.priority === "high"
                  ? m.priority
                  : undefined,
              dueAtMs:
                typeof m.dueAtMs === "number" && Number.isFinite(m.dueAtMs) ? m.dueAtMs : undefined,
              scope,
            });
            if (m.status === "done") memoStore.completeItem(created.id, scope);
            else if (m.status === "archived") memoStore.archiveItem(created.id, scope);
            restoredMemos += 1;
          }
        } finally {
          memoStore.dispose();
        }
      }

      const sysCfgYaml = generatePenguinSystemConfigYaml({
        name: displayName,
        bio: `Restored EMA companion (${safeTargetId})`,
      });
      fs.writeFileSync(
        path.join(stagingAgentRoot, "agent_state", "system_config.yaml"),
        sysCfgYaml,
        { encoding: "utf-8", mode: 0o600 },
      );
      for (const note of validatedNotes) {
        const notePath = path.join(stagingAgentRoot, "agent_state", "memory", "user", note.file);
        const flags =
          fs.constants.O_WRONLY |
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          (fs.constants.O_NOFOLLOW ?? 0);
        let fd: number | null = null;
        try {
          fd = fs.openSync(notePath, flags, 0o600);
          fs.writeFileSync(fd, note.content, "utf-8");
          restoredNotes += 1;
        } finally {
          if (fd !== null) {
            try {
              fs.closeSync(fd);
            } catch (err) {
              warnNonFatal("routes:backup-snapshot", err);
            }
          }
        }
      }

      syncCompanionAgentState({
        personality: restoredState.personality,
        memoryIndex: restoredState.memoryIndex,
        l1MemoryIndex: restoredState.l1MemoryIndex,
        agentId: path.basename(stagingAgentRoot),
        protagonistName: restoredState.protagonistName,
        appDataDir: globalCfg.appDataDir,
        personaTomlPath: path.join(stagingDir, "persona.toml"),
        preserveProtocolBlocks: false,
      });
      syncCompanionWorldSkill(path.join(stagingAgentRoot, "agent_state"));

      if (fs.existsSync(finalPersonaDir) || fs.existsSync(targetAgentRoot)) {
        throw new Error(`CONFLICT:${safeTargetId}`);
      }
      fs.renameSync(stagingAgentRoot, targetAgentRoot);
      publishedAgentRoot = true;
      fs.renameSync(stagingDir, finalPersonaDir);

      return {
        status: 201,
        headers: { "cache-control": "no-store" },
        body: {
          ok: true,
          personaId: safeTargetId,
          agentId: targetAgentId,
          agentsMdSynced: true,
          restored: {
            memoryIndexScenes: restoredState.memoryIndex.length,
            l1Epochs: restoredState.l1MemoryIndex.length,
            coldArchiveScenes: records.length,
            openLoops: restoredOpenLoops,
            dreamJournal: restoredDreamJournal,
            personalMemos: restoredMemos,
            userMemoryNotes: restoredNotes,
          },
        },
      };
    } catch (err) {
      try {
        if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch (e) {
        warnNonFatal("routes:backup-snapshot", e);
      }
      try {
        if (fs.existsSync(stagingAgentRoot)) {
          fs.rmSync(stagingAgentRoot, { recursive: true, force: true });
        }
      } catch (e) {
        warnNonFatal("routes:backup-snapshot", e);
      }
      if (publishedAgentRoot) {
        try {
          if (fs.existsSync(targetAgentRoot)) {
            fs.rmSync(targetAgentRoot, { recursive: true, force: true });
          }
        } catch (e) {
          warnNonFatal("routes:backup-snapshot", e);
        }
      }
      const msg = err instanceof Error ? err.message : "Restore failed.";
      if (msg.startsWith("CONFLICT:")) {
        return {
          status: 409,
          body: {
            error: `Persona "${safeTargetId}" or canonical agent "${targetAgentId}" already exists.`,
          },
        };
      }
      return { status: 500, body: { error: "Failed to restore companion backup." } };
    }
  }

  return null;
}
