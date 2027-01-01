import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { parse as parseToml } from "smol-toml";
import { EmaPersonalMemoStore, emptyPersonalMemoSnapshot, memoView } from "@prism-shadow/ema-action/notebook.js";
import { activityFile } from "@prism-shadow/ema-action/delivery-store.js";
import { activityHistory } from "@prism-shadow/ema-penguin/activities.js";
import { readRegularFileBounded } from "@prism-shadow/ema-cognition/safe-file-read.js";
import { coldArchive, memoryView } from "@prism-shadow/ema-memory/archive/store.js";
import { asRecord, assertSafeId, warnNonFatal } from "@prism-shadow/ema-core/config.js";
import { getAgentStateDir, toAgentId } from "@prism-shadow/ema-penguin/paths.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { exportFullActivityBackup, restoreFullActivityBackup } from "@prism-shadow/ema-action/activity-archive.js";
import { generatePenguinSystemConfigYaml } from "./ema-agent.js";
import { decodePortableState, loadOrCreateCognitiveState, readPortableState, saveCognitiveState } from "./state.js";
import { ownerLabel } from "./card.js";
import { personaExists } from "./store.js";
import { syncCompanionAgentState, syncCompanionWorldSkill } from "./sync.js";

const schemaVersion = "ema-portable-snapshot/v1";
const cardBytes = 128 * 1024, noteBytes = 64 * 1024, totalNoteBytes = 1024 * 1024, noteCount = 100;

// The v1 checksum covers these fields, in this order, never the manifest. JSON omits an absent coldArchive.
function digest(b: Record<string, unknown>) {
  const payload = {
    schemaVersion: b.schemaVersion, excludesGlobalConfig: b.excludesGlobalConfig,
    containsUserFreeText: b.containsUserFreeText, exportedAt: b.exportedAt, personaId: b.personaId,
    personaToml: b.personaToml, cognitiveState: b.cognitiveState, activities: b.activities,
    personalMemos: b.personalMemos, userMemoryNotes: b.userMemoryNotes, coldArchive: b.coldArchive,
  };
  return crypto.createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

// The file reader owns descriptor checks and size limits; do not follow a link
// anywhere in the selected subtree, including on platforms without O_NOFOLLOW.
function readText(root: string, segments: string[], limit: number, warnings: string[], label: string) {
  const skip = (reason: string) => { warnings.push(`${label} skipped (${reason})`); };
  try {
    const base = fs.realpathSync(root);
    const target = path.resolve(base, ...segments);
    if (!target.startsWith(base + path.sep)) return skip("outside_trusted_root");
    let cursor = base;
    for (const segment of segments) {
      cursor = path.join(cursor, segment);
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) return skip("symlink_rejected");
      if (cursor !== target) {
        if (!st.isDirectory()) return skip("ancestor_not_real_dir");
      } else {
        if (!st.isFile() || st.nlink !== 1) return skip("not_regular_file");
        if (st.size > limit) return skip("exceeds_byte_limit");
      }
    }
    return readRegularFileBounded(target, limit).toString("utf8");
  } catch (e) {
    if (asRecord(e).code !== "ENOENT") skip("read_failed");
    return;
  }
}

type Note = { file: string; content: string };
function readNotes(root: string, warnings: string[]) {
  const notes: Note[] = [];
  let bytes = 0, truncated = false;
  try {
    const memory = path.join(root, "memory"), directory = path.join(memory, "user");
    for (const p of [memory, directory]) {
      const stat = fs.lstatSync(p, { throwIfNoEntry: false });
      if (!stat) return { notes, truncated };
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Not a regular directory");
    }
    const names = fs.readdirSync(directory).filter(f => f.endsWith(".md")).sort();
    truncated = names.length > noteCount;
    for (const file of names.slice(0, noteCount)) {
      const content = readText(root, ["memory", "user", file], noteBytes, warnings, `note '${file}'`);
      if (typeof content !== "string") continue;
      bytes += Buffer.byteLength(content);
      if (bytes > totalNoteBytes) { truncated = true; break; }
      notes.push({ file, content });
    }
  } catch { warnings.push("memory/user directory unreadable"); }
  return { notes, truncated };
}

// Archive inspection includes pre-card directories. One damaged store must not hide the others.
export function readPersonaArchive(cfg: EmaGlobalConfig, { id, dir, published }: { id: string; dir: string; published: boolean }) {
  return {
    memory: memoryView(dir),
    activities: activityHistory(published ? dir : undefined, cfg.activities?.personas?.[id]),
    personalMemos: memoView(dir, 100),
  };
}

export function exportSnapshot(globalCfg: EmaGlobalConfig, personaId: string, includeCold: boolean) {
  const id = assertSafeId(personaId, "persona id");
  const { personasDir } = globalCfg;
  const directory = path.join(personasDir, id);
  try {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() ||
        !fs.realpathSync(directory).startsWith(fs.realpathSync(personasDir) + path.sep) ||
        !personaExists(id, personasDir)) throw new Error("Missing persona");
  } catch { return; }

  const exportedAt = new Date().toISOString();
  const warnings: string[] = [];
  const personaToml = readText(personasDir, [id, "persona.toml"], cardBytes, warnings, "persona.toml") || "";
  const { cognitiveState, scenes } = readPortableState(directory, toAgentId(id), id, includeCold);
  let activity;
  try { activity = exportFullActivityBackup(activityFile(directory)); }
  catch { warnings.push("activities.sqlite backup failed"); }
  const activities = { openLoops: activity?.openLoops ?? [], dreamJournal: activity?.dreamJournal ?? [] };
  const { items, summary } = memoView(directory, 200);
  if (!summary) warnings.push("personal-memo.sqlite snapshot failed");
  const personalMemos = summary ? { items, summary } : emptyPersonalMemoSnapshot();
  const { notes, truncated: notesTruncated } = readNotes(getAgentStateDir(id, globalCfg), warnings);
  const truncated = {
    openLoops: activity?.openLoopsTruncated ?? false, dreamJournal: activity?.dreamJournalTruncated ?? false,
    personalMemos: personalMemos.summary.total > personalMemos.items.length, userMemoryNotes: notesTruncated,
    ...(includeCold ? { coldArchive: false } : {}),
  };
  const payload = {
    schemaVersion, excludesGlobalConfig: true, containsUserFreeText: true, exportedAt, personaId: id,
    personaToml, cognitiveState, activities, personalMemos, userMemoryNotes: notes,
    ...(includeCold ? { coldArchive: scenes } : {}),
  };
  return {
    ...payload, integrity: { algorithm: "sha256", sha256: digest(payload) },
    manifest: {
      partialSnapshot: !includeCold || Object.values(truncated).some(Boolean) || warnings.length > 0,
      coldArchiveIncluded: includeCold,
      counts: {
        memoryIndexScenes: cognitiveState?.memoryIndex.length ?? 0,
        l1Epochs: cognitiveState?.l1MemoryIndex.length ?? 0,
        openLoops: activities.openLoops.length, dreamJournal: activities.dreamJournal.length,
        personalMemos: personalMemos.items.length, userMemoryNotes: notes.length,
        ...(includeCold ? { coldArchiveScenes: scenes.length } : {}),
      },
      truncated, warnings,
    },
  };
}

export function restoreSnapshot(globalCfg: EmaGlobalConfig, targetId: string, raw: unknown) {
  const id = assertSafeId(targetId, "targetPersonaId");
  const { personasDir } = globalCfg;
  const invalid = (error: string) => ({ error });
  const agentId = toAgentId(id), agentParent = path.join(globalCfg.appDataDir, "agents");
  const personaDir = path.join(personasDir, id), agentDir = path.join(agentParent, agentId);
  const conflict = { conflict: `Persona "${id}" or its canonical agent "${agentId}" already exists. Choose a new unused persona ID.` };
  const occupied = () => [personaDir, agentDir].some(p => fs.lstatSync(p, { throwIfNoEntry: false }));
  if (occupied()) return conflict;
  for (const existing of fs.readdirSync(personasDir)) {
    if (!existing.startsWith(".") && toAgentId(existing) === agentId)
      return { conflict: `Canonical agent ID "${agentId}" collides with existing persona "${existing}".` };
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid("backup object is required.");
  const backup = asRecord(raw);
  if (backup.schemaVersion !== schemaVersion)
    return invalid(`Unsupported backup schemaVersion (expected '${schemaVersion}').`);
  const { algorithm, sha256 } = asRecord(backup.integrity);
  if (algorithm !== "sha256" || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256.trim()))
    return invalid("Valid integrity.sha256 checksum is required for backup restore.");
  if (!crypto.timingSafeEqual(Buffer.from(sha256.trim(), "hex"), Buffer.from(digest(backup), "hex")))
    return invalid("Backup integrity checksum mismatch.");

  const personaToml = typeof backup.personaToml === "string" ? backup.personaToml : "";
  if (Buffer.byteLength(personaToml) > cardBytes) return invalid("personaToml exceeds 128 KiB cap.");
  let card: Record<string, unknown>;
  try { card = personaToml.trim() ? parseToml(personaToml) : {}; }
  catch { return invalid("personaToml is not valid TOML."); }
  const state = decodePortableState(backup.cognitiveState, backup.coldArchive);
  if (state.error !== undefined) return invalid(state.error);

  const rawNotes = Array.isArray(backup.userMemoryNotes) ? backup.userMemoryNotes : [];
  if (rawNotes.length > noteCount) return invalid("userMemoryNotes exceeds 100-file cap.");
  const notes = new Map<string, string>();
  let bytes = 0;
  for (const entry of rawNotes) {
    if (!entry || typeof entry !== "object") return invalid("Invalid entry in userMemoryNotes.");
    const { file, content } = asRecord(entry);
    if (typeof file !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.md$/.test(file) || notes.has(file))
      return invalid(`Invalid or duplicate userMemoryNotes filename: ${String(file)}`);
    if (typeof content !== "string") return invalid(`Invalid content for note: ${file}`);
    const size = Buffer.byteLength(content);
    bytes += size;
    if (size > noteBytes || bytes > totalNoteBytes) return invalid("userMemoryNotes exceeds byte cap.");
    notes.set(file, content);
  }

  const activities = asRecord(backup.activities), memos = asRecord(backup.personalMemos);
  const openLoops = Array.isArray(activities.openLoops) ? activities.openLoops : [];
  const dreamJournal = Array.isArray(activities.dreamJournal) ? activities.dreamJournal : [];
  const items = Array.isArray(memos.items) ? memos.items : [];
  if (openLoops.length > 500 || dreamJournal.length > 500) return invalid("activities backup exceeds 500-item cap.");
  if (items.length > 500) return invalid("personalMemos exceeds 500-item cap.");

  const persona = asRecord(card.persona), identity = asRecord(card.identity);
  const displayName = String(persona.display_name || persona.name || identity.name || state.companionName || id).trim() || id;
  const fallback = String(state.protagonistName || persona.owner || "你").trim() || "你";
  const protagonistName = ownerLabel(asRecord(card.speech_style).pronouns_target, fallback);

  // Both trees stay private until every store and derived file has been written.
  // If the second rename fails, remove only the agent we published ourselves.
  let staging: string | undefined, agent: string | undefined;
  try {
    staging = fs.mkdtempSync(path.join(personasDir, ".restore-"));
    fs.mkdirSync(agentParent, { recursive: true, mode: 0o700 });
    agent = fs.mkdtempSync(path.join(agentParent, ".restore-agent-"));
    const agentState = path.join(agent, "agent_state"), noteDir = path.join(agentState, "memory", "user");
    fs.mkdirSync(noteDir, { recursive: true, mode: 0o700 });
    const fileOptions = { mode: 0o600, flag: "wx" };
    const manifest = {
      name: id, fullName: displayName, restoredFrom: typeof backup.personaId === "string" ? backup.personaId : undefined,
      restoredAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(staging, "package.json"), JSON.stringify(manifest, null, 2), fileOptions);
    const personaTomlPath = path.join(staging, "persona.toml");
    if (personaToml.trim()) fs.writeFileSync(personaTomlPath, personaToml, fileOptions);
    const archive = coldArchive(staging);
    const restored = loadOrCreateCognitiveState({
      ...archive, agentId, companionName: displayName, protagonistName, initialPersonality: state.initialPersonality,
    });
    restored.memoryIndex = state.memoryIndex;
    restored.l1MemoryIndex = state.l1MemoryIndex;
    saveCognitiveState(archive, restored, state.records);

    const activity = restoreFullActivityBackup(activityFile(staging), { openLoops, dreamJournal });
    const personalMemos = EmaPersonalMemoStore.restoreSnapshot(staging, items);
    const system = generatePenguinSystemConfigYaml({ name: displayName, bio: `Restored EMA companion (${id})` });
    fs.writeFileSync(path.join(agentState, "system_config.yaml"), system, fileOptions);
    for (const [file, content] of notes) {
      const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;
      const fd = fs.openSync(path.join(noteDir, file), flags, 0o600);
      try { fs.writeFileSync(fd, content, "utf8"); }
      finally { fs.closeSync(fd); }
    }
    syncCompanionAgentState({
      personality: restored.personality, memoryIndex: restored.memoryIndex, l1MemoryIndex: restored.l1MemoryIndex,
      agentId: path.basename(agent), protagonistName: restored.protagonistName,
      appDataDir: globalCfg.appDataDir, personaTomlPath, preserveProtocolBlocks: false,
    });
    syncCompanionWorldSkill(agentState);

    if (occupied()) return conflict;
    fs.renameSync(agent, agentDir);
    agent = agentDir;
    fs.renameSync(staging, personaDir);
    staging = agent = undefined;
    return {
      ok: true, personaId: id, agentId, agentsMdSynced: true,
      restored: {
        memoryIndexScenes: restored.memoryIndex.length, l1Epochs: restored.l1MemoryIndex.length,
        coldArchiveScenes: state.records.length, openLoops: activity.restoredOpenLoops,
        dreamJournal: activity.restoredDreamJournal, personalMemos, userMemoryNotes: notes.size,
      },
    };
  } finally {
    for (const pending of [staging, agent]) if (pending) {
      try { fs.rmSync(pending, { recursive: true, force: true }); }
      catch (e) { warnNonFatal("persona:snapshot", e); }
    }
  }
}
