import crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import {
  DEFAULT_D1_MAX_INDEX_BYTES,
  DEFAULT_D1_TARGET_INDEX_BYTES,
  EmaActivityStore,
  EmaPersonalMemoStore,
  appendColdArchiveRecord,
  exportFullActivityBackup,
  formatMemoryIndexMarkdown,
  generatePenguinSystemConfigYaml,
  loadOrCreateCognitiveState,
  measureMemoryIndexBytes,
  mutateCognitiveStateAtomic,
  readColdArchiveRecords,
  readColdArchiveRecordsBounded,
  readPersonalMemoSnapshot,
  restoreFullActivityBackup,
  saveCognitiveState,
  syncCompanionAgentState,
  type EmaGlobalConfig,
  type OpenLoopRecord,
} from "@prism-shadow/EverMemoryArchive";
import {
  assertSafeId,
  getAgentStateDir,
  getErrorCode,
  toAgentId,
  toErrorMessage,
  warnNonFatal,
  type UseEmaRuntimeOptions,
  type WorkbenchHost,
  type WorkbenchRequest,
  type WorkbenchResponse,
} from "../shared.js";
import { getPersona, listPersonas, resolveTargetPersonaId } from "../services/persona-store.js";
import { getPersonaChatState } from "../services/chat-session.js";
import { readCompanionActivityStatusSnapshot } from "../services/world-dispatch.js";

export interface ArchiveRouteContext {
  req: WorkbenchRequest;
  routePath: string;
  personasDir: string;
  globalCfg: EmaGlobalConfig;
  host?: WorkbenchHost;
  runtime?: UseEmaRuntimeOptions;
}

export async function handleArchiveAndBackupRoute(
  ctx: ArchiveRouteContext,
): Promise<WorkbenchResponse | null> {
  const { req, routePath, personasDir, globalCfg, runtime } = ctx;

  // ArchiveView unified read-only inspection (Memory Index + Open Loops + Dream Journal + Personal Memos)
  if (req.method === "GET" && routePath === "/persona/archive") {
    const rawId = req.query?.id?.trim();
    if (!rawId) {
      return {
        status: 400,
        headers: { "cache-control": "no-store" },
        body: { error: "Missing required 'id' query parameter." },
      };
    }
    let safeId: string;
    try {
      safeId = assertSafeId(rawId, "persona id");
    } catch (err) {
      return {
        status: 400,
        headers: { "cache-control": "no-store" },
        body: { error: err instanceof Error ? err.message : "Invalid persona id." },
      };
    }
    const validIds = new Set(listPersonas(personasDir).map((p) => p.id));
    if (!validIds.has(safeId)) {
      return {
        status: 404,
        headers: { "cache-control": "no-store" },
        body: { error: `Persona "${safeId}" not found.` },
      };
    }

    const personaDir = path.join(personasDir, safeId);
    const statePath = path.join(personaDir, "cognitive-state.json");
    let memoryStatus: "ready" | "empty" | "read_error" = "empty";
    let memoryIndex: Array<{
      sceneId: string;
      order: number;
      chapter: string;
      title: string;
      setting: string;
      summary: string;
      innerOSArc: string;
      keyFacts: string[];
      archiveRef: string;
    }> = [];
    let l1MemoryIndex: unknown[] = [];
    let indexBytes = 0;
    let memoryUpdatedAt: string | null = null;
    if (fs.existsSync(statePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as {
          memoryIndex?: typeof memoryIndex;
          l1MemoryIndex?: unknown[];
          updatedAt?: string;
        };
        if (Array.isArray(parsed.memoryIndex)) {
          memoryIndex = parsed.memoryIndex;
        }
        if (Array.isArray(parsed.l1MemoryIndex)) {
          l1MemoryIndex = parsed.l1MemoryIndex;
        }
        memoryUpdatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : null;
        indexBytes = measureMemoryIndexBytes(memoryIndex as any, l1MemoryIndex as any);
        memoryStatus = "ready";
      } catch {
        memoryStatus = "read_error";
      }
    }

    let activitiesSection: {
      state: "ready" | "empty" | "read_error";
      openLoops: unknown[];
      dreamJournal: unknown[];
      status: unknown;
    } = { state: "empty", openLoops: [], dreamJournal: [], status: null };
    try {
      const actSnap = readCompanionActivityStatusSnapshot({
        personaId: safeId,
        personasDir,
        globalCfg,
      });
      if (actSnap) {
        activitiesSection = {
          state: "ready",
          openLoops: actSnap.openLoops,
          dreamJournal: actSnap.recentJournal,
          status: actSnap.status,
        };
      }
    } catch {
      activitiesSection = { state: "read_error", openLoops: [], dreamJournal: [], status: null };
    }

    const memoDbPath = path.join(personaDir, "personal-memo.sqlite");
    let memosSection: {
      state: "ready" | "empty" | "read_error";
      items: unknown[];
      summary: unknown;
    } = {
      state: "empty",
      items: [],
      summary: { total: 0, openTodos: 0, doneTodos: 0, memos: 0, bookmarks: 0, overdueTodos: 0 },
    };
    try {
      const memoSnap = readPersonalMemoSnapshot(memoDbPath, { limit: 100 });
      memosSection = {
        state: fs.existsSync(memoDbPath) ? "ready" : "empty",
        items: memoSnap.items,
        summary: memoSnap.summary,
      };
    } catch {
      memosSection = {
        state: "read_error",
        items: [],
        summary: null,
      };
    }

    return {
      status: 200,
      headers: { "cache-control": "no-store" },
      body: {
        ok: true,
        personaId: safeId,
        memory: {
          state: memoryStatus,
          updatedAt: memoryUpdatedAt,
          indexBytes,
          maxIndexBytes: DEFAULT_D1_MAX_INDEX_BYTES,
          targetIndexBytes: DEFAULT_D1_TARGET_INDEX_BYTES,
          overBudget: indexBytes > DEFAULT_D1_MAX_INDEX_BYTES,
          scenes: memoryIndex,
          l1Epochs: l1MemoryIndex,
        },
        activities: activitiesSection,
        personalMemos: memosSection,
      },
    };
  }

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

    const readRegularFileBoundedNoFollow = (
      trustedRoot: string,
      relSegments: string[],
      maxBytes: number,
    ): { ok: true; text: string; bytes: number } | { ok: false; reason: string } => {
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
      // Verify every ancestor directory under rootReal is not a symlink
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
    warnNonFatal("routes:archive-backup", err);
  }
        }
      }
    };

    // Validate persona existence directly under personasDir (without loading all avatars/personas).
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

    // 1. Read persona.toml (bounded, no-follow; NEVER reads config.toml / .vault.toml / API keys)
    const tomlRes = readRegularFileBoundedNoFollow(personasDir, [safeId, "persona.toml"], 128 * 1024);
    const personaToml = tomlRes.ok ? tomlRes.text : "";
    if (!tomlRes.ok && tomlRes.reason !== "missing") {
      warnings.push(`persona.toml skipped (${tomlRes.reason})`);
    }

    // 2. Read cognitive-state.json (bounded, no-follow, explicit field allowlist)
    let cognitiveState: Record<string, unknown> | null = null;
    const stateRes = readRegularFileBoundedNoFollow(
      personasDir,
      [safeId, "cognitive-state.json"],
      2 * 1024 * 1024,
    );
    if (stateRes.ok) {
      try {
        const parsed = JSON.parse(stateRes.text) as Record<string, unknown>;
        cognitiveState = {
          agentId: typeof parsed.agentId === "string" ? parsed.agentId : toAgentId(safeId),
          companionName: typeof parsed.companionName === "string" ? parsed.companionName : safeId,
          protagonistName: typeof parsed.protagonistName === "string" ? parsed.protagonistName : "",
          personality: parsed.personality ?? null,
          memoryIndex: Array.isArray(parsed.memoryIndex) ? parsed.memoryIndex : [],
          l1MemoryIndex: Array.isArray(parsed.l1MemoryIndex) ? parsed.l1MemoryIndex : [],
          sessionTurnCursors:
            parsed.sessionTurnCursors && typeof parsed.sessionTurnCursors === "object"
              ? parsed.sessionTurnCursors
              : {},
          updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
        };
      } catch {
        warnings.push("cognitive-state.json unreadable (invalid JSON)");
      }
    } else if (stateRes.reason !== "missing") {
      warnings.push(`cognitive-state.json skipped (${stateRes.reason})`);
    }

    // 3. Activities backup (ALL open_loops including followed_up/resolved/expired + dream_journal via read-only SQLite)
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

    // 4. Personal memos snapshot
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

    // 5. User memory notes (no-follow descriptor reads, 64 KiB/file, 1 MiB total cap, max 100 files)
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

    // 6. Optional read-only bounded cold-archive export (`includeColdArchive=1`) budgeted safely
    //    well under the 8 MiB restore body cap (3 MiB cold cap + <= 2 MiB cognitive/notes/memos).
    const includeColdArchive =
      req.query?.includeColdArchive === "1" || req.query?.includeColdArchive === "true";
    let coldArchive: unknown[] = [];
    let coldArchiveTruncated = false;
    if (includeColdArchive) {
      const archiveDbPath = path.join(personaDir, "cold-archive.sqlite");
      if (fs.existsSync(archiveDbPath)) {
        try {
          const bounded = readColdArchiveRecordsBounded(archiveDbPath, {
            maxScenes: 500,
            maxBytes: 3 * 1024 * 1024,
          });
          coldArchive = bounded.records;
          coldArchiveTruncated = bounded.truncated;
        } catch {
          warnings.push("cold-archive.sqlite export failed");
        }
      }
    }

    const totalMemosCount = Number((personalMemos.summary as { total?: number } | null)?.total ?? personalMemos.items.length);
    const truncated = {
      openLoops: openLoopsTruncated,
      dreamJournal: dreamJournalTruncated,
      personalMemos: totalMemosCount > personalMemos.items.length,
      userMemoryNotes: notesTruncated,
      ...(includeColdArchive ? { coldArchive: coldArchiveTruncated } : {}),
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
            coldArchiveTruncated ||
            warnings.length > 0,
          coldArchiveIncluded: includeColdArchive,
          counts: {
            memoryIndexScenes: Array.isArray(cognitiveState?.memoryIndex)
              ? cognitiveState.memoryIndex.length
              : 0,
            l1Epochs: Array.isArray(cognitiveState?.l1MemoryIndex)
              ? cognitiveState.l1MemoryIndex.length
              : 0,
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

    // P0 Guard: reserve BOTH persona ID AND canonical agentId (e.g. reject `sakana_kawaii` when `sakana-kawaii` exists!)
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
    warnNonFatal("routes:archive-backup", err);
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

    // Require SHA-256 integrity checksum on v1 backup restores (fail-closed on missing or mismatched digest)
    const integ = backup.integrity as { algorithm?: unknown; sha256?: unknown } | null | undefined;
    if (!integ || integ.algorithm !== "sha256" || typeof integ.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(integ.sha256.trim())) {
      return { status: 400, body: { error: "Valid integrity.sha256 checksum is required for backup restore." } };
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

    // Strict input bounds & nested schema validation BEFORE touching disk
    const personaToml = typeof backup.personaToml === "string" ? backup.personaToml : "";
    if (Buffer.byteLength(personaToml, "utf8") > 128 * 1024) {
      return { status: 400, body: { error: "personaToml exceeds 128 KiB cap." } };
    }
    let parsedToml: Record<string, any> = {};
    if (personaToml.trim()) {
      try {
        parsedToml = parseToml(personaToml) as Record<string, any>;
      } catch {
        return { status: 400, body: { error: "personaToml is not valid TOML." } };
      }
    }

    // Validate cognitiveState nested scenes/epochs strictly
    const validatedMemoryIndex: any[] = [];
    const validatedL1Index: any[] = [];
    if (backup.cognitiveState !== null && backup.cognitiveState !== undefined) {
      if (typeof backup.cognitiveState !== "object" || Array.isArray(backup.cognitiveState)) {
        return { status: 400, body: { error: "cognitiveState must be an object or null." } };
      }
      const srcState = backup.cognitiveState as Record<string, unknown>;
      if (srcState.memoryIndex !== undefined) {
        if (!Array.isArray(srcState.memoryIndex) || srcState.memoryIndex.length > 2000) {
          return { status: 400, body: { error: "cognitiveState.memoryIndex must be an array (<= 2000)." } };
        }
        const seenSceneIds = new Set<string>();
        for (const sc of srcState.memoryIndex) {
          if (
            !sc ||
            typeof sc !== "object" ||
            typeof (sc as any).sceneId !== "string" ||
            !(sc as any).sceneId.trim() ||
            typeof (sc as any).summary !== "string"
          ) {
            return { status: 400, body: { error: "Malformed scene entry in cognitiveState.memoryIndex." } };
          }
          const sid = (sc as any).sceneId.trim();
          if (seenSceneIds.has(sid)) {
            return { status: 400, body: { error: `Duplicate sceneId in memoryIndex: ${sid}` } };
          }
          seenSceneIds.add(sid);
          validatedMemoryIndex.push({
            sceneId: sid,
            order: typeof (sc as any).order === "number" ? (sc as any).order : validatedMemoryIndex.length + 1,
            chapter: typeof (sc as any).chapter === "string" ? (sc as any).chapter : "live_runtime",
            title: typeof (sc as any).title === "string" ? (sc as any).title : sid,
            setting: typeof (sc as any).setting === "string" ? (sc as any).setting : "",
            summary: (sc as any).summary,
            innerOSArc: typeof (sc as any).innerOSArc === "string" ? (sc as any).innerOSArc : "",
            keyFacts: Array.isArray((sc as any).keyFacts) ? (sc as any).keyFacts.map(String) : [],
            ...(typeof (sc as any).archiveRef === "string" ? { archiveRef: (sc as any).archiveRef } : {}),
            ...(typeof (sc as any).scope === "string" ? { scope: (sc as any).scope } : {}),
            ...(typeof (sc as any).rolledUpIntoEpochId === "string"
              ? { rolledUpIntoEpochId: (sc as any).rolledUpIntoEpochId }
              : {}),
          });
        }
      }
      if (srcState.l1MemoryIndex !== undefined) {
        if (!Array.isArray(srcState.l1MemoryIndex) || srcState.l1MemoryIndex.length > 200) {
          return { status: 400, body: { error: "cognitiveState.l1MemoryIndex must be an array (<= 200)." } };
        }
        for (const ep of srcState.l1MemoryIndex) {
          if (!ep || typeof ep !== "object" || typeof (ep as any).epochId !== "string" || typeof (ep as any).summary !== "string") {
            return { status: 400, body: { error: "Malformed epoch entry in cognitiveState.l1MemoryIndex." } };
          }
          validatedL1Index.push(ep);
        }
      }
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
      if (typeof rec.file !== "string" || !SAFE_NOTE_FILE_RE.test(rec.file) || seenNoteFiles.has(rec.file)) {
        return { status: 400, body: { error: `Invalid or duplicate userMemoryNotes filename: ${String(rec.file)}` } };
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

    const rawCold = Array.isArray(backup.coldArchive) ? backup.coldArchive : [];
    if (rawCold.length > 500) {
      return { status: 400, body: { error: "coldArchive exceeds 500-scene cap." } };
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

    const displayName =
      String(
        parsedToml?.persona?.display_name ||
          parsedToml?.persona?.name ||
          parsedToml?.identity?.name ||
          safeTargetId,
      ).trim() || safeTargetId;
    const protagonistName =
      String(
        (backup.cognitiveState as any)?.protagonistName ||
          parsedToml?.persona?.owner ||
          "你",
      ).trim() || "你";

    const nonce = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
    const stagingDir = path.join(personasDir, `.restore-${nonce}`);
    const agentsParentDir = path.join(globalCfg.appDataDir, "agents");
    const stagingAgentRoot = path.join(agentsParentDir, `.restore-agent-${nonce}`);
    let publishedAgentRoot = false;
    let restoredColdScenes = 0;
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

      // 1. Stage cognitive-state.json bound to the new target agentId
      const statePath = path.join(stagingDir, "cognitive-state.json");
      const restoredState = loadOrCreateCognitiveState({
        statePath,
        agentId: targetAgentId,
        companionName: displayName,
        protagonistName,
      });
      if (backup.cognitiveState && typeof backup.cognitiveState === "object") {
        const srcState = backup.cognitiveState as Record<string, unknown>;
        if (srcState.personality && typeof srcState.personality === "object") {
          restoredState.personality = srcState.personality as any;
        }
        restoredState.memoryIndex = validatedMemoryIndex;
        restoredState.l1MemoryIndex = validatedL1Index;
      }
      saveCognitiveState(statePath, restoredState);

      // 2. Stage cold-archive.sqlite if included
      if (rawCold.length > 0) {
        const archiveDbPath = path.join(stagingDir, "cold-archive.sqlite");
        for (const rec of rawCold) {
          if (!rec || typeof rec !== "object") continue;
          const obj = rec as Record<string, unknown>;
          const archiveId = typeof obj.archiveId === "string" ? obj.archiveId.trim() : "";
          const sceneId = typeof obj.sceneId === "string" ? obj.sceneId.trim() : "";
          const title = typeof obj.title === "string" ? obj.title.trim() : sceneId;
          const setting = typeof obj.setting === "string" ? obj.setting.trim() : "";
          const items = Array.isArray(obj.items) ? obj.items : [];
          if (!archiveId || !sceneId) continue;
          appendColdArchiveRecord(archiveDbPath, {
            archiveId,
            sceneId,
            title,
            setting,
            items: items as any,
          });
          restoredColdScenes += 1;
        }
      }

      // 3. Stage full activities.sqlite (preserving exact loop IDs, statuses, followUpCount, timestamps, and dreamJournal!)
      if (rawLoops.length > 0 || rawJournal.length > 0) {
        const actRes = restoreFullActivityBackup(path.join(stagingDir, "activities.sqlite"), {
          openLoops: rawLoops as any,
          dreamJournal: rawJournal as any,
        });
        restoredOpenLoops = actRes.restoredOpenLoops;
        restoredDreamJournal = actRes.restoredDreamJournal;
      }

      // 4. Stage personal memos into personal-memo.sqlite
      if (rawMemos.length > 0) {
        const memoStore = new EmaPersonalMemoStore(path.join(stagingDir, "personal-memo.sqlite"));
        try {
          for (const item of rawMemos) {
            if (!item || typeof item !== "object") continue;
            const m = item as Record<string, unknown>;
            const title = typeof m.title === "string" ? m.title.trim() : "";
            const scope = typeof m.scope === "string" ? m.scope.trim() : "";
            const kind = m.kind === "todo" || m.kind === "memo" || m.kind === "bookmark" ? m.kind : "memo";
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
              dueAtMs: typeof m.dueAtMs === "number" && Number.isFinite(m.dueAtMs) ? m.dueAtMs : undefined,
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

      // 5. Stage complete usable Penguin agent_state (system_config.yaml + AGENTS.md + user notes) BEFORE publishing persona!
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
    warnNonFatal("routes:archive-backup", err);
  }
          }
        }
      }

      // Stage AGENTS.md projection inside stagingAgentRoot using temp agentId folder name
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

      // 6. Publish agent root FIRST, then persona dir (rolling back only restore-owned dirs on conflict/error)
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
            coldArchiveScenes: restoredColdScenes,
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
      } catch (err) {
    warnNonFatal("routes:archive-backup", err);
  }
      try {
        if (fs.existsSync(stagingAgentRoot)) fs.rmSync(stagingAgentRoot, { recursive: true, force: true });
      } catch (err) {
    warnNonFatal("routes:archive-backup", err);
  }
      if (publishedAgentRoot) {
        try {
          if (fs.existsSync(targetAgentRoot)) fs.rmSync(targetAgentRoot, { recursive: true, force: true });
        } catch (err) {
    warnNonFatal("routes:archive-backup", err);
  }
      }
      const msg = err instanceof Error ? err.message : "Restore failed.";
      if (msg.startsWith("CONFLICT:")) {
        return {
          status: 409,
          body: { error: `Persona "${safeTargetId}" or canonical agent "${targetAgentId}" already exists.` },
        };
      }
      return { status: 500, body: { error: "Failed to restore companion backup." } };
    }
  }

  // ArchiveView serialized Memory Index correction or removal (cross-process locked CAS commit;
  // separates authoritative JSON commit from AGENTS.md projection sync).
  if (req.method === "POST" && routePath === "/persona/archive/memory-edit") {
    const body = (req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {}) as {
      id?: unknown;
      sceneId?: unknown;
      action?: unknown;
      title?: unknown;
      summary?: unknown;
      innerOSArc?: unknown;
      keyFacts?: unknown;
    };
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    const sceneId = typeof body.sceneId === "string" ? body.sceneId.trim() : "";
    const rawAction = typeof body.action === "string" ? body.action.trim() : "";
    const action =
      rawAction === "remove_from_index" || rawAction === "forget"
        ? "remove_from_index"
        : rawAction === "edit"
          ? "edit"
          : "";
    if (!rawId || !sceneId || !action) {
      return {
        status: 400,
        body: { error: "id, sceneId, and action ('edit' | 'remove_from_index') are required." },
      };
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
    const validIds = new Set(listPersonas(personasDir).map((p) => p.id));
    if (!validIds.has(safeId)) {
      return { status: 404, body: { error: `Persona "${safeId}" not found.` } };
    }

    // Strict JSON type checks BEFORE touching state file!
    if (action === "edit") {
      if (body.title !== undefined && typeof body.title !== "string") {
        return { status: 400, body: { error: "title must be a string." } };
      }
      if (body.summary !== undefined && typeof body.summary !== "string") {
        return { status: 400, body: { error: "summary must be a string." } };
      }
      if (body.innerOSArc !== undefined && typeof body.innerOSArc !== "string") {
        return { status: 400, body: { error: "innerOSArc must be a string." } };
      }
      if (
        body.keyFacts !== undefined &&
        (!Array.isArray(body.keyFacts) ||
          body.keyFacts.length > 20 ||
          body.keyFacts.some((f) => typeof f !== "string" || Array.from(f.trim()).length > 200))
      ) {
        return {
          status: 400,
          body: { error: "keyFacts must be an array of at most 20 strings (<= 200 chars each)." },
        };
      }
    }

    const personaDir = path.join(personasDir, safeId);
    const statePath = path.join(personaDir, "cognitive-state.json");
    if (!fs.existsSync(statePath)) {
      return { status: 404, body: { error: "No cognitive-state.json found for this persona." } };
    }

    try {
      const fallback = loadOrCreateCognitiveState({
        statePath,
        agentId: toAgentId(safeId),
        companionName: safeId,
      });

      const { state: committed, result: mutationOutcome } = mutateCognitiveStateAtomic<
        { status: "ok" } | { status: "not_found" } | { status: "invalid"; error: string }
      >(
        statePath,
        fallback,
        (latest) => {
          const idx = latest.memoryIndex.findIndex((m) => m.sceneId === sceneId);
          if (idx < 0) {
            return { nextState: latest, result: { status: "not_found" as const } };
          }
          const nextMemoryIndex = [...latest.memoryIndex];
          if (action === "remove_from_index") {
            nextMemoryIndex.splice(idx, 1);
            return {
              nextState: { ...latest, memoryIndex: nextMemoryIndex },
              result: { status: "ok" as const },
            };
          }
          const cur = nextMemoryIndex[idx];
          const nextTitle =
            typeof body.title === "string" ? body.title.trim() : cur.title;
          const nextSummary =
            typeof body.summary === "string" ? body.summary.trim() : cur.summary;
          const nextArc =
            typeof body.innerOSArc === "string" ? body.innerOSArc.trim() : cur.innerOSArc;
          if (!nextTitle || Array.from(nextTitle).length > 200) {
            return {
              nextState: latest,
              result: { status: "invalid" as const, error: "title must be 1..200 characters." },
            };
          }
          if (!nextSummary || Array.from(nextSummary).length > 1500) {
            return {
              nextState: latest,
              result: { status: "invalid" as const, error: "summary must be 1..1500 characters." },
            };
          }
          if (Array.from(nextArc).length > 300) {
            return {
              nextState: latest,
              result: { status: "invalid" as const, error: "innerOSArc must be <= 300 characters." },
            };
          }
          const nextKeyFacts =
            Array.isArray(body.keyFacts)
              ? (body.keyFacts as string[]).map((f) => f.trim()).filter(Boolean)
              : cur.keyFacts;

          // Always preserve original archiveRef so lossless cold-archive link is never broken.
          nextMemoryIndex[idx] = {
            ...cur,
            title: nextTitle,
            summary: nextSummary,
            innerOSArc: nextArc,
            keyFacts: nextKeyFacts,
            archiveRef: cur.archiveRef,
          };
          return {
            nextState: { ...latest, memoryIndex: nextMemoryIndex },
            result: { status: "ok" as const },
          };
        },
      );

      if (mutationOutcome.status === "not_found") {
        return { status: 404, body: { error: `Memory scene "${sceneId}" not found.` } };
      }
      if (mutationOutcome.status === "invalid") {
        return { status: 400, body: { error: mutationOutcome.error } };
      }

      // Separate authoritative JSON commit from AGENTS.md projection sync:
      // if projection sync fails, still report committed: true + agentsMdSynced: false!
      let agentsMdSynced = true;
      let syncError: string | undefined;
      try {
        syncCompanionAgentState({
          personality: committed.personality,
          memoryIndex: committed.memoryIndex,
          l1MemoryIndex: committed.l1MemoryIndex,
          agentId: toAgentId(safeId),
          protagonistName: committed.protagonistName,
          appDataDir: globalCfg.appDataDir,
          personaTomlPath: path.join(personaDir, "persona.toml"),
          preserveProtocolBlocks: true,
        });
      } catch {
        agentsMdSynced = false;
        syncError = "projection_sync_failed";
      }

      const indexBytes = measureMemoryIndexBytes(committed.memoryIndex, committed.l1MemoryIndex);
      return {
        status: 200,
        headers: { "cache-control": "no-store" },
        body: {
          ok: true,
          committed: true,
          agentsMdSynced,
          ...(syncError ? { syncError } : {}),
          personaId: safeId,
          action,
          scope: "active_memory_index_only",
          coldArchiveUntouched: true,
          sceneId,
          updatedAt: committed.updatedAt,
          indexBytes,
          overBudget: indexBytes > DEFAULT_D1_MAX_INDEX_BYTES,
          scenesCount: committed.memoryIndex.length,
        },
      };
    } catch {
      return {
        status: 500,
        body: { error: "Failed to commit memory archive edit." },
      };
    }
  }

  // ArchiveView Open-Loop resolution/dismissal
  if (req.method === "POST" && routePath === "/persona/archive/open-loop") {
    const body = (req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {}) as {
      id?: unknown;
      loopId?: unknown;
      action?: unknown;
    };
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    const loopId = typeof body.loopId === "string" ? body.loopId.trim() : "";
    const action = body.action === "resolve" || body.action === "dismiss" ? body.action : "";
    if (!rawId || !loopId || !action) {
      return {
        status: 400,
        body: { error: "id, loopId, and action ('resolve' | 'dismiss') are required." },
      };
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
    const validIds = new Set(listPersonas(personasDir).map((p) => p.id));
    if (!validIds.has(safeId)) {
      return { status: 404, body: { error: `Persona "${safeId}" not found.` } };
    }
    const personaDir = path.join(personasDir, safeId);
    const activityDbPath = path.join(personaDir, "activities.sqlite");
    if (!fs.existsSync(activityDbPath)) {
      return { status: 404, body: { error: `Open loop "${loopId}" not found.` } };
    }
    let store: EmaActivityStore | null = null;
    try {
      store = new EmaActivityStore(activityDbPath);
      const outcome = store.setOpenLoopTerminalStatusById(
        loopId,
        action === "resolve" ? "resolved" : "expired",
      );
      if (outcome === "not_found") {
        return { status: 404, body: { error: `Open loop "${loopId}" not found.` } };
      }
      if (outcome === "conflict_terminal") {
        return {
          status: 409,
          body: { error: `Open loop "${loopId}" is already closed with a different terminal status.` },
        };
      }
      return {
        status: 200,
        headers: { "cache-control": "no-store" },
        body: {
          ok: true,
          personaId: safeId,
          loopId,
          action,
          alreadyTerminal: outcome === "already_same",
        },
      };
    } catch {
      return { status: 500, body: { error: "Failed to update open loop." } };
    } finally {
      if (store) {
        try {
          store.dispose();
        } catch (err) {
    warnNonFatal("routes:archive-backup", err);
  }
      }
    }
  }

  // Memory & Workspace Management (Step 3: Use Drawer)
  if (req.method === "POST" && routePath === "/persona/memory") {
    const body = (req.body || {}) as {
      id?: string;
      action?: "add" | "delete" | "consolidate" | "workspace";
      title?: string;
      content?: string;
      memoryId?: string;
      workspacePath?: string;
      workspaceMode?: "gallery" | "repo";
    };
    const personaId = resolveTargetPersonaId(body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { error: "Missing required 'id' parameter." } };
    }
    try {
      const safeId = assertSafeId(personaId, "persona id");
      const agentStateDir = getAgentStateDir(safeId, globalCfg);
      const memDir = path.join(agentStateDir, "memory", "user");
      fs.mkdirSync(memDir, { recursive: true });

      if (body.action === "workspace") {
        const agentCfgPath = path.join(agentStateDir, "config.toml");
        let cfg: any = {};
        if (fs.existsSync(agentCfgPath)) {
          try {
            cfg = parseToml(fs.readFileSync(agentCfgPath, "utf-8"));
          } catch {
            cfg = {};
          }
        }
        cfg.workspace = {
          path:
            (body.workspacePath || "").trim() ||
            path.join(os.homedir(), "work", "ema-gallery", safeId),
          mode: body.workspaceMode === "repo" ? "repo" : "gallery",
        };
        fs.writeFileSync(agentCfgPath, stringifyToml(cfg), "utf-8");
        return { status: 200, body: { success: true, workspace: cfg.workspace } };
      }

      if (body.action === "delete" && body.memoryId) {
        const safeMemId = assertSafeId(body.memoryId, "memoryId");
        const target = path.join(memDir, `${safeMemId}.md`);
        if (fs.existsSync(target)) {
          fs.rmSync(target, { force: true });
        }
        return {
          status: 200,
          body: { success: true, persona: getPersona(safeId, personasDir, globalCfg) },
        };
      }

      if (body.action === "consolidate") {
        const chat = getPersonaChatState(safeId, personasDir);
        const userTurns = chat.messages.filter((m) => m.role === "user");
        const slug = `session-note-${Date.now().toString(36)}`;
        const today = new Date().toISOString().slice(0, 10);
        const summaryText =
          userTurns.length > 0
            ? `近期与用户进行了 ${chat.messages.length} 轮对话。用户最近提到：「${userTurns[userTurns.length - 1].text.slice(0, 60)}」。`
            : `完成了日常状态自省与记忆归档。`;
        const md = [
          `---`,
          `name: 近期对话记忆整理 (${today})`,
          `description: ${summaryText}`,
          `updated_at: ${today}`,
          `---`,
          ``,
          summaryText,
        ].join("\n");
        fs.writeFileSync(path.join(memDir, `${slug}.md`), md, "utf-8");
        return {
          status: 200,
          body: { success: true, persona: getPersona(safeId, personasDir, globalCfg) },
        };
      }

      // Default: add memory
      const title = (body.title || "").trim();
      const content = (body.content || "").trim();
      if (!title || !content) {
        return { status: 400, body: { error: "请填写记忆标题与内容" } };
      }
      const slug = `mem-${Date.now().toString(36)}`;
      const today = new Date().toISOString().slice(0, 10);
      const md = [
        `---`,
        `name: ${title}`,
        `description: ${content.slice(0, 100).replace(/\n/g, " ")}`,
        `updated_at: ${today}`,
        `---`,
        ``,
        content,
      ].join("\n");
      fs.writeFileSync(path.join(memDir, `${slug}.md`), md, "utf-8");
      return {
        status: 200,
        body: { success: true, persona: getPersona(safeId, personasDir, globalCfg) },
      };
    } catch (err: unknown) {
      return { status: 400, body: { error: toErrorMessage(err) } };
    }
  }

  // Preview Training / Playscript Artifact File (Step 2)
  if (req.method === "GET" && routePath === "/persona/artifact") {
    const personaId = resolveTargetPersonaId(req.query?.id, personasDir);
    if (!personaId) {
      return { status: 404, body: { error: "No persona found." } };
    }
    const relFile = (req.query?.file || "persona.toml").trim();
    const details = getPersona(personaId, personasDir, globalCfg);
    if (!details) {
      return { status: 404, body: { error: `Persona '${personaId}' not found.` } };
    }
    if (relFile === "script-chapters" || relFile === "script-and-constraints") {
      const content = [
        `# 剧本 (${details.profile?.displayName || personaId})`,
        `剧本总规模: ${details.stats?.chapterCount || 0} 幕剧情 (${details.stats?.lineCount || 0} 行台词/动作)`,
        ``,
        `## 一、日常主线剧本 (script/chapters.toml)`,
        (details.chaptersToml || "").slice(0, 16000),
        details.autonomyToml
          ? `\n## 二、独立生活剧本 (script/autonomy.toml)\n${details.autonomyToml.slice(0, 8000)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      return {
        status: 200,
        body: { success: true, file: "剧本", path: `${details.path}/script/chapters.toml`, content },
      };
    }
    if (relFile === "training-constraints") {
      const content = [
        `# 约束 (${details.profile?.displayName || personaId})`,
        ``,
        `## 一、角色与训练约束配置 (persona.toml)`,
        (details.personaToml || "").trim(),
        details.indexToml
          ? `\n## 二、剧本轨道与权重配置 (script/index.toml)\n${details.indexToml.trim()}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      return {
        status: 200,
        body: { success: true, file: "约束", path: `${details.path}/persona.toml`, content },
      };
    }
    if (relFile === "bench-scores") {
      const sc = details.training?.scores || ({} as any);
      const ov = sc.overall || {};
      const curveLines = (sc.benchCurve || [])
        .map((pt: any) => `  ${pt.label.padEnd(12, " ")} | ${pt.score} 分`)
        .join("\n");
      const content = [
        `# 训练分数 (${details.profile?.displayName || personaId})`,
        `- 最终综合得分: ${ov.finalMeanScore || 0} 分 (初始基线: ${ov.initialMeanScore || 0} 分)`,
        `## 各轮评分`,
        curveLines || "  尚无训练评测记录",
      ].join("\n");
      return {
        status: 200,
        body: {
          success: true,
          file: "训练分数",
          path: `${details.path}/trained-checkpoint.json`,
          content,
        },
      };
    }
    if (
      relFile === "checkpoint" ||
      relFile === "prompt-role" ||
      relFile === "prompt-personality" ||
      relFile === "context-memory"
    ) {
      const labelMap: Record<string, string> = {
        checkpoint: "检查点",
        "prompt-role": "系统提示词·角色设定",
        "prompt-personality": "系统提示词·性格设定",
        "context-memory": "上下文·记忆",
      };
      return {
        status: 200,
        body: {
          success: true,
          file: labelMap[relFile],
          path: `${details.path}/${relFile === "checkpoint" ? "trained-checkpoint.json" : "AGENTS.md"}`,
          content:
            details.trainedAgentsMd ||
            details.personaToml ||
            JSON.stringify(details.trainedSummary || {}, null, 2),
        },
      };
    }
    return { status: 400, body: { error: `Unsupported artifact: ${relFile}` } };
  }

  // Create Persona Shaping Session (Step 2: 塑造人格)
  if (req.method === "POST" && routePath === "/persona/session") {
    const body = (req.body || {}) as {
      id?: string;
      type?: "playscript" | "training";
      prompt?: string;
    };
    const personaId = resolveTargetPersonaId(body.id, personasDir);
    if (!personaId) {
      return { status: 400, body: { error: "Missing required 'id' parameter." } };
    }
    const details = getPersona(personaId, personasDir, globalCfg);
    if (!details) {
      return { status: 404, body: { error: `Persona '${personaId}' not found.` } };
    }
    const sType = body.type === "training" ? "training" : "playscript";
    const sLabel = sType === "training" ? "训练" : "剧本";
    const newItem = {
      sessionId: `session-${new Date().toISOString().slice(0, 10)}-00-00-00-${Math.random().toString(16).slice(2, 10)}`,
      type: sType,
      label: sLabel,
      agentId: details.agentId,
      skill: sType === "training" ? "ema-training" : "ema-playscript",
      title: body.prompt?.trim() || `${details.profile.displayName} ${sLabel}`,
      summary: body.prompt?.trim() || `围绕 ${details.profile.displayName} 执行${sLabel}塑造`,
      createdAt: new Date().toISOString().slice(0, 10),
      status: "running",
      artifacts:
        sType === "training"
          ? ["trained-checkpoint.json", "AGENTS.md"]
          : ["persona.toml", "script/chapters.toml"],
    };
    const sessionsPath = path.join(details.path, "training-sessions.json");
    const existing = fs.existsSync(sessionsPath)
      ? JSON.parse(fs.readFileSync(sessionsPath, "utf-8"))
      : [];
    fs.writeFileSync(
      sessionsPath,
      JSON.stringify([newItem, ...(Array.isArray(existing) ? existing : [])], null, 2),
      "utf-8",
    );
    return {
      status: 200,
      body: {
        success: true,
        session: newItem,
        persona: getPersona(personaId, personasDir, globalCfg),
      },
    };
  }


  return null;
}
